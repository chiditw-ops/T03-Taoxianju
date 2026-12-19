"""外卖同步。外部平台负责接单、配送和售后，T03 管理后厨与收入。"""
import json,os,time,datetime,re,hashlib
from contextlib import closing
from providers import kry,krypush
import shop,ledger
from checkout import transaction, availability
PLATFORMS={'meituan':'美团外卖','eleme':'淘宝闪购','jd':'京东外卖'}
def init(db):
    db.execute("""CREATE TABLE IF NOT EXISTS tx_takeout(
        store TEXT, platform TEXT, number TEXT, oid INTEGER UNIQUE REFERENCES orders(id),
        state TEXT NOT NULL, amount INTEGER NOT NULL, updated TEXT NOT NULL, problem TEXT NOT NULL DEFAULT '',
        PRIMARY KEY(store,platform,number))""")
    db.execute("""CREATE TABLE IF NOT EXISTS tx_incoming(
        store TEXT,platform TEXT,event TEXT,number TEXT,action TEXT,stamp TEXT,PRIMARY KEY(store,platform,event))""")

def checked_string(s,n):
    if not isinstance(s,str) or not s.strip() or len(s)>n or re.search(r'[\x00-\x1f\x7f]',s):
        raise ValueError('外卖订单字段有误。')
    return s.strip()

def number(v,low,high):
    if type(v)!=int or not low<=v<=high:raise ValueError('外卖订单数量或金额无效。')
    return v

def ingest(db,owner,data):
    platform=data['platform']
    if platform not in PLATFORMS or str(data['store_id'])!=os.environ.get('T03_KRY_SHOP_ID','').strip():
        raise ValueError('请核对外卖渠道与门店。')
    store=checked_string(str(data['store_id']),64)
    no=checked_string(data['order_no'],96)
    event=checked_string(data['event_id'],220)
    key=(store,platform,no)
    now=shop.now()
    act=data['action']
    if act not in ('new','cancel','completed'):raise ValueError('无法识别的外卖状态。')
    if not db.execute("INSERT OR IGNORE INTO tx_incoming VALUES(?,?,?,?,?,?)",(store,platform,event,no,act,now)).rowcount:
        return 'skipped'
    link=db.execute("SELECT * FROM tx_takeout WHERE store=? AND platform=? AND number=?",key).fetchone()
    def conflict(msg):
        db.execute("UPDATE tx_takeout SET problem=?,updated=? WHERE store=? AND platform=? AND number=?",(msg,now,*key))
        return 'conflicts'
    if link and link['state']=='cancel':
        return conflict('已取消，平台又发来完单，请核账') if act=='completed' else 'skipped'
    if act=='cancel':
        if link:
            if not db.execute("UPDATE orders SET stage=4,cancel_reason='外卖平台取消',canceled_at=?,changed_at=? WHERE id=? AND stage<3",(now,now,link['oid'])).rowcount:
                return conflict('完单后收到取消，需核查退款')
            db.execute("UPDATE tx_takeout SET state='cancel',updated=? WHERE store=? AND platform=? AND number=?",(now,*key))
        else:
            db.execute("INSERT INTO tx_takeout VALUES(?,?,?,NULL,'cancel',0,?,'')",(*key,now))
        return 'cancelled'
    amount=number(data['amount'],1,99999999)
    if link:
        if link['amount']!=amount:return conflict('两次实收金额不同，请核账')
        if act!='completed' or link['state']=='completed':return 'skipped'
        oid=link['oid']
    else:
        items=data['items']
        if type(items)!=list or not 1<=len(items)<=150:raise ValueError('请核对菜品清单。')
        goods=[dict(id=0,name=checked_string(r['name'],160),qty=number(r['qty'],1,999),price=number(r['price'],0,99999999)) for r in items]
        stamp=datetime.datetime.strptime(data['stamp'],'%Y-%m-%d %H:%M:%S').strftime('%Y-%m-%d %H:%M:%S')
        note=(PLATFORMS[platform]+' · '+no+' '+str(data.get('note',''))).strip()[:220]
        token=hashlib.sha256(json.dumps(key).encode()).hexdigest()
        oid=db.execute("""INSERT INTO orders(stamp,guest,token,kind,note,items,total,changed_at)
           VALUES(?,?,?,?,?,?,?,?)""",(stamp,'kry:'+store,token,'外卖',note,json.dumps(goods,ensure_ascii=False),amount,stamp)).lastrowid
        db.execute("INSERT INTO tx_takeout VALUES(?,?,?,?,?,?,?,'')",(*key,oid,act,amount,now))
    if act=='completed':
        finish=data['stamp'] if not link else now
        if db.execute("UPDATE orders SET stage=3,changed_at=? WHERE id=? AND stage<3",(finish,oid)).rowcount:
            ledger.post_order(db,owner,oid)
        db.execute("UPDATE tx_takeout SET state='completed',updated=? WHERE store=? AND platform=? AND number=?",(now,*key))
    return 'added' if not link else 'updated'

def attach(db,orders):
    lookup={o['id']:o for o in orders if o['kind']=='外卖'}
    keys=list(lookup)
    for i in range(0,len(keys),400):
        part=keys[i:i+400]
        for row in db.execute("SELECT oid,platform,number,problem FROM tx_takeout WHERE oid IN ("+','.join('?' for _ in part)+")",part):
            lookup[row['oid']]['delivery']=dict(label=PLATFORMS[row['platform']],no=row['number'],problem=row['problem'])

def status(connect,base):
    with closing(connect()) as db:
        counts={r[0]:r[1] for r in db.execute("SELECT platform,count(*) FROM tx_takeout WHERE oid IS NOT NULL GROUP BY platform")}
        recent=[dict(label=PLATFORMS[r['platform']],number=r['number'],updated=r['updated'],problem=r['problem'],state=('completed' if r['stage']==3 else r['state']),id=r['oid']) for r in db.execute("SELECT t.*,o.stage FROM tx_takeout t LEFT JOIN orders o ON o.id=t.oid ORDER BY (problem!='') DESC,t.updated DESC,t.rowid DESC LIMIT 12")]
        charges=[dict(r) for r in db.execute("SELECT oid,channel,state,cents,created FROM tx_charge WHERE state NOT IN ('closed','paid') ORDER BY created DESC LIMIT 15")]
    return dict(gateways=availability(base),base=base,push=krypush.status() or ('' if base else '未配置 HTTPS 域名'),pull=kry.status(),
                platforms=[dict(label=v,count=counts.get(k,0)) for k,v in PLATFORMS.items()],recent=recent,charges=charges)

def sync(connect,owner,days):
    if type(days)!=int or days not in (1,3,7):raise ValueError('请选择同步时间。')
    if kry.status():raise ValueError('请配置客如云门店授权。')
    end=int(time.time()*1000)
    zone=datetime.timezone(datetime.timedelta(hours=8))
    start=datetime.datetime.fromtimestamp(end/1000,zone).replace(hour=0,minute=0,second=0,microsecond=0)-datetime.timedelta(days=days-1)
    rows=kry.fetch(int(start.timestamp()*1000),end)
    summary=dict(added=0,updated=0,skipped=0,cancelled=0,conflicts=0)
    with transaction(connect) as db:
        for row in rows:
            if row.get('action')!='completed':raise ValueError('包含未完结外卖单，本批未写入。')
            summary[ingest(db,owner,row)]+=1
    return summary

def receive(connect,owner,headers,raw,query):
    data,ack=krypush.notify(headers,raw,query)
    if data is not None:
        with transaction(connect) as db:ingest(db,owner,data)
    return ack
