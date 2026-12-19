"""Windows 当前用户的本地配置，在服务端启动时读取。"""
import os,sys,json,ctypes
from pathlib import Path
from ctypes import wintypes as wt

GROUPS={
 '菜品图片':[('IMAGE_API_KEY','生图密钥'),('IMAGE_MODEL','生图模型')],
 '回调域名':[('PUBLIC_BASE','公网 HTTPS 域名')],
 '客如云':[('KRY_APP_KEY','App Key'),('KRY_SHOP_ID','门店 ID'),('KRY_TOKEN','门店授权 Token'),('KRY_PUSH','已开通 V2 推送填 1')],
 '微信支付':[('WX_APPID','AppID'),('WX_MCHID','商户号'),('WX_SERIAL','商户证书序列号'),('WX_PRIVATE_KEY','商户私钥 PEM 路径'),('WX_PUBLIC_KEY_ID','支付公钥 ID'),('WX_PUBLIC_KEY','支付公钥 PEM 路径'),('WX_API_V3_KEY','API v3 密钥')],
 '支付宝':[('ALI_APP_ID','应用 ID'),('ALI_SELLER_ID','收款方 PID'),('ALI_PRIVATE_KEY','应用私钥 PEM 路径'),('ALI_PUBLIC_KEY','支付宝公钥 PEM 路径')]}
ALLOWED={'T03_'+key for group in GROUPS.values() for key,_ in group}
FILE=Path(os.getenv('LOCALAPPDATA',str(Path.home())))/'T03-Taoxianju'/'channels.dat'
class Blob(ctypes.Structure):
    _fields_=[('size',wt.DWORD),('buf',ctypes.c_void_p)]
def protect(raw,encrypt):
    src=ctypes.create_string_buffer(raw)
    a=Blob(len(raw),ctypes.cast(src,ctypes.c_void_p))
    b=Blob()
    lib=ctypes.windll.crypt32
    fn=lib.CryptProtectData if encrypt else lib.CryptUnprotectData
    if not fn(ctypes.byref(a),None,None,None,None,1,ctypes.byref(b)):
        raise OSError('当前 Windows 用户无法访问配置。')
    try:return ctypes.string_at(b.buf,b.size)
    finally:ctypes.windll.kernel32.LocalFree(ctypes.c_void_p(b.buf))
def read():
    if os.name!='nt' or not FILE.is_file():return {}
    return {k:v for k,v in json.loads(protect(FILE.read_bytes(),False).decode('utf-8')).items() if k in ALLOWED and isinstance(v,str) and v}
def apply():
    for k,v in read().items():os.environ.setdefault(k,v)
def edit():
    import tkinter as tk
    from tkinter import ttk,messagebox,filedialog
    root=tk.Tk();root.title('陶仙居  |  门店连接设置');root.geometry('650x515');root.minsize(560,480)
    controls={}
    try:old=read()
    except Exception:
        messagebox.showerror('配置未读取','请使用原 Windows 用户打开配置。');root.destroy();return
    ttk.Label(root,text='门店连接设置',font=('Microsoft YaHei UI',16,'bold')).pack(anchor='w',padx=22,pady=(18,4))
    ttk.Label(root,text='仅本机当前 Windows 账户可读取。留空即停用该参数，保存后重启 T03。').pack(anchor='w',padx=22,pady=(0,12))
    pages=ttk.Notebook(root);pages.pack(fill='both',expand=True,padx=20)
    def pick(field):
        f=filedialog.askopenfilename(filetypes=[('PEM','*.pem'),('All','*.*')])
        if f:field.set(f)
    for name,fields in GROUPS.items():
        tab=ttk.Frame(pages,padding=14);pages.add(tab,text='  '+name+'  ');tab.columnconfigure(1,weight=1)
        for i,(key,label) in enumerate(fields):
            k='T03_'+key
            value=tk.StringVar(value=old.get(k,''));controls[k]=value
            ttk.Label(tab,text=label).grid(row=i,column=0,sticky='w',padx=(0,10),pady=8)
            sensitive=key in ('KRY_TOKEN','WX_API_V3_KEY','KRY_APP_KEY','IMAGE_API_KEY')
            ttk.Entry(tab,textvariable=value,show='*' if sensitive else '').grid(row=i,column=1,sticky='ew')
            if key.endswith(('PRIVATE_KEY','PUBLIC_KEY')):
                ttk.Button(tab,text='选择文件',command=lambda v=value:pick(v)).grid(row=i,column=2,padx=(6,0))
        note={'菜品图片':'使用 llm.markyin.com 的生图服务。留空时沿用本机 SAIG 凭据和 qwen-image-3.0-pro。若需更换，请填写供应方已开通的模型名称。每次请求一张，可能占用图片额度。生成后自动添加「AI 生成」水印。','回调域名':'填写域名根地址，例如 https://pay.example.com。反向代理配置见《外卖与收款》。\n环境变量优先，未配置的支付渠道不会发起扣款。','客如云':'新单与取消需开通订单推送和详情查询权限，可能收费。','微信支付':'使用直连商户 Native 支付和微信支付公钥模式。','支付宝':'使用当面付扫码支付和普通公钥模式。'}[name]
        ttk.Label(tab,text=note,wraplength=485).grid(row=len(fields),column=0,columnspan=3,sticky='w',pady=12)
    if '--images' not in sys.argv:pages.select(1)
    def save():
        data={k:v.get().strip() for k,v in controls.items() if v.get().strip()}
        try:
            from server import public_domain
            public_domain(data.get('T03_PUBLIC_BASE',''))
            if data.get('T03_KRY_PUSH','0') not in ('0','1'):raise ValueError('推送开关请填 1 或留空。')
            for k,v in data.items():
                if k.endswith(('PRIVATE_KEY','PUBLIC_KEY')) and not (Path(v).is_absolute() and Path(v).is_file()):raise ValueError('请选择有效的公私钥文件。')
            caution=any(old.get(k)!=data.get(k) for k in ALLOWED if not k.startswith('T03_IMAGE_'))
            if not messagebox.askokcancel('确认保存',('有待收款订单时请先查单，勿中途更换商户。' if caution else '')+'确认保存当前配置？'):return
            FILE.parent.mkdir(parents=True,exist_ok=True)
            tmp=FILE.with_suffix('.tmp');tmp.write_bytes(protect(json.dumps(data).encode(),True));tmp.replace(FILE)
        except ValueError as e:messagebox.showerror('检查配置',str(e));return
        except Exception:messagebox.showerror('保存失败','请检查本机账户和文件权限。');return
        messagebox.showinfo('已保存','请关闭原服务窗口再启动 T03。');root.destroy()
    ttk.Button(root,text='保存配置',command=save).pack(anchor='e',padx=20,pady=16)
    root.mainloop()
if __name__=='__main__':edit()
