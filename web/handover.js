(()=>{
'use strict';
const $=x=>document.getElementById('shift-'+x);
const yuan=c=>c==null?'—':(c<0?'−':'')+'¥'+(Math.abs(c)/100).toFixed(2);
const dlg=$('dialog'),out=$('results'),padded=n=>String(n).padStart(3,'0');
let session=0,data=null,filtered=false;
$('open').onclick=()=>{dlg.showModal();$('day').value='';$('search').value='';filtered=false;load()};
$('close').onclick=()=>dlg.close();
dlg.onclose=()=>{session++;data=null;out.replaceChildren();$('sum').replaceChildren()};
$('day').onchange=$('refresh').onclick=()=>load();
$('issues').onclick=()=>{filtered=!filtered;render()};
$('search').oninput=render;
async function load(){
 const current=++session;
 data=null;
 $('filters').hidden=true;
 $('sum').textContent='正在按订单号核对…';
 out.replaceChildren();
 try{
  const next=await api('/api/overview/handover',{day:$('day').value});
  if(!dlg.open||session!==current)return;
  data=next;
  $('day').value=data.day;$('day').max=data.today;
  const item=(t,v,d='')=>'<div><small>'+t+'</small><b>'+yuan(v)+'</b><small>'+d+'</small></div>';
  const diff=data.difference;
  $('sum').innerHTML='<div class="sh-grid">'+item('订单金额',data.gross,'已完成 '+data.count+' 笔')+item('会员抵扣',data.discount,'券与积分')+item('应计收入',data.due,'已扣优惠')+item('订单入账',data.posted,'关联 '+data.postedCount+' 笔')+'</div>'+
   '<div class="sh-flag'+(data.issues?' sh-bad':'')+'">'+icon(data.issues?'alert':'check',18)+'<b>'+(data.issues?data.issues+' 笔需要核对':data.count?'逐笔核对相符':'当日没有完单')+'</b><i>入账差额 '+yuan(diff)+'</i></div>'+
   '<div class="sh-note">订单入账 '+yuan(data.posted)+' ＋ 其他销售 '+yuan(data.other)+' − 采购 '+yuan(data.buy)+' ＝ <strong>账本结余 '+yuan(data.balance)+'</strong></div>';
  $('filters').hidden=!data.details.length;
  render()
 }catch(e){if(session===current)$('sum').textContent=e.message}
}
function render(){
 if(!data)return;
 const q=$('search').value.trim().replace(/^#/,'');
 $('issues').setAttribute('aria-pressed',String(filtered));
 $('issues').textContent=filtered?'显示全部':'只看异常';
 const rows=data.details.filter(o=>(!filtered||o.issues.length)&&(!q||o.name.includes(q)||padded(o.id).includes(q)));
 let shown=0;
 out.replaceChildren();
 if(!rows.length){out.textContent=data.details.length?'没有符合条件的订单。':'有完单后可在这里按单核对。';return}
 function more(){
  out.querySelector('button')?.remove();
  out.insertAdjacentHTML('beforeend',rows.slice(shown,shown+25).map(o=>{
   const issues=o.issues.length?esc(o.issues.join('、')):'相符';
   return '<details><summary><span><strong>#'+padded(o.id)+'　'+esc(o.kind)+'</strong> <small>'+esc(o.time.slice(11))+'</small><small class="sh-dishes">'+esc(o.name)+'</small></span>'+
    '<span class="sh-money">'+yuan(o.due)+'<small class="'+(o.issues.length?'sh-error':'')+'">'+issues+'</small></span>'+icon('chevron-down',15)+'</summary>'+
    '<div class="sh-info"><span>原订单 '+yuan(o.total)+' · 应计 '+yuan(o.due)+'</span><span>'+(o.line?'流水 #'+o.line+' · '+esc(o.date)+' · '+yuan(o.paid):'未找到关联流水')+'</span>'+
    (o.earned==null?'':'<span>生日券 '+yuan(o.coupon)+' · 使用 '+o.points+' 分 · 获得 '+o.earned+' 分</span>')+
    '<span>顾客反馈　'+esc(o.feedback)+'</span></div></details>'
  }).join(''));
  shown+=25;
  if(shown<rows.length){
   const btn=document.createElement('button');btn.className='btn';btn.textContent='再看 '+Math.min(rows.length-shown,25)+' 笔';btn.onclick=more;out.append(btn)
  }
 }
 more()
}
})();