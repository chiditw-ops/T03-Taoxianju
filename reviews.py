"""陶仙居评价工作台。本地规则按文本分类，外部模型只可改写预设话术。"""
from datetime import datetime, timedelta, timezone
import csv
import hashlib
import io
import json
import re
import secrets
import time
import unicodedata

LABELS = ("好评", "中评", "差评")
TONES = ("自然", "简短", "街坊")
CST = timezone(timedelta(hours=8))


def now():
    return datetime.now(CST).strftime("%Y-%m-%d %H:%M:%S")


def clean(value):
    if not isinstance(value, str):
        raise ValueError("请填写文字")
    return "".join(c for c in unicodedata.normalize("NFKC", value)
                   if unicodedata.category(c) not in ("Cf", "Cc", "Cs", "Co")).strip()


# 入库前遮盖常见个人信息。自动草稿只取预定义的菜名、话题及话术。
PRIVATE = re.compile(
    r"[\w.+-]+@[\w.-]+\.\w+|(?:https?://|www\.|@)[^\s,，。]+|"
    r"(?:电话(?=[\s:0-9])|手机|号码|微信|微[信芯]|QQ|姓名|用户名|顾客名|身份证|住址|地址|送至|送到我家|订单号|订单(?=[0-9])|单号|联系我(?!们)|加我|收件人|收货人|取餐码)[为是:：\s]*[^,，!！?？。；;]{1,60}|"
    r"(?:我叫|叫我|称呼我|我姓|姓氏|本人叫|名叫|实名|本名|名字|昵称|网名|署名|收件人|收货名|尊姓)[为是叫:：\s]*[\u4e00-\u9fff·]{1,10}|"
    r"(?:我是|本人是)[\u4e00-\u9fff]{2,4}|[\u4e00-\u9fa5]{1,3}(?:先生|小姐|女士|太太|师傅家|同学|老板家)|"
    r"[^,，!！?？。；;\s]{1,25}(?:街道|大街|(?<!在)路|路(?!上)|弄堂|小区|社区|大道|公寓|宿舍|花园|巷|园区|大厦|街口|广场|大学|写字楼|酒店)[^,，!！?？。；;]{0,32}|"
    r"(?:[0-9〇零壹一幺二两三四五六七八九][\s.·_()/—\-]*){5,}[Xx]?|"
    r"(?:[A-Za-z\d][\s._\-]*){6,}|[\d一二三四五六七八九十]+(?:号楼|栋|幢|楼|单元|室|座)[^,，!！?？。；;]{0,20}",
    re.I,
)
UNSUITABLE = re.compile(
    r"(?:好评|五星|删评|改评|给分|返现|红包|补偿|赔偿|免单|退款|保证|绝对|最正宗|第一|治愈|疗效|降血|治病|根治|滚|傻|有病|差评|威胁|活该|拉黑|投诉你|你自己|联系我(?!们)|加我|姓名|地址|住在|订单号|手机号|电联|邮箱|电话|微信|打给|私下|小红书|支付宝|扫码|二维码|[0-9a-zA-Z@<>;/\\]|[零一幺二两三四五六七八九〇]{4,})"
)


SURNAMES = "赵钱孙李周吴郑王冯陈褚卫蒋沈韩杨朱秦尤许何吕施张孔曹严华金魏陶姜谢邹苏潘范彭鲁韦马苗方俞任袁柳鲍史唐薛雷贺罗高林胡黄梁徐郭萧董程叶姚丁肖邓廖段钟江熊顾陆邱曾戴宋杜邵白蓝刘蔡汤田侯夏辛毛付余贾龚黎崔汪万孟赖尹卢康伍梅温邢于郝齐安穆闫谭武龙莫欧阳上官司诸葛南宫小老"
VOCATIVE = re.compile(
    rf"(?:^|[,。!?:、\s])(?!(?:谢谢|小票|小店|汤汁|方便您|汤面|汤和面|汤和酱|汤包|小菜|卤蛋|卤味|小馄饨|麻烦您|亲爱的顾客|这份|您好|大家|师傅|下次|今天|顾客|不用|若是|麻烦|如需|若有|酱料|真的|收到|喜欢))(?:(?:[{SURNAMES}])[\u4e00-\u9fff·]{{1,3}}|[\u4e00-\u9fff·]{{2,4}}(?=[, ]?(?:您好|你好|您订|您点|你的餐)))"
    r"(?=[,。!?:、\s]|您|你好|$)")
PERSONAL = re.compile(
    rf"(?:您好|你好|尊敬的|亲爱的|顾客|客户|收货人|叫|我是|联系|送给|送到|谢谢|感谢|提醒|通知|转告|祝福|致歉给)[{SURNAMES}][\u4e00-\u9fff]{{1,3}}"
    r"|(?:称呼|家庭住址|配送地|门牌|手机尾号|收货地|住在|送往|本人姓|贵姓|全名|网名|尊姓|病史|病历|过敏史|身份证|收件地址)")


def mask(text):
    return PRIVATE.sub("〔已隐藏〕", clean(text)).replace(",", "，").replace("!", "！").replace("?", "？")


def safe_reply(text, original):
    draft = clean(text)
    if len(text)>240: raise ValueError("回复不能超过 240 字")
    if not 6 <= len(draft) <= 240:
        raise ValueError("回复需要 6 至 240 字")
    condensed = re.sub(r"[^\w@]", "", draft)
    folded = re.sub(r"\s+", "", draft)
    if PERSONAL.search(condensed) or VOCATIVE.search(folded) or re.search(
            rf"^(?!(?:谢谢|小票|小店|汤汁|方便您|汤面|汤和面|汤和酱|汤包|小菜|卤蛋|卤味|小馄饨|麻烦您|亲爱的顾客|这份|您好|大家|师傅|下次|今天|顾客|不用|若是|麻烦|如需|若有|酱料|真的|收到|喜欢))(?:(?:[{SURNAMES}])[\u4e00-\u9fff]{{1,3}})(?=您好|抱歉|感谢|你好|谢谢)", condensed):
        raise ValueError("请勿使用顾客姓名、称谓或个人信息，可用“您好”直接回应")
    if (PRIVATE.search(draft) or PRIVATE.search(condensed) or
            UNSUITABLE.search(draft) or UNSUITABLE.search(condensed) or
            re.search(r"[^\u3400-\u9fff\s,。.!?、:「」“”‘’()~…—·《》【】]", draft)):
        raise ValueError("请移除个人信息、数字、链接、非中文符号、引导好评或未经核实的承诺")
    if len(original) > 6 and clean(original) in draft:
        raise ValueError("请勿直接复述顾客原文")
    return draft.translate(str.maketrans(",!?():", "，！？（）："))


# 先识别具体问题再判断情绪，混合评价优先保留实质投诉。
NEG = re.compile(
    r"难吃|吃不了|喝不了|生的|恶心|太差|难以下咽|又酸又臭|不敢吃|糊了|失落|不舒服|忘(记|了)?[加送带放装]|特别慢|这么慢|蜗牛|等到|敷衍|拉胯|吃出|肉少得|少得可怜|少一[份包杯碗]|少个|没[加放]|不对劲|态度不好|翻车|破开|难喝|发酸|凉得|超慢|漏单|漏餐|洒光|超差|差劲|失望|不好[吃喝]|不满意|太糟|很糟|糟糕|垃圾|"
    r"差评|一星|零分|生气|气死|无语|离谱|踩雷|再也不|不会再|不推荐|别点|浪费|难以接受|"
    r"漏(发|送|装|放|给|掉)|落下|丢了|少(发|送|给|装|了|放|配)|忘(记)?[放装给带]|"
    r"没[有给带放送装]{0,3}(?:餐具|筷子|勺子|卤蛋)|没有给|没收到|没给|没放|没带|只收到|"
    r"(?:发|送|给|拿|做|装|配|点)错|送成|弄反|不是我点|(?:写了|明明|备注|不要|不加).{0,14}(?:还[是给]|却|结果|没[看按管]|照样|又放|仍然|辣得)|"
    r"破[了损裂洞]|开裂|洒[了出一满光]|撒[了出一满光]|(?:全|都|在)漏|漏[了得出汤水油汁]|湿透|翻了|烂了|"
    r"凉[了透]|冷[掉了透]|冰凉的面|坨[了在成一]|结块|成团|拌不开|"
    r"多小时|等了.{0,7}小时|等了.{0,3}好久|等太久|超时|太慢|慢死|好慢|严重迟到|"
    r"怎么[吃喝]|还能[吃喝]吗|[让叫]我怎么[吃喝]|客服.{0,6}(?:不回|不理|联系不上)|完全不[理回]|[让给]人怎么[吃喝]|想[退换]货|申请退|这[能叫]面吗|[冷热]的.{0,12}(?:一[嘴口]|满嘴|全是|都是)(?:冰块|冰水|热水)|"
    r"没煮熟|没做熟|生面|生肉|白芯|[咬嚼]不烂|没法[吃喝]|无法[吃喝]|[吃喝]不下|没吃饱|硬得|软烂了|夹生|齁[咸死]|死咸|太[咸辣油甜干淡少硬软贵]|"
    r"头发|虫|异物|发霉|变质|馊|拉肚子|腹泻|吃坏|肚子疼|不新鲜|没熟|不卫生|不干净|臭味|"
    r"态度.{0,3}差|挂了|态度恶劣|凶人|骂人|投诉|退钱|退款|[差坏]到|很差|真差|不行|辣鸡|^差[!。?]*$"
)
MID = re.compile(
    r"一般|普通|中规中矩|平平|凑合|还[好行可]|中评|马马虎虎|不功不过|无功无过|尚可|"
    r"谈不上|说不上|不够|无感|没什么|没留下|不惊艳|有[一]?点|稍微|偏[咸甜油硬少高淡辣干软贵]|"
    r"希望|建议|能不能|要是|如果|就好了|略[迟慢贵少干油硬咸]|[干慢贵少咸硬淡]了[些点]|"
    r"再多|再少|多了点|但是|只是|但我|就是|不过.{1,8}(?:慢|咸|少|贵|淡|辣)"
)
POS = re.compile(
    r"好吃|好喝|好棒|好香|惊艳|值得[再推]|不差|有嚼劲|香浓|丰富|很鲜|鲜香|舒心|舒服|舒坦|美满|感动|好几回|吃得动|好几次了|有诚意|强多了|非常好|[挺真很炖]软|炖得[挺真很]?[嫩软]|[记贴]心|回头客|美滋滋|太香|超香|过瘾|好评|不错|超棒|迅速|扎实|挺好|很好|宝藏|快得很|强推|顶呱呱|好评|好[鲜赞]|美味|满意|不错|推荐|下次还|还[想会要]再|会再|"
    r"厚道|给力|回购|赞|安利|贴心|谢谢|用心|喜欢|很稳|爱了|很棒|很[好香]|真香|酱香|"
    r"香得|热乎|入味|软烂|合适|刚好|恰好|正好|馅足|量[大足]|吃得饱|实惠|划算|性价比高|"
    r"筋道|劲道|弹牙|严实|没漏|不坨|好快|送得快|很快|配送快|[很挺可超]赞|贴[心切]|[少不]油[少不]盐|口味清淡|很下饭|[挺很香]嫩|有诚意|速度快|新鲜|鲜美|好极|太棒|好[!。]*$|^棒|惊喜|满分|五星|不失望|地道"
)
NEGATED = (
    (r"没有[漏少]餐|没[漏少]送|没加[葱辣]|没有[放加][葱辣]|没[有]?敷衍|没有[任一点何]*洒|没有异物", "用心"),
    (r"不[算太]?难吃|不算好吃|不是很好吃|不好不坏|不冷不热", "一般"),
    (r"没[有]?让.{0,2}失望|没[有]?失望|不失望|没[有]?漏[发装送放]|没[有]?洒|没有[任一点何]*问题|没有[任一点何]*异味|没有迟到|没有超时|没[有]?送错", "很棒"),
    (r"没[有]?那么甜|不油腻|不[会]?太咸|不[会]?太辣|不[会]?太甜|不[会]?太油|不[会]?太贵", "合适"),
    (r"不[是]?一般的好吃|好吃得不[是]?一般|不是一般[的地]?香|好吃到哭|不[是]?不好吃", "很棒"),
    (r"不[是]?很满意|不[算]?好吃|不太好吃|不太好喝|不怎么好吃|谈不上好吃", "不满意"),
)


