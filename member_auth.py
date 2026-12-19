"""手机号登录、旧卡绑定与会员会话。由调用方管理事务和 HttpOnly Cookie。"""
import hashlib
import hmac
import re
import secrets
import threading
import time
from contextlib import contextmanager

import members

SESSION_SECONDS = 30 * 86400
_ROUNDS = 600_000
_WINDOW = 60
_ATTEMPTS = {}
_LOCK = threading.Lock()
_LOGIN_ERROR = "手机号或密码不正确，请重新输入。"
_EXPIRED = "登录状态已失效，请重新登录。"


def init(db):
    db.execute("""CREATE TABLE IF NOT EXISTS tx_member_key(
        id INTEGER PRIMARY KEY CHECK(id=1), secret BLOB NOT NULL)""")
    db.execute("""CREATE TABLE IF NOT EXISTS tx_accounts(
        uid TEXT PRIMARY KEY, code TEXT NOT NULL UNIQUE REFERENCES tx_members(code),
        phone_idx TEXT NOT NULL UNIQUE, phone_mask TEXT NOT NULL,
        salt BLOB NOT NULL, rounds INTEGER NOT NULL, proof BLOB NOT NULL)""")
    key = db.execute("SELECT secret FROM tx_member_key WHERE id=1").fetchone()
    if key is None and not db.execute("SELECT 1 FROM tx_accounts LIMIT 1").fetchone():
        db.execute("INSERT INTO tx_member_key VALUES(1,?)", (secrets.token_bytes(32),))
    elif key is None or not isinstance(key[0], bytes) or len(key[0]) != 32:
        raise ValueError("会员登录密钥缺失或损坏，请使用完整的门店备份。")
    db.execute("""CREATE TABLE IF NOT EXISTS tx_sessions(
        digest TEXT PRIMARY KEY, uid TEXT NOT NULL REFERENCES tx_accounts(uid) ON DELETE CASCADE,
        expires INTEGER NOT NULL)""")
    db.execute("CREATE INDEX IF NOT EXISTS tx_sessions_uid ON tx_sessions(uid)")
    db.execute("CREATE INDEX IF NOT EXISTS tx_sessions_expiry ON tx_sessions(expires)")
    db.execute("DELETE FROM tx_sessions WHERE expires<=?", (int(time.time()),))


def _phone(value):
    if isinstance(value, str) and len(value) <= 32:
        match = re.fullmatch(r"(?:\+86[ -]?)?(1[3-9][0-9][ -]?[0-9]{4}[ -]?[0-9]{4})", value.strip())
        if match:
            return re.sub(r"[ -]", "", match[1])
    raise ValueError("请输入 11 位中国大陆手机号，可加 +86。")


def phone_index(db, phone):
    number = _phone(phone)
    key = db.execute("SELECT secret FROM tx_member_key WHERE id=1").fetchone()[0]
    return hmac.new(key, number.encode("ascii"), hashlib.sha256).hexdigest()


def masked_by_code(db):
    """授权店主列表只需要卡号和脱敏号码。兼容未启用登录的独立熟客模块。"""
    if not db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='tx_accounts'").fetchone():
        return {}
    return dict(db.execute("SELECT code,phone_mask FROM tx_accounts"))


def info(db, uid):
    if not uid:
        return None
    row = db.execute("SELECT phone_mask FROM tx_accounts WHERE uid=?", (uid,)).fetchone()
    return {"phone": row[0]} if row else None


def _digest(token):
    if isinstance(token, str) and re.fullmatch(r"[0-9a-f]{64}", token):
        return hashlib.sha256(token.encode("ascii")).hexdigest()
    return None


def resolve(db, token):
    digest = _digest(token)
    if not digest:
        return None
    row = db.execute("""SELECT a.uid FROM tx_sessions s JOIN tx_accounts a ON a.uid=s.uid
                 JOIN tx_members m ON a.code=m.code
                 WHERE s.digest=? AND s.expires>? AND m.closed_at='' AND m.demo=0""",
                     (digest, int(time.time()))).fetchone()
    return row[0] if row else None


