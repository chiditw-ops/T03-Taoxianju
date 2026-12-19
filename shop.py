"""按分计价，订单保存菜名、单价与顾客确认的版本，支持重试去重。"""
import datetime as dt
import json,re,hashlib,unicodedata
import member_orders
from ledger import NUM, num, ALIASES

DISHES=[
 ('鱼籽炸酱面',1800,'主食','鱼籽、肉酱、黄瓜丝，拌匀趁热吃','hero'),
 ('热干面',600,'主食','芝麻酱、萝卜丁、香葱，干拌','noodle'),
 ('牛肉拌面',2200,'主食','卤牛肉片、香葱，酱香浓郁','beef'),
 ('鲜肉小馄饨',1200,'主食','猪肉馅，清汤，撒葱花','wonton'),
 ('卤蛋',200,'小食','卤汁入味，一份一枚','egg'),
 ('豆浆',300,'饮品','温热豆浆，一杯','soy'),
 ('酸梅汤',500,'饮品','酸甜清凉，一杯','plum')]
SAFE=re.compile(r'[\u3400-\u9fffA-Za-z0-9 ，。·、【】（）()：+%,.！\-]+')
LIMIT=re.compile(r'第一|最|顶级|唯一|绝对|全网|治愈|防病|抗癌|(?:降(?:低)?|调节|稳定|控(?:制)?)血?[脂糖压]|减[肥脂]|功效|养[生胃颜]|增强免疫|补血|排毒|祛湿|特效|药用|治疗|保健|改善睡眠|滋补|清热|助消化|通便|消炎|止痛|护肝|补钙|延寿|增强体力|美容|瘦身|根治|特供|无敌|首选|顶尖|NO1|全国领先|国家级',re.I)
LIMIT=re.compile(LIMIT.pattern+r'|第(?:壹|1(?![0-9]))|(?:top|no)0*1(?![0-9])|首屈一指|独一无二|全国首家|世界一流|包治|抗病|疗效|治病|减重|排油|促(?:进)?消化|抗衰|防癌|改善血|缓解(?:胃|疼|病)|增强抵抗力',re.I)
def clean(s,n,advert=False):
    if not isinstance(s,str) or not s.strip() or len(s.strip())>n or not SAFE.fullmatch(s.strip()):
        raise ValueError('请用简短的中文、数字或常用标点填写，最多 %s 字。'%n)
    if advert and LIMIT.search(re.sub('[^A-Za-z0-9\u3400-\u9fff]','',s)):
        raise ValueError('请移除绝对化、夸大或功效类表述。')
    return s.strip()
def integer(n,limit=9999999,low=1):
    if type(n)!=int or not low<=n<=limit:
        raise ValueError('数值无效，请核对数量或金额。')
    return n
def now():
    return dt.datetime.now(dt.timezone(dt.timedelta(hours=8))).strftime('%Y-%m-%d %H:%M:%S')

