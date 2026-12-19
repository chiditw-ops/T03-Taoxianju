"""店主菜图。绘图请求在写事务之外执行，未标注的原图不进入媒体库。"""
import base64
import binascii
from contextlib import closing
import http.client
import json
import os
from pathlib import Path
import re
import struct
import subprocess
import threading
from urllib.parse import urlsplit

import ai
import shop

HOST = 'llm.markyin.com'
DEFAULT_MODEL = 'qwen-image-3.0-pro'
LIMIT = 14 * 1024 * 1024
DRAWING = threading.BoundedSemaphore(1)
RENDERERS = threading.BoundedSemaphore(2)
SCRIPT = Path(__file__).with_name('ai_watermark.ps1')
# Never send a service key, cookies, or a store URL to an image host.
OSS = re.compile(r'[a-z0-9-]+\.oss-(?:accelerate|cn-[a-z0-9-]+|ap-[a-z0-9-]+)\.aliyuncs\.com')

def prompt_for(body):
    name = shop.clean(body.get('name'), 24, True)
    category = shop.category_name(body['category']) if body.get('category') else ''
    note = shop.clean(body['note'], 80, True) if body.get('note') else ''
    style = body.get('prompt', '')
    if not isinstance(style, str) or len(style)>300 or re.search(r'[\x00-\x08\x0b\x0c\x0e-\x1f\ud800-\udfff]',style):
        raise ValueError('摆盘与拍摄要求请控制在 300 字内。')
    parts = [f'拍摄一张中式餐厅的单品菜单照片，菜品名为「{name}」。']
    if category: parts.append('类别为「'+category+'」。')
    if note: parts.append('按以下配料、分量与口味呈现：'+note+'。')
    parts.append('自然侧光，真实的食物质感与色泽，适度景深，干净的桌面。方形构图，主菜和容器居中，四周保留裁切余量。')
    if style.strip(): parts.append('摆盘和拍摄偏好：'+style.strip()+'。')
    parts.append('仅画这一份菜品，不添加额外配菜、套餐、人物、包装、文字、招牌或拼贴。')
    return ''.join(parts)

def _receive(host, path, *, data=None, key=None, timeout, limit):
    headers = {'Accept':'image/png, image/jpeg'}
    if key:
        headers = {'Content-Type':'application/json', 'Accept':'application/json',
                   'Authorization':'Bearer '+key, 'Origin':'https://'+HOST,
                   'Referer':'https://'+HOST+'/saig/'}
    try:
        with closing(http.client.HTTPSConnection(host, timeout=timeout)) as conn:
            conn.request('POST' if data else 'GET',path,body=data,headers=headers)
            response = conn.getresponse()
            if response.status != 200:
                if not key:
                    raise ValueError('模型已响应，但取图失败。请先核对图片额度。')
                msg = {400:'模型未接受菜图描述或参数，请核对后再试。',401:'生图密钥无效或已过期。',
                       402:'生图额度不足。',403:'没有该绘图模型的使用权限。',404:'未找到绘图模型或服务接口。',
                       429:'绘图请求过多或额度不足，请稍后再试。'}
                raise ValueError(msg.get(response.status,'绘图服务暂不可用，请稍后再试。'))
            result = response.read(limit+1)
            if not result or len(result)>limit:raise ValueError('图片为空或过大，原图片未更换。')
            return result
    except (OSError, http.client.HTTPException, UnicodeError):
        raise ValueError('未能连接绘图服务或等待超时。未自动重试，请先核对图片额度。') from None

def _download(url):
    if not isinstance(url,str) or not url.isascii() or len(url)>12288 or re.search(r'[\x00-\x20\\#]',url):
        raise ValueError('临时图片地址无效。')
    try:
        u=urlsplit(url)
        host=u.hostname or ''
        valid=(u.scheme=='https' and u.port in (None,443) and u.username is None and u.password is None
               and (host==HOST or OSS.fullmatch(host)) and u.path.startswith('/') and not u.path.startswith('//'))
    except ValueError:valid=False
    if not valid:raise ValueError('暂不支持模型返回的图片地址，请核对绘图模型。')
    return _receive(host,u.path+('?' + u.query if u.query else ''),timeout=40,limit=LIMIT)

