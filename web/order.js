
(()=>{
'use strict';
const $=id=>document.getElementById(id),cash=n=>'¥'+money(n),num=id=>'#'+String(id).padStart(3,'0');
const stages=['已送后厨','制作中','请取餐','已完成','已取消'];
let menu=[],orders=[],store={},cat='',search='',cart={},mode='堂食',online=false,loading=false,lock=false,pending=null,version='',current=0,detail=0,requestId=0;
let scope='',wallet=null,useCoupon=false,spend=0;
const cartKey=(who,k)=>who+'.table.'+(tableError?'!':tableNo)+'.'+k;
const scoped=k=>scope&&(k==='cart'||k==='pending')?cartKey(scope,k):scope&&k==='favorite'?scope+'.favorite':k;
function read(k,def,local=false){k=scoped(k);try{return JSON.parse((local?localStorage:sessionStorage).getItem('txo.'+k))??def}catch{return def}}
function save(k,v,local=false){k=scoped(k);try{(local?localStorage:sessionStorage).setItem('txo.'+k,JSON.stringify(v))}catch{}}
let likes=new Set();
let big=read('big',false,true);
const params=new URLSearchParams(location.search), tableNo=params.get('table')||'';
const tableError=params.has('table')&&(!/^[\u4e00-\u9fffA-Za-z0-9_-]{1,12}$/.test(tableNo)||params.getAll('table').length!==1);
let stamp=0,older=false,hasOlder=false,prior=[],reviewKey=0,stars=0,ratingBusy=false;
const memberLink=new URL('/join.html',location.origin);
if(params.has('table'))memberLink.searchParams.set('table',tableError?'':tableNo);
$('member-entry').href=memberLink.pathname+memberLink.search;
function carrySelection(e){
 if(lock||pending){e.preventDefault();toast('请先核对订单提交结果。');return}
 if(!wallet&&!tableError&&count())save('carry',{from:scope,table:tableNo,at:Date.now(),rows:items(),mode,note:$('note').value});
}
$('member-entry').onclick=carrySelection;
function displayMember(data){
 const entered=scope!==data.scope,changed=JSON.stringify(wallet)!==JSON.stringify(data.member);
 if(entered){
  const switched=!!scope;
  scope=data.scope;version='';orders=[];prior=[];older=hasOlder=false;cart={};mode='堂食';
  pending=read('pending',null);likes=new Set(read('favorite',[],true));
  const previous=read(scope+'.pending',null);
  if(!pending&&previous?.scope===scope&&previous.table===tableNo&&!tableError){
   pending=previous;save('pending',pending);save(scope+'.pending',null)
  }
  const carry=read('carry',null);save('carry',null);
  if(!tableError&&carry&&carry.table===tableNo&&Date.now()-carry.at<600000&&!pending){
   if(data.member&&carry.from!==scope){
    save('cart',{rows:carry.rows,mode:carry.mode});
    // The original cart belongs to this tab. Do not resurrect it after logout.
    if(/^[a-f0-9]{32}$/.test(carry.from))save(cartKey(carry.from,'cart'),{});
   }
   if(!switched&&(data.member||carry.from===scope))$('note').value=carry.note||'';
  }
  if(switched){
   for(const d of document.querySelectorAll('#shop dialog[open]'))d.close();
   $('result').textContent=$('myOrders').textContent=$('recent').textContent='';
   $('recent').hidden=true;$('note').value=$('rate-text').value=$('query').value='';
   $('search').value='';search=cat='';reviewKey=current=0;
   toast('会员状态已更新，请核对选餐。')
  }
 }
 if(entered||changed){
  wallet=data.member;
  useCoupon=false;spend=0;
  if($('confirm').open){$('confirm').close();toast('会员权益已更新，请重新核对本单。')}
 }
 $('member-entry').textContent=wallet||data.legacy?'我的会员':'会员登录';
 $('member-entry').classList.toggle('signed',!!wallet);
 $('history-hint').textContent=wallet?'可查看此账号的订单、评价和店主回复。':'可查看本浏览器的游客订单和店主回复。'
}
const amountDue=o=>o.stage===4?o.total:(o.member_pay?.paid??o.total);
function quote(){
 const price=total();
 if(!wallet||wallet.archived)return null;
 const coupon=useCoupon&&wallet.coupon==='可使用'&&price>=1800;
 const after=price-(coupon?500:0);
 const max=Math.max(0,Math.min(Math.floor(wallet.points/10),Math.floor((after-1)/100)))*10;
 const spent=Math.min(max,spend),paid=after-spent*10;
 return {code:wallet.code,coupon,spent,paid,max}
}
function showOffer(){
 const root=$('benefits'),offer=quote();
 if(!offer){
  root.innerHTML=wallet?'<p>会员卡已归档，本单不使用会员权益。</p>':'<a id="sign-at-checkout" href="'+esc($('member-entry').getAttribute('href'))+'">'+icon('wallet')+' 会员登录 / 注册，完单可攒积分 '+icon('chevronRight')+'</a>';
  if($('sign-at-checkout'))$('sign-at-checkout').onclick=carrySelection;
  return total()
 }
 useCoupon=offer.coupon;spend=offer.spent;
 const eligible=wallet.coupon==='可使用'&&total()>=1800;
 const note=wallet.coupon==='可使用'?(eligible?'满 18 元减 5 元':'满 18 元可使用'):wallet.coupon;
 root.innerHTML='<div class="member-summary"><strong>'+icon('wallet',18)+' 会员优惠</strong><span>可用 '+wallet.points+' 分</span></div>'+
 '<label class="coupon-opt"><span>生日券 <small>'+esc(note)+'</small></span><input id="birthday-off" type="checkbox" '+(eligible?'':'disabled ')+(offer.coupon?'checked':'')+'></label>'+
 '<div class="pay-points"><span>积分抵扣 <small>'+(spend?spend+' 分抵 '+cash(spend*10):'每 10 分抵 1 元')+'</small></span>'+
 (offer.max?'<button aria-label="少用 10 积分" data-points="-10" '+(!spend?'disabled':'')+'>−</button><button aria-label="多用 10 积分" data-points="10" '+(spend>=offer.max?'disabled':'')+'>＋</button><button id="use-all" data-points="'+(spend===offer.max?-offer.max:offer.max)+'">'+(spend===offer.max?'清零':'全抵')+'</button>':'')+'</div>'+
 '<div class="member-estimate"><span>完单积 '+Math.floor(offer.paid/100)+' 分</span><b>已减 '+cash(total()-offer.paid)+'</b></div>';
 $('birthday-off').onchange=e=>{useCoupon=e.target.checked;summary()};
 return offer.paid;
}
$('benefits').onclick=e=>{
 const b=e.target.closest('[data-points]');if(!b||lock||pending)return;
 spend=Math.max(0,spend+Number(b.dataset.points));summary()
};
function savings(o){
 const m=o.member_pay;if(!m)return '';
 if(o.stage===4)return '<p class="member-caption">本单已取消，不计积分，预留优惠已释放。</p>';
 return '<div class="member-caption">原价 '+cash(o.total)+(m.coupon?' · 生日券 −'+cash(m.coupon):'')+(m.spent?' · '+m.spent+' 积分 −'+cash(m.spent*10):'')+'<br>'+(o.stage===3?'已积 ':'完单可积 ')+m.earned+' 分</div>'
}

const method=o=>o.kind+(o.table_no?' · 桌号 '+esc(o.table_no):'');
const badge=m=>m.featured&&!m.sold?'<span class="special">店主推荐</span>':'';

function scale(){$('shop').classList.toggle('big',big);$('large').textContent=big?'标准字':'大字版';$('large').setAttribute('aria-pressed',String(big))}
$('large').onclick=()=>{big=!big;save('big',big,true);scale()};scale();
$('bag').innerHTML=icon('bag',24);$('find').innerHTML=icon('search',20);$('assistant').innerHTML=icon('sound',18)+'问菜单';
const chosen=()=>menu.filter(m=>cart[m.id]),items=()=>chosen().map(m=>({id:m.id,price:m.price,rev:m.rev,qty:cart[m.id]}));
const count=()=>chosen().reduce((s,m)=>s+cart[m.id],0),total=()=>chosen().reduce((s,m)=>s+m.price*cart[m.id],0);
const byId=id=>menu.find(m=>m.id===+id);
// Keep the active dish, the timer and the already-loaded pictures across menu polls.
const renderHero=(()=>{
 const root=$('hero'),dish=$('hero-dish'),controls=$('hero-controls'),toggle=$('hero-toggle');
 const reduced=matchMedia('(prefers-reduced-motion: reduce)');
 let rows=[],index=0,key='',timer,paused=reduced.matches,inView=true,start=null,swiped=false;
 const slides=new Map();
 function schedule(){
  clearTimeout(timer);
  if(rows.length<2||paused||document.hidden||!inView||start)return;
  timer=setTimeout(()=>{
   if(document.querySelector('dialog[open]'))schedule();
   else step(1,false)
  },5000)
 }
 function setPaused(value){
  paused=value;
  toggle.title=paused?'播放轮播':'暂停轮播';
  toggle.setAttribute('aria-label',toggle.title);
  toggle.innerHTML=icon(paused?'play':'pause',17);
  schedule()
 }
 function slide(m){
  if(slides.has(m.id))return slides.get(m.id);
  const el=document.createElement('div');
  el.className='o-slide';
  el.innerHTML='<div class="o-food">'+dishPhoto(m.photo,m.aiPhoto)+'</div><div class="o-title"><small>'+icon('star',15)+(m.featured?'店主推荐':'今日菜单')+'</small><h1>'+esc(m.name)+'</h1><span>'+cash(m.price)+' '+icon('arrowRight',17)+'</span></div>';
  slides.set(m.id,el);
  return el
 }
 function show(direction=0,manual=false){
  const m=rows[index],active=slide(m),previous=dish.firstElementChild;
  const label=(rows.length>1?'第 '+(index+1)+' 道，共 '+rows.length+' 道，':'')+m.name+'，'+cash(m.price)+(active.querySelector('.tx-photo>span')?'，AI 生成图片':'');
  dish.dataset.detail=m.id;
  dish.setAttribute('aria-label','查看菜品，'+label);
  $('hero-index').textContent=(index+1)+' / '+rows.length;
  $('hero-status').textContent=manual?label:'';
  // Rapid taps can reverse an animation while the outgoing card is still on screen.
  for(const el of dish.children)for(const motion of el.getAnimations?.()||[])motion.cancel();
  active.removeAttribute('aria-hidden');
  dish.replaceChildren(active);
  if(direction&&!reduced.matches&&active.animate&&previous&&previous!==active){
   const timing={duration:370,easing:'cubic-bezier(.22,.75,.24,1)'};
   previous.setAttribute('aria-hidden','true');
   dish.append(previous);
   active.animate([{transform:'translateX('+direction*100+'%)'},{transform:'translateX(0)'}],timing);
   const out=previous.animate([{transform:'translateX(0)'},{transform:'translateX('+direction*-100+'%)'}],{...timing,fill:'forwards'});
   out.onfinish=()=>{if(previous.hasAttribute('aria-hidden'))previous.remove();out.cancel()}
  }
  schedule()
 }
 function step(direction,manual=true){
  if(rows.length<2)return;
  index=(index+direction+rows.length)%rows.length;
  show(direction,manual)
 }
 $('hero-prev').innerHTML=icon('chevronLeft',20);
 $('hero-next').innerHTML=icon('chevronRight',20);
 $('hero-prev').onclick=()=>step(-1);
 $('hero-next').onclick=()=>step(1);
 toggle.onclick=()=>setPaused(!paused);
 root.onkeydown=e=>{
  if(rows.length<2||!['ArrowLeft','ArrowRight'].includes(e.key)||e.ctrlKey||e.metaKey||e.altKey)return;
  e.preventDefault();
  step(e.key==='ArrowRight'?1:-1)
 };
 root.addEventListener('focusin',e=>{
  if(!root.contains(e.relatedTarget)&&e.target.matches(':focus-visible')&&rows.length>1)setPaused(true)
 });
 dish.onpointerdown=e=>{
  if(!e.isPrimary||e.button!==0)return;
  swiped=false;
  if(rows.length<2)return;
  start={id:e.pointerId,x:e.clientX,y:e.clientY};
  clearTimeout(timer);
  dish.setPointerCapture(e.pointerId)
 };
 dish.onpointerup=e=>{
  if(!start||e.pointerId!==start.id)return;
  const dx=e.clientX-start.x,dy=e.clientY-start.y;
  start=null;
  swiped=Math.abs(dx)>32&&Math.abs(dx)>1.3*Math.abs(dy);
  if(swiped)step(dx<0?1:-1);
  else schedule()
 };
 dish.onlostpointercapture=dish.onpointercancel=e=>{
  if(start&&start.id===e.pointerId){start=null;schedule()}
 };
 dish.onclick=e=>{if(swiped&&e.detail){e.stopPropagation();swiped=false}};
 document.addEventListener('visibilitychange',schedule);
 if('IntersectionObserver' in window){
  new IntersectionObserver(entries=>{inView=entries[entries.length-1].isIntersecting;schedule()}).observe(root)
 }
 reduced.addEventListener?.('change',e=>{if(e.matches)setPaused(true)});
 setPaused(paused);
 return featured=>{
  const next=featured.length?featured:menu.filter(m=>!m.sold).slice(0,1);
  const signature=JSON.stringify(next.map(m=>[m.id,m.name,m.price,m.photo,m.aiPhoto,m.featured]));
  if(signature===key)return;
  key=signature;
  const current=rows[index]?.id;
  // A fresh promotion leads immediately. Edits to other dishes keep our place.
  index=next[0]?.id===rows[0]?.id?Math.max(0,next.findIndex(m=>m.id===current)):0;
  rows=next;
  slides.clear();
  if(start){start=null;swiped=true}
  root.hidden=!rows.length;
  root.setAttribute('aria-label',featured.length?'店主推荐':'今日菜单');
  controls.hidden=rows.length<2;
  if(controls.hidden)root.removeAttribute('aria-roledescription');
  else root.setAttribute('aria-roledescription','轮播');
  if(rows.length)show();
  else{clearTimeout(timer);dish.replaceChildren();delete dish.dataset.detail;$('hero-status').textContent=''}
 }
})();
function counter(m){
 if(m.sold||!store.open)return '<span class="o-sold">'+(m.sold?'已售罄':'已闭店')+'</span>';
 const n=cart[m.id]||0;
 return '<div class="stepper">'+(n?'<button data-op="-1" data-id="'+m.id+'" aria-label="减少'+esc(m.name)+'">'+icon('minus')+'</button><b>'+n+'</b>':'')+'<button data-op="1" data-id="'+m.id+'" aria-label="添加'+esc(m.name)+'" '+(n>=30?'disabled':'')+'>'+icon('plus')+'</button></div>';
}
function line(m){
 return '<div data-dish="'+m.id+'" class="o-item '+(m.sold?'sold':'')+'"><button class="o-pic" data-detail="'+m.id+'" aria-label="查看'+esc(m.name)+'">'+dishPhoto(m.photo,m.aiPhoto)+'</button><div class="o-right"><button class="o-name" data-detail="'+m.id+'">'+esc(m.name)+badge(m)+'</button><p>'+esc(m.note||m.category)+'</p><div class="o-price"><strong>'+cash(m.price)+'</strong>'+counter(m)+'</div></div></div>'
}
const categoryKey=name=>/^[@*]/.test(name)?'@'+name:name;
function render(){
 const cats=[...new Set(menu.map(m=>m.category))];const featured=menu.filter(m=>m.featured&&!m.sold);
 if(cat==='*'&&!featured.length||cat&&!['@','*'].includes(cat)&&!cats.some(k=>categoryKey(k)===cat))cat='';
 $('cloud-opt').hidden=!store.cloud;
 if(!store.cloud)$('cloud').checked=false;
 $('branch').textContent=store.branch||'陶仙居';$('notice').hidden=!!store.open&&!store.notice;
 $('notice').textContent=(store.open?'':'现已闭店，可查看进度和评价已有订单。')+(store.notice||'');
 renderHero(featured);
 if(!store.dine)mode='打包';if(!store.pack)mode='堂食';
 document.querySelectorAll('.modes button[data-mode]').forEach(el=>{el.disabled=el.dataset.mode==='堂食'?!store.dine:!store.pack;el.setAttribute('aria-pressed',String(el.dataset.mode===mode))});
 const dineHere=mode==='堂食'&&tableNo&&!tableError;
 for(const k of ['table','table-confirm']){
  $(k).hidden=!dineHere;
  $(k).textContent=dineHere?'桌号 '+tableNo+(k==='table-confirm'?'　请核对桌号后下单':''):'';
 }
 if(tableError){$('notice').hidden=false;$('notice').textContent='桌号无效，请重新扫码或联系店员。'}
 const names=[['','全部'],...(featured.length?[['*','店主推荐']]:[]),...cats.map(k=>[categoryKey(k),['店主推荐','收藏','全部'].includes(k)?'分类 · '+k:k]),['@','收藏']];
 const nav=names.map(([k,t])=>'<button data-cat="'+esc(k)+'" aria-pressed="'+(k===cat)+'">'+(k==='@'?icon('heart',15):'')+esc(t)+'</button>').join('');
 if($('cats').dataset.nav!==nav){$('cats').innerHTML=nav;$('cats').dataset.nav=nav}
 const visible=menu.filter(m=>(!cat||(cat==='@'?likes.has(m.id):cat==='*'?m.featured&&!m.sold:categoryKey(m.category)===cat))&&[m.name,m.note,m.category].join(' ').toLowerCase().includes(search));
 $('dishes').innerHTML=visible.map((m,i)=>(m.sold&&(!i||!visible[i-1].sold)?'<h3 class="gone">暂时售罄</h3>':'')+line(m)).join('')||'<div class="o-blank">'+icon(cat==='@'?'heart':'bowl',40)+'<p>'+(!menu.length?'本店暂未上架菜品':cat==='@'&&!search?'在菜品详情里点爱心，即可收藏。':'没有匹配的菜品')+'</p>'+(menu.length?'<button class="btn" data-cat="">全部菜品</button>':'')+'</div>';
 $('totalQty').textContent=count()?mode+' · '+count()+' 份':'还没选餐';$('sum').textContent=cash(total());
 $('checkout').disabled=lock||!online||(!pending&&(tableError||!store.open||!count()));$('basket').disabled=!count()||lock;
 $('checkout').textContent=pending?'核对提交结果':!store.open?'已闭店':'核对订单　→';
 if($('details').open)showDish(detail);
 if($('confirm').open)summary();
 if(online)save('cart',{rows:items(),mode});
}
function showDish(id){
 const m=byId(id);if(!m)return $('details').close();detail=id;
 $('detail').innerHTML='<div class="o-preview">'+dishPhoto(m.photo,m.aiPhoto)+'</div><div class="o-detail"><div class="o-side"><h2>'+esc(m.name)+badge(m)+'</h2><button id="love" aria-label="收藏菜品" aria-pressed="'+likes.has(m.id)+'">'+icon('heart',23)+'</button></div><p>'+esc(m.note||m.category)+'</p><div class="o-price"><strong>'+cash(m.price)+'</strong>'+counter(m)+'</div><button class="btn primary full" id="done">继续选餐</button></div>';
 $('love').onclick=()=>{if(likes.has(m.id))likes.delete(m.id);else likes.add(m.id);save('favorite',[...likes],true);render()};
 $('done').onclick=()=>$('details').close();
 if(!$('details').open)$('details').showModal()
}
// Review only. A changed cart, price, order type or voucher invalidates the recording.
const orderReader=(()=>{
 const read=$('order-read'),live=$('read-status'),dialog=$('confirm');
 let running=null;
 const yuan=cents=>Math.floor(cents/100)+'元'+(Math.floor(cents%100/10)?Math.floor(cents%100/10)+'角':'')+(cents%10?cents%10+'分':'');
 const snapshot=()=>JSON.stringify([items(),mode,quote(),tableNo]);
 function text(){
  const offer=quote(),due=offer?.paid??total();
  const desk=mode==='堂食'&&tableNo?'，桌号'+tableNo.replace(/\d/g,n=>'零一二三四五六七八九'[n]):'';
  const parts=['请核对，'+mode+desk+'，共'+count()+'份。'];
  for(const m of chosen()){
   const n=cart[m.id];
   parts.push(m.name+'，'+n+'份，每份'+yuan(m.price)+(n>1?'，小计'+yuan(n*m.price):'')+'。')
  }
  if(due!==total())parts.push('原价'+yuan(total())+'。');
  if(offer?.coupon)parts.push('生日券减五元。');
  if(offer?.spent)parts.push(offer.spent+'积分抵扣'+yuan(offer.spent*10)+'。');
  parts.push('应付'+yuan(due)+'。尚未下单，请核对后再点确认下单。');
  return parts
 }
 function label(active,message=''){
  read.setAttribute('aria-pressed',String(active));
  read.innerHTML=icon(active?'pause':'sound',19)+(active?'停止朗读':'听订单');
  live.textContent=message
 }
 function stop(message=''){
  const s=running;
  running=null;
  if(s){
   clearTimeout(s.timer);
   if(s.utterance){s.utterance.onstart=s.utterance.onerror=s.utterance.onend=null;window.speechSynthesis.cancel()}
   if(s.audio){s.audio.onplaying=s.audio.onended=s.audio.onerror=null;s.audio.pause();s.audio.removeAttribute('src');s.audio.load()}
  }
  label(false,message)
 }
 function local(s){
  const unavailable='暂时无法朗读，请看下方的菜品和下方应付金额，或请店员协助。';
  try{
   const synth=window.speechSynthesis;
   const voice=synth?.getVoices().find(v=>v.localService&&/^zh[-_](CN|Hans)/i.test(v.lang));
   if(!voice||!window.SpeechSynthesisUtterance)return stop(unavailable);
   const lines=text();
   function speak(){
    if(running!==s)return;
    if(!lines.length)return stop('已读完。确认无误后，请点「确认下单」。');
    const u=s.utterance=new SpeechSynthesisUtterance(lines.shift());
    u.lang=voice.lang;u.voice=voice;u.rate=.9;
    u.onstart=()=>{if(running===s){clearTimeout(s.timer);live.textContent='正在朗读，仅供核对，尚未下单。'}};
    u.onend=()=>{clearTimeout(s.timer);speak()};
    u.onerror=()=>{if(running===s)stop(unavailable)};
    s.timer=setTimeout(()=>{if(running===s)stop(unavailable)},7000);
    synth.resume();synth.speak(u)
   }
   speak()
  }catch{stop(unavailable)}
 }
 read.onclick=()=>{
  if(running)return stop('已停止朗读，尚未下单。');
  if(lock||pending||!count()||tableError||!dialog.open)return;
  menuVoice.stop();
  const s=running={key:snapshot()};
  label(true,'正在准备朗读，尚未下单。');
  const offer=quote(),due=offer?.paid??total();
  s.audio=new Audio();s.audio.setAttribute('playsinline','');
  const current=()=>running===s&&dialog.open&&s.key===snapshot();
  const fallback=()=>{
   if(!current()||s.fallback)return;
   s.fallback=true;clearTimeout(s.timer);
   s.audio.onerror=s.audio.onended=s.audio.onplaying=null;
   s.audio.pause();s.audio.removeAttribute('src');s.audio.load();
   local(s)
  };
  api('/api/shop/checkout-voice',{scope,kind:mode,table:mode==='堂食'?tableNo:'',items:items(),due,
    coupon:!!offer?.coupon,spent:offer?.spent||0}).then(result=>{
   if(!current())return;
   if(result.due!==due||!result.voices?.length)return stop('订单内容已更新，请重新核对。');
   const play=()=>{
    if(!current()||s.fallback)return;
    if(!result.voices.length)return stop('已读完。确认无误后，请点「确认下单」。');
    s.audio.src=result.voices.shift();
    s.audio.onplaying=()=>{clearTimeout(s.timer);live.textContent='正在朗读，仅供核对，尚未下单。'};
    s.audio.onended=play;s.audio.onerror=fallback;
    s.timer=setTimeout(fallback,12500);
    s.audio.play()?.catch(fallback)
   };
   play()
  }).catch(error=>{if(current())stop(error.message||'朗读暂不可用，请逐项核对。')})
 };
 dialog.addEventListener('close',()=>stop());
 document.addEventListener('visibilitychange',()=>{if(document.hidden&&running)stop()});
 window.addEventListener('pagehide',()=>stop());
 label(false);
 return {stop,update(){
  if(running&&running.key!==snapshot())stop('订单内容已更新，请重新核对。');
  read.disabled=!!(lock||pending||!count()||tableError);
  const due=quote()?.paid??total();
  $('check-total').innerHTML=(due!==total()?'<small>原价 '+cash(total())+'　已减 '+cash(total()-due)+'</small>':'')+'<span>应付金额</span><b>'+cash(due)+'</b>'
 }}
})();
function summary(){
 $('lines').innerHTML=chosen().map(m=>'<div class="o-line"><div><b>'+esc(m.name)+'</b><small>'+cash(m.price)+' × '+cart[m.id]+' = '+cash(m.price*cart[m.id])+'</small></div>'+counter(m)+'</div>').join('');
 const due=showOffer();$('send').textContent=pending?'重试并核对回执':!store.open?'已闭店，暂不接单':'确认下单　'+cash(due);
 $('order-total').textContent='共 '+count()+' 份';
 orderReader.update();
 $('send').disabled=!online||lock||(!pending&&(tableError||!count()||!store.open))
}
function change(id,qty){
 if(lock||pending)return toast('有一笔订单待核对，请先查看提交结果。');
 const m=byId(id);if(!m||m.sold||!store.open)return;
 if(!cart[id]&&chosen().length>=30)return toast('每单最多选择 30 种菜品。');
 cart[id]=Math.max(0,Math.min(30,(cart[id]||0)+qty));
 if(!count()&&$('confirm').open)$('confirm').close();render()
}
const findOrder=id=>orders.find(o=>o.id===+id)||prior.find(o=>o.id===+id);
function feedbackText(o){
 return o.feedback?(o.feedback.reply?'店主已回复':'已评价'):o.stage===4?'':'去评价'
}
function recordRow(o){
 const label=feedbackText(o);
 return '<button class="o-link" data-track="'+o.id+'"><span><b>'+num(o.id)+'　'+stages[o.stage]+'</b><small>'+esc(o.stamp.slice(5,16))+' · '+method(o)+' · '+cash(amountDue(o))+'</small></span><span class="o-more">'+(label?'<em>'+label+'</em>':'')+icon('chevron-right')+'</span></button>'
}
function records(){
 const all=[...orders,...prior.filter(o=>!orders.some(r=>r.id===o.id))];
 $('myOrders').innerHTML=all.map(recordRow).join('')||'<div class="o-blank">'+(wallet?'这个账号':'当前设备')+'还没有订单。</div>';
 $('older').hidden=!older;
 const open=orders.find(o=>o.stage<3)||orders.find(o=>o.stage===3&&!o.feedback&&Date.now()-Date.parse(o.stamp.replace(' ','T')+'+08:00')<86400000);
 $('recent').hidden=!open;$('recent').innerHTML=open?recordRow(open):'';
 if($('receipt').open)receipt(current)
}
$('older').onclick=async()=>{
 const before=(prior.at(-1)||orders.at(-1))?.id;
 if(!before)return;
 $('older').disabled=true;
 try{
  const r=await api('/api/shop/past',{before});
  if(scope!==r.scope||(prior.at(-1)||orders.at(-1))?.id!==before)return;
  prior.push(...r.orders);older=!!r.older;records();
 }catch(e){toast(e.message)}finally{$('older').disabled=false}
};
function reviewSection(o){
 if(!o.feedback)return o.stage===4?'':'<button class="btn full review-invite" data-review="'+o.id+'">'+icon('star',21)+'评价这笔订单</button>';
 const f=o.feedback;
 return '<section class="feedback-card"><h3>我的评价 <span aria-label="'+f.stars+' 星">'+'★'.repeat(f.stars)+'☆'.repeat(5-f.stars)+'</span></h3>'+
  (f.text?'<p>'+esc(f.text)+'</p>':'')+
  (f.reply?'<div><b>店主回复</b><p>'+esc(f.reply)+'</p></div>':'<small>已发送给店主，回复会显示在这里。</small>')+'</section>'
}
function receipt(id){
 const o=findOrder(id);if(!o)return $('receipt').close();current=o.id;
 const tip=o.stage===4?esc(o.cancel_reason):o.stage===2?'请到前台取餐。':o.stage===3?'谢谢光临，下次再见。':'取餐进度会自动更新。';
 $('result').innerHTML='<div class="tag">'+method(o)+' · 取餐号</div><div class="no">'+num(o.id)+'</div><h2>'+stages[o.stage]+'</h2><p>'+tip+'</p>'+
  (o.stage===4?'':'<div class="steps">'+stages.slice(0,4).map((s,i)=>'<span class="'+(i<=o.stage?'on':'')+'">'+s+'</span>').join('')+'</div>')+
  reviewSection(o)+
  o.items.map(m=>'<div class="o-line"><span>'+esc(m.name)+' × '+m.qty+'</span><b>'+cash(m.price*m.qty)+'</b></div>').join('')+
  (o.note?'<p>备注 · '+esc(o.note)+'</p>':'')+savings(o)+'<p><b>'+(o.stage===4?'原金额 ':o.member_pay?'折后合计 ':'合计 ')+cash(amountDue(o))+'</b>　'+(o.stage===4?'订单已取消':o.charge?.paid?esc(o.charge.label)+'已收款':o.charge?'请在前台扫码，等待到账确认':o.stage===3?'已完成':'到店付款')+'</p><small class="muted">'+esc(o.stamp)+'</small>'+
  (o.stage>=3&&store.open&&!pending&&!lock?'<button id="again" class="btn full">再来一单</button>':'');
 if($('again'))$('again').onclick=()=>{
  $('receipt').close();let missed=false;
  for(const m of o.items){const c=byId(m.id);if(c&&!c.sold){change(m.id,m.qty)}else missed=true}
  if(count()){checkout();$('warn').textContent=(missed?'部分菜品已下架。':'')+'按当前价格加入，请核对数量和金额。'}else toast('这些菜品已停售。')
 };
 if(!$('receipt').open)$('receipt').showModal()
}
const scoreBox=document.querySelector('.rating');
scoreBox.innerHTML=[1,2,3,4,5].map(n=>'<button type="button" data-score="'+n+'" aria-label="'+n+' 星">'+icon('star',34)+'</button>').join('');
function setScore(n){
 stars=n;
 for(const b of scoreBox.children){
  b.classList.toggle('lit',+b.dataset.score<=n);
  b.setAttribute('aria-pressed',String(+b.dataset.score===n));
 }
 $('rate-label').textContent=['请点亮星星评分','1 星 · 很不满意','2 星 · 不太满意','3 星 · 一般','4 星 · 满意','5 星 · 很满意'][n];
 $('rate-error').textContent=''
}
function openReview(id){
 const o=findOrder(id);if(!o||o.stage===4||o.feedback||ratingBusy)return;
 reviewKey=+id;setScore(0);$('rate-text').value='';
 $('rate-meta').textContent=num(id)+' · '+o.kind+(o.table_no?' · 桌号 '+o.table_no:'')+' · '+cash(amountDue(o));
 $('feedback').showModal();
}
$('rate-form').onsubmit=async e=>{
 e.preventDefault();
 if(ratingBusy)return;
 if(!stars){$('rate-error').textContent='请选择 1 至 5 星。';return}
 const id=reviewKey;
 ratingBusy=true;$('rate-send').disabled=true;$('rate-send').textContent='正在提交…';
 try{
  const r=await api('/api/shop/review',{id,stars,text:$('rate-text').value.trim()});
  ++stamp;
  const o=findOrder(id);if(o)o.feedback=r.feedback;
  $('feedback').close();records();toast('评价已提交，感谢反馈。')
 }catch(err){$('rate-error').textContent=err.message}
 finally{ratingBusy=false;$('rate-send').disabled=false;$('rate-send').textContent='提交评价';sync()}
};
async function sync(){
 if(loading||lock)return;loading=true;
 const start=stamp;
 try{
  const data=await api('/api/shop/menu');if(lock||start!==stamp)return;
  displayMember(data);
  const next=JSON.stringify([data.menu,data.store]);const redraw=!online||next!==version;
  if(next!==version){
   const cached=read('cart',{});let changed=false;
   if(!version&&cached.mode==='打包')mode='打包';
   for(const m of (version?items():cached.rows||[])){
    const n=data.menu.find(v=>v.id===m.id);
    if(!n||n.sold){delete cart[m.id];changed=true}
    else{if(n.rev!==m.rev||n.price!==m.price)changed=true;if(Number.isInteger(m.qty)&&m.qty>0&&m.qty<=30)cart[m.id]=m.qty}
   }
   const tradingChanged=version&&['open','dine','pack'].some(k=>data.store[k]!==store[k]);
   if(tradingChanged||(version&&JSON.stringify(menu)!==JSON.stringify(data.menu))){
    menuVoice.stop();$('answer').hidden=true;requestId++
   }
   if(changed||tradingChanged){
    if($('confirm').open&&!pending)$('confirm').close();
    if(!data.store.open&&!pending){$('send').disabled=true;$('lines').replaceChildren()}
    toast(!data.store.open?(count()?'已闭店，已保留选餐。':'门店已闭店。'):'菜单或营业设置已更新，请重新核对选餐和金额。')
   }
   menu=data.menu;store=data.store;version=next;txAppearance.apply(store);
   if($('receipt').open)receipt(current)
  }
  online=true;$('sync').className=store.open?'':'err';$('sync').textContent=store.open?'营业中':'已闭店';
  if(redraw)render();
  if(JSON.stringify(data.orders)!==JSON.stringify(orders)){
   if(prior.length&&data.orders.length)prior=[...orders.filter(o=>o.id<data.orders.at(-1).id&&!prior.some(p=>p.id===o.id)),...prior];
   hasOlder=!!data.older;if(!prior.length)older=hasOlder;
   orders=data.orders;records()
  }
 }catch(e){online=false;$('sync').className='err';$('sync').textContent='重连中';$('checkout').disabled=true;$('send').disabled=true}
 finally{loading=false}
}
async function ask(q){
 if(!q.trim()){$('query').focus();return}
 menuVoice.stop();const rid=++requestId;$('answer').hidden=false;$('answer').textContent='正在查菜单…';
 try{
  const a=await api('/api/shop/ask',{q,cloud:$('cloud').checked});if(rid!==requestId)return;
  $('answer').innerHTML='<p>'+esc(a.msg)+'</p>'+(a.ai&&a.ai.status!=='local'?'<small class="cloud-status">'+esc(a.ai.notice)+'</small>':'')+
   (store.open&&a.ids.length&&!a.addable?'<div class="pick-rec">'+a.ids.map(id=>byId(id)).filter(m=>m&&!m.sold).map(m=>'<div><span>'+esc(m.name)+' · '+cash(m.price)+'</span><button class="btn" data-pick="'+m.id+'">加一份</button></div>').join('')+'</div>':'')+'<div class="row">'+(store.open&&a.addable!==false&&a.ids.length&&a.ids.length<=30?'<button class="btn primary" id="add-rec">加入推荐</button>':'')+'<button class="btn" id="speak">'+icon('sound')+'听推荐</button></div><small id="listen-status" role="status"></small>';
  if($('add-rec'))$('add-rec').onclick=()=>{if(!pending){const selected=new Set([...chosen().map(m=>m.id),...a.ids]);if(selected.size>30||a.ids.some(id=>!byId(id)||byId(id).sold||(cart[id]||0)+a.ids.filter(v=>v===id).length>30)){toast('菜品或数量有变，请重新选餐。');return}for(const id of a.ids)change(id,1);$('askBox').close();toast('已加入选餐，可在下单前调整。')}};
  menuVoice.bind($('speak'),a,$('listen-status'));
 }catch(e){if(rid===requestId)$('answer').textContent=e.message}
}
$('askBox').addEventListener('voicebegin',()=>{requestId++;$('answer').hidden=true});
$('askBox').addEventListener('close',()=>{menuVoice.stop();requestId++;$('answer').hidden=true});
window.addEventListener('pagehide',()=>menuVoice.stop());
$('ask').onsubmit=e=>{e.preventDefault();ask($('query').value)};
$('prompts').onclick=e=>{if(e.target.tagName==='BUTTON'){$('query').value=e.target.textContent;ask($('query').value)}};
$('assistant').onclick=()=>$('askBox').showModal();
$('records').onclick=()=>{prior=[];older=hasOlder;records();$('history').showModal()};
$('find').onclick=()=>{$('filter').hidden=false;$('search').focus()};
$('search').oninput=()=>{search=$('search').value.trim().toLowerCase();render()};
$('reset').onclick=()=>{search=$('search').value='';$('filter').hidden=true;render()};
$('back').onclick=()=>$('receipt').close();
$('empty').onclick=()=>{if(lock||pending)return;cart={};$('note').value='';$('confirm').close();render()};
document.addEventListener('click',e=>{
 const b=e.target.closest('button');if(!b)return;const d=b.dataset;
 if(b.classList.contains('x'))b.closest('dialog').close();
 if(d.mode&&!lock&&!pending){mode=d.mode;render()}
 if(d.cat!==undefined){cat=d.cat;if(!cat){search=$('search').value=''}render();if(document.querySelector('.o-sticky').getBoundingClientRect().top<=1)$('dishes').scrollIntoView({block:'start'})}
 if(d.op)change(+d.id,+d.op);
 if(d.detail)showDish(+d.detail);
 if(d.review)openReview(+d.review);
 if(d.score&&!ratingBusy)setScore(+d.score);
 if(d.pick){if(cart[+d.pick]>=30)return toast('每种菜一次最多点 30 份。');const n=count();change(+d.pick,1);if(count()>n)toast('已加入 '+byId(+d.pick).name+'，可以继续选餐。')}
 if(d.track){$('history').close();receipt(+d.track)}
});
function checkout(){if(tableError)return toast('桌号无效，请重新扫码。');if(pending)return resolvePending();if(!count()||lock)return;useCoupon=false;spend=0;$('warn').textContent='';summary();$('confirm').showModal()}
$('checkout').onclick=$('basket').onclick=checkout;
function received(order){
 pending=null;cart={};spend=0;useCoupon=false;save('cart',{});$('note').value='';$('confirm').close();
 prior=[];orders=[order,...orders.filter(o=>o.id!==order.id)];older=hasOlder=orders.length>12||hasOlder;
 orders=orders.slice(0,12);records();receipt(order.id)
}
async function resolvePending(){
 if(lock||!pending)return;
 lock=true;++stamp;const previous=pending;
 $('checkout').disabled=$('basket').disabled=true;
 try{
  const {order,moved}=await api('/api/shop/resolve',{scope,token:previous.token});
  if(order){received(order);return}
  pending=null;
  if(moved){cart={};$('note').value='';toast('订单已绑定到会员，请登录后查看。');return}
  $('note').value=previous.note||'';
  toast('后厨未收到这笔订单。请核对桌号、菜品和优惠后重新下单。')
 }catch(e){toast(e.message)}
 finally{save('pending',pending);lock=false;render();sync()}
}
async function submit(){
 if(lock||pending||tableError||!store.open||!online||!$('confirm').open)return;
 orderReader.stop();$('order-read').disabled=true;
 lock=true;++stamp;const body={scope,member:quote(),table:mode==='堂食'?tableNo:'',items:items(),token:Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-'),kind:mode,note:$('note').value.trim(),total:total()};
 $('send').disabled=true;$('warn').textContent='';pending=body;save('pending',body);
 try{
  const {order}=await api('/api/shop/place',body);received(order);
 }catch(e){
  if(e.uncertain||/连接中断|服务响应异常/.test(e.message)){$('confirm').close();toast('提交结果未知，恢复连接后请点核对提交结果。')}
  else{pending=null;if($('confirm').open)$('warn').textContent=e.message;else toast(e.message)}
 }finally{save('pending',pending);lock=false;render();sync()}
}
window.addEventListener('storage',e=>{
 if(e.key==='tx.member.change'){
  for(const d of document.querySelectorAll('#shop dialog[open]'))d.close();
  $('result').textContent=$('myOrders').textContent=$('recent').textContent='';
  $('recent').hidden=true;$('member-entry').textContent='会员登录';$('records').disabled=true;
  location.reload()
 }
});
window.addEventListener('pageshow',e=>{if(e.persisted)location.reload()});
$('send').onclick=submit;sync();setInterval(()=>{if(!document.hidden)sync()},1600);document.addEventListener('visibilitychange',()=>{if(!document.hidden)sync()});
})();
