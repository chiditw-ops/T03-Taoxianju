"""Alipay face-to-face QR checkout for a mainland merchant (RSA2 key mode).

Keys stay on the server. The caller must lock the local payment attempt and
match channel, order number, total in fen and transaction before crediting it.
The same paid notification may legally arrive more than once.
"""

import base64
import datetime as dt
import http.client
import json
import os
from pathlib import Path
import re
from urllib.parse import parse_qsl, urlencode, urlsplit

_CST = dt.timezone(dt.timedelta(hours=8))
_FIELDS = {
    'APP_ID': '应用 ID',
    'SELLER_ID': '商户 PID',
    'PRIVATE_KEY': '应用私钥文件',
    'PUBLIC_KEY': '支付宝公钥文件',
}
_STATES = {
    'WAIT_BUYER_PAY': 'pending', 'TRADE_CLOSED': 'closed',
    'TRADE_SUCCESS': 'paid', 'TRADE_FINISHED': 'paid',
}


class AliPending(ValueError):
    """No final gateway result yet. Do not release this attempt as closed."""


def _credentials():
    env = {k: os.environ.get('T03_ALI_' + k, '').strip() for k in _FIELDS}
    absent = [label for key, label in _FIELDS.items() if not env[key]]
    if absent:
        raise ValueError('请配置' + '、'.join(absent))
    if not all(re.fullmatch(r'[0-9]{16}', env[k]) for k in ('APP_ID', 'SELLER_ID')):
        raise ValueError('应用 ID 和收款方 PID 应为 16 位数字')
    try:
        from Crypto.PublicKey import RSA
        from Crypto.Hash import SHA256
        from Crypto.Signature import pkcs1_15
    except ImportError:
        raise ValueError('请在服务端安装 pycryptodome') from None

    def load(name, secret):
        try:
            path = Path(env[name])
            if not path.is_absolute() or not path.is_file():
                raise ValueError()
            with path.open('rb') as f:
                data = f.read(16385).strip()
            if not data or len(data) > 16384:
                raise ValueError()
            if not data.startswith(b'-----BEGIN'):
                data = base64.b64decode(b''.join(data.split()), validate=True)
            key = RSA.import_key(data)
            if key.has_private() != secret or key.size_in_bits() != 2048:
                raise ValueError()
            return key
        except Exception:
            raise ValueError('请检查' + _FIELDS[name] + '的绝对路径和 RSA2 格式') from None

    private = load('PRIVATE_KEY', True)
    public = load('PUBLIC_KEY', False)
    if public.n == private.n:
        raise ValueError('验签请使用支付宝公钥，不能使用应用公钥')
    return env['APP_ID'], env['SELLER_ID'], private, public


def status():
    """Local readiness only. No payment or network request is made."""
    try:
        _credentials()
        return ''
    except ValueError as exc:
        return str(exc)


def _plain(fields):
    return '&'.join(f'{key}={fields[key]}' for key in sorted(fields)
                    if fields[key] != '').encode('utf-8')


def _verify(key, message, signature):
    from Crypto.Hash import SHA256
    from Crypto.Signature import pkcs1_15
    try:
        pkcs1_15.new(key).verify(SHA256.new(message), base64.b64decode(signature, validate=True))
    except (ValueError, TypeError):
        raise ValueError('支付宝签名校验失败') from None


def _unique(pairs):
    obj = dict(pairs)
    if len(obj) != len(pairs):
        raise ValueError('支付宝数据包含重复字段')
    return obj


def _response(body, name, public):
    # Verify the exact bytes of the response member, including escaping,
    # whitespace and nested objects. Re-serializing JSON changes its signature.
    try:
        source = body.decode('utf-8')
        decoder = json.JSONDecoder(object_pairs_hook=_unique, parse_float=str)
        root = decoder.decode(source)
        if not isinstance(root, dict) or not isinstance(root.get(name), dict):
            raise ValueError()
        cursor = source.index('{') + 1
        for _ in root:
            key, cursor = decoder.raw_decode(source, re.compile(r'\s*').match(source, cursor).end())
            start = re.compile(r'\s*:\s*').match(source, cursor).end()
            _, end = decoder.raw_decode(source, start)
            if key == name:
                _verify(public, source[start:end].encode('utf-8'), root.get('sign'))
                return root[name]
            cursor = source.index(',', end) + 1
    except (ValueError, AttributeError, TypeError, RecursionError):
        pass
    raise ValueError('支付宝响应格式或签名校验失败')


def _post(fields):
    conn = http.client.HTTPSConnection('openapi.alipay.com', timeout=8)
    try:
        conn.request('POST', '/gateway.do', urlencode(fields).encode('ascii'),
                     {'Content-Type': 'application/x-www-form-urlencoded;charset=utf-8'})
        response = conn.getresponse()
        data = response.read(524289)
        if response.status != 200 or not data or len(data) > 524288:
            raise ValueError('支付宝网关响应异常，请查单确认')
        return data
    except (OSError, http.client.HTTPException):
        raise AliPending('支付宝暂未返回结果，请稍后查单') from None
    finally:
        conn.close()


def _number(value):
    if not isinstance(value, str) or not re.fullmatch(r'[A-Za-z0-9_.-]{1,64}', value):
        raise ValueError('支付宝商户订单号格式有误')
    return value


