(() => {
'use strict'
shell('19','评价回复')
const $=id=>document.getElementById(id), root=document.querySelector('.r19')
const glyph=(key,size=17)=>typeof window.icon==='function'?window.icon(key,size):''
root.querySelectorAll('[data-ico]').forEach(el=>el.innerHTML=glyph(el.dataset.ico))
const state={rows:[],scope:'store',folder:'inbox',filter:'open',page:0,
    id:null,batch:false,busy:false,ready:false,priority:true,selected:new Set(),edits:new Map(),tones:new Map(),dialog:null,signal:0}
const payload=x=>({id:x.id,rev:x.rev})
const onsite=x=>x.source==='点餐', orderNo=x=>'#'+String(x.order_id).padStart(3,'0')
const origin=x=>onsite(x)?'点餐 '+orderNo(x):'外卖导入'
const originTag=x=>'<span class="ri-origin'+(onsite(x)?'':' ri-import')+'">'+esc(origin(x))+'</span>'
const reviewText=x=>esc(x.text||'仅评分，未留言')
let changes
try{
 changes=new BroadcastChannel('tx-review-refresh')
 changes.onmessage=event=>{if(event.data===state.scope)check()}
}catch{}
async function post(op,body={}){
 const scope=state.scope
 const result=await api('/api/reviews/'+op,{scope,...body})
 // 仅通知兄弟窗口刷新。各窗口仍需用自己的店主会话读取状态。
 if(['import','move','approve','deliver','handled','reopen','undo','relabel','save'].includes(op)){
  try{changes?.postMessage(scope)}catch{}
 }
 return result
}
const done=x=>!!(x.receipt||x.handled_at), approved=x=>!!x.approved_at&&!done(x)
const editable=x=>!done(x)&&!approved(x)&&x.folder==='inbox'
const current=()=>state.rows.find(x=>x.id===state.id)
const status=x=>x.folder==='trash'?'回收站':x.folder==='archived'?'已归档':x.receipt?'已回复顾客':x.handled_at?'已处理':x.approved_at?'待外部处理':'待回复'
const tone=['自然','简短','街坊'],labels=['差评','中评','好评']
const tag=x=>'<span class="ri-tag ri-t'+labels.indexOf(x.label)+'">'+esc(x.label)+'</span>'
const stars=x=>x.stars?'<span class="ri-stars" aria-label="'+x.stars+'星">'+'★'.repeat(x.stars)+'<span>'+'★'.repeat(5-x.stars)+'</span></span>':''
const shortDate=x=>esc((x.handled_at||x.sent_at||x.created).slice(5,16))
const count=x=>x>999?'999+':x
const msg=m=>{const el=root.querySelector('dialog[open] .ri-warn'); if(el)el.textContent=m;else toast(m)}
function warn(error){msg(error?.message||'请求未完成，请重试')}
async function work(fn){
 if(state.busy)return
 state.busy=true
 root.setAttribute('aria-busy','true')
 const old=$('reply19')
 if(old)old.readOnly=true
 try{await fn()}catch(e){warn(e)}finally{state.busy=false;root.removeAttribute('aria-busy');if(old)old.readOnly=false}
}
const action=(op,text,ico='',css='ri-soft')=>'<button class="'+css+'" data-op="'+op+'">'+(ico?glyph(ico):'')+text+'</button>'
const pick=(key,on)=>' aria-pressed="'+(key===on)+'"'
const rawDraft=x=>state.edits.get(x.id)??x.reply
function openDialog(heading,content,button='',fn=null,red=false){
 $('heading').textContent=heading
 $('modal').innerHTML=content
 $('panel').querySelector('.ri-warn').textContent=''
 $('foot').innerHTML=button?'<button data-close class="btn">取消</button><button class="btn '+(red?'red':'primary')+'" id="commit">'+esc(button)+'</button>':'<button class="btn" data-close>关闭</button>'
 state.dialog=fn
 if(!$('panel').open)$('panel').showModal()
}
function closePanel(){$('panel').close();state.dialog=null}
const groups={inbox:'收件箱',archived:'已归档',trash:'回收站'}
const folderMatch=x=>x.folder===state.folder
function filtered(){
 const query=$('search').value.trim().toLowerCase(),label=$('rating').value,source=$('origin19').value
 const match=x=>state.folder!=='inbox'||state.filter==='all'||
  (state.filter==='open'&&editable(x))||(state.filter==='urgent'&&!done(x)&&x.label==='差评')||
  (state.filter==='approved'&&approved(x))||(state.filter==='done'&&done(x))
 return state.rows.filter(x=>folderMatch(x)&&match(x)&&(!label||x.label===label)&&
  (!state.issue||(state.issue.topic===x.topic&&x.created.slice(0,10)>=state.issue.since&&x.created.slice(0,10)<=state.issue.until))&&
  (!source||source===x.source)&&(origin(x)+x.topic+x.text+(x.receipt||'')).toLowerCase().includes(query)).sort((a,b)=>{
   if(state.folder==='inbox'&&state.priority){
    const rank=x=>(done(x)?4:0)+labels.indexOf(x.label)
    if(rank(a)!==rank(b))return rank(a)-rank(b)
   }
   return (b.handled_at||b.sent_at||b.created).localeCompare(a.handled_at||a.sent_at||a.created)||b.id-a.id
  })
}
function clearBatch(){state.batch=false;state.selected.clear()}
function reset(){state.page=0;$('rating').value='';$('origin19').value='';$('search').value='';clearBatch();mobile(false)}
function go(filter='open',id=null,folder='inbox',detail=false,issue=null){
 state.issue=issue
 state.filter=filter;state.folder=folder;state.id=id;reset()
 if(id)state.page=Math.max(0,Math.floor(filtered().findIndex(x=>x.id===id)/20))
 render(true);if(detail&&id)mobile(true)
}
function mobile(open){
 document.querySelector('.ri-work').classList.toggle('ri-detail',open)
 if(open)requestAnimationFrame(()=>{
  if(getComputedStyle(root.querySelector('.ri-main')).display==='none')$('editor').scrollIntoView({block:'start'})
 })
}
function alertMessage(text=''){
 $('alert19').hidden=!text
 $('alert19').innerHTML=text?'<button data-op="reload">'+glyph('bell')+'<span>'+esc(text)+'</span> 刷新查看</button>':''
}
function summary(){
 $('ri-target').hidden=!state.issue
 if(state.issue)$('ri-target').innerHTML='<strong>'+esc(state.issue.topic)+' · 近 7 天待跟进</strong><span>'+esc(state.issue.action)+'</span>'+action('release','清除筛选','x')
 const inbox=state.rows.filter(x=>x.folder==='inbox'),neg=inbox.filter(x=>!done(x)&&x.label==='差评').length
 const distributions=labels.map(l=>inbox.filter(x=>x.label===l).length)
 const stats=[['open','待回复',inbox.filter(editable).length,'message'],['urgent','差评待跟进',neg,'bell'],
   ['approved','待外部处理',inbox.filter(approved).length,'clock'],['done','已处理',inbox.filter(done).length,'check']]
 $('indicators').innerHTML=stats.map(([id,t,n,key])=>'<button data-filter="'+id+'" class="ri-metric ri-'+id+'"'+pick(id,state.folder==='inbox'?state.filter:'')+'><i>'+glyph(key,20)+'</i><span>'+t+'<b>'+n+'</b></span></button>').join('')+
  '<button class="ri-distribution" data-filter="all"'+pick('all',state.folder==='inbox'?state.filter:'')+'><span>全部评价 <b>'+inbox.length+'</b></span><span class="ri-bars">'+distributions.map((v,i)=>'<i class="ri-t'+i+'" style="flex:'+v+'"></i>').reverse().join('')+'</span><small>'+distributions.map((v,i)=>labels[i]+' '+v).reverse().join('　')+'</small></button>'
 $('tabs').innerHTML=Object.keys(groups).map(k=>'<button data-folder="'+k+'"'+pick(k,state.folder)+'>'+groups[k]+' <span>'+count(state.rows.filter(x=>x.folder===k).length)+'</span></button>').join('')
 $('explain').textContent='点餐评价经店主确认后回复到对应订单。外卖评价需到原平台发布。'
}
function batchBar(arr){
 const n=state.selected.size,rows=arr.filter(x=>state.selected.has(x.id))
 const eligible=rows.length&&rows.every(x=>editable(x)&&!onsite(x))
 $('batch').innerHTML=state.batch?
  '<label class="ri-check"><input type="checkbox" id="all" '+(n&&n===Math.min(arr.length,200)?'checked':'')+'>已选 '+n+'</label><div class="ri-left">'+
  (n&&state.folder!=='inbox'?action('restore','恢复','restore')+(state.folder==='trash'?action('purge','永久删除','','ri-danger'):''):
   eligible?action('trash','删除','trash','ri-danger'):n&&rows.every(done)?action('archive','归档','archive'):n?'<small>可导出所选</small>':'<small>单批最多 200 条</small>')+
   action('cancelBatch','取消')+'</div>':
   '<span>共 '+arr.length+' 条</span><div class="ri-left">'+action('sort',state.priority?'差评优先':'时间倒序','','ri-faint')+
   (arr.length?action('batch','批量管理'):'')+'</div>'
}
function list(arr=filtered(),resetScroll=false){
 const pageCount=Math.max(1,Math.ceil(arr.length/20));state.page=Math.min(state.page,pageCount-1)
 const visible=arr.slice(state.page*20,(state.page+1)*20)
 if(!visible.some(x=>x.id===state.id))state.id=visible[0]?.id??null
 const empty=!state.rows.length?'还没有'+'门店评价':'没有符合条件的评价'
 $('items').innerHTML=visible.map(x=>{
  const badge=done(x)?'<em>'+status(x)+'</em>':approved(x)?'<em>待外部处理</em>':state.edits.has(x.id)?'<em>未保存</em>':''
  return '<div class="ri-item '+(x.id===state.id?'ri-on':'')+'">'+
   (state.batch?'<input aria-label="选择第 '+x.id+' 条" data-sel="'+x.id+'" type="checkbox" '+(state.selected.has(x.id)?'checked':'')+'>':'')+
   '<button data-id="'+x.id+'"'+pick(x.id,state.id)+'><span class="ri-row">'+tag(x)+'<strong>'+esc(x.topic)+'</strong>'+stars(x)+'<time>'+shortDate(x)+'</time></span><span class="ri-excerpt">'+originTag(x)+reviewText(x)+'</span>'+badge+'</button></div>'
 }).join('')||'<div class="ri-empty">'+glyph('message',28)+'<b>'+empty+'</b>'+(state.rows.length?action('clear','查看全部'):action('add','导入已有评价','upload'))+'</div>'
 if(resetScroll)$('items').scrollTop=0
 $('pages').hidden=pageCount===1
 $('pages').innerHTML='<button data-page="-1" '+(state.page===0?'disabled':'')+'>上一页</button><span>'+(state.page+1)+' / '+pageCount+'</span><button data-page="1" '+(state.page===pageCount-1?'disabled':'')+'>下一页</button>'
 batchBar(arr)
 $('export').disabled=!arr.length
}
function render(resetScroll=false){summary();list(filtered(),resetScroll);editor()}
function editor(){
 const x=current(),box=$('editor')
 if(!x){
  box.innerHTML='<div class="ri-empty ri-guide">'+glyph('message',34)+'<h2>'+(state.rows.length?'当前列表已清空':'等待顾客评价')+'</h2><p>'+(state.rows.length?'切换筛选条件或选择其他列表。':'顾客在点餐页提交后，评价会进入这里。您也可以导入外卖评价。')+'</p><div class="ri-left">'+(state.rows.length?action('clear','查看全部评价','','btn'):action('add','导入评价','upload','btn primary'))+'</div></div>'
  return
 }
 let tools=action('history','操作记录','clock')
 if(x.folder!=='inbox')tools+=action('restore','恢复','restore')+(x.folder==='trash'?action('purge','永久删除','trash','ri-danger'):'')
 else if(done(x))tools+=action('archive','归档','archive')
 else if(editable(x)&&!onsite(x))tools+=action('trash','删除','trash','ri-danger')
 const base='<div class="ri-between ri-tools"><button class="ri-back ri-soft" data-op="back">'+glyph('arrow-left')+'列表</button><small class="ri-no">#'+String(x.id).padStart(4,'0')+' · '+esc(status(x))+'</small><div class="ri-left">'+tools+'</div></div>'+
  '<div class="ri-review"><div class="ri-row">'+tag(x)+'<strong>'+esc(x.topic)+'</strong>'+stars(x)+(editable(x)?action('relabel','更正分类'):'')+'</div><blockquote>'+reviewText(x)+'</blockquote>'+
  '<small>'+originTag(x)+esc(x.created)+' 录入'+(x.original_label===x.label?'':' · 初判'+esc(x.original_label))+'</small></div>'
 let body=''
 if(x.folder==='trash')body='<div class="ri-empty">'+glyph('trash',28)+'<b>这条评价已移入回收站</b><p>恢复后可继续编辑已保存的草稿。</p>'+action('restore','恢复评价','restore','btn primary')+'</div>'
 else if(done(x)||approved(x)){
   const info=onsite(x)?'<b>已回复至订单 '+esc(orderNo(x))+'</b><p>'+esc(x.sent_at)+' · 顾客可在原下单浏览器中查看。</p>':
    x.handled_at?'<b>店主已标记外部处理完成</b><p>'+esc(x.handled_at)+' · 根据店主登记，未向外卖平台查证。</p>':
    '<b>已核准，待外部处理</b><p>复制下方已审稿，前往原平台回复。发布成功后在此标记已处理。</p>'
   body='<div class="ri-stamp">'+glyph('check',19)+'<div>'+info+'</div></div><h2>已核准的回复</h2><div class="ri-proof">'+esc(x.reply)+'</div>'
   if(approved(x))body+='<div class="ri-end">'+action('reopen','重新编辑')+action('copy','复制已审稿','copy','btn')+action('handled','标记已处理','check','btn primary')+'</div>'
   else if(x.folder==='inbox')body+='<div class="ri-end">'+(x.handled_at?action('undo','撤销处理标记'):'')+action('next','继续处理待回复','','btn primary')+'</div>'
 } else {
   const d=rawDraft(x)
   body='<div class="ri-between"><h2>回复草稿</h2><small id="state19">'+(x.reply===d?'已保存':'尚未保存')+'</small></div>'+
    '<div class="ri-between ri-tone"><div class="ri-seg">'+tone.map(t=>'<button data-tone="'+t+'"'+pick(t,state.tones.get(x.id)||'自然')+'>'+t+'</button>').join('')+'</div>'+
    '<button class="ri-soft" title="仅发送系统话术与主题，不发送评价原文" data-op="polish">'+glyph('sparkles')+'模型润色</button></div>'+
    '<div class="ri-write"><textarea aria-label="回复草稿" id="reply19" rows="4" maxlength="240" placeholder="请填写 6 至 240 字的中文回复">'+esc(d)+'</textarea><span id="counter">'+d.length+' / 240</span></div>'+
    '<p class="ri-hint">'+(x.label==='差评'?'建议先核实情况，再给出具体处理办法。':'请核对内容，避免泄露顾客信息或引导好评。')+'</p>'+
    '<div class="ri-end">'+action('save','保存草稿','','btn')+action('preview','预览回复','','btn primary')+'</div>'
 }
 box.innerHTML=base+body
 if($('reply19'))$('reply19').oninput=ev=>{
   const v=ev.target.value
   if(v===x.reply)state.edits.delete(x.id);else state.edits.set(x.id,v)
   $('state19').textContent=v===x.reply?'已保存':'尚未保存';$('counter').textContent=v.length+' / 240'
 }
}
function setRows(d){
 state.rows=d.items;state.ready=true;state.signal++
 alertMessage()
 const present=new Map(state.rows.map(x=>[x.id,x]))
 for(const id of state.edits.keys())if(present.has(id)&&!editable(present.get(id)))state.edits.delete(id)
}
async function load(scope=state.scope){
 const result=await post('list',{scope})
 setRows(result)
 clearBatch();render(true)
}
async function check(){
 if(!state.ready||state.busy||document.hidden)return
 const t=state.signal
 try{
  const a=await post('alerts')
  if(state.busy||state.signal!==t)return
  const pending=state.rows.filter(x=>x.folder==='inbox'&&!done(x))
  const delta=a.negative-pending.filter(x=>x.label==='差评').length
  const newest=pending.reduce((m,x)=>Math.max(x.id,m),0)
  const more=a.pending-pending.length
  const text=delta>0?'新增 '+delta+' 条差评，请优先处理':more>0?'收到 '+more+' 条新评价':a.newest!==newest||more||delta?'评价状态已更新':''
  if(more>0&&!pending.length&&state.folder==='inbox'&&state.filter==='open'&&!state.batch&&!state.edits.size&&!root.querySelector('dialog[open]')&&!$('search').value&&!$('rating').value&&!$('origin19').value){
   await work(()=>load())
   if(delta>0)toast('收到差评，请优先处理')
   return
  }
  alertMessage(text)
 }catch{alertMessage('暂时无法同步评价，请检查连接。')}
}
async function changeFolder(op,rows){
 const n=rows.length
 const config={
  trash:['移入回收站','已保存的草稿会保留，可随时恢复。未保存的编辑将丢失。','确认删除'],
  purge:['永久删除','此操作无法恢复，仅允许删除从未核准、从未发送的回收站记录。','确认永久删除'],
  archive:['归档评价','归档后可从「已归档」查阅或恢复，原处理记录与回执会保留。','确认归档'],
  restore:['恢复评价','将按之前的处理状态恢复到收件箱。不会重新发送回复。','确认恢复']
 }[op]
 openDialog(config[0],'<p>已选 '+n+' 条'+ '门店' +'评价。</p><p>'+config[1]+'</p>'+rows.slice(0,3).map(x=>'<div class="ri-sample">'+esc(x.text)+'</div>').join(''),config[2],async()=>{
  const d=await post('move',{action:op,entries:rows.map(payload),ack:true})
  rows.forEach(x=>{state.edits.delete(x.id);state.tones.delete(x.id)})
  setRows(d);closePanel();clearBatch();mobile(false);render(true);toast('已'+({trash:'移入回收站',purge:'永久删除',archive:'归档',restore:'恢复'})[op]+' '+d.moved+' 条')
 },op==='trash'||op==='purge')
}
function manual(op,x){
 const config={
  handled:['标记已处理','请确认已在原外卖平台完成处理。此操作只登记门店状态，不会代发回复。','确认已处理'],
  reopen:['重新编辑','将撤销本地核准，修改后需重新审核。之前已复制或发布的内容不会被撤回。','继续编辑'],
  undo:['撤销处理标记','评价将回到待外部处理，保留核准状态与操作记录。此操作不能撤回外部平台上的回复。','撤销本地标记']
 }[op]
 openDialog(config[0],'<p>'+config[1]+'</p><div class="ri-proof">'+esc(x.reply)+'</div>',config[2],async()=>{
   setRows(await post(op,{...payload(x),ack:true}));closePanel()
   go(({handled:'done',reopen:'open',undo:'approved'})[op],x.id,'inbox',true)
 })
}
async function approvedCopy(x){
 if(!approved(x))throw Error('请先核准待发送回复')
 try{await navigator.clipboard.writeText(x.reply);toast('已复制，请到原外卖平台发布')}
 catch{openDialog('复制已审稿','<p>浏览器未允许直接复制，请复制下方已核准的内容。</p><textarea readonly id="manual19" rows="5">'+esc(x.reply)+'</textarea>');$('manual19').select()}
}
function update(x,r){
 state.edits.delete(x.id);x.reply=r.reply;x.label=r.label;x.rev=r.rev
}
async function preview(x){
 const r=await post('preview',{...payload(x),reply:rawDraft(x)})
 update(x,r);editor()
 const order=onsite(x)
 const note=order?'店主确认后，回复将显示在顾客的订单 '+orderNo(x)+' 中，发送后无法撤回。':'外卖导入 · 核准后可复制，不会自动发布'
 openDialog('确认店主回复','<div class="ri-message">'+esc(note)+'</div><div class="ri-sample">'+tag(x)+' '+stars(x)+' '+reviewText(x)+'</div><h3>核准内容</h3><div class="ri-proof">'+esc(r.reply)+'</div><p>请逐字核对，移除姓名、昵称、住址等个人信息，确认没有未经核实的承诺。确认有效期为两分钟。</p>',order?'确认回复顾客':'确认核准',async()=>{
  const d=await post(order?'deliver':'approve',{...payload(x),token:r.token,reply:r.reply,approved:true})
  closePanel();setRows(d);go(order?'done':'approved',x.id,'inbox',true);toast(order?'已回复至订单 '+orderNo(x):'回复已核准，等待复制到原平台')
 })
}
function draft(x,t,model){
 const run=async()=>{
  const button=$('editor').querySelector('[data-op="polish"]')
  const prev=button?.innerHTML
  if(model&&button)button.textContent='正在润色…'
  try{
   const d=await post(model?'polish':'draft',{...payload(x),tone:t})
   if(x!==current())return
   state.tones.set(x.id,t)
   if(x.reply===d.reply)state.edits.delete(x.id);else state.edits.set(x.id,d.reply)
   closePanel();editor()
   if(model)$('state19').textContent='模型改写 · 请核对'
  }finally{if(model&&button)button.innerHTML=prev}
 }
 if(state.edits.has(x.id)||model||x.rev>1){
  openDialog(model?'模型润色':'重新生成草稿','<p>'+(model?'使用已配置的语言模型改写系统话术，仅发送预设主题、分类与草稿，不发送顾客原文或手写内容。':'将使用「'+esc(t)+'」语气生成新草稿。')+'</p><p>生成成功后会替换当前编辑框内容，原已保存的内容仍会保留到下次保存。</p>','继续',run)
 }else return run()
}
function download(name,rows){
 const field=v=>{let s=String(v??'');if(/^\s*[=+@-]/.test(s))s="'"+s;return '"'+s.replaceAll('"','""')+'"'}
 const data=rows.map(row=>row.map(field).join(',')).join('\r\n')
 const a=document.createElement('a');a.download=name+'.csv';a.href=URL.createObjectURL(new Blob(['\uFEFF'+data],{type:'text/csv;charset=utf-8'}));a.click()
 setTimeout(()=>URL.revokeObjectURL(a.href),20000)
}
function exportRows(){
 const rows=filtered().filter(x=>!state.selected.size||state.selected.has(x.id))
 if(!rows.length)return toast('当前没有可导出的记录')
 const name='门店评价'+'-'+groups[state.folder]+'-'+rows.length+'条'
 openDialog('导出评价','<p>'+esc(name)+'，按当前'+(state.selected.size?'勾选':'筛选')+'范围生成 CSV。</p><div class="ri-message">仅导出已核准的回复。评价内容使用入库时遮盖后的文本，可能仍有个人信息，请妥善保管，勿直接对外发布。</div>','导出 CSV',()=>{
  download(name,[['评价编号','来源','点餐订单号','录入时间','分类','星级','主题','评价','处理状态','已核准回复','核准时间','手动标记时间','发送回执','发送时间'],...rows.map(x=>[x.id,x.source,x.order_id,x.created,x.label,x.stars,x.topic,x.text,status(x),x.approved_at||x.receipt?x.reply:'',x.approved_at,x.handled_at,x.receipt,x.sent_at])])
  closePanel()
 })
}
function startImport(){
 $('raw').value='';$('count').textContent='';$('filename').textContent='支持 CSV、TSV、TXT，最多 200 条';$('importer').querySelector('.ri-warn').textContent=''
 $('importer').showModal()
}
async function importFile(f){
 if(!f)return
 try{
  if(f.size>500000||!/[.](csv|tsv|txt)$/i.test(f.name))throw Error('请上传小于 500 KB 的 CSV、TSV 或 TXT 文件')
  const b=await f.arrayBuffer();let t
  try{t=new TextDecoder('utf-8',{fatal:true}).decode(b)}
  catch{t=new TextDecoder('gb18030',{fatal:true}).decode(b)}
  if(t.length>80000)throw Error('每批不超过八万字，请分批导入')
  $('raw').value=t;$('raw').oninput();$('filename').textContent=f.name;$('importer').querySelector('.ri-warn').textContent=''
 }catch(e){warn(e)}
 finally{$('upload').value=''}
}
async function importBatch(){
 const d=await post('import',{raw:$('raw').value})
 $('importer').close()
 setRows(d);go('open',d.focus||null)
 const result='新增 '+d.added+' 条，跳过 '+d.skipped+' 条'+(d.negative?'，其中新增差评 '+d.negative+' 条':'')
 if(d.hidden)openDialog('重复评价', '<p>'+result+'。</p><p>已跳过的记录有 '+d.hidden+' 条位于回收站或已归档，请按需恢复。</p>')
 else toast(result)
}
function toggle(id,on){
 if(on){
  if(state.selected.size>=200){toast('单批最多 200 条');return}
  state.selected.add(id)
 }else state.selected.delete(id)
}
async function showIssues(){
 const data=await post('issues')
 const repeats=data.issues.filter(i=>i.recent>=2&&i.topic!=='整体体验').length
 const max=Math.max(1,...data.issues.map(i=>i.recent))
 const rows=data.issues.map((i,n)=>{
  const flag=i.topic==='食品情况'&&i.pending?'优先核实':i.recent>=2&&i.topic!=='整体体验'?'重复出现':''
  return '<section class="ri-task"><div class="ri-between"><strong>'+esc(i.topic)+(flag?'<em>'+flag+'</em>':'')+'</strong>'+
   (i.pending?'<button type="button" data-follow="'+n+'">跟进 '+i.pending+' 条 '+glyph('chevron-right',14)+'</button>':'<small>已全部处理</small>')+'</div>'+
   '<div class="ri-track"><i><b style="width:'+Math.round(i.recent/max*100)+'%"></b></i><small>本期 '+i.recent+' · 上期 '+i.prior+'</small></div><p>'+esc(i.action)+'</p></section>'
 }).join('')
 openDialog('差评复盘 · 近 7 天','<div class="ri-window">'+esc(data.since)+' 至 '+esc(data.until)+'　按北京时间录入日统计</div>'+
   '<div class="ri-total"><div><b>'+data.recent+'</b>本期差评</div><div><b>'+data.prior+'</b>前 7 天</div><div><b>'+data.pending+'</b>待跟进</div><div><b>'+repeats+'</b>重复主题</div></div>'+
   '<p>统计点餐和外卖导入，含归档，不含回收站。同一主题至少出现两次计入重复，未明确原因的整体体验除外。</p>'+
   '<div class="ri-tasklist">'+(rows||'<p>近 7 天暂未记录差评。</p>')+'</div>')
 $('panel').scrollTop=0
 $('modal').querySelectorAll('[data-follow]').forEach(b=>b.onclick=()=>{
  if(state.busy)return
  const selected=data.issues[Number(b.dataset.follow)]
  work(async()=>{
   const fresh=await post('list')
   closePanel();setRows(fresh)
   go('urgent',null,'inbox',false,{...selected,since:data.since,until:data.until})
   $('ri-target').scrollIntoView({block:'nearest'})
  })
 })
}
async function perform(op,b){
 if(op==='week')return showIssues()
 if(op==='release')return go('urgent')
 const x=current()
 if(op==='add')return startImport()
 if(op==='back')return mobile(false)
 if(op==='next')return go()
 if(op==='clear')return go('all')
 if(op==='reload'){await load();go(state.rows.some(x=>x.folder==='inbox'&&!done(x)&&x.label==='差评')?'urgent':'open');return}
 if(op==='sort'){state.priority=!state.priority;state.page=0;list(filtered(),true);editor();return}
 if(op==='batch'){state.batch=true;list();return}
 if(op==='cancelBatch'){clearBatch();list();return}
 if(['restore','purge','archive','trash'].includes(op)){
  const rows=b.closest('#batch')?filtered().filter(i=>state.selected.has(i.id)):[x]
  if(rows.length)await changeFolder(op,rows)
  return
 }
 if(!x)return
 if(op==='history'){
  const r=await post('history',payload(x))
  const event=(date,title)=>'<div class="ri-history"><span>'+esc(title)+'</span><small>'+esc(date)+'</small></div>'
  openDialog('操作记录','<p>评价 #'+x.id+' · 显示最近 100 次操作</p>'+r.events.map(v=>event(v.stamp,v.event)).join('')+event(x.created,origin(x)+' · '+x.original_label))
  return
 }
 if(op==='copy')return approvedCopy(x)
 if(['handled','reopen','undo'].includes(op))return manual(op,x)
 if(op==='draft'||op==='polish')return draft(x,b.dataset.tone||state.tones.get(x.id)||'自然',op==='polish')
 if(op==='relabel'){
  openDialog('更正分类','<p>当前为'+x.label+'。更正会重写并保存草稿，保留最初分类。</p><select id="newLabel" aria-label="新分类">'+labels.filter(l=>l!==x.label).map(l=>'<option>'+l+'</option>').join('')+'</select>','更正并重写',async()=>{
    const r=await post('relabel',{...payload(x),label:$('newLabel').value})
    update(x,r);state.tones.delete(x.id);closePanel();go('open',x.id,'inbox',true);toast('已更正分类并保存新草稿')
  })
  return
 }
 if(op==='preview')return preview(x)
 if(op==='save'){const d=await post('save',{...payload(x),reply:rawDraft(x)});update(x,d);render();toast('已保存，尚未核准')}
}
$('raw').oninput=()=>{$('count').textContent=$('raw').value.length+' 字'}
$('upload').onchange=e=>work(()=>importFile(e.target.files[0]))
$('zone').ondragover=e=>{e.preventDefault();$('zone').classList.add('drag')}
$('zone').ondragleave=()=>$('zone').classList.remove('drag')
$('zone').ondrop=e=>{e.preventDefault();$('zone').classList.remove('drag');work(()=>importFile(e.dataTransfer.files[0]))}
function refine(){if(state.busy)return;state.page=0;clearBatch();render(true)}
$('search').oninput=refine;$('rating').onchange=refine;$('origin19').onchange=refine
root.addEventListener('change',e=>{
 if(state.busy)return
 const el=e.target
 if(el.id==='all'){
  state.selected.clear()
  if(el.checked)filtered().slice(0,200).forEach(x=>state.selected.add(x.id))
  list()
 }else if(el.dataset.sel){toggle(Number(el.dataset.sel),el.checked);list()}
})
root.querySelectorAll('dialog').forEach(d=>d.oncancel=e=>{if(state.busy)e.preventDefault()})
root.addEventListener('click',e=>{
 const b=e.target.closest('button');if(!b||state.busy)return
 const d=b.dataset
 if('close' in d){b.closest('dialog').close();return}
 if(d.filter){go(d.filter);return}
 if(d.folder){go('all',null,d.folder);return}
 if(d.page){state.page+=Number(d.page);render(true);return}
 if(d.id){
  const id=Number(d.id)
  if(state.batch){toggle(id,!state.selected.has(id));list();return}
  state.id=id;list();editor();mobile(true);return
 }
 if(b.id==='commit'){if(state.dialog)work(state.dialog);return}
 if(b.id==='add')return startImport()
 if(b.id==='template')return download('评价导入表头',[['评价','星级']])
 if(b.id==='choose')return $('upload').click()
 if(b.id==='ingest')return work(()=>importBatch())
 if(b.id==='export')return exportRows()
 if(b.id==='refresh')return work(()=>load())
 const op=d.op||(d.tone?'draft':'');if(op)work(()=>perform(op,b))
})
window.addEventListener('beforeunload',e=>{if(state.edits.size){e.preventDefault();e.returnValue=''}})
document.addEventListener('visibilitychange',check)
setInterval(check,2000)
summary();work(()=>load())
})()