def logout(db, token):
    digest = _digest(token)
    if digest:
        db.execute("DELETE FROM tx_sessions WHERE digest=?", (digest,))


def revoke_all(db):
    """导入外部备份后调用，避免复活已失效的会话。"""
    db.execute("DELETE FROM tx_sessions")


def _new_session(db, uid):
    token = secrets.token_hex(32)
    now = int(time.time())
    db.execute("DELETE FROM tx_sessions WHERE expires<=?", (now,))
    db.execute("INSERT INTO tx_sessions(digest,uid,expires) VALUES(?,?,?)",
               (_digest(token), uid, now + SESSION_SECONDS))
    return uid, token


@contextmanager
def _limited(index, addr):
    # 在请求开始时预留名额，成功释放。失败计数不随 SQL 事务回滚。
    now = time.monotonic()
    keys = (("number", index), ("address", str(addr)))
    ticket = (now, object())
    with _LOCK:
        for key, queue in list(_ATTEMPTS.items()):
            while queue and queue[0][0] <= now - _WINDOW:
                queue.pop(0)
            if not queue:
                del _ATTEMPTS[key]
        if (len(_ATTEMPTS) >= 4096 or len(_ATTEMPTS.get(keys[0], ())) >= 6
                or len(_ATTEMPTS.get(keys[1], ())) >= 30):
            raise ValueError("尝试过于频繁，请稍等一分钟后再试。")
        for key in keys:
            _ATTEMPTS.setdefault(key, []).append(ticket)
    yield
    with _LOCK:
        for key in keys:
            if ticket in _ATTEMPTS.get(key, ()):
                _ATTEMPTS[key].remove(ticket)
                if not _ATTEMPTS[key]:
                    del _ATTEMPTS[key]


def _password(value):
    if not (isinstance(value, str) and 8 <= len(value) <= 64 and value.strip()
            and value.isprintable()):
        raise ValueError("请使用 8 到 64 个字符的密码，不能全为空格。")
    return value.encode("utf-8")


def _new_password(raw):
    salt = secrets.token_bytes(16)
    return salt, _ROUNDS, hashlib.pbkdf2_hmac("sha256", raw, salt, _ROUNDS)


def _verify(record, raw, message):
    # 不存在的号码也执行同等计算，登录错误提示保持一致。
    salt, rounds = (record["salt"], record["rounds"]) if record else (bytes(16), _ROUNDS)
    proof = hashlib.pbkdf2_hmac("sha256", raw, salt, rounds)
    if record is None or not hmac.compare_digest(proof, record["proof"]):
        raise ValueError(message)


def _guard(db, source, target, year):
    marker = members._year_key(source, year)
    db.execute("""INSERT OR IGNORE INTO tx_year_guard(marker,year)
                  SELECT ?,? WHERE EXISTS(SELECT 1 FROM tx_year_guard WHERE marker=? AND year=?)""",
               (members._year_key(target, year), year, marker, year))


def _create(db, action, body, guest, number, index, raw):
    legacy = db.execute("SELECT * FROM tx_members WHERE guest=?", (members._key(guest),)).fetchone()
    if action == "register" and legacy:
        raise ValueError("本设备已有熟客卡，请先绑定手机号，原卡权益会保留。")
    if action == "bind" and (not legacy or legacy["code"] != body.get("code")
                            or legacy["demo"] or legacy["closed_at"] or legacy["archived_at"]):
        raise ValueError("请使用原熟客卡所在的浏览器，已归档的卡需先联系店主恢复。")
    if db.execute("SELECT 1 FROM tx_accounts WHERE phone_idx=?", (index,)).fetchone():
        raise ValueError("该手机号已注册，请直接登录。")
    uid = "member:" + secrets.token_hex(32)
    now = members._now()
    if action == "register":
        # 复用原入会逻辑，生日选填、默认不订阅、一并检查本人同意。
        data = members.handle(db, "/api/join/enroll", body, uid)
        code = data["card"]["code"]
    else:
        code = legacy["code"]
        if db.execute("SELECT 1 FROM tx_accounts WHERE code=?", (code,)).fetchone():
            raise ValueError("这张卡已绑定，请使用手机号登录。")
        db.execute("UPDATE tx_members SET guest=? WHERE code=?", (members._key(uid), code))
        if members._shop_available(db):
            # 订单评价通过订单号关联，归属随原单一起迁移。旧浏览器身份不可再读。
            previous = hashlib.sha256(guest.encode()).hexdigest()
            db.execute("""INSERT OR IGNORE INTO order_checks(guest,token,moved)
                          SELECT guest,token,1 FROM orders WHERE guest=?""", (previous,))
            db.execute("UPDATE orders SET guest=? WHERE guest=?",
                       (hashlib.sha256(uid.encode()).hexdigest(), previous))
        _guard(db, members._key(guest), members._key(uid), now.year)
    _guard(db, "phone:" + index, members._key(uid), now.year)
    db.execute("""INSERT INTO tx_accounts(uid,code,phone_idx,phone_mask,salt,rounds,proof)
                  VALUES(?,?,?,?,?,?,?)""", (uid, code, index, number[:3] + "****" + number[-4:],
                                             *_new_password(raw)))
    members._event(db, code, now, "手机号入会" if action == "register" else "原卡绑定手机号")
    return uid


