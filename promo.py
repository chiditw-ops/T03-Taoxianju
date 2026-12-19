"""门店作品库。按店主授权分区；预置作品在首次访问时导入一次。"""
from datetime import datetime, timedelta, timezone
from pathlib import Path
import json
import re
import unicodedata
import media
import shop

PHOTO = {'hero','lift','noodle','beef','wonton','egg','soy','plum'}
COLORS = {'jade','chili','cream','ink'}
KINDS = {'poster','menu','note'}
RX = re.compile(r"第一|最(?:好|佳|正宗|便宜|强|赞|实惠|顶尖|地道|美味|新鲜|健康|优|棒|受欢迎)|顶级|绝对|独家秘方|百分百|全网|防病|抗癌|(?:降(?:低)?|调节|稳定|控(?:制)?)血?[脂糖压]|减[肥脂]|功效|养[生胃颜]|增强免疫|补血|排毒|祛湿|特效|药用|治疗|保健|改善睡眠|滋补|清热|助消化|通便|消炎|止痛|护肝|补钙|延寿|增强体力|美容|瘦身|根治|特供|无敌|顶尖|NO1|全国领先|国家级",re.I)
NAMES = ['先挑一筷','趁热拌','店堂食单','过早笔记','拌面手记','点单指南','小店饮单','早餐账单','两人午餐']
FIELDS = {'name':32, 'brand':16, 'title':28, 'subtitle':64, 'price':18, 'postTitle':36, 'text':980, 'body':115}

def init(db):
    db.execute("""CREATE TABLE IF NOT EXISTS promo_cards(
        id INTEGER PRIMARY KEY AUTOINCREMENT, owner TEXT NOT NULL, rev INTEGER NOT NULL DEFAULT 1,
        source INTEGER NOT NULL DEFAULT 0, original INTEGER NOT NULL DEFAULT 0,
        deleted INTEGER NOT NULL DEFAULT 0, data TEXT NOT NULL, stamp TEXT NOT NULL,
        token TEXT, UNIQUE(owner,token))""")
    db.execute("CREATE INDEX IF NOT EXISTS promo_owner ON promo_cards(owner,deleted,id)")
    db.execute("CREATE TABLE IF NOT EXISTS promo_seed(owner TEXT PRIMARY KEY)")

def stamp():
    return datetime.now(timezone(timedelta(hours=8))).strftime('%Y-%m-%d %H:%M:%S')

def dump(value):
    return json.dumps(value,ensure_ascii=False,separators=(',',':'))

def seed(db,user):
    if db.execute("SELECT 1 FROM promo_seed WHERE owner=?",(user,)).fetchone():
        return
    posts=json.loads((Path(__file__).parent/'web'/'assets'/'promo'/'copy.json').read_text(encoding='utf8'))
    if db.execute("INSERT OR IGNORE INTO promo_seed VALUES(?)",(user,)).rowcount!=1:
        return
    now=stamp()
    for idx,name in enumerate(NAMES):
        post=posts[idx-3] if idx>=3 else {}
        kind='note' if idx>=3 else 'menu' if idx==2 else 'poster'
        body=post.get('text','').split('\n\n')[0][:115]
        data=dict(kind=kind,name=name,brand='陶仙居',title=post.get('title',name),
                  subtitle=('鱼籽炸酱面' if idx<2 else '过早 · 午市' if idx==2 else '武汉过早 · '+name),
                  photo=['hero','lift','hero','hero','lift','noodle','plum','wonton','beef'][idx],
                  theme=['jade','chili','cream'][idx%3],style='full' if idx%2 else 'press',
                  price='¥ 18 / 碗' if idx<2 else '',ai=True,showSold=False,
                  postTitle=post.get('title',''),text=post.get('text',''),body=body,
                  zoom=100,x=50,y=50)
        db.execute("INSERT INTO promo_cards(owner,source,original,data,stamp) VALUES(?,?,1,?,?)",(user,idx+1,dump(data),now))

def validate(db,data):
    if not isinstance(data,dict):
        raise ValueError('请核对作品内容。')
    result={}
    for k,options in [('kind',KINDS),('theme',COLORS),('style',{'press','full'})]:
        if not isinstance(data.get(k),str) or data[k] not in options:
            raise ValueError('画幅或样式无效。')
        result[k]=data[k]
    for k,limit in FIELDS.items():
        s=data.get(k,'')
        if not isinstance(s,str):
            raise ValueError('请填写文字。')
        s=s.strip().replace('\r\n','\n')
        if k!='text':
            s=' '.join(s.split())
        if len(s)>limit or any(unicodedata.category(c) in {'Cc','Cs','Cf'} for c in s if c!='\n'):
            raise ValueError('请删除隐藏字符或缩短文案。')
        cleaned=re.sub(r'[\W_]','',unicodedata.normalize('NFKC',s))
        if shop.LIMIT.search(cleaned) or RX.search(cleaned) or re.search(r'最|唯一|疗效|治愈|首选|包治|全国首|首屈一指|百分之百|NO[壹一]',cleaned,re.I):
            raise ValueError('请移除绝对化表述、健康功效或夸大宣传。')
        result[k]=s
    if not all(result[k] for k in ['name','title','brand']):
        raise ValueError('请填写作品名称、店名和主标题。')
    if result['kind']=='note' and not all(result[k] for k in ['postTitle','text','body']):
        raise ValueError('请补齐正文图文字、发布标题和发布文案。')
    for k,minv,maxv in [('zoom',100,220),('x',0,100),('y',0,100)]:
        n=data.get(k)
        if type(n)!=int or not minv<=n<=maxv:
            raise ValueError('图片裁切参数无效。')
        result[k]=n
    key=data.get('photo')
    if not isinstance(key,str):
        raise ValueError('请选择配图。')
    if key not in PHOTO:
        if not re.fullmatch('img_[0-9a-f]{64}',key):
            raise ValueError('图片标识无效。')
        from media import valid_key
        if not valid_key(db,key):
            raise ValueError('未找到图片，请重新上传。')
    result['photo']=key
    for k in ('ai','showSold'):
        if type(data.get(k))!=bool:
            raise ValueError('请核对配图标识与售罄设置。')
        result[k]=data[k]
    # 选择不同文件时，旧实拍确认失效。已识别的 AI 配图无法由前端取消标记。
    result['ai']=key in PHOTO or media.known_ai(db,key) or result['ai'] or data.get('realPhoto')!=key
    if not result['ai']:result['realPhoto']=key
    return result

