"""私有账本。金额单位为分，已入账金额和历史售价分开保存。"""
import base64, binascii, math, os, re, subprocess, sys, unicodedata, json
from collections import defaultdict
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal as D, InvalidOperation, ROUND_HALF_UP
from pathlib import Path

DEFAULT_OWNER="陶仙居"

MENU={"鱼籽炸酱面":1800,"热干面":600,"牛肉拌面":2200,"鲜肉小馄饨":1200,"卤蛋":200,"豆浆":300,"酸梅汤":500}
UNITS={"卤蛋":"个","豆浆":"杯","酸梅汤":"杯"}
ALIASES={"鱼子炸酱面":"鱼籽炸酱面","鱼籽面":"鱼籽炸酱面","鱼子面":"鱼籽炸酱面","炸酱面":"鱼籽炸酱面",
 "杂酱面":"鱼籽炸酱面","鱼仔炸酱面":"鱼籽炸酱面","鱼籽杂酱面":"鱼籽炸酱面","牛肉面":"牛肉拌面",
 "小馄饨":"鲜肉小馄饨","馄饨":"鲜肉小馄饨","鲜肉馄饨":"鲜肉小馄饨","卤鸡蛋":"卤蛋","鲁蛋":"卤蛋","豆桨":"豆浆",
 "鱼子杂酱面":"鱼籽炸酱面","鱼籽炸浆面":"鱼籽炸酱面","鱼子炸浆面":"鱼籽炸酱面",
 "鲜肉小混沌":"鲜肉小馄饨","鲜肉小馄吞":"鲜肉小馄饨","滷蛋":"卤蛋","豆漿":"豆浆","酸梅湯":"酸梅汤"}
WEATHER={"晴":100,"多云":98,"小雨":90,"大雨":78,"高温":92,"降温":105}
RECIPES={"鲜面条":("克",{"鱼籽炸酱面":160,"热干面":150,"牛肉拌面":160}),"鱼籽炸酱":("克",{"鱼籽炸酱面":45}),
 "芝麻酱":("克",{"热干面":25}),"熟牛肉":("克",{"牛肉拌面":60}),"小馄饨":("只",{"鲜肉小馄饨":12}),
 "卤蛋":("个",{"卤蛋":1}),"豆浆":("毫升",{"豆浆":300}),"酸梅汤":("毫升",{"酸梅汤":300})}
DAY=timedelta(days=1)
NUM=r"[0-9零〇一二两三四五六七八九十百千万]+(?:[点.][0-9零〇一二两三四五六七八九]+)?"
UNIT=r"公斤|千克|毫升|斤|两|克|升|包|袋|箱|盒|条|份|碗|杯|瓶|个|枚|件|桶|盘|套|只|张|根|罐|把|扎|筐|kg|g"
QTY=re.compile(r"("+NUM+r"|半)("+UNIT+r")(半)?")
COST=re.compile(r"("+NUM+r")(?:元|块钱?|圆)(?:([0-9零一二两三四五六七八九])分|([0-9零一二两三四五六七八九])(?:毛|角)?(?:([0-9零一二三四五六七八九])分?)?)?")
SMALL_COST=re.compile(r"([0-9零一二两三四五六七八九])(?:毛|角)(?:([0-9一二三四五六七八九])分?)?钱?")
BUY=re.compile("买入了?|买进了?|买了?|购买了?|采购了?|进货了?|进(?!口)了?|支出了?|花费了?|支付了?|付了?|购入了?|购了?|补货了?")
SALE=re.compile("售出了?|卖出(?:去)?了?|卖掉了?|卖了?|销售了?|售了?|收入了?|收款了?|收到了?|收了?|出餐了?")
TOTAL=re.compile("总计|总共|一共|合计|共计|总价|共|花费了?|花了|支付了?|付了?|用掉了?|用了|支出了?|收到了?|收了?|金额|收入|钱")
INTRO=re.compile(r"^(?:(?:请|麻烦)?帮我记(?:一下|一笔|下)?|请记一下|记一下|记一笔|记下|今天|今日|刚才|刚刚|晚上|中午|下午|上午|早上|早晨|早市|早餐|午餐|晚餐|店里|本店|我们|又|再|还有|然后|另外|以及|一共|共计|总共|加上|还|并且|了)+")
UNITPRICE=re.compile(r"每(?:一)?("+UNIT+r")|单价|一("+UNIT+r")(?="+NUM+r"(?:元|块|毛|角|圆))")
UNIT_GROUPS={"千克":("重量",1000),"公斤":("重量",1000),"kg":("重量",1000),"斤":("重量",500),
             "两":("重量",50),"克":("重量",1),"g":("重量",1),"升":("容量",1000),"毫升":("容量",1)}


def today():
    return datetime.now(timezone(timedelta(hours=8))).date()


