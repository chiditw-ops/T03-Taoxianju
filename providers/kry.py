"""客如云门店订单导出 API。只读取已付款、已完成的外卖销售，供 T03 对账。

https://open.keruyun.com/docs/zh/QceVEXQBzPVmqdQuwVqZ.html?b=cater
https://gldopen.keruyun.com/docs/zh/vceUEXQBzPVmqdQuPFhX.html
https://s.apifox.cn/apidoc/docs-site/507547/api-8375537
"""
import hashlib
import http.client
import json
import os
import re
import time
from datetime import datetime, timedelta, timezone
from decimal import Decimal, InvalidOperation
from urllib.parse import urlencode

_CST = timezone(timedelta(hours=8))
_FIELDS = ('T03_KRY_APP_KEY', 'T03_KRY_SHOP_ID', 'T03_KRY_TOKEN')
_WEEK = 7 * 86400000
_LIMIT = 8 * 1024 * 1024
_SOURCES = {
    '181': 'meituan', '美团外卖': 'meituan', '美团外卖菜': 'meituan',
    'MEITUAN_TAKEOUT': 'meituan',
    '161': 'eleme', '饿了么': 'eleme', '饿了吗': 'eleme', '饿了么外卖': 'eleme',
    '淘宝闪购': 'eleme', '淘宝闪购餐饮外卖': 'eleme', 'ELE_TAKEOUT': 'eleme',
    '京东外卖': 'jd', 'JINGDONG_TAKEOUT': 'jd',
}


def _config():
    key, shop, token = (os.environ.get(k, '').strip() for k in _FIELDS)
    if not (key and shop and token):
        raise ValueError('请配置客如云 AppKey、门店 ID 和门店授权 Token')
    if not re.fullmatch(r'[1-9][0-9]{0,18}', shop) or int(shop) > 2**63-1:
        raise ValueError('客如云门店 ID 应为有效的正整数')
    if any(not v.isascii() or not v.isprintable() or ' ' in v or len(v) > 512
           for v in (key, token)):
        raise ValueError('请检查客如云 AppKey 和门店授权 Token 的格式')
    return key, shop, token


def status() -> str:
    """空字符串表示本地配置齐全。实际权限由远端 API 判断。"""
    try:
        _config()
    except ValueError as e:
        return str(e)
    return ''


def _post(config, method, params):
    key, shop, token = config
    query = dict(appKey=key, shopIdenty=shop, version='2.0', timestamp=int(time.time()))
    body = json.dumps({'shopIdenty': int(shop), **params},
                      separators=(',', ':'), ensure_ascii=False).encode('utf-8')
    prefix = ''.join(k + str(query[k]) for k in sorted(query)).encode()
    query['sign'] = hashlib.sha256(prefix + b'body' + body + token.encode()).hexdigest()
    path = '/open/v1/data/order/' + method + '?' + urlencode(query)
    # Fixed HTTPS host. Never forward a signed request across redirects.
    conn = http.client.HTTPSConnection('openapi.keruyun.com', timeout=8)
    try:
        conn.request('POST', path, body, {'Content-Type': 'application/json',
                                         'Accept': 'application/json'})
        response = conn.getresponse()
        if response.status != 200:
            raise ValueError(f'客如云订单查询失败，HTTP {response.status}')
        data = response.read(_LIMIT + 1)
        if len(data) > _LIMIT:
            raise ValueError('客如云响应过大，请缩短查询时段')
        payload = json.loads(data.decode('utf-8-sig'), parse_float=Decimal)
    except (OSError, http.client.HTTPException):
        raise ValueError('无法连接客如云，请检查网络后重试') from None
    except (UnicodeError, json.JSONDecodeError, RecursionError):
        raise ValueError('客如云返回格式异常，请稍后重试') from None
    finally:
        conn.close()
    if not isinstance(payload, dict) or str(payload.get('code')) != '0':
        # Avoid disclosing provider messages that may include credentials or PII.
        raise ValueError('客如云拒绝查询，请检查门店授权、订单接口权限和系统时间')
    return payload.get('result')


def _integer(value, field, minimum=0):
    try:
        d = Decimal(str(value))
        if d.is_finite() and minimum <= d <= 2**63-1 and d == d.to_integral_value():
            return int(d)
    except (InvalidOperation, ValueError):
        pass
    raise ValueError(f'客如云{field}格式异常，请核对原单')


def _number(value):
    s = str(value or '').strip()
    if not re.fullmatch(r'[A-Za-z0-9_.:-]{1,80}', s):
        raise ValueError('客如云订单编号无效')
    return s


def _channel(record):
    matched = {_SOURCES[str(record.get(k)).strip()] for k in
               ('source', 'sourceChild', 'sourceName', 'orderSource')
               if str(record.get(k)).strip() in _SOURCES}
    if len(matched) > 1:
        raise ValueError('客如云订单来源不一致，请核对原单')
    return next(iter(matched), None)


def _item(dish):
    if not isinstance(dish, dict) or not isinstance(dish.get('dishName'), str):
        raise ValueError('客如云菜品明细格式异常')
    name = ' '.join(dish['dishName'].split())
    if not name or len(name) > 120:
        raise ValueError('客如云菜品名称无效')
    qty = _integer(dish.get('quantity'), '菜品数量', 1)
    price = _integer(dish.get('price'), '菜品单价')
    return {'name': name, 'qty': qty, 'price': price}


