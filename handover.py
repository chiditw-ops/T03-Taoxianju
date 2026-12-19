"""交班对账。按完单日逐笔核对，人工录入独立列示。"""
import datetime as dt
import json

TZ=dt.timezone(dt.timedelta(hours=8))

def inspect(db,body,owner):
    today=dt.datetime.now(TZ).date()
    try:
        day=dt.date.fromisoformat(body.get('day') or today.isoformat())
        if day>today: raise ValueError()
        tomorrow=(day+dt.timedelta(days=1)).isoformat()
    except (TypeError,ValueError,OverflowError):
        raise ValueError('请选择今天或以前的营业日。') from None
    day=day.isoformat()
    # Both sides define the population. A missing or wrongly dated line cannot
    # silently drop the source order, even if two differences cancel each other.
    rows=db.execute("""
    WITH ids AS (
      SELECT id FROM orders WHERE stage=3 AND coalesce(nullif(changed_at,''),stamp)>=?
            AND coalesce(nullif(changed_at,''),stamp)<?
      UNION SELECT order_id FROM ledger_rows WHERE owner=? AND book='own'
            AND day=? AND deleted=0 AND order_id IS NOT NULL
    )
    SELECT ids.id, o.kind, o.stage, o.total, o.items,
           coalesce(nullif(o.changed_at,''),o.stamp) AS closed,
           r.id AS line, r.day AS booked, r.cents, r.kind AS type,
           t.paid, t.earned, t.spent, t.coupon,
           (SELECT c.cents FROM tx_charge c WHERE c.oid=ids.id AND c.state='paid' LIMIT 1) AS confirmed,
           a.amount AS delivery, a.platform, f.stars, f.handled_at, f.approved_at
      FROM ids LEFT JOIN orders o ON o.id=ids.id
      LEFT JOIN ledger_rows r ON r.order_id=ids.id AND r.owner=? AND r.book='own' AND r.deleted=0
      LEFT JOIN tx_presented p ON p.order_id=ids.id
      LEFT JOIN tx_receipts t ON t.id=p.receipt AND t.voided IS NULL
      LEFT JOIN tx_takeout a ON a.oid=ids.id
      LEFT JOIN review_items f ON f.order_id=ids.id AND f.owner=? AND f.folder='inbox'
      ORDER BY ids.id DESC
    """,(day,tomorrow,owner,day,owner,owner))
    gross=discount=due=posted=done=posted_count=issues=0
    details=[]
    for row in rows:
        problems=[]
        closed=row['closed'] or ''
        live=row['stage']==3 and closed[:10]==day
        entered=row['booked']==day
        expected=row['paid'] if row['paid'] is not None else row['total']
        try:
            items=json.loads(row['items'] or '[]')
            item_sum=sum(i['price']*i['qty'] for i in items)
            brief='、'.join(f"{i['name']} × {i['qty']}" for i in items)
        except (KeyError,TypeError,ValueError):
            item_sum=None
            brief='明细待查'
        if live:
            done+=1
            gross+=row['total']
            due+=expected
            discount+=row['total']-expected
            if row['kind']=='外卖':
                if row['delivery']!=expected:problems.append('平台金额不符')
            elif item_sum!=row['total']:problems.append('菜品合计不符')
            if row['confirmed'] is not None and row['confirmed']!=expected:
                problems.append('支付回执不符')
            if row['paid'] is not None and expected+(row['coupon'] or 0)+(row['spent'] or 0)*10!=row['total']:
                problems.append('会员抵扣不符')
        if entered:
            posted_count+=1
            posted+=row['cents'] if row['type']=='sale' else -row['cents']
        if row['stage']!=3:problems.append('无对应完单')
        elif not row['line']:problems.append('未找到关联流水')
        elif not (entered and live):problems.append('入账日不符')
        if row['line'] and (row['cents']!=expected or row['type']!='sale'):
            problems.append('流水金额不符')
        issues+=int(bool(problems))
        status='未评价' if not row['stars'] else str(row['stars'])+' 星 · '+('已处理' if row['handled_at'] else '待跟进')
        details.append(dict(id=row['id'],kind=row['kind'] or '未知',time=closed[:16],name=brief,
            total=row['total'],due=expected,paid=row['cents'],line=row['line'],date=row['booked'],
            earned=row['earned'],points=row['spent'],coupon=row['coupon'],feedback=status,issues=problems))
    manual=db.execute("""SELECT coalesce(sum(CASE WHEN kind='sale' THEN cents ELSE 0 END),0),
            coalesce(sum(CASE WHEN kind='buy' THEN cents ELSE 0 END),0)
        FROM ledger_rows WHERE book='own' AND owner=? AND day=? AND deleted=0 AND order_id IS NULL""",(owner,day)).fetchone()
    details.sort(key=lambda d:not d['issues'])
    return dict(day=day,today=today.isoformat(),count=done,gross=gross,discount=discount,due=due,
                posted=posted,postedCount=posted_count,difference=posted-due,issues=issues,
                other=manual[0],buy=manual[1],balance=posted+manual[0]-manual[1],details=details)