def init(db):
    db.execute("""CREATE TABLE IF NOT EXISTS ledger_rows (
        id INTEGER PRIMARY KEY AUTOINCREMENT, owner TEXT NOT NULL, book TEXT NOT NULL,
        day TEXT NOT NULL, kind TEXT NOT NULL, name TEXT NOT NULL, qty TEXT NOT NULL,
        unit TEXT NOT NULL, cents INTEGER NOT NULL, batch TEXT NOT NULL, pos INTEGER NOT NULL,
        UNIQUE(owner,book,batch,pos))""")
    db.execute("CREATE INDEX IF NOT EXISTS ledger_scope ON ledger_rows(owner,book,day)")
    db.execute("""CREATE TABLE IF NOT EXISTS ledger_batches (
        owner TEXT NOT NULL, book TEXT NOT NULL, batch TEXT NOT NULL, PRIMARY KEY(owner,book,batch))""")
    # 原始流水主键和批号保持不变。旧版本数据库也可在原地升级。
    columns={r[1] for r in db.execute("PRAGMA table_info(ledger_rows)")}
    for column,default in (("rev","INTEGER NOT NULL DEFAULT 1"),("deleted","INTEGER NOT NULL DEFAULT 0"),
                           ("memo","TEXT NOT NULL DEFAULT ''"),("source","TEXT NOT NULL DEFAULT '原始记录'"),
                           ("order_id","INTEGER"),("order_items","TEXT")):
        if column not in columns:
            db.execute(f"ALTER TABLE ledger_rows ADD COLUMN {column} {default}")
    db.execute("""CREATE TABLE IF NOT EXISTS ledger_changes(
        id INTEGER PRIMARY KEY, owner TEXT NOT NULL, book TEXT NOT NULL, changed TEXT NOT NULL,
        action TEXT NOT NULL, row_id INTEGER, before_value TEXT, after_value TEXT)""")
    db.execute("CREATE INDEX IF NOT EXISTS ledger_history ON ledger_changes(owner,book,id)")
    db.execute("""CREATE TABLE IF NOT EXISTS ledger_stock(
        owner TEXT NOT NULL, book TEXT NOT NULL, day TEXT NOT NULL, rev INTEGER NOT NULL,
        supplies TEXT NOT NULL, weather TEXT NOT NULL, extra INTEGER NOT NULL,
        PRIMARY KEY (owner,book,day))""")
    # 一张订单只产生一条收入。手动记账没有订单编号，原有记录不受影响。
    db.execute("CREATE UNIQUE INDEX IF NOT EXISTS ledger_one_order ON ledger_rows(order_id) WHERE order_id IS NOT NULL")
    db.execute("""CREATE TABLE IF NOT EXISTS ledger_legacy(
        order_id INTEGER PRIMARY KEY, owner TEXT NOT NULL, handled INTEGER NOT NULL DEFAULT 0)""")
    # 此前的店主可能已口述或手记，升级时只收集候选，不改变旧账金额。
    if db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='orders'").fetchone():
        db.execute("""INSERT OR IGNORE INTO ledger_legacy(order_id,owner)
                      SELECT id,? FROM orders o WHERE stage=3
                      AND NOT EXISTS(SELECT 1 FROM ledger_rows r WHERE r.order_id=o.id)""",(DEFAULT_OWNER,))


def menu(db):
    if db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='menu'").fetchone():
        filtered=any(c[1]=="deleted" for c in db.execute("PRAGMA table_info(menu)"))
        return dict(db.execute("SELECT name,price FROM menu"+(" WHERE deleted=0" if filtered else "")))
    return MENU.copy()


def num(s):
    if len(s)>18:
        raise ValueError("数字太长，请分开记。")
    s=s.translate(str.maketrans("点零〇一二两三四五六七八九",".001223456789"))
    if not any(c in s for c in "十百千万"):
        return D(s)
    integer,_,fraction=s.partition(".")
    if fraction and not fraction.isdigit():
        raise ValueError("小数部分请逐位念出。")
    total,part,digits,prev=0,0,"",10000
    for c in integer:
        if c.isdigit():
            digits+=c
            continue
        m={"十":10,"百":100,"千":1000,"万":10000}[c]
        if m==10000:
            if total or (not digits and not part):
                raise ValueError("请核对万位数字。")
            total=(part+int(digits or "0"))*m
            part,prev=0,10000
        else:
            if m>=prev or (not digits and m!=10):
                raise ValueError("请核对中文数字。")
            part+=int(digits or "1")*m
            prev=m
        digits=""
    if len(digits)==1 and prev in (100,1000) and digits!="0":
        raise ValueError("请说完整数字，如一百二十或一百零二。")
    return D(str(total+part+int(digits or "0"))+"."+(fraction or "0"))


def fixed(n):
    return format(n.normalize(),"f")


def row(kind,name,qty,unit,cents):
    if kind not in ("sale","buy") or not isinstance(name,str) or not re.fullmatch(r"[\u3400-\u9fff\w·（）() /-]{1,32}",name.strip()):
        raise ValueError("请核对收支类型和品名，限 32 字。")
    if not isinstance(unit,str) or not re.fullmatch(r"[\u3400-\u9fffa-zA-Z]{1,4}",unit.strip()):
        raise ValueError("请填写单位，例如碗或斤。")
    if type(cents) is not int or not 1<=cents<=999999999:
        raise ValueError("总额须大于零且低于一千万元，精确到分。")
    if not re.fullmatch(r"[0-9]{1,7}(?:\.[0-9]{1,3})?",str(qty)) or not 0<D(str(qty))<=1000000:
        raise ValueError("请核对数量，最多三位小数。")
    return dict(kind=kind,name=name.strip(),qty=fixed(D(str(qty))),unit=unit.strip(),cents=cents)


