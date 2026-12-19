"""SAIG 兼容接口。密钥仅从店主进程的环境或当前用户 Windows 凭据中取。"""
import os, json, subprocess, http.client, shutil
from pathlib import Path
from functools import lru_cache

@lru_cache(maxsize=1)
def secret():
    key = os.getenv('SAIG_API_KEY','').strip()
    if key:
        return key
    if os.name=='nt':
        for root in dict.fromkeys([os.getenv('LOCALAPPDATA'),str(Path.home()/'AppData'/'Local')]):
            if not root or not (Path(root)/'SAIG-2026'/'key.dpapi').is_file():continue
            cmd=r"$ErrorActionPreference='Stop';$s=Get-Content -LiteralPath (Join-Path $env:LOCALAPPDATA 'SAIG-2026\key.dpapi')|ConvertTo-SecureString;[Console]::Write([Net.NetworkCredential]::new('',$s).Password)"
            for exe in [shutil.which('pwsh.exe'),shutil.which('powershell.exe')]:
                if not exe:continue
                try:
                    key=subprocess.check_output([exe,'-NoProfile','-NonInteractive','-Command',cmd],
                        timeout=5,stderr=subprocess.DEVNULL,env=dict(os.environ,LOCALAPPDATA=root),
                        creationflags=subprocess.CREATE_NO_WINDOW).decode().strip()
                    if key:return key
                except (OSError,subprocess.SubprocessError,UnicodeError):
                    continue
    return ''

def complete(system,prompt):
    key=secret()
    if not key:
        raise ValueError('未配置语言模型，请使用本地草稿。')
    obj={'model':os.getenv('SAIG_TEXT_MODEL','qwen4-max'),'messages':[{'role':'system','content':system},{'role':'user','content':prompt}],'stream':False}
    conn=http.client.HTTPSConnection('llm.markyin.com',timeout=14)
    try:
        conn.request('POST','/v1/chat/completions',json.dumps(obj,ensure_ascii=False).encode(),{'Content-Type':'application/json','Authorization':'Bearer '+key})
        resp=conn.getresponse()
        if resp.status!=200: raise ValueError()
        return json.loads(resp.read(250000))['choices'][0]['message']['content'].strip()
    except Exception:
        raise ValueError('语言模型暂不可用，原稿已保留。') from None
    finally:
        conn.close()