def cards(db,user):
    result=[]
    known={}
    for r in db.execute('SELECT * FROM promo_cards WHERE owner=? ORDER BY id',(user,)):
        data=json.loads(r['data'])
        key=data['photo']
        if key not in known:known[key]=key in PHOTO or media.known_ai(db,key)
        data['protectedAI']=known[key]
        # 旧版上传后默认去掉标识。没有与文件绑定的实拍确认时，恢复保守默认值。
        if known[key] or data.get('realPhoto')!=key:
            data['ai']=True
            data.pop('realPhoto',None)
        result.append(dict(data,id=r['id'],rev=r['rev'],source=r['source'],
                           original=bool(r['original']),deleted=bool(r['deleted']),updated=r['stamp']))
    return result

def get(db,user,b,deleted=0):
    if not isinstance(b,dict) or type(b.get('id'))!=int or not 1<=b['id']<2**63 or type(b.get('rev'))!=int:
        raise ValueError('请选择有效的作品。')
    row=db.execute('SELECT * FROM promo_cards WHERE owner=? AND id=?',(user,b['id'])).fetchone()
    if not row or row['deleted']!=deleted or row['rev']!=b['rev']:
        raise ValueError('作品已变更或被删除，请刷新后重试。')
    return row

def handle(db,path,body,user):
    if not user or not isinstance(body,dict) or not path.startswith('/api/promo/'):
        raise ValueError('请先登录店主。')
    op=path[len('/api/promo/'):]
    seed(db,user)
    now=stamp()
    current=None
    if op in ('create','copy'):
        token=body.get('token','')
        if not isinstance(token,str) or not re.fullmatch(r'[a-zA-Z0-9_-]{12,100}',token):
            raise ValueError('请重新提交。')
        old=db.execute('SELECT id FROM promo_cards WHERE owner=? AND token=?',(user,token)).fetchone()
        if old:
            current=old['id']
        else:
            source=original=0
            if op=='copy':
                row=get(db,user,body)
                data=json.loads(row['data'])
                data['name']=data['name'][:28]+' · 副本'
                source,original=row['source'],row['original']
            else:
                data=validate(db,body.get('data'))
            current=db.execute('INSERT INTO promo_cards(owner,token,source,original,data,stamp) VALUES(?,?,?,?,?,?)',
                       (user,token,source,original,dump(data),now)).lastrowid
    elif op=='save':
        row=get(db,user,body)
        data=validate(db,body.get('data'))
        if json.loads(row['data'])['kind']!=data['kind']:
            raise ValueError('作品类型不能变更，请新建。')
        if not db.execute('UPDATE promo_cards SET data=?,rev=rev+1,stamp=?,original=0 WHERE id=? AND owner=? AND rev=?',
                          (dump(data),now,row['id'],user,row['rev'])).rowcount:
            raise ValueError('作品已更新，请重新打开。')
        current=row['id']
    elif op in ('trash','restore','purge'):
        items=body.get('items')
        if type(items)!=list or not 1<=len(items)<=300:
            raise ValueError('一次请选择 1 至 300 份作品。')
        if op=='purge' and body.get('confirm') is not True:
            raise ValueError('彻底删除需要再次确认。')
        rows=[get(db,user,b,int(op!='trash')) for b in items]
        if len({r['id'] for r in rows})!=len(rows):
            raise ValueError('重复选中同一作品。')
        for row in rows:
            where=(row['id'],user,row['rev'])
            if op=='purge':
                done=db.execute('DELETE FROM promo_cards WHERE id=? AND owner=? AND rev=?',where)
            else:
                done=db.execute('UPDATE promo_cards SET deleted=?,stamp=?,rev=rev+1 WHERE id=? AND owner=? AND rev=?',
                                (int(op=='trash'),now,*where))
            if done.rowcount!=1:
                raise ValueError('作品状态已变化，请刷新。')
    elif op=='validate':
        return {'data':validate(db,body.get('data'))}
    elif op!='list':
        raise ValueError('没有这个操作。')
    return {'cards':cards(db,user),'current':current}