def _account(db, uid, code):
    record = db.execute("SELECT * FROM tx_accounts WHERE uid=?", (uid,)).fetchone()
    if not record or code != record["code"]:
        raise ValueError(_EXPIRED)
    return record


def authenticate(db, action, body, guest, uid, token, addr):
    """由服务端传入原游客身份、当前已验证的会员身份和 Cookie。此函数不提交事务。"""
    if action == "password":
        if not uid or resolve(db, token) != uid:
            raise ValueError(_EXPIRED)
        account = _account(db, uid, body.get("code"))
        with _limited(account["phone_idx"], addr):
            old, raw = _password(body.get("current_password")), _password(body.get("password"))
            _verify(account, old, "当前密码不正确。")
            if hmac.compare_digest(old, raw):
                raise ValueError("新密码需要与原密码不同。")
            db.execute("UPDATE tx_accounts SET salt=?,rounds=?,proof=? WHERE uid=?",
                       (*_new_password(raw), uid))
            db.execute("DELETE FROM tx_sessions WHERE uid=?", (uid,))
            members._event(db, account["code"], members._now(), "顾客修改密码")
    elif action in ("login", "register", "bind"):
        if uid:
            raise ValueError("请先退出当前会员账号。")
        number = _phone(body.get("phone"))
        index = phone_index(db, number)
        with _limited(index, addr):
            raw = _password(body.get("password"))
            if action == "login":
                account = db.execute("SELECT * FROM tx_accounts WHERE phone_idx=?", (index,)).fetchone()
                _verify(account, raw, _LOGIN_ERROR)
                uid = account["uid"]
            else:
                uid = _create(db, action, body, guest, number, index, raw)
    else:
        raise ValueError("未知账户操作。")
    logout(db, token)
    return _new_session(db, uid)


def close(db, uid, body, addr=""):
    """调用方必须在同一事务继续调用 members.handle(..., '/api/join/close', body, uid)。"""
    account = _account(db, uid, body.get("code"))
    if body.get("confirm") is not True:
        raise ValueError("请确认注销会员。")
    with _limited(account["phone_idx"], addr):
        _verify(account, _password(body.get("password")), "密码不正确，未注销。")
    if members._shop_available(db) and db.execute(
            "SELECT 1 FROM orders WHERE guest=? AND stage<3 LIMIT 1",
            (hashlib.sha256(uid.encode()).hexdigest(),)).fetchone():
        raise ValueError("还有未完成的订单，请在取餐或取消后再注销。")
    now = members._now()
    member = members._lookup(db, account["code"])
    if members._card(db, member, now)["coupon"] == "已核销":
        marker = members._year_key("phone:" + account["phone_idx"], now.year)
        db.execute("INSERT OR IGNORE INTO tx_year_guard(marker,year) VALUES(?,?)", (marker, now.year))
    db.execute("DELETE FROM tx_sessions WHERE uid=?", (uid,))
    db.execute("DELETE FROM tx_accounts WHERE uid=?", (uid,))
