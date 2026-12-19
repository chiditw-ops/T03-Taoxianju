"""Only narrate the server's public menu answers, never customer free text."""
import base64, hashlib, os, secrets, subprocess, threading, time
from collections import OrderedDict
from pathlib import Path
from functools import lru_cache
import re

ROOT = Path(__file__).resolve().parent
BANK = ROOT / 'narration'
LOCK = threading.Lock()
SLOTS = threading.BoundedSemaphore(2)
SAY = OrderedDict()
MAX_BYTES=2800000
TTL=1800
def key(text):
    return hashlib.sha256(text.encode('utf8')).hexdigest()

def speakable(text):
    # Some speech engines read the digits in 18.55 as a sequence.
    return re.sub(r'([一-鿿])(\d+)(?=元|\.)',r'\1，\2',text).replace('¥','人民币')

def synthesize(messages):
    if os.name!='nt':raise OSError('Windows offline voice unavailable')
    exe=Path(os.environ.get('SystemRoot','C:/Windows'))/'System32/WindowsPowerShell/v1.0/powershell.exe'
    script=(ROOT/'narrate.ps1').read_text('ascii')
    request=b''.join(base64.b64encode(speakable(text).encode('utf8'))+b'\n' for text in messages)
    result=subprocess.run([str(exe),'-NoLogo','-NoProfile','-NonInteractive','-Command',script],
        input=request,capture_output=True,check=True,timeout=8+len(messages),creationflags=subprocess.CREATE_NO_WINDOW)
    output=[base64.b64decode(s,validate=True) for s in result.stdout.splitlines() if s]
    if len(output)!=len(messages) or any(not valid(b) for b in output):
        raise ValueError('unexpected voice output')
    return output

def valid(b):
    return 1200<len(b)<=MAX_BYTES and b[:4]==b'RIFF' and b[8:12]==b'WAVE'

def register(text):
    if not isinstance(text,str) or not 1<=len(text)<=175:return None
    stamp=time.monotonic()
    with LOCK:
        while SAY and (len(SAY)>=256 or next(iter(SAY.values()))[1]<stamp): SAY.popitem(last=False)
        token=secrets.token_hex(16)
        SAY[token]=(text,stamp+TTL)
    return '/narration/'+token+'.wav'

@lru_cache(maxsize=16)
def generate(text):
    p=BANK/(key(text)+'.wav')
    if p.is_file():
        raw=p.read_bytes()
        if valid(raw):return raw
    return synthesize([text])[0]

def audio(token):
    with LOCK: req=SAY.get(token)
    if req is None or req[1]<time.monotonic():return None
    if not SLOTS.acquire(timeout=1):return None
    try:
        return generate(req[0])
    except (subprocess.SubprocessError,ValueError,OSError):
        return None
    finally:SLOTS.release()

def portion(raw,request):
    headers={'Accept-Ranges':'bytes'}
    if not request:return raw,200,headers
    match=re.fullmatch(r'bytes=(\d*)-(\d*)',request.strip())
    n=len(raw)
    if match and any(match.groups()) and max(map(len,match.groups()))<=12:
        a,b=match.groups()
        start=int(a) if a else max(0,n-int(b))
        end=min(n-1,int(b)) if a and b else n-1
        if 0<=start<=end<n:
            headers['Content-Range']=f'bytes {start}-{end}/{n}'
            return raw[start:end+1],206,headers
    headers['Content-Range']=f'bytes */{n}'
    return b'',416,headers
