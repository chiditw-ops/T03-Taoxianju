"""店主上传的物料保存在店内数据库，顾客只可访问已发布菜品的图片和当前门店标志。"""
import base64, hashlib, re, struct, time
from pathlib import Path
from functools import lru_cache
REGEX = re.compile(r'img_[0-9a-f]{64}')

@lru_cache(maxsize=1)
def packaged_images():
    """配图在客户端压缩前的 SHA-256，与文件名无关。"""
    directory=Path(__file__).resolve().parent/'web'/'assets'
    old=Path(__file__).with_name('legacy_dish_hashes.txt')
    digests=set(old.read_text(encoding='ascii').split()) if old.exists() else set()
    digests.update(hashlib.sha256(f.read_bytes()).hexdigest() for f in directory.rglob('*.jpg'))
    return frozenset(digests)

def init(db):
    db.execute('CREATE TABLE IF NOT EXISTS media(key TEXT PRIMARY KEY, jpeg BLOB NOT NULL, stamp INTEGER NOT NULL)')
    if not any(c[1]=='known_ai' for c in db.execute('PRAGMA table_info(media)')):
        db.execute('ALTER TABLE media ADD COLUMN known_ai INTEGER NOT NULL DEFAULT 0')
        for key,jpeg in db.execute('SELECT key,jpeg FROM media'):
            if key[4:] in packaged_images() or has_marker(jpeg):
                db.execute('UPDATE media SET known_ai=1 WHERE key=?',(key,))

def has_marker(raw):
    return b'<AIGC:AIGC>' in raw or b'trainedAlgorithmicMedia' in raw or b'compositeWithTrainedAlgorithmicMedia' in raw

def known_ai(db,key):
    """标记只表示有来源信息，未命中不等于确认实拍。"""
    if not isinstance(key,str) or not REGEX.fullmatch(key):return False
    if key[4:] in packaged_images():return True
    if not db.execute("SELECT 1 FROM sqlite_master WHERE name='media' AND type='table'").fetchone():return False
    return bool(db.execute('SELECT 1 FROM media WHERE key=? AND known_ai=1',(key,)).fetchone())
def valid_key(db,key):
    return bool(isinstance(key,str) and REGEX.fullmatch(key) and db.execute('SELECT 1 FROM media WHERE key=?',(key,)).fetchone())
def _jpeg(buf):
    if not (buf.startswith(b'\xff\xd8\xff') and buf.endswith(b'\xff\xd9')):return False
    i=2
    size=None
    while i+4<len(buf):
        if buf[i]!=255:return False
        flag=buf[i+1]
        n=int.from_bytes(buf[i+2:i+4],'big')
        if n<2 or i+2+n>len(buf):return False
        if flag in (192,193,194) and n>=8:
            size=struct.unpack('>HH',buf[i+5:i+9])
        if flag==218:
            return size and min(size)>0 and max(size)<=3000 and len(buf)>i+n+5
        i+=n+2
    return False
def media_key(raw):
    return 'img_'+hashlib.sha256(raw).hexdigest()
def prepare_upload(body):
    data=body.get('jpeg')
    if not isinstance(data,str) or len(data)>3600000:raise ValueError('文件过大，请换一张小图。')
    try:raw=base64.b64decode(data,validate=True)
    except Exception:raise ValueError('图片读取失败。') from None
    if not _jpeg(raw):raise ValueError('图片无法解码，请使用 JPG、PNG 或 WebP。')
    key=media_key(raw)
    digest=body.get('originalSHA256')
    marked=(body.get('aiMarker') is True or has_marker(raw) or key[4:] in packaged_images()
            or (isinstance(digest,str) and digest in packaged_images()))
    # Preserve the upload identity so that an unmarked re-upload cannot reset an AI flag.
    if marked and not (key[4:] in packaged_images() and b'tx:VisibleLabel="AI-1"' in raw[:1024]):
        import dish_images
        raw=dish_images.watermark(raw,generated=False)
    return key,raw,marked
def save(db,key,raw,marked):
    if not _jpeg(raw):raise ValueError('未能取得有效的菜品图片。')
    db.execute('''INSERT INTO media(key,jpeg,stamp,known_ai) VALUES(?,?,?,?)
        ON CONFLICT(key) DO UPDATE SET stamp=excluded.stamp,
        jpeg=CASE WHEN excluded.known_ai=1 AND (media.known_ai=0 OR
            instr(substr(media.jpeg,1,1024),'tx:VisibleLabel="AI-1"')=0) THEN excluded.jpeg ELSE media.jpeg END,
        known_ai=max(media.known_ai,excluded.known_ai)''',(key,raw,int(time.time()),int(marked)))
    return {'key':key,'knownAI':known_ai(db,key)}
def handle(db,path,body,user):
    if path!='/api/media/upload':raise ValueError('没有这个上传操作。')
    return save(db,*prepare_upload(body))
@lru_cache(maxsize=8)
def _legacy_label(raw):
    # Old backups only had an AI flag. Serve a marked copy, preserving the original backup.
    import dish_images
    return dish_images.watermark(raw,generated=False)
def read(db,key,owner):
    if not isinstance(key,str) or not REGEX.fullmatch(key):return
    if not owner and not db.execute('''SELECT 1 FROM menu WHERE deleted=0 AND photo=?
            UNION ALL SELECT 1 FROM store_settings WHERE singleton=1 AND logo=? LIMIT 1''',(key,key)).fetchone():return
    row=db.execute('SELECT jpeg,known_ai FROM media WHERE key=?',(key,)).fetchone()
    if not row:return None
    if row[1] and b'tx:VisibleLabel="AI-1"' not in row[0][:1024]:return _legacy_label(row[0])
    return row[0]
def prune(db):
    # 编辑草稿预留 24 小时。回收站、有效菜单及图文作品共享的物料保留。
    db.execute('''DELETE FROM media WHERE stamp<? AND NOT EXISTS(SELECT 1 FROM menu WHERE photo=media.key)
        AND NOT EXISTS(SELECT 1 FROM store_settings WHERE logo=media.key)
        AND NOT EXISTS(SELECT 1 FROM promo_cards WHERE instr(data,media.key)>0)''',(int(time.time())-86400,))
