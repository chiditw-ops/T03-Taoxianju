"""陶仙居熟客卡。依赖宿主校验店主身份、分配顾客 cookie 以及管理 SQLite 事务。"""
import calendar
import hashlib
import re
import secrets
from datetime import datetime, timedelta, timezone
from decimal import Decimal, ROUND_HALF_UP
import member_orders

TZ = timezone(timedelta(hours=8))


def _now():
    return datetime.now(TZ).replace(microsecond=0, tzinfo=None)


def _stamp(now):
    return now.isoformat(sep=" ")


def _key(user):
    if not isinstance(user, str) or not user:
        raise ValueError("请启用浏览器 Cookie 后再试")
    return hashlib.sha256(("member-v1:" + user).encode()).hexdigest()


def _day(mmdd):
    if mmdd == "":
        return ""
    if not isinstance(mmdd, str) or not re.fullmatch(r"[0-9]{2}-[0-9]{2}", mmdd):
        raise ValueError("请选择生日月日")
    try:
        datetime.strptime("2000-" + mmdd, "%Y-%m-%d")
    except ValueError:
        raise ValueError("日期无效，请检查生日")
    return mmdd


def _flag(body, name):
    value = body.get(name, False)
    if type(value) is not bool:
        raise ValueError("请确认选项")
    return value


def _token(body):
    token = body.get("token")
    if not isinstance(token, str) or not re.fullmatch("[A-Za-z0-9_-]{12,80}", token):
        raise ValueError("操作编号无效，请刷新")
    return token


def init(db):
    statements = [
        """CREATE TABLE IF NOT EXISTS tx_members(
            code TEXT PRIMARY KEY, guest TEXT NOT NULL UNIQUE, joined TEXT NOT NULL,
            birthday TEXT NOT NULL DEFAULT '', demo INTEGER NOT NULL DEFAULT 0,
            subscribed INTEGER NOT NULL DEFAULT 0 CHECK(subscribed IN (0,1)))""",
        """CREATE TABLE IF NOT EXISTS tx_consent(
            id INTEGER PRIMARY KEY, code TEXT NOT NULL, at TEXT NOT NULL,
            subscribed INTEGER NOT NULL, channel TEXT NOT NULL DEFAULT '站内信')""",
        """CREATE TABLE IF NOT EXISTS tx_receipts(
            id INTEGER PRIMARY KEY, token TEXT UNIQUE NOT NULL, code TEXT NOT NULL,
            at TEXT NOT NULL, price INTEGER NOT NULL, spent INTEGER NOT NULL,
            coupon INTEGER NOT NULL, paid INTEGER NOT NULL, earned INTEGER NOT NULL,
            voided TEXT)""",
        """CREATE TABLE IF NOT EXISTS tx_inbox(
            id INTEGER PRIMARY KEY, code TEXT NOT NULL, at TEXT NOT NULL,
            content TEXT NOT NULL, token TEXT NOT NULL, consent INTEGER NOT NULL,
            UNIQUE(token,code))""",
        """CREATE UNIQUE INDEX IF NOT EXISTS tx_daily_limit
            ON tx_inbox(code,substr(at,1,10))""",
        """CREATE TABLE IF NOT EXISTS tx_presented(
            order_id INTEGER PRIMARY KEY, code TEXT NOT NULL, at TEXT NOT NULL,
            receipt INTEGER UNIQUE)""",
        """CREATE TABLE IF NOT EXISTS tx_year_guard(
            marker TEXT PRIMARY KEY, year INTEGER NOT NULL)""",
        """CREATE TABLE IF NOT EXISTS tx_member_events(
            id INTEGER PRIMARY KEY, code TEXT NOT NULL, at TEXT NOT NULL, action TEXT NOT NULL)""",
        "CREATE INDEX IF NOT EXISTS tx_member_events_code ON tx_member_events(code,id)",
        "CREATE INDEX IF NOT EXISTS tx_by_member ON tx_receipts(code,at)",
        "CREATE INDEX IF NOT EXISTS tx_consent_member ON tx_consent(code,id)",
    ]
    for statement in statements:
        db.execute(statement)
    member_orders.init(db)
    # 已有核销仍按历史交易年份计算，扫码订单可在下一年完成。
    if "coupon_year" not in {r[1] for r in db.execute("PRAGMA table_info(tx_receipts)")}:
        db.execute("ALTER TABLE tx_receipts ADD COLUMN coupon_year TEXT")
    if "voided_order" not in {r[1] for r in db.execute("PRAGMA table_info(tx_receipts)")}:
        db.execute("ALTER TABLE tx_receipts ADD COLUMN voided_order INTEGER")
    db.execute("""CREATE UNIQUE INDEX IF NOT EXISTS tx_coupon_valid_year
              ON tx_receipts(code,COALESCE(coupon_year,substr(at,1,4)))
              WHERE coupon>0 AND voided IS NULL""")
    db.execute("DROP INDEX IF EXISTS tx_coupon_once")
    existing = {x[1] for x in db.execute("PRAGMA table_info(tx_members)")}
    for column in ("archived_at", "closed_at", "label"):
        if column not in existing:
            db.execute(f"ALTER TABLE tx_members ADD COLUMN {column} TEXT NOT NULL DEFAULT ''")
    db.execute("DELETE FROM tx_year_guard WHERE year<?", (_now().year,))