def parse_clause(s,prices,previous):
    s=INTRO.sub("",s)
    s=s.replace("￥","").replace("¥","")
    if re.search(r"昨天|昨日|前天|明天|上周|去年|\d+月|大约|大概|差不多|不确定|退了|没卖|没买|没进|取消|退货|不要|不是|作废|退单|退款|负|[-+]",s):
        raise ValueError("请在页面选择记账日期，并给出确定的正数。")
    lookup={alias:name for alias,name in ALIASES.items() if name in prices}
    lookup.update({name:name for name in prices if name})
    hits=list(re.finditer("|".join(map(re.escape,sorted(lookup,key=len,reverse=True))),s)) if lookup else []
    if len(hits)>1:
        raise ValueError("多个品项请用逗号分开。")
    # 先屏蔽菜名中的数量词、金额词和动词，避免“冰豆花”“三鲜面”等被分词误伤。
    marker="\ue01e"
    if marker in s:
        raise ValueError("请核对输入文字。")
    if hits:
        s=s[:hits[0].start()]+marker+s[hits[0].end():]
    s=re.sub(r"(?:刚才|刚刚|刚|今天|又|已经|一共|总共)(?=卖|售|买|收|进货|进了|采购|购入)","",s)
    if BUY.search(s) and SALE.search(s):
        raise ValueError("销售与采购请用逗号分开。")
    kind="buy" if BUY.search(s) else "sale" if SALE.search(s) or hits else previous or "buy"
    # 仅限“销售动作 + 数量 + 倍 + 已在售饮品”这一整段口述。
    # 不允许金额、折扣、翻倍以及任何采购记录套用此同音纠正。
    heard_cup=False
    if "倍" in s:
        if (hits and UNITS.get(lookup[hits[0].group()])=="杯" and
            re.fullmatch(r"(?:卖(?:出去|出|掉)?|销售|售出)了?("+NUM+r")倍"+marker,s)):
            s=s.replace("倍"+marker,"杯"+marker)
            heard_cup=True
        else:raise ValueError("请明确说出销量单位或实收金额，不按倍数换算。")
    # “菜名一碗六元”仅有一个数量，“两碗菜名一碗六元”才有单价说明。
    per=next((p for p in UNITPRICE.finditer(s) if not p[2] or QTY.search(s[:p.start()])),None)
    priced_unit=(per[1] or per[2]) if per else None
    if per:
        s=s[:per.start()]+s[per.end():]
    costs=list(COST.finditer(s))
    if len(costs)>1:
        raise ValueError("请只给单价或总额之一。")
    total=None
    if costs:
        m=costs[0]
        total=num(m[1])
        if m[2]:total+=num(m[2])/100
        if m[3]:total+=num(m[3])/10
        if m[4]:total+=num(m[4])/100
        s=s[:m.start()]+s[m.end():]
    elif (m:=SMALL_COST.search(s)):
        total=num(m[1])/10+num(m[2] or '0')/100
        s=s[:m.start()]+s[m.end():]
    elif (m:=re.search(r"(?:花费了?|花了?|共计|收款了?|收了?|共|付了?|总计|单价|合计|总共|一共)("+NUM+r")$",s)):
        total=num(m[1])
        s=s[:m.start()]
    elif per and (m:=re.search(r"("+NUM+r")$",s)):
        total=num(m[1])
        s=s[:m.start()]
    if per and total is None:raise ValueError("请补充单价。")
    qty,unit=None,None
    quantities=list(QTY.finditer(s))
    if len(quantities)>1:
        raise ValueError("多个数量请分开记。")
    if quantities:
        m=quantities[0]
        qty,unit=D("0.5") if m[1]=="半" else num(m[1]),m[2]
        if m[1]=="半" or m[3]:
            if unit not in UNIT_GROUPS or m[1]=="半" and m[3] or m[3] and qty%1:
                raise ValueError("请核对半单位数量，必要时请用小数。")
            if m[3]:qty+=D("0.5")
        if unit=="枚":unit="个"
        s=s[:m.start()]+s[m.end():]
    cleaned=TOTAL.sub("",SALE.sub("",BUY.sub("",s))).strip("了的和及再为按")
    note=""
    if hits and kind=="sale":
        item=hits[0].group()
        name=lookup[item]
        spare=cleaned.replace(marker,"",1)
        if spare and qty is None and re.fullmatch(NUM,spare):
            qty=num(spare)
            spare=""
        if spare:
            raise ValueError("品名或金额不明确，请删去多余文字。")
        if qty is None:
            if total is None or per:
                raise ValueError("请补充销量。")
            note="未报数量，按一笔收入处理，不计入备料。"
            qty,unit=D(1),"笔"
        unit=unit or UNITS.get(name,"碗")
        if total is None:
            if name in MENU and unit not in ("份",UNITS.get(name,"碗")):
                raise ValueError("数量单位与菜单不符，请说出实际总额。")
            total=qty*prices[name]/100
            note="按当前菜单单价 ¥"+format(D(prices[name])/100,".2f")
    else:
        name=cleaned.replace(marker,hits[0].group()) if hits else cleaned
        if not name or re.search(NUM,cleaned) or total is None or len(name)>20:
            raise ValueError("请说清品名和总额，如「买鸡蛋五十元」。")
        if qty is None:
            if per:
                raise ValueError("报单价还需补充数量。")
            qty,unit=D(1),"笔"
        if kind=="sale":
            note="未匹配当前菜单，请确认品名和收款金额。"
    if per:
        if priced_unit=="枚":priced_unit="个"
        if priced_unit and priced_unit!=unit:
            if unit not in UNIT_GROUPS or priced_unit not in UNIT_GROUPS or UNIT_GROUPS[unit][0]!=UNIT_GROUPS[priced_unit][0]:
                raise ValueError("数量和单价的单位不匹配，请按相同单位报价。")
            total*=D(UNIT_GROUPS[unit][1])/UNIT_GROUPS[priced_unit][1]
            note=f"已将每{priced_unit}单价换算至每{unit}"
        total*=qty
    if hits and kind=="sale" and item!=name:
        note=f"「{item}」按「{name}」识别，请核对。"+note
    if heard_cup:note="听到「倍」，按饮品单位「杯」识别，请核对。"+note
    cents=total*100
    if cents!=cents.to_integral_value():
        raise ValueError("金额请精确到分。")
    return dict(row(kind,name,fixed(qty),unit,int(cents)),note=note or ("按口述单价" if per else "按口述总额"))


