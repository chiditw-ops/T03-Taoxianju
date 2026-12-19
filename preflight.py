"""开店诊断使用内存菜单，不启动门店，也不读写经营记录。"""
import sys,sqlite3,os
from pathlib import Path
from contextlib import closing
ROOT=Path(__file__).resolve().parent

def main():
    import narrator,shop,ledger,qr,server,menu_voice
    print('陶仙居  /  开店设备检查\n')
    checks=[]
    def report(title,passed,detail):
        print(('  通过    ' if passed else '  待检查  ')+title+'   '+detail,flush=True)
        checks.append(passed)
    for module in ('index','kitchen','order','ledger','promo','reviews','join','members','login'):
        ok=(ROOT/'web'/(module+'.html')).is_file()
        report(module,ok,'页面文件完整' if ok else '请重新解压完整的程序包。')
    with closing(sqlite3.connect(':memory:')) as db:
        db.row_factory=sqlite3.Row
        shop.init(db)
        qs=['招牌推荐','10 元以内','想吃清淡的','想喝饮品']
        bank=[narrator.BANK/(narrator.key(shop.recommend(db,{'q':q})['msg'])+'.wav') for q in qs]
        n=sum(p.is_file() and narrator.valid(p.read_bytes()) for p in bank)
        report('点餐中文朗读',n==4,f'默认菜单常用推荐 {n}/4')
    try:
        ok=narrator.valid(narrator.synthesize(['现在可以播放中文推荐了。'])[0])
    except Exception:ok=False
    report('改价后的语音',ok,'开店电脑可离线合成。' if ok else '需要 Windows 中文语音包。也可尝试手机本地中文朗读。')
    ok=bool(ledger.audio_paths())
    report('离线语音组件',ok,'已发现模型与解释器，需用门店录音核对识别效果。' if ok else '需要语音时，请按 README.md 配置离线语音。')
    with closing(sqlite3.connect(':memory:')) as conn, conn:
        conn.row_factory=sqlite3.Row
        for module in (shop, ledger, server.reviews, server.members, server.member_auth, server.media, server.promo, server.overview, server.checkout, server.delivery):
            module.init(conn)
        clean=all(conn.execute('select count(*) from '+table).fetchone()[0]==0
                  for table in ('orders','ledger_rows','review_items','tx_members'))
        report('数据库结构',clean,'已核对空库初始状态。' if clean else '请检查安装包。')
    print('\n开店检查完成。手机点餐需用 Start-LAN.cmd，确认手机和电脑在同一可信网络后试扫桌牌。')
    return 0 if all(checks) else 1

if __name__=='__main__':sys.exit(main())