def _lookup(db, code):
    if not isinstance(code, str):
        raise ValueError("请先选取熟客")
    record = db.execute("SELECT * FROM tx_members WHERE code=? AND demo=0", (code,)).fetchone()
    if not record:
        raise ValueError("未找到熟客卡")
    return record


def _event(db, code, now, label):
    db.execute("INSERT INTO tx_member_events(code,at,action) VALUES(?,?,?)", (code, _stamp(now), label))


def _year_key(key, year):
    return hashlib.sha256(f"tx21:coupon:{year}:{key}".encode()).hexdigest()


def _set_notifications(db, member, now, enabled):
    if enabled == member["subscribed"]:
        return
    db.execute("UPDATE tx_members SET subscribed=? WHERE code=?", (enabled, member["code"]))
    db.execute("INSERT INTO tx_consent(code,at,subscribed) VALUES(?,?,?)",
               (member["code"], _stamp(now), enabled))


def _card(db, m, now, days=30, *, totals=None, consent=None, sent=None, guarded=None, reserved=None):
    first = str(now.date() - timedelta(days=days-1))
    today = str(now.date())
    code = m["code"]
    summary = totals if totals is not None else db.execute("""SELECT COALESCE(SUM(earned-spent),0) AS points,
            COUNT(*) AS visits, COUNT(CASE WHEN at>=? THEN 1 END) AS purchases,
            COALESCE(SUM(CASE WHEN at>=? THEN paid END),0) AS revenue,
            MAX(at) AS last, MAX(CASE WHEN coupon>0 AND COALESCE(coupon_year,substr(at,1,4))=? THEN 1 ELSE 0 END) AS used
            FROM tx_receipts WHERE code=? AND voided IS NULL AND at<=?""",
                         (first, first, today[:4], code, _stamp(now))).fetchone()
    if guarded is None:
        guarded = db.execute("SELECT 1 FROM tx_year_guard WHERE marker=?",
                             (_year_key(m['guest'], now.year),)).fetchone()
    if reserved is None:
        reserved = member_orders.holds(db,now.year,code).get(code, (0,False))
    held_points, held_coupon = reserved
    if summary["used"] or guarded:
        coupon = "已核销"
    elif held_coupon:
        coupon = "订单已锁定"
    elif not m["birthday"]:
        coupon = "待补生日"
    elif m["birthday"][:2] == today[5:7]:
        coupon = "可使用"
    else:
        coupon = str(int(m["birthday"][:2])) + " 月可用"
    last_day = calendar.monthrange(now.year, now.month)[1]
    latest = consent or db.execute("SELECT id,at FROM tx_consent WHERE code=? ORDER BY id DESC LIMIT 1", (code,)).fetchone()
    if sent is None:
        sent = db.execute("SELECT 1 FROM tx_inbox WHERE code=? AND at>=?", (code, today)).fetchone()
    return dict(code=code, joined=m["joined"], birthday=m["birthday"],
                archived=m["archived_at"], label=m["label"],
                subscribed=bool(m["subscribed"]), consent_at=latest["at"], consent=latest["id"],
                today_sent=bool(sent), coupon=coupon, expires=f"{now.month}月{last_day}日",
                points=summary["points"]-held_points, held_points=held_points,
                visits=summary["visits"], purchases=summary["purchases"],
                last=summary["last"], revenue=summary["revenue"])


