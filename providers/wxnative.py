"""微信支付 API v3 普通商户 Native，微信支付公钥验签模式。
上层须以 out_no 锁定本店账单、核对 cents、去重 transaction，事务提交后才应答通知。
文档见 https://pay.wechatpay.cn/doc/v3/merchant/4012791891
"""
import base64
import datetime as dt
from functools import lru_cache
import http.client
import json
import os
from pathlib import Path
import re
import secrets
import time
from urllib.parse import quote, urlsplit

_FIELDS = {
    "APPID": "应用 ID", "MCHID": "商户号", "SERIAL": "商户证书序列号",
    "PRIVATE_KEY": "商户私钥路径", "PUBLIC_KEY_ID": "微信支付公钥 ID",
    "PUBLIC_KEY": "微信支付公钥路径", "API_V3_KEY": "APIv3 密钥",
}
_SCHEME = "WECHATPAY2-SHA256-RSA2048"
_MAX = 262144


@lru_cache(maxsize=4)
def _key(pem, private):
    from Crypto.PublicKey import RSA
    key = RSA.import_key(pem)
    if key.has_private() != private or key.size_in_bits() != 2048:
        raise ValueError()
    return key


def _config():
    c = {name: os.getenv("T03_WX_" + name, "") for name in _FIELDS}
    missing = [label for name, label in _FIELDS.items() if not c[name]]
    if missing:
        raise ValueError("缺少" + "、".join(missing))
    for k, pat in {"APPID": r"wx[A-Za-z0-9]{6,30}", "MCHID": r"[0-9]{6,32}",
                   "SERIAL": r"[A-Fa-f0-9]{8,64}", "PUBLIC_KEY_ID": r"PUB_KEY_ID_[A-Za-z0-9]{8,64}",
                   "API_V3_KEY": r"[A-Za-z0-9]{32}"}.items():
        if not re.fullmatch(pat, c[k]):
            raise ValueError(_FIELDS[k] + "格式不正确")
    for k in ("PRIVATE_KEY", "PUBLIC_KEY"):
        try:
            p = Path(c[k])
            if not p.is_absolute() or not p.is_file() or p.stat().st_size > 16384:
                raise ValueError()
            c[k] = _key(p.read_bytes(), k == "PRIVATE_KEY")
        except ImportError:
            raise ValueError("支付组件缺少 pycryptodome") from None
        except Exception:
            raise ValueError(_FIELDS[k] + "无效，请检查绝对路径与 RSA 2048 PEM 文件") from None
    if c["PRIVATE_KEY"].public_key() == c["PUBLIC_KEY"]:
        raise ValueError("微信支付公钥不能使用商户公钥")
    return c


def status():
    """离线自检，不代表已通过平台审核或实际联调。"""
    try:
        _config()
        return ""
    except ValueError as exc:
        return str(exc)


def _order(no):
    if not isinstance(no, str) or not re.fullmatch(r"[0-9A-Za-z_|*-]{6,32}", no):
        raise ValueError("微信商户订单号格式错误")
    return no


def _verify(c, headers, body):
    from Crypto.Hash import SHA256
    from Crypto.Signature import pkcs1_15
    h = {}
    for name, value in headers.items():
        name = name.lower()
        if name.startswith("wechatpay-"):
            if name in h or not isinstance(value, str):
                raise ValueError("微信验签头无效")
            h[name] = value
    ts, nonce = h.get("wechatpay-timestamp", ""), h.get("wechatpay-nonce", "")
    if (h.get("wechatpay-serial") != c["PUBLIC_KEY_ID"]
            or h.get("wechatpay-signature-type", _SCHEME) != _SCHEME
            or not re.fullmatch(r"[!-~]{1,128}", nonce)
            or not re.fullmatch(r"[0-9]{10}", ts) or abs(int(time.time()) - int(ts)) > 300):
        raise ValueError("微信支付签名头异常或时间偏差超过 5 分钟")
    try:
        message = f"{ts}\n{nonce}\n".encode() + body + b"\n"
        sig = base64.b64decode(h["wechatpay-signature"], validate=True)
        pkcs1_15.new(c["PUBLIC_KEY"]).verify(SHA256.new(message), sig)
    except (KeyError, TypeError, ValueError):
        raise ValueError("微信支付验签失败") from None


def _call(c, method, path, data=None, expected=200):
    from Crypto.Hash import SHA256
    from Crypto.Signature import pkcs1_15
    body = b"" if data is None else json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode()
    ts, nonce = int(time.time()), secrets.token_hex(16)
    to_sign = f"{method}\n{path}\n{ts}\n{nonce}\n".encode() + body + b"\n"
    sign = base64.b64encode(pkcs1_15.new(c["PRIVATE_KEY"]).sign(SHA256.new(to_sign))).decode()
    auth = (f'{_SCHEME} mchid="{c["MCHID"]}",nonce_str="{nonce}",timestamp="{ts}",'
            f'serial_no="{c["SERIAL"].upper()}",signature="{sign}"')
    headers = {"Accept": "application/json", "Content-Type": "application/json",
               "User-Agent": "T03-Native/1.0", "Wechatpay-Serial": c["PUBLIC_KEY_ID"],
               "Authorization": auth}
    conn = http.client.HTTPSConnection("api.mch.weixin.qq.com", timeout=8)
    try:
        conn.request(method, path, body=body or None, headers=headers)
        r = conn.getresponse()
        raw = r.read(_MAX + 1)
    except (OSError, http.client.HTTPException):
        raise ValueError("微信支付网络异常，请查单确认状态") from None
    finally:
        conn.close()
    if len(raw) > _MAX:
        raise ValueError("微信支付响应超长")
    if not 200 <= r.status < 300:
        # 非成功响应不一定包含签名。不得根据未验签错误正文改变账单状态。
        raise ValueError(f"微信支付请求失败（HTTP {r.status}），请查单确认")
    _verify(c, r.headers, raw)
    if r.status != expected or (expected == 204 and raw):
        raise ValueError("微信支付响应状态不符")
    if expected == 204:
        return True
    obj = json.loads(raw)
    if not isinstance(obj, dict):
        raise ValueError("微信支付应答格式错误")
    return obj


