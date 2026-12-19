/* First paint uses this browser's last mode and the last published store colour. */
(()=>{
 'use strict';
 const root=document.documentElement;
 const colours={jade:'松绿',blue:'海蓝',plum:'梅紫',clay:'陶红',amber:'琥珀'};
 const read=key=>{try{return localStorage.getItem('tx.'+key)}catch{return null}};
 const remember=(key,val)=>{try{localStorage.setItem('tx.'+key,val)}catch{}};
 const valid=t=>Object.hasOwn(colours,t);
 const theme=read('theme');
 let published=valid(theme)?theme:'jade',preview=null;
 root.dataset.mode=read('mode')==='dark'?'dark':'light';
 root.dataset.theme=published;
 // Keep the browser toolbar in sync with the page on phones that support it.
 const chromeColour=document.createElement('meta');
 chromeColour.name='theme-color';document.head.append(chromeColour);
 function syncChrome(){
  chromeColour.content=getComputedStyle(root).getPropertyValue('--surface').trim();
 }
 function syncMode(){
  const dark=root.dataset.mode==='dark';
  syncChrome();
  if(typeof icon!=='function')return; // base.js can still be loading.
  for(const btn of document.querySelectorAll('[data-tx-mode]')){
   const full=btn.dataset.txMode==='full';
   btn.title=dark?'切换浅色模式':'切换深色模式';
   // The settings toggle reports its state. Toolbar actions name the target.
   if(full)btn.setAttribute('aria-pressed',String(dark));
   btn.setAttribute('aria-label',full?'深色模式':btn.title);
   btn.innerHTML=icon(dark?'sun':'moon',19)+(full?'<span>深色模式</span><i aria-hidden="true"></i>':
    '<span class="tx-mode-label">'+(dark?'浅色':'深色')+'</span>');
  }
 }
 function toggle(){
  root.dataset.mode=root.dataset.mode==='dark'?'light':'dark';
  remember('mode',root.dataset.mode);syncMode()
 }
 function restoreMode(){
  const saved=read('mode');
  if(saved==='dark'||saved==='light')root.dataset.mode=saved;
  syncMode()
 }
 window.addEventListener('storage',e=>{
  if(e.key==='tx.mode'||e.key===null){
   root.dataset.mode=e.newValue==='dark'?'dark':'light';syncMode()
  }
 });
 window.addEventListener('pageshow',e=>{if(e.persisted)restoreMode()});
 function putLogo(mark,key){
  if(!mark||mark.dataset.logo===(key||''))return;
  mark.dataset.logo=key||'';
  const url=/^img_[a-f0-9]{64}$/.test(key)?imageUrl(key):'';
  mark.classList.toggle('tx-custom-logo',!!url);
  if(!url){mark.textContent='陶';return}
  const image=new Image();image.alt='';image.decoding='async';
  image.onerror=()=>{if(mark.firstChild===image){delete mark.dataset.logo;mark.classList.remove('tx-custom-logo');mark.textContent='陶'}};
  mark.replaceChildren(image);image.src=url;
 }
 function apply(store){
  if(valid(store.theme)){
   published=store.theme;
   root.dataset.theme=preview||published;
   if(read('theme')!==published)remember('theme',published);
  }
  if(typeof store.logo==='string')
   document.querySelectorAll('.tx-brand .tx-stamp').forEach(mark=>putLogo(mark,store.logo));
 }
 function previewTheme(value){
  preview=valid(value)?value:null;root.dataset.theme=preview||published;
 }
 window.txAppearance={apply,putLogo,previewTheme,colours,syncMode};
 document.addEventListener('click',e=>{if(e.target.closest('button[data-tx-mode]'))toggle()});
 document.addEventListener('DOMContentLoaded',()=>{
  syncMode();
  if(document.querySelector('#login,.mc-guest')){
   const refresh=async()=>{try{apply(await api('/api/shop/brand'))}catch{/* Keep the working login page on a slow network. */}};
   refresh();
   window.addEventListener('focus',refresh);
   setInterval(()=>{if(!document.hidden)refresh()},15000)
  }
 });
})();
