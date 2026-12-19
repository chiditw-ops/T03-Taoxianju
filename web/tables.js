/* Every plate is a self-contained vector. QR content is an ASCII URL, including
   the percent-encoded table name. No table data is sent outside the store. */
(()=>{
 'use strict';
 const $=id=>document.getElementById('table-'+id);
 const storageKey='tx.table.1', modes=['range','single','list'];
 const fields=['prefix','start','count','number','names'];
 let mode='range',selected='',base='',branch='',logoData='',names=[],validAddress=false,printOne=false;
 const plates=new Map();
 function readNames(){
  let list;
  if(mode==='single')list=[$('number').value.trim()];
  if(mode==='list')list=$('names').value.trim().split(/[\s,，、;；]+/).filter(Boolean);
  if(mode==='range'){
   const start=$('start').value,count=$('count').value,prefix=$('prefix').value.trim();
   if(!/^\d{1,5}$/.test(start))throw Error('起始号请填 0 到 99999 之间的整数。');
   if(!/^\d{1,3}$/.test(count)||+count<1||+count>100)throw Error('每次可生成 1 到 100 张桌牌。');
   const width=$('pad').checked?2:1;
   list=Array.from({length:+count},(_,i)=>prefix+String(+start+i).padStart(width,'0'));
  }
  if(!list.length||!list[0])throw Error('请先输入桌号。');
  if(list.length>100)throw Error('每次最多生成 100 张桌牌，请分批制作。');
  const seen=new Set();
  for(const name of list){
   if(!/^[\u4e00-\u9fffA-Za-z0-9_-]{1,12}$/.test(name))throw Error('请检查桌号，每个限 1–12 个中文、字母、数字、短横线或下划线。');
   if(seen.has(name.toUpperCase()))throw Error('桌号「'+name+'」重复，请修改后再打印。');
   seen.add(name.toUpperCase());
  }
  return list;
 }
 function rootAddress(value,protocol){
  try{
   const u=new URL(value);
   if(u.protocol!==protocol||u.username||u.password||u.pathname!=='/'||u.search||u.hash)return '';
   const host=u.hostname.toLowerCase().replace(/\.$/,'');
   if(!host||/^(?:127\.|0\.|169\.254\.)/.test(host)||/(^|\.)localhost$/.test(host)||host==='[::1]'||host==='[::]')return '';
   return u.origin;
  }catch{return ''}
 }
 function urlFor(name){return base+'/order.html?table='+encodeURIComponent(name)}
 // Use Q-level correction, a four-module quiet zone and integer module boundaries.
 function symbol(url){
  const qr=new QRCode(0,3);
  qr.addData(url);qr.make();
  const n=qr.getModuleCount(),s=n+8;
  let path='';
  for(let r=0;r<n;r++){
   for(let c=0;c<n;){
    if(!qr.isDark(r,c)){c++;continue}
    let start=c++;
    while(c<n&&qr.isDark(r,c))c++;
    path+='M'+(start+4)+' '+(r+4)+'h'+(c-start)+'v1H'+(start+4)+'z';
   }
  }
  return '<svg x="180" y="226" width="520" height="520" viewBox="0 0 '+s+' '+s+'" shape-rendering="crispEdges"><rect width="'+s+'" height="'+s+'" fill="white"/><path fill="#000" d="'+path+'"/></svg>';
 }
 function plate(name){
  if(plates.has(name))return plates.get(name);
  const label='桌号 '+name;
  const title=branch.startsWith('陶仙居')?branch:'陶仙居 · '+branch;
  const fontSize=(v,max,width)=>Math.min(max,Math.floor(width/v.length));
  const art='<svg xmlns="http://www.w3.org/2000/svg" width="1760" height="1760" viewBox="0 0 880 880" role="img" aria-label="'+esc(label)+'，扫码点餐">'+
   '<rect width="880" height="880" fill="#fff"/>'+
   '<rect x="18" y="18" width="844" height="844" rx="32" fill="#fff" stroke="#125343" stroke-width="6"/>'+
   '<rect x="32" y="32" width="816" height="816" rx="23" fill="none" stroke="#b89161" stroke-width="2"/>'+
   '<g font-family="Microsoft YaHei, PingFang SC, sans-serif" text-anchor="middle" fill="#103f34">'+
   (logoData?'<image href="'+logoData+'" x="66" y="48" width="76" height="76"/>':'')+
   '<text x="440" y="98" font-size="'+fontSize(title,40,logoData?560:700)+'" font-weight="600">'+esc(title)+'</text>'+
   '<path d="M112 168h42m572 0h42" stroke="#c44826" stroke-width="5" stroke-linecap="round"/>'+
   '<text x="440" y="192" font-size="'+fontSize(label,76,540)+'" font-weight="800" fill="#aa391a">'+esc(label)+'</text>'+
   symbol(urlFor(name))+
   '<text x="440" y="803" font-size="51" font-weight="700" letter-spacing="6">微信扫码点餐</text></g></svg>';
  plates.set(name,art);return art;
 }
 function save(){
  try{
   const config={mode,selected,pad:$('pad').checked};
   for(const key of fields)config[key]=$(key).value;
   localStorage.setItem(storageKey,JSON.stringify(config));
  }catch{/* The browser may disable persistent storage. */}
 }
 function restore(){
  try{
   const s=JSON.parse(localStorage.getItem(storageKey));
   if(!s||!modes.includes(s.mode))return;
   mode=s.mode;selected=String(s.selected||'');
   $('pad').checked=!!s.pad;
   for(const key of fields)if(typeof s[key]==='string')$(key).value=s[key];
  }catch{/* Invalid or unavailable settings fall back to defaults. */}
 }
 function actions(ok){
  for(const key of ['download','print','print-all','link'])$(key).disabled=!ok;
 }
 function preview(){
  const active=names.includes(selected);
  $('local').hidden=validAddress||!active;
  $('visit').hidden=!active;
  $('preview-card').classList.toggle('table-empty',!active);
  $('graphic').innerHTML=active?plate(selected):'填写有效桌号后，这里会显示桌牌。';
  $('url').textContent=active?urlFor(selected):'尚未生成链接';
  $('visit').href='/order.html?table='+encodeURIComponent(selected);
  $('print-all').innerHTML=icon('printer',19)+(active?'打印全部 '+names.length+' 张':'打印全部');
  actions(active&&validAddress);
  for(const b of $('choices').querySelectorAll('button'))b.setAttribute('aria-pressed',b.dataset.table===selected);
  if(active)save();
 }
 function render(){
  plates.clear();
  $('error').hidden=true;
  try{
   names=readNames();
   if(!names.includes(selected))selected=names[0];
   $('total').textContent=names.length+' 张桌牌 · A4 共 '+Math.ceil(names.length/6)+' 页';
   $('choices').innerHTML=names.map(name=>'<button data-table="'+name+'">'+name+'</button>').join('');
   preview();
  }catch(e){
   names=[];selected='';$('choices').textContent='';$('total').textContent='待生成';
   $('error').hidden=false;$('error').textContent=e.message;
   preview();
  }
 }
 function setMode(value){
  mode=value;
  for(const key of modes)$(key).hidden=key!==mode;
  for(const el of document.querySelectorAll('[data-table-mode]'))el.setAttribute('aria-pressed',el.dataset.tableMode===mode);
  render();
 }
 function setNetwork(data){
  const value=$('address').value;
  validAddress=Boolean(value);base=value||data.base;
  const text=!validAddress?'当前只有本机能打开。请关闭服务后双击 Start-LAN.cmd，再选择手机可访问的同网地址。':
   base.startsWith('https:')?'已选用门店配置的 HTTPS 网址。请确认网址已连接本店服务。':
   '请让手机与开店电脑连接同一可互访的网络。建议固定电脑 IP，地址换了需重印。';
  $('help').textContent=text+(data.dine===false?' 当前未开放堂食，请先在门店设置开启。':'');
  $('help').classList.toggle('table-warning',!validAddress||data.dine===false);
  setMode(mode);
 }
 function configure(data){
  branch=data.branch||'鱼籽炸酱面';
  logoData=data.logoData||'';
  const secure=rootAddress(data.public_base,'https:');
  const choices=new Set([secure,...(data.lan?data.urls.map(s=>rootAddress(s,'http:')):[])].filter(Boolean));
  const previous=$('address').value;
  $('address').replaceChildren();
  if(!choices.size)$('address').add(new Option('仅本机可见 · 暂不能贴桌',''));
  for(const origin of choices)$('address').add(new Option(origin,origin));
  if(choices.has(previous))$('address').value=previous;
  $('address').disabled=choices.size<2;
  $('address').onchange=()=>setNetwork(data);
  setNetwork(data);
 }
 function preparePrint(){
  $('sheets').replaceChildren();
  if(!validAddress||!names.includes(selected))return false;
  const batch=printOne?[selected]:names;
  const pages=[];
  for(let i=0;i<batch.length;i+=6)pages.push('<div class="table-sheet">'+batch.slice(i,i+6).map(n=>'<div>'+plate(n)+'</div>').join('')+'</div>');
  $('sheets').innerHTML=pages.join('');
  return true;
 }
 function afterPrint(){printOne=false;$('sheets').replaceChildren()}
 function print(single){
  if(!validAddress||!names.includes(selected))return;
  printOne=single;window.print();
 }
 async function download(){
  if(!validAddress||!names.includes(selected))return;
  const name=selected,svg=new Blob([plate(name)],{type:'image/svg+xml;charset=utf-8'});
  const source=URL.createObjectURL(svg);
  let url=source,extension='svg';
  try{
   const image=new Image();image.src=source;await image.decode();
   const canvas=document.createElement('canvas');canvas.width=canvas.height=1760;
   canvas.getContext('2d').drawImage(image,0,0,1760,1760);
   const png=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
   if(png){url=URL.createObjectURL(png);extension='png'}
  }catch{/* If decoding is unavailable the vector plate remains printable. */}
  const a=document.createElement('a');
  a.download='陶仙居-桌号-'+name+'.'+extension;a.href=url;a.click();
  setTimeout(()=>{URL.revokeObjectURL(source);if(url!==source)URL.revokeObjectURL(url)},30000);
 }
 restore();
 for(const el of document.querySelectorAll('[data-table-mode]'))el.onclick=()=>setMode(el.dataset.tableMode);
 for(const key of [...fields,'pad'])$(key).oninput=render;
 $('choices').onclick=e=>{
  const button=e.target.closest('[data-table]');
  if(!button)return;
  selected=button.dataset.table;preview();
 };
 $('link').onclick=async()=>{
  if(!validAddress||!names.includes(selected))return;
  const link=urlFor(selected);
  try{await navigator.clipboard.writeText(link);toast('已复制本桌点餐链接')}
  catch{window.prompt('复制本桌点餐链接',link)}
 };
 $('download').onclick=download;
 $('print').onclick=()=>print(true);
 $('print-all').onclick=()=>print(false);
 window.tableStudio={configure,preparePrint,afterPrint};
})();
