"""从本地旧版 T03 文件夹或备份复制升级。源文件只读，先校验新库，确认后替换。"""
import sys, os, sqlite3, tempfile, datetime, secrets
from pathlib import Path
from contextlib import closing
import server

def check(db):
    if db.execute("PRAGMA quick_check").fetchone()[0]!='ok':raise ValueError('数据库校验失败。')
    for table,cols in {'menu':{'id','name','price','category','note','photo','sold','rev'},'orders':{'guest','items','stage','total','token'},'meta':{'id','value'}}.items():
        if not cols.issubset({r[1] for r in db.execute('PRAGMA table_info('+table+')')}):raise ValueError('不属于此版本的陶仙居数据库。')
    if db.execute("SELECT name FROM sqlite_master WHERE type='trigger' LIMIT 1").fetchone():raise ValueError('不支持带额外触发器的外部文件。')
    if not db.execute("SELECT 1 FROM meta WHERE id='guest'").fetchone():raise ValueError('无法识别原有顾客身份凭据。')
    return {k:db.execute('SELECT count(*) FROM '+k).fetchone()[0] for k in ('orders','menu')}

def copy_db(path,dest):
    with closing(sqlite3.connect(path.as_uri()+'?mode=ro',uri=True,timeout=4)) as a,closing(sqlite3.connect(dest,timeout=4)) as b:
        a.execute('PRAGMA trusted_schema=OFF')
        info=check(a)
        a.backup(b)
        b.execute('PRAGMA journal_mode=DELETE')
        return info
def source_db(s):
    p=Path(s.strip().strip('"')).expanduser().resolve()
    if p.is_dir():
        for path in (p/'data'/'store.sqlite3',p/'T03'/'data'/'store.sqlite3',p/'store.sqlite3'):
            if path.is_file():return path
    if not p.is_file():raise ValueError('未找到数据库。请拖入旧版 T03 文件夹或本机备份文件。')
    return p

def migrate(src,dest,confirm):
    src=src.resolve();dest=dest.resolve()
    if src==dest:raise ValueError('当前就是这个数据库，无需重复导入。')
    dest.parent.mkdir(exist_ok=True,parents=True)
    with tempfile.TemporaryDirectory(dir=dest.parent) as work:
        task=Path(work)/'candidate.sqlite3'
        info=copy_db(src,task)
        orig=server.DB,server.GUEST_SECRET
        try:
            server.DB=task
            server.initialize()
            with closing(server.connect()) as db:
                if info!=check(db) or db.execute('PRAGMA foreign_key_check').fetchone():raise ValueError('升级校验失败，原文件未动。')
                import member_auth
                member_auth.revoke_all(db)
                db.commit()
                db.execute('PRAGMA wal_checkpoint(TRUNCATE)')
                db.execute('PRAGMA journal_mode=DELETE')
        finally:server.DB,server.GUEST_SECRET=orig
        print('已核对菜品记录',info['menu'],'条，历史订单',info['orders'],'笔。')
        print('目标位置',dest)
        if not confirm():return False
        backup=None
        if dest.exists():
            backup=dest.with_name('before-'+datetime.datetime.now().strftime('%Y%m%d-%H%M%S')+'-'+secrets.token_hex(3)+'.sqlite3')
            with closing(sqlite3.connect(dest,timeout=3)) as db:
                db.execute('PRAGMA wal_checkpoint(TRUNCATE)')
                db.execute('PRAGMA journal_mode=DELETE')
            copy_db(dest,backup)
            print('原数据备份',backup)
        if any(Path(str(dest)+suffix).exists() for suffix in ['-wal','-shm','-journal']):
            raise ValueError('请关闭正在使用该数据库的所有服务再重试。')
        os.replace(task,dest)
        return True
if __name__=='__main__':
    try:
        print('请先关闭新旧版所有开店窗口。仅导入你自己的门店备份。')
        src=source_db(input('请把旧版 T03 文件夹或备份文件拖到这里，然后按回车\n> '))
        print('读取自',src)
        if migrate(src,server.DB,lambda:input('导入将替换本机当前业务数据，不会合并。确认请输入 YES，其他输入取消\n> ').strip()=='YES'):
            print('迁移成功，请运行 Start.cmd 或 Start-LAN.cmd。')
        else:print('操作已取消。')
    except Exception as e:
        print('迁移未完成。',str(e))
        sys.exit(1)