def _history(db, code):
    receipts = [dict(x) for x in db.execute("""SELECT r.id,r.at,price,spent,coupon,paid,earned,voided,
        COALESCE(p.order_id,r.voided_order) AS order_id
        FROM tx_receipts r LEFT JOIN tx_presented p ON p.receipt=r.id
        WHERE r.code=? ORDER BY r.id DESC LIMIT 30""", (code,))]
    notes = [dict(x) for x in db.execute("""SELECT at,content FROM tx_inbox
        WHERE code=? ORDER BY id DESC LIMIT 20""", (code,))]
    return dict(receipts=receipts, notes=notes)


def _shop_available(db):
    return db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='orders'").fetchone()


def _eligible(db, member, user, now):
    """入会后下的单，按与账本一致的完单日判断能否出示。"""
    if not _shop_available(db):
        return []
    return [dict(r) for r in db.execute("""SELECT o.id,o.total,o.stamp FROM orders o
        WHERE o.guest=? AND o.stamp>=? AND o.stage=3 AND o.total BETWEEN 1 AND 999999
        AND substr(COALESCE(NULLIF(o.changed_at,''),o.stamp),1,10)=?
        AND NOT EXISTS(SELECT 1 FROM tx_presented p WHERE p.order_id=o.id)
        ORDER BY o.id DESC LIMIT 10""",
        (hashlib.sha256(user.encode()).hexdigest(),member["joined"],str(now.date())))]


def _presented(db, code, now):
    if not _shop_available(db):
        return []
    return [dict(r) for r in db.execute("""SELECT o.id,o.total,o.stamp FROM orders o
        JOIN tx_presented p ON o.id=p.order_id
        WHERE p.code=? AND p.receipt IS NULL AND o.stage=3
        AND substr(COALESCE(NULLIF(o.changed_at,''),o.stamp),1,10)=?
        ORDER BY o.id DESC""", (code,str(now.date())))]