def parse(text,prices):
    if not isinstance(text,str) or not 1<=len(text.strip())<=360:
        raise ValueError("请输入 1 至 360 字的口述记录。")
    s=re.sub(r"\s+","",unicodedata.normalize("NFKC",text.replace("\n","，")))
    s=re.sub(r"(?<=[0-9]),(?=[0-9]{3}(?:[^0-9]|$))","",s)
    s=re.sub(r"[,。!！?？;；、]|(?<![0-9])\.|\.(?![0-9])|以及|还有|另外|然后|再加上|(?<=[份个碗杯瓶元斤])和|和(?="+NUM+"(?:"+UNIT+"))","|",s)
    # 听写常在数量与金额之间插入顿号。只合并纯金额或价格说明，不吞掉下一笔的品名。
    clauses=[]
    for part in filter(None,s.split("|")):
        if INTRO.fullmatch(part):continue
        explicit=re.match(r"^(总计|共计|共|合计|总共|单价|一共|花费了?|花了|付了|每|收款了?|收了|用掉)",part)
        pure=COST.fullmatch(part) or SMALL_COST.fullmatch(part)
        per=UNITPRICE.match(part)
        if clauses and (explicit or pure or per and per[2] and QTY.search(clauses[-1])):
            prior=clauses[-1]
            if len(clauses)>1 and not (SALE.search(prior) or BUY.search(prior) or per):
                raise ValueError("多个品项后出现总金额，请为每项分别报金额。")
            clauses[-1]+=part
        else:
            clauses.append(part)
    if not clauses or len(clauses)>20:
        raise ValueError("请一次说 1 至 20 个品项。")
    output,issues,prev=[],[],None
    for clause in clauses:
        try:
            r=parse_clause(clause,prices,prev)
            prev=r["kind"]
            output.append(r)
        except (InvalidOperation,ValueError) as e:
            issues.append(clause+" · "+(str(e) if isinstance(e,ValueError) else "请核对数字。"))
    return dict(rows=output,issues=issues)


ROW_FIELDS="id,day,kind,name,qty,unit,cents,rev,deleted,memo,source,order_id,order_items"


def audit(db,user,book,event,rid,before,after):
    ts=datetime.now(timezone(timedelta(hours=8))).strftime("%Y-%m-%d %H:%M:%S")
    js=lambda x:json.dumps(x,ensure_ascii=False) if x is not None else None
    db.execute("""INSERT INTO ledger_changes (owner,book,changed,action,row_id,before_value,after_value)
        VALUES(?,?,?,?,?,?,?)""",(user,book,ts,event,rid,js(before),js(after)))


def read_row(db,user,book,rid):
    if type(rid)!=int or not 0<rid<2**63:
        raise ValueError("请选择有效的流水。")
    rec=db.execute("SELECT "+ROW_FIELDS+" FROM ledger_rows WHERE owner=? AND book=? AND id=?",
                   (user,book,rid)).fetchone()
    if not rec:
        raise ValueError("找不到该笔流水，请刷新。")
    return dict(rec)


def order_snapshot(db,oid):
    """只使用交易时的菜名与分价，不查现价，也不向流水复制顾客标识和备注。"""
    o=db.execute("SELECT * FROM orders WHERE id=? AND stage=3",(oid,)).fetchone()
    if not o:
        raise ValueError("请选择已完成的订单。")
    stamp=o["changed_at"] or o["stamp"]
    day=check_day(stamp[:10]).isoformat()
    items=json.loads(o["items"])
    delivery=None
    if o['kind']=='外卖':
        delivery=db.execute('SELECT * FROM tx_takeout WHERE oid=?',(oid,)).fetchone()
        if not delivery or delivery['amount']!=o['total']:
            raise ValueError('外卖实收与来源单据不符。')
    if (not isinstance(items,list) or not items or
        any(not isinstance(m,dict) or not isinstance(m.get("name"),str)
            or any(type(m.get(k))!=int or m[k]<(0 if delivery and k=="price" else 1) for k in ("qty","price")) for m in items)
        or (not delivery and sum(m["price"]*m["qty"] for m in items)!=o["total"])):
        raise ValueError("订单明细与总额不符，请核查原单。")
    paid=o["total"]
    if db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='tx_presented'").fetchone():
        receipt=db.execute("""SELECT t.paid FROM tx_presented p JOIN tx_receipts t ON t.id=p.receipt
                              WHERE p.order_id=? AND t.voided IS NULL""",(oid,)).fetchone()
        if receipt:
            paid=receipt[0]
    if not 0<paid<=o["total"]:
        raise ValueError("订单实收异常，请核查交易。")
    table=o["table_no"] if "table_no" in o.keys() else ""
    memo=" · ".join(v for v in (f"#{oid:03d}",o["kind"],table,stamp[11:16]) if v)
    if delivery:
        memo+=' · '+{'meituan':'美团外卖','eleme':'淘宝闪购','jd':'京东外卖'}[delivery['platform']]+' · 平台实收'
    elif db.execute("SELECT 1 FROM sqlite_master WHERE name='tx_charge'").fetchone():
        payment=db.execute("SELECT channel,cents FROM tx_charge WHERE oid=? AND state='paid'",(oid,)).fetchone()
        if payment:
            if payment['cents']!=paid:raise ValueError('实收与支付流水不符，禁止变更。')
            memo+=' · '+('微信支付' if payment['channel']=='wx' else '支付宝')
    if paid!=o["total"]:
        diff=o["total"]-paid
        memo+=f" · 抵扣 {diff//100}.{diff%100:02d} 元"
    return dict(order_id=oid,day=day,kind="sale",name="、".join(m["name"] for m in items),
                qty=str(sum(m["qty"] for m in items)),unit="份",cents=paid,memo=memo,
                order_items=json.dumps(items,ensure_ascii=False))


