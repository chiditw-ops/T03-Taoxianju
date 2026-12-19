'use strict';
function esc(s){return String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
function money(n){return (n/100).toFixed(2).replace(/\.00$/,'')}
async function api(path,body={}){
 const c=new AbortController(),timer=setTimeout(()=>c.abort(),path==='/api/media/generate'?450000:path.endsWith('/voice')?55000:path.endsWith('/polish')?22000:16000);
 try{
  let r,a;
  try{r=await fetch(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:c.signal})}
  catch{throw Error(path==='/api/media/generate'?'生图连接中断或等待超时，请先核对图片额度。':'连接中断，请检查开店电脑和网络。')}
  try{a=await r.json()}catch{throw Error('服务响应异常，请稍后重试。')}
  if(!r.ok){
   if(r.status===401&&!/^\/api\/(login|join|shop)\b/.test(path)&&location.pathname!='/login.html')location.replace('/login.html?to='+encodeURIComponent(location.pathname+location.hash));
   const error=Error(a.error||'请稍后再试。');
   error.uncertain=r.status>=500;
   throw error
  }
  return a
 }finally{clearTimeout(timer)}
}
function toast(message){
 let root=[...document.querySelectorAll('dialog[open]')].pop()||document.body;
 let t=root.querySelector('.tx-toast');
 if(!t){t=document.createElement('div');t.className='tx-toast';t.setAttribute('role','status');root.append(t)}
 t.textContent=message;t.hidden=false;clearTimeout(t.timer);t.timer=setTimeout(()=>t.hidden=true,3600);
}
function stamp(){return '<span class="tx-stamp" aria-hidden="true">陶</span>'}
function icon(name,size=18){
 const paths={
  moon:'M20.8 13.5A9 9 0 0 1 10.5 3.2a9 9 0 1 0 10.3 10.3Z',
  sun:'M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5',
  home:'M3 10 12 3l9 7v10H3ZM9 20v-7h6v7',grid:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  bowl:'M2 12h20q-2 8-10 8T2 12ZM8 21h8M8 9q-3-2 0-5M12 9q-3-2 0-7M16 9q-3-2 0-5',
  utensils:'M4 3v6q0 3 4 3t4-3V3M8 3v18M19 3v18M19 3q-4 4-4 10h4',
  book:'M4 5q0-2 2-2h13v18H6q-2 0-2-2ZM4 19q0-2 2-2h13M9 7h6M9 11h3',
  image:'M3 5q0-2 2-2h14q2 0 2 2v14q0 2-2 2H5q-2 0-2-2zM3 16l5-5 5 5 3-3 5 5M15 9a1.5 1.5 0 1 0 0-3 1.5 1.5 0 1 0 0 3',
  users:'M13 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M2 20v-1q0-5 7-5t7 5v1M17 5q5 3 0 6m1 4q4 1 4 5',
  message:'M6 4h12q3 0 3 3v9q0 3-3 3H9l-5 3v-4q-1-1-1-3V7q0-3 3-3ZM7 9h10M7 13h7',
  qr:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h3v3h4m-7 2v2h3m4-7v-1m0 8v-1',
  settings:'M4 6h9m4 0h3M4 18h3m4 0h9M4 12h2m4 0h10M17 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0m-7 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0m1 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
  exit:'M10 4H4v16h6m5-13 5 5-5 5m5-5H9',plus:'M12 5v14M5 12h14',minus:'M5 12h14',x:'M5 5l14 14M19 5 5 19',
  search:'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6',check:'m4 12 5 5L20 6',
  trash:'M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7',
  edit:'M15 5l4 4m-3-5 1-1q1-1 2 0l2 2q1 1 0 2L8 20l-5 1 1-5Z',
  restore:'M3 10a9 9 0 1 1 2 8M3 4v6h6M12 7v5l3 2',
  camera:'M3 7h5l2-3h4l2 3h5v13H3ZM16 13a4 4 0 1 1-8 0 4 4 0 1 1 8 0',
  printer:'M6 9V3h12v6M6 17H3V9h18v8h-3M6 14h12v7H6zm11-3h1',
  bell:'M4 17h16q-2-3-2-6V9a6 6 0 0 0-12 0v2q0 3-2 6M10 20q2 2 4 0M12 3V2',
  clock:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l4 2',
  copy:'M9 9h12v12H9ZM5 15H3V3h12v2',external:'M10 5H4v15h15v-6M14 3h7v7M21 3 10 14',
  'chevron-down':'m6 9 6 6 6-6','chevron-right':'m9 6 6 6-6 6','chevron-left':'m15 6-6 6 6 6',
  'arrow-up':'M12 21V3m-7 7 7-7 7 7','arrow-down':'M12 3v18m7-7-7 7-7-7','arrow-right':'M3 12h18m-7-7 7 7-7 7','arrow-left':'M21 12H3m7-7-7 7 7 7',
  download:'M4 16v4h16v-4M12 3v12m-5-5 5 5 5-5',upload:'M4 16v4h16v-4M12 15V3M7 8l5-5 5 5',
  refresh:'M20 10a8 8 0 0 0-15-3m14 10A8 8 0 0 1 4 14M20 4v6h-6m-4 4H4v6',
  eye:'M2 12q10-15 20 0-10 15-20 0ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  more:'M5 12h.01M12 12h.01M19 12h.01',menu:'M4 5h16M4 12h16M4 19h16',
  mic:'M9 6a3 3 0 1 1 6 0v5a3 3 0 0 1-6 0ZM5 11a7 7 0 1 0 14 0M12 18v4',
  archive:'M3 4h18v5H3zM5 9v11h14V9m-9 4h4',
  sparkles:'M10 5q1 8 8 8-7 1-8 9-1-8-8-9 7 0 8-8ZM18 2v6m-3-3h6',
  repeat:'M4 10V7h15m-3-3 3 3-3 3M20 14v3H5m3 3-3-3 3-3',
  ticket:'M3 5h18v5a2 2 0 0 0 0 4v5H3v-5a2 2 0 0 0 0-4ZM14 6v2m0 3v2m0 3v2',
  wallet:'M20 7H5a2 2 0 0 1 0-4h12v4M3 5v15h17v-4M20 7v4M15 11h6v5h-6a2.5 2.5 0 1 1 0-5',
  store:'M3 10l2-7h14l2 7q-2 4-6 1-3 3-6 0-4 3-6-1ZM5 13v8h14v-8M10 21v-6h4v6',
  bag:'M4 7h16l1 14H3ZM8 9V6a4 4 0 0 1 8 0v3',list:'M4 5h1m4 0h11M4 12h1m4 0h11M4 19h1m4 0h11',
  chart:'M4 20V4m0 16h17M9 16v-4m5 4V6m5 10V9',pause:'M8 5v14M16 5v14',play:'M6 4v16l14-8Z',
  star:'m12 3 2.8 5.8 6.2.9-4.5 4.5 1 6.2-5.5-3-5.5 3 1-6.2L3 9.7l6.2-.9Z',heart:'M12 21Q0 13 3 7q3-6 9 0 6-6 9 0 3 6-9 14Z',
  calendar:'M4 5h16v16H4zM4 10h16M8 3v4m8-4v4',alert:'M12 3 2 21h20ZM12 10v4m0 3v.1',
  sound:'M3 9h4l5-4v14l-5-4H3zM16 9q3 3 0 6m3-9q6 6 0 12',lock:'M5 10h14v11H5zM8 10V7a4 4 0 1 1 8 0v3m-4 4v3'
 };
 const key=({close:'x',history:'restore',arrowLeft:'arrow-left',arrowRight:'arrow-right',chevronRight:'chevron-right',chevronLeft:'chevron-left',chevronDown:'chevron-down'})[name]||name;
 return '<svg class="tx-icon" width="'+size+'" height="'+size+'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="'+(key==='more'?3.8:1.75)+'" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="'+(paths[key]||paths.grid)+'"/></svg>'
}
function imageUrl(key){
 if(/^img_[0-9a-f]{64}$/.test(key))return '/media/'+key+'.jpg';
 return ['hero','lift','noodle','beef','wonton','egg','soy','plum'].includes(key)?'/assets/'+key+'.jpg':'';
}
const txAIPhotos=new Set();
function dishPhoto(key,aiPhoto=false){
 const url=imageUrl(key);
 if(!url)return '<div class="tx-photo tx-off">'+icon('bowl',30)+'</div>';
 const isAI=!key.startsWith('img_')||aiPhoto||txAIPhotos.has(key);
 return '<div class="tx-photo"><img alt="'+(isAI?'AI 生成菜图':'')+'" src="'+url+'">'+(isAI?'<span aria-hidden="true">AI 生成</span>':'')+'</div>'
}
async function uploadImage(file,withInfo=false,maxEdge=2400){
 if(!file||!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>18*1024*1024)throw Error('请选用 18 MB 以内的 JPG、PNG 或 WebP。');
 const url=URL.createObjectURL(file);
 try{
  const img=new Image();img.src=url;
  try{await img.decode()}catch{throw Error('图片无法读取，请换一张图片。')}
  const ratio=Math.min(1,maxEdge/Math.max(img.naturalWidth,img.naturalHeight));
  if(img.naturalWidth*img.naturalHeight>65000000)throw Error('图片尺寸过大，请缩小后重试。');
  const el=document.createElement('canvas');el.width=Math.max(1,Math.round(img.naturalWidth*ratio));el.height=Math.max(1,Math.round(img.naturalHeight*ratio));
  const c=el.getContext('2d');c.fillStyle='#fff';c.fillRect(0,0,el.width,el.height);c.drawImage(img,0,0,el.width,el.height);
  let jpeg=el.toDataURL('image/jpeg',.91).split(',')[1];
  if(jpeg.length>3500000)jpeg=el.toDataURL('image/jpeg',.75).split(',')[1];
  if(jpeg.length>3500000)throw Error('压缩后仍然过大，请缩小图片。');
  // 画布重编码会移除 XMP。只传摘要与标记，不上传原始 EXIF、GPS 或文件名。
  const raw=await file.arrayBuffer();
  const originalSHA256=crypto.subtle?Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',raw)),n=>n.toString(16).padStart(2,'0')).join(''):'';
  const aiMarker=/AIGC:AIGC|trainedAlgorithmicMedia/i.test(new TextDecoder('latin1').decode(raw));
  const result=await api('/api/media/upload',{jpeg,originalSHA256,aiMarker});
  if(result.knownAI)txAIPhotos.add(result.key);
  return withInfo?result:result.key
 }finally{URL.revokeObjectURL(url)}
}
window.uploadImage=uploadImage;window.imageUrl=imageUrl;
function shell(active,title){
 const host=document.querySelector('#shell');document.body.classList.add('tx-admin');
 const links=[
 ['00','营业概览','index.html','grid'],['17','后厨订单','kitchen.html#orders','bowl'],['17m','菜品管理','kitchen.html#menu','utensils'],['18','收支账本','ledger.html','book'],['19','评价收件箱','reviews.html','message'],['20','图文工作室','promo.html','image'],['21','熟客管理','members.html','users'],['code','扫码桌牌','index.html#codes','qr'],['prefs','门店设置','index.html#settings','settings']];
 const link=([id,t,p,i])=>'<a href="/'+p+'" data-tx-page="'+id+'">'+icon(i,19)+'<span>'+t+'</span>'+(id==='17'?'<b class="tx-count" hidden></b>':id==='19'?'<b class="tx-reviews" hidden></b>':'')+'</a>';
 host.innerHTML='<div id="tx-veil" hidden></div><aside id="tx-rail"><div class="tx-brandline"><a class="tx-brand" href="/index.html">'+stamp()+'陶仙居</a><button id="tx-hide" aria-label="关闭菜单">'+icon('x',22)+'</button></div><div class="tx-store">'+icon('store',18)+'<span id="tx-store-name">鱼籽炸酱面</span></div><nav aria-label="工作台">'+links.map((item,i)=>(['日常经营','','','','顾客与推广','','','门店服务',''][i]?'<small>'+['日常经营','','','','顾客与推广','','','门店服务',''][i]+'</small>':'')+link(item)).join('')+'</nav><div class="tx-end"><a href="/order.html" target="_blank" rel="noopener">'+icon('external')+'顾客点餐页</a><button id="tx-out">'+icon('exit')+'退出登录</button></div></aside><div class="tx-top"><div class="tx-path"><button id="tx-menu" aria-label="展开菜单">'+icon('menu',22)+'</button><span>门店工作台</span>'+icon('chevron-right',15)+'<strong id="tx-location"></strong></div><div class="tx-tools"><button id="tx-search" aria-label="搜索功能">'+icon('search')+'<span>搜索功能</span><kbd>Ctrl K</kbd></button><button type="button" class="tx-mode" data-tx-mode aria-label="深色模式"></button><button type="button" id="tx-open" class="tx-status" aria-haspopup="dialog" disabled>连接中</button><a id="tx-bell" aria-label="待接订单" href="/kitchen.html#orders">'+icon('bell',21)+'<i hidden></i></a><a class="tx-avatar" href="/index.html#settings" title="门店设置">店主</a></div></div><nav id="tx-mobile" aria-label="快捷导航">'+[0,1,2,3].map(i=>link(links[i])).join('')+'<button id="tx-more">'+icon('grid',20)+'<span>更多</span></button></nav><dialog id="tx-dialog"><div class="tx-line">'+icon('search',20)+'<input aria-label="搜索功能" id="tx-find" placeholder="搜索页面或操作"><button data-dismiss aria-label="关闭">'+icon('x')+'</button></div><div id="tx-suggestions"></div></dialog>';
 const $=id=>document.getElementById('tx-'+id),menu=v=>{document.body.classList.toggle('tx-drawer',v);$('veil').hidden=!v;$('menu').setAttribute('aria-expanded',v)};
 for(const id of ['more','menu'])$(id).onclick=()=>menu(true);
 for(const id of ['hide','veil'])$(id).onclick=()=>menu(false);
 $('rail').addEventListener('click',e=>{if(e.target.closest('a'))menu(false)});
 const extra=[['','顾客点餐页','order.html','external'],['','菜品回收站','kitchen.html#trash','trash'],['','订单记录','kitchen.html#history','history'],['','顾客熟客卡','join.html','ticket']];
 function results(){
  const words=$('find').value.trim().toLowerCase(),alias=['首页 仪表盘 统计','点单 接单 取消 制作 取餐 微信 支付宝 收款 外卖 平台 京东 美团 饿了么 淘宝闪购','菜单 上架 编辑 删除 新增 售罄 拍照','语音 备料 进货 记账','差评 外卖 回复','海报 菜单 小红书 宣传 图文','会员 积分 生日券 复购','二维码 下载 打印','备份 暂停接单 营业 闭店 开店 外观 主题 颜色 深色模式 logo 标志'];
  $('suggestions').innerHTML=links.concat(extra).filter((v,i)=>(v[1]+' '+(alias[i]||'')).includes(words)).map(link).join('')||'<p>未找到功能，试试「菜品」或「备份」。</p>'
 }
 $('search').onclick=()=>{menu(false);$('find').value='';results();$('dialog').showModal();$('find').focus()};
 $('dialog').onclick=e=>{if(e.target.closest('[data-dismiss],a'))$('dialog').close()};
 $('find').oninput=results;
 $('find').onkeydown=e=>{if(e.key==='Enter')$('suggestions').querySelector('a')?.click()};
 document.addEventListener('keydown',e=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'&&!document.querySelector('dialog[open]')){e.preventDefault();$('search').click()}if(e.key==='Escape')menu(false)});
 function sync(){
  const code=active==='17'&&['#menu','#trash'].includes(location.hash)?'17m':active==='00'?({'#settings':'prefs','#codes':'code'}[location.hash]||'00'):active;
  host.querySelectorAll('[data-tx-page]').forEach(el=>{const match=el.dataset.txPage===code;if(match)el.setAttribute('aria-current','page');else el.removeAttribute('aria-current')});
  $('location').textContent=links.find(l=>l[0]===code)?.[1]||title;
  $('more').classList.toggle('now',!['00','17','17m','18'].includes(code));
 }
 sync();window.addEventListener('hashchange',sync);
 $('out').onclick=async()=>{try{await api('/api/logout');location.replace('/login.html')}catch(e){toast(e.message)}};
 let latest=null,request=0;
 function update(data){
  if(latest&&data.version<latest.version)return;
  latest=data;
  txAppearance.apply(data);
  $('open').disabled=false;
  $('open').title=data.open?'切换为闭店':'恢复营业';
  $('store-name').textContent=data.branch;
  $('open').textContent=data.open?'营业中':'已闭店';
  $('open').className='tx-status'+(data.open?'':' tx-offline');
  window.dispatchEvent(new CustomEvent('tx:store',{detail:data}));
  host.querySelectorAll('.tx-count,#tx-bell i').forEach(el=>{el.hidden=!data.pending;el.textContent=el.tagName==='I'?'':data.pending>99?'99+':String(data.pending)})
 }
 let lastBad=null;
 async function reviewsPulse(){
  if(document.hidden)return;
  try{
   const data=await api('/api/reviews/alerts',{scope:'store'});
   const node=host.querySelector('.tx-reviews');
   node.hidden=!data.pending;
   node.textContent=data.negative?data.negative+' 差评':String(data.pending);
   node.classList.toggle('bad',!!data.negative);
   if(data.negative && (lastBad===null || data.negative>lastBad) && !location.pathname.endsWith('/reviews.html'))
    toast('有 '+data.negative+' 条差评待处理，请查看评价收件箱。');
   lastBad=data.negative;
  }catch{}
 }
 reviewsPulse();setInterval(reviewsPulse,4500);window.addEventListener('focus',reviewsPulse);
 window.txStatus=update;
 async function pulse(){
  if(document.hidden)return;
  const id=++request;
  try{const status=await api('/api/overview/status');if(id===request)update(status)}
  catch{if(id===request){window.dispatchEvent(new Event('tx:offline'));$('open').textContent='离线';$('open').disabled=true;$('open').className='tx-status tx-offline'}}
 }
 host.insertAdjacentHTML('beforeend',`
  <dialog id="tx-trade" aria-labelledby="tx-trade-title" aria-describedby="tx-trade-note">
   <h2 id="tx-trade-title"></h2><p id="tx-trade-note"></p>
   <p id="tx-trade-error" role="alert"></p>
   <div class="row"><button type="button" class="btn" id="tx-return" autofocus>取消</button>
   <button type="button" class="btn primary" id="tx-confirm"></button></div>
  </dialog>`);
 let sending=false;
 $('return').onclick=()=>$('trade').close();
 $('trade').oncancel=e=>{if(sending)e.preventDefault()};
 function changeOpen(){
  if(!latest||sending||$('open').disabled)return;
  const snapshot=latest,closing=snapshot.open;
  $('trade-title').textContent=closing?'确认闭店？':'确认恢复营业？';
  $('trade-note').textContent=closing?'闭店后停止到店点单，后厨可照常出餐。外卖营业状态请在各平台单独调整。':'顾客将可以按当前菜单下单。开放方式为'+[snapshot.dine?'堂食':'',snapshot.pack?'打包':''].filter(Boolean).join('、')+'。';
  $('trade-error').textContent='';
  $('confirm').textContent=closing?'确认闭店':'恢复营业';
  $('confirm').className='btn '+(closing?'red':'primary');
  $('confirm').disabled=false;
  $('confirm').onclick=async()=>{
   if(sending)return;
   sending=$('confirm').disabled=$('return').disabled=true;
   try{
    const r=await api('/api/overview/open',{open:!closing,version:snapshot.version});
    ++request;update(r);$('trade').close();
    toast(r.open?'已恢复营业，开始接收新订单。':'已闭店，停止接收到店订单。')
   }catch(err){
    $('trade-error').textContent=err.message;
    await pulse();
    if(latest.version===snapshot.version)$('confirm').disabled=false;
    else $('trade-error').textContent='当前状态为'+(latest.open?'营业中':'已闭店')+'，请返回核对。';
   }finally{sending=$('return').disabled=false}
  };
  $('trade').showModal();
 }
 $('open').onclick=changeOpen;
 const action=document.getElementById('trade-action');
 if(action)action.onclick=changeOpen;
 pulse();setInterval(pulse,6500);window.addEventListener('focus',pulse);
 document.addEventListener('visibilitychange',pulse)
}
