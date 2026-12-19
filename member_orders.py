"""扫码点餐的会员权益，由门店交易所在的同一个 SQLite 写事务控制。

下单锁定优惠，取消释放。只有实际完单才新增会员消费，账本据此读取折后实收。
"""
import hashlib
from datetime import datetime


def init(db):
    # 允许单独初始化点餐模块。会员卡表在服务启动时稍后创建。
    db.execute("""CREATE TABLE IF NOT EXISTS tx_member_orders(
        order_id INTEGER PRIMARY KEY REFERENCES orders(id),
        code TEXT, placed TEXT NOT NULL,
        price INTEGER NOT NULL CHECK(price>0),
        spent INTEGER NOT NULL CHECK(spent>=0 AND spent%10=0),
        coupon INTEGER NOT NULL CHECK(coupon=0 OR (coupon=500 AND price>=1800)),
        paid INTEGER NOT NULL CHECK(paid>0 AND paid=price-spent*10-coupon),
        receipt INTEGER UNIQUE, canceled INTEGER NOT NULL DEFAULT 0 CHECK(canceled IN (0,1)),
        CHECK(receipt IS NULL OR canceled=0)
    )""")
    db.execute("""CREATE INDEX IF NOT EXISTS tx_open_member_orders ON tx_member_orders(code)
        WHERE receipt IS NULL AND canceled=0""")
    db.execute("""CREATE UNIQUE INDEX IF NOT EXISTS tx_member_order_year
        ON tx_member_orders(code,substr(placed,1,4)) WHERE coupon>0 AND canceled=0""")


def holds(db, year, code=None):
    """按卡汇总锁定额。未到账的未来积分不能用于另一笔订单。"""
    condition = "" if code is None else " AND code=?"
    params = (str(year),) if code is None else (str(year), code)
    rows = db.execute("""SELECT code, COALESCE(SUM(spent),0),
                      MAX(CASE WHEN coupon>0 AND substr(placed,1,4)=? THEN 1 ELSE 0 END)
                      FROM tx_member_orders WHERE receipt IS NULL AND canceled=0"""
                      + condition + " GROUP BY code", params)
    return {k: (points, bool(voucher)) for k, points, voucher in rows}


def require_settled(db, code):
    if db.execute("""SELECT 1 FROM tx_member_orders
                  WHERE code=? AND receipt IS NULL AND canceled=0 LIMIT 1""", (code,)).fetchone():
        raise ValueError("此卡还有未完成的订单，请先完成或取消订单。")


def _member(db, uid):
    from members import _key
    if not uid:
        return None
    return db.execute("""SELECT * FROM tx_members WHERE guest=?
                      AND demo=0 AND closed_at=''""", (_key(uid),)).fetchone()


def wallet(db, uid):
    from members import _card, _now
    m = _member(db, uid)
    if not m:
        return None
    c = _card(db, m, _now())
    return dict(code=c["code"], points=c["points"], coupon=c["coupon"],
                held_points=c["held_points"], archived=bool(c["archived"]))


def reserve(db, order_id, uid, body):
    """只能在新订单写入后调用，不接受客户端给出的折扣或积分收益。"""
    from members import _card
    m = _member(db, uid)
    if not m or m["archived_at"]:
        if body.get("member") is not None:
            raise ValueError("会员卡已变更或暂停使用，请重新核对订单。")
        return
    order = db.execute("SELECT guest,stamp,total,stage FROM orders WHERE id=?", (order_id,)).fetchone()
    if not order or order["stage"] != 0 or order["guest"] != hashlib.sha256(uid.encode()).hexdigest():
        raise ValueError("无法核对此会员订单，请刷新后重试。")
    if db.execute("SELECT 1 FROM tx_member_orders WHERE order_id=?", (order_id,)).fetchone():
        raise ValueError("会员订单已经登记，请查看原单。")
    price = order["total"]
    offer = body.get("member")
    spent = coupon = 0
    if offer is not None:
        if (not isinstance(offer, dict) or offer.get("code") != m["code"] or
                type(offer.get("spent")) is not int or type(offer.get("coupon")) is not bool or
                type(offer.get("paid")) is not int):
            raise ValueError("会员身份或优惠选项有变，请重新核对。")
        card = _card(db, m, datetime.fromisoformat(order["stamp"]))
        spent = offer["spent"]
        if spent < 0 or spent % 10 or spent > card["points"]:
            raise ValueError("可用积分有变，每 10 积分抵 1 元，请重新核对。")
        if offer["coupon"]:
            if price < 1800 or card["coupon"] != "可使用":
                raise ValueError("生日券当前不可用，请检查订单金额和用券记录。")
            coupon = 500
    paid = price - spent * 10 - coupon
    if paid < 1 or (offer is not None and offer["paid"] != paid):
        raise ValueError("折后金额有变，实付须大于零，请重新核对。")
    db.execute("""INSERT INTO tx_member_orders(order_id,code,placed,price,spent,coupon,paid)
                  VALUES(?,?,?,?,?,?,?)""", (order_id, m["code"], order["stamp"], price, spent, coupon, paid))


