"""门店设置与概览，销量按原价汇总，待办显示每单优惠后应收。"""
import json,datetime as dt,re,unicodedata
import shop, media
THEMES=('jade','blue','plum','clay','amber')
import member_orders
TZ=dt.timezone(dt.timedelta(hours=8))
def init(db):
    db.execute("""CREATE TABLE IF NOT EXISTS store_settings(singleton INTEGER PRIMARY KEY CHECK(singleton=1),
        branch TEXT NOT NULL, notice TEXT NOT NULL, accepting INTEGER NOT NULL, dine INTEGER NOT NULL,
        pack INTEGER NOT NULL, version INTEGER NOT NULL)""")
    existing={col[1] for col in db.execute('PRAGMA table_info(store_settings)')}
    if 'logo' not in existing:
        db.execute("ALTER TABLE store_settings ADD COLUMN logo TEXT NOT NULL DEFAULT ''")
    if 'theme' not in existing:
        db.execute("ALTER TABLE store_settings ADD COLUMN theme TEXT NOT NULL DEFAULT 'jade'")
    db.execute("""INSERT OR IGNORE INTO store_settings(singleton,branch,notice,accepting,dine,pack,version)
                  VALUES(1,'鱼籽炸酱面','',1,1,1,1)""")
    db.execute("CREATE INDEX IF NOT EXISTS order_time ON orders(stamp,stage)")
def config(db):
    r=db.execute("SELECT * FROM store_settings WHERE singleton=1").fetchone()
    return dict(branch=r['branch'],notice=r['notice'],open=bool(r['accepting']),dine=bool(r['dine']),
                pack=bool(r['pack']),version=r['version'],logo=r['logo'],theme=r['theme'])
def order_check(db,b,guest):
    c=config(db)
    if c['open'] and (c['dine'] if b.get('kind')=='堂食' else c['pack']):return
    import hashlib
    t=b.get('token')
    if isinstance(t,str) and db.execute('SELECT 1 FROM orders WHERE guest=? AND token=?',(hashlib.sha256(guest.encode()).hexdigest(),t)).fetchone():return
    raise ValueError('门店已闭店，暂不接单。' if not c['open'] else '门店暂不提供这种用餐方式，请重新选择。')
def short(t,n):
    if not isinstance(t,str) or len(t)>n or any(unicodedata.category(ch).startswith('C') or ch in '<>' for ch in t):
        raise ValueError('请检查输入内容及长度。')
    if shop.LIMIT.search(re.sub(r'[\W_]','',unicodedata.normalize('NFKC',t))):
        raise ValueError('请移除绝对化或功效类表述。')
    return t.strip()
def status(db):
    n=db.execute("SELECT count(*) FROM orders WHERE stage=0").fetchone()[0]
    return dict(config(db),pending=n)
def summary(db,days,owner):
    if days not in [1,7,30] or type(days)!=int:raise ValueError('请选择统计周期。')
    today=dt.datetime.now(TZ).date()
    start=today-dt.timedelta(days=days-1)
    tomorrow=today+dt.timedelta(days=1)
    cfg=status(db)
    rows=db.execute("SELECT items,total,stage,kind,stamp FROM orders WHERE stamp>=? AND stamp<?",(start.isoformat(),tomorrow.isoformat()))
    buckets=[0]*(24 if days==1 else days)
    complete=0;amount=0;cancel=0;pack=0;takeout=0;total=0;rank={}
    for r in rows:
        if r['stage']==4:cancel+=1;continue
        total+=1
        if r['stage']!=3:continue
        complete+=1;amount+=r['total'];pack+=int(r['kind']=='打包');takeout+=int(r['kind']=='外卖')
        i=int(r['stamp'][11:13]) if days==1 else (dt.date.fromisoformat(r['stamp'][:10])-start).days
        buckets[i]+=r['total']
        for item in json.loads(r['items']):
            k=(item['id'],item['name'])
            m=rank.setdefault(k,dict(id=k[0],name=k[1],qty=0,amount=0))
            m['qty']+=item['qty'];m['amount']+=item['qty']*item['price']
    live=[dict(r) for r in db.execute("SELECT stage,count(*) AS n FROM orders WHERE stage<3 GROUP BY stage")]
    recent=[dict(r) for r in db.execute('SELECT id,kind,stage,stamp,total,items,table_no FROM orders WHERE stage<3 ORDER BY id ASC LIMIT 5')]
    member_orders.attach(db,recent)
    for order in recent:order['items']=json.loads(order['items'])
    dishes=shop.guest_menu(db)
    actual=[m for m in dishes if not m['sold']]
    reviews=db.execute("""SELECT count(*) FROM review_items r LEFT JOIN review_inbox m ON m.item=r.id
                    WHERE r.owner=? AND r.source IN ('导入','点餐') AND r.folder='inbox' AND r.handled_at IS NULL AND m.item IS NULL""",(owner,)).fetchone()[0]
    members=db.execute("SELECT count(*) FROM tx_members WHERE demo=0 AND archived_at='' AND closed_at=''").fetchone()[0]
    return dict(cfg,date=today.isoformat(),days=days,first=start.isoformat(),amount=amount,completed=complete,canceled=cancel,
                orders=total,pack=pack,takeout=takeout,buckets=buckets,live={r['stage']:r['n'] for r in live},recent=recent,
                ranking=sorted(rank.values(),key=lambda a:(-a['qty'],-a['amount'],a['name']))[:5],
                featured=next((i for i in actual if i['featured']),actual[0] if actual else None),
                active=len(actual),sold=len(dishes)-len(actual),reviews=reviews,members=members,menu=dishes)
def handle(db,path,body,user):
    if path=='/api/overview/handover':
        import handover
        return handover.inspect(db,body,user)
    if path=='/api/overview/status':return status(db)
    if path=='/api/overview/stats':return summary(db,body.get('days',1),user)
    if path=='/api/overview/open':
        # 顶栏只切换营业状态，绝不顺带提交尚未保存的门店表单。
        if type(body.get('open'))!=bool:raise ValueError('请选择营业状态。')
        if type(body.get('version'))!=int or not db.execute(
                'UPDATE store_settings SET accepting=?,version=version+1 WHERE singleton=1 AND version=?',
                (body['open'],body['version'])).rowcount:
            raise ValueError('门店设置已更新，请核对当前状态后重试。')
        return status(db)
    if path=='/api/overview/settings':
        branch=short(body.get('branch'),22)
        notice=short(body.get('notice'),80)
        if not branch:raise ValueError('请输入分店名称。')
        if any(type(body.get(f))!=bool for f in ('open','dine','pack')) or not (body['dine'] or body['pack']):
            raise ValueError('请至少保留一种用餐方式。')
        old=config(db)
        theme=body.get('theme',old['theme'])
        logo=body.get('logo',old['logo'])
        if theme not in THEMES:raise ValueError('请选择有效的主题颜色。')
        if logo!='' and not media.valid_key(db,logo):raise ValueError('门店标志不可用，请重新上传。')
        if type(body.get('version'))!=int or not db.execute("""UPDATE store_settings SET branch=?,notice=?,accepting=?,dine=?,pack=?,theme=?,logo=?,version=version+1 WHERE singleton=1 AND version=?""",
            (branch,notice,body['open'],body['dine'],body['pack'],theme,logo,body['version'])).rowcount:raise ValueError('设置已在其他窗口修改，请刷新。')
        return status(db)
    raise ValueError('没有这个操作。')