# 先消除否认、预期和转述中的误导信号，再识别当次消费的事实。
# 投诉优先于轻微建议，轻微建议优先于通常的正面词。没有评价信号时才按星级兜底。
CONTEXT = (
    (r"冰冰凉凉|冰凉[爽解好]|冰[镇凉]解暑|辣得(?:很爽|真爽|过瘾|够味|带劲|正好|刚好|很香|痛快)|没放过(?:哈|[！!。]|$)","满意"),
    (r"(?:原来|平时|起初|本来|以前|本)?(?:担心|害怕|最怕|就怕|本以为|还以为)[^,。!?]{1,32}(?=[,。!?](?!(?:结果|果然|真|这次|还是|竟)[^,。!?]{0,8}(?:中招|这样|一样|踩雷|如此|发生|没躲过|没避免)))",""),

    (r"(?:起初|原本|本来|本以为|本来以为|原先|之前)?(?:以为|担心|生怕|害怕|怕)[^,。!?]{0,32}?(?=[,。!?]?(?:结果|实际|没想到|却|反而|幸好|好在|还好|谁知|竟然|但|不过|这次|居然))", ""),
    (r"(?:上次|以前|之前)[^,。!?]{0,30}[,。!]?(?=这回|这次|今天|现在|这趟)", ""),
    (r"(?:一点|一滴|一根|一丁点|丝毫|完全|根本|一点儿)?[也都]?(?:没[有]?|并非|不[会再]?)(?:任何|一点|什么)?(?:漏[送装水油汤汁]?|洒[出漏]?|撒出来|破损|送错|少给|坨|粘成团|糊|凉|变味|酸臭味|腥味|异味|异物|虫子?|头发|变质|失望|踩雷|超时|等太久|迟到|不好吃|难以下咽|敷衍|柴|油腻|发苦|发酸|过咸|齁|太辣|太咸|太油|太甜|太贵)", "满意"),
    (r"(?:没[有]?|并不|不)(?:怎么|那么|太|多么|特别)?(?:难吃|差劲|好吃到|难喝|惊喜|失望也|惊艳|出彩|亮点|特色|特别|印象|太大印象)|没(?:什么|啥|多大|太大)(?:惊喜|特色|感觉|印象|亮点|区别|特别)", "平常"),
    (r"(?:没[有]?(?:放|加|撒)多少[糖盐油辣椒]?|少[糖盐油])(?=.{0,12}(?:正合|刚好|适合|喜欢|好喝|合适|好吃|不错|正好))", "合适"),
    (r"(?:没[有]?|不)(?:给|加|放)[葱辣蒜香菜]+(?=.{0,15}(?:要求|备注|喜欢|正好|特意|贴心|感谢|赞))", "用心"),
    (r"(?:(?:连|甚至)?(?:一[根点个份碗杯粒口块]|半[个份碗杯])[肉面蛋饭鱼汤牛菜配和的]*)?(?:没见[到着]|都没[有给收到]|也没[有给收到])(?=.{0,5}(?:菜|肉|餐|饭|蛋|豆浆|筷|面|收到|见着))", "漏餐"),
    (r"没有[任一]?[点个份]?(?:问题|毛病)|不[是]?不(?:好吃|错)|完全不腻", "满意"),
    (r"(?:吃|尝|喝|试)出(?:了)?(?:满满|家的|家乡|小时候|童年|熟悉|香|层次|新意|幸福|甜|鲜)", "喜欢"),
    (r"[不没]是?(?:一般|普通)(?:的|地)?(?:好吃|好喝|香|好)", "满意"),
    (r"(?:服务|态度)(?:并)?不差|(?:味道|口感|整体|感觉)?(?:还|真|很)?不错", "不错"),
    (r"(?:太|真|可|特别|相当|非常|超|好|格外|十分|挺|真是|蛮|很|敲)(?:好吃|好喝|棒|快|香|赞|鲜|绝|爽|满意|好|给力|够味|值|喜欢|合适)(?:了|啦)?", "很棒"),
)
SERIOUS = re.compile(
    r"(?:漏[配带寄拿打餐单装放发送给掉]|丢餐|少[配装发送给拿带收]|[忘落]了?[拿给带放]|少[了一两二三四五六七八九十半0-9]+[份碗包杯盒个样件]|少[了一两二三四五六七八九十半0-9]*(?:鸡蛋|卤蛋|豆浆|饮料|餐具|筷子|配菜|酱包))|"
    r"(?:收|送|配|发|拿|装|上|做|盛|点|打)错|错[餐单了货拿]|拿反|货不对板|对不上|答非所问|牛肉.{0,12}(?:没肉|没[见看]到肉|不见肉)|"
    r"(?:点|买|拍|要|说好|定|订).{1,30}(?:只[有给送来拿收得装了]|[就才仅]一[份碗个杯]|变[成为]|换成|成了|实[际物]却|拿到的却|送[来到]的?[却竟]?是|给[了我]的?是|没有[收给拿找看见]|没见|找不到|哪去|去哪|不见)|"
    r"(?:餐具|饮料|卤蛋|牛肉|配菜|酱包|筷子|馄饨|豆浆|小菜|酱料|吸管|米饭).{0,5}(?:没见[着到]?|不见[了踪]|找不到|没有[给送配带放收到]?|没[了给见带放送配拿收到]|去哪|在哪|缺了|漏了|少了)|"
    r"(?:只|就|仅)(?:送|收|拿|给|来|装)(?:[来到给了我]){0,3}(?:一|半|[12])[份个袋碗盒杯]|少了[个份碗杯]|没给全|没送齐|漏[了掉]?一|漏了[个份碗杯]|少东西|"
    r"(?:明明|注明|特意|说明|说了|说过|写了|备注|强调|不要|不加|别放|不放|要求).{0,23}(?:偏[偏要]|还[是加放有给]|仍[然旧]|却|竟然|依然|照样|全是|照放|看不见|没[理看管按]|白写|当摆设|不[看管]|照旧|无视)|"
    r"(?:送到|拿到|收到|到手|打开|一口|入口|餐品|汤|包装|面|袋|盖|碗|盒).{0,15}(?:全[都]?漏|漏[光没完空开得惨光]|[洒撒流]了|[洒撒溢泼][光没满完遍到在出得]|裂[了开纹]|[泡浸]在|稀烂|散架|破[了裂损]|[糊结粘黏坨][成一块团]|挑不开|干巴巴|夹生|[又都全]?(?:凉透|冰凉(?!凉)|凉了|冷透|冷了|硬邦邦|冷冰冰)|淋湿|漏得)|"
    r"(?:等|送|配送|迟到|晚了|耗时|花了|过了|等候|居然要|足足|整整)(?:[了将近接近快足足整整超过有]){0,6}(?:[一二两三四五六七八九十1-9]+[个]?半?[多]?小时|[四五六七八九]十[多几]?分钟|[4-9][0-9]分钟)|"
    r"半天[不才了没]|等了半天|[等送]了.{1,10}才[来送到]|迟迟不|催了|等不及|等疯了|太久|慢得|慢到|[等迟]得(?:不耐烦|太久|心烦|好久|冒火|发火)|龟速|等吐了|"
    r"(?:太|特别|很|非常|超级|齁|真|又|实在|出奇|极其|死|完全|好|真心|格外|巨|简直)(?:咸|油腻|难[吃喝]|辣[了得嘴]|腻[了人]|少[了得]|慢[了得]|差劲|贵[了得]|敷衍|干[了得]|失望|恶心|稀[了得]|[硬软]得)|"
    r"(?:咸|油|腻|辣|干|甜|硬|淡|软|少|酸|柴|贵|烂|齁)(?:[得到死]我|[得到了](?:发|要|过|根本|不行|离谱|没法|跟|像|难以|难受|齁|吃不)|死了|得很|死我|得[不没]|到[不没]|过头)|"
    r"扔[掉了]|丢[掉了]|倒掉|倒进垃圾桶|咽不[下动]|[吃喝咬]不[动完]了|没法下[口咽]|吃不成|难以入口|[嚼咬]不动|硬如|咸齁|齁得|齁死|发苦|腥[臭得气]|酸败|吃了.{0,4}不适|生虫|食物中毒|玻璃[片渣]|塑料[片屑袋]|钢丝|小强|蟑螂|苍蝇|虫子|沙子|毛发|过期|不熟|变味|变色|有[股点]?怪味|酸臭|[馊臭]了|异味|"
    r"拉黑|避雷|踩坑|[别不]再[来点买光顾]|[不没]会[再回]|不回购|后悔|差到|很不满|不合格|不值[这得当钱]|谁[敢会]再|欺骗|骗人|敷衍|取消订单|难受|糟透|[坑骗]人|无良|什么态度|没礼貌|理都不理|[不没]回[复话]|挂[断我电]|态度[太极]差|[差一1]星|负分|气人|气得|窝火|受不了|[真太]无语|太离谱|[再永]也不|差远|差太多|差得远|难评|糟心|崩溃|浪费[钱粮]|无法接受|不如不[买点吃]|服务差|没法接受"
)
WRONG_SIZE = r"(?:大[份碗杯]|加[大量]|双份).{0,14}(?:小[杯份碗]|普通份|中[杯份碗]|标准份|单份)|(?:大|小|中)[份碗杯].{0,10}差价"
MISSING_FOOD = r"(?:找不到|没找到|没有|[没不]见|找不着|压根没|根本没|不见了)(?:半[个粒块]|一[个粒块根点]|任何|[几半多少]+[片粒块颗]?)?(?:鱼籽|肉片|牛肉|肉块|肉丝|鸡蛋|卤蛋|鸡肉|香肠|酱汁|酱料|小菜|配菜|饮料|豆浆|面条|餐具|筷子)"
SERVICE_PROBLEM = re.compile(
    WRONG_SIZE + "|" + MISSING_FOOD +
    r"|(?:辣|咸|烫|苦|酸|硬|甜|齁)(?:得|到|的).{0,5}(?:痛|疼|着火|烧|冒火|难受|刺|流泪|哭|发麻|掉牙|受不了|无法|一直喝水)|"
    r"(?:辣|葱|蒜|香菜|冰).{0,15}(?:备注|说过|明明说).{0,9}(?:不要|不放|不加|少放|免[辣葱蒜冰])|"
    r"(?:价钱|价格|这钱|实在|根本|完全|很|太|真|真的|感觉|点了|一[点份]都?).{0,8}不值(?:得|[啊了钱,。!?]|$)|"
    r"(?:少|漏)了(?:一整|整份|整碗|整杯|全部)|(?:根本|完全|确实)(?:没有|没给|没放|不给|不放|没做)|"
    r"加[了钱].{1,12}(?:没[见到送给拿收]|不见|没[有看]|漏|少[给送])|加[餐点购].{0,10}(?:没来|没[送有带见]|不见)|"
    r"不[爱想]再[来点吃买]|再也不会|以后不[来买吃点]|拒绝[回再]|不会光顾|不[会再]推荐|不值得|很坑|别买|别再来|不满意"
)
MIXED = re.compile(
    r"中评|[三3][颗个]?(?:星|分(?!之|钟))|正常[发水价规味口量品]|中等|平常|普普通通|过得去|无功[亦也]无过|不出[彩众]|不算好|不算差|还凑合|就那样|没啥|无特别|没[有啥]?(?:多[大少]|太[多大])?(?:区别|亮点|感觉|印象|惊喜|特色|特别|变化)|差不多|谈不上|还算|还好吧|不好不坏|不[好高咸香]不[坏低淡臭]|不上不下|"
    r"(?:略[微有]?|稍[微有]?|稍稍|[有]?[一点]+儿?|偏|有些|不太|不大|不怎么)(?:少|高|低|多|咸|辣|腻|油|贵|柴|甜|淡|干|凉|冷|慢|厚|薄|硬|软|烂|稀|稠|酸|紧|晚|焦|松|软|迟|[合够]适)|"
    r"(?:多|少|稀|稠|软|硬|辣|咸|油|甜|凉|淡|贵|调)[了点一些]*点(?:儿)?[吧了,。!]|再.{1,8}更好|有待|可以再|有进步空间|说不上|勉强|能接受|没毛病也|不过不失|可以吧|能[吃填]饱而已|改进|尚可|[不无]功[不无]过"
)
PRAISE = re.compile(
    r"[五5][个颗]?星|[一1]百[分昏]|满[意分]|非常[棒好]|[赞棒][爆极呆]|[太真好超简直]?(?:绝了|绝绝子|巴适|好恰|好次|奈斯|好评|上头|封神|惊喜|靠谱|地道|良心|物超所值|入坑|真材实料|好得很|划得来|点赞|太值|值了|长在.{0,3}味蕾|良心[价店]|实在[好香]|绝[配佳]|安逸|宝藏|[好美]味|有诚意|讲究|用心|爱吃|爱喝|可口|清爽|爽口|[够有]味|香喷喷|香而不腻|回味|[好很]吃|蛮香|好吃哭|香迷糊|惊艳|美滋滋|推荐|喜欢)|"
    r"(?:个头|块头|分量|份量|肉块|馅)(?:特别|超|挺|真|很|够)?(?:大|足|多|实在)|愿意.{0,4}(?:再|买|点|来|吃|下单)|还会[点买吃回]|[推荐分享]给[朋友同事家人]|很满足|真满足|特别满足|相当满足|有诚意|消灭干净|太棒啦|好到爆|超出预期|出乎意料的好|"
    r"好(?:得[很多]|[多太]多|了很多|不少)|进步很大|[比超]预[期想]|[好强]太多|比.{1,8}(?:更好|要好|好[！啦了,。!])|(?:第[二三四五六七八九十2-9]+次|又一次|多次|经常|一直|连着.{0,3}天|天天|连续.{1,4}天|下次|改天|以后|下回|明天|下周|还会|再来|回头|还想|继续|还要|常来|还愿意).{0,7}(?:光顾|来|点|买|吃|加|订|下单|支持|回购|打卡)|"
    r"常[买点吃来]|每[次回周天].{0,8}(?:吃|点|买|来|说|带|光顾)|(?:老|常|回头)顾客|(?:经常|长期|总是|多次|好几回|反复).{0,5}(?:来|点|买|吃|光顾|下单)|(?:还|想|值得|下次|愿意|回头|要|继续)再[来点吃买]|[吃喝]不腻|[味口]道好|[香味]味浓|香气扑鼻|物美价廉|惊喜|良心|推荐给|很好下饭|超预期|物有所值|分量十足|[香好]得[很不行]|值回票价|"
    r"吃光|喝光|光盘|[吃喝]得干干净净|一[滴口点根粒]都没剩|[吃喝]完[了还又再想]|[连把].{0,8}[都也].{0,4}(?:吃完|喝完|吃光|喝光)|空盘|停不[下住]|[加添]了[一两半][碗份]|[不没]够吃还|开胃|"
    r"[紧筋劲]实|[筋劲]道|[嚼弹]劲|[Qq]弹|[弹爽]滑|顺滑|有弹性|爽滑|香浓|浓郁|浓厚|皮薄|馅儿?[多大足]|鲜[美嫩甜香]|鲜得|软[嫩糯烂]|[酥软]烂|[不没]柴|不膻|[好蛮真够挺又]厚|[肉料馅量给]([儿得也都很真挺超太]*)([足多够大厚实])|[实厚]在|[不没]腻|[不没]粘|不坨|不糊|[不没]咸|不齁|入[味心]|够[劲味]|[正刚]合|[符合对].{0,3}(?:胃口|口味)|"
    r"[热暖]腾腾|热[的乎呼]|热气|滚烫|香气|完好|包装[得很]?[严仔好]|服务[真热好很周用]|热情|细心|周到|亲切|礼貌|准时|提前[了到送]|[来送出配拿]得?快|真快|特别快|[速餐]度?[很挺超]?[快赞]|[一搅就拌]就[开散]|不贵|[不没]亏|便宜[又还]|[好真]值|物有所值|性价比[真挺超很]?高"
)