def _request(prompt,key,model):
    payload={'model':model,'prompt':prompt,'n':1,'stream':False,'response_format':'url'}
    raw=_receive(HOST,'/v1/images/generations',data=json.dumps(payload,ensure_ascii=False).encode('utf-8'),
                 key=key,timeout=355,limit=2*LIMIT)
    try:
        item=json.loads(raw)['data'][0]
        if not isinstance(item,dict):raise TypeError()
        if item.get('b64_json'):
            return base64.b64decode(item['b64_json'],validate=True)
        if item.get('url'):return _download(item['url'])
    except (UnicodeError,json.JSONDecodeError,KeyError,IndexError,TypeError,binascii.Error,RecursionError):
        pass
    raise ValueError('模型未返回可用的菜图，原图片未更换。')

def _dimensions(raw):
    if raw.startswith(b'\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR') and len(raw)>=33:
        return struct.unpack('>II',raw[16:24])
    if raw.startswith(b'\xff\xd8'):
        i=2
        while i+9<len(raw) and raw[i]==255:
            if raw[i+1]==255:
                i+=1
                continue
            size=int.from_bytes(raw[i+2:i+4],'big')
            if size<2 or i+2+size>len(raw) or raw[i+1]==218:break
            if raw[i+1] in (192,193,194) and size>=8:
                h,w=struct.unpack('>HH',raw[i+5:i+9])
                return w,h
            i+=2+size
    raise ValueError('模型返回的图片格式无效，需要 PNG 或 JPEG。')

def renderer():
    exe=Path(os.environ.get('SystemRoot',r'C:\Windows'))/'System32/WindowsPowerShell/v1.0/powershell.exe'
    if not exe.is_file() or not SCRIPT.is_file():
        raise ValueError('缺少 Windows 图片标注组件，无法保存 AI 图片。')
    return exe

def watermark(raw, *, generated=True):
    if not raw or len(raw)>LIMIT:raise ValueError('图片为空或超过 14 MB。')
    w,h=_dimensions(raw)
    if min(w,h)<(256 if generated else 96) or max(w,h)>8192 or w*h>25000000:
        raise ValueError('图片尺寸超出支持范围，请更换图片。')
    if not RENDERERS.acquire(timeout=4):raise ValueError('正在处理其他图片，请稍后重试。')
    try:
        # stdin is a byte stream. No paths, prompts, credentials or remote text in the script.
        proc=subprocess.run([str(renderer()),'-NoLogo','-NoProfile','-NonInteractive','-File',str(SCRIPT)],
                            input=raw,capture_output=True,timeout=20,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
        jpeg=proc.stdout
        if proc.returncode or not jpeg.startswith(b'\xff\xd8\xff') or not jpeg.endswith(b'\xff\xd9'):
            raise ValueError('未能写入 AI 生成水印，图片未保存。请检查 Windows PowerShell 及中文字体。')
    except (OSError,subprocess.SubprocessError):
        raise ValueError('图片标注组件暂不可用，未保存未标注的图片。') from None
    finally:RENDERERS.release()
    return with_provenance(jpeg)

def with_provenance(jpeg):
    # Restore AI provenance after rasterization, without retaining original EXIF data or signed URLs.
    xmp=(b'http://ns.adobe.com/xap/1.0/\0'
         b'<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">'
         b'<rdf:Description rdf:about="" xmlns:Iptc4xmpExt="http://iptc.org/std/Iptc4xmpExt/2008-02-29/" '
         b'xmlns:tx="urn:taoxianju:media" tx:VisibleLabel="AI-1">'
         b'<Iptc4xmpExt:DigitalSourceType>http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia'
         b'</Iptc4xmpExt:DigitalSourceType></rdf:Description></rdf:RDF></x:xmpmeta>')
    return jpeg[:2]+b'\xff\xe1'+struct.pack('>H',len(xmp)+2)+xmp+jpeg[2:]

def generate(body):
    prompt=prompt_for(body)
    if not DRAWING.acquire(blocking=False):raise ValueError('正在生成另一张菜图，请稍后再试。')
    try:
        key=os.getenv('T03_IMAGE_API_KEY','').strip() or ai.secret()
        if not key:raise ValueError('请在开店电脑运行「配置菜图模型.cmd」填写生图密钥，再重启服务。')
        model=os.getenv('T03_IMAGE_MODEL','').strip() or DEFAULT_MODEL
        if not re.fullmatch(r'[a-zA-Z0-9._/-]{1,100}',model) or not re.fullmatch(r'[!-~]{8,512}',key):
            raise ValueError('请核对生图密钥和模型名称。')
        renderer()
        return watermark(_request(prompt,key,model))
    finally:DRAWING.release()