def create(out_no, cents, subject, notify_url):
    _order(out_no)
    if type(cents) is not int or not 0 < cents <= 2147483647:
        raise ValueError("微信支付金额必须是正整数分")
    if not isinstance(subject, str) or not subject.strip() or len(subject) > 127:
        raise ValueError("微信商品描述需在 1 至 127 个字符内")
    url = urlsplit(notify_url)
    if (url.scheme != "https" or not url.hostname or url.username is not None
            or len(notify_url) > 255 or re.search(r"[\s?#\\]", notify_url)):
        raise ValueError("需使用不含参数的 HTTPS 通知地址")
    c = _config()
    end = dt.datetime.now(dt.timezone(dt.timedelta(hours=8))) + dt.timedelta(minutes=15)
    obj = _call(c, "POST", "/v3/pay/transactions/native", {
        "mchid": c["MCHID"], "appid": c["APPID"], "description": subject,
        "out_trade_no": out_no, "notify_url": notify_url, "time_expire": end.isoformat(timespec="seconds"),
        "amount": {"total": cents, "currency": "CNY"}})
    code = obj.get("code_url")
    if not isinstance(code, str) or not re.fullmatch(r"weixin://wxpay/[!-~]{1,512}", code):
        raise ValueError("未取得有效的微信支付二维码链接")
    return code


def _result(c, obj):
    if not isinstance(obj, dict) or obj.get("appid") != c["APPID"] or obj.get("mchid") != c["MCHID"]:
        raise ValueError("微信支付应用或商户不匹配")
    state = {"SUCCESS": "paid", "CLOSED": "closed", "NOTPAY": "pending"}.get(obj.get("trade_state"))
    if not state or obj.get("trade_type", "NATIVE") != "NATIVE":
        raise ValueError("微信支付状态或交易类型需核对")
    amount = obj.get("amount") or {}
    if not isinstance(amount, dict) or amount.get("currency", "CNY") != "CNY":
        raise ValueError("微信订单金额或币种不正确")
    cents, tx = amount.get("total", 0), obj.get("transaction_id") or ""
    if type(cents) is not int or cents < 0 or not isinstance(tx, str):
        raise ValueError("微信交易信息无效")
    if state == "paid" and (not cents or amount.get("currency") != "CNY"
                            or not re.fullmatch(r"[A-Za-z0-9_-]{1,32}", tx)):
        raise ValueError("微信支付成功凭证不完整")
    return {"state": state, "out_no": _order(obj.get("out_trade_no")), "cents": cents, "transaction": tx}


def query(out_no):
    token = quote(_order(out_no), safe="")
    c = _config()
    obj = _call(c, "GET", f'/v3/pay/transactions/out-trade-no/{token}?mchid={c["MCHID"]}')
    result = _result(c, obj)
    if result["out_no"] != out_no:
        raise ValueError("微信支付查单订单号不匹配")
    return result


def close(out_no):
    token = quote(_order(out_no), safe="")
    c = _config()
    return _call(c, "POST", f"/v3/pay/transactions/out-trade-no/{token}/close",
                 {"mchid": c["MCHID"]}, expected=204)


def notify(headers, raw_bytes):
    if not isinstance(raw_bytes, bytes) or not 0 < len(raw_bytes) <= _MAX:
        raise ValueError("微信支付回调长度无效")
    c = _config()
    _verify(c, headers, raw_bytes)
    from Crypto.Cipher import AES
    try:
        env = json.loads(raw_bytes)
        res = env["resource"]
        if (env["event_type"] != "TRANSACTION.SUCCESS" or env["resource_type"] != "encrypt-resource"
                or res["algorithm"] != "AEAD_AES_256_GCM" or res["original_type"] != "transaction"):
            raise ValueError()
        encrypted = base64.b64decode(res["ciphertext"], validate=True)
        cipher = AES.new(c["API_V3_KEY"].encode(), AES.MODE_GCM, nonce=res["nonce"].encode())
        cipher.update((res.get("associated_data") or "").encode())
        obj = json.loads(cipher.decrypt_and_verify(encrypted[:-16], encrypted[-16:]))
    except (KeyError, TypeError, ValueError, AttributeError):
        raise ValueError("微信支付通知格式错误或解密失败") from None
    result = _result(c, obj)
    if result["state"] != "paid" or obj.get("trade_type") != "NATIVE":
        raise ValueError("非微信 Native 支付成功回调")
    return result