def normalized(text):
    s = clean(text).replace(" ", "")
    # 只在用户叙述备注已得到满足时，跳过“煮软点、少辣点”等原始要求。
    # 保留后文现状，卫生、少件和错送仍能触发提醒。
    s = re.sub(r"((?:备注|要求|特意说|嘱咐)[^,。!?]{0,7}?)(?:煮|做|拌)?(?:软|硬|淡|少辣|甜|干|稀|稠)一?点儿?(?=[,。!?].{0,28}(?:合适|正好|正合|刚好|满意|喜欢|合口味))",r"\1口味",s)
    s = re.sub(r"放凉了(?=.{0,12}(?:有点|有些|有一点|稍微|略微))","稍凉",s)
    # 脆生是口感词，不等同于未熟。轻微结团、偏硬等与严重无法食用分开。
    s = re.sub(r"脆生生|脆生|脆嫩|爽脆|脆爽|脆脆的", "爽口", s)
    s = re.sub(r"(?:稍微|有[一]?点儿?|有些|稍有|略微|稍稍|略有|稍许|一点点)(?:发|变)?(?:坨|粘连|结团|结块|粘|黏|凉|糊|干|硬|稀|稠|软|咸|辣|淡|贵)(?:了|在一起)?", "有点", s)
    s = re.sub(r"(?:少|多)了[一]?(?:些|点)(?![个份盒杯碗])", "有点", s)
    # 过去偏好与实际出品分开处理。只有明确表达本次满意时才舍弃偏好片段。
    s = re.sub(r"(?:平时|本来|个人|一向|从来|原本)?(?:不喜欢|不爱|吃不了|很怕|怕吃|不太能吃|不吃|不能吃)[^,。!?]{1,12}[,。!?](?=.{0,50}(?:正合|贴心|很棒|满意|喜欢|得很对|刚好|合口|适合|周到|用心|谢谢))", "", s)
    s = re.sub(r"不(?:算|至于|是|怎么)(?:太|特别|很)?(?:差|糟|失望|难吃|差劲)|没(?:有)?(?:好吃|美味|惊艳)到", "平常", s)
    # 短语级弱化只作用于局部。明确缺件、异物或退餐依然优先。
    s = re.sub(r"(?:不至于|并不|不算|没那么|谈不上)(?:难吃|难喝|差劲|失望|很差)", "平常", s)
    s = re.sub(r"没[有]?(?:很|太|特别|那么|觉得|感到)(?:失望|难吃|难喝|糟糕)", "平常", s)
    s = re.sub(r"(?:没[有]?(?:给.{0,2})?[放加撒]多少|没有多[放加])[辣油盐糖葱蒜香菜]*(?=.{0,10}(?:正合|满意|刚好|喜欢|感谢|合适|贴心|用心))", "贴心", s)
    s = re.sub(r"(?<!就)(?:少|多)了(?:一)?点(?![单的加])", "有点", s)
    for pat, replacement in CONTEXT[:4] + NEGATED + CONTEXT[4:]:
        s = re.sub(pat, replacement, s)
    return s


