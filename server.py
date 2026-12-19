"""陶仙居 · T03 单店经营服务。Python 3.10+，核心流程只用标准库。"""
import argparse,hashlib,hmac,sqlite3,os,sys,secrets,json,ipaddress
import mimetypes,socket,re,time,threading,webbrowser,traceback
from pathlib import Path
from contextlib import closing
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from http.cookies import SimpleCookie
from urllib.parse import urlsplit,unquote,quote
import shop, ledger, reviews, members, ai, qr, media, promo, overview, dish_images
import tempfile,subprocess
import narrator,menu_voice,menu_ai
import member_auth, member_orders
import checkout, delivery, channels
ROOT=Path(__file__).resolve().parent
DB=ROOT/'data'/'store.sqlite3'
WEB=ROOT/'web'
PRINT=ROOT/'print'
LOCAL={'127.0.0.1','localhost'}
LOCK=threading.Lock()
SESSIONS={}
FAIL={}
GUEST_SECRET=b''
PIN=''
OWNER=ledger.DEFAULT_OWNER
PUBLIC={'/order.html','/join.html','/login.html'}
MODULES={'ledger':ledger,'reviews':reviews,'members':members,'join':members,'shop':shop,'kitchen':shop,'media':media,'promo':promo,'overview':overview}
def connect():
    db=sqlite3.connect(DB,timeout=8)
    db.row_factory=sqlite3.Row
    db.execute('PRAGMA foreign_keys=ON')
    return db

def initialize():
    global GUEST_SECRET
    DB.parent.mkdir(parents=True,exist_ok=True)
    with closing(connect()) as db,db:
        db.execute('PRAGMA journal_mode=WAL')
        db.execute('CREATE TABLE IF NOT EXISTS meta(id TEXT PRIMARY KEY,value TEXT NOT NULL)')
        db.execute('INSERT OR IGNORE INTO meta VALUES("guest",?)',(secrets.token_hex(32),))
        GUEST_SECRET=bytes.fromhex(db.execute("SELECT value FROM meta WHERE id='guest'").fetchone()[0])
        for module in (shop,ledger,reviews,members,member_auth,media,promo,overview,checkout,delivery):
            module.init(db)
        media.prune(db)
def sign(v):return hmac.new(GUEST_SECRET,v.encode(),hashlib.sha256).hexdigest()[:32]
def public_domain(value):
    # Optional HTTPS reverse proxy. Only the configured host can expose guest routes.
    if not value:return ''
    parsed=urlsplit(value.strip())
    if (parsed.scheme!='https' or not parsed.hostname or parsed.path not in ('','/') or
            parsed.query or parsed.fragment or not re.fullmatch(r'[a-z0-9.-]+(?::[0-9]{1,5})?',parsed.netloc,re.I)
            or '.' not in parsed.hostname or parsed.port==0):
        raise ValueError('T03_PUBLIC_BASE 请填写已配置的 HTTPS 域名根地址。')
    return 'https://'+parsed.netloc.lower()
def address_priority(addresses,routes=b''):
    # Windows often lists WSL, Docker and tunnel adapters before the shop Wi-Fi.
    gateways={}
    for row in routes.splitlines():
        parts=row.split()
        if len(parts)!=5 or parts[:2]!=[b'0.0.0.0',b'0.0.0.0']:continue
        try:
            gateway=ipaddress.IPv4Address(parts[2].decode('ascii'))
            ip=str(ipaddress.IPv4Address(parts[3].decode('ascii')))
            metric=int(parts[4])
        except (ValueError,UnicodeError):continue
        if not gateway.is_unspecified:gateways[ip]=metric
    return sorted(addresses,key=lambda ip:(ip not in gateways,gateways.get(ip,0),not ip.startswith('192.168.'),ip.endswith('.1')))
