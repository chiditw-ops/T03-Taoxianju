"""客如云门店 V2 订单状态通知。只读详情，开通订单状态推送与详情权限后生效。
协议 https://keruyun.apifox.cn/doc-374303 及 doc-374293、api-8375537。
调用方须在保存订单的事务提交后才发送回执，按平台、门店、外部订单号去重。
"""
import hashlib
import hmac
import json
import os
import re
import time
import uuid
from datetime import datetime, timedelta, timezone
from decimal import Decimal, InvalidOperation
from urllib.parse import parse_qsl

if __package__:
    from . import kry
else:
    import kry

_CST = timezone(timedelta(hours=8))
_NAMES = {"appKey", "shopIdenty", "timestamp", "version", "sign"}


def status():
    if os.getenv("T03_KRY_PUSH") != "1":
        return "未启用客如云订单推送，请确认已开通推送与订单详情权限。"
    return kry.status()


def _reject():
    raise ValueError("客如云通知校验失败。")


def _unique(pairs):
    values = dict(pairs)
    if len(values) != len(pairs):
        _reject()
    return values


def _verify(headers, raw, query):
    if not isinstance(raw, bytes) or not 0 < len(raw) <= 65536:
        _reject()
    ctype = headers.get("Content-Type") or headers.get("content-type", "")
    if ctype.split(";", 1)[0].strip().lower() != "application/json":
        _reject()
    if not isinstance(query, str) or not 0 < len(query) <= 2048:
        _reject()
    args = _unique(parse_qsl(query, keep_blank_values=True, strict_parsing=True,
                             max_num_fields=5, errors="strict"))
    if set(args) != _NAMES or args["version"] != "2.0":
        _reject()  # V1 的签名未覆盖请求体
    app, shop, token = kry._config()
    if args["appKey"] != app or args["shopIdenty"] != shop:
        _reject()
    ts = args["timestamp"]
    if not re.fullmatch(r"[0-9]{10}", ts) or abs(int(time.time()) - int(ts)) > 300:
        _reject()
    sign = args.pop("sign")
    if not re.fullmatch(r"[a-fA-F0-9]{64}", sign):
        _reject()
    prefix = "".join(k + args[k] for k in sorted(args)) + "body"
    expected = hashlib.sha256(prefix.encode() + raw + token.encode()).hexdigest()
    if not hmac.compare_digest(sign.lower(), expected):
        _reject()
    data = json.loads(raw.decode("utf-8"), object_pairs_hook=_unique)
    if type(data) is not dict or str(data.get("shopId")) != shop:
        _reject()
    return shop, data


def _long(value):
    if not re.fullmatch(r"[1-9][0-9]{0,18}", str(value)) or int(value) >= 2**63:
        _reject()
    return int(value)


def _amount(payments):
    # 平台补贴、服务费等可能导致实付与实收不同。缺少实收字段时等待补单。
    if not isinstance(payments, list) or not payments:
        raise ValueError("客如云尚未返回支付明细。")
    total = 0
    seen = set()
    for pay in payments:
        if not isinstance(pay, dict) or str(pay.get("payStatus")) != "3":
            raise ValueError("客如云支付尚未全部确认。")
        pid = _long(pay.get("paymentItemId"))
        if pid in seen:
            raise ValueError("客如云支付明细重复。")
        seen.add(pid)
        try:
            cents = Decimal(str(pay["shopActualAmount"]))
        except (KeyError, InvalidOperation):
            raise ValueError("客如云尚未返回有效的商户实收。") from None
        if not cents.is_finite() or not 0 <= cents <= 999999999 or cents != int(cents):
            raise ValueError("客如云实收金额异常。")
        total += int(cents)
    if not 0 < total <= 999999999:
        raise ValueError("请人工核对客如云实收金额。")
    return total


def _stamp(base):
    ts = _long(base.get("paymentTime") or base.get("createTime"))
    if ts >= 10**12:
        ts //= 1000
    if not 946684800 <= ts <= int(time.time()) + 300:
        _reject()
    return datetime.fromtimestamp(ts, _CST).strftime("%Y-%m-%d %H:%M:%S")


def _order(shop, data):
    op = _long(data.get("operation"))
    # 退款、部分退款、反结账等需核对独立交易，不能当撤单处理。
    if op not in (1, 13, 14, 15, 16, 26, 93):
        return None
    tid = _long(data.get("tradeId"))
    row = kry.detail(tid)
    base = row["baseInfo"]
    if str(base.get("shopId")) != shop or (base.get("id") is not None and _long(base["id"]) != tid):
        _reject()
    platform = kry.platform(base)
    if platform not in ("meituan", "eleme", "jd") or base.get("relateTradeId"):
        return None
    state = _long(base.get("tradeStatus"))
    # 以回查到的最新状态为准，避免回调乱序导致已完单重新进入后厨。
    if state in (6, 7, 8):
        action, items, amount = "cancel", [], 0
    elif state in (5, 10):
        return None
    elif op in (14, 15, 16) or op == 26 and state != 4:
        raise ValueError("客如云订单状态尚未同步。")
    elif state in (3, 4) and str(base.get("tradePayStatus")) == "3":
        action = "completed" if state == 4 else "new"
        items = kry.items(row.get("dishInfos"))
        amount = _amount(row.get("payInfos"))
    elif state in (1, 2) and op in (1, 93) or op in (1, 13) and str(data.get("tradePayStatus")) != "3":
        return None
    else:
        raise ValueError("客如云订单的支付或确认状态待同步。")
    return dict(platform=platform, order_no=kry.order_no(base), store_id=shop,
                event_id=f"kry-{shop}-{tid}-{action}", action=action, items=items,
                amount=amount, note=f"客如云 {tid}", stamp=_stamp(base))


def notify(headers, raw_bytes, querystring):
    """返回 (订单或 None, 应答)。失败时抛出异常，不得将处理失败回复为成功。"""
    reason = status()
    if reason:
        raise ValueError(reason)
    try:
        shop, data = _verify(headers, raw_bytes, querystring)
        order = _order(shop, data)
    except (KeyError, TypeError, ValueError, OverflowError, RecursionError, AttributeError):
        raise ValueError("客如云通知或订单详情未通过核对。") from None
    return order, {"code": 0, "message": "OK", "messageUuid": uuid.uuid4().hex}