def classify(text, stars=None):
    if stars in (1, 2):
        return "差评"
    s = normalized(text)
    if NEG.search(s) or SERIOUS.search(s) or SERVICE_PROBLEM.search(s):
        return "差评"
    # 明确表扬某种食材，询问能否另购，不视为投诉。
    if re.search(r"(?:单[点卖买]|单独[点卖买]|加购|另外[买点]).{0,5}(?:吗|就好|可以|想买)", s) and (POS.search(s) or PRAISE.search(s)):
        return "好评"
    if MIXED.search(s) or MID.search(s) or stars == 3:
        return "中评"
    local_praise=re.search(r"(?<![不没])(?:太|真|特别|蛮|好|超|很|挺)满足|(?<![不没])(?:真|蛮|挺|很|特别|相当)对味|(?<![不没])花得(?:真|很|挺|特别)?值|物有所值|没白花|吃得舒坦|真划算|回味无穷|有家的味道",s)
    if POS.search(s) or PRAISE.search(s) or local_praise or (stars and stars >= 4):
        return "好评"
    return "中评"



# 主题按需处理的优先级排列。每条回复只读取受控词表，不回显任何自由文本片段。
TOPICS = {
    "食品情况": r"头发|虫|异物|变质|不卫生|卫生|发霉|不舒服|馊|拉肚子|吃坏|不新鲜|腹泻|肚子|不干净|臭味|没熟|夹生",
    "漏餐": r"漏[单餐发送装给放掉]|丢了|少[一个发送给装放了配]|忘(记|了)?[加放装给带送]|没给|没有给|没[放带送收到]|没[有给带放送装]{0,3}(?:筷子|勺子|餐具|卤蛋)|只收到|没配",
    "错餐": r"送错|配错|做错|给错|送成|拿错|发错|弄反|不是我点",
    "口味备注": r"备注|注明|写了|不要葱|没看要求|不放葱|不加葱",
    "封装": r"漏|洒|撒|破了|盒盖|破损|打包|包装|袋子|湿透|严实|盒子|翻了|翻车",
    "服务": r"服务|态度|挂了|凶人|骂人|回复|没人理",
    "温度": r"凉了|凉透|凉得|冷掉|冷了|冷透|冰凉的面|热乎|温度|热的|热气",
    "面条口感": r"坨|结块|成团|拌不开|筋道|劲道|弹牙|软硬|硬一点|太[软硬]|偏[软硬]|软了|硬了|干了|有点干|太干",
    "出餐速度": r"配送|骑手|送得|送来|等了|等太久|超时|速度|太慢|很慢|这么慢|特别慢|超慢|蜗牛|等到|迟到|来得|很快|快一些",
    "分量": r"分量|份量|太少|偏少|多一些|少了点|再多|吃饱|吃得饱|馅足|多加|量大",
    "咸淡": r"咸|淡|齁",
    "辣度": r"辣",
    "甜度与冰量": r"甜|冰量|少冰|无糖|冰冰",
    "油量": r"油",
    "价格": r"价格|贵|实惠|性价比|划算|便宜",
    "酱香": r"炸酱|麻酱|香|肉酱|酱汁",
}
DISHES = ("鱼籽炸酱面", "热干面", "牛肉拌面", "牛肉面", "小馄饨", "卤蛋", "豆浆", "酸梅汤", "鱼籽", "炸酱面", "牛肉", "馄饨")


def topic(text):
    # 先看用户明确反馈的问题，避免被开头的一句夸奖或单独的菜名盖过。
    for pat,_ in CONTEXT[1:4]:
        text=re.sub(pat,"",clean(text))
    for key,pat in (
        ("食品情况",r"(?:勺[子柄]?|筷[子头]?|餐具|汤匙|碗底|碗里|杯口).{0,8}(?:油渍|污[垢渍]|脏东西|没洗干净|饭渣|霉斑)"),
        ("封装",r"(?:碗盖|盖子|杯盖|饭盒|盒盖|汤盒).{0,5}(?:没扣|没[压盖拧]紧|松了|脱落)|(?:整|满)[袋包].{0,3}(?:汤|油渍|汁水)|(?:酱汁?|汤汁?|酱料).{0,6}(?:单独|分开)[放装]"),
        ("服务",r"主动.{0,8}确认.{0,4}(?:忌口|备注|要求)|骑手.{0,8}礼貌"),
        ("食品情况",r"发酸|发馊|生肉|(?<!生)(?<!脆)生的|白芯|没煮熟|没做熟|没熟|头发|异物|变质|发霉|馊|过期|夹生|异味|变味|酸臭|不干净|虫子|蟑螂|玻璃|钢丝|塑料[片屑]|毛发|不舒服|腹泻|拉肚子|不新鲜"),
        ("错餐",WRONG_SIZE),
        ("漏餐",MISSING_FOOD),
        ("错餐",r"错[餐单]|送错|装错|拿错|弄反|做错|给错|(?:点|订|买|要|说好).{1,24}(?:变成|成了|换成|送成|却是|拿到的是|给的是|送[来到]的?是)"),
        ("漏餐",r"漏[配收带装送拿给发]|加[购点].{0,8}没[给送]|白面[条,！。!?]|[忘落]了?[发给装配带]|[没不]见[着到了]|没有收到|少[配装发送给拿带收]|少了[一两二三0-9几]?[份盒碗杯个]|(?:点|订|买).{1,25}(?:就一|只[给送有收拿])"),
        ("口味备注",r"备注|不放葱|不要葱|特意写|注明|要是.{0,10}(?:葱|蒜|香菜|配菜)|(?:放|加).{0,3}(?:葱|蒜|香菜)"),
        ("服务",r"客服.{0,6}(?:不回|不理|挂|没人)|态度|不理人|挂我|很凶|服务[太不很]"),
        ("封装",r"洒|撒[得到出满]|漏[汁油汤了光得到满]|渗[漏油汤]|破裂|开裂|裂了|破损|分开装"),
        ("面条口感",r"坨|拌不开|挑不开|黏成|黏在|太硬|太软|粘成|硬邦邦|没熟|干了|有点干|软硬|硬一点"),
        ("面条口感",r"煮破|太软|过硬|太硬|硬得|有点软|有点硬|嚼不烂|咬不动|煮烂|硬了"),
        ("出餐速度",r"等得|等了|迟到|配送[很有较略慢太]|等[餐候].{0,5}久|小时"),
        ("温度",r"凉[了透]|冷[了透掉]|冰凉的面|有点[凉冷]|稍[微有]?[凉冷]|冷冰冰|热气|热腾|热乎|还是热"),
        ("酱香",r"酱(?:汁|料|的量|给得|给的)?(?:稍微|有点|偏|略微|稍|太|再)?(?:少了点|少了些|少了一点|少|多|不够|再多)"),
        ("分量",r"(?:料|肉|配菜|葱|菜|饭|面条|分量|份量|量)(?:给得|给的|给|放得|放的)?(?:有点|稍微|略微|偏|略有)?(?:少了[一]?[点些]|偏少|多了[一]?[点些])"),
        ("分量",r"没.{0,8}几[粒片块]|有点少|分量偏少|(?:肉|馅|鱼籽).{0,6}(?:几[粒片个]|偏少|太少|有点少)|没吃饱|不够吃|份量小"),
        ("价格",r"太贵|价格[有稍偏]|略贵|偏贵|不值"),
        ("咸淡",r"咸|太淡|偏淡|略淡|有点淡|齁"),
        ("甜度与冰量",r"偏甜|有点甜|少糖|无糖|多少糖|少冰|太甜"),
        ("酱香",r"稀|稠|酱.{0,4}(?:再多|偏少|太少|多一点)"),
        ("出餐速度",r"出餐|送得|送来|送到|等了|超时|太慢|等太久|催了|等了|迟迟"),
        ("辣度",r"辣得|好辣"),
        ("面条口感",r"停不下|拌匀|爽口|爽滑|顺滑"),
        ("整体体验",r"单[点卖买]|另[外购]|加购|单独[点卖买]"),
    ):
        if re.search(pat,text):
            return key
    for key, pat in (
        ("食品情况", TOPICS["食品情况"]),
        ("漏餐", r"漏装|漏送|少给|少送|忘[了记]?[带装放送加]|少了.{0,3}[份杯碗]|只收到"),
        ("错餐", TOPICS["错餐"]),
        ("口味备注", r"备注.{0,16}(还放|结果|却|没按|没看|辣得)"),
        ("封装", r"漏[油汁汤了得]|洒|破损|盖子开了"),
        ("温度", r"凉了|凉透|冷掉|冷了|冷透"),
        ("面条口感", r"坨成|拌不开|太硬|太软"),
        ("咸淡", r"太咸|太淡|齁|死咸|有点咸"),
        ("分量", r"太少|没吃饱"),
    ):
        if re.search(pat, text):
            return key
    if re.search("筷子|勺子|餐具", text) and "拌不开" not in text and not re.search(TOPICS["食品情况"], text):
        return "餐具"
    for label, pattern in TOPICS.items():
        if re.search(pattern, text):
            return label
    return "整体体验"


def dish(text):
    return next((name for name in DISHES if name in text), "这份餐")