def post_order(db,user,oid,legacy=False):
    """与订单状态迁移共用写事务。批号包含手工入口禁止的冒号。"""
    if not user:
        raise ValueError("请先登录店主账户。")
    if not db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='ledger_legacy'").fetchone():
        init(db)
    row=order_snapshot(db,oid)
    source="旧单补录" if legacy else "完单自动入账"
    row.update(owner=user,source=source,batch=f"order:{oid}")
    db.execute("INSERT INTO ledger_batches VALUES(:owner,'own',:batch)",row)
    rid=db.execute("""INSERT INTO ledger_rows(owner,book,day,kind,name,qty,unit,cents,batch,pos,memo,source,order_id,order_items)
                      VALUES(:owner,'own',:day,:kind,:name,:qty,:unit,:cents,:batch,0,:memo,:source,:order_id,:order_items)""",row).lastrowid
    db.execute("DELETE FROM ledger_legacy WHERE order_id=?",(oid,))
    audit(db,user,"own",source,rid,None,read_row(db,user,"own",rid))


def sync_receipt(db,user,oid,undo=False):
    """关联熟客核销、撤销只调整原流水实收。未关联登记与手记旧单不自动改账。"""
    if not db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='ledger_legacy'").fetchone():
        return
    if db.execute("SELECT 1 FROM sqlite_master WHERE name='tx_charge'").fetchone():
        if db.execute("SELECT 1 FROM tx_charge WHERE oid=? AND state!='closed' UNION ALL SELECT 1 FROM tx_takeout WHERE oid=?",(oid,oid)).fetchone():
            raise ValueError('平台结算单不可二次核销。')
    link=db.execute("SELECT id FROM ledger_rows WHERE order_id=? AND owner=? AND book='own'",(oid,user)).fetchone()
    if not link:
        return
    rid=link[0]
    old=read_row(db,user,"own",rid)
    new=order_snapshot(db,oid)
    if new["cents"]==old["cents"]:
        return
    db.execute("UPDATE ledger_rows SET cents=?,memo=?,rev=rev+1 WHERE id=?",(new["cents"],new["memo"],rid))
    audit(db,user,"own","撤销会员抵扣" if undo else "会员抵扣",rid,old,read_row(db,user,"own",rid))


def reconcile(db,user,book,body):
    if book!="own":
        raise ValueError("只可在我的账本核对旧单。")
    oid=body.get("order")
    if type(oid)!=int or not 0<oid<2**63 or body.get("confirm") is not True:
        raise ValueError("请确认要处理的旧单。")
    status=db.execute("SELECT handled FROM ledger_legacy WHERE owner=? AND order_id=?",(user,oid)).fetchone()
    if not status or status[0]!=int(body.get("handled") is True):
        raise ValueError("该单已更新，请刷新后再试。")
    row=order_snapshot(db,oid)
    if row["cents"]!=body.get("cents"):
        raise ValueError("订单实收已更新，请刷新核对。")
    action=body.get("choice")
    if action=="post" and not status[0]:
        post_order(db,user,oid,legacy=True)
    elif (action=="skip" and not status[0]) or (action=="reset" and status[0]):
        db.execute("UPDATE ledger_legacy SET handled=? WHERE order_id=?",(int(action=="skip"),oid))
        audit(db,user,book,"旧单已手记" if action=="skip" else "旧单重新核对",None,None,row)
    else:
        raise ValueError("请选择处理方式。")


def checked_row(r):
    if not isinstance(r,dict):
        raise ValueError("请核对项目明细。")
    item=row(*(r.get(k) for k in ("kind","name","qty","unit","cents")))
    memo=r.get("memo","")
    if not isinstance(memo,str) or len(memo)>80 or any(ord(c)<32 for c in memo):
        raise ValueError("备注限 80 字，不能包含换行符。")
    return dict(item,memo=memo.strip())


def check_day(value):
    try:
        d=date.fromisoformat(value)
    except (TypeError,ValueError):
        raise ValueError("请选择有效日期。") from None
    if d>today() or d<date(2000,1,1):
        raise ValueError("请使用 2000 年起至今天的日期。")
    return d


def stock(db,user,book,day):
    v=db.execute("SELECT rev,supplies,weather,extra FROM ledger_stock WHERE owner=? AND book=? AND day=?",
                 (user,book,day)).fetchone()
    if v:
        return dict(day=day,rev=v[0],supplies=json.loads(v[1]),weather=v[2],extra=v[3])
    return dict(day=day,rev=0,supplies={},weather="晴",extra=0)


def set_stock(db,user,book,key,b):
    old=stock(db,user,book,key)
    rev=b.get("rev")
    if type(rev)!=int or rev!=old["rev"]:
        raise ValueError("其他窗口已更新库存，刷新后重试。")
    items=b.get("supplies")
    if not isinstance(items,dict) or len(items)>300 or any(
        not re.fullmatch(r"[\u3400-\u9fff\w·（）() /:-]{1,48}",name) or type(q)!=int or not 0<=q<=1000000000
        for name,q in items.items()):
        raise ValueError("库存请输入非负整数，不超过 10 亿。")
    if type(b.get("extra"))!=int or not -50<=b["extra"]<=100:
        raise ValueError("备料调整幅度须在 −50% 到 +100% 之间。")
    if not isinstance(b.get("weather"),str) or b["weather"] not in WEATHER:
        raise ValueError("请选择天气。")
    db.execute("""INSERT OR REPLACE INTO ledger_stock(owner,book,day,rev,supplies,weather,extra)
        VALUES(?,?,?,?,?,?,?)""",(user,book,key,rev+1,json.dumps(items,ensure_ascii=False),b["weather"],b["extra"]))
    audit(db,user,book,"盘点",None,old,stock(db,user,book,key))


def changes(db,user,book):
    version=db.execute("SELECT COALESCE(MAX(id),0) FROM ledger_changes WHERE owner=? AND book=?",(user,book)).fetchone()[0]
    return dict(version=version,today=today().isoformat())