def init(db):
    # 旧表的全局名称唯一约束会挡住重建同名菜品。迁移只执行一次，保留原 ID 和价格。
    # AUTOINCREMENT 防止彻底删除后复用旧购物车中的菜品 ID。
    before={row[1] for row in db.execute('PRAGMA table_info(menu)')}
    db.execute('SAVEPOINT menu_setup')
    try:
        if before and 'deleted' not in before:
            db.execute('ALTER TABLE menu RENAME TO legacy_menu')
        db.execute('''CREATE TABLE IF NOT EXISTS menu(
            id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL,
            price INTEGER NOT NULL CHECK(price>0),category TEXT NOT NULL,
            note TEXT NOT NULL,photo TEXT NOT NULL,sold INTEGER NOT NULL DEFAULT 0,
            rev INTEGER NOT NULL DEFAULT 1,deleted INTEGER NOT NULL DEFAULT 0,
            deleted_at TEXT NOT NULL DEFAULT '',position INTEGER NOT NULL DEFAULT 0,
            featured INTEGER NOT NULL DEFAULT 0)''')
        if before and 'deleted' not in before:
            db.execute('''INSERT INTO menu(id,name,price,category,note,photo,sold,rev,position)
                          SELECT id,name,price,category,note,photo,sold,rev,id FROM legacy_menu''')
            db.execute('DROP TABLE legacy_menu')
        elif not before:
            db.executemany('INSERT INTO menu(name,price,category,note,photo,position) VALUES (?,?,?,?,?,?)',
                           [(*dish,i+1) for i,dish in enumerate(DISHES)])
        elif 'featured' not in before:
            db.execute('ALTER TABLE menu ADD COLUMN featured INTEGER NOT NULL DEFAULT 0')
        if not before:
            # Only a brand-new menu receives initial picks. Never change an existing owner's selection.
            db.execute("UPDATE menu SET featured=1 WHERE photo IN ('hero','noodle','beef')")
        elif 'featured' not in before:
            db.execute("UPDATE menu SET featured=1 WHERE name='鱼籽炸酱面'")
        if 'feature_rank' not in before:
            db.execute('ALTER TABLE menu ADD COLUMN feature_rank INTEGER NOT NULL DEFAULT 0')
        db.execute('CREATE UNIQUE INDEX IF NOT EXISTS menu_name_active ON menu(name) WHERE deleted=0')
        db.execute('''CREATE TABLE IF NOT EXISTS orders(id INTEGER PRIMARY KEY,stamp TEXT NOT NULL,guest TEXT NOT NULL,token TEXT NOT NULL,kind TEXT NOT NULL,note TEXT NOT NULL,items TEXT NOT NULL,total INTEGER NOT NULL,stage INTEGER NOT NULL DEFAULT 0, UNIQUE(guest,token))''')
        fields={r[1] for r in db.execute('PRAGMA table_info(orders)')}
        for field in ('cancel_reason','canceled_at','changed_at','table_no'):
            if field not in fields:
                db.execute('ALTER TABLE orders ADD COLUMN '+field+" TEXT NOT NULL DEFAULT ''")
        db.execute('CREATE INDEX IF NOT EXISTS active_orders ON orders(stage,id)')
        db.execute('CREATE INDEX IF NOT EXISTS guest_orders ON orders(guest,id)')
        # A missing receipt must never turn a delayed original request into a new ticket.
        db.execute("""CREATE TABLE IF NOT EXISTS order_checks(
            guest TEXT NOT NULL, token TEXT NOT NULL, moved INTEGER NOT NULL DEFAULT 0,
            PRIMARY KEY(guest,token)) WITHOUT ROWID""")
        member_orders.init(db)
    except Exception:
        db.execute('ROLLBACK TO menu_setup')
        raise
    finally:
        db.execute('RELEASE menu_setup')

def menu(db,*,trash=False):
    import media
    query = ('SELECT * FROM menu WHERE deleted=1 ORDER BY deleted_at DESC,id DESC' if trash else
             'SELECT * FROM menu WHERE deleted=0 ORDER BY position,id')
    rows = [dict(x) for x in db.execute(query)]
    for item in rows:
        if item['photo'].startswith('img_'):
            item['aiPhoto'] = bool(media.known_ai(db, item['photo']))
    return rows

def guest_menu(db):
    # The most recently promoted dish leads. Leave the merchant's manual order intact.
    return sorted(menu(db),key=lambda m:(m['sold'],not m['featured'] if not m['sold'] else False,
                                         -m['feature_rank'] if m['featured'] and not m['sold'] else 0))

def category_name(value):
    name=clean(value,12,True)
    if name in ('全部','全部分类','所有分类','自定义分类','回收站'):
        raise ValueError('请换一个分类名称。')
    return name

def save_dish(db,b):
    id=integer(b.get('id'),9999999,0)
    sold=integer(b.get('sold'),1,0)
    name=clean(b.get('name'),24,True)
    price=integer(b.get('price'),99999)
    category=category_name(b.get('category'))
    note=clean(b.get('note'),80,True) if b.get('note') else ''
    if db.execute('SELECT id FROM menu WHERE name=? AND deleted=0 AND id<>?',(name,id)).fetchone():
        raise ValueError('这个菜名已存在，请更换菜名。')
    original=db.execute('SELECT * FROM menu WHERE id=? AND deleted=0',(id,)).fetchone() if id else None
    if id and not original: raise ValueError('此菜品已被移到回收站，请刷新。')
    photo=b.get('photo',original['photo'] if original else 'plain')
    featured=integer(b.get('featured',original['featured'] if original else 0),1,0)
    if not isinstance(photo,str): raise ValueError('请重新上传图片。')
    if photo not in ('plain','hero','lift','noodle','beef','wonton','egg','soy','plum'):
        from media import valid_key
        if not valid_key(db,photo):raise ValueError('找不到菜品图片，请重新选择。')
    if id:
        if not db.execute('''UPDATE menu SET name=?,price=?,category=?,note=?,sold=?,photo=?,featured=?,rev=rev+1
                             WHERE id=? AND rev=? AND deleted=0''',
                          (name,price,category,note,sold,photo,featured,id,integer(b.get('rev')))).rowcount:
            raise ValueError('其他窗口已修改这道菜。关闭编辑窗口后重试。')
    else:
        id=db.execute("""INSERT INTO menu(name,price,category,note,sold,photo,featured,position)
                       SELECT ?,?,?,?,?,?,?,coalesce(max(position),0)+1 FROM menu""",
                      (name,price,category,note,sold,photo,featured)).lastrowid
    if featured and (not original or not original['featured']):
        db.execute('UPDATE menu SET feature_rank=(SELECT coalesce(max(feature_rank),0)+1 FROM menu) WHERE id=?',(id,))
    return {'saved':True,'id':id}

