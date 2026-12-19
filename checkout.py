"""T03 单店收银。金额均为分，外部网络调用不持有 SQLite 写锁。"""
import secrets, time, sqlite3
from contextlib import closing,contextmanager
from providers import wxnative, aliscan
import member_orders
import shop

GATEWAYS={'wx':wxnative,'ali':aliscan}
LABEL={'wx':'微信支付','ali':'支付宝'}
def init(db):
    db.execute("""CREATE TABLE IF NOT EXISTS tx_charge(
        out_no TEXT PRIMARY KEY,oid INTEGER NOT NULL REFERENCES orders(id),channel TEXT NOT NULL,
        cents INTEGER NOT NULL CHECK(cents>0),state TEXT NOT NULL,qr TEXT NOT NULL DEFAULT '',
        trade TEXT,created INTEGER NOT NULL,paid_at TEXT,UNIQUE(channel,trade))""")
    db.execute("CREATE UNIQUE INDEX IF NOT EXISTS tx_one_charge ON tx_charge(oid) WHERE state!='closed'")
    db.execute("CREATE INDEX IF NOT EXISTS tx_charge_order ON tx_charge(oid,created)")

@contextmanager
def transaction(connect):
    with closing(connect()) as db,db:
        db.execute('BEGIN IMMEDIATE')
        yield db

def active(db,oid):
    return db.execute("SELECT * FROM tx_charge WHERE oid=? AND state!='closed'",(oid,)).fetchone()

def due(db,oid):
    row=db.execute("SELECT id,total,stage,kind FROM orders WHERE id=?",(oid,)).fetchone()
    if not row or row['stage']>=3 or row['kind'] not in ('堂食','打包'):
        raise ValueError('本单不支持发起收款。')
    obj=dict(row)
    member_orders.attach(db,[obj])
    return obj.get('member_pay',{}).get('paid',row['total'])

def guard(db,path,body):
    oid=body.get('id')
    if type(oid)!=int or not 0<oid<2**63:return
    c=active(db,oid)
    if not c:return
    if path=='/api/kitchen/cancel':
        raise ValueError('已支付的订单请先走商户退款流程。待支付订单请先关闭收款码。')
    if path=='/api/kitchen/next' and body.get('stage')==2:
        if c['state']!='paid':raise ValueError('尚未确认到账，请查单或先关闭收款码。')
        if c['cents']!=due(db,oid):raise ValueError('支付金额不一致，请核对流水。')

def attach(db,batch):
    lookup={r['id']:r for r in batch}
    ids=list(lookup)
    for i in range(0,len(ids),400):
        part=ids[i:i+400]
        for r in db.execute("SELECT oid,channel,state,cents FROM tx_charge WHERE state!='closed' AND oid IN ("+','.join('?' for _ in part)+")",part):
            lookup[r['oid']]['charge']={'label':LABEL[r['channel']],'paid':r['state']=='paid','cents':r['cents']}

def view(r):
    if not r:return {'state':'none'}
    return dict(state=r['state'],channel=r['channel'],cents=r['cents'],out_no=r['out_no'],
                code=r['qr'] if r['state']=='pending' and time.time()<r['created']+900 else '',
                left=max(0,int(r['created']+900-time.time())),paid_at=r['paid_at'],transaction=r['trade'])