def _sold_by_day(rows,prices):
    """只把可计数的在用菜品计入备料样本，非菜单流水仍保留在收支里。"""
    sales=defaultdict(lambda:defaultdict(D))
    for row in rows:
        if row["kind"]!="sale":
            continue
        # 组合订单逐项进入备料，整单金额只算一笔。
        lines=json.loads(row["order_items"]) if row["order_id"] is not None else [row]
        for item in lines:
            name,unit=item["name"],item.get("unit","份")
            if name not in prices or unit=="笔":
                continue
            if name in MENU:
                expected=UNITS.get(name,"碗")
                if unit not in (expected,"份"):
                    continue
                unit=expected
            sales[row["day"]][(name,unit)]+=D(item["qty"])
    return sales


def _forecast(sales,day,weather,extra):
    """按预测日前七个自然日汇总，不读目标日及之后的销售。"""
    first,end=(day-7*DAY).isoformat(),day.isoformat()
    selected=[values for datekey,values in sales.items() if first<=datekey<end]
    total=defaultdict(D)
    for values in selected:
        for key,qty in values.items():
            total[key]+=qty
    n=len(selected)
    plan=[]
    for (item,unit),qty in sorted(total.items(),key=lambda it:-it[1]):
        expected=qty*WEATHER[weather]*(100+extra)/(10000*n)
        plan.append(dict(name=item,unit=unit,total=fixed(qty),
            mean=str((qty/n).quantize(D("0.1"),rounding=ROUND_HALF_UP)),tomorrow=math.ceil(expected)))
    return plan,n


def _review(db,user,book,sales,closed):
    """用前一天的天气及调整回算。今天尚未结束，不能与全天预估比较。"""
    ref=stock(db,user,book,(closed-DAY).isoformat())
    past,n=_forecast(sales,closed,ref["weather"],ref["extra"])
    sold=sales.get(closed.isoformat(),{})
    result=dict(day=closed.isoformat(),since=(closed-7*DAY).isoformat(),through=(closed-DAY).isoformat(),
                weather=ref["weather"],coeff=WEATHER[ref["weather"]],extra=ref["extra"],
                configured=bool(ref["rev"]),n=n,lines=[])
    if not past or not sold:
        return result
    expected={(p['name'],p['unit']):p['tomorrow'] for p in past}
    for name,unit in sorted(set(expected)|set(sold)):
        target=expected.get((name,unit),0)
        actual=sold.get((name,unit),D(0))
        result["lines"].append(dict(name=name,unit=unit,estimate=target,
                                    actual=fixed(actual),gap=fixed(actual-target)))
    result["lines"].sort(key=lambda r:-abs(D(r['gap'])))
    return result


def report(db,user,book,d,weather=None):
    start=d-DAY*d.weekday()
    end=start+6*DAY
    key=d.isoformat()
    prefs=stock(db,user,book,key)
    if weather is None:
        weather=prefs["weather"]
    if not isinstance(weather,str) or weather not in WEATHER:
        raise ValueError("请选明日天气。")
    prices=menu(db)
    closed=min(d,today()-DAY)
    rows=[dict(r) for r in db.execute("SELECT "+ROW_FIELDS+""" FROM ledger_rows
        WHERE owner=? AND book=? AND deleted=0 AND day BETWEEN ? AND ? ORDER BY day DESC,id DESC""",
        (user,book,(closed-7*DAY).isoformat(),end.isoformat()))]
    daily=[r for r in rows if r["day"]==key]
    week=[r for r in rows if r["day"]>=start.isoformat()]
    def sums(items):
        sale=sum(r["cents"] for r in items if r["kind"]=="sale")
        buy=sum(r["cents"] for r in items if r["kind"]=="buy")
        return dict(sale=sale,buy=buy,balance=sale-buy,count=len(items))
    trend=[]
    for i in range(7):
        x=(start+i*DAY).isoformat()
        trend.append(dict(day=x,**sums([r for r in week if r["day"]==x])))
    sales=_sold_by_day(rows,prices)
    plan,n=_forecast(sales,d+DAY,weather,prefs["extra"])
    review=_review(db,user,book,sales,closed)
    needs=[]
    def add_need(code,name,unit,qty,rule):
        available=prefs["supplies"].get(code,0)
        needs.append(dict(code=code,name=name,qty=qty,unit=unit,onHand=available,net=max(0,qty-available),rule=rule))
    for material,(unit,recipe) in RECIPES.items():
        parts=[(p["name"],p["tomorrow"],recipe[p["name"]]) for p in plan if p["name"] in recipe]
        if parts:
            add_need(material,material,unit,sum(q*each for n,q,each in parts),
                " ＋ ".join(f"{n} {q} × {each}{unit}" for n,q,each in parts))
    for p in plan:
        if p["name"] not in MENU:
            add_need("成品:"+p["name"]+":"+p["unit"],p["name"],p["unit"],p["tomorrow"],"按成品单位估算")
    trashCount=db.execute("SELECT COUNT(*) FROM ledger_rows WHERE owner=? AND book=? AND deleted=1",
                          (user,book)).fetchone()[0]
    legacy=dict(db.execute("SELECT handled,count(*) FROM ledger_legacy WHERE owner=? GROUP BY handled",
                           (user,))) if book=="own" else {}
    return dict(day=key,**changes(db,user,book),start=start.isoformat(),end=end.isoformat(),
        pending=legacy.get(0,0),skipped=legacy.get(1,0),
        dayRows=daily,weekRows=week,daily=sums(daily),weekly=sums(week),trend=trend,
        plan=plan,needs=needs,weather=weather,coeff=WEATHER[weather],n=n,prefs=prefs,review=review,
        since=(d-6*DAY).isoformat(),target=(d+DAY).isoformat(),book=book,trashCount=trashCount,
        prices=prices,units=UNITS,voiceReady=bool(audio_paths()))


