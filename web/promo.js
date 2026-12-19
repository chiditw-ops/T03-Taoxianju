'use strict';
(()=>{
 shell('20','门店图文');
 const $=s=>document.querySelector(s), $$=s=>Array.from(document.querySelectorAll(s));
 const I=(name,size=18)=>icon(name,size);
 const K={poster:'门店海报',menu:'实时菜单',note:'社交图文'};
 const desc=d=>d.kind==='note'?'1200 × 1600 px · 双图':d.kind==='poster'?'A2 海报 · 竖版':d.original?'A3 菜单 · 印刷稿':'A3 菜单 · 实时价格';
 const call=(op,b={})=>api('/api/promo/'+op,b);
 const token=()=>Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-');
 const ref=d=>({id:d.id,rev:d.rev});
 const sel=new Set();
 const importedAI=new Set();
 const protectedAI=key=>TXPress.sample.includes(key)||importedAI.has(key)||menu.some(m=>m.photo===key&&m.aiPhoto)||cards.some(c=>c.photo===key&&c.protectedAI);
 const dialog=$('#pm-window'), ask=$('#pm-ask'), create=$('#pm-create'), grid=$('#pm-grid');
 let cards=[],menu=[],files=[],tab='all',batch=false,page=1,loadId=0,busy=false,preview=0,drawID=0;
 let draft=null,previous='',editing=false,focused=false,dirty=false,stamp='',confirmed=null;
 function notice(text,bad=false){
   const f=dialog.open?$('#pm-feedback'):$('#pm-status');
   if(!f)return;
   f.classList.toggle('pm-error',bad);f.hidden=!text;f.textContent=text;
 }
 const label=(action,name,ico)=>`<button data-action="${action}" class="pm-icon" title="${esc(name)}" aria-label="${esc(name)}">${I(ico)}</button>`;
 function active(){
   const q=$('#pm-search').value.trim().toLowerCase();
   const rows=cards.filter(d=>tab==='deleted'?d.deleted:!d.deleted&&(tab==='all'||d.kind===tab)).filter(d=>(d.name+' '+d.title+' '+d.postTitle).toLowerCase().includes(q));
   const mode=$('#pm-sort').value;
   return rows.sort((a,b)=>mode==='recent'?b.updated.localeCompare(a.updated)||(a.rev===1&&b.rev===1&&a.source&&b.source?a.id-b.id:b.id-a.id):mode==='abc'?a.name.localeCompare(b.name,'zh'):mode==='new'?b.id-a.id:a.id-b.id);
 }
 function cardHTML(d){
   const name=esc(d.name), risk=!d.deleted&&review(d,menu).problems.length;
   return `<article class="pm-card" data-id="${d.id}" data-kind="${d.kind}">
    <button class="pm-art" data-action="${batch?'check':'view'}" aria-label="${batch?'选择':'预览'}${name}">
     <span class="pm-picture"></span>
     <span class="pm-type">${d.kind==='note'?'双图':d.kind==='menu'?'A3':'A2'}</span>
     <span class="pm-hover">${I('eye')} 预览</span>
     <span class="pm-tick">${I('check',16)}</span>
    </button>
    <div class="pm-caption"><strong title="${name}">${name}</strong>
    <div>${desc(d)}<span>${d.deleted?'已删除':d.original?'预置':d.updated.slice(5,10).replace('-','/')}</span></div>${risk?'<small class="pm-alert">价格或供应有变</small>':''}</div>
    ${batch?'':`<div class="pm-card-actions">${d.deleted?`<button class="pm-link" data-action="restore">${I('restore')}恢复</button><button class="pm-danger-link" data-action="purge">彻底删除</button>`:`<button class="pm-link" data-action="edit">${I('edit',16)}编辑</button><div>${label('copy','复制作品','copy')}${label('download','下载作品','download')}${label('trash','删除作品','trash')}</div>`}</div>`}
   </article>`;
 }
 function updateBatch(){
   const ids=active().map(d=>d.id), all=ids.length&&ids.every(id=>sel.has(id));
   for(const el of $$('.pm-card')){
    el.classList.toggle('pm-selected',sel.has(+el.dataset.id));
    if(batch)el.querySelector('.pm-art').setAttribute('aria-pressed',String(sel.has(+el.dataset.id)))
   }
   const box=$('#pm-batch');box.hidden=!batch;grid.classList.toggle('pm-batching',batch);
   $('#pm-manage').textContent=batch?'退出批量':'批量管理';
   if(!batch)return;
   box.innerHTML=`<div><button data-action="all">${all?'取消全选':'全选筛选结果'}</button><span>已选 ${sel.size} 份</span></div>
    <div>${tab==='deleted'?`<button data-action="restore">${I('restore')}恢复</button><button class="pm-danger-link" data-action="purge">彻底删除</button>`:`<button data-action="download">${I('download')}打包下载</button><button class="pm-danger-link" data-action="trash">${I('trash')}删除</button>`}</div>`;
   box.querySelectorAll('button:not([data-action="all"])').forEach(el=>el.disabled=!sel.size||busy)
 }
 async function thumb(d,el){
   const sheets=TXPress.pages(d,menu);
   try{
    const img=await TXPress.draw(d,sheets,0,480);img.setAttribute('aria-label',d.name);
    if(el.isConnected)el.replaceChildren(img);
   }catch{if(el.isConnected)el.textContent='配图未加载，点击编辑换图'}
 }
 function paint(){
   const tabs={all:'全部作品',poster:'海报',menu:'菜单',note:'图文',deleted:'回收站'};
   $('#pm-tabs').innerHTML=Object.entries(tabs).map(([key,title])=>`<button data-tab="${key}" aria-pressed="${key===tab}">${key==='deleted'?I('trash',16):''}${title} <span>${cards.filter(d=>key==='deleted'?d.deleted:!d.deleted&&(key==='all'||key===d.kind)).length}</span></button>`).join('');
   const matching=active(), visible=matching.slice(0,12*page);
   grid.innerHTML=visible.map(cardHTML).join('')||`<div class="pm-empty">${I(tab==='deleted'?'trash':'image',36)}<h2>${$('#pm-search').value?'未找到相关作品':tab==='deleted'?'回收站为空':'还没有作品'}</h2><p>${tab==='deleted'?'删除的作品会保留在这里，直到你确认彻底删除。':'换个关键词，或新建一份设计。'}</p></div>`;
   grid.querySelectorAll('.pm-picture').forEach((el,i)=>thumb(visible[i],el));
   $('#pm-more').innerHTML=visible.length<matching.length?`<button class="btn" data-action="more">查看更多（${matching.length-visible.length}）</button>`:'';
   updateBatch();
   warn()
 }
// 快照与印刷原稿对应，以分为单位计算，保留原始作品。
const baseline = {'鱼籽炸酱面':1800,'热干面':600,'牛肉拌面':2200,'鲜肉小馄饨':1200,'卤蛋':200,'豆浆':300,'酸梅汤':500};
const matches = [[],[0],[0],[0,1,2,3,4,5,6],[0],[0],[0,1],[0,5,6],[1,4,5,3],[0,2,5,6]];
function review(d, rows){
  const originals=Object.keys(baseline), idx=d.original?Number(d.source):0, live=d.kind==='menu'&&!idx;
  const text=[d.title,d.subtitle,d.body,d.postTitle,d.text].join(' ');
  const names=idx&&matches[idx]?matches[idx].map(k=>originals[k]):live?[]:[...new Set([...originals,...rows.map(r=>r.name)])].filter(n=>n&&text.includes(n));
  const lookup=new Map(rows.map(r=>[r.name,r])), problems=[], sums=[];
  const yuan=f=>'¥'+Number((f/100).toFixed(2));
  for(const name of names){
    const row=lookup.get(name);
    if(!row){problems.push(name+'已下架或改名');continue}
    if(row.sold)problems.push(name+'已售罄');
    const listed=new Set();
    if(idx&&matches[idx]){
      // 前两组图文只讲吃法，没有标价，核对供应即可。
      if(idx!==4&&idx!==5)listed.add(baseline[name]);
    }else{
      if(d.title===name||names.length===1){
        const price=String(d.price||'').match(/^\s*[¥￥]?\s*(\d+(?:\.\d{1,2})?)\s*元?(?:\s*\/\s*[^0-9]+)?\s*$/);
        if(price)listed.add(Math.round(Number(price[1])*100));
      }
      for(const part of text.split(name).slice(1)){
        const inline=part.match(/^\s*(?:[¥￥]\s*(\d+(?:\.\d{1,2})?)|(\d+(?:\.\d{1,2})?)\s*元)/);
        if(inline)listed.add(Math.round(Number(inline[1]||inline[2])*100));
      }
    }
    for(const price of listed)if(price!==row.price)problems.push(name+' '+yuan(price)+' → '+yuan(row.price));
  }
  const pairs={7:[['配豆浆',[0,5]],['配酸梅汤',[0,6]]],8:[['热干面搭配',[1,4,5]],['馄饨搭配',[3,5]]],9:[['两人合计',[0,2,5,6]]]};
  for(const [label,group] of pairs[idx]||[]){
    const items=group.map(k=>lookup.get(originals[k]));
    if(items.every(r=>r&&!r.sold)){
      const total=items.reduce((sum,r)=>sum+r.price,0);
      sums.push(label+' '+yuan(total)+(idx===9?' · 人均 '+yuan(Math.round(total/2)):''));
    }
  }
  const available=rows.filter(r=>!r.sold).length;
  const summary=live?'在售 '+available+' 款 · '+(d.showSold?'标出':'隐藏')+'售罄 '+(rows.length-available)+' 款':names.length?(idx?'核对 '+names.length+' 款菜品':'识别 '+names.length+' 款 · 文案请人工核价'):'自定义内容，请人工核价';
  return {problems,summary,sums};
}

function proof(d){
  const {summary,problems,sums}=review(d,menu);
  const ppi=d.original&&[0,87,104,293][d.source];
  const lines=[summary,...problems,...sums];
  if(ppi)lines.push('原图约 '+ppi+' ppi · '+(ppi<150?'建议远看，近看精印请换高清图或选矢量稿':'建议先打样'));
  return '<div id="pm-proof" role="status" class="'+(problems.length?'pm-risk':'')+'"><strong>'+(problems.length?'发布前请核对':'发布前核对')+'</strong>'+lines.map(s=>'<div>'+esc(s)+'</div>').join('')+'</div>';
}
function syncMenu(rows){
  if(JSON.stringify(rows)===JSON.stringify(menu))return false;
  menu=rows;paint();
  if(dialog.open&&draft){
    const panel=$('#pm-proof');
    if(panel)panel.outerHTML=proof(draft);
    if(draft.kind==='menu'&&!draft.original)renderPage();
  }
  return true;
}
 function warn(){
   const changed=menu.length!==Object.keys(baseline).length||menu.some(d=>d.sold||baseline[d.name]!==d.price);
   let msg=tab==='deleted'?'彻底删除后无法恢复。已下载的文件与随包提供的原始素材不受影响。':changed?'菜品供应或价格已变。实时菜单自动更新，预置原稿、海报和图文请在发布前核对。':'';
   $('#pm-warning').hidden=!msg;$('#pm-warning').textContent=msg;
 }
 function select(key){
   tab=key;page=1;batch=false;sel.clear();notice('');paint()
 }
 async function reload(){
  const id=++loadId;
  const [data,dishes,inventory]=await Promise.all([call('list'),api('/api/shop/menu'),fetch('/api/files').then(r=>r.ok?r.json():{files:[]})]);
  if(id!==loadId)return;
  cards=data.cards;menu=dishes.menu;files=inventory.files||[];sel.clear();paint()
 }
 async function lock(task){
   if(busy)return;
   busy=true;
   try{await task()}catch(e){notice(e.message,true);if(!dialog.open)toast(e.message)}
   finally{busy=false;updateBatch()}
 }
 function confirmBox(title,note,cta,bad=false){
   if(ask.open)return Promise.resolve(false);
   ask.innerHTML=`<h2 id="pm-ask-title">${esc(title)}</h2><p>${esc(note)}</p><form method="dialog"><button class="btn" value="cancel" autofocus>取消</button><button class="btn ${bad?'red':'primary'}" value="confirm">${esc(cta)}</button></form>`;
   ask.returnValue='';ask.showModal();
   return new Promise(resolve=>ask.addEventListener('close',()=>resolve(ask.returnValue==='confirm'),{once:true}))
 }
 async function modify(action,rows){
   const n=rows.length, name=n===1?'「'+rows[0].name+'」':n+' 份作品';
   if(!n)return;
   if(action==='trash'&&!await confirmBox('删除'+name+'？','作品会移至回收站，之后可恢复。已导出的文件会保留。','移入回收站',true))return;
   if(action==='purge'&&!await confirmBox('彻底删除'+name+'？','该操作不可撤销，作品的编辑内容也将被清除。','确认彻底删除',true))return;
   await lock(async()=>{
     const data=await call(action,action==='copy'?{...ref(rows[0]),token:token()}:{items:rows.map(ref),confirm:action==='purge'});
     cards=data.cards;sel.clear();batch=false;
     if(action==='copy'){page=1;$('#pm-search').value='';$('#pm-sort').value='recent'}
     paint();toast(({copy:'已另存副本',trash:'已移入回收站',restore:'已恢复至作品库',purge:'已彻底删除'})[action])
   })
 }
 async function verifyOutput(rows,mode='download'){
    const [{cards:latest},{menu:next}]=await Promise.all([call('list'),api('/api/shop/menu')]);
    if(rows.some(r=>!latest.some(n=>n.id===r.id&&!n.deleted&&n.rev===r.rev&&TXPress.marked(r)===TXPress.marked(n))))throw Error('作品或图片来源已变更，请关闭预览并刷新。');
    if(syncMenu(next)&&mode!=='archive'&&rows.some(r=>r.kind==='menu'&&!r.original))throw Error('菜单已变动，请核对更新后的价格并再次下载。');
    const risks=rows.map(r=>review(mode==='archive'?{...r,original:true}:r,next)).filter(r=>r.problems.length);
    if(!risks.length)return true;
    const reason=[...new Set(risks.flatMap(r=>r.problems))].join('，');
    if(mode==='caption')throw Error(reason+'。请先编辑文案并重新核价。');
    return confirmBox('有 '+risks.length+' 份作品需要核对',reason+'。文件将保留原内容，请勿直接印刷或发布。','仅下载存档');
 }
 async function output(rows){
  if(!rows.length)return;
  await lock(async()=>{
    if(!await verifyOutput(rows))return;
    const n=await TXExport.output(rows,menu,files,notice);
    notice('已生成 '+n+' 个文件，请查看下载。')
  })
 }
 function newDesign(kind){
   const note=kind==='note', isMenu=kind==='menu';
   const title=isMenu?'今日食单':note?'过早，吃碗面':'鱼籽炸酱面';
   return {kind,name:title,brand:'陶仙居',title,subtitle:isMenu?'堂食 · 打包':note?'一碗拌面，一杯豆浆':'先挑一筷，再拌匀',price:'',body:note?'从碗底把面挑起来，拌开酱汁，再夹几根黄瓜丝。趁热吃，口口都有酱香。':'',postTitle:note?title:'',text:note?'一口拌面，一口豆浆。今天，你想怎么过早？\n\n#武汉过早 #陶仙居':'',theme:isMenu?'cream':note?'chili':'jade',style:note?'full':'press',zoom:100,x:50,y:50,ai:true,photo:note?'lift':'hero',showSold:false}
 }
 function chooser(){
  create.innerHTML=`<div class="pm-subhead"><h2 id="pm-create-title">新建作品</h2>${label('close','关闭','close')}</div><p>选择用途，进入编辑器。</p>
   <div class="pm-kinds">${Object.entries(K).map(([key,title],i)=>`<button data-create="${key}"><span class="pm-type-thumb"></span><strong>${title}</strong><small>${['A2 竖版 · 打印 PDF','A3 竖版 · 自动排价','3∶4 双图 · 发布文案'][i]}</small></button>`).join('')}</div>`;
  create.showModal();create.querySelectorAll('[data-create]').forEach(b=>thumb(newDesign(b.dataset.create),b.querySelector('.pm-type-thumb')))
 }
 $('#pm-new').onclick=chooser;$('#pm-manage').onclick=()=>{batch=!batch;sel.clear();paint()};
 $('#pm-refresh').onclick=()=>lock(async()=>{await reload();notice('');toast('作品与菜单已刷新')});
 $('#pm-sort').onchange=paint;$('#pm-search').oninput=()=>{sel.clear();page=1;paint()};
 create.onclick=e=>{
  const el=e.target.closest('button');if(!el)return;create.close();
  if(el.dataset.create)open(newDesign(el.dataset.create),true)
 };
 $('#pm').onclick=e=>{
  if(busy||ask.open)return;
  const b=e.target.closest('button');if(!b)return;
  if(b.dataset.tab){$('#pm-search').value='';select(b.dataset.tab);return}
  const act=b.dataset.action;
  if(!act)return;
  const cardId=+b.closest('[data-id]')?.dataset.id;
  const rec=cards.find(c=>c.id===cardId);
  const rows=rec?[rec]:cards.filter(c=>sel.has(c.id));
  if(act==='check'){sel.has(cardId)?sel.delete(cardId):sel.add(cardId);updateBatch()}
  if(act==='all'){
   const ids=active().map(d=>d.id);
   if(ids.every(id=>sel.has(id)))sel.clear();else ids.forEach(id=>sel.add(id));
   updateBatch()
  }
  if(act==='more'){page++;paint()}
  if(['trash','restore','purge','copy'].includes(act))modify(act,rows);
  if(act==='view'||act==='edit')open(rec,act==='edit');
  if(act==='download')output(rows)
 };

 function input(key,name,max,rows=0){
   const val=esc(draft[key]);
   return `<label class="pm-field"><span>${name}</span>${rows?`<textarea name="${key}" rows="${rows}" maxlength="${max}">${val}</textarea>`:`<input name="${key}" maxlength="${max}" value="${val}">`}</label>`
 }
 function range(k,name,lo=0,hi=100){
   return `<label class="pm-range"><span>${name}</span><input type="range" name="${k}" min="${lo}" max="${hi}" step="1" value="${draft[k]}"></label>`
 }
 function editPanel(){
   const d=draft;
   const available=menu.filter(m=>m.photo&&m.photo!=='plain');
   const keys=[...new Set([d.photo,...TXPress.sample,...available.map(m=>m.photo)])];
   return `<div class="pm-inspect">
    ${d.source&&cards.find(c=>c.id===d.id)?.original?'<p class="pm-caution">此处按工作室版式重新排版。另存副本可同时保留原版。</p>':''}
    <h3>版式与配色</h3>
    <div class="pm-styles"><button data-style="press">${I('image',17)}留白拼版</button><button data-style="full">${I('image',17)}${d.kind==='menu'?'宽幅横图':'满版大图'}</button></div>
    <div class="pm-colors">${Object.entries(TXPress.palette).map(([k,p])=>`<button data-theme="${k}" aria-label="${p[3]}" title="${p[3]}"><i style="background:${p[0]};color:${p[1]}">${I('check',15)}</i><small>${p[3]}</small></button>`).join('')}</div>
    <h3>图片</h3>
    <div class="pm-photos">
     <button id="pm-upload" data-action="upload" title="上传自有图片" aria-label="上传图片">${I('upload',19)}<span>上传</span></button>
     <input type="file" accept="image/jpeg,image/png,image/webp" id="pm-file" hidden>
     ${keys.map((k,i)=>`<button data-photo="${esc(k)}" aria-label="选择配图 ${i+1}"><img src="${esc(TXPress.url(k))}" alt=""></button>`).join('')}
    </div>
    <label class="pm-toggle"><input name="ai" type="checkbox" aria-describedby="pm-origin">标注 AI 生成</label>
    <p class="pm-small" id="pm-origin" aria-live="polite"></p>
    <details class="pm-crop"><summary>图片缩放与位置</summary>${range('zoom','缩放',100,220)}${range('x','水平')}${range('y','垂直')}</details>
    <h3>画面文字</h3>
    ${d.kind!=='menu'?`<label class="pm-field"><span>从菜单带入菜品与售价</span><select id="pm-pick"><option value="">选择菜品（可选）</option>${menu.filter(m=>!m.sold).map(m=>`<option value="${m.id}">${esc(m.name)} · ¥${money(m.price)}</option>`).join('')}</select></label>`:
    `<label class="pm-toggle"><input name="showSold" type="checkbox" ${d.showSold?'checked':''}>包含已售罄菜品</label>
     <p class="pm-small">菜单从当前菜品库取价，按每页 9 款自动分页。<a target="_blank" rel="noopener" href="/kitchen.html#menu">管理菜品 ↗</a></p>`}
    ${input('title','主标题',28)}
    ${input('subtitle','副标题',64,2)}
    ${d.kind!=='menu'?input('price','价格或短句（可选）',18):''}
    ${input('brand','店名',16)}
    ${d.kind==='note'?input('body','正文图文字',115,4)+'<h3>发布文案</h3>'+input('postTitle','发布标题',36)+input('text','发布正文与话题',980,8):''}
    <p class="pm-small">请使用有权使用的图片，发布前核对标识、价格和库存。</p>
   </div>`
 }
 function previewPanel(){
   const d=draft, note=d.kind==='note', path=TXExport.paths(d,files);
   const oldLink=(n,label)=>path[n]&&n===0?`<button class="btn" data-action="archive">${I('download',16)}${label}</button>`:path[n]?`<a class="btn" href="${esc(TXExport.fileUrl(path[n]))}" download>${I('download',16)}${label}</a>`:'';
   if(d.deleted)return '<div class="pm-inspect"><h3>回收站</h3><p>恢复后可以继续编辑和导出。</p><button class="btn" data-action="restore">恢复作品</button></div>';
   return `<div class="pm-inspect">
    <div class="pm-detail-type">${d.kind==='note'?'社交图文':d.kind==='menu'?'门店菜单':'门店海报'}</div>
    <h2>${esc(d.name)}</h2><p class="pm-detail-spec">${desc(d)}</p>
    <p class="pm-small">${TXPress.marked(d)?'含 AI 生成标识 · 导出时保留':'已确认使用实拍原片'}${d.original||note?'':' · RGB 位图约 '+(d.kind==='poster'?'169':'188')+' ppi，照片细节受原图和裁切影响，请先打样。'}</p>
    ${proof(d)}
    ${note?`<h3>${esc(d.postTitle)}</h3><p class="pm-content">${esc(TXExport.caption(d).slice(d.postTitle.length+2))}</p>
      <button class="btn primary" data-action="caption">${I('copy',16)}复制发布文案</button><textarea id="pm-clip" readonly hidden></textarea>`:
      `<p class="pm-content">${d.original?'预置印刷稿，发布前请核对菜单与价格。':d.kind==='menu'?'本页加载门店当前菜品和价格。导出前会再次核对价格。':'保存的作品可随时再次编辑。'}<br><br>${d.kind==='poster'?'420 × 594':'297 × 420'} mm，四边各留 3 mm 出血。${d.original?'':'工作室导出为 RGB 位图 PDF。'}印刷前请向印厂核对色彩及清晰度。</p>`}
    <div class="pm-file-actions">${d.original&&!note?oldLink(0,'印刷 PDF')+oldLink(1,'可编辑 HTML 源稿'):''}
     <button class="btn" data-action="jpg">${I('download',16)}保存当前页 JPG</button></div>
    ${!d.original&&d.source&&d.kind!=='note'&&path[1]?' <details><summary>初始模板（不含本次修改）</summary><div class="pm-file-actions">'+oldLink(0,'预置印刷稿')+oldLink(1,'预置源稿')+'</div></details>':''}
   </div>`
 }
 function syncControls(){
  if(!editing)return;
  for(const [key,attr] of [['photo','photo'],['style','style'],['theme','theme']]){
   for(const b of dialog.querySelectorAll('[data-'+attr+']'))b.setAttribute('aria-pressed',String(b.dataset[attr]===draft[key]))
  }
  draft.protectedAI=protectedAI(draft.photo);
  if(TXPress.marked(draft)){draft.ai=true;delete draft.realPhoto}
  const cb=dialog.querySelector('[name="ai"]');
  cb.disabled=draft.protectedAI;cb.checked=draft.ai;
  $('#pm-origin').textContent=draft.protectedAI?'已识别为内置图或带 AI 标识的配图。标识将随文件导出。':
    draft.ai?'新上传的配图默认标注。若为自摄或经授权的实拍原片，可取消并确认。':'已确认使用实拍原片。更换配图后请重新核对。';
  for(const k of ['zoom','x','y'])dialog.querySelector('[name="'+k+'"]').value=draft[k]
 }
 async function renderPage(){
   const run=++drawID;
   const pages=TXPress.pages(draft,menu), stage=$('#pm-stage'), deck=$('#pm-page');
   preview=Math.min(Math.max(0,preview),pages.length-1);
   deck.innerHTML=`<button data-action="prev" aria-label="上一页" ${preview===0?'disabled':''}>‹</button><span>${draft.kind==='note'?(preview?'正文图':'封面')+' · ':''}${preview+1} / ${pages.length}</span><button data-action="next" aria-label="下一页" ${preview===pages.length-1?'disabled':''}>›</button>`;
   try{
     const image=await TXPress.draw(draft,pages,preview,focused?1600:930);
     if(run!==drawID||!dialog.open)return;
     stage.replaceChildren(image);
     stage.setAttribute('aria-label',focused?'缩小预览':'放大预览');
     image.setAttribute('aria-label','作品画面')
   }catch(e){if(run===drawID)stage.textContent=e.message}
 }
 function open(d,edit=false){
   editing=edit;draft={...d};focused=false;preview=0;dirty=false;
   if(editing){draft.original=false;draft.protectedAI=protectedAI(draft.photo)}
   previous=JSON.stringify(draft);stamp=token();
   dialog.innerHTML=`<div class="pm-modal-head">
    <div>${label('close','关闭','close')}<h2 id="pm-head">${editing?draft.id?'编辑作品':'新建作品':'作品预览'}</h2>
    ${editing?`<input name="name" aria-label="作品名称" placeholder="作品名称" maxlength="32" value="${esc(draft.name)}">`:''}</div>
    <div class="pm-action-row">${draft.deleted?'':editing?`${draft.id?'<button class="btn" data-action="saveAs">另存副本</button>':''}<button class="btn primary" data-action="save">保存作品</button>`:`<button class="btn" data-action="edit">${I('edit',16)}编辑</button><button class="btn primary" data-action="download">${I('download',16)}${d.kind==='note'||d.original?'打包下载':'下载 PDF'}</button>`}</div>
   </div>
   <div id="pm-feedback" role="status" hidden></div>
   <div class="pm-workspace"><section class="pm-sheet">
    <div class="pm-sheet-top"><span>${esc(desc(draft))}</span><button data-action="zoom" id="pm-zoom">放大</button></div>
    <div id="pm-viewport"><button data-action="zoom" id="pm-stage" aria-label="放大预览"></button></div><div id="pm-page"></div>
   </section>${editing?editPanel():previewPanel()}</div>`;
   if(!dialog.open)dialog.showModal();syncControls();renderPage();
   if(editing&&!draft.id){
    const field=dialog.querySelector('[name="name"]');
    if(innerWidth>760){field.focus();field.select()}
   }
 }
 async function closeDialog(){
   if(busy)return;
   if(editing&&previous!==JSON.stringify(draft)&&!await confirmBox('放弃这次编辑？','未保存的更改会丢失。','放弃更改',true))return;
   dialog.close()
 }
 dialog.addEventListener('cancel',e=>{e.preventDefault();closeDialog()});
 dialog.addEventListener('close',()=>{drawID++;draft=null;dialog.replaceChildren()});
 async function save(asCopy){
  await lock(async()=>{
   const d={...draft};if(asCopy&&cards.find(x=>x.id===d.id)?.name===d.name)d.name=d.name.slice(0,28)+' · 副本';
   const op=d.id&&!asCopy?'save':'create';
   if(d.kind==='menu'&&!TXPress.pages(d,menu)[0].lines.length)throw Error('当前没有可展示的菜品，请检查供应情况。');
   notice('正在保存…');
   const res=await call(op,{...ref(d),data:d,token:stamp});
   cards=res.cards;
   dialog.close();$('#pm-search').value='';$('#pm-sort').value='recent';select(tab===d.kind?tab:'all');
   toast('已保存「'+d.name+'」');window.scrollTo({top:0,behavior:'smooth'})
  })
 }
 function switchPhoto(key){
   draft.photo=key;draft.ai=true;delete draft.realPhoto;draft.zoom=100;draft.x=50;draft.y=50;
   if(!dialog.querySelector('[data-photo="'+key+'"]')){
    const btn=document.createElement('button');btn.dataset.photo=key;btn.setAttribute('aria-label','已上传图片');
    const img=new Image();img.src=TXPress.url(key);img.alt='';btn.append(img);$('#pm-file').after(btn)
   }
   syncControls();renderPage()
 }
 async function upload(file){
   if(!file)return;
   await lock(async()=>{
    notice('正在处理配图…');const info=await uploadImage(file,true);
    if(info.knownAI)importedAI.add(info.key);
    switchPhoto(info.key);notice(draft.protectedAI?'已识别 AI 配图，标识已锁定。':'已更换图片，默认保留 AI 标识。实拍原片请在图片下方确认。')
   })
 }
 dialog.oninput=async e=>{
  const el=e.target,k=el.name;
  if(!editing||!k)return;
  if(k==='ai'){
   const key=draft.photo;
   if(!el.checked&&!protectedAI(key)){
    el.checked=true;
    const ok=await confirmBox('确认使用实拍原片？','仅限自摄或经授权的实拍照片。若使用了 AI 生成或合成画面，请保留标识。','确认是实拍原片');
    if(!ok||!dialog.open||draft?.photo!==key||protectedAI(key))return;
    draft.realPhoto=key;draft.ai=false;
    if(draft.kind==='note'){
     draft.text=draft.text.replace(/\s*配图为 AI 生成，菜品(?:以门店实际出品|及价格以门店当日|以实际出品)为准。$/,'');
     dialog.querySelector('[name="text"]').value=draft.text;
    }
   }else{draft.ai=true;delete draft.realPhoto}
   syncControls();renderPage();return
  }
  draft[k]=el.type==='checkbox'?el.checked:el.type==='range'?+el.value:el.value;
  if(k==='body')preview=1;
  if(k==='title'||k==='subtitle')preview=0;
  if(!['text','postTitle','name'].includes(k))renderPage()
 };
 dialog.onchange=e=>{
   if(e.target.id==='pm-file'){const file=e.target.files[0];e.target.value='';upload(file)}
   if(e.target.id==='pm-pick'&&e.target.value){
    const d=menu.find(m=>m.id===+e.target.value);
    if(!d)return;
    for(const [k,s] of Object.entries({title:d.name,subtitle:d.note||'',price:'¥ '+money(d.price)})){
     const field=dialog.querySelector('[name="'+k+'"]');field.value=String(s).slice(0,field.maxLength);draft[k]=field.value
    }
    preview=0;
    if(d.photo&&d.photo!=='plain')switchPhoto(d.photo);else renderPage()
   }
 };
 dialog.ondragover=e=>{if(editing)e.preventDefault()};
 dialog.ondrop=e=>{e.preventDefault();if(editing)upload(e.dataTransfer.files[0])};
 dialog.onclick=async e=>{
  const btn=e.target.closest('button');if(!btn||busy)return;
  const {action:a,style,theme,photo}=btn.dataset;
  if(style||theme){
    if(style)draft.style=style;
    if(theme)draft.theme=theme;
    syncControls();renderPage()
  }
  if(photo)switchPhoto(photo);
  if(a==='close')closeDialog();
  if(a==='edit')open(draft,true);
  if(a==='upload')$('#pm-file').click();
  if(a==='prev'||a==='next'){preview+=a==='prev'?-1:1;renderPage()}
  if(a==='zoom'){
   focused=!focused;$('#pm-viewport').classList.toggle('pm-focus',focused);
   $('#pm-zoom').textContent=focused?'适屏':'放大';renderPage()
  }
  if(a==='save'||a==='saveAs')save(a==='saveAs');
  if(a==='download')output([draft]);
  if(a==='restore'){const d=draft;dialog.close();modify('restore',[d])}
  if(a==='jpg')lock(async()=>{
    if(!await verifyOutput([draft]))return;
    const sheets=TXPress.pages(draft,menu);
    if(!draft.original&&draft.kind==='menu'&&!sheets[0].lines?.length)throw Error('菜单为空。');
    const data=draft.original?await fetch(sheets[preview].src).then(r=>{if(!r.ok)throw Error('配图未加载');return r.blob()}):new Blob([await TXPress.jpg(await TXPress.draw(draft,sheets,preview,draft.kind==='note'?1200:2200))],{type:'image/jpeg'});
    TXExport.start(data,TXExport.safe(draft.name)+'-'+(preview+1)+'.jpg');
    notice('已生成当前页图片。')
  });
  if(a==='archive')lock(async()=>{
    if(!await verifyOutput([draft],'archive'))return;
    const path=TXExport.paths(draft,files)[0];
    const r=await fetch(TXExport.fileUrl(path));
    if(!r.ok||r.redirected)throw Error('原稿下载失败，请刷新重试。');
    TXExport.start(await r.blob(),path.split('/').pop());
  });
  if(a==='caption')lock(async()=>{
   await verifyOutput([draft],'caption');
   const text=TXExport.caption(draft);
   try{await navigator.clipboard.writeText(text);notice('已复制发布标题与正文。')}
   catch{const field=$('#pm-clip');field.hidden=false;field.value=text;field.focus();field.select();notice('请长按或按 Ctrl+C 复制已选内容。')}
  });
 };
 window.addEventListener('beforeunload',e=>{
  if(dialog.open&&editing&&JSON.stringify(draft)!==previous){e.preventDefault();e.returnValue=''}
 });
 window.addEventListener('focus',async()=>{
   if(busy)return;
   try{
    const rows=(await api('/api/shop/menu')).menu;
    if(!busy&&syncMenu(rows)){
      if(dialog.open&&draft?.kind==='menu'&&!draft.original){notice('菜品库已更新，请核对新菜单。')}
    }
   }catch(e){notice(e.message,true)}
 });
 const match=/^#notes(?:-(\d+))?$/.exec(location.hash);
 if(match)tab='note';
 $('#pm-new').innerHTML=I('plus')+'新建作品';
 $('#pm-refresh').innerHTML=I('refresh');
 $('#pm-search-wrap').insertAdjacentHTML('afterbegin',I('search',16));
 lock(async()=>{
   try{
    await reload();
    if(match&&match[1]){
     const d=cards.find(x=>x.source===3+Number(match[1])&&!x.deleted);
     if(d)open(d)
    }
   }catch(e){grid.innerHTML='<p class="pm-empty">作品未加载，请刷新重试。</p>';throw e}
 });
})();