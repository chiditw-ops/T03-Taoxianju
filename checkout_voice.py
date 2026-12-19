"""只朗读门店已发布菜品和核算出的金额，不收备注、客户姓名或任意朗读稿。"""
import re
import time
import threading
from collections import deque
import narrator
from shop import integer
import member_orders

_recent = deque()
_gate = threading.Lock()


def _limit(addr):
    now = time.monotonic()
    with _gate:
        while _recent and _recent[0][0] <= now - 60:
            _recent.popleft()
        if len(_recent) >= 80 or sum(key == addr for _, key in _recent) >= 16:
            raise ValueError('朗读请求较多，请稍后重试。')
        _recent.append((now, addr))


def _price(cents):
    whole, rest = divmod(cents, 100)
    jiao, fen = divmod(rest, 10)
    return f'{whole}元' + (f'{jiao}角' if jiao else '') + (f'{fen}分' if fen else '')


def review(db, body, uid, scope, addr):
    _limit(addr)
    if set(body) != {'kind','items','table','scope','coupon','spent','due'} or body['scope'] != scope:
        raise ValueError('请重新核对订单。')
    kind, table, rows = body['kind'], body['table'], body['items']
    if kind not in ('堂食','打包') or not isinstance(table, str) or not re.fullmatch(r'[\u4e00-\u9fffA-Za-z0-9_-]{0,12}', table):
        raise ValueError('请核对用餐方式和桌号。')
    if not isinstance(rows, list) or not 1 <= len(rows) <= 30:
        raise ValueError('请先选菜。')
    seen, parts, total, count = set(), [], 0, 0
    for row in rows:
        if not isinstance(row, dict) or set(row) != {'id','price','rev','qty'}:
            raise ValueError('请重新核对菜品。')
        key, qty = integer(row['id']), integer(row['qty'], 30)
        dish = db.execute('SELECT name,price,rev FROM menu WHERE id=? AND sold=0 AND deleted=0', (key,)).fetchone()
        if (key in seen or not dish or integer(row['price']) != dish['price']
                or integer(row['rev']) != dish['rev']):
            raise ValueError('菜品或售价有变，请重新核对。')
        seen.add(key)
        line = dish['price'] * qty
        total += line
        count += qty
        parts.append(f"{dish['name']}，{qty}份，每份{_price(dish['price'])}" + (f'，小计{_price(line)}' if qty > 1 else '') + '。')
    desk = ''
    if kind == '堂食' and table:
        # Table names are URL parameters. Only speak numeric and standard zone-number codes.
        if re.fullmatch(r'[a-zA-Z]?[0-9]{1,6}', table):
            desk = '，桌号' + table.upper().translate(str.maketrans('0123456789','零一二三四五六七八九'))
        else:
            desk = '，请核对屏幕上的桌号'
    parts.insert(0, f'请核对，{kind}{desk}，共{count}份。')
    spent, coupon = integer(body['spent'], 9999999, 0), body['coupon']
    if type(coupon) is not bool:
        raise ValueError('请核对优惠。')
    if spent or coupon:
        wallet = member_orders.wallet(db, uid)
        if (not wallet or wallet['archived'] or spent % 10 or spent > wallet['points']
                or coupon and (wallet['coupon'] != '可使用' or total < 1800)):
            raise ValueError('会员优惠有变，请重新核对。')
        parts.append(f'原价{_price(total)}。')
        if coupon:
            parts.append('生日券减五元。')
        if spent:
            parts.append(f'{spent}积分抵扣{_price(spent*10)}。')
    due = total - spent * 10 - (500 if coupon else 0)
    if integer(body['due'], 99999999) != due:
        raise ValueError('金额已变，请重新核对。')
    parts.append(f'应付{_price(due)}。尚未下单，请核对后再点确认下单。')
    chunks = ['']
    for part in parts:
        if len(chunks[-1]) + len(part) > 145:
            chunks.append('')
        chunks[-1] += part
    return {'voices': [narrator.register(chunk) for chunk in chunks], 'due': due}
