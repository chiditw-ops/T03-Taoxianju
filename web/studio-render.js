'use strict';
window.TXPress=(()=>{
 const palette={
  jade:['#103f37','#fdf0d4','#efb35f','松石绿'],
  chili:['#a13620','#ffefd2','#ffd582','椒红'],
  cream:['#faf1dd','#1d4036','#a43c21','原纸'],
  ink:['#1a2734','#f9f3e7','#a5c9c5','深海蓝']
 };
 const sample=['hero','lift','noodle','beef','wonton','egg','soy','plum'];
 const photos=new Map();
 const url=key=>sample.includes(key)?'/assets/'+key+'.jpg':imageUrl(key);
 const load=src=>{
  if(!photos.has(src)){
   const im=new Image();
   photos.set(src,new Promise((yes,no)=>{
    im.onload=()=>yes(im);im.onerror=()=>{photos.delete(src);no(Error('图片没有加载，请检查配图。'))};im.src=src;
   }));
   if(photos.size>25)photos.delete(photos.keys().next().value);
  }
  return photos.get(src)
 };
 const artworks=d=>d.source<4?[['poster1','poster2','menu'][d.source-1]]:['x'+(d.source-3),'b'+(d.source-3)];
 const pages=(d,menu)=>{
  if(d.original)return artworks(d).map(key=>({src:'/assets/promo/'+key+'.jpg'}));
  if(d.kind==='note')return [{},{}];
  if(d.kind==='poster')return [{}];
  const all=menu.filter(m=>d.showSold||!m.sold);
  return Array.from({length:Math.max(1,Math.ceil(all.length/9))},(_,i)=>({lines:all.slice(i*9,i*9+9)}));
 };
 const serif='"Noto Serif SC","Songti SC","STSong","SimSun",serif';
 const sans='"PingFang SC","Microsoft YaHei",sans-serif';
 const dims=k=>k==='poster'?[420,594]:[297,420];
 const half=(d,i)=>d.kind==='note'&&i===1;
 const marked=d=>d.ai!==false||!!d.protectedAI||sample.includes(d.photo)||d.realPhoto!==d.photo;
 // 只记录这次图文合成的信息。原图的生成方和原始编号未知时，保持为空。
 function xmp(){
  const label=JSON.stringify({Label:'1',ContentProducer:'',ProduceID:'',ReservedCode1:'',ContentPropagator:'',PropagateID:'',ReservedCode2:''});
  const xml='<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>'+
   '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">'+
   '<rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmlns:AIGC="http://www.tc260.org.cn/ns/AIGC/1.0/" xmlns:Iptc4xmpExt="http://iptc.org/std/Iptc4xmpExt/2008-02-29/">'+
   '<dc:description><rdf:Alt><rdf:li xml:lang="x-default">本作品含 AI 生成配图。</rdf:li></rdf:Alt></dc:description>'+
   '<xmp:CreatorTool>陶仙居图文工作室</xmp:CreatorTool>'+
   '<Iptc4xmpExt:DigitalSourceType>http://cv.iptc.org/newscodes/digitalsourcetype/compositeWithTrainedAlgorithmicMedia</Iptc4xmpExt:DigitalSourceType>'+
   '<AIGC:AIGC>'+label+'</AIGC:AIGC></rdf:Description></rdf:RDF></x:xmpmeta><?xpacket end="w"?>';
  return new TextEncoder().encode(xml)
 }
 async function draw(d,sheets,page,width){
  const canvas=document.createElement('canvas');
  canvas.txAI=marked(d);
  if(d.original){
   const img=await load(sheets[page].src);
   canvas.width=width;canvas.height=Math.round(width*img.height/img.width);
   canvas.getContext('2d').drawImage(img,0,0,canvas.width,canvas.height);
   return canvas;
  }
  const img=await load(url(d.photo)), W=1200, H=d.kind==='note'?1600:Math.round(W*dims(d.kind)[1]/dims(d.kind)[0]);
  canvas.width=width;canvas.height=Math.round(H*width/W);
  const c=canvas.getContext('2d');c.scale(width/W,width/W);
  const [bg,fg,accent]=palette[d.theme], isMenu=d.kind==='menu';
  c.textBaseline='middle';
  function fill(x,y,w,h,col){c.fillStyle=col;c.fillRect(x,y,w,h)}
  function stroke(x,y,x2,y2,col=fg,line=2){
   c.strokeStyle=col;c.lineWidth=line;c.beginPath();c.moveTo(x,y);c.lineTo(x2,y2);c.stroke();
  }
  function txt(s,x,y,size,col=fg,max=1060,align='left',face=sans,weight=500){
   if(!s)return;
   c.font=weight+' '+size+'px '+face;c.fillStyle=col;c.textAlign=align;c.fillText(s,x,y,max)
  }
  function fit(s,x,y,w,h,size,col=fg,face=serif,weight=750,align='left'){
   if(!s)return;
   let lines=[];
   do{
    c.font=weight+' '+size+'px '+face;
    let line='';lines=[];
    for(const ch of s){
     if(line&&c.measureText(line+ch).width>w){lines.push(line);line=''}
     line+=ch;
    }
    lines.push(line);if(lines.length*size*1.28<=h)break;
    size-=2;
   }while(size>14);
   const row=size*1.28;lines.forEach((v,i)=>txt(v,align==='center'?x+w/2:x,y+i*row+row/2,size,col,w,align,face,weight));
  }
  function pic(x,y,w,h){
   const scale=Math.max(w/img.width,h/img.height)*d.zoom/100;
   const dx=(img.width-w/scale)*d.x/100,dy=(img.height-h/scale)*d.y/100;
   c.drawImage(img,dx,dy,w/scale,h/scale,x,y,w,h)
  }
  function mark(){
   if(canvas.txAI){
    const w=138;fill(W-w-64,H-100,w,48,'rgba(0,0,0,.64)');
    txt('AI 生成',W-64-w/2,H-76,27,'white',w-9,'center',sans,600);
   }
  }
  function motif(x,y,w,color){
   c.save();c.beginPath();c.rect(x,y,w,62);c.clip();
   c.lineWidth=4;c.strokeStyle=color;
   for(let offset=0;offset<3;offset++){
    c.beginPath();c.moveTo(x,y+21+offset*12);
    for(let a=x;a<x+w;a+=148)c.bezierCurveTo(a+58,y-20+offset*12,a+96,y+56+offset*12,a+148,y+21+offset*12);
    c.stroke();
   }
   c.restore()
  }
  function heading(num){
   txt(d.brand,68,91,47,fg,740,'left',serif,800);
   txt(num,1130,91,29,accent,295,'right',sans,600);
   stroke(68,152,1132,152,fg+'83');
  }
  function footer(caption){
   stroke(68,H-145,1132,H-145,fg+'73');
   txt(caption,68,H-79,29,fg,730);
   if(!canvas.txAI)motif(938,H-110,192,accent);
   mark()
  }
  fill(0,0,W,H,bg);
  if(isMenu){
   heading('食 单   /   '+(page+1)+' · '+sheets.length);
   if(d.style==='press'){
    fit(d.title,65,194,718,201,127);
    fit(d.subtitle,70,414,690,126,39,accent,sans,500);
    pic(841,203,290,324);
   }else{
    pic(66,186,1068,350);
    fill(66,186,1068,350,'#0c1d17aa');
    fit(d.title,110,213,968,175,124,'#fffaed',serif,750,'center');
    fit(d.subtitle,100,407,1000,112,39,'#fffaed',sans,500,'center');
   }
   const rows=sheets[page]?.lines||[];
   if(!rows.length)txt('暂时没有可展示的菜品',600,976,49,fg,1000,'center');
   const rowH=Math.min(131,912/Math.max(1,rows.length));
   for(const [i,r] of rows.entries()){
    const y=598+i*rowH;
    stroke(68,y,1132,y,fg+'40');
    txt(r.category,69,y+rowH/2,31,accent,135);
    txt(r.name,235,y+rowH/2,47,fg,r.sold?524:640,'left',serif,700);
    if(r.sold)txt('售罄',848,y+rowH/2,28,accent,98,'center');
    txt('¥ '+money(r.price),1130,y+rowH/2,45,fg,204,'right',sans,650);
   }
   footer('价格单位 / 元    ·    以当日供应为准');
  }else if(half(d,page)){
   heading('02    /    02');
   if(d.style==='press'){
    pic(68,207,1064,541);
    motif(68,776,182,accent);
    fit(d.body,68,879,1064,486,64,fg,serif,600);
   }else{
    fit(d.body,68,208,1064,542,65,fg,serif,600);
    pic(68,815,1064,580);
   }
   footer(d.brand);
  }else if(d.style==='press'){
   heading(d.kind==='note'?'01    /    02':'门 店    /    推 荐');
   fit(d.title,59,185,1081,272,167);
   fit(d.subtitle,71,466,1050,131,48,accent,sans,500);
   pic(0,627,W,H-842);
   if(d.price){
    fill(64,H-360,397,145,bg);
    txt(d.price,262,H-286,58,fg,345,'center',sans,750);
   }
   motif(68,H-140,345,accent);
   txt(d.brand,466,H-110,42,fg,482,'left',serif,700);
   mark();
  }else{
   pic(0,0,W,H);const grad=c.createLinearGradient(0,0,0,H);
   grad.addColorStop(0,'#091d16b3');grad.addColorStop(.45,'#091d1600');grad.addColorStop(.83,'#091d16a8');grad.addColorStop(1,'#091d16dd');
   fill(0,0,W,H,grad);txt(d.brand,72,106,54,'#fff7e3',823,'left',serif,750);
   if(d.kind==='note')txt('01    /    02',1126,104,29,'#fff7e3',200,'right',sans,600);
   fill(65,H-675,1070,516,bg);
   fit(d.title,113,H-645,970,262,140,fg);
   stroke(115,H-351,1082,H-351,accent);
   fit(d.subtitle,116,H-315,d.price?611:956,128,40,fg,sans,500);
   txt(d.price,1082,H-255,61,accent,302,'right',sans,750);
   mark();
  }
  return canvas;
 }
 async function jpg(canvas){
  const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',.95));
  if(!blob)throw Error('图像未导出，请降低设备负载后重试。');
  const data=new Uint8Array(await blob.arrayBuffer());
  if(data[0]!==255||data[1]!==216)throw Error('当前浏览器无法导出 JPG。');
  if(!canvas.txAI)return data;
  const packet=xmp(), ns=new TextEncoder().encode('http://ns.adobe.com/xap/1.0/\0');
  const length=packet.length+ns.length+2;
  const offset=data[2]===255&&data[3]===224?4+data[4]*256+data[5]:2;
  const out=new Uint8Array(data.length+length+2);
  out.set(data.subarray(0,offset));
  out.set([255,225,length>>>8,length&255],offset);
  out.set(ns,offset+4);out.set(packet,offset+4+ns.length);
  out.set(data.subarray(offset),offset+2+length);
  return out
 }
 // 成品四周由边缘像素延伸 3 mm，PDF 的裁切框保留准确纸张尺寸。
 function bleed(cv,kind){
  const x=Math.round(cv.width*3/dims(kind)[0]);
  const ext=document.createElement('canvas');ext.width=cv.width+x*2;ext.height=cv.height+x*2;
  ext.txAI=cv.txAI;
  const ctx=ext.getContext('2d');
  const axis=n=>[[0,1,0,x],[0,n,x,n],[n-1,1,n+x,x]];
  for(const [u,w,du,dw] of axis(cv.width))for(const [v,h,dv,dh] of axis(cv.height))
    ctx.drawImage(cv,u,v,w,h,du,dv,dw,dh);
  return ext;
 }
 async function pdf(d,sheets){
  const bytes=[],offsets=[0],enc=new TextEncoder();
  let n=0;
  const add=v=>{const a=typeof v==='string'?enc.encode(v):v;bytes.push(a);n+=a.length};
  const obj=(id,...v)=>{offsets[id]=n;add(id+' 0 obj\n');v.forEach(add);add('\nendobj\n')};
  const format=mm=>(mm*72/25.4).toFixed(4);
  const [w,h]=dims(d.kind),mw=format(w+6),mh=format(h+6),b=format(3);
  add('%PDF-1.4\n%');add(new Uint8Array([255,240,225,210,10]));
  const metaId=3+sheets.length*3, meta=marked(d)?xmp():null;
  obj(1,'<< /Type /Catalog /Pages 2 0 R'+(meta?' /Metadata '+metaId+' 0 R':'')+' >>');
  obj(2,'<< /Type /Pages /Count '+sheets.length+' /Kids ['+sheets.map((_,i)=>3+i*3+' 0 R').join(' ')+'] >>');
  for(const i of sheets.keys()){
   const page=await draw(d,sheets,i,d.kind==='poster'?2800:2200);
   const ex=bleed(page,d.kind);
   const pixels=await jpg(ex),index=3+i*3;
   const frame='[0 0 '+mw+' '+mh+']';
   obj(index,'<< /Type /Page /Parent 2 0 R /MediaBox '+frame+' /BleedBox '+frame+' /TrimBox ['+b+' '+b+' '+format(w+3)+' '+format(h+3)+'] /Resources << /XObject << /Photo '+(index+1)+' 0 R >> >> /Contents '+(index+2)+' 0 R >>');
   obj(index+1,'<< /Type /XObject /Subtype /Image /Width '+ex.width+' /Height '+ex.height+' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length '+pixels.length+' >>\nstream\n',pixels,'\nendstream');
   const str='q '+mw+' 0 0 '+mh+' 0 0 cm /Photo Do Q\n';
   obj(index+2,'<< /Length '+str.length+' >>\nstream\n'+str+'endstream');
   page.width=0;ex.width=0;
  }
  if(meta)obj(metaId,'<< /Type /Metadata /Subtype /XML /Length '+meta.length+' >>\nstream\n',meta,'\nendstream');
  const start=n;
  add('xref\n0 '+offsets.length+'\n0000000000 65535 f \n');
  offsets.slice(1).forEach(o=>add(String(o).padStart(10,'0')+' 00000 n \n'));
  add('trailer\n<< /Size '+offsets.length+' /Root 1 0 R >>\nstartxref\n'+start+'\n%%EOF\n');
  return new Uint8Array(await new Blob(bytes).arrayBuffer())
 }
 return {palette, sample, url, pages, draw, jpg, pdf, marked};
})();