# 正向回应、中性建议回应、投诉处理动作、精简动作
RESPONSES = {
    "食品情况": ("谢谢您对食材的认可。", "谢谢提醒，我们会和后厨核对食材与加工环节。", "请先暂停食用，保留餐品并通过平台订单联系店里。我们会优先核查原料、备餐和封装环节。", "请先暂停食用并保留餐品，通过平台订单联系我们核查。"),
    "漏餐": ("谢谢您留意到配餐细节。", "配餐数量我们会再对照小票核一遍。", "麻烦从原订单联系店里，我们会对着小票逐项核实，打包前再多清点一遍。", "请从原订单联系我们核对漏装的餐品。"),
    "错餐": ("很高兴餐点合您的心意。", "我们把小票和餐盒标签再对照一遍。", "请通过原订单联系我们核对餐品。我们也会检查贴签和取餐交接环节。", "请从原订单联系我们核对餐品和取餐标签。"),
    "餐具": ("餐具准备得合适就好。", "我们会按订单里的餐具选项清点。", "用餐不方便，真抱歉。我们会核对餐具选项，封袋前再查一遍筷勺。", "我们会按餐具选项再查一遍筷勺。"),
    "口味备注": ("备注里的小要求我们都认真看，合口味就好。", "谢谢您提到备注，我们会让后厨在出餐时再对一遍。", "下锅前和封袋前，我们都会再核对小票上的口味要求。也请通过原订单联系我们核实。", "我们会在下锅和装盒时再核对口味备注。"),
    "封装": ("出门前把盒盖压紧，您收到时干干净净，我们也踏实。", "我们会再检查盒盖和封口，尽量让汤汁留在盒里。", "我们会检查盒盖密合度和封袋方式。若有餐损，请通过原订单联系我们核实。", "我们会复查封口，餐损请从原订单联系我们。"),
    "服务": ("谢谢您留意到店员的用心。", "您的感受我们记下了，会和当班伙伴一起复盘。", "我们会向当班伙伴核实沟通过程，把情况说明白，耐心听完再答复。", "我们会核实当班沟通情况，认真听完再答复。"),
    "温度": ("面趁热拌才香，知道送到还热乎，我们就放心了。", "温度这点我们会留意，出餐和交接再衔接紧一些。", "我们会排查装盒到取餐的等待时间，也会检查保温包装。", "我们会复查保温包装和交接时长。"),
    "面条口感": ("这一口面条的口感您喜欢，师傅听了也会高兴。", "软硬度的建议记下了，我们会再试试煮面和沥水的时间。", "面条口感没做好，我们会复查煮面时间和沥水步骤，试试更适合外送的装盒方式。", "我们会复查煮面和沥水时间，留意外送后的口感。"),
    "出餐速度": ("收到餐没耽误您的安排，真好。", "关于等餐时间，我们会再核对高峰期的备餐和取餐节奏。", "让您久等了。我们会对照出餐和取餐时间，看看哪里能缩短等待。", "我们会核对出餐到取餐的时间，减少等待。"),
    "分量": ("这一份能让您吃得满足，我们也开心。", "分量的建议收到，我们会对照配餐标准再称一称。", "关于分量，我们会对照小票和配餐标准核实，装盒时再称量一遍。", "我们会核对本单分量和装盒标准。"),
    "咸淡": ("咸淡正好，拌起来才有滋味。", "谢谢您提到咸淡，我们会试味并复核每份调味的用量。", "咸淡没有把握好，我们会试味并复核每份调味的用量。", "我们会再试味，核对每份的调味用量。"),
    "辣度": ("辣度合适，吃起来才过瘾。", "您说的辣度我们记下了，会和师傅再对一下辣油用量。", "这回辣度没调合适，我们会核对辣油用量和口味备注。", "我们会复核辣油用量和口味备注。"),
    "甜度与冰量": ("清爽合口，搭着面吃就很舒服。", "饮品的建议记下了，我们会评估甜度和冰量能否分开选。", "饮品没合您口味，我们会检查配比和出杯时的冰量。", "我们会检查饮品的配比和冰量。"),
    "油量": ("您吃着不腻，我们很高兴。", "油量的反馈收到，我们会再看看调拌时的比例。", "我们会复核油量和调拌比例，让面和酱拌得更匀。", "我们会尝味，复查调拌时的油量。"),
    "价格": ("您觉得吃得值，小店就有了做下去的动力。", "您对价格的感受我们记下了，会再核对分量和搭配。", "没让您觉得物有所值，我们会复核标价、分量和配餐说明。", "我们会复查标价、分量和配餐说明。"),
    "酱香": ("您尝到了酱里的香味，拌匀了吃更有滋味。", "酱料的建议记下了，我们会再尝一遍出锅的味道和浓稠度。", "酱料没合您口味，我们会和师傅一起试味，检查配比和火候。", "我们会复核酱料配比和火候。"),
    "整体体验": ("能让您吃得开心，就是小店的好消息。", "谢谢您直说。若方便，也欢迎在订单里告诉我们哪一点可以做得更好。", "这回没能让您满意。若方便，请在原订单里告诉我们具体情况，我们会认真核实。", "方便的话请从原订单告诉我们详情，我们会核实。"),
}