def record(db,key,data):
    no=data.get('out_no')
    if not isinstance(no,str):raise ValueError('交易号不正确。')
    c=db.execute("SELECT * FROM tx_charge WHERE out_no=? AND channel=?",(no,key)).fetchone()
    if not c:raise ValueError('未找到对应收款单。')
    state=data.get('state')
    if state=='paid':
        tid=data.get('transaction')
        if type(data.get('cents'))!=int or data['cents']!=c['cents'] or not isinstance(tid,str) or not tid.strip() or len(tid)>128:
            raise ValueError('收款金额或平台交易号不符。')
        if c['state']=='paid':
            if c['trade']!=tid:raise ValueError('交易号不一致。')
            return view(c)
        if c['state']=='closed' or due(db,c['oid'])!=c['cents']:raise ValueError('付款状态冲突，请人工核对。')
        db.execute("UPDATE tx_charge SET state='paid',trade=?,paid_at=?,qr='' WHERE out_no=?",(tid,shop.now(),no))
    elif state=='closed':
        if c['state']!='paid':
            db.execute("UPDATE tx_charge SET state='closed',qr='' WHERE out_no=?",(no,))
    elif state!='pending':raise ValueError('渠道状态未确认。')
    return view(db.execute("SELECT * FROM tx_charge WHERE out_no=?",(no,)).fetchone())

def notification(connect,key,headers,raw):
    try:
        data=GATEWAYS[key].notify(headers,raw)
        if data['state']!='paid':return False
        with transaction(connect) as db:record(db,key,data)
        return True
    except Exception:
        return False

def availability(base):
    return {k:(g.status() or ('' if base else '还需配置 HTTPS 回调域名')) for k,g in GATEWAYS.items()}

def operate(connect,base,method,b):
    oid=b.get('id')
    if type(oid)!=int or not 0<oid<2**63:raise ValueError('订单号不正确。')
    if method=='inspect':
        with closing(connect()) as db:
            c=active(db,oid)
            return dict(order=oid,cents=c['cents'] if c else due(db,oid),charge=view(c),gateways=availability(base))
    if method=='create':
        key=b.get('channel')
        if key not in ('wx','ali') or not base or GATEWAYS[key].status():
            raise ValueError('收款渠道未配置，请在「外卖与收款」检查。')
        with transaction(connect) as db:
            cents=due(db,oid)
            if not cents or type(b.get('cents'))!=int or b['cents']!=cents:raise ValueError('请重新核对应收金额。')
            old=active(db,oid)
            if old:
                if key!=old['channel']:raise ValueError('已有另一渠道收款单，请先核对并关闭。')
                return view(old)
            no='TX'+secrets.token_hex(14)
            db.execute("INSERT INTO tx_charge(out_no,oid,channel,cents,state,created) VALUES(?,?,?,?,'creating',?)",(no,oid,key,cents,int(time.time())))
        try:
            code=GATEWAYS[key].create(no,cents,'陶仙居餐费 '+str(oid),base+'/hooks/pay/'+key)
            if not isinstance(code,str) or not 0<len(code)<=2048:raise ValueError()
        except Exception:
            with transaction(connect) as db:
                db.execute("UPDATE tx_charge SET state='unknown' WHERE out_no=? AND state='creating'",(no,))
            raise ValueError('预下单未获确认，请查单。核对前切勿再次收款。') from None
        with transaction(connect) as db:
            db.execute("UPDATE tx_charge SET state='pending',qr=? WHERE out_no=? AND state='creating'",(code,no))
            return view(active(db,oid))
    if method not in ('query','close'):raise ValueError('未知收款操作。')
    with closing(connect()) as db:c=active(db,oid)
    if c is None:return view(None)
    no=c['out_no']
    if b.get('out_no')!=no:raise ValueError('收款单已更新，请重新查看。')
    if c['state']=='paid':return view(c)
    if c['state']=='creating' and time.time()<c['created']+60:return view(c)
    key=c['channel']
    if GATEWAYS[key].status():raise ValueError('请先恢复原商户支付配置。')
    try:
        if method=='close':
            if GATEWAYS[key].close(no) is not True:raise ValueError()
            data={'out_no':no,'state':'closed'}
        else:
            data=GATEWAYS[key].query(no)
            if data.get('out_no')!=no:raise ValueError()
    except Exception as exc:
        if method=='query' and isinstance(exc,getattr(aliscan,'AliPending',())):return view(c)
        raise ValueError('平台尚未确认，收款单仍保留。请核对商户后台，稍后再查。') from None
    with transaction(connect) as db:return record(db,key,data)
