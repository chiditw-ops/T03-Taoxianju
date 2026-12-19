'use strict';
window.TXExport=(()=>{
 const fileUrl=name=>'/files/print/'+name.split('/').map(encodeURIComponent).join('/');
 const safe=s=>s.replace(/[\\/:?*"<>|\0-\x1f]/g,'_').replace(/^[ .]+|[ .]+$/g,'').slice(0,55)||'门店作品';
 const caption=d=>d.postTitle+'\n\n'+d.text+(TXPress.marked(d)&&!/配图为\s*AI\s*生成/i.test(d.text)?'\n\n配图为 AI 生成，菜品以实际出品为准。':'');
 function paths(d,files){
  const num=String(d.source>3?d.source-3:d.source).padStart(2,'0');
  const find=(prefix,suffix)=>files.find(f=>f.startsWith(prefix+'/'+num+'-')&&f.endsWith(suffix));
  if(d.source>3)return ['/01-封面.jpg','/02-正文.jpg','/03-发布文案.txt'].map(s=>find('03-小红书',s));
  return [find('01-印刷文件','.pdf'),find('02-可编辑源稿','.html')];
 }
 async function read(p){
  if(!p)throw Error('缺少原稿文件，请核对印刷目录。');
  const r=await fetch(fileUrl(p));
  if(!r.ok||r.redirected)throw Error('原稿下载失败，请刷新重试。');
  return [p.split('/').pop(),new Uint8Array(await r.arrayBuffer())];
 }
 async function assets(d,menu,files){
  if(d.original)return Promise.all(paths(d,files).map(read));
  const sheets=TXPress.pages(d,menu);
  if(d.kind==='menu'&&!sheets[0].lines?.length)throw Error('没有可展示的菜品，请先上架菜品。');
  if(d.kind!=='note')return [[safe(d.name)+(d.kind==='poster'?'-A2.pdf':'-A3.pdf'),await TXPress.pdf(d,sheets)]];
  return [['01-封面.jpg',await TXPress.jpg(await TXPress.draw(d,sheets,0,1200))],
          ['02-正文.jpg',await TXPress.jpg(await TXPress.draw(d,sheets,1,1200))],
          ['03-发布文案.txt',new TextEncoder().encode(caption(d))]];
 }
 function start(blob,name){
  const el=document.createElement('a');
  const url=URL.createObjectURL(blob);
  el.href=url;el.download=name;document.body.append(el);el.click();el.remove();
  setTimeout(()=>URL.revokeObjectURL(url),30000)
 }
 async function output(list,menu,files,emit){
  const all=[];let bytes=0;
  if(list.length>30)throw Error('为避免占用过多内存，每次请导出 30 份以内。');
  for(let i=0;i<list.length;i++){
   const d=list[i];emit('正在制作 '+(i+1)+' / '+list.length+'　'+d.name);
   const docs=await assets(d,menu,files);
   for(const [name,data] of docs){
    bytes+=data.length;
    if(bytes>100000000)throw Error('导出文件过大，请减少作品数并分批下载。');
    all.push([(list.length>1?String(i+1).padStart(2,'0')+'-'+safe(d.name)+'/':'')+name,data]);
   }
  }
  if(all.length===1)start(new Blob([all[0][1]],{type:'application/pdf'}),all[0][0]);
  else start(TXArchive(all),list.length===1?safe(list[0].name)+'.zip':'门店图文-'+list.length+'份.zip');
  return all.length;
 }
 return {output,caption,paths,fileUrl,safe,start};
})();