def compose(text, label, tone="自然"):
    key, product, idx = topic(text), dish(text), LABELS.index(label)
    detail = RESPONSES[key][3 if tone == "简短" and idx == 2 else idx]
    special = (
        ("少冰", "少冰的建议收到，我们会看看能否给饮品加上冰量选项。"),
        ("无糖", "谢谢您提到无糖的选择，我们会和做豆浆的师傅商量一下。"),
        ("干了|有点干", "面偏干的问题记下了，我们会留意沥水时间和拌酱的稠度。"),
        ("多一些|再多|多加", "希望分量再多一些的建议记下了，我们会看看能否提供加量选项。"),
    )
    if idx == 0:
        for pattern, positive in (
            ("爆开|爆汁|爆浆", "鱼籽在嘴里轻轻一爆，配着酱香吃，您喜欢就好。"),
            ("卤蛋.{0,4}入味", "一颗卤蛋配一碗面，能吃出卤香，师傅也很开心。"),
            ("肉.{0,4}软烂", "牛肉软烂又能拌进酱里，合大家的口味就好。"),
            ("皮薄馅足", "一口咬开能吃到满满的馅，我们也很有成就感。"),
            ("回购|每回|好几次", "您常来吃，就是对小店的鼓励。我们会把每一份都做稳。"),
            ("不放葱|不加葱", "小票上的口味要求，我们会继续逐项核对。"),
        ):
            if re.search(pattern, text):
                detail = positive
                break
    if idx == 1:
        detail = next((v for p, v in special if re.search(p, text)), detail)
    if idx == 2 and tone != "简短":
        if key == "漏餐" and "卤蛋" in text:
            detail = "加点的卤蛋漏了，麻烦从原订单联系店里核实。我们会把加餐项单独勾对再封袋。"
        if key == "封装" and ("凉" in text or "冷" in text):
            detail = "餐到手时已经凉了，还发生了渗漏。我们会检查盒盖密合度与保温包装，也会核对等餐时间。"
        if key == "封装" and "豆浆" in text:
            detail = "豆浆渗漏给您添麻烦了，我们会复查杯口封膜和饮品装袋。请从原订单联系店里核实餐损。"
    # 仅使用预先审定的语句。主题聚焦最需要回应的细节，不复制顾客原文。
    if idx == 0:
        for pat,response in (
            (r"主动.{0,8}确认.{0,4}(?:忌口|备注|要求)", "谢谢您留意到这个细节。遇到需要确认的口味要求，我们会先问清楚再备餐。"),
            (r"骑手.{0,8}礼貌", "谢谢您也留意到骑手的用心。收到餐时能有个好心情，我们也很开心。"),
            (r"豆浆.{0,4}(?:热乎|热腾|温热)", "能喝上一口温热的豆浆，搭配主食更舒坦。谢谢您的分享。"),
            (r"酱香.{0,12}(?:嚼劲|筋道|劲道)", "谢谢您喜欢这口酱香！煮面时我们也会留意火候，让面条拌好后还带些嚼劲。"),
            (r"第[二三四五六七八九十\d]+次|又点了", "欢迎再次光顾！很高兴熟悉的味道还是合您的口味。"),
            (r"(?:袋|包装|封口).{0,8}(?:用心|仔细).{0,8}(?:够|足)", "谢谢您认可分量和包装。出餐时我们会继续把每份餐称好、封好。"),
            (r"(?:单[点卖买]|单独[点卖买]|加购|另外[买点])", "谢谢您喜欢这口配菜！单独加点的想法我们记下了，会请后厨评估。"),
            (r"冰冰凉|冰镇|解暑|解腻", "冰凉的饮品配上一碗面，吃完也清爽，谢谢您喜欢这份搭配。"),
            (r"馄饨.{0,9}(?:热|暖)|(?:热|暖).{0,9}馄饨","热乎的馄饨配一口汤，吃得舒服就好。谢谢您惦记小店。"),
            (r"分开[装放]|单独[装放]|汤面分离", "分开装能减少浸泡时间，拌起来更方便。谢谢您留意到这个细节。"),
            (r"虾皮|馅儿?大|皮薄", "馄饨皮和馅的搭配能合您的口味，我们真开心。" if "馄饨" in text else "皮和馅都合口味，师傅的功夫没白费。"),
            (r"蛋黄|卤蛋.{0,3}有味", "卤香能透进蛋黄里，吃着才够味，谢谢您留意到这个细节。"),
            (r"牛肉.{0,9}(?:不柴|嫩|厚|软)|不柴", "肉炖到软嫩还留着嚼头，配面吃正合适。谢谢您的认可！"),
            (r"鱼籽.{0,6}(?:脆|弹|嚼)", "谢谢您喜欢鱼籽的口感！师傅会留意火候，保留这一口脆。"),
            (r"黄瓜|萝卜|配菜", "清爽的小菜搭着酱一起吃，口感更丰富。谢谢您喜欢这份搭配。"),
            (r"甜|糖", "甜度合您口味就好，您提到的用糖分量也会转告师傅。"),
            (r"推荐|安利|介绍给", "谢谢您愿意分享给身边的人！我们会把每份餐都仔细备好。"),
            (r"回购|又来|常点|常来|继续点|每次|比上次", "能让您愿意再来，小店很受鼓励。下次也盼着听到您的意见。"),
            (r"光盘|吃光|停不下|吃完还|意犹未尽", "听您说吃得这么尽兴，后厨的师傅也会高兴。谢谢您来捧场！"),
            (r"送[来得]|出餐|准时|速度|配送", "能赶上您用餐的时间就好。我们会继续把出餐和打包衔接好。"),
        ):
            if re.search(pat,text):
                detail=response
                break
    if idx == 1:
        for pat,response in (
            (r"(?:酱汁?|汤汁?|酱料).{0,6}(?:单独|分开)[放装]", "分开装的建议很实用，拌的时候也方便自己控制用量。我们会和打包的伙伴商量一下。"),
            (r"(?:包装|餐盒).{0,6}(?:普通|一般)", "谢谢您提到包装。我们会一起看看餐盒是否好打开、拿取是否方便。"),
            (r"(?:分量|份量).{0,12}(?:正好|刚好|合适)", "分量合适就好，谢谢您特意告诉我们。"),
            (r"软硬(?:正好|适中|合适)", "面条软硬合适就好，我们会继续留意煮面的时间。"),
            (r"(?:芝麻酱|酱汁|酱料|炸酱|麻酱)(?:的量|给得|给的)?(?:稍微|有点|偏|略微|稍|太|再)?(?:少|不够|再多)","收到您对酱料分量的建议。我们会再试拌，看看每份的用量能不能把面条拌匀。"),
            (r"有[一]?点坨|略微坨|稍微坨|有些结块","谢谢您提到面条有些粘连。我们会留意沥水和装盒的时间，试试怎样让面更好拌开。"),
            (r"馅儿?|肉味","关于馅料的口感，我们会再核对配料比例，看看怎样让肉香更明显。"),
            (r"(?:分量|份量).{0,3}够(?!.*[凉冷])|能吃饱(?!.*[凉冷])","谢谢您分享用餐感受。除了分量，我们也会留意调味和配菜的搭配。"),
            (r"葱花|香菜|蒜末|配菜", "谢谢您提到配菜的搭配。我们会看看怎样把加减小料的选项写得更清楚。"),
            (r"酱.{0,6}(?:稠|稀|浓|薄)", "酱的稠度影响拌面的口感，我们会试拌后再核对调制比例。"),
            (r"(?:酱|口味|面).{0,6}甜", "谢谢您提醒酱料的甜度，我们会请师傅试味，看看甜咸比例是否合适。"),
            (r"漏|洒|包装|渗", RESPONSES["封装"][1]),
            (r"鱼籽.{0,6}(?:几粒|量|偏少|少了)", "您留意到鱼籽的分量，我们会复核每碗的用量和拌匀程度。"),
            (r"价格|贵", "谢谢您提到价格和分量，我们会把配料和份量标得更明白，让您选餐时更方便。"),
            (r"有点凉|偏凉|略凉|不够热", "温度没达到预期，我们会再看出餐后等候取餐的时间，也会检查保温包装。"),
        ):
            if re.search(pat,text):
                detail=response
                break
        else:
            if key == "整体体验" or (key=="封装" and "打包" in text):
                # 稳定变体，刷新不改变已审内容。
                choices=(
                    "谢谢您告诉我们吃下来的感受。您更希望调整口味还是分量，欢迎在原订单里说一说。",
                    "谢谢您特意留言。我们会和师傅一起试味，也想听听哪一点还能再改进。",
                    "这次没给您留下太深的印象。若方便，欢迎告诉我们更偏爱的口味，我们会认真参考。",
                    "谢谢您的坦率反馈。我们会再试试面和配菜的搭配，看看还有哪里能做得更合口。",
                )
                detail=choices[int(hashlib.sha256(text.encode()).hexdigest()[:8],16)%len(choices)]
    if idx == 2:
        if key == "餐具":
            detail="我们会对照小票上的餐具选项，封袋前再核对筷勺是否放齐。"
        if key == "口味备注" and re.search("餐具|筷子|勺子",text):
            detail="口味要求和餐具都要核对。我们会在备餐时看清备注，再在封袋前逐项检查筷勺。"
        if key == "封装" and re.search("碗盖|盖子|汤碗|杯盖|盒盖",text):
            detail="我们会逐一按压检查盖沿，把汤品单独装袋。请从原订单联系店里核实餐损。"
        if key == "出餐速度" and re.search("没人回|没回|不回复|不理人",text):
            detail="让您久等了，催单时也没能及时答复。我们会对照出餐和交接时间，和当班伙伴核实回复情况。"
        if key == "食品情况" and re.search("油渍|污[垢渍]|没洗干净|饭渣|霉斑",text):
            detail="请先停用并保留相关餐具，通过原订单联系店里。我们会立即核对餐具清洁、存放和装袋环节。"
        if key == "食品情况" and re.search("豆浆|饮品",text) and re.search("馊|酸臭|变质|异味",text):
            detail="请先暂停饮用，保留饮品和包装，通过原订单联系店里。我们会优先核对该批次的制作时间和存放情况。"
        if key == "面条口感" and re.search("馄饨|饺子",text):
            detail="我们会检查面皮的厚薄和收口，也会复查煮制时间，留意装盒时有没有破皮。"
        if key == "面条口感" and re.search("肉.{0,10}(?:柴|硬|不烂|不动)",text):
            detail="肉的口感没有做好，我们会重新核对切块的厚度和炖煮的火候。"
        if key == "分量" and re.search("鱼籽",text):
            detail="我们会重点核对鱼籽的分量和拌制步骤，麻烦您通过原订单联系店里，一起查清原因。"
        if key == "漏餐" and re.search(MISSING_FOOD,text):
            detail="您提到餐品里没有找到应有的配料，麻烦从原订单联系店里，我们会核实配料和配餐步骤。"
        if key == "漏餐" and re.search("态度|挂[我电]|服务|没人回|不理人|不接|不回复",text):
            detail="我们会核对小票与餐品，也会向当班伙伴了解沟通情况。请从原订单联系我们核实。"
        if key == "漏餐" and re.search("少了|仅|只有|只送|就一",text):
            detail="请通过原订单联系店里，我们会逐份核对主餐和加餐的数量，检查分袋时有没有漏装。"
        if key == "漏餐" and re.search("冰凉|凉透|冷了|凉了",text):
            detail="餐品没送齐，到手时还凉了。请从原订单联系店里，我们会核对小票、分袋数量和保温交接情况。"
        if key == "错餐":
            detail="餐品和预期不符，请从原订单联系我们核对。我们也会逐项复查小票、贴签和交接。"
            if re.search(WRONG_SIZE,text):
                detail="请通过原订单联系我们核实规格和价格。我们会对照小票、份量和餐盒标签逐项核查。"
        if key == "出餐速度" and re.search("凉|冷",text):
            detail="让您久等，餐品还凉了。我们会核对出餐和取餐时间，并复查打包时的保温措施。"
        if key == "食品情况" and re.search("虫|头发|毛发|异物|钢丝|玻璃|塑料",text):
            detail="请先暂停食用，保留餐品与包装，从原订单联系店里。我们会优先排查食材清理和出餐检查环节。"
    if key == "食品情况" and idx == 2:
        return "真对不起，让您遇到这个情况。" + detail
    mentions = product != "这份餐" and key != "错餐"
    if tone == "简短":
        return ("谢谢喜欢！", "", "实在抱歉。")[idx] + detail
    if tone == "街坊":
        return ("多谢街坊捧场！", "谢谢您跟小店说实在话。", "这回给您添麻烦了，实在对不住。")[idx] + detail
    openers = (
        "谢谢您喜欢" + product + "！" if mentions else "谢谢您特意来告诉我们！",
        "您对" + product + "的反馈收到了。" if mentions and key not in ("整体体验", "分量", "油量", "甜度与冰量") else "",
        "这份" + product + "让您费心了，实在抱歉。" if mentions else "这次给您添麻烦了，实在抱歉。",
    )
    if detail.startswith("谢谢") and idx==0:
        return detail
    if idx==0 and product=="这份餐":
        return detail if len(detail)>=19 else openers[idx]+detail
    return openers[idx] + detail


def parse_import(raw):
    if not isinstance(raw, str) or not raw.strip() or len(raw) > 80000:
        raise ValueError("请提供非空文本，单批不超过八万字")
    raw = raw.strip().lstrip("\ufeff")
    first = raw.splitlines()[0]
    delimiter = "\t" if "\t" in first else ","
    headers = [s.strip().strip('"') for s in first.split(delimiter)]
    col = next((headers.index(x) for x in ("评价", "内容", "评价内容", "评论", "评论内容", "text", "review") if x in headers), None)
    score = next((headers.index(x) for x in ("星级", "评分", "分数", "rating", "stars") if x in headers), None)
    try:
        if col is not None:
            rows = list(csv.reader(io.StringIO(raw), delimiter=delimiter, strict=True))[1:]
        else:
            col, score, rows = 0, None, [[s] for s in raw.splitlines()]
    except csv.Error as exc:
        raise ValueError("请检查文件的引号和分隔符") from exc
    batch = []
    for i, row in enumerate(rows, 1):
        if not any(s.strip() for s in row):
            continue
        if len(batch) >= 200:
            raise ValueError("每批最多导入 200 条评价")
        if len(row) <= col or (score is not None and len(row) <= score):
            raise ValueError(f"第 {i} 条缺少列，请检查表头和分隔符")
        text = mask(row[col])
        if not text.replace("〔已隐藏〕", "").strip() or len(text) > 500:
            raise ValueError(f"第 {i} 条需包含有效评价，最多 500 字")
        stars = row[score].strip() if score is not None else ""
        if stars and stars not in ("1", "2", "3", "4", "5"):
            raise ValueError(f"第 {i} 条星级应为 1 到 5 的整数，也可留空")
        batch.append((text, int(stars) if stars else None))
    if not batch:
        raise ValueError("请在表头下填写评价内容")
    return batch



def _create(db):
    db.execute("""CREATE TABLE IF NOT EXISTS review_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT, owner TEXT NOT NULL, text TEXT NOT NULL,
      stars INTEGER, label TEXT NOT NULL, original_label TEXT NOT NULL,
      topic TEXT NOT NULL, reply TEXT NOT NULL, source TEXT NOT NULL,
      created TEXT NOT NULL, rev INTEGER DEFAULT 1 NOT NULL,
      challenge TEXT, expires INTEGER, folder TEXT NOT NULL DEFAULT 'inbox',
      approved_at TEXT, handled_at TEXT)""")
    db.execute("""CREATE TABLE IF NOT EXISTS review_inbox (
      receipt TEXT PRIMARY KEY, item INTEGER NOT NULL UNIQUE REFERENCES review_items(id),
      owner TEXT NOT NULL, reply TEXT NOT NULL, sent_at TEXT NOT NULL)""")