def ips():
    result=[]
    try:
        for addr in socket.gethostbyname_ex(socket.gethostname())[2]:
            if ipaddress.ip_address(addr).is_private and not addr.startswith(('169.254.','127.')) and addr not in result: result.append(addr)
    except OSError: pass
    routes=b''
    if len(result)>1 and os.name=='nt':
        try:
            command=Path(os.environ.get('SystemRoot','C:/Windows'))/'System32/route.exe'
            routes=subprocess.run([str(command),'print','-4'],capture_output=True,timeout=2,
                                  creationflags=subprocess.CREATE_NO_WINDOW).stdout
        except (OSError,subprocess.TimeoutExpired):pass
    return address_priority(result,routes)
def printable(path):
    return path.is_file() and path.suffix.lower() in {'.pdf','.html','.svg','.jpg','.jpeg','.png','.txt','.md','.zip','.json'} and not path.name.startswith('.')
class Handler(BaseHTTPRequestHandler):
    def log_message(self,*args):pass
    def setup(self):
        super().setup()
        self.connection.settimeout(20)
    def cookie(self,key):
        try:return SimpleCookie(self.headers.get('Cookie',''))[key].value
        except Exception:return ''
    def start(self):
        self.pending=[]
        self.host=self.headers.get('Host','')
        external=getattr(self.server,'public_base','')
        self.external=bool(external and 'https://'+self.host.lower()==external)
        if not self.external and self.host not in self.server.hosts:raise PermissionError('请使用启动窗口所列的地址。')
        self.addr=self.client_address[0]
        self.loop=self.addr=='127.0.0.1' and not self.external
        self.ownerok=not self.external and (self.loop or self.server.remote)
        g=self.cookie('tx_guest')
        if not re.fullmatch(r'[0-9a-f]{64}',g) or not hmac.compare_digest(sign(g[:32]),g[32:]):
            g=secrets.token_hex(16)
            g+=sign(g)
            self.pending.append('tx_guest='+g+'; Max-Age=31536000')
        self.guest=g[:32]
        self.member_token=self.cookie('tx_member')
        self.sid=self.cookie('tx_owner')
        self.owner=self.ownerok and SESSIONS.get(self.sid,0)>time.monotonic()
        self.route=unquote(urlsplit(self.path).path)
    def send(self,data,kind='application/json; charset=utf-8',status=200,extra=None):
        if not isinstance(data,bytes):
            if not isinstance(data,str): data=json.dumps(data,ensure_ascii=False)
            data=data.encode('utf8')
        self.send_response(status)
        self.send_header('Content-Type',kind)
        self.send_header('Content-Length',str(len(data)))
        self.send_header('Referrer-Policy','same-origin')
        self.send_header('X-Content-Type-Options','nosniff')
        self.send_header('X-Frame-Options','DENY')
        self.send_header('Cache-Control','private,max-age=1800' if kind.startswith('image/jpeg') and self.route.startswith('/assets/') else 'no-store')
        self.send_header('Content-Security-Policy',"default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'")
        for cookie in self.pending:self.send_header('Set-Cookie',cookie+'; Path=/; HttpOnly; SameSite=Lax'+('; Secure' if self.external else ''))
        for k,v in (extra or {}).items(): self.send_header(k,v)
        self.end_headers()
        self.wfile.write(data)
    def fail(self,status,message):self.send({'error':message},status=status)
    def join(self,db,action,body,uid):
        # Anonymous cards created in earlier versions keep working until bound.
        member_cookie=None
        if action in ('register','login','bind','password'):
            uid,member_cookie=member_auth.authenticate(db,action,body,self.guest,uid,self.member_token,self.addr)
            result=members.handle(db,'/api/join/status',{},uid)
        elif action=='logout':
            member_auth.logout(db,self.member_token)
            uid=None
            member_cookie=''
            result=members.handle(db,'/api/join/status',{},self.guest)
        elif action=='enroll':
            raise ValueError('请从会员页用手机号和密码注册。')
        elif action=='close' and uid:
            member_auth.close(db,uid,body,self.addr)
            result=members.handle(db,'/api/join/close',body,uid)
            uid=None
            member_cookie=''
        else:
            if action!='status' and not body.get('code'):
                raise ValueError('请先确认当前会员卡。')
            result=members.handle(db,'/api/join/'+action,body,uid or self.guest)
        result['account']=member_auth.info(db,uid) if uid else None
        if member_cookie is not None:
            ttl=member_auth.SESSION_SECONDS if member_cookie else 0
            self.next_member_cookie='tx_member='+member_cookie+'; Max-Age='+str(ttl)
        return result
    def file(self,root,name,attachment=False):
        if '\\' in name or ':' in name or '\0' in name: return self.fail(404,'找不到文件。')
        p=(root/name).resolve()
        if not p.is_relative_to(root) or not printable(p) and (attachment or p.suffix.lower() not in ['.js','.css','.wav','.woff2','.webp'] or not p.is_file()):return self.fail(404,'找不到文件。')
        kind={'.css':'text/css','.js':'text/javascript','.svg':'image/svg+xml','.html':'text/html'}.get(p.suffix.lower()) or mimetypes.guess_type(p.name)[0] or 'application/octet-stream'
        extra={'Content-Disposition':"attachment; filename*=UTF-8''"+quote(p.name)} if attachment else {}
        return self.send(p.read_bytes(),kind,extra=extra)
    def get(self):
        p=self.route
        if p.startswith('/narration/'):
            m=re.fullmatch(r'/narration/([a-f0-9]{32})\.wav',p)
            raw=narrator.audio(m[1]) if m else None
            if not raw:return self.fail(404,'音频暂不可用，请尝试设备朗读。')
            buf,status,headers=narrator.portion(raw,self.headers.get('Range'))
            return self.send(buf,'audio/wav',status,headers)
        if p.startswith('/media/') and p.endswith('.jpg'):
            with closing(connect()) as db:
                raw=media.read(db,p[7:-4],self.owner)
            if not raw:return self.fail(404,'图片已不可用。')
            return self.send(raw,'image/jpeg')
        if p=='/':p='/index.html' if self.ownerok else '/order.html'
        if p.startswith('/files/print/'):
            if not self.owner:raise PermissionError()
            return self.file(PRINT,p[len('/files/print/'):],True)
        if p=='/api/files':
            if not self.owner:raise PermissionError()
            return self.send({'files':sorted(x.relative_to(PRINT).as_posix() for x in PRINT.rglob('*') if printable(x))})
        if not self.owner and p.lower().endswith('.html') and p not in PUBLIC:
            return self.send(b'','text/plain',302,{'Location':'/login.html?to='+quote(p,safe='')})
        if p=='/favicon.ico':return self.send(b'','image/x-icon',204)
        return self.file(WEB,p.lstrip('/'))
    def hook(self):
        if self.headers.get('Transfer-Encoding') or len(self.headers.get_all('Content-Length',[]))!=1:
            return self.fail(400,'无效的通知。')
        n=int(self.headers['Content-Length'])
        if not 0<n<=262144:return self.fail(413,'通知过大。')
        raw=self.rfile.read(n)
        self.pending=[]
        if len(raw)!=n:return self.fail(400,'通知未读完。')
        if self.route=='/hooks/kry':
            try:
                ack=delivery.receive(connect,OWNER,self.headers,raw,urlsplit(self.path).query)
            except Exception:
                return self.send({'code':1,'message':'error'},status=400)
            return self.send(ack)
        key=self.route.rsplit('/',1)[-1]
        valid=checkout.notification(connect,key,self.headers,raw)
        if key=='ali':return self.send('success' if valid else 'failure','text/plain; charset=utf-8',200 if valid else 400)
        if valid:return self.send(b'','application/json',204)
        return self.send({'code':'FAIL','message':'invalid notification'},status=400)
    def business(self,p,body):
        if not self.owner:raise PermissionError()
        base=getattr(self.server,'public_base','')
        method=p.rsplit('/',1)[-1]
        if method=='status':return self.send(delivery.status(connect,base))
        if method=='sync':return self.send(delivery.sync(connect,OWNER,body.get('days')))
        return self.send(checkout.operate(connect,base,method,body))
    def post(self):
        p=self.route
        if p in ('/hooks/pay/ali','/hooks/pay/wx','/hooks/kry'):
            if not self.external and not self.loop:raise PermissionError()
            return self.hook()
        if self.headers.get('Origin') and self.headers.get('Origin')!=('https://' if self.external else 'http://')+self.host: raise PermissionError('请在本站操作。')
        if self.headers.get_content_type()!='application/json':return self.fail(415,'只接受 JSON。')
        length=int(self.headers.get('Content-Length','0'))
        max_body=3650000 if p=='/api/media/upload' and self.owner else 8192 if p=='/api/media/generate' else 2097152
        if not 0<length<=max_body:return self.fail(413,'文件过大，请缩小后重试。')
        body=json.loads(self.rfile.read(length).decode('utf-8'))
        if type(body)!=dict: raise ValueError('需要 JSON 对象。')
        if p=='/api/login':
            if not self.ownerok: return self.fail(403,'店主工作台默认仅限开店电脑访问。')
            with LOCK:
                now=time.monotonic()
                FAIL[self.addr]=[t for t in FAIL.get(self.addr,[]) if now-t<60]
                if len(FAIL[self.addr])>=8:return self.fail(429,'尝试次数过多，请稍等一分钟。')
                if not hmac.compare_digest(str(body.get('pin','')).encode(),PIN.encode()):
                    FAIL[self.addr].append(now)
                    return self.fail(403,'店主码不正确，请查看启动窗口。')
                FAIL.pop(self.addr,None)
                sid=secrets.token_hex(32)
                SESSIONS[sid]=now+43200
                self.pending.append('tx_owner='+sid+'; Max-Age=43200')
            return self.send({'ok':True})
        if p=='/api/logout':
            SESSIONS.pop(self.sid,None)
            self.pending.append('tx_owner=; Max-Age=0')
            return self.send({'ok':True})
        seg=p.split('/')
        if len(seg)<3 or seg[1]!='api':return self.fail(404,'未知请求。')
        key=seg[2]
        public=key in ('shop','join')
        if not public and not self.owner: raise PermissionError()
        if p in ('/api/media/generate','/api/media/upload'):
            # Never hold a SQLite transaction while waiting for a provider or rendering.
            if p.endswith('/generate'):
                jpeg=dish_images.generate(body)
                prepared=(media.media_key(jpeg),jpeg,True)
            else:
                prepared=media.prepare_upload(body)
            if SESSIONS.get(self.sid,0)<=time.monotonic():raise PermissionError()
            with closing(connect()) as db,db:
                result=media.save(db,*prepared)
            return self.send(result)
        if p.startswith('/api/business/'):return self.business(p,body)
        if p=='/api/backup':
            if not self.loop or body.get('confirm') is not True:raise PermissionError('仅可在开店电脑上确认导出。')
            with tempfile.TemporaryDirectory(dir=DB.parent) as tmp:
                target=Path(tmp)/'store.sqlite3'
                with closing(connect()) as source, closing(sqlite3.connect(target)) as dest:
                    source.backup(dest)
                    if dest.execute('PRAGMA quick_check').fetchone()[0]!='ok':raise ValueError('备份未通过校验，请重试。')
                return self.send(target.read_bytes(),'application/octet-stream',extra={'Content-Disposition':'attachment; filename="store.sqlite3"'})
        if p=='/api/home':
            hosts=self.server.addrs or ['127.0.0.1']
            urls=['http://%s:%s'%(host,self.server.server_port) for host in hosts]
            base=body.get('base',urls[0])
            if base not in urls:raise ValueError('请选择本机地址。')
            with closing(connect()) as db:
                stats=dict(pending=db.execute('SELECT count(*) FROM orders WHERE stage=0').fetchone()[0],active=db.execute('SELECT count(*) FROM menu WHERE sold=0 AND deleted=0').fetchone()[0])
            return self.send(dict(urls=urls,base=base,public_base=getattr(self.server,'public_base',''),lan=bool(self.server.addrs),order=qr.svg(base+'/order.html'),join=qr.svg(base+'/join.html?register=1'),ai=bool(ai.secret()),**stats))
        if p=='/api/shop/voice':return self.send(menu_voice.handle(body,self.addr))
        if p=='/api/shop/checkout-voice':
            import checkout_voice
            if length>8192:raise ValueError('请核对订单。')
            with closing(connect()) as db,db:
                db.execute('BEGIN')
                uid=member_auth.resolve(db,self.member_token) if self.member_token else None
                scope=sign('order-view:'+(uid or self.guest))
                result=checkout_voice.review(db,body,uid,scope,self.addr)
            return self.send(result)
        if p=='/api/shop/brand':
            with closing(connect()) as db:
                brand=overview.config(db)
            return self.send(dict(logo=brand['logo'],theme=brand['theme']))
        if key not in MODULES:return self.fail(404,'没有这个功能。')
        self.next_member_cookie=None
        if key=='join' and (len(seg)!=4 or length>8192):
            raise ValueError('请核对会员请求。')
        with closing(connect()) as db,db:
            if key in ('promo','media') or key in ('shop','join','members','kitchen','overview') and seg[-1] not in ('menu','past','ask','list','state','report','status','stats','history','handover'):
                db.execute('BEGIN IMMEDIATE')
            elif key in ('shop','kitchen','overview','join','members'):
                db.execute('BEGIN')
            uid=member_auth.resolve(db,self.member_token) if public and self.member_token else None
            visitor=uid or self.guest
            scope=sign('order-view:'+visitor) if public else ''
            if p=='/api/shop/resolve' and body.get('scope')!=scope:
                raise ValueError('登录状态已变化，请切换回原账号查看订单。')
            if p=='/api/shop/place':
                if 'scope' in body and body['scope']!=scope:
                    raise ValueError('登录状态已变化，请刷新后重新核对本单。')
                if not uid and body.get('member') is not None:
                    raise ValueError('请重新登录会员后核对优惠。')
                overview.order_check(db,body,visitor)
                before=db.total_changes
            if p in ('/api/kitchen/cancel','/api/kitchen/next'):
                checkout.guard(db,p,body)
                if p.endswith('/cancel') and db.execute("SELECT 1 FROM tx_takeout WHERE oid=?",(body.get('id'),)).fetchone():
                    raise ValueError('请从原外卖平台取消订单，等待同步。')
            if key=='join':
                result=self.join(db,seg[-1],body,uid)
            elif p=='/api/shop/review':
                result=reviews.submit_order_review(db,body,visitor,OWNER)
            else:
                result=MODULES[key].handle(db,p,body,visitor if public else OWNER)
            if p=='/api/shop/place':
                created=db.total_changes>before
                if created and uid:
                    member_orders.reserve(db,result['order']['id'],uid,body)
            if p in ('/api/shop/menu','/api/shop/place','/api/shop/past','/api/shop/resolve'):
                batch=[result['order']] if result.get('order') else result.get('orders',[])
                reviews.attach_order_reviews(db,batch,visitor,OWNER)
                member_orders.attach(db,batch)
                checkout.attach(db,batch)
                result['scope']=scope
            if p in ('/api/kitchen/list','/api/kitchen/history'):
                member_orders.attach(db,result['orders'])
                checkout.attach(db,result['orders'])
                delivery.attach(db,result['orders'])
            if p=='/api/shop/menu':
                result['store']=overview.config(db)
                result['member']=member_orders.wallet(db,uid) if uid else None
                result['legacy']=not uid and bool(db.execute("SELECT 1 FROM tx_members WHERE guest=? AND closed_at=''",(members._key(self.guest),)).fetchone())
            if key=='members' and ('card' in result or 'cards' in result):
                masks=member_auth.masked_by_code(db)
                for card in result.get('cards') or ([result['card']] if result.get('card') else []):
                    card['phone']=masks.get(card['code'],'')
            if p=='/api/shop/ask' and body.get('cloud') is True and result.get('ids'):
                menu_ai.prepare(db,result)
            if key in ('promo','kitchen') and seg[-1] in ('purge','save'):media.prune(db)
        if self.next_member_cookie is not None:
            self.pending.append(self.next_member_cookie)
            if p=='/api/join/bind':
                g=secrets.token_hex(16)
                self.pending.append('tx_guest='+g+sign(g)+'; Max-Age=31536000')
        if p=='/api/shop/menu':result['store']['cloud']=bool(ai.secret())
        if p=='/api/shop/ask':
            result=menu_ai.enrich(body,result,self.addr)
            result['voice']=narrator.register(result['msg'])
        return self.send(result)
    def dispatch(self,method):
        try:
            self.start()
            method()
        except PermissionError as e:self.fail(401,str(e) or '请先在开店电脑登录。')
        except (ConnectionError,TimeoutError):return
        except (json.JSONDecodeError,UnicodeError,TypeError,KeyError,OverflowError):self.fail(400,'请核对请求内容。')
        except ValueError as e:self.fail(400,str(e)[:150])
        except sqlite3.IntegrityError:self.fail(409,'该记录已更新，请刷新后再试。')
        except Exception:
            if os.environ.get('T03_DEBUG'):traceback.print_exc()
            self.fail(500,'服务暂时忙，请刷新重试。')
    def do_GET(self):self.dispatch(self.get)
    def do_POST(self):self.dispatch(self.post)