def _request(action, out_no, options=None, notify_url=None):
    biz = {'out_trade_no': _number(out_no)}
    app, seller, private, public = _credentials()
    from Crypto.Hash import SHA256
    from Crypto.Signature import pkcs1_15
    if options:
        biz.update(options, seller_id=seller)
    fields = {
        'app_id': app, 'method': 'alipay.trade.' + action,
        'format': 'JSON', 'charset': 'utf-8', 'sign_type': 'RSA2',
        'timestamp': dt.datetime.now(_CST).strftime('%Y-%m-%d %H:%M:%S'),
        'version': '1.0',
        'biz_content': json.dumps(biz, ensure_ascii=False, separators=(',', ':')),
    }
    if notify_url:
        fields['notify_url'] = notify_url
    signed = pkcs1_15.new(private).sign(SHA256.new(_plain(fields)))
    fields['sign'] = base64.b64encode(signed).decode('ascii')
    result = _response(_post(fields), 'alipay_trade_' + action + '_response', public)
    if result.get('code') != '10000':
        if result.get('sub_code') == 'ACQ.TRADE_NOT_EXIST':
            raise AliPending('支付宝交易尚未生成，请等待扫码或稍后查单')
        code = str(result.get('sub_code') or result.get('code', ''))
        code = code if re.fullmatch(r'[\w.-]{1,80}', code, flags=re.ASCII) else 'UNKNOWN'
        raise ValueError('支付宝业务未成功（' + code + '），请核对商户后台')
    if (result.get('out_trade_no') != out_no or result.get('app_id', app) != app
            or result.get('seller_id', seller) != seller):
        raise ValueError('支付宝订单或收款方信息不匹配')
    return result


def create(out_no, cents, subject, notify_url):
    """Return a signed Alipay QR payload. Never marks an order paid."""
    if type(cents) is not int or not 1 <= cents <= 999999999:
        raise ValueError('支付宝金额须为正整数分且不超过 9999999.99 元')
    if not isinstance(subject, str) or not subject.strip() or len(subject) > 128:
        raise ValueError('请提供 1 至 128 个字符的商品名称')
    url = urlsplit(notify_url)
    if url.scheme != 'https' or not url.hostname or url.username is not None or url.fragment:
        raise ValueError('请配置 HTTPS 支付宝回调地址')
    payload = _request('precreate', out_no, {
        'total_amount': f'{cents // 100}.{cents % 100:02d}',
        'subject': subject.strip(), 'timeout_express': '15m',
        'qr_code_timeout_express': '15m',
        'product_code': 'FACE_TO_FACE_PAYMENT',
    }, notify_url)
    qr = payload.get('qr_code')
    if not isinstance(qr, str) or not qr.strip() or len(qr) > 2048:
        raise ValueError('支付宝未返回有效的收款码')
    return qr


def _result(data):
    out_no = _number(data.get('out_trade_no'))
    raw = str(data.get('total_amount', ''))
    if not re.fullmatch(r'[0-9]{1,7}(?:\.[0-9]{1,2})?', raw):
        raise ValueError('支付宝订单金额格式有误')
    whole, _, fraction = raw.partition('.')
    cents = int(whole) * 100 + int(fraction.ljust(2, '0'))
    if not cents or data.get('trans_currency', 'CNY') != 'CNY':
        raise ValueError('支付宝订单金额或币种有误')
    state = _STATES.get(data.get('trade_status'))
    transaction = data.get('trade_no', '')
    if not state or not isinstance(transaction, str):
        raise ValueError('支付宝交易状态异常')
    if state == 'paid' and not re.fullmatch(r'[0-9]{16,64}', transaction):
        raise ValueError('支付宝交易号缺失或有误')
    if data.get('additional_status') == 'SELLER_NOT_RECEIVED':
        raise AliPending('支付宝收款方尚未到账，请核对收款状态')
    if state == 'paid' and any(
            data.get(k) and not re.fullmatch(r'0+(?:\.0+)?', str(data[k]))
            for k in ('refund_fee', 'refund_amount')):
        raise ValueError('支付宝交易涉及退款，请核对商户账单')
    return dict(state=state, out_no=out_no, cents=cents, transaction=transaction)


def query(out_no):
    return _result(_request('query', out_no))


def close(out_no):
    """Only a verified close success permits a new checkout attempt."""
    _request('close', out_no)
    return True


def notify(headers, raw_bytes):
    """Verify Alipay's form notification. The caller handles idempotency."""
    if not isinstance(raw_bytes, bytes) or not 0 < len(raw_bytes) <= 65536:
        raise ValueError('支付宝回调大小有误')
    if headers:
        content_type = next((v for k, v in headers.items() if k.lower() == 'content-type'), '')
        if content_type and content_type.split(';')[0].strip().lower() != 'application/x-www-form-urlencoded':
            raise ValueError('支付宝回调应为表单')
    try:
        pairs = parse_qsl(raw_bytes.decode('utf-8'), strict_parsing=True,
                          errors='strict', keep_blank_values=True, max_num_fields=128)
        data = _unique(pairs)
        if any(not re.fullmatch(r'[A-Za-z0-9_.-]+', k) for k in data):
            raise ValueError()
        sign = data.pop('sign')
        if data.pop('sign_type') != 'RSA2' or data.get('charset', 'utf-8').lower() != 'utf-8':
            raise ValueError()
    except (KeyError, ValueError):
        raise ValueError('支付宝回调格式或签名类型有误') from None
    app, seller, _, public = _credentials()
    _verify(public, _plain(data), sign)
    if data.get('app_id') != app or data.get('seller_id') != seller:
        raise ValueError('支付宝回调的应用或收款方不匹配')
    return _result(data)