def handle(db,path,body,user):
    if not user:
        raise ValueError("请先登录店主账户。")
    if not isinstance(body,dict):
        raise ValueError("请核对输入。")
    if path=="/api/ledger/voice":
        return voice(body,menu(db))
    book=body.get("book","own")
    if book != "own":
        raise ValueError("请选择账本。")
    if path=="/api/ledger/parse":
        return parse(body.get("text"),menu(db))
    d=check_day(body.get("day",today().isoformat()))
    action=path.removeprefix("/api/ledger/")
    read_actions=("report","trash","history","changes","legacy")
    if action not in read_actions+("save","edit","remove","restore","stock","reconcile"):
        raise ValueError("未知记账请求。")
    if not db.in_transaction:
        db.execute("BEGIN IMMEDIATE" if action not in read_actions else "BEGIN")
    if action=="changes":
        return changes(db,user,book)
    if action=="legacy":
        cursor=body.get("before",2**63-1)
        if book!="own" or type(cursor)!=int or not 0<cursor<2**63:
            raise ValueError("请在我的账本查看旧单。")
        ids=[r[0] for r in db.execute("""SELECT order_id FROM ledger_legacy WHERE owner=? AND handled=?
                            AND order_id<? ORDER BY order_id DESC LIMIT 31""",
                            (user,int(body.get("handled") is True),cursor))]
        items=[]
        for oid in ids[:30]:
            try:
                items.append(order_snapshot(db,oid))
            except (TypeError,ValueError):
                # 单张旧单缺少明细时仍允许继续核对其他订单，不以猜测金额入账。
                items.append(dict(order_id=oid,invalid=True))
        return dict(items=items,more=len(ids)>30)
    if action=="reconcile":
        reconcile(db,user,book,body)
    if action in ("trash","history"):
        cursor=body.get("before",2**63-1)
        if type(cursor)!=int or not 0<cursor<2**63:
            raise ValueError("翻页位置无效。")
        query=("SELECT "+ROW_FIELDS+" FROM ledger_rows WHERE deleted=1 AND " if action=="trash"
               else "SELECT id,changed,action,row_id,before_value,after_value FROM ledger_changes WHERE ")
        rows=[dict(r) for r in db.execute(query+"owner=? AND book=? AND id<? ORDER BY id DESC LIMIT 31",
                                          (user,book,cursor))]
        if action=="history":
            for r in rows:
                for k in ("before_value","after_value"):
                    if r[k]:r[k]=json.loads(r[k])
        return dict(items=rows[:30],more=len(rows)>30)
    if action=="save":
        rows=body.get("rows")
        batch=body.get("batch")
        source=body.get("source","口述")
        if source not in ("手动","口述") or not isinstance(rows,list) or not 1<=len(rows)<=20 or not isinstance(batch,str) or not re.fullmatch("[a-zA-Z0-9-]{12,80}",batch):
            raise ValueError("请重新确认明细。")
        checked=[checked_row(r) for r in rows]
        if db.execute("INSERT OR IGNORE INTO ledger_batches VALUES(?,?,?)",(user,book,batch)).rowcount:
            for i,r in enumerate(checked):
                rid=db.execute("""INSERT INTO ledger_rows(owner,book,day,kind,name,qty,unit,cents,batch,pos,memo,source)
                    VALUES(?,?,?,?,?,?,?,?,?,?,?,?)""",(user,book,d.isoformat(),r["kind"],r["name"],r["qty"],
                    r["unit"],r["cents"],batch,i,r["memo"],source)).lastrowid
                audit(db,user,book,"新增",rid,None,read_row(db,user,book,rid))
        else:
            existing=[dict(x) for x in db.execute("""SELECT day,kind,name,qty,unit,cents,memo FROM ledger_rows
                WHERE owner=? AND book=? AND batch=? ORDER BY pos""",(user,book,batch))]
            if existing!=[dict(r,day=d.isoformat()) for r in checked]:
                raise ValueError("该草稿已经提交，内容有变化，请刷新后复核。")
    if action in ("edit","remove","restore"):
        old=read_row(db,user,book,body.get("id"))
        if old["order_id"] is not None:
            raise ValueError("订单收入与原单关联，不可直接修改或删除。")
        rev=body.get("rev")
        if type(rev)!=int or rev!=old["rev"] or bool(old["deleted"])!=(action=="restore"):
            raise ValueError("流水已更新，请刷新后再试。")
        edited=old
        if action=="edit":
            edited=checked_row(body.get("row"))
            target=check_day(body.get("target",old["day"])).isoformat()
        else:
            target=old["day"]
        db.execute("""UPDATE ledger_rows SET day=?,kind=?,name=?,qty=?,unit=?,cents=?,memo=?,rev=rev+1,deleted=?
            WHERE id=? AND owner=? AND book=? AND rev=?""",(target,edited["kind"],edited["name"],edited["qty"],
            edited["unit"],edited["cents"],edited["memo"],int(action=="remove"),old["id"],user,book,rev))
        audit(db,user,book,{"edit":"修改","remove":"删除","restore":"恢复"}[action],old["id"],old,
              read_row(db,user,book,old["id"]))
    if action=="stock":
        set_stock(db,user,book,d.isoformat(),body)
    return report(db,user,book,d,body.get("weather"))
# 可选离线语音。仅查找受信任安装目录；用户输入不参与可执行程序、模型或命令行的构造。
def audio_paths():
    import importlib.util
    exe=os.getenv("T03_ASR_PYTHON")
    local=Path(__file__).resolve().parent
    if not exe:
        for alternative in (local/'.voice'/'Scripts'/'python.exe',local/'.voice'/'bin'/'python'):
            if alternative.is_file():
                exe=str(alternative)
                break
    if not exe and importlib.util.find_spec("faster_whisper"):
        exe=sys.executable
    if not exe:
        for p in (Path.home()/"AppData/Local/Python").glob("pythoncore-*/python.exe"):
            if (p.parent/"Lib/site-packages/faster_whisper").is_dir():
                exe=str(p)
                break
    model=os.getenv("T03_ASR_MODEL")
    if not model and (local/'voice-model'/'model.bin').is_file():
        model=str(local/'voice-model')
    if not model:
        for root in (Path(os.getenv("HF_HUB_CACHE",Path(os.getenv("HF_HOME",Path.home()/".cache/huggingface"))/"hub")),
                     Path("D:/DevData/.cache/huggingface/hub")):
            if not root.exists():
                continue
            for p in root.glob("models--Systran--faster-whisper-small/snapshots/*/model.bin"):
                if p.stat().st_size>100000000 and (p.parent/"tokenizer.json").is_file():
                    model=str(p.parent)
                    break
            if model:
                break
    if exe and model and Path(exe).is_file() and (Path(model)/"model.bin").is_file():
        return exe,model
    return None