def complete(db, order_id):
    """锁定的生日券按下单年消耗，实收、积分和消费次数按完单日登记。"""
    row = db.execute("""SELECT m.*,o.total,o.stage,o.changed_at FROM tx_member_orders m
                        JOIN orders o ON o.id=m.order_id WHERE m.order_id=?""", (order_id,)).fetchone()
    if not row or row["receipt"] is not None:
        return
    if row["canceled"] or row["stage"] != 3 or row["price"] != row["total"] or not row["changed_at"]:
        raise ValueError("会员订单状态或金额已变更，未登记消费。")
    member = db.execute("""SELECT 1 FROM tx_members WHERE code=? AND demo=0
                           AND closed_at='' AND archived_at=''""", (row["code"],)).fetchone()
    if not member:
        raise ValueError("当前会员状态已变更，无法完成订单。")
    active = db.execute("""SELECT COALESCE(SUM(earned-spent),0) FROM tx_receipts
                        WHERE code=? AND voided IS NULL""", (row["code"],)).fetchone()[0]
    reserved = db.execute("""SELECT SUM(spent) FROM tx_member_orders
                          WHERE code=? AND receipt IS NULL AND canceled=0""", (row["code"],)).fetchone()[0]
    if active < reserved:
        raise ValueError("预留积分与消费记录不符，请核对会员交易。")
    receipt = db.execute("""INSERT INTO tx_receipts
            (token,code,at,price,spent,coupon,paid,earned,coupon_year)
            VALUES(?,?,?,?,?,?,?,?,?)""",
            (f"order:{order_id}", row["code"], row["changed_at"], row["price"], row["spent"],
             row["coupon"], row["paid"], row["paid"] // 100, row["placed"][:4] if row["coupon"] else None))
    db.execute("""INSERT INTO tx_presented(order_id,code,at,receipt) VALUES(?,?,?,?)""",
               (order_id, row["code"], row["changed_at"], receipt.lastrowid))
    db.execute("UPDATE tx_member_orders SET receipt=? WHERE order_id=?", (receipt.lastrowid, order_id))


def cancel(db, order_id):
    db.execute("""UPDATE tx_member_orders SET canceled=1 WHERE order_id=? AND receipt IS NULL
                  AND EXISTS(SELECT 1 FROM orders WHERE id=? AND stage=4)""", (order_id,order_id))


def attach(db, orders):
    """仅在与会员相关的订单上附加折后金额。取消单保留原报价，不产生积分。"""
    if not orders:
        return orders
    lookup = {o["id"]:o for o in orders}
    for order in orders:
        order.pop("member_pay", None)
    # 结算后统一读取有效消费，兼顾由店主手工补登、撤销的旧单。
    receipts = db.execute("""SELECT COUNT(*) FROM sqlite_master WHERE type='table'
                           AND name IN ('tx_presented','tx_receipts')""").fetchone()[0] == 2
    keys = list(lookup)
    for offset in range(0,len(keys),400):
        part = keys[offset:offset+400]
        placeholders = ",".join("?" for _ in part)
        sql = f"""SELECT order_id,code,spent,coupon,paid,CASE WHEN canceled=1 THEN 0 ELSE paid/100 END earned
                  FROM tx_member_orders WHERE receipt IS NULL AND order_id IN ({placeholders})"""
        if receipts:
            sql += f""" UNION ALL
                   SELECT p.order_id,p.code,r.spent,r.coupon,r.paid,r.earned
                   FROM tx_presented p JOIN tx_receipts r ON r.id=p.receipt
                   WHERE r.voided IS NULL AND p.order_id IN ({placeholders})"""
        for r in db.execute(sql, part+part if receipts else part):
            lookup[r["order_id"]]["member_pay"] = dict(
                code=r["code"] or "", spent=r["spent"], coupon=r["coupon"], paid=r["paid"],
                earned=r["earned"])
    return orders