def catalog(db,b,action):
    """整批先锁版本再执行。恢复保留原售价和售罄状态，历史单不查现菜单。"""
    rows=b.get('items',[b])
    if not isinstance(rows,list) or not 1<=len(rows)<=500:
        raise ValueError('请选择 1 至 500 道菜。')
    deleted=1 if action in ('restore','purge') else 0
    selected={}
    for item in rows:
        if not isinstance(item,dict):raise ValueError('请选择菜品。')
        key=integer(item.get('id'))
        if key in selected:raise ValueError('请勿重复选择。')
        row=db.execute('SELECT * FROM menu WHERE id=? AND rev=? AND deleted=?',
                       (key,integer(item.get('rev')),deleted)).fetchone()
        if not row: raise ValueError('有菜品已变更，本次操作未执行，请重新选择。')
        selected[key]=row
    if action=='purge':
        if b.get('challenge')!='永久删除':
            raise ValueError('请输入“永久删除”确认。')
        sql='DELETE FROM menu WHERE id=?'
        params=()
    elif action=='restore':
        for row in selected.values():
            if db.execute('SELECT 1 FROM menu WHERE name=? AND deleted=0',(row['name'],)).fetchone():
                raise ValueError('菜单已有「'+row['name']+'」，请先改名再恢复。')
        if len({r['name'] for r in selected.values()})!=len(selected):
            raise ValueError('包含多道同名菜品，请只选择需要恢复的一道。')
        sql="UPDATE menu SET deleted=0,deleted_at='',rev=rev+1 WHERE id=?"
        params=()
    elif action=='delete':
        sql='UPDATE menu SET deleted=1,deleted_at=?,rev=rev+1 WHERE id=?'
        params=(now(),)
    elif action in ('sold','available'):
        sql='UPDATE menu SET sold=?,rev=rev+1 WHERE id=?'
        params=(int(action=='sold'),)
    elif action in ('feature','unfeature'):
        # 新的一批共用一个排序值，并按菜单位置排列。已推荐的菜保留原位置和版本。
        featured=int(action=='feature')
        changed=[k for k,row in selected.items() if row['featured']!=featured]
        rank=db.execute('SELECT coalesce(max(feature_rank),0)+1 FROM menu').fetchone()[0] if featured else 0
        db.executemany('UPDATE menu SET featured=?,feature_rank=?,rev=rev+1 WHERE id=?',
                       [(featured,rank,k) for k in changed])
        return {'saved':True,'count':len(changed)}
    elif action=='category':
        sql='UPDATE menu SET category=?,rev=rev+1 WHERE id=?'
        params=(category_name(b.get('category')),)
    elif action=='swap':
        if len(selected)!=2: raise ValueError('请指定需要互换位置的两道菜。')
        a,b=selected.values()
        db.executemany('UPDATE menu SET position=?,rev=rev+1 WHERE id=?',
                       [(a['position'],b['id']),(b['position'],a['id'])])
        return {'saved':True}
    else:raise ValueError('未知菜单操作。')
    db.executemany(sql,[(*params,k) for k in selected])
    return {'saved':True,'count':len(selected)}