def _guest(db, path, body, user, now):
    key = _key(user)
    member = db.execute("SELECT * FROM tx_members WHERE guest=? AND demo=0", (key,)).fetchone()
    if path not in ("status", "enroll") and "code" in body and (not member or body["code"] != member["code"]):
        raise ValueError("熟客卡已变更，请刷新")
    if member and member["archived_at"] and path not in ("status", "close"):
        raise ValueError("这张卡已归档，请联系店主恢复")
    if path == "enroll":
        if not _flag(body, "agree"):
            raise ValueError("入会需本人自愿")
        if member is None:
            birthday = _day(body.get("birthday", ""))
            subscribed = _flag(body, "subscribed")
            code = str(100000 + secrets.randbelow(900000))
            while db.execute("SELECT 1 FROM tx_members WHERE code=?", (code,)).fetchone():
                code = str(100000 + secrets.randbelow(900000))
            db.execute("""INSERT INTO tx_members(code,guest,joined,birthday,subscribed)
                VALUES(?,?,?,?,?)""", (code, key, _stamp(now), birthday, subscribed))
            db.execute("INSERT INTO tx_consent(code,at,subscribed) VALUES(?,?,?)",
                       (code, _stamp(now), subscribed))
            member = _lookup(db, code)
    elif path == "close":
        if not member or body.get("code") != member["code"] or not _flag(body, "confirm"):
            raise ValueError("请核对要注销的熟客卡")
        code = member["code"]
        member_orders.require_settled(db, code)
        # 只留当年的防重复用券摘要，不将新卡关联旧卡。
        if _card(db,member,now)["coupon"] == "已核销":
            db.execute("INSERT OR IGNORE INTO tx_year_guard(marker,year) VALUES(?,?)",
                       (_year_key(key, now.year), now.year))
        _set_notifications(db, member, now, False)
        db.execute("DELETE FROM tx_inbox WHERE code=?", (code,))
        db.execute("DELETE FROM tx_presented WHERE code=? AND receipt IS NULL", (code,))
        db.execute("UPDATE tx_presented SET code='' WHERE code=?", (code,))
        db.execute("UPDATE tx_member_orders SET code=NULL WHERE code=?", (code,))
        db.execute("""UPDATE tx_members SET guest=?,birthday='',label='',archived_at='',closed_at=?
            WHERE code=?""", ("closed:"+secrets.token_hex(32),_stamp(now),code))
        _event(db, code, now, "顾客注销")
        return {"card":None,"today":str(now.date())}
    elif path in ("subscribe", "birthday", "correct-birthday"):
        if member is None:
            raise ValueError("本设备还未加入熟客卡")
        code = member["code"]
        if path == "subscribe":
            subscribed = _flag(body, "subscribed")
            # 退订立即生效。旧页面不得凭过期的授权状态恢复订阅。
            if subscribed and "previous_consent" in body:
                latest = db.execute("SELECT max(id) FROM tx_consent WHERE code=?", (code,)).fetchone()[0]
                if body["previous_consent"] != latest:
                    raise ValueError("订阅状态已变化，请先刷新熟客卡。")
            _set_notifications(db,member,now,subscribed)
        else:
            birthday = _day(body.get("birthday", ""))
            if path == "birthday" and (member["birthday"] or not birthday):
                raise ValueError("已有生日，请使用更正功能")
            if path == "correct-birthday":
                if not _flag(body, "confirm") or body.get("previous") != member["birthday"]:
                    raise ValueError("生日已变更，请刷新后重新确认")
            db.execute("UPDATE tx_members SET birthday=? WHERE code=?", (birthday, code))
            _event(db, code, now, "顾客更新生日" if birthday else "顾客移除生日")
        member = _lookup(db, code)
    elif path == "present":
        order_id = body.get("order")
        if not member or type(order_id) is not int or not any(
                row["id"] == order_id for row in _eligible(db, member, user, now)):
            raise ValueError("仅能出示本人今日完结且尚未出示的订单")
        db.execute("INSERT INTO tx_presented(order_id,code,at) VALUES(?,?,?)",
                   (order_id, member["code"], _stamp(now)))
    elif path == "withdraw":
        order_id = body.get("order")
        if not member or type(order_id) is not int or order_id<1 or order_id>=2**63 or not db.execute(
                "DELETE FROM tx_presented WHERE code=? AND order_id=? AND receipt IS NULL",
                (member["code"], order_id)).rowcount:
            raise ValueError("该订单已登记或已撤回，请刷新")
    elif path != "status":
        raise ValueError("未知操作")
    if not member:
        return {"card": None, "today": str(now.date())}
    card = _card(db,member,now)
    del card["label"]
    return dict(card=card, today=str(now.date()),
                eligible=[] if member["archived_at"] else _eligible(db, member, user, now),
                presented=[] if member["archived_at"] else _presented(db,member["code"],now),
                **_history(db, member["code"]))


def _percent(part, whole):
    if not whole:
        return None
    return float((Decimal(100 * part) / whole).quantize(Decimal("0.1"), rounding=ROUND_HALF_UP))


def _board(db, body, now):
    days = body.get("days", 30)
    if type(days) is not int or days not in (7, 30, 90):
        raise ValueError("请选择 7、30 或 90 天")
    scope = body.get("scope", "live")
    if scope != "live":
        raise ValueError("未知数据范围")
    first = str(now.date()-timedelta(days=days-1))
    previous_first = str(now.date()-timedelta(days=days*2-1))
    previous_last = str(now.date()-timedelta(days=days))
    today = str(now.date())
    rows = db.execute("""SELECT m.*, COALESCE(SUM(t.earned-t.spent),0) AS points,
          COUNT(t.id) AS visits, COUNT(CASE WHEN t.at>=? THEN 1 END) AS purchases,
          COUNT(DISTINCT CASE WHEN t.at>=? THEN substr(t.at,1,10) END) AS visit_days,
          MAX(CASE WHEN t.at>=? AND t.at<? THEN 1 ELSE 0 END) AS prior,
          COALESCE(SUM(CASE WHEN t.at>=? THEN t.paid END),0) AS revenue,
          MAX(t.at) AS last, MAX(CASE WHEN t.coupon>0 AND COALESCE(t.coupon_year,substr(t.at,1,4))=? THEN 1 ELSE 0 END) AS used
          FROM tx_members m LEFT JOIN tx_receipts t ON t.code=m.code AND t.voided IS NULL AND t.at<=?
          WHERE m.demo=0 GROUP BY m.code
          ORDER BY m.joined DESC,m.rowid DESC""",
          (first,first,previous_first,first,first,today[:4],_stamp(now)))
    consents={r["code"]:r for r in db.execute("""SELECT code,at,id FROM tx_consent
                WHERE id IN (SELECT MAX(id) FROM tx_consent GROUP BY code)""")}
    delivered={r[0] for r in db.execute("SELECT code FROM tx_inbox WHERE at>=?",(today,))}
    guards={r[0] for r in db.execute("SELECT marker FROM tx_year_guard WHERE year=?",(now.year,))}
    held=member_orders.holds(db,now.year)
    cards=[]
    buyers=repeats=sales=closed=active=0
    prior=retained=multiple_days=0
    for m in rows:
        buyers += m['purchases']>0
        repeats += m['purchases']>=2
        multiple_days += m['visit_days']>=2
        prior += m['prior']
        retained += m['prior'] and m['purchases']>0
        sales += m['revenue']
        if m['closed_at']:
            closed+=1
            continue
        active += not m['archived_at']
        cards.append(_card(db,m,now,days,totals=m,consent=consents.get(m["code"]),
                           sent=m["code"] in delivered, guarded=_year_key(m["guest"], now.year) in guards,
                           reserved=held.get(m["code"], (0,False))))
    return dict(cards=cards, days=days, scope=scope, buyers=buyers, repeats=repeats,
                start=str(now.date() - timedelta(days=days-1)), end=str(now.date()),
                rate=_percent(repeats,buyers),
                return_days=dict(buyers=multiple_days, rate=_percent(multiple_days,buyers)),
                retention=dict(start=previous_first, end=previous_last, prior=prior,
                               returned=retained, rate=_percent(retained,prior)),
                sales=sales, closed=closed, active=active, archived=len(cards)-active,
                optins=sum(c["subscribed"] for c in cards))