def init(db):
    """兼容仅按文字去重的旧版本，同时保留已审核回复、收件回执和操作历史。"""
    db.execute("SAVEPOINT reviews_upgrade")
    try:
        _create(db)
        cols = {r[1] for r in db.execute("PRAGMA table_info(review_items)")}
        # 旧版建表时声明了 UNIQUE(owner,[source,]text)，需要重建而不能只加索引。
        old = any(i[3] == "u" for i in db.execute("PRAGMA index_list(review_items)"))
        if old or "folder" not in cols:
            db.execute("ALTER TABLE review_items RENAME TO reviews_v1_items")
            db.execute("ALTER TABLE review_inbox RENAME TO reviews_v1_inbox")
            _create(db)
            names = ",".join(r[1] for r in db.execute("PRAGMA table_info(review_items)")
                             if r[1] in cols and r[1] not in ("challenge","expires"))
            db.execute(f"INSERT INTO review_items ({names}) SELECT {names} FROM reviews_v1_items")
            db.execute("INSERT INTO review_inbox(receipt,item,owner,reply,sent_at) SELECT receipt,item,owner,reply,sent_at FROM reviews_v1_inbox")
            for a,b in (("review_items","reviews_v1_items"),("review_inbox","reviews_v1_inbox")):
                if db.execute(f"SELECT COUNT(*) FROM {a}").fetchone()[0]!=db.execute(f"SELECT COUNT(*) FROM {b}").fetchone()[0]:
                    raise ValueError("评价数据升级校验失败，请保留原库")
            db.execute("DROP TABLE reviews_v1_inbox")
            db.execute("DROP TABLE reviews_v1_items")
        # 外卖导入按同文同星去重。点餐评价以原订单为准，允许不同顾客给出相同文字。
        if "order_id" not in {r[1] for r in db.execute("PRAGMA table_info(review_items)")}:
            db.execute("ALTER TABLE review_items ADD COLUMN order_id INTEGER")
        db.execute("DROP INDEX IF EXISTS idx_review_rating")
        db.execute("""CREATE UNIQUE INDEX IF NOT EXISTS idx_review_import ON review_items(
            owner,source,text,COALESCE(stars,0)) WHERE order_id IS NULL""")
        db.execute("""CREATE UNIQUE INDEX IF NOT EXISTS idx_review_order ON review_items(order_id)
            WHERE order_id IS NOT NULL""")
        db.execute("CREATE INDEX IF NOT EXISTS idx_review_owner ON review_items(owner,source,folder,id)")
        db.execute("""CREATE TABLE IF NOT EXISTS review_events (
            id INTEGER PRIMARY KEY, owner TEXT NOT NULL, item INTEGER NOT NULL,
            event TEXT NOT NULL, stamp TEXT NOT NULL)""")
        db.execute("CREATE INDEX IF NOT EXISTS idx_review_log ON review_events(owner,item,id)")
        if old:
            # 只刷新初始、未编辑、未送达的自动草稿。保留最初标签和用户手动操作。
            rows=db.execute("""SELECT id,owner,text,stars,label,reply,topic FROM review_items r
                WHERE rev=1 AND folder='inbox' AND approved_at IS NULL AND handled_at IS NULL
                  AND label=original_label
                  AND NOT EXISTS (SELECT 1 FROM review_inbox WHERE item=r.id)
                  AND NOT EXISTS (SELECT 1 FROM review_events WHERE item=r.id)""").fetchall()
            for rid,owner,text,stars,prior,reply,tag in rows:
                masked = mask(text)
                label = classify(masked,stars)
                new = (label,compose(masked,label),topic(masked))
                if new != (prior,reply,tag):
                    db.execute("UPDATE review_items SET label=?,reply=?,topic=?,rev=rev+1 WHERE id=?",(*new,rid))
                    event(db,owner,rid,"更新未审自动草稿")
    except Exception:
        db.execute("ROLLBACK TO reviews_upgrade")
        raise
    finally:
        db.execute("RELEASE reviews_upgrade")


def event(db, owner, rid, action):
    db.execute("INSERT INTO review_events(owner,item,event,stamp) VALUES (?,?,?,?)",
               (owner,rid,action,now()))


def _order_draft(text, label, tone="自然"):
    """点餐页不是外卖平台，不要让顾客跳转到不存在的申诉或追评入口。"""
    if not text:
        return {"好评": "谢谢您的肯定，期待下次为您做一碗热面。",
                "中评": "谢谢您的评分。方便的话，请告诉店员哪里还可以改进。",
                "差评": "很抱歉这次没能让您满意。请向店员出示这笔订单，我们会核实情况。"}[label]
    draft = compose(text, label, tone)
    draft = re.sub(r"(?:从|通过)(?:原|平台)订单联系(?:我们|店里)", "找店员", draft)
    return (draft.replace("在原订单里", "向店员").replace("从原订单", "当面")
            .replace("在订单里", "当面").replace("外送", "出餐"))


def attach_order_reviews(db, orders, guest, owner):
    """只以当前顾客的签名会话关联订单。仅回传已发送的回复，绝不读取草稿。"""
    if not orders:
        return
    ids = [order["id"] for order in orders]
    marks = ",".join("?" for _ in ids)
    rows = db.execute(f"""SELECT o.id,r.stars,r.text,r.created,m.reply,m.sent_at
        FROM orders o JOIN review_items r ON r.order_id=o.id
        LEFT JOIN review_inbox m ON m.item=r.id AND m.owner=r.owner
        WHERE o.guest=? AND r.owner=? AND r.source='点餐' AND o.id IN ({marks})""",
        (hashlib.sha256(guest.encode()).hexdigest(),owner,*ids))
    feedback = {r["id"]:{k:r[k] for k in ("stars","text","created","reply","sent_at")} for r in rows}
    for order in orders:
        order["feedback"] = feedback.get(order["id"])


def submit_order_review(db, body, guest, owner):
    """在点餐写事务内校验所有权及状态，重复提交相同内容返回原回执。"""
    oid, stars, raw = body.get("id"), body.get("stars"), body.get("text","")
    if type(oid) is not int or not 0 < oid < 2**63:
        raise ValueError("请先选择本机的订单")
    if type(stars) is not int or not 1 <= stars <= 5:
        raise ValueError("请选择一到五星")
    if not isinstance(raw,str) or len(raw)>300:
        raise ValueError("评价最多可写 300 字")
    text = mask(raw)
    if len(text)>300:
        raise ValueError("评价最多可写 300 字")
    order = db.execute("SELECT stage FROM orders WHERE id=? AND guest=?",
                       (oid,hashlib.sha256(guest.encode()).hexdigest())).fetchone()
    if not order:
        raise ValueError("未找到订单，请在下单时的浏览器中操作")
    target = {"id":oid}
    attach_order_reviews(db,[target],guest,owner)
    prior = target["feedback"]
    if prior:
        if prior["stars"] == stars and prior["text"] == text:
            return {"feedback":prior,"repeated":True}
        raise ValueError("这笔订单已评价，请刷新查看")
    if order["stage"] not in (0,1,2,3):
        raise ValueError("已取消的订单不能评价")
    label = classify(text,stars)
    stamp = now()
    rid = db.execute("""INSERT INTO review_items
        (owner,text,stars,label,original_label,topic,reply,source,created,order_id)
        VALUES(?,?,?,?,?,?,?,'点餐',?,?)""",
        (owner,text,stars,label,label,topic(text),_order_draft(text,label),stamp,oid)).lastrowid
    event(db,owner,rid,"收到点餐评价")
    attach_order_reviews(db,[target],guest,owner)
    return {"feedback":target["feedback"],"repeated":False}


def ingest(db, owner, raw, source):
    added, negatives, first, hidden = 0, 0, 0, 0
    batch = parse_import(raw)
    timestamp = now()
    for text, stars in batch:
        label = classify(text, stars)
        if stars is None and db.execute("SELECT 1 FROM review_items WHERE owner=? AND source=? AND text=?", (owner,source,text)).fetchone():
            hidden += int(bool(db.execute("SELECT 1 FROM review_items WHERE owner=? AND source=? AND text=? AND folder!='inbox'", (owner,source,text)).fetchone()))
            continue
        c = db.execute("""INSERT OR IGNORE INTO review_items
          (owner,text,stars,label,original_label,topic,reply,source,created)
          VALUES(?,?,?,?,?,?,?,?,?)""",
          (owner, text, stars, label, label, topic(text), compose(text, label), source, timestamp))
        if c.rowcount == 1:
            added += 1
            if label == "差评":
                negatives += 1
            if not first or label == "差评":
                first = c.lastrowid
        else:
            hidden += int(bool(db.execute("""SELECT 1 FROM review_items WHERE owner=? AND source=?
                AND text=? AND stars IS ? AND folder!='inbox'""",(owner,source,text,stars)).fetchone()))
    return {"added": added, "skipped": len(batch) - added, "negative": negatives, "focus": first, "hidden":hidden}


def source_for(body):
    scope = body.get("scope","store")
    if scope != "store":
        raise ValueError("请重新选择评价来源")
    return "门店"


def listing(db, owner, source=None):
    rows = db.execute("""SELECT r.id,r.text,r.stars,r.label,r.original_label,r.topic,r.reply,
        r.source,r.order_id,r.created,r.rev,m.receipt,m.sent_at,r.folder,r.approved_at,r.handled_at
        FROM review_items r LEFT JOIN review_inbox m ON m.item=r.id AND m.owner=r.owner
        WHERE r.owner=? AND (? IS NULL OR r.source=? OR (?='门店' AND r.source IN ('导入','点餐')))
        ORDER BY r.id DESC""", (owner,source,source,source))
    return [dict(r) for r in rows]


def lookup(db, owner, body, source=None):
    if not isinstance(body,dict) or type(body.get("id")) is not int or not 0 < body["id"] < 2**62:
        raise ValueError("请先选择评价")
    row = db.execute("""SELECT r.*,m.receipt FROM review_items r
        LEFT JOIN review_inbox m ON m.item=r.id WHERE r.owner=? AND r.id=?""", (owner, body["id"])).fetchone()
    if not row or (source and row["source"]!=source and not (
            source=="门店" and row["source"] in ("导入","点餐"))):
        raise ValueError("没有找到这条评价")
    if type(body.get("rev")) is not int or body["rev"] != row["rev"]:
        raise ValueError("其他窗口刚刚更新了内容，请刷新后重试")
    return row