def main():
    global DB,PIN
    parser=argparse.ArgumentParser()
    parser.add_argument('--port',type=int,default=8733)
    parser.add_argument('--db',type=Path,default=DB)
    parser.add_argument('--lan',action='store_true',help='允许同网顾客点餐')
    parser.add_argument('--remote-owner',action='store_true',help='仅在受信网络允许远程店主登录')
    parser.add_argument('--open',action='store_true')
    args=parser.parse_args()
    channels.apply()
    DB=args.db.resolve()
    PIN=os.environ.get('T03_OWNER_PIN') or str(secrets.randbelow(900000)+100000)
    if not re.fullmatch('[0-9]{6,12}',PIN):raise SystemExit('店主码应为 6 至 12 位数字。')
    initialize()
    bind='0.0.0.0' if args.lan else '127.0.0.1'
    srv=ThreadingHTTPServer((bind,args.port),Handler)
    srv.addrs=ips() if args.lan else []
    srv.hosts={h+':'+str(srv.server_port) for h in list(LOCAL)+srv.addrs}
    srv.remote=args.remote_owner
    srv.public_base=public_domain(os.environ.get('T03_PUBLIC_BASE',''))
    home='http://127.0.0.1:'+str(srv.server_port)+'/'
    print('\n  陶仙居  /  T03\n\n  店主入口  '+home+'\n  本次店主码  '+PIN+'\n  请保留本窗口，按 Ctrl+C 关闭。\n',flush=True)
    for ip in srv.addrs:print('  同网顾客  http://%s:%s/order.html'%(ip,srv.server_port),flush=True)
    if srv.remote:
        for ip in srv.addrs:print('  同网店主  http://%s:%s/kitchen.html#menu'%(ip,srv.server_port),flush=True)
    if args.open:webbrowser.open(home)
    try:srv.serve_forever()
    except KeyboardInterrupt:pass
    finally:srv.server_close()
if __name__=='__main__':main()