def _checkout(db, member, body, now):
    token = _token(body)
    code = member["code"]
    if db.execute("SELECT 1 FROM tx_receipts WHERE token=?", (token,)).fetchone():
        raise ValueError("此笔已登记，请刷新核对")
    card = _card(db, member, now)
    price, spent = body.get("price"), body.get("spent", 0)
    if type(price) is not int or not 1 <= price <= 999999:
        raise ValueError("请输入 0.01 至 9999.99 元")
    order_id = body.get("order")
    if order_id is not None:
        if type(order_id) is not int or not any(
                r["id"] == order_id and r["total"] == price for r in _presented(db,code,now)):
            raise ValueError("该点单已登记或金额不符，请刷新核对")
    if type(spent) is not int or spent < 0 or spent % 10 or spent > card["points"]:
        raise ValueError("每 10 积分抵 1 元，不能超过可用积分")
    coupon = 500 if _flag(body, "coupon") else 0
    if coupon and (price < 1800 or card["coupon"] != "可使用"):
        raise ValueError("生日券当月满 18 元可用，每年限一张")
    paid = price - spent * 10 - coupon
    if paid < 1:
        raise ValueError("抵扣后实付金额须大于零")
    receipt = db.execute("""INSERT INTO tx_receipts(token,code,at,price,spent,coupon,paid,earned)
        VALUES(?,?,?,?,?,?,?,?)""", (token, code, _stamp(now), price, spent, coupon, paid, paid // 100))
    if order_id is not None:
        db.execute("UPDATE tx_presented SET receipt=? WHERE order_id=?", (receipt.lastrowid,order_id))


NOTICES = {
    "morning": "早安街坊！今天想吃点什么？来陶仙居坐坐，点一碗鱼籽炸酱面吧。",
    "noon": "到午饭点了，来碗拌面配豆浆？陶仙居可堂食，也可以打包带走。",
    "return": "下回路过陶仙居，欢迎来吃一碗面。结账时出示熟客卡，就能用上攒下的积分。",
}


def _send(db, member, body, now):
    code = member["code"]
    token = _token(body)
    key = body.get("notice")
    if not isinstance(key, str) or key not in NOTICES:
        raise ValueError("请选择提醒内容")
    if db.execute("SELECT 1 FROM tx_inbox WHERE token=?", (token,)).fetchone():
        raise ValueError("这条提醒已送达")
    # 只向当前仍授权、授权记录与店主预览时一致的会员写入站内信。
    consent = body.get("consent")
    if type(consent) is not int:
        raise ValueError("请刷新确认订阅")
    inserted = db.execute("""INSERT INTO tx_inbox(code,at,content,token,consent)
        SELECT m.code,?,?,?,c.id FROM tx_members m JOIN tx_consent c ON m.code=c.code
        WHERE m.code=? AND m.subscribed=1 AND c.subscribed=1 AND c.channel='站内信'
          AND c.id=? AND c.id=(SELECT MAX(id) FROM tx_consent WHERE code=m.code)
          AND NOT EXISTS(SELECT 1 FROM tx_inbox WHERE code=m.code AND at>=?)""",
                          (_stamp(now), NOTICES[key], token, code, consent, str(now.date())))
    if inserted.rowcount != 1:
        raise ValueError("未发送。顾客已退订、授权已变更或今日已提醒，请刷新")


def handle(db, path, body, user):
    if not isinstance(body, dict):
        raise ValueError("请求格式错误")
    now = _now()
    if path.startswith("/api/join/"):
        return _guest(db, path[10:], body, user, now)
    if not path.startswith("/api/members/") or not user:
        raise ValueError("店主登录后才能操作")
    action = path[13:]
    if action == "board":
        return _board(db, body, now)
    member = _lookup(db, body.get("code"))
    code = member["code"]
    if member["closed_at"]:
        raise ValueError("该卡已注销，无法继续操作")
    if member["archived_at"] and action not in ("restore", "detail"):
        raise ValueError("请先恢复此卡再操作")
    if action in ("archive","restore"):
        if not _flag(body,"confirm") or bool(member["archived_at"])!=(action=="restore"):
            raise ValueError("请确认当前状态后重试")
        if action=="archive":
            member_orders.require_settled(db,code)
            _set_notifications(db,member,now,False)
            db.execute("DELETE FROM tx_presented WHERE code=? AND receipt IS NULL",(code,))
        db.execute("UPDATE tx_members SET archived_at=? WHERE code=?", (_stamp(now) if action=="archive" else "",code))
        _event(db,code,now,"店主归档" if action=="archive" else "店主恢复")
        member = _lookup(db,code)
    elif action=="label":
        label=body.get("label")
        if label not in ("", "过早", "午市", "晚市", "打包", "堂食"):
            raise ValueError("请选择现有标签")
        if body.get("previous") != member["label"]:
            raise ValueError("标签已更改，请刷新后再试")
        db.execute("UPDATE tx_members SET label=? WHERE code=?", (label,code))
        _event(db,code,now,"店主调整分组")
        member = _lookup(db,code)
    elif action == "checkout":
        _checkout(db, member, body, now)
        if body.get("order") is not None:
            from ledger import sync_receipt
            sync_receipt(db,user,body["order"])
    elif action == "void":
        receipt_id = body.get("id")
        latest = db.execute("""SELECT id,token,earned,spent FROM tx_receipts WHERE code=? AND voided IS NULL
            ORDER BY id DESC LIMIT 1""", (code,)).fetchone()
        if type(receipt_id) is not int or not latest or latest["id"] != receipt_id or latest["token"].startswith(("seed_","order:")):
            raise ValueError("只可撤销该卡最近一笔现场登记")
        if _card(db,member,now)["points"] + latest["spent"] < latest["earned"]:
            raise ValueError("本笔积分已被订单预留，请先完成或取消相关订单。")
        order=db.execute("SELECT order_id FROM tx_presented WHERE receipt=?",(receipt_id,)).fetchone()
        db.execute("UPDATE tx_receipts SET voided=?,voided_order=? WHERE id=?",
                   (_stamp(now), order[0] if order else None, receipt_id))
        db.execute("UPDATE tx_presented SET receipt=NULL WHERE receipt=?", (receipt_id,))
        if order:
            from ledger import sync_receipt
            sync_receipt(db,user,order[0],undo=True)
    elif action == "send":
        _send(db, member, body, now)
    elif action != "detail":
        raise ValueError("未知操作")
    history = _history(db, code)
    undo = db.execute("""SELECT id,token FROM tx_receipts WHERE code=? AND voided IS NULL
        ORDER BY id DESC LIMIT 1""", (code,)).fetchone()
    events=[dict(r) for r in db.execute("""SELECT at,action FROM tx_member_events WHERE code=?
                ORDER BY id DESC LIMIT 20""",(code,))]
    return dict(card=_card(db, member, now), notices=NOTICES, presented=_presented(db,code,now), events=events,
                undo=undo["id"] if undo and not undo["token"].startswith(("seed_","order:")) else None,
                **history)