def move(db, owner, body, source):
    entries = body.get('entries')
    action = body.get('action')
    names = {'trash':'移入回收站','archive':'归档','restore':'恢复','purge':'永久删除'}
    if not isinstance(entries,list) or not 1<=len(entries)<=200 or not isinstance(action,str) or action not in names:
        raise ValueError("请选择 1 至 200 条评价及对应操作")
    if not source:
        raise ValueError("请选择单一评价来源")
    if action=='purge' and body.get('ack') is not True:
        raise ValueError("请确认永久删除")
    items=[lookup(db,owner,e,source) for e in entries]
    if len({r['id'] for r in items})!=len(items):
        raise ValueError("有重复选择的评价")
    for row in items:
        folder=row['folder']
        done=row['receipt'] or row['handled_at']
        if row['source']=='点餐' and action in ('trash','purge'):
            raise ValueError("点餐评价与顾客订单关联，回复后可归档")
        if action=='trash' and (folder!='inbox' or done or row['approved_at']):
            raise ValueError("仅未核准的待回复评价可删除。已完成的评价可归档")
        if action=='archive' and (folder!='inbox' or not done):
            raise ValueError("仅已完成的评价可归档")
        if action=='restore' and folder not in ('trash','archived'):
            raise ValueError("只可恢复回收站或归档记录")
        if action=='purge' and (folder!='trash' or done or row['approved_at'] or
             db.execute("SELECT 1 FROM review_events WHERE owner=? AND item=? AND event='核准对外回复'",(owner,row['id'])).fetchone()):
            raise ValueError("仅从未核准、从未发送的回收站记录可永久删除")
    for row in items:
        args=(owner,row['id'],row['rev'])
        if action=="purge":
            changed=db.execute("DELETE FROM review_items WHERE owner=? AND id=? AND rev=?",args)
            db.execute("DELETE FROM review_events WHERE owner=? AND item=?",args[:2])
        else:
            dest={"trash":"trash","archive":"archived","restore":"inbox"}[action]
            changed=db.execute("""UPDATE review_items SET rev=rev+1,folder=?,challenge=NULL,expires=NULL
                WHERE owner=? AND id=? AND rev=?""",(dest,*args))
            event(db,owner,row['id'],names[action])
        if changed.rowcount!=1:
            raise ValueError("评价已变化，请刷新重试")
    return {"moved":len(items),"items":listing(db,owner,source)}


CHECKLIST = {
    '食品情况':'先核实餐品和批次，保留包装，通知当班负责人检查备餐和存放记录。',
    '漏餐':'按小票逐项点数，检查加餐与分袋，交接时再看一次总件数。',
    '错餐':'核对小票、餐盒标签和取餐号，排查相邻两单是否拿反。',
    '餐具':'对照订单餐具选项，封袋前核实筷勺和餐巾。',
    '封装':'检查杯盖和盒沿是否扣紧，汤品单独装袋后再检查渗漏。',
    '口味备注':'备餐前圈出忌口和加减项，封袋时对照小票再核对一次。',
    '出餐速度':'分别核对接单、出餐和交接时间，定位等待最长的环节。',
    '温度':'对照出餐与取餐时间，检查保温袋和冷热分装。',
    '服务':'核查当班沟通记录，确认催单和售后消息是否及时回复。',
    '分量':'按规格抽称同一道菜，核对小票与装盒份量。',
    '面条口感':'计时复查煮面和沥水，试拌一份外送时间后的成品。',
    '价格':'对照菜单、外卖标价和小票，核查规格与加价说明。',
    '咸淡':'核对酱汁及盐的单份用量，换班前抽查调味。',
    '辣度':'对照订单辣度和辣油定量，检查分装标签。',
    '整体体验':'查看原评价，先确认具体问题，再决定需要调整的环节。',
}

def issue_digest(db, owner):
    """按录入日分窗。导入时间不能代表外卖消费日期，已归档记录仍计入历史。"""
    today=datetime.now(CST).date()
    since,previous,end=(today-timedelta(days=6)).isoformat(),(today-timedelta(days=13)).isoformat(),(today+timedelta(days=1)).isoformat()
    rows=db.execute("""SELECT r.topic, COUNT(*) AS total,
        SUM(CASE WHEN r.created>=? THEN 1 ELSE 0 END) AS recent,
        SUM(CASE WHEN r.created>=? AND r.folder='inbox' AND r.handled_at IS NULL AND m.item IS NULL THEN 1 ELSE 0 END) AS pending
        FROM review_items r LEFT JOIN review_inbox m ON r.id=m.item AND m.owner=r.owner
        WHERE r.owner=? AND r.source IN ('点餐','导入') AND r.created>=? AND r.created<?
          AND r.folder!='trash' AND r.label='差评' GROUP BY r.topic""",
        (since,since,owner,previous,end)).fetchall()
    issues=[]
    for topic_name,total,recent,pending in rows:
        if recent:
            issues.append(dict(topic=topic_name,recent=recent,prior=total-recent,pending=pending,
                         action=CHECKLIST.get(topic_name,'复查单份用量与配比，同一批次先试味再核对。')))
    issues.sort(key=lambda v:(not(v['topic']=='食品情况' and v['pending']>0),-v['pending'],-v['recent'],v['topic']))
    return dict(since=since,until=today.isoformat(),issues=issues,
                recent=sum(r['recent'] for r in issues),prior=sum(r[1]-r[2] for r in rows),
                pending=sum(r['pending'] for r in issues))

def handle(db, path, body, user):
    if not user or not isinstance(body, dict) or not path.startswith("/api/reviews/"):
        raise ValueError("需要店主登录")
    op = path[len("/api/reviews/"):]
    src = source_for(body)
    if op == "issues":
        return issue_digest(db,user)
    if op == "alerts":
        counts = db.execute("""SELECT COALESCE(MAX(r.id),0) AS newest, COUNT(*) AS pending,
            SUM(CASE WHEN label='差评' THEN 1 ELSE 0 END) AS negative
            FROM review_items r LEFT JOIN review_inbox m ON r.id=m.item
            WHERE r.owner=? AND m.item IS NULL AND r.folder='inbox' AND r.handled_at IS NULL
            AND (? IS NULL OR r.source=? OR (?='门店' AND r.source IN ('点餐','导入')))""",
            (user,src,src,src)).fetchone()
        return {k: counts[k] or 0 for k in counts.keys()}
    if op == "list":
        return {"items": listing(db, user,src)}
    if op == "import":
        result = ingest(db, user, body.get("raw"), "导入")
        return {**result, "items": listing(db, user,src)}
    if op == 'move':
        return move(db,user,body,src)
    if op not in ("draft", "polish", "save", "relabel", "preview", "approve", "deliver", "history", "handled", "reopen", "undo"):
        raise ValueError("没有这个操作")
    item = lookup(db, user, body,src)
    rid, rev, label = item["id"], item["rev"], item["label"]
    if op=='history':
        return {'events':[dict(r) for r in db.execute(
            "SELECT event,stamp FROM review_events WHERE owner=? AND item=? ORDER BY id DESC LIMIT 100",(user,rid))]}
    if item['folder']!='inbox' or item['receipt']:
        raise ValueError("回收站、已归档和已发送的记录不能直接修改")
    if op in ('handled','reopen','undo'):
        if item['source']!='导入' or not item['approved_at'] or body.get('ack') is not True:
            raise ValueError('请先由店主确认回复，再核对实际处理状态')
        if (op=='undo')!=bool(item['handled_at']):
            raise ValueError('当前状态不支持此操作')
        name={'handled':'店主标记已在外部处理','reopen':'撤销本地核准，重新编辑','undo':'撤销本地已处理标记'}[op]
        updated=db.execute("""UPDATE review_items SET approved_at=?,handled_at=?,rev=rev+1,challenge=NULL,expires=NULL
            WHERE owner=? AND id=? AND rev=?""",
            (None if op=='reopen' else item['approved_at'], now() if op=='handled' else None, user,rid,rev))
        if updated.rowcount!=1:raise ValueError("状态已变化，请刷新重试")
        event(db,user,rid,name)
        return {'items':listing(db,user,src)}
    if item['approved_at'] or item['handled_at']:
        raise ValueError('已核准的草稿不能直接更改，请先撤销本地核准')
    make_draft = _order_draft if item["source"]=="点餐" else compose
    if op in ("draft", "polish"):
        tone = body.get("tone", "自然")
        if tone not in TONES:
            raise ValueError("请选择已有语气")
        draft = make_draft(item["text"], label, tone)
        if op == "polish":
            from ai import complete
            output = complete(
                "你是面馆店主，只把草稿改成真诚具体的中文店主回复。保留实际解决动作，最多一百字。"
                "不加引号、个人信息、号码、广告、医疗建议、承诺、索评或补偿，不捏造事实。只输出正文。",
                json.dumps({"主题": item["topic"], "情绪": label, "语气": tone, "草稿": draft}, ensure_ascii=False))
            draft = safe_reply(output, item["text"])
        return {"reply": draft}
    if op == "relabel":
        label = body.get("label")
        if label not in LABELS:
            raise ValueError("请重新选择分类")
        draft = make_draft(item["text"], label)
    else:
        draft = safe_reply(body.get("reply"), item["text"])
    if op in ("approve","deliver"):
        if item["source"] != {"approve":"导入","deliver":"点餐"}[op]:
            raise ValueError("回复方式和评价来源不一致，请重新核对")
        token = body.get("token")
        if (body.get("approved") is not True or not isinstance(token, str) or
                not item["challenge"] or not item["expires"] or
                item["expires"] < time.time() or draft != item["reply"] or
                not secrets.compare_digest(hashlib.sha256(token.encode()).hexdigest(), item["challenge"])):
            raise ValueError("确认已失效，请重新预览回复")
        stamp=now()
        used = db.execute("""UPDATE review_items SET rev=rev+1,challenge=NULL,expires=NULL,approved_at=?
            WHERE owner=? AND id=? AND rev=? AND challenge=?""", (stamp,user,rid,rev,item["challenge"]))
        if used.rowcount != 1:
            raise ValueError("确认已失效，请刷新重试")
        if op=='approve':
            event(db,user,rid,'核准对外回复')
            return {'items':listing(db,user,src)}
        receipt = "ORDER-" + secrets.token_hex(5).upper()
        db.execute("INSERT INTO review_inbox(receipt,item,owner,reply,sent_at) VALUES(?,?,?,?,?)",
                   (receipt, rid, user, draft, stamp))
        event(db,user,rid,'店主确认，已回复到顾客订单')
        return {"receipt": receipt, "items": listing(db, user,src)}
    token = secrets.token_urlsafe(24) if op == "preview" else None
    updated = db.execute("""UPDATE review_items SET reply=?,label=?,rev=rev+1,challenge=?,expires=?
            WHERE owner=? AND id=? AND rev=?""",
            (draft, label, hashlib.sha256(token.encode()).hexdigest() if token else None,
             int(time.time()) + 120 if token else None, user, rid, rev))
    if updated.rowcount != 1:
        raise ValueError("另一台设备刚更新了内容，请刷新后重试")
    event(db,user,rid,{'save':'保存回复草稿','preview':'预览回复','relabel':'更正分类为'+label}[op])
    return {"reply": draft, "label": label, "rev": rev + 1, "token": token}