def detail(trade_id: int) -> dict:
    """按回调中的 ID 向官方重新查单，拒绝跨店或多条响应。"""
    config = _config()
    oid = _integer(trade_id, '订单 ID', 1)
    result = _post(config, 'exportDetail', {'ids': [oid]})
    if not isinstance(result, list) or len(result) != 1 or not isinstance(result[0], dict):
        raise ValueError('客如云未返回唯一订单详情')
    base = result[0].get('baseInfo')
    if not isinstance(base, dict) or str(base.get('shopId')) != config[1]:
        raise ValueError('客如云订单详情与当前门店不符')
    if base.get('id') is not None and _integer(base['id'], '订单 ID', 1) != oid:
        raise ValueError('客如云订单详情与请求编号不符')
    return result[0]


def platform(base: dict):
    return _channel(base)


def items(lines: list) -> list[dict]:
    if not isinstance(lines, list) or not lines:
        raise ValueError('客如云缺少菜品明细，请核对订单查询权限')
    return [_item(d) for d in lines]


def order_no(base: dict) -> str:
    third = base.get('tpOrderId')
    return _number(third if third and third != '0' else base.get('tradeNo'))


def _event(shop, order_id, summary, detail):
    base = detail['baseInfo']
    if str(base.get('shopId')) != shop or _number(base.get('tradeNo')) != _number(summary.get('tradeNo')):
        raise ValueError('客如云订单与详情的门店或编号不符')
    platform = _channel(summary)
    if _channel(base) not in (None, platform):
        raise ValueError('客如云订单与详情的渠道不符')
    if str(base.get('tradeStatus')) != '4' or str(base.get('tradePayStatus')) != '3':
        return None
    if base.get('relateTradeId') not in (None, 0, '0', ''):
        return None
    lines = detail.get('dishInfos')
    # receivedAmount is already in fen. Neither customer payment nor the
    # sum of menu prices represents this merchant's actual receipts.
    amount = _integer(summary.get('receivedAmount'), '商户实收')
    stamp = datetime.fromtimestamp(int(summary['checkOutTime']) // 1000, _CST)
    return dict(platform=platform, order_no=order_no(base),
                store_id=shop, event_id=f'kry:{shop}:{order_id}:completed', action='completed',
                items=items(lines), amount=amount, note='客如云单号 ' + str(base['tradeNo']),
                stamp=stamp.strftime('%Y-%m-%d %H:%M:%S'))


def fetch(start_ms: int, end_ms: int) -> list[dict]:
    """按北京时间对应的支付时间补录销售。范围为含首尾的 Unix 毫秒，限最近七天。"""
    config = _config()
    shop = config[1]
    now = int(time.time() * 1000)
    if type(start_ms) is not int or type(end_ms) is not int or not (0 < start_ms <= end_ms):
        raise ValueError('请提供有效的客如云支付时间范围（毫秒）')
    if end_ms - start_ms > _WEEK or start_ms < now - _WEEK - 60000 or start_ms > now:
        raise ValueError('客如云仅支持查询最近七天的订单')
    end_ms = min(end_ms, now)
    deadline = time.monotonic() + 45

    def call(method, **params):
        if time.monotonic() > deadline:
            raise ValueError('客如云查询超时，请缩短查询时段重试')
        return _post(config, method, params)

    selected = {}
    seen = set()
    for page in range(1, 51):
        result = call('export2', timeType=2, startTime=start_ms, endTime=end_ms,
                      pageNo=page, pageSize=100)
        if not isinstance(result, dict):
            raise ValueError('客如云未返回有效订单列表')
        total = _integer(result.get('totalRows'), '订单总数')
        rows = result.get('items')
        if total == 0 and not rows and page == 1:
            return []
        if not isinstance(rows, list) or not rows or total > 5000:
            raise ValueError('客如云订单分页异常或数据过多，请缩短查询时段')
        for row in rows:
            if not isinstance(row, dict) or str(row.get('shopId', shop)) != shop:
                raise ValueError('客如云返回了无效门店订单')
            oid = _integer(row.get('orderId'), '订单 ID', 1)
            if oid in seen:
                raise ValueError('客如云分页出现重复订单，请重新查询')
            seen.add(oid)
            if str(row.get('tradeType')) != '1' or str(row.get('tradeStatus')) != '4' or not _channel(row):
                continue
            paid = _integer(row.get('checkOutTime'), '支付时间', 1)
            if not 10**12 <= paid < 10**13:
                raise ValueError('客如云应返回毫秒支付时间')
            if start_ms <= paid <= end_ms:
                selected[oid] = row
        if len(seen) == total:
            break
        if len(seen) > total:
            raise ValueError('客如云订单总数不符，请重新查询')
    else:
        raise ValueError('客如云订单页数过多，请缩短查询时段')

    ids = list(selected)
    events = []
    for i in range(0, len(ids), 10):
        batch = ids[i:i + 10]
        pending = set(batch)
        details = call('exportDetail', ids=batch)
        if not isinstance(details, list):
            raise ValueError('客如云订单详情返回格式异常')
        for detail in details:
            if not isinstance(detail, dict) or not isinstance(detail.get('baseInfo'), dict):
                raise ValueError('客如云订单详情缺少基本信息')
            base = detail['baseInfo']
            if base.get('id') is None:
                receipt = _number(base.get('tradeNo'))
                candidates = [k for k in pending if _number(selected[k].get('tradeNo')) == receipt]
                if len(candidates) != 1:
                    raise ValueError('客如云详情缺少可匹配的订单 ID')
                oid = candidates[0]
            else:
                oid = _integer(base.get('id'), '订单 ID', 1)
            if oid not in pending:
                raise ValueError('客如云返回了未请求或重复的订单详情')
            pending.remove(oid)
            event = _event(shop, oid, selected[oid], detail)
            if event:
                events.append(event)
        if pending:
            raise ValueError('客如云订单详情不全，请稍后重新查询')
    return sorted(events, key=lambda e: (e['stamp'], e['event_id']))
