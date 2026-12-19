(()=>{
'use strict';
const $=id=>document.getElementById(id),cash=n=>'¥'+money(n),goto=' '+icon('chevron-right',16);
document.querySelectorAll('[data-glyph]').forEach(el=>el.insertAdjacentHTML('afterbegin',icon(el.dataset.glyph,19)));
if($('login')){
 $('hero').innerHTML=dishPhoto('lift');
 $('show').onclick=()=>{$('pin').type=$('pin').type==='password'?'text':'password';$('show').setAttribute('aria-label',$('pin').type==='password'?'显示店主码':'隐藏店主码')};
 $('login').onsubmit=async e=>{e.preventDefault();$('enter').disabled=true;try{
 await api('/api/login',{pin:$('pin').value.trim()});
 const dest=new URLSearchParams(location.search).get('to')||'/index.html';
 const to=dest.includes('#')?dest:dest+location.hash;
 location.replace(/^\/(index|members|kitchen|promo|ledger|reviews)\.html(#[\w-]+)?$/.test(to)?to:'/index.html')
 }catch(e){$('err').textContent=e.message}finally{$('enter').disabled=false}};return
}
shell('00','营业概览');
let days=1,seq=0,last='',code=null,kind='tables',store=null,codeRequest=0;
const fmt=(n,dec=0)=>Number(n).toLocaleString('zh-CN',{minimumFractionDigits:dec,maximumFractionDigits:dec});
const rank=(m,i)=>'<a href="/kitchen.html#menu"><span>'+(i+1)+'</span><div class="hm-mini">'+dishPhoto(m.photo,m.aiPhoto)+'</div><b>'+esc(m.name)+'</b><small>'+esc(m.sub)+'</small><strong>'+esc(m.end)+'</strong></a>';
function update(data){
 const d=new Date(data.date+'T12:00:00+08:00');
 $('date').textContent=d.toLocaleDateString('zh-CN',{month:'long',day:'numeric',weekday:'long',timeZone:'Asia/Shanghai'})+'　·　'+data.branch;
 const metrics=[['wallet','完成订单金额','¥'+fmt(data.amount/100,2),'到店按原价 · 外卖按实收','/kitchen.html#history'],['bag','有效订单',fmt(data.orders),'已完成 '+data.completed+' 单 · 已取消 '+data.canceled+' 单','/kitchen.html#history'],['chart','平均每单金额',data.completed?'¥'+fmt(data.amount/100/data.completed,2):'—','堂食 '+(data.completed-data.pack-data.takeout)+' · 打包 '+data.pack+' · 外卖 '+data.takeout,'/kitchen.html#history'],['users','在用熟客卡',fmt(data.members),'当前有效的会员总数','/members.html']];
 $('metrics').innerHTML=metrics.map(([g,t,n,h,href])=>'<a class="card" href="'+href+'"><div><i>'+icon(g,19)+'</i>'+t+goto+'</div><b>'+n+'</b><small>'+h+'</small></a>').join('');
 $('stages').innerHTML=['待接单','制作中','待取餐'].map((s,i)=>'<a href="/kitchen.html#orders"><i></i>'+s+'<b>'+fmt(data.live[i]||0)+'</b></a>').join('');
 $('tickets').innerHTML=data.recent.length?data.recent.map(r=>'<a href="/kitchen.html#orders"><b>#'+String(r.id).padStart(3,'0')+'</b><small>'+esc(r.kind)+'</small><span>'+(r.table_no?'<em class="hm-table">桌号 '+esc(r.table_no)+'</em>' : '')+esc(r.items.map(t=>t.name+' × '+t.qty).join('、'))+'</span><time>'+r.stamp.slice(11,16)+'</time><strong>'+cash(r.member_pay?.paid??r.total)+'</strong></a>').join(''):'<div class="hm-empty">'+icon('bowl',34)+'<div><b>'+(data.open?'后厨暂无待办':'门店已闭店')+'</b><p>'+(data.open?'顾客下单后，新的餐单会自动出现在这里。':'在门店设置里恢复营业后，顾客才可下单。')+'</p></div><a href="'+(data.open?'/order.html':'#settings')+'" class="btn" '+(data.open?'target="_blank" rel="noopener"':'')+'>'+(data.open?'打开点餐页':'门店设置')+'</a></div>';
 const m=data.featured;
 $('special').innerHTML='<a href="/kitchen.html#menu">'+dishPhoto(m?.photo,m?.aiPhoto)+'<div><small>'+icon('store',15)+'　'+(m?'在售菜品　'+data.active+' 款':'菜品管理')+'</small><b>'+esc(m?.name||'还没有在售菜品')+'</b><span>'+(m?cash(m.price)+'　·　'+esc(m.category):'添加或恢复菜品')+'　↗</span></div></a>';
 const tasks=[['message','评价待处理',data.reviews,'/reviews.html'],['utensils','当前售罄',data.sold,'/kitchen.html#menu'],['bell','后厨待接单',data.pending,'/kitchen.html#orders']];
 $('todo').innerHTML=tasks.map(([g,t,n,url])=>'<a href="'+url+'"><i>'+icon(g,18)+'</i>'+t+'<b class="'+(n?'urgent':'')+'">'+n+'</b>'+goto+'</a>').join('');
 $('top-title').textContent=data.ranking.length?'畅销菜品':'当前菜单';
 $('rank').innerHTML=(data.ranking.length?data.ranking.map(m=>({...m,photo:data.menu.find(c=>c.id===m.id)?.photo,aiPhoto:data.menu.find(c=>c.id===m.id)?.aiPhoto,sub:m.qty+' 份',end:cash(m.amount)})):data.menu.slice(0,5).map(m=>({...m,sub:m.sold?'已售罄':m.category,end:cash(m.price)}))).map(rank).join('')||'<a href="/kitchen.html#menu">还没有菜品，去添加 →</a>';
 $('period').textContent=days===1?'今日 · 按小时':data.first.slice(5).replace('-','/')+' — '+data.date.slice(5).replace('-','/');
 const cols=data.buckets,mx=Math.max(...cols,0),top=mx?Math.ceil(mx/500)*500:0;
 function label(i){const d=new Date(data.first+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+i);return days===1?String(i).padStart(2,'0')+':00':d.toISOString().slice(5,10).replace('-','/')}
 const tip=i=>label(i)+'　完成订单金额 '+cash(cols[i]);
 $('chart').innerHTML='<div class="hm-axis">'+[1,.5,0].map(n=>'<span>'+(mx?'¥'+fmt(n*top/100,top%200&&n===.5?1:0):'')+'</span>').join('')+'</div><div class="hm-plot">'+cols.map((y,i)=>'<button data-i="'+i+'" aria-label="'+tip(i)+'" title="'+tip(i)+'"><i style="height:'+(y?Math.max(2,100*y/top):1)+'%"></i><small>'+((days===1?i%4===0:days===7||i%5===0)?label(i):'')+'</small></button>').join('')+(!mx?'<div class="hm-nocharts">本期还没有完成订单</div>':'')+'</div>';
 $('hint').textContent=mx?'高峰　'+tip(cols.indexOf(mx)):'已取消或尚未取餐的订单不计入成交金额。';
 for(const b of $('chart').querySelectorAll('button'))b.onfocus=b.onmouseenter=()=>$('hint').textContent=tip(+b.dataset.i)
}
async function refresh(){
 if($('dash').hidden||document.hidden)return;
 const id=++seq;try{
  const r=await api('/api/overview/stats',{days});if(id!==seq)return;
  const key=JSON.stringify(r);if(last!==key){update(r);last=key}
  window.txStatus(r);$('sync-time').textContent=new Date().toLocaleTimeString('zh-CN',{hour12:false})+' 更新';$('hm-error').hidden=true
 }catch(e){$('hm-error').hidden=false;$('hm-error').textContent=e.message+' 概览暂未刷新。'}
}
document.querySelectorAll('[data-days]').forEach(b=>b.onclick=()=>{days=Number(b.dataset.days);for(const el of document.querySelectorAll('[data-days]'))el.setAttribute('aria-pressed',el===b);refresh()});
let editingLogo='',editingTheme='jade',configSeq=0,saving=false,uploading=false,latestStore=null;
$('theme-options').innerHTML=Object.entries(txAppearance.colours).map(([key,label])=>
 '<label><input type="radio" name="theme" value="'+key+'"><i class="choice-'+key+'">'+icon('check',17)+'</i><span>'+label+'</span></label>').join('');
function changed(){
 return store&&(store.branch!==$('branch').value.trim()||store.notice!==$('notice').value.trim()||
   store.dine!==$('dine').checked||store.pack!==$('pack').checked||store.logo!==editingLogo||store.theme!==editingTheme)
}
function controls(){
 const busy=saving||uploading,dirty=changed();
 $('save').disabled=busy||!store;
 $('upload-logo').disabled=$('reset-logo').disabled=$('undo-config').disabled=busy||!store;
 const logoLabel=uploading?'上传中…':'更换 Logo';
 if($('upload-logo').textContent!==logoLabel)$('upload-logo').innerHTML=icon('upload',18)+logoLabel;
 $('draft-badge').hidden=!dirty;
 $('undo-config').hidden=!dirty;
 $('reset-logo').hidden=!editingLogo;
 $('save').textContent=saving?'正在保存…':'保存设置';
 for(const field of $('config').querySelectorAll('input,textarea,fieldset'))field.disabled=saving||!store;
}
function previewLogo(key){
 editingLogo=key;txAppearance.putLogo($('logo-mark'),key)
}
function reflect(r){
 store=r;
 $('branch').value=r.branch;$('notice').value=r.notice;$('dine').checked=r.dine;$('pack').checked=r.pack;
 previewLogo(r.logo);editingTheme=r.theme;
 for(const radio of $('theme-options').querySelectorAll('input'))radio.checked=radio.value===r.theme;
 $('logo-error').textContent=$('config-error').textContent='';
 $('reload-config').hidden=true;
 txAppearance.previewTheme(null);window.txStatus(r);controls();
}
window.addEventListener('tx:offline',()=>{
 $('trade-action').disabled=true;
 $('trade-state').textContent='离线';
 $('trade-state').className='tx-status tx-offline';
 $('trade-text').textContent='暂时无法核对营业状态，正在重新连接。';
});
window.addEventListener('tx:store',({detail:r})=>{
 const switched=latestStore&&latestStore.open!==r.open;
 latestStore=r;
 $('trade-state').className='tx-status'+(r.open?'':' tx-offline');
 $('trade-state').textContent=r.open?'营业中':'已闭店';
 $('trade-text').textContent=r.open?'顾客可下单，当前提供'+[r.dine?'堂食':'',r.pack?'打包':''].filter(Boolean).join('和')+'。':'已停止到店点单。外卖平台营业状态请在各平台单独设置。';
 $('trade-action').textContent=r.open?'切换为闭店':'恢复营业';
 $('trade-action').className='btn '+(r.open?'trade-close':'primary');
 $('trade-action').disabled=false;
 if(switched&&!$('dash').hidden)refresh();
 if(!store||$('settings').hidden||r.version<=store.version||saving)return;
 // Preserve pending edits when only opening hours change. Never overwrite newer store details.
 if(['branch','notice','dine','pack','theme','logo'].every(k=>r[k]===store[k])){
  store=r;return
 }
 if(!changed()&&!uploading)reflect(r);
 else{
  $('config-error').textContent='其他窗口已修改门店资料。请先复制想保留的内容，再重新读取。';
  $('reload-config').hidden=false
 }
});
$('config').addEventListener('input',e=>{
 if(e.target.name==='theme'){
  editingTheme=e.target.value;txAppearance.previewTheme(editingTheme);
 }
 if(e.target.id!=='logo-file')controls()
});
$('upload-logo').onclick=()=>$('logo-file').click();
$('logo-file').onchange=async()=>{
 const file=$('logo-file').files[0];$('logo-file').value='';
 if(!file||!store||saving||uploading)return;
 const id=configSeq;
 uploading=true;$('logo-error').textContent='';controls();
 try{
  const key=await uploadImage(file,false,512);
  if(id===configSeq)previewLogo(key)
 }catch(err){if(id===configSeq)$('logo-error').textContent=err.message}
 finally{uploading=false;controls()}
};
$('reset-logo').onclick=()=>{previewLogo('');$('logo-error').textContent='';controls()};
$('undo-config').onclick=()=>reflect(latestStore||store);
async function loadSettings(){
 const id=++configSeq;store=null;controls();
 $('config-error').textContent='';$('reload-config').hidden=true;
 try{const r=await api('/api/overview/status');if(id===configSeq)reflect(latestStore?.version>r.version?latestStore:r)}
 catch(e){if(id===configSeq){$('config-error').textContent=e.message;$('reload-config').hidden=false}}
}
$('reload-config').onclick=loadSettings;
$('config').onsubmit=async e=>{
 e.preventDefault();if(!store||saving||uploading)return;
 if(!$('dine').checked&&!$('pack').checked){$('config-error').textContent='请至少保留一种用餐方式。';return}
 const payload={branch:$('branch').value.trim(),notice:$('notice').value.trim(),open:store.open,
   dine:$('dine').checked,pack:$('pack').checked,theme:editingTheme,logo:editingLogo,version:store.version};
 const id=configSeq;
 saving=true;controls();$('config-error').textContent='';
 try{
  const r=await api('/api/overview/settings',payload);
  if(id===configSeq)reflect(r);else window.txStatus(r);
  toast('门店设置已保存')
 }catch(err){
  $('config-error').textContent=err.message;
  $('reload-config').hidden=false;
 }finally{saving=false;controls()}
};
function download(blob,name){const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000)}
$('backup').onclick=()=>$('export-dialog').showModal();$('abort').onclick=()=>$('export-dialog').close();
$('export').onclick=async()=>{
 $('export').disabled=true;try{
 const r=await fetch('/api/backup',{method:'POST',headers:{'Content-Type':'application/json'},body:'{"confirm":true}'});
 if(!r.ok)throw Error((await r.json()).error);
 download(await r.blob(),'陶仙居-'+new Date().toISOString().slice(0,10)+'.sqlite3');$('export-dialog').close();toast('已生成完整数据库备份，请妥善保管。')
 }catch(e){toast(e.message||'备份失败，请重试')}finally{$('export').disabled=false}
};
function drawCode(){
 if(!code)return;
 const tables=kind==='tables';
 $('table-studio').hidden=$('table-print-all').hidden=!tables;
 $('generic-codes').hidden=$('printqr').hidden=tables;
 $('codes-loading').hidden=true;
 if(tables){window.tableStudio.configure(code);return}
 $('qr-title').textContent=kind==='order'?'扫码点餐':'扫码加入熟客卡';
 $('qr-sub').textContent=kind==='order'?'堂食 · 打包　到店付款':'自愿加入　随时退订';
 const target=kind==='join'?'/join.html?register=1':'/order.html';$('code').innerHTML=code[kind];$('url').textContent=code.base+target;$('visit').href=target;
 $('help').textContent=code.lan?'请选择手机可以访问的电脑局域网地址。两台设备需连接同一网络。更换网络后请重新打印。':'目前只允许本机访问。请关闭启动窗口，改用 Start-LAN.cmd 开店再打印。';
 $('address').hidden=!code.lan||code.urls.length<2;$('svg').disabled=$('printqr').disabled=!code.lan;
 $('code').classList.toggle('inactive',!code.lan);
}
async function codes(base){
 const req=++codeRequest;
 code=null;
 for(const id of ['table-studio','table-print-all','generic-codes','printqr'])$(id).hidden=true;
 $('codes-loading').hidden=false;$('codes-loading').textContent='正在读取门店地址…';
 try{
  const [network,status]=await Promise.all([api('/api/home',base?{base}:{}),api('/api/overview/status')]);
  if(req!==codeRequest)return;
  // The downloaded or printed table card must remain usable without a media URL.
  let logoData='';
  if(status.logo){
   try{
    const image=new Image();image.src=imageUrl(status.logo);await image.decode();
    const canvas=document.createElement('canvas');canvas.width=canvas.height=192;
    const ctx=canvas.getContext('2d'),scale=192/Math.max(image.width,image.height);
    const w=image.width*scale,h=image.height*scale;
    ctx.fillStyle='#fff';ctx.fillRect(0,0,192,192);
    ctx.drawImage(image,(192-w)/2,(192-h)/2,w,h);
    logoData=canvas.toDataURL('image/jpeg',.91)
   }catch{toast('标志读取失败，本次桌牌将只显示门店名称。')}
   if(req!==codeRequest)return;
  }
  code={...network,branch:status.branch,dine:status.dine,logoData};
  $('address').innerHTML=code.urls.map(u=>'<option '+(u===code.base?'selected':'')+'>'+esc(u)+'</option>').join('');
  drawCode()
 }catch(e){
  if(req!==codeRequest)return;
  $('codes-loading').textContent=e.message+' ';
  const retry=document.createElement('button');retry.className='btn';retry.textContent='重试';retry.onclick=()=>codes();$('codes-loading').append(retry)
 }
}
$('address').onchange=()=>codes($('address').value);
document.querySelectorAll('[data-qr]').forEach(b=>b.onclick=()=>{kind=b.dataset.qr;for(const el of document.querySelectorAll('[data-qr]'))el.setAttribute('aria-pressed',el===b);drawCode()});
$('link').onclick=async()=>{try{await navigator.clipboard.writeText($('url').textContent);toast('已复制顾客链接')}catch{window.prompt('复制链接',$('url').textContent)}};
$('printqr').onclick=()=>{if(code?.lan&&kind!=='tables'&&!$('printqr').disabled)window.print()};
window.addEventListener('beforeprint',()=>{
 if($('codes').hidden)return;
 const tables=kind==='tables';
 const valid=tables?code&&window.tableStudio.preparePrint():code?.lan&&!$('printqr').disabled;
 $('codes').classList.toggle('qr-no-print',!valid)
});
window.addEventListener('afterprint',()=>{$('codes').classList.remove('qr-no-print');window.tableStudio.afterPrint()});
$('svg').onclick=()=>download(new Blob([code[kind]],{type:'image/svg+xml'}),$('qr-title').textContent+'.svg');
async function route(){
 const joinCode=location.hash==='#codes?join',k=joinCode?'codes':location.hash.slice(1);
 if(joinCode){
  kind='join';
  for(const el of document.querySelectorAll('[data-qr]'))el.setAttribute('aria-pressed',el.dataset.qr===kind);
 }
 for(const id of ['dash','settings','codes'])$(id).hidden=(['settings','codes'].includes(k)?k:'dash')!==id;
 window.scrollTo(0,0);
 txAppearance.previewTheme(null);
 if(k==='settings')await loadSettings();
 else{++configSeq;store=null;if(k==='codes')codes();else refresh()}
}
window.addEventListener('hashchange',route);window.addEventListener('focus',refresh);route();setInterval(refresh,6000);
})();
