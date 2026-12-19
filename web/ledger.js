'use strict';
shell('18','语音账本');
(() => {
const $=id=>document.getElementById('lg-'+id), yuan=v=>new Intl.NumberFormat('zh-CN',{style:'currency',currency:'CNY',minimumFractionDigits:2}).format(v/100);
const short=d=>d.slice(5).replace('-','/'), number=n=>Number(n).toLocaleString('zh-CN',{maximumFractionDigits:3});
const labels={own:'我的账本'}, moneyStr=n=>(n/100).toFixed(2);
let data=null, week=false, busy=false, recording=null, timer=0, page=0, modalAction=null, refreshRequired=false, compared=null;
const uiIcon=(name,size=17)=>typeof icon==='function'?icon(name,size):esc(({plus:'＋',edit:'改',x:'×',download:'↓',search:'⌕',trash:'删',history:'记',refresh:'↺',chevronRight:'›'})[name]||'');
document.querySelectorAll('.lg [data-ico]').forEach(i=>i.innerHTML=uiIcon(i.dataset.ico));
const form=()=>({book:'own',...($('date').value?{day:$('date').value}:{})});
const call=(action,b={})=>api('/api/ledger/'+action,{...form(),...b});
const syncHint=$('sync').querySelector('span'),syncReady=syncHint.textContent;
function notify(e){
 const error=$( $('dialog').open?'modal-error':'error');
 error.hidden=false;error.textContent=e.message||String(e);
 if($('dialog').open){$('dialog').scrollTop=0}
 else toast(error.textContent)
}
const disables=['date','add','save','parse','weather','text','wav','cancel','inventory','prev','next','history','trash','day','week','close','more','pending','skipped','reload','review'];
function disable(active){
 for(const k of disables)$(k).disabled=active;
 $('mic').disabled=busy||!data;
 $('dialog').setAttribute('aria-busy',String(active));
 $('dialog').querySelectorAll('input,select,#lg-other button,#lg-rows button').forEach(el=>el.disabled=active);
 if(!active&&data){
  $('next').disabled=data.day>=data.today;
  $('prev').disabled=data.day<='2000-01-01';
 }
}
async function task(fn){
 if(busy||recording)return;
 busy=true;$('error').hidden=$('modal-error').hidden=true;disable(true);
 try{await fn()}catch(e){
  notify(e);
  if(data){$('date').value=data.day;$('weather').value=data.weather}
  if(/已更新|刷新|已提交/.test(e.message)) refreshRequired=true;
 }finally{busy=false;disable(false)}
}
const selected=()=>week?data.weekRows:data.dayRows;
function filtered(){
 const q=$('search').value.trim().toLowerCase(),kind=$('kind').value;
 return selected().filter(r=>(kind==='all'||r.kind===kind)&&[r.name,r.memo,r.day,r.source].some(v=>(v||'').toLowerCase().includes(q)));
}
function resetFilters(){
 page=0;$('search').value='';$('kind').value='all';
}
function render(d){
 data=d;
 $('date').max=$('post-date').max=d.today;$('date').value=d.day;
 $('weather').value=d.weather;
 $('sync').hidden=d.book!=='own';
 syncHint.textContent=syncReady;
 $('pending').hidden=!d.pending;$('pending').textContent='核对旧单 ('+d.pending+')';
 $('skipped').hidden=!d.skipped;$('skipped').textContent='已手记 ('+d.skipped+')';
 $('target').textContent=short(d.target);
 $('factor').textContent='× '+(d.coeff/100).toFixed(2);
 const extra=d.prefs.extra;
 $('price-label').textContent=d.day===d.today?'按当前菜单核价':'补记请核对历史单价';
 const review=d.review;
 $('review').hidden=!review?.lines?.length;
 if(review?.lines?.length){
   const high=review.lines.filter(x=>Number(x.gap)>0).length;
   const low=review.lines.filter(x=>Number(x.gap)<0).length;
   $('review-day').textContent=short(review.day)+' 备料复盘';
   $('review-summary').textContent=high||low?'销量高于预估 '+high+' 项，低于预估 '+low+' 项':'各品项销量均与预估一致';
 }
 $('reason').textContent=d.plan.length?'近 7 天有 '+d.n+' 天可用销量。'+(d.prefs.rev?'已扣除盘点库存。':'尚未盘点，库存暂按零计。')+(extra?'额外调整 '+(extra>0?'+':'')+extra+'%。':''):'近 7 天没有可估算的在用菜品。请记录带数量的销售。';
 $('needs').innerHTML=d.needs.map(m=>'<div class="lg-stockline"><span>'+esc(m.name)+'</span><span>'+number(m.onHand)+' '+esc(m.unit)+'</span><b class="'+(!m.net?'lg-full':'')+'">'+(m.net?number(m.net)+' '+esc(m.unit):'备量充足')+'</b></div>').join('')||'<p class="lg-empty">暂无备料建议</p>';
 $('orders').disabled=!d.needs.length;
 $('details').hidden=!d.plan.length;
 $('plan').innerHTML='<p>'+short(d.since)+' — '+short(d.day)+'，仅统计在用菜品且单位可换算的销售日。日均销量乘天气系数和调整比例，向上取整。天气系数为经验值。</p>'+
  d.plan.map(p=>'<div><b>'+esc(p.name)+'</b><span>日均 '+p.mean+' → '+p.tomorrow+' '+esc(p.unit)+'</span></div>').join('')+
  '<p>配方用量 · 盘点前</p>'+d.needs.map(m=>'<small>'+esc(m.name)+' '+number(m.qty)+esc(m.unit)+'　'+esc(m.rule)+'</small>').join('');
 $('tip').textContent=d.voiceReady?'每次可说 14 秒。音频仅在店主电脑处理，不保存。':'也可直接输入文字。导入音频需本机语音模型。';
 $('ready').textContent=d.voiceReady?'离线听写就绪':'本地解析';
 $('wav').parentElement.querySelector('label').hidden=!d.voiceReady;
 $('count').textContent=d.trashCount>99?'99+':d.trashCount;$('count').hidden=!d.trashCount;
 totals();
}
function totals(){
 if(!data)return;
 const d=data, t=week?d.weekly:d.daily;
 $('day').setAttribute('aria-pressed',String(!week));$('week').setAttribute('aria-pressed',String(week));
 $('range').textContent=week?short(d.start)+' — '+short(d.end):d.day;
 $('balance').textContent=yuan(t.balance);
 $('numbers').innerHTML='<div><small>销售收入</small><b>'+yuan(t.sale)+'</b></div><div><small>采购支出</small><b>'+yuan(t.buy)+'</b></div>';
 const max=Math.max(1,...d.trend.map(x=>Math.max(x.sale,x.buy)));
 $('plot').innerHTML=d.trend.map((x,i)=>{
   const label=x.day+' 收入'+yuan(x.sale)+' 支出'+yuan(x.buy);
   return '<button class="'+(x.day===d.day?'current':'')+'" data-day="'+x.day+'" '+(x.day>d.today?'disabled':'')+' aria-label="'+label+'" title="'+label+'"><span><i style="height:'+x.sale/max*100+'%"></i><i style="height:'+x.buy/max*100+'%"></i></span>周'+'一二三四五六日'[i]+'</button>'
 }).join('');
 table();
}
function table(){
 const a=filtered(), n=Math.max(1,Math.ceil(a.length/8));
 page=Math.max(0,Math.min(n-1,page));
 $('summary').textContent=a.length+' 笔';
 $('lines').innerHTML=a.slice(page*8,page*8+8).map(r=>{
  const name=esc(r.name),sale=r.kind==='sale';
  const actions=r.order_id?'<button class="lg-link lg-vieworder" data-order="'+r.id+'" aria-label="订单详情 #'+r.order_id+'">订单详情</button>':
   '<button class="lg-mini" data-edit="'+r.id+'" title="编辑" aria-label="编辑'+name+'">'+uiIcon('edit')+'</button><button class="lg-mini danger" data-remove="'+r.id+'" title="删除" aria-label="删除'+name+'">'+uiIcon('trash')+'</button>';
  return '<div class="lg-line"><span><i class="lg-mark '+r.kind+'">'+(sale?'↙':'↗')+'</i><span><b>'+name+'</b><small>'+(week?short(r.day)+' · ':'')+(r.order_id?esc(r.source):sale?'销售':'采购')+(r.memo?' · '+esc(r.memo):'')+'</small></span></span><span class="lg-qty">'+number(r.qty)+' '+esc(r.unit)+'</span><strong class="'+r.kind+'">'+(sale?'+':'−')+yuan(r.cents)+'</strong><span>'+actions+'</span></div>'
 }).join('')||'<div class="lg-empty">'+(selected().length?'没有符合条件的流水<button class="lg-link" data-reset>清除筛选</button>':'本期还没有流水<button class="lg-link" data-create>新增一笔收支</button>')+'</div>';
 $('page').textContent=(page+1)+' / '+n;
 $('prevpage').disabled=!page;$('nextpage').disabled=page===n-1;
 $('matched').textContent='筛选结余 '+yuan(a.reduce((sum,r)=>sum+(r.kind==='sale'?r.cents:-r.cents),0));
 $('export').disabled=!a.length;
}
$('search').oninput=$('kind').onchange=()=>{if(!data)return;page=0;table()};
$('prevpage').onclick=()=>{page--;table()};
$('nextpage').onclick=()=>{page++;table()};
function modal(title,label,fn,mode='other'){
 $('modal-title').textContent=title;$('context').textContent=labels[data.book]+'　/　'+data.day;
 $('modal-error').hidden=true;
 $('confirm').hidden=mode!=='confirm';
 $('other').innerHTML='';$('other').onclick=null;$('save').className='btn primary';$('save').hidden=!label;$('save').textContent=label||'';
 $('cancel').textContent=label?'取消':'关闭';modalAction=fn;
 if(!$('dialog').open)$('dialog').showModal();$('dialog').scrollTop=0;
}
function close(){if(!busy)$('dialog').close()}
$('close').onclick=$('cancel').onclick=close;
$('dialog').oncancel=e=>{if(busy)e.preventDefault()};
$('dialog').onclose=()=>{if(refreshRequired){refreshRequired=false;reload()}};
$('save').onclick=()=>{if(modalAction)task(modalAction)};
function finished(d,message){
 $('dialog').close();render(d);toast(message);
}
const getLine=(card,k)=>card.querySelector('[name='+k+']');
function lineEntry(r={},edit=false){
 const item=document.createElement('div');item.className='lg-edit';
 const manual=!r.name;
 item.dataset.auto=manual||r.note?.includes('菜单')?'1':'0';
 item.innerHTML='<div class="lg-heading lg-wide"><small>'+esc(r.note||'按实际收付金额入账')+'</small>'+(edit?'':'<button type="button" class="lg-clear">移除此笔</button>')+'</div>'+
  '<label class="lg-category">收支<select name="kind"><option value="sale">销售</option><option value="buy" '+(r.kind==='buy'?'selected':'')+'>采购</option></select></label>'+
  '<label class="lg-dish">品项<input name="name" list="lg-products" maxlength="32" placeholder="选择菜品或输入名称" value="'+esc(r.name||'')+'"></label>'+
  '<label>数量<input name="qty" inputmode="decimal" value="'+esc(r.qty||'1')+'"></label>'+
  '<label class="lg-unit">单位<input name="unit" maxlength="4" value="'+esc(r.unit||'份')+'"></label>'+
  '<label class="lg-total">总额（元）<input name="value" inputmode="decimal" placeholder="0.00" value="'+(r.cents?moneyStr(r.cents):'')+'"></label>'+
  '<label class="lg-wide">备注<input name="memo" maxlength="80" placeholder="选填，如供应商或改账原因" value="'+esc(r.memo||'')+'"></label>';
 $('rows').append(item);
}
function editor(rows,source,old=null,issues=[]){
 const review=source==='口述'&&compared?.text===$('text').value;
 $('compare').hidden=!review;
 if(review){
   $('first').textContent='初次听写　'+compared.first;
   $('second').textContent='菜单复听　'+compared.text;
   $('verified').checked=false;
 }
 const batch=Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-');
 modal(old?'修改流水':source==='手动'?'手动记账':'核对口述明细',old?'保存修改':'确认入账',async()=>{
   if(review&&!$('verified').checked)throw Error('两次听写不同，请核对明细后勾选确认。');
   const items=[...$('rows').children].map(card=>{
    const val=k=>getLine(card,k).value.trim(), amount=val('value');
    if(!/^\d{1,7}(\.\d{1,2})?$/.test(amount))throw Error('请输入有效金额，精确到分。');
    const [whole,cents='']=amount.split('.');
    return {kind:val('kind'),name:val('name'),qty:val('qty'),unit:val('unit'),cents:Number(whole)*100+Number(cents.padEnd(2,'0')),memo:val('memo')};
   });
   if(!items.length)throw Error('请先填写至少一条明细。');
   const target=$('post-date').value;
   if(!target)throw Error('请选择入账日期。');
   const d=old?await call('edit',{id:old.id,rev:old.rev,row:items[0],target,day:target}):await call('save',{rows:items,source,batch,day:target});
   if(source==='口述'){$('text').value='';compared=null}
   if(!old||target!==old.day){week=false;resetFilters()}
   finished(d,old?'修改已保存，报表同步更新':'已记入'+labels[d.book]+' · '+items.length+' 笔');
 },'confirm');
 $('post-date').value=old?old.day:data.day;
 $('issues').textContent=issues.length?'以下内容未识别。请返回修正后再识别。\n'+issues.join('\n'):'';
 $('issues').hidden=!issues.length;$('save').hidden=!!issues.length;$('more').hidden=!!old||!!issues.length;
 $('rows').innerHTML='';
 for(const r of rows)lineEntry(r,!!old);
 if(!$('products')){
  let datalist=document.createElement('datalist');datalist.id='lg-products';$('confirm').append(datalist);
 }
 $('products').innerHTML=Object.keys(data.prices).map(k=>'<option value="'+esc(k)+'">'+yuan(data.prices[k])+'</option>').join('');
 if(!old&&source==='手动')getLine($('rows').firstElementChild,'name').focus();
}
$('add').onclick=()=>{if(data)editor([{}],'手动')};
$('more').onclick=()=>{
 if($('rows').children.length>=20)return notify(Error('每次最多增加 20 条。'));
 lineEntry();getLine($('rows').lastElementChild,'name').focus();
};
$('rows').onclick=e=>{
 if(e.target.closest('.lg-clear')){
  if($('rows').children.length>1)e.target.closest('.lg-edit').remove();
  else notify(Error('请至少保留一笔，或点击取消。'));
 }
};
$('rows').oninput=e=>{
 const card=e.target.closest('.lg-edit'), val=k=>getLine(card,k).value.trim();
 if(!card||e.target.name==='memo')return;
 const price=Object.hasOwn(data.prices,val('name'))?data.prices[val('name')]:null;
 const note=card.querySelector('small');
 if(e.target.name==='value'){card.dataset.auto='0';note.textContent='以手动确认的总额为准';return}
 if(['kind','name'].includes(e.target.name)){
  card.dataset.auto='1';getLine(card,'value').value='';
  getLine(card,'unit').value=val('kind')==='sale'?(data.units[val('name')]||'份'):'斤';
 }
 if(card.dataset.auto==='1'&&val('kind')==='sale'&&price&&/^\d{1,7}(\.\d{1,3})?$/.test(val('qty'))){
   const [n,k='']=val('qty').split('.');
   const quantity=Number(n)*1000+Number(k.padEnd(3,'0'));
   const cents=Math.floor((price*quantity+500)/1000);
   getLine(card,'value').value=moneyStr(cents);note.textContent='按当前菜单单价 '+yuan(price)+' 计算，可调整';
 }else note.textContent='请核对修改后的总额';
};
async function analyze(){
 const result=await call('parse',{text:$('text').value});
 editor(result.rows,'口述',null,result.issues);
}
$('parse').onclick=()=>task(analyze);


function brief(r){
 if(!r)return '';
 if(r.supplies)return esc(r.day+' · '+r.weather+' · 调整 '+r.extra+'% · '+(Object.entries(r.supplies).filter(([,q])=>q).map(([n,q])=>n+' '+q).join('、')||'无库存'));
 return esc(r.day+' · '+(r.kind==='sale'?'销售':'采购')+' '+r.name+' '+r.qty+r.unit+' · '+yuan(r.cents)+(r.memo?' · '+r.memo:''));
}
function orderSummary(r){
 const items=JSON.parse(r.order_items);
 return '<div class="lg-orderhead"><small>'+esc(r.day)+'　'+esc(r.memo)+'</small><strong>'+yuan(r.cents)+'</strong></div>'+
   items.map(m=>'<div class="lg-orderline"><b>'+esc(m.name)+'</b><span>'+yuan(m.price)+' × '+number(m.qty)+'</span><strong>'+yuan(m.qty*m.price)+'</strong></div>').join('');
}
async function legacy(handled){
 let rows=[];
 async function more(){
   const result=await call('legacy',{handled,before:rows.at(-1)?.order_id});
   rows=rows.concat(result.items);
   $('other').innerHTML='<p class="lg-note">'+(handled?'这些旧单已标记为手记，未重复入账。误标可移回待核对列表。':'请先核对原账。已手记的订单无需再补录，待核对期间不改变收支。')+'</p>'+
     (rows.map(r=>r.invalid?'<div class="lg-log">#'+r.order_id+' 旧单明细异常，请核查原始记录，暂不能补录。</div>':
       '<div class="lg-log">'+brief(r)+'<div class="lg-legacy-actions">'+(handled?
        '<button class="lg-link" data-action="reset" data-id="'+r.order_id+'">重新核对</button>':
        '<button class="lg-link" data-action="skip" data-id="'+r.order_id+'">已手记</button><button class="lg-link" data-action="post" data-id="'+r.order_id+'">补录收入</button>')+
     '</div></div>').join('')||'<p class="lg-empty">暂无旧单</p>')+(result.more?'<button class="lg-link" data-more>加载更多</button>':'');
 }
 modal(handled?'已手记旧单':'核对旧单','',null);
 $('other').innerHTML='<p class="lg-empty">加载中…</p>';
 $('other').onclick=e=>{
   if(busy)return;
   if(e.target.closest('[data-more]'))return task(more);
   const btn=e.target.closest('[data-action]');if(!btn)return;
   const r=rows.find(o=>o.order_id===+btn.dataset.id);if(!r)return;
   const choice=btn.dataset.action;
   const [title,action,note]={
     post:['补录订单收入','确认补录','确认原账未记录这笔收入。将按完单日记入一笔收入并计入销量。'],
     skip:['标记已手记','确认标记','保留原账，不再自动补录本单。'],
     reset:['重新核对','移回待核对','只移回待核对列表，不修改已记流水。']
   }[choice];
   modal(title,action,async()=>{
     const result=await call('reconcile',{order:r.order_id,cents:r.cents,handled,choice,confirm:true,day:r.day});
     week=false;resetFilters();
     finished(result,choice==='post'?'已补录至 '+r.day:choice==='skip'?'已标记手记，未重复入账':'已移回待核对');
   });
   $('context').textContent='我的账本　/　'+r.day;
   $('other').innerHTML=orderSummary(r)+'<p class="lg-note">'+note+'</p>';
 };
 await more();
}
$('pending').onclick=()=>task(()=>legacy(false));
$('skipped').onclick=()=>task(()=>legacy(true));
$('lines').onclick=e=>{
 const btn=e.target.closest('button');if(!btn||busy||recording)return;
 if(btn.hasAttribute('data-create'))return editor([{}],'手动');
 if(btn.hasAttribute('data-reset')){resetFilters();table();return}
 const r=selected().find(x=>x.id===Number(btn.dataset.edit||btn.dataset.remove||btn.dataset.order));if(!r)return;
 if(r.order_id){
  modal('订单详情','',null);
  $('context').textContent=labels[data.book]+'　/　'+r.source;
  $('other').innerHTML=orderSummary(r)+'<p class="lg-note">收入按原订单记录，关联的会员抵扣已扣除。该流水与订单关联，不支持单独修改或删除。</p>';
  return;
 }
 if(btn.dataset.edit)return editor([r],'编辑',r);
 modal('确认删除这笔流水？','移入回收站',async()=>{
  finished(await call('remove',{id:r.id,rev:r.rev}),'已移入回收站，可随时恢复');
 });
 $('save').className='btn red';
 $('other').innerHTML='<div class="lg-confirmtext"><strong>'+brief(r)+'</strong>这笔流水将从收支和备料计算中移除，可从回收站恢复。</div>';
};
async function history(action){
 const trash=action==='trash';
 let records=[];
 async function more(){
  const result=await call(action,records.length?{before:records.at(-1).id}:{});
  records=records.concat(result.items);
  if(!records.length){$('other').innerHTML='<p class="lg-empty">'+(trash?'回收站为空。':'本账本尚无操作记录。')+'</p>';return}
  $('other').innerHTML=records.map(r=>trash?
   '<div class="lg-log lg-heading"><span>'+brief(r)+'</span><button class="lg-link" data-restore="'+r.id+'">'+uiIcon('refresh')+'恢复</button></div>':
   '<div class="lg-log"><b>'+esc(r.action)+'　'+(r.row_id?'流水 #'+r.row_id:r.action==='盘点'?'备料计划':'')+'</b><small>'+esc(r.changed)+'　店主</small>'+
    (r.before_value&&['修改','盘点','会员抵扣','撤销会员抵扣'].includes(r.action)?'<small>之前　'+brief(r.before_value)+'</small>':'')+
    '<div>'+brief(r.after_value||r.before_value)+'</div></div>').join('')+
   (result.more?'<button class="lg-link" data-more>加载更多</button>':'');
 }
 modal(trash?'回收站':'操作记录','',null);
 $('other').innerHTML='<p class="lg-empty">加载中…</p>';
 $('other').onclick=e=>{
  if(!trash&&!e.target.closest('[data-more]'))return;
  if(e.target.closest('[data-more]'))return task(more);
  const btn=e.target.closest('[data-restore]');if(!btn)return;
  const r=records.find(x=>x.id===Number(btn.dataset.restore));
  if(!r)return;
  task(async()=>{
   const d=await call('restore',{id:r.id,rev:r.rev,day:r.day});
   week=false;resetFilters();finished(d,'已恢复至 '+d.day);
  });
 };
 await more()
}
$('history').onclick=()=>task(()=>history('history'));
$('trash').onclick=()=>task(()=>history('trash'));
$('review').onclick=()=>{
 const r=data?.review;
 if(!r?.lines?.length||busy||recording)return;
 modal('备料复盘','',null);
 $('context').textContent='我的账本　/　'+r.day;
 const factor=(r.coeff/100).toFixed(2), adjustment=(r.extra>0?'+':'')+r.extra+'%';
 const high=r.lines.filter(x=>Number(x.gap)>0).length;
 const low=r.lines.filter(x=>Number(x.gap)<0).length;
 const rows=r.lines.map(x=>{
   const gap=Number(x.gap);
   return '<tr><th scope="row">'+esc(x.name)+'<small>'+esc(x.unit)+'</small></th><td>'+number(x.estimate)+'</td><td>'+number(x.actual)+'</td>'+
   '<td class="'+(gap>0?'over':gap<0?'under':'')+'">'+(gap>0?'+':'')+number(gap)+'</td></tr>';
 }).join('');
 $('other').innerHTML='<section class="lg-gap"><div class="lg-ribbon">'+
   '<span>销量高于预估<b>'+high+' 项</b></span><span>低于预估<b>'+low+' 项</b></span><span>符合预估<b>'+(r.lines.length-high-low)+' 项</b></span></div>'+
   '<p class="lg-note">按 '+short(r.since)+' 至 '+short(r.through)+' 的 '+r.n+' 天可用销量回算。'+
   (r.configured?'已设':'默认')+esc(r.weather)+' × '+factor+'，额外调整 '+adjustment+'。</p>'+
   '<table aria-label="销量与回算预估"><thead><tr><th>品项</th><th>预估</th><th>实售</th><th>差额</th></tr></thead><tbody>'+rows+'</tbody></table>'+
   '<p class="lg-note">差额是实售量减去预估量。回算采用当前菜单和账本，未计入库存。请结合当天售罄、剩余和漏记情况，再调整明天的备料。</p></section>';
};
$('inventory').onclick=()=>{
 if(!data)return;
 const d=data;
 modal('盘点库存与调整备料','保存盘点',async()=>{
  const supplies={...d.prefs.supplies};
  $('other').querySelectorAll('[data-stock]').forEach((el)=>{
    if(!/^\d{1,10}$/.test(el.value.trim())||Number(el.value)>1000000000)throw Error('请按标注单位填写 0 至 10 亿的整数。');
    supplies[d.needs[Number(el.dataset.stock)].code]=Number(el.value);
  });
  const extra=$('extra').value.trim();
  if(!/^-?\d{1,3}$/.test(extra)||Number(extra)<-50||Number(extra)>100)throw Error('调整幅度请填写 −50 至 100 的整数。');
  const report=await call('stock',{supplies,weather:$('forecast').value,rev:d.prefs.rev,extra:Number(extra)});
  finished(report,'盘点已保存，备料清单已更新');
 });
 $('other').innerHTML='<div class="lg-stockedit"><p class="lg-note">按 '+d.day+' 收市时的可用余量抵扣 '+d.target+' 备料。只为这一天保存盘点数据。</p>'+
  '<label>预计天气<select id="lg-forecast">'+$('weather').innerHTML+'</select></label>'+
  '<label>额外调整（%）<input id="lg-extra" inputmode="text" value="'+d.prefs.extra+'"></label>'+
  '<p class="lg-note">可在天气预估的基础上调整 −50% 至 +100%。例如填 10，预计多备一成。</p><h3>现有库存</h3>'+
  (d.needs.map((m,i)=>'<label>'+esc(m.name)+'（'+esc(m.unit)+'）<input inputmode="numeric" data-stock="'+i+'" value="'+m.onHand+'"><small>当前估算 '+number(m.qty)+' '+esc(m.unit)+'，保存后重算</small></label>').join('')||'<p>尚无对应菜品销量。可先保存天气和备料调整。</p>')+'</div><button class="lg-link" id="lg-zero">本次库存全部填 0</button>';
 $('forecast').value=d.weather;
 $('zero').onclick=()=>$('other').querySelectorAll('[data-stock]').forEach(el=>el.value='0');
};
$('day').onclick=()=>{week=false;page=0;totals()};
$('week').onclick=()=>{week=true;page=0;totals()};
const reload=()=>task(async()=>render(await call('report')));
$('reload').onclick=reload;
let checking=false;
const available=()=>!document.hidden&&!busy&&!recording&&!$('dialog').open&&data?.book==='own'&&
 !document.activeElement?.matches('#lg-text,#lg-date');
async function sync(){
 if(checking||!available())return;
 const prior=data;
 checking=true;
 try{
  const state=await call('changes');
  if(!available()||prior!==data)return;
  syncHint.textContent=syncReady;
  if(state.today!==prior.today&&prior.day===prior.today&&!$('text').value.trim()){
   $('date').max=state.today;$('date').value=state.today;
  }else if(state.version===prior.version&&state.today===prior.today)return;
  await reload();
 }catch{
  if(available())syncHint.textContent='暂未同步到最新流水，请检查网络后刷新账本。';
 }finally{checking=false}
}
setInterval(sync,3000);
document.addEventListener('visibilitychange',sync);
window.addEventListener('focus',sync);
function change(){
 if(!data)return reload();
 if($('text').value.trim()&&!confirm('切换后会丢弃未保存的草稿，继续吗？')){$('date').value=data.day;return}
 if(!$('date').value)$('date').value=data.today;
 $('text').value='';week=false;resetFilters();reload();
}
$('plot').onclick=e=>{const btn=e.target.closest('[data-day]');if(!btn||busy||recording)return;$('date').value=btn.dataset.day;change()};
$('prev').onclick=()=>{$('date').stepDown();change()};
$('next').onclick=()=>{$('date').stepUp();change()};
$('date').onchange=change;
$('weather').onchange=()=>task(async()=>{
 const weather=$('weather').value;
 const {rev,supplies,extra}=data.prefs;
 render(await call('stock',{weather,rev,supplies,extra}));
});
function exportCSV(name,rows){
 const quote=v=>'"'+String(v).replace(/^\s*[=+\-@]/,"'$&").replaceAll('"','""')+'"';
 const csv=rows.map(r=>r.map(quote).join(',')).join('\r\n');
 const a=document.createElement('a');a.href=URL.createObjectURL(new Blob(['\ufeff'+csv],{type:'text/csv;charset=utf-8'}));a.download=labels[data.book]+'-'+name+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000);
}
$('export').onclick=()=>{
 if(!data)return;
 exportCSV((week?'周报':'日报')+'-'+data.day+($('search').value||$('kind').value!=='all'?'-筛选':''),
 [['流水编号','日期','收支','品项','数量','单位','总额（元）','备注','录入方式'],...filtered().map(r=>[r.id,r.day,r.kind==='sale'?'销售':'采购',r.name,r.qty,r.unit,moneyStr(r.cents),r.memo,r.source])]);
};
$('orders').onclick=()=>{
 if(!data)return;
 exportCSV('备料单-'+data.target,[['备料日期','预计天气','食材或成品','单位','预计总量','库存','净需准备','配方依据','销量起日','销量止日','有效天数','天气系数','额外调整百分比'],...data.needs.map(m=>[data.target,data.weather,m.name,m.unit,m.qty,m.onHand,m.net,m.rule,data.since,data.day,data.n,(data.coeff/100).toFixed(2),data.prefs.extra])]);
};
function micState(live){
 $('mic').setAttribute('aria-pressed',String(live));
 $('voice').textContent=live?'完成录音':'点击说话';
 $('mic').parentElement.classList.toggle('listening',live);
 disable(live);
 if(!live){clearTimeout(timer);recording=null}
}
async function speech(samples,rate){
 if(samples.length<rate*.25||samples.length>rate*15)throw Error('请使用 1 到 14 秒的短句。');
 $('tip').textContent='离线识别中，请稍候…';
 const pcm=new Int16Array(Math.floor(samples.length*16000/rate));
 for(let i=0;i<pcm.length;i++){
  const x=i*rate/16000, j=Math.floor(x), a=samples[j], b=samples[j+1]??a;
  pcm[i]=Math.max(-32768,Math.min(32767,Math.round((a+(x-j)*(b-a))*32768)));
 }
 const bytes=new Uint8Array(pcm.buffer);
 let str='';for(let i=0;i<bytes.length;i+=8192)str+=String.fromCharCode(...bytes.subarray(i,i+8192));
 try{const result=await call('voice',{pcm:btoa(str)});compared=result.first?result:null;$('text').value=result.text;await analyze()}
 finally{$('tip').textContent='本地识别完成后，请核对品项、数量和总额。音频未保存。'}
}
$('wav').onchange=()=>{
 const file=$('wav').files[0];$('wav').value='';
 if(!file||busy||recording)return;
 task(async()=>{
  if(file.size>5000000)throw Error('文件太大，请选择 5 MB 内的短音频。');
  const ctx=new AudioContext();
  try{const buffer=await ctx.decodeAudioData(await file.arrayBuffer());await speech(buffer.getChannelData(0),buffer.sampleRate)}
  finally{await ctx.close()}
 });
};
$('mic').onclick=async()=>{
 if(busy)return;
 if(recording){recording();return}
 if(!data?.voiceReady){
  const SR=window.SpeechRecognition||window.webkitSpeechRecognition;
  if(!SR||!('processLocally' in SR.prototype)){notify(Error('请配置主机离线语音，或点文本框使用输入法的离线语音。'));return}
  const recognizer=new SR();recognizer.lang='zh-CN';recognizer.processLocally=true;
  recognizer.onerror=()=>notify(Error('本机未启用中文离线识别，请改用离线输入法。'));
  recognizer.onend=()=>micState(false);
  recognizer.onresult=e=>{micState(false);$('text').value=e.results[0][0].transcript;task(analyze)};
  try{recognizer.start();recording=()=>recognizer.stop();micState(true)}catch(e){notify(e);micState(false)}
  return;
 }
 if(!navigator.mediaDevices?.getUserMedia){notify(Error('浏览器录音需要本机 localhost 或 HTTPS。也可导入短音频或用输入法离线听写。'));return}
 let ctx,stream,src,node;
 const cleanup=()=>{stream?.getTracks().forEach(t=>t.stop());node?.disconnect();src?.disconnect();if(ctx)ctx.close()};
 try{
  $('mic').disabled=true;ctx=new AudioContext();await ctx.resume();
  stream=await navigator.mediaDevices.getUserMedia({audio:{channelCount:1,noiseSuppression:true}});
  src=ctx.createMediaStreamSource(stream);node=ctx.createScriptProcessor(2048,1,1);
  const chunks=[];let total=0;
  node.onaudioprocess=e=>{const chunk=e.inputBuffer.getChannelData(0).slice();chunks.push(chunk);total+=chunk.length};
  src.connect(node);node.connect(ctx.destination);
  recording=()=>{
   const samples=new Float32Array(total);let pos=0;
   for(const c of chunks){samples.set(c,pos);pos+=c.length}
   const rate=ctx.sampleRate;cleanup();micState(false);task(()=>speech(samples,rate));
  };
  micState(true);$('tip').textContent='正在听，请说出品项与数量。说完点击「完成录音」。';
  timer=setTimeout(()=>recording?.(),14000);
 }catch(e){cleanup();micState(false);notify(Error('录音未开始，请检查麦克风权限或用输入法离线听写。'))}
 finally{$('mic').disabled=false}
};
disable(true);

document.querySelector('.lg-wave').innerHTML=[10,15,9,24,36,16,28,12,8,18,25,17,37,24,13,21,32,13,21,11,18,8,12,25,17,33,22,14,25,15,9,18,12,26,13,10,7,21,11,16].map((h,i)=>'<i style="height:'+h+'px;animation-delay:'+(-i/12)+'s"></i>').join('');
reload();
})();