def speech_candidates(model,pcm,names):
    """复听仅用于不明确的单品销售。保留第一遍原文，不从近似品名推断价格。"""
    import numpy as np
    audio=np.frombuffer(pcm,dtype="<i2").astype(np.float32)/32768.0
    if np.abs(audio).max()<0.01:
        return {}
    def decode(prompt,k):
        results,_=model.transcribe(audio,language="zh",beam_size=k,condition_on_previous_text=False,
            temperature=0.0,initial_prompt=prompt)
        return "".join(r.text for r in results if r.no_speech_prob<0.85 and r.avg_logprob>-1.1).strip()
    first=decode("店主账本，今天卖了"+"、".join(names)[:140]+"。进货面粉、猪肉、鸡蛋。",3)
    result={"text":first}
    if (not first or not names or BUY.search(first) or not SALE.search(first) or
            re.search(r"退|不|没|取消|作废|负|减|错|改|别|昨天|明天|估|差不多|大概|约|[+\-]",first)):
        return result
    # 仅在首次未匹配到菜单的情况下检查另一遍，数量和单位必须两次完全一致。
    amounts=list(QTY.finditer(first))
    if len(amounts)!=1 or any(n in first for n in names):return result
    if any(alias in first and name in names for alias,name in ALIASES.items()):return result
    try:
        m=amounts[0]
        count=num(m[1])
        if m[3] or m[2] not in ("碗","个","杯","份","枚"):return result
        has_price=bool(COST.search(first) or SMALL_COST.search(first))
        if not has_price and len(re.findall(NUM,first))!=1:return result
        names_only={n:100 for n in names}
        if has_price:
            original=parse(first,names_only)
            if original["issues"] or len(original["rows"])!=1:return result
        prompt="店主口述。"+"、".join("几"+UNITS.get(n,"碗" if n in MENU else "份")+n for n in names)[:150]+"。"
        second=decode(prompt,5)
        if not second or not SALE.search(second):return result
        if has_price!=bool(COST.search(second) or SMALL_COST.search(second)):return result
        parsed=parse(second,names_only)
        if parsed["issues"] or len(parsed["rows"])!=1:return result
        r=parsed["rows"][0]
        if has_price and r["cents"]!=original["rows"][0]["cents"]:return result
        if r["name"] in names and r["kind"]=="sale" and r["unit"]==m[2] and D(r["qty"])==count:
            return {"text":second,"first":first}
    except (InvalidOperation, ValueError):
        pass
    return result


def transcribe(model,pcm):
    return speech_candidates(model,pcm,list(MENU)).get("text","")


def voice(body,prices=None):
    data=body.get("pcm")
    if not isinstance(data,str) or not 2000<=len(data)<=650000:
        raise ValueError("请录制 1 至 14 秒的口述。")
    try:
        pcm=base64.b64decode(data,validate=True)
    except (binascii.Error,ValueError):
        raise ValueError("音频格式错误。") from None
    if len(pcm)%2 or len(pcm)<8000 or len(pcm)>480000:
        raise ValueError("音频过长或过短，请重新录音。")
    paths=audio_paths()
    if paths is None:
        raise ValueError("本机未配置离线听写，请用输入法离线语音或手动输入。")
    exe,model=paths
    try:
        # 仅将店内菜名作为听写词表。音频和词表经标准输入交给本地进程，不写文件。
        current=MENU if prices is None else prices
        # 保持默认菜品的词表顺序稳定，避免数据库执行计划改变听写结果。
        names=[n for n in MENU if n in current]
        names.extend(n for n in current if isinstance(n,str) and 0<len(n)<=32 and n not in MENU)
        names=names[:40]
        header=json.dumps(names,ensure_ascii=False).encode("utf8")+b"\n"
        p=subprocess.run([exe,"-I",str(Path(__file__).resolve()),"--offline-asr",model],
            input=header+pcm,capture_output=True,timeout=45,creationflags=0x08000000 if os.name=="nt" else 0,
            env=dict(os.environ,HF_HUB_OFFLINE="1",HF_HUB_DISABLE_TELEMETRY="1"))
        if p.returncode:
            raise OSError()
        data=json.loads(p.stdout.decode("utf-8-sig"))
        if not data.get("text"):
            raise ValueError("没听清，请靠近麦克风重新说，或改用键盘输入。")
        if any(len(v)>360 for v in data.values()):raise ValueError("内容太长，请分成几笔口述。")
        return data
    except (OSError,subprocess.TimeoutExpired,UnicodeError,json.JSONDecodeError):
        raise ValueError("离线语音暂不可用，请检查模型配置或改用键盘。") from None


if __name__=="__main__" and len(sys.argv)==3 and sys.argv[1]=="--offline-asr":
    from faster_whisper import WhisperModel
    engine=WhisperModel(sys.argv[2],device="cpu",compute_type="int8",cpu_threads=3,local_files_only=True)
    names=json.loads(sys.stdin.buffer.readline(8192))
    sys.stdout.buffer.write(json.dumps(speech_candidates(engine,sys.stdin.buffer.read(480001),names),ensure_ascii=False).encode("utf-8"))