def history(db,b):
    page=integer(b.get('page',1),999999)
    q=b.get('q','')
    if not isinstance(q,str) or len(q)>50:raise ValueError('请缩短搜索词。')
    where=['stage IN (3,4)']
    args=[]
    if q.strip():
        q=q.strip()
        oid=q.lstrip('#')
        where.append('(id=? OR instr(items,?)>0 OR instr(note,?)>0 OR instr(cancel_reason,?)>0 OR instr(lower(table_no),lower(?))>0)')
        args.extend([int(oid) if oid.isdecimal() and len(oid)<=12 else -1,q,q,q,q])
    if b.get('day'):
        try:day=dt.date.fromisoformat(b['day']).isoformat()
        except (TypeError,ValueError):raise ValueError('请选择正确日期。')
        where.append('substr(stamp,1,10)=?')
        args.append(day)
    if b.get('kind'):
        if b['kind'] not in ('打包','堂食','外卖'):raise ValueError('请选择堂食、打包或外卖。')
        where.append('kind=?')
        args.append(b['kind'])
    if b.get('stage') is not None:
        where.append('stage=?')
        args.append(integer(b['stage'],4,3))
    filt=' WHERE '+' AND '.join(where)
    size=30
    count=db.execute('SELECT COUNT(*) FROM orders'+filt,args).fetchone()[0]
    page=min(page,max(1,(count+size-1)//size))
    rows=db.execute('SELECT * FROM orders'+filt+' ORDER BY id DESC LIMIT ? OFFSET ?',(*args,size,(page-1)*size))
    return dict(orders=[show(r) for r in rows],count=count,page=page,size=size)
def show(row):
    o=dict(row)
    o['items']=json.loads(o['items'])
    del o['guest'],o['token']
    return o
# 推荐只依据本次请求读到的菜单，不替顾客填写备注，也不推断未标明的配料。
def _norm(s):
    return re.sub(r'\s+', '', unicodedata.normalize('NFKC', s)).casefold()

def _yuan(cents):
    return f'{cents//100}.{cents%100:02d}'.rstrip('0').rstrip('.')+'元'

def _answer(msg, ids=(), addable=False):
    return dict(msg=msg, ids=list(ids), addable=bool(ids and addable))

_BUDGET = re.compile(
    rf'(?P<num>{NUM})(?:元|块钱?|圆)(?:(?P<jiao>[0-9一二三四五六七八九])(?:角|毛)?(?![碗杯份个0-9]))?'
    rf'|(?:预算(?:为|是|有|只有)?|不超过|不高于|最多花?|只有|封顶|不多于|¥)[:¥]?(?P<prefix>{NUM})'
    rf'|(?P<suffix>{NUM})(?=以内|以下|预算|封顶)')
_COUNT = re.compile(rf'({NUM})(?:大|小)?[碗份杯个只瓶盘盒枚](?!人)')
_PEOPLE = re.compile(rf'({NUM})(?:个?人|位|口人)')
_CAUTION = re.compile(r'过敏|忌口|禁忌|孕妇|清真|素食|素菜|吃素|全素|纯素|斋饭|麸质|宝宝|乳糖|不耐受|不能吃|不能喝|能不能吃|儿童|幼儿|糖尿病|高血压|降糖|确保不含|保证不含|不沾|不接触|完全不含|不含(?:芝麻|坚果|花生|蛋白|大豆)|无(?:麸|乳|坚果|花生)')
_EXCLUDE = re.compile(
    r'不(?:太|怎么)?(?:喜欢|想要?|爱|乐意|要|愿意)(?:吃|点|喝|有|带|放|加|选|来|推荐)?'
    r'|不(?:吃|喝|带|含有?|放|加|点|碰|选)|别(?:给我)?(?:放|加|来|带|点|推荐|选|有)|'
    r'不要|免放|去掉|排除|除去|除了?|忌|吃不了|喝不了|讨厌')
_CLAUSE = re.compile(r'(?P<neg>'+_EXCLUDE.pattern+r')|[,。!？?！;]|但|换成?|能?推荐|给我|我想|来一|来两|请问|以外|之外|还有|可以|的话|预算|选择|只要|想吃|想喝|有什么|哪些|要|的(?=主食|饮品|面|菜品|小食)')
_GROUPS = {'饮料':'饮品','喝的':'饮品','饮品':'饮品','主食':'主食','小吃':'小食','小食':'小食','面食':'面','面条':'面'}
_MODIFY = re.compile(r'(?:少|多|半|去|微|不加|减|无|低|不要|不放|免)(?:放|加)?(?:糖|甜|冰|盐|油|辣)|(?:加|去掉|别放|少放)(?:葱|蒜|香菜|料)|不(?:太)?(?:甜|辣|咸|油)|不(?:喜欢|爱|想)(?:喝|吃)?(?:甜|辣|咸|油)|糖分|含糖|有糖|加糖|甜不甜|辣不辣')
_CHECK = '菜单未确认这项要求。请先向店员核实原料和做法，点餐时另填口味备注。'
_NONE = '当前菜单没有符合要求的在售搭配。可以换个条件或问问店员。'
_UNKNOWN = '未确认全部菜品，请用菜单上的名称重新询问。'
_FOOD_END = re.compile(r'面|包子|饺子|奶茶|饭|肉串|火锅|披萨|咖啡|烧烤|汉堡|雪碧|可乐|茶|果汁|酸奶|薯条|豆花|烧麦|炒粉|米粉|汤|饮料|小食|饮品')

def _incomplete(leftover):
    # 没找到的另一半不能计成零元，避免把部分合计误当整份报价。
    if _COUNT.search(leftover):
        return True
    parts=re.split(r'和|还有|加上?|配|与|\+|跟|以及|再来|、|,',leftover)
    if len(parts)>1:
        for part in parts:
            if _FOOD_END.search(part):
                return True
    return False

def _budget(q):
    # 先提取有货币单位的金额，避免“预算十块五”只读成十元。
    q = re.sub(r'(?<=\d)(?=[两一二三四五六七八九十]+[碗杯个份])',',',q)
    q = re.sub(r'(?:不要|别|不想|不能)超过', '不超过', q)
    q = re.sub(r'(?:预算(?:是|为|只有|有)?|不超过|不高于|最多花?|只有|封顶|不多于|¥)[:¥]?(?='+NUM+r'(?:元|块|圆))', '', q)
    values = []
    def take(match):
        amount = num(match['num'] or match['prefix'] or match['suffix']) * 100
        if match['jiao']:
            amount += num(match['jiao']) * 10
        if amount != int(amount) or amount < 0:
            raise ValueError('请按元、角、分输入。')
        strict = re.search(r'(?:不到|少于|低于|小于)$', q[:match.start()])
        values.append(int(amount) - int(bool(strict)))
        return ','
    if re.search(r'[-负]\d|[负-][一二两三四五六七八九十]', q):
        raise ValueError('预算不能为负数。')
    q = _BUDGET.sub(take, q)
    return q, min(values) if values else None

def _exclude(q, names):
    # 把明确拒绝的对象从肯定问句里去掉，避免“不爱吃牛肉”触发牛肉搜索。
    banned = set()
    def reject(words):
        for word in re.split(r'、|或者?|以及|跟|还有|和|也不|也别|及|[，,]', words):
            term = re.sub(r'^(?:任何|带有|含有|带|有|含|太|再|一点|带点|很|加|吃|喝|些|放)+', '', word)
            term = re.sub(r'(?:就好|都行|可以吗|都可以|这种|的东西|的菜|了|的|啊|呢|吧|呀|哦|吗|类)+$', '', term)
            if term:
                banned.add(_GROUPS.get(term, term))
    def suffix(m):
        reject(m[1])
        return ','
    # “牛肉我不爱吃”、“葱和香菜都不要”。只识别没有后置宾语的否定。
    q = re.sub(r'(?:^|[,;。])([^,;。]{1,28}?)(?:我|都|我都)?(?:不爱吃|不喜欢吃|不喜欢|不想吃|不想喝|不吃|不喝|不要|不加|别放|吃不了)(?=$|[,。!?;])',suffix,q)
    # 一次扫描保留完整否定词（“不想喝”中的“想喝”不可另算肯定词）。
    pos=list(q)
    active=None
    for part in _CLAUSE.finditer(q):
        if active:
            reject(q[active.end():part.start()])
            pos[active.start():part.start()]=','*(part.start()-active.start())
        active=part if part['neg'] else None
    if active:
        reject(q[active.end():])
        pos[active.start():]=','*(len(q)-active.start())
    # 只在菜单有明确名称、同义词或配料记录时自动筛选。
    for term in list(banned):
        alias=ALIASES.get(term)
        if alias and alias in names:
            banned.add(alias)
    return ''.join(pos),banned

def _mentions(q, names):
    # 对同一段文字优先采用完整菜名；只用当前仍在菜单内的别名。
    lookup = {alias:target for alias,target in ALIASES.items() if target in names}
    lookup.update((name,name) for name in names)
    spans = []
    for key in sorted(lookup, key=len, reverse=True):
        start=q.find(key)
        while start>=0:
            stop=start+len(key)
            if not any(start<b and stop>a for a,b,_ in spans):
                spans.append((start,stop,lookup[key]))
            start=q.find(key,stop)
    spans.sort()
    if not spans:return [],q
    counts=[None]*len(spans)
    consumed=list(spans)
    tokens=list(_COUNT.finditer(q))
    # “热干面两碗豆浆一杯”与“两碗热干面一杯豆浆”按首尾量词判断前置/后置。
    after=bool(tokens and tokens[-1].start()==spans[-1][1] and tokens[0].end()!=spans[0][0])
    for m in tokens:
        if any(m.start()<b and m.end()>a for a,b,_ in spans):continue
        previous=next((i for i,(_,stop,_) in enumerate(spans) if stop==m.start()),None)
        following=next((i for i,(start,_,_) in enumerate(spans) if start==m.end()),None)
        index=previous if (after and previous is not None) or following is None else following
        if index is None and len(spans)==1 and len(tokens)==1 and m.start()>=spans[0][1]:
            if re.fullmatch(r'[,;。]?(?:来|请来|要|点|拿|给我|给我来|我要)?',q[spans[0][1]:m.start()]):
                index=0
        if index is None:continue
        qty=num(m[1])
        if counts[index] or qty!=int(qty) or not 1<=qty<=30:raise ValueError('请核对份数。')
        counts[index]=int(qty)
        consumed.append((m.start(),m.end(),None))
    remaining=list(q)
    for a,b,_ in consumed:
        remaining[a:b]=[' ']*(b-a)
    return [(names[key],count or 1) for (_,_,key),count in zip(spans,counts)],''.join(remaining)

def _quote(rows,cap):
    # API 中每个 ID 对应一份，数量和总价一致。超过三十份交由顾客逐个核对。
    if not rows:return _answer(_NONE)
    sold=[m['name'] for m,n in rows if m['sold']]
    if sold:return _answer('、'.join(sold[:4])+'已售罄，请换一道。')
    counts={}
    for m,n in rows:
        counts[m['id']]=counts.get(m['id'],0)+n
    if max(counts.values())>30:return _answer('每种菜一次可点 1 到 30 份，请核对数量。')
    total=sum(m['price']*n for m,n in rows)
    if cap is not None and total>cap:
        return _answer('所选合计'+_yuan(total)+'，超过预算'+_yuan(cap)+'。请调整选择。')
    desc='、'.join(m['name']+_yuan(m['price'])+(f' × {n}份' if n>1 else '') for m,n in rows)
    ids=[m['id'] for m,n in rows for _ in range(n)]
    if len(ids)>1:
        desc='试试'+desc+'，合计'+_yuan(total)
    elif rows[0][0]['note']:
        desc+='。'+rows[0][0]['note']
    return _answer(desc+'。',ids,len(ids)<=30)

def _group_quote(choices,n,cap):
    # 按人数各配一份主食，给余下的每人预留足够的最低单价。
    if not choices or not 1<=n<=30:return _answer(_NONE)
    lowest=min(m['price'] for m in choices)
    if cap is not None and lowest*n>cap:
        return _answer(f'每人一份至少需要{_yuan(lowest*n)}，超过本次预算。')
    counts={}
    left=cap
    for i in range(n):
        fitting=[m for m in choices if left is None or m['price']+lowest*(n-i-1)<=left]
        item=min(fitting,key=lambda m:(counts.get(m['id'],0),not m['featured']))
        key=item['id']
        counts[key]=counts.get(key,0)+1
        if left is not None:left-=item['price']
    return _quote([(m,counts[m['id']]) for m in choices if m['id'] in counts],cap)

def recommend(db,b):
    q=b.get('q','')
    if not isinstance(q,str) or len(q)>120:raise ValueError('问题请控制在 120 字以内。')
    q=_norm(q)
    if _CAUTION.search(q):
        return _answer('原料与共用厨具可能涉及过敏原，请先向店员确认，再决定是否点单。')
    cards=guest_menu(db)
    if not cards:return _answer('目前没有在售菜品，请稍后再来。')
    names={_norm(m['name']):m for m in cards}
    try:
        q,cap=_budget(q)
        if cap==0:return _answer(_NONE)
        # 明确标注无糖的自有菜品依旧可按名称点选；其它口味变更需询问门店。
        direct=next((name for name in names if name in q and _MODIFY.search(name)),None)
        if _MODIFY.search(q.replace(direct,'') if direct else q):
            return _answer(_CHECK)
        pos,banned=_exclude(q,names)
        people=_PEOPLE.search(pos)
        if people:
            n=num(people[1])
            if n!=int(n) or not 1<=n<=30:raise ValueError('请核对人数。')
            if '人均' in pos and cap is not None:cap*=int(n)
            pos=_PEOPLE.sub('',pos)
        orders,leftover=_mentions(pos,names)
    except (ArithmeticError,ValueError):
        return _answer('请核对预算和份数，例如“10元以内”或“两碗热干面”。')

    def text(m):
        return _norm(m['name']+'|'+m['note']+'|'+m['category'])
    def allowed(m):
        info=text(m)
        if any(word in info for word in banned):return False
        # “肉酱”未注明肉类时，不据此认定它适合明确排除某种肉的顾客。
        if any(w in banned for w in ('猪肉','羊肉','牛肉','鸡肉','鸭肉')) and re.search(r'(?<![牛羊鸡猪鸭])肉(?:酱|末|馅|丝|片|丁|松|丸)',info):
            return False
        return True
    if banned:
        if any(not any(w in text(m) for m in cards) for w in banned if ALIASES.get(w) not in names):
            return _answer(_CHECK)
        if any(not allowed(m) for m,n in orders):return _answer(_CHECK)
    if orders:
        if re.search(r'或者|还是|任选|哪个好|哪个便宜|二选一|或',leftover):
            choices=[m for m,n in orders if not m['sold'] and (cap is None or m['price']<=cap)]
            if not choices:return _answer(_NONE)
            if '便宜' in leftover:
                return _quote([(min(choices,key=lambda item:item['price']),1)],cap)
            return _answer('可选：'+'、'.join(m['name']+_yuan(m['price']) for m in choices)+'。')
        if _incomplete(leftover):
            return _answer(_UNKNOWN)
        return _quote(orders,cap)
    available=[m for m in cards if allowed(m) and not m['sold'] and (cap is None or m['price']<=cap)]
    if not available:return _answer(_NONE)
    # 部分名称和自建分类也可查询。拒绝未知菜名，避免把随意一份招牌当成答案。
    pos=re.sub(r'(?:哪种|什么|哪款|哪道|啥|一款|一种)(?=面)', '', pos)
    portions=_COUNT.search(pos)
    words=re.split(r'[,。?!、;]|请问|你们|店里|今天|有什么|有没有|有哪些|来一份|来一碗|想吃|想喝|我要|多少钱|价格|怎么卖|推荐|想要|点一份|能吃|有|吗|呢|呀|的|吧',_COUNT.sub('',pos))
    words=[w for w in words if (len(w)>=2 or w=='面') and w not in ('菜单','主食','小食','饮品','小吃','饮料','清淡','便宜','招牌')]
    keys=[w for w in words if any(w in name for name in names)]
    if not keys:
        keys=[w for w in ('牛肉','鱼籽','馄饨','热干','炸酱','酸梅','卤蛋','豆浆') if w in pos]
    group=next((m['category'] for m in cards if _norm(m['category']) in pos),None)
    count=num((portions or people)[1]) if portions or people else 1
    if count!=int(count) or not 1<=count<=30:return _answer('请核对人数或份数。')
    if keys:
        choices=[m for m in available if any(w in _norm(m['name']) for w in keys)]
    elif '清淡' in pos or '清汤' in pos or re.search(r'(?:喝|来|要)(?:一?点|碗|份)?汤',pos):
        choices=[m for m in available if '清淡' in text(m) or '清汤' in text(m)]
    elif any(_FOOD_END.search(w) and w.endswith(('面','茶','饭','咖啡','汤','汉堡','奶','汁','粉','雪碧','可乐','披萨','包子','饺子','肉串','火锅','烧烤','薯条','豆花','烧麦'))
             for w in words):
        return _answer(_NONE)
    elif group or re.search(r'喝|饮料|解渴|小吃|小食',pos):
        group=group or ('小食' if re.search(r'小吃|小食',pos) else '饮品')
        choices=[m for m in available if m['category']==group]
    elif count>1:
        kind='饮品' if '杯' in pos else '主食'
        choices=[m for m in available if m['category']==kind]
    elif re.search('推荐|招牌|特色',pos) and sum(bool(m['featured']) for m in available)>1 and cap is None and not banned and not re.search('便宜|实惠|搭配|来一|一份|一碗',pos):
        choices=[m for m in available if m['featured']]
    elif re.search(r'菜单|有哪些|有什么|多少钱|价目|在售',pos) and not banned and cap is None and not re.search('推荐|招牌|特色',pos):
        choices=available
    else:
        if not (banned or cap is not None or re.search(r'推荐|招牌|特色|实惠|便宜|省钱|搭配|吃点?啥|吃点?什么|选什么|来一碗|来一份|怎么搭',pos)):
            return _answer('没找到对应菜品。可以问“有什么主食”“招牌推荐”或输入菜单上的菜名。')
        main=[m for m in available if m['category']=='主食' or m['featured']]
        if not main:main=available
        cheap=re.search('便宜|省钱|实惠',pos)
        main.sort(key=lambda m:m['price'] if cheap else not m['featured'])
        first=main[0]
        rows=[(first,1)]
        if first['category'] not in ('饮品','小食') and not (cheap or re.search('一碗|只要|单点',pos)):
            sides=[m for m in available if m['category'] in ('饮品','小食') and (cap is None or first['price']+m['price']<=cap)]
            sides.sort(key=lambda m:m['category']!='饮品')
            if sides:rows.append((sides[0],1))
        return _quote(rows,cap)
    if not choices:return _answer(_NONE)
    if count>1:return _group_quote(choices,int(count),cap)
    if len(choices)==1 or cap is not None or portions:
        return _quote([(choices[0],1)],cap)
    labels='、'.join(m['name']+_yuan(m['price']) for m in choices[:10])
    return _answer('可选：'+labels+('等，更多请看菜单。' if len(choices)>10 else '。'),[m['id'] for m in choices[:10]])

def handle(db,path,b,user):
    guest=hashlib.sha256(user.encode()).hexdigest()
    if path in ('/api/shop/menu','/api/shop/past'):
        before=integer(b.get('before'),2**63-1) if path.endswith('/past') else 2**63-1
        rows=db.execute('SELECT * FROM orders WHERE guest=? AND id<? ORDER BY id DESC LIMIT 13',(guest,before)).fetchall()
        result={'orders':[show(r) for r in rows[:12]], 'older':len(rows)>12}
        if path.endswith('/menu'):result['menu']=guest_menu(db)
        return result
    if path=='/api/shop/ask':return recommend(db,b)
    if path in ('/api/shop/place','/api/shop/resolve'):
        token=b.get('token')
        if not isinstance(token,str) or not re.fullmatch(r'[a-zA-Z0-9_-]{10,80}',token): raise ValueError('请重新确认订单。')
        old=db.execute('SELECT * FROM orders WHERE guest=? AND token=?',(guest,token)).fetchone()
        if old:return {'order':show(old)}
        check=db.execute('SELECT moved FROM order_checks WHERE guest=? AND token=?',(guest,token)).fetchone()
        if path=='/api/shop/resolve':
            # In the same write transaction, invalidate this missing request. If the
            # original arrives late, it cannot create an order after we reported none.
            db.execute('INSERT OR IGNORE INTO order_checks(guest,token) VALUES (?,?)',(guest,token))
            return {'order':None,'moved':bool(check and check[0])}
        if check:
            if check[0]:raise ValueError('订单已随原卡绑定，请登录会员查看。')
            raise ValueError('这次提交已作废，请重新核对订单。')
        kind=b.get('kind')
        if kind not in ('堂食','打包'):raise ValueError('请选择堂食或打包。')
        table=b.get('table','') if kind=='堂食' else ''
        if not isinstance(table,str) or not re.fullmatch(r'[\u4e00-\u9fffA-Za-z0-9_-]{0,12}',table):
            raise ValueError('桌号格式不正确，请重新扫描桌上的点餐码。')
        note=clean(b['note'],40) if b.get('note') else ''
        items=b.get('items',[])
        if type(items)!=list or not 1<=len(items)<=30:raise ValueError('请先选菜。')
        lines=[]; seen=set()
        for item in items:
            if type(item)!=dict:raise ValueError('请核对菜品。')
            id=integer(item.get('id'))
            row=db.execute('SELECT * FROM menu WHERE id=? AND deleted=0',(id,)).fetchone()
            if not row: raise ValueError('该菜品已下架，请更新购物车。')
            if id in seen: raise ValueError('请重新选择菜品。')
            if row['sold']:raise ValueError(row['name']+'已售罄，请更新购物车。')
            if row['rev']!=item.get('rev') or integer(item.get('price'))!=row['price']:raise ValueError('菜单或价格有变化，请重新核对。')
            seen.add(id)
            lines.append(dict(id=id,name=row['name'],price=row['price'],qty=integer(item.get('qty'),30)))
        total=sum(r['qty']*r['price'] for r in lines)
        if total!=b.get('total'):raise ValueError('订单金额有变，请重新核对。')
        inserted=db.execute('INSERT INTO orders(stamp,guest,token,kind,note,items,total,table_no) VALUES(?,?,?,?,?,?,?,?)',(now(),guest,token,kind,note,json.dumps(lines,ensure_ascii=False),total,table))
        return {'order':show(db.execute('SELECT * FROM orders WHERE id=?',(inserted.lastrowid,)).fetchone())}
    if path=='/api/kitchen/list':
        r=db.execute('SELECT * FROM orders WHERE stage<3 UNION ALL SELECT * FROM orders WHERE stage>=3 AND id IN (SELECT id FROM orders ORDER BY id DESC LIMIT 40) ORDER BY id DESC')
        return {'today':now()[:10],'menu':menu(db),'orders':[show(x) for x in r],
                'trash':menu(db,trash=True)}
    if path=='/api/kitchen/history':return history(db,b)
    if path=='/api/kitchen/next':
        stage=integer(b.get('stage'),2,0)
        oid=integer(b.get('id'))
        db.execute('SAVEPOINT complete_order')
        try:
            if db.execute('UPDATE orders SET stage=stage+1,changed_at=? WHERE stage=? AND id=?',(now(),stage,oid)).rowcount!=1:
                raise ValueError('订单状态已更新，请刷新。')
            if stage==2:
                import ledger
                member_orders.complete(db,oid)
                ledger.post_order(db,user,oid)
        except Exception:
            db.execute('ROLLBACK TO complete_order')
            raise
        finally:
            db.execute('RELEASE complete_order')
        return {'saved':True}
    if path=='/api/kitchen/cancel':
        stage=integer(b.get('stage'),2,0)
        reason=b.get('reason')
        if reason not in ('顾客要求取消','重复下单','食材售罄','制作异常','下单信息有误','门店暂停营业'):
            raise ValueError('请选择取消原因。')
        when=now()
        if db.execute('UPDATE orders SET stage=4,cancel_reason=?,canceled_at=?,changed_at=? WHERE stage=? AND id=?',
                      (reason,when,when,stage,integer(b.get('id')))).rowcount!=1:
            raise ValueError('订单状态已变更，未执行取消。')
        member_orders.cancel(db,b['id'])
        return {'saved':True}
    if path=='/api/kitchen/save':return save_dish(db,b)
    if path.startswith('/api/kitchen/'):return catalog(db,b,path[len('/api/kitchen/'):])
    raise ValueError('没有这个操作。')
