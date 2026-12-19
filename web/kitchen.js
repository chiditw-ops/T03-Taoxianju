(()=>{
  'use strict';
  shell('17','后厨与菜单');
  const $=id=>document.getElementById('kt-'+id);
  const svg=(name,n=17)=>typeof icon==='function'?icon(name,n):'';
  document.querySelectorAll('#kt [data-i]').forEach(el=>el.innerHTML=svg(el.dataset.i));
  const call=(op,body={})=>api('/api/kitchen/'+op,body);
  const activeNames=['待接单','制作中','待取餐','已完成','已取消'];
  const actions=['接单制作','通知取餐','确认取走并入账'];
  const num=id=>'#'+String(id).padStart(3,'0');
  const cost=cents=>'¥'+money(cents);
  const choose=values=>values.map(v=>`<option value="${esc(v)}">${esc(v)}</option>`).join('');
  const titles={orders:'出餐看板',menu:'菜单管理',history:'历史订单',trash:'菜品回收站'};
  const chosen=new Map();
  let menu=[],bin=[],orders=[],view='orders',kind='',editing=null,results=[],historyPage=1;
  let busy=false,fetching=false,handling=null,seen=null,online=false,ref=0,historyId=0,pictureBusy=false;
  let audio=null,availability='',catStamp='',historyBusy=false;
  // 与 shop.now() 保持一致。首屏先用北京时间，随后跟随开店电脑的日期。
  const beijingDay=()=>new Date(Date.now()+8*3600000).toISOString().slice(0,10);
  let storeDay=beijingDay(),followToday=true,historyQuery='';
  const tabs=()=>document.querySelectorAll('#kt [data-view]');
  const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
  const active=()=>orders.filter(o=>o.stage<3);
  const ids=list=>list.map(({id,rev})=>({id,rev}));
  const categories=()=>[...new Set(['主食','小食','饮品',...menu.map(m=>m.category)])];
  const inBin=()=>view==='trash';
  const allDishes=()=>inBin()?bin:menu;
  const totalQty=order=>order.items.reduce((t,i)=>t+i.qty,0);
  const norm=v=>String(v||'').toLowerCase().trim();
  const pill=(title,color)=>`<span class="kt-pill kt-${color}">${esc(title)}</span>`;
  function switchView(){
    const next=location.hash.slice(1);
    view=Object.hasOwn(titles,next)?next:'orders';
    const catalog=view==='menu'||inBin();
    $('title').textContent=titles[view];
    for(const tab of tabs())tab.setAttribute('aria-current',tab.dataset.view===view?'page':'false');
    $('orders').hidden=view!=='orders';$('menu').hidden=!catalog;$('history').hidden=view!=='history';
    $('audio').hidden=view!=='orders';$('add').hidden=view!=='menu';
    if(catalog){
      availability='';$('q').value='';$('cat').value='';chosen.clear();catStamp='';
      renderMenu();
    }else if(view==='history'){resetHistory()}
    else renderOrders();
    updateBadges();
  }
  function updateBadges(){
    const pending=orders.filter(o=>o.stage===0).length;
    $('badge').hidden=!pending;$('badge').textContent=pending;
    $('bin-count').hidden=!bin.length;$('bin-count').textContent=bin.length;
    document.title=(pending?'('+pending+' 单待接) ':'')+titles[view]+' · 陶仙居';
  }
  function ring(){
    if(!audio)return;
    const start=audio.currentTime;
    [660,880].forEach((hz,i)=>{
      const t=audio.createOscillator(),gain=audio.createGain();
      t.frequency.value=hz;
      gain.gain.setValueAtTime(.001,start+i*.17);
      gain.gain.exponentialRampToValueAtTime(.16,start+i*.17+.02);
      gain.gain.exponentialRampToValueAtTime(.001,start+i*.17+.29);
      t.connect(gain).connect(audio.destination);
      t.start(start+i*.17);t.stop(start+i*.17+.31);
    });
  }
  $('audio').onclick=async()=>{
    try {
      if(audio){await audio.close();audio=null}
      else{audio=new (window.AudioContext||window.webkitAudioContext)();await audio.resume();ring()}
    }catch{audio=null; toast('当前浏览器无法播放，请留意新单提示。')}
    $('audio').setAttribute('aria-pressed',String(!!audio));
    $('audio').querySelector('span').textContent=audio?'提示音已开':'开启提示音';
  };
  function connectivity(ok){
    online=ok;
    $('status').classList.toggle('kt-lost',!ok);
    $('status').textContent=ok?'实时同步':'重连中';
    $('offline').hidden=ok;
  }
  async function refresh(force=false){
    if(!force&&(busy||fetching))return;
    const index=++ref;fetching=true;
    try{
      const data=await call('list');
      if(index!==ref)return;
      storeDay=data.today||beijingDay();
      $('add').disabled=false;
      const fresh=data.orders.filter(o=>seen!==null&&o.id>seen&&o.stage===0);
      if(fresh.length){toast('收到新单 '+fresh.map(o=>num(o.id)).join('、'));ring()}
      const changed=seen===null||!same(orders,data.orders);
      const menuChange=seen===null||!same(menu,data.menu)||!same(bin,data.trash);
      menu=data.menu;bin=data.trash||[];orders=data.orders;
      seen=Math.max(seen||0,orders[0]?.id||0);
      if(changed||menuChange)updateBadges();
      if(changed&&view==='orders')renderOrders();
      if(view==='history'){
        if(followToday&&$('day').value!==storeDay)setHistoryDay(storeDay);
        else if(changed||!online)refreshHistory(historyPage);
      }
      if(menuChange&&(view==='menu'||inBin()))renderMenu();
      if(!online)connectivity(true);
    }catch(e){if(index===ref)connectivity(false)}
    finally{if(index===ref)fetching=false}
  }
  async function commit(op,payload,notice,button,dialog=null){
    if(busy)return;
    const fail=msg=>{
      if(dialog=== $('dialog'))$('error').textContent=msg;
      else if(dialog=== $('prompt'))$('perror').textContent=msg;
      else toast(msg);
    };
    if(!online)return fail('未连接，请等待恢复后再试。');
    busy=true;button.disabled=true;++ref;
    try{
      await call(op,payload);
      if(dialog)dialog.close();
      chosen.clear();
      if(op==='save'||op==='restore'){
        $('cat').value='';$('q').value='';availability='';
      }
      toast(notice);
    }catch(e){fail(e.message)}
    finally{
      await refresh(true);
      busy=false;button.disabled=false;
      if(view==='menu'||inBin())renderMenu();
    }
  }
  function confirmAction(title,body,label,run,extra='',risk=false){
    if(busy||$('prompt').open)return;
    handling=run;
    $('prompt-title').textContent=title;$('message').innerHTML=body;
    $('extra').innerHTML=extra;$('perror').textContent='';
    $('proceed').textContent=label;
    $('proceed').className='btn '+(risk?'red':'primary');
    $('prompt').showModal();
  }
  $('pclose').onclick=$('pcancel').onclick=()=>{if(!busy)$('prompt').close()};
  $('prompt').oncancel=e=>{if(busy)e.preventDefault()};
  $('prompt-form').onsubmit=e=>{e.preventDefault();handling()};
  function ticket(o){
    const ended=o.stage>=3;
    const clock=ended?`<span>${esc(o.stamp.slice(0,16))}</span>`:
      `<span class="kt-elapsed" data-time="${o.stamp}"></span>`;
    return `<article class="kt-ticket" data-stage="${o.stage}">
      <header><strong>${num(o.id)}</strong>${pill(o.kind,o.kind==='堂食'?'here':'pack')}${clock}</header>
      ${o.table_no?`<div class="kt-table">桌号 <b>${esc(o.table_no)}</b></div>`:''}
      <div class="kt-stamp">${ended?pill(activeNames[o.stage],o.stage===3?'green':'cancelled'):esc(o.stamp.slice(11,16))+' 下单'}<span>${totalQty(o)} 份</span></div>
      <div class="kt-items">${o.items.map(m=>`<div><b>×${m.qty}</b><span>${esc(m.name)}</span><small>${cost(m.qty*m.price)}</small></div>`).join('')}</div>
      ${o.note&&!o.delivery?`<p class="kt-note">备注　${esc(o.note)}</p>`:''}
      ${o.stage===4?`<p class="kt-note">${esc(o.canceled_at.slice(5,16))} 取消 · ${esc(o.cancel_reason)}</p>`:''}
      ${o.member_pay&&o.stage!==4?'<div class="kt-discount">会员订单 · 原价 '+cost(o.total)+(o.member_pay.coupon?' · 生日券 −¥5':'')+(o.member_pay.spent?' · 积分 −'+cost(o.member_pay.spent*10):'')+'<br>'+(o.stage===3?'已入卡 ':'完单积 ')+o.member_pay.earned+' 分</div>':''}
      ${o.delivery?'<span class="tx-label">'+esc(o.delivery.label)+' · 平台代收<br>'+esc(o.delivery.no)+(o.delivery.problem?' · '+esc(o.delivery.problem):'')+'</span>':o.charge?.paid?'<span class="tx-label">'+esc(o.charge.label)+' · 已到账</span>':''}
      <div class="kt-total"><span>${o.delivery?(o.stage===4?'已取消':'商家实收'):o.stage===4?'原价':o.member_pay?(o.stage===3?'实收':'应收'):'合计'}</span><b>${cost(o.stage===4?o.total:(o.member_pay?.paid??o.total))}</b></div>
      ${ended||o.delivery||o.charge?.paid||(o.member_pay?.paid??o.total)<=0?'':'<button type="button" class="tx-collect" data-collect="'+o.id+'">'+(o.charge?'核对收款':'扫码收款')+'</button>'}
      ${ended?'':`<button type="button" class="btn kt-do" data-next="${o.id}" data-stage="${o.stage}">${o.delivery?['开始制作','已备妥','骑手取餐并入账'][o.stage]:actions[o.stage]} ${svg('check')}</button>`}
      <footer>${ended||o.delivery||o.charge?'':`<button type="button" class="kt-link kt-danger" data-cancel="${o.id}" data-stage="${o.stage}">取消订单</button>`}
        <button class="kt-link" data-print="${o.id}">${svg('printer',15)} 打印</button></footer>
    </article>`;
  }
  function tick(){
    document.querySelectorAll('#kt [data-time]').forEach(el=>{
      const ms=Date.now()-Date.parse(el.dataset.time.replace(' ','T')+'+08:00');
      const min=Math.max(0,Math.floor(ms/60000));
      el.classList.toggle('kt-slow',min>=10);
      el.innerHTML=svg('clock',14)+' '+(min===0?'刚刚':min>=60?Math.floor(min/60)+' 小时 '+min%60+' 分':min+' 分钟');
    })
  }
  function renderOrders(){
    const q=norm($('order-q').value);
    const list=active().filter(o=>(!kind||o.kind===kind)&&(!q||num(o.id).includes(q)||
      norm(o.table_no).includes(q)||norm(o.note).includes(q)||o.items.some(m=>norm(m.name).includes(q)))).sort((a,b)=>a.id-b.id);
    $('order-count').textContent=list.length+' 单 · '+list.reduce((n,o)=>n+totalQty(o),0)+' 份';
    const prep=new Map();
    list.filter(o=>o.stage<=1).forEach(o=>o.items.forEach(m=>prep.set(m.name,(prep.get(m.name)||0)+m.qty)));
    $('prep').hidden=!prep.size;
    $('prep').innerHTML='<strong>待做合计</strong>'+[...prep].map(([name,n])=>`<span>${esc(name)} <b>×${n}</b></span>`).join('');
    $('list').innerHTML=activeNames.slice(0,3).map((state,i)=>{
      const group=list.filter(o=>o.stage===i);
      const empty=['新订单会自动出现','接单后进入这里','出餐后等待取走'];
      return `<div class="kt-lane kt-lane${i}"><div class="kt-lanehead"><b>${state}</b><em>${group.length}</em></div>
      ${group.length?group.map(ticket).join(''):`<div class="kt-blank">${svg(['bell','utensils','check'][i],32)}<p>${q||kind?'当前筛选下没有订单':empty[i]}</p></div>`}</div>`;
    }).join('');
    tick()
  }
  $('stages').onclick=e=>{
    const b=e.target.closest('[data-kind]');if(!b)return;
    kind=b.dataset.kind;
    $('stages').querySelectorAll('button').forEach(el=>el.setAttribute('aria-pressed',String(b===el)));
    renderOrders();
  };
  $('order-q').oninput=renderOrders;
  function useTicket(e){
    const b=e.target.closest('button');if(!b||busy)return;
    const d=b.dataset;
    if(d.next)return commit('next',{id:+d.next,stage:+d.stage},num(d.next)+' · '+(+d.stage===2?'已完成，收入已记入我的账本':activeNames[+d.stage+1]),b);
    if(d.cancel){
      const o=orders.find(x=>x.id===+d.cancel);
      if(!o||o.stage!==+d.stage)return toast('状态已更新，请核对。');
      const choices=['顾客要求取消','重复下单','食材售罄','制作异常','下单信息有误','门店暂停营业'];
      confirmAction('取消订单 '+num(o.id),`<p>${o.kind} · ${cost(o.member_pay?.paid??o.total)} · ${activeNames[o.stage]}</p><p>取消原因将展示给顾客，记录保留在历史订单中。如已收款，请另行处理退款。</p>`,'确认取消',
        ()=>commit('cancel',{id:o.id,stage:o.stage,reason:$('reason').value},num(o.id)+' 已取消',$('proceed'),$('prompt')),
        '<label>取消原因<select id="kt-reason" required><option value="">请选择原因</option>'+choose(choices)+'</select></label>',true);
    }else if(d.print){
      const o=[...orders,...results].find(x=>x.id===+d.print);
      if(!o)return;
      $('paper').innerHTML='<h2>陶仙居鱼籽炸酱面</h2>'+ticket(o)+'<p>'+o.stamp+' · '+activeNames[o.stage]+'</p><p>厨房凭条 · 非收款凭证</p>';
      window.print()
    }
  }
  $('list').onclick=$('archive').onclick=useTicket;
  function setHistoryDay(day){
    followToday=day===storeDay;
    $('day').value=day;
    $('today').setAttribute('aria-pressed',String(followToday));
    $('all-days').setAttribute('aria-pressed',String(!day));
    refreshHistory();
  }
  function resetHistory(){
    for(const id of ['kind','state','hq'])$(id).value='';
    setHistoryDay(storeDay);
  }
  async function refreshHistory(page=1){
    clearTimeout(timer);
    const seq=++historyId;historyBusy=true;
    const params={page,q:$('hq').value,stage:$('state').value?+$('state').value:null,kind:$('kind').value,day:$('day').value};
    const query=JSON.stringify(params);
    if(historyQuery!==query){
      historyQuery='';historyPage=page;results=[];
      $('archive').replaceChildren();$('hcount').textContent='正在读取订单…';
      $('prev').disabled=$('next').disabled=true;
    }
    try{
      const data=await call('history',params);
      if(seq!==historyId)return;
      historyQuery=query;
      results=data.orders;historyPage=data.page;
      const todayEmpty=followToday&&!params.q.trim()&&!params.stage&&!params.kind;
      $('archive').innerHTML=results.length?results.map(ticket).join(''):'<div class="kt-blank"><h3>'+(todayEmpty?'今日暂无已完成或已取消的订单':'没有匹配的订单')+'</h3><p>'+(todayEmpty?'选择「全部日期」查看往日订单。':'请调整下单日期或其他筛选条件。')+'</p></div>';
      $('hcount').textContent='共 '+data.count+' 单 · 第 '+historyPage+' / '+Math.max(1,Math.ceil(data.count/data.size))+' 页';
      $('prev').disabled=historyPage===1;$('next').disabled=historyPage*data.size>=data.count;
    }catch(e){
      if(seq!==historyId)return;
      if(historyQuery!==query)$('hcount').textContent='读取失败，请重试';
      toast(e.message);
    }
    finally{if(seq===historyId)historyBusy=false}
  }
  let timer;
  $('hq').oninput=()=>{clearTimeout(timer);timer=setTimeout(()=>refreshHistory(),200)};
  for(const id of ['kind','state'])$(id).onchange=()=>refreshHistory();
  $('day').onchange=()=>setHistoryDay($('day').value);
  $('today').onclick=()=>setHistoryDay(storeDay);
  $('all-days').onclick=()=>setHistoryDay('');
  $('clear-history').onclick=resetHistory;
  $('prev').onclick=()=>{if(!historyBusy)refreshHistory(historyPage-1)};
  $('next').onclick=()=>{if(!historyBusy)refreshHistory(historyPage+1)};

  function displayed(){
    const query=norm($('q').value),category=$('cat').value;
    return allDishes().filter(m=>(!query||norm(m.name+' '+m.category+' '+m.note).includes(query))&&
      (!category||category===m.category)&&(inBin()||availability===''||
        (availability==='featured'?m.featured:m.sold===Number(availability))));
  }
  function featureButton(m){
    if(inBin())return m.featured?pill('推荐','recommend'):'';
    const label=m.featured?'取消推荐':'推荐';
    return `<button class="kt-feature" type="button" data-feature="${m.id}" aria-pressed="${!!m.featured}"
      aria-label="${label}${esc(m.name)}" title="${label}">${svg('star',15)}${m.featured?'已推荐':'推荐'}</button>`;
  }
  function renderMenu(){
    if(seen===null){
      $('dishes').innerHTML='<div class="kt-blank" role="status">正在读取菜品和分类…</div>';
      renderBatch([]);
      return;
    }
    const cats=[...new Set(allDishes().map(m=>m.category))];
    if(!same(catStamp,cats)){
      const previous=$('cat').value;catStamp=cats;
      $('cat').innerHTML='<option value="">全部分类</option>'+choose(cats);
      $('cat').value=cats.includes(previous)?previous:'';
    }
    const trash=inBin();
    const rows=displayed();
    for(const [key,rev] of chosen)if(!rows.some(m=>m.id===key&&m.rev===rev))chosen.delete(key);
    const sold=menu.filter(m=>m.sold).length;
    const featured=menu.filter(m=>m.featured),live=featured.filter(m=>!m.sold).length;
    $('feature-count').textContent=featured.length+' 道 · 在售 '+live+' 道';
    $('feature-hint').textContent=live>1?'首页轮播 '+live+' 道，售罄自动暂停':live?'再推荐一道在售菜即可轮播':
      featured.length?'推荐菜均已售罄，恢复供应后自动展示':'点亮星标，或勾选多道菜批量推荐';
    $('sale-filter').hidden=trash;
    $('sale-filter').innerHTML=[['','全部',menu.length],['0','在售',menu.length-sold],['1','售罄',sold],['featured','推荐',featured.length]].map(([filter,title,total])=>
      `<button data-available="${filter}" aria-pressed="${filter===availability}">${title} <span>${total}</span></button>`).join('');
    $('hint').textContent=trash?'恢复会保留原售价和售罄状态。永久删除仅移除菜品，历史订单保留交易时的明细。':'调整显示顺序会同步到点单页。删除后移至回收站，已下单的顾客保留原价。';
    $('dishes').innerHTML=rows.length?rows.map((m,i)=>{
      const mark=chosen.has(m.id);
      return `<article class="kt-dish ${m.sold?'kt-sold':''} ${mark?'kt-selected':''}">
      <label class="kt-pick"><input aria-label="选择${esc(m.name)}" type="checkbox" data-select="${m.id}" ${mark?'checked':''}></label>
      <div class="kt-photo">${dishPhoto(m.photo,m.aiPhoto)}</div>
      <div class="kt-info"><div class="kt-inline"><strong>${esc(m.name)}</strong>${featureButton(m)}${pill(m.category,'category')}</div>
       <p>${trash?'删除于 '+esc(m.deleted_at):esc(m.note||'暂未填写介绍')}</p></div>
      <div class="kt-cost"><b>${cost(m.price)}</b>${pill(m.sold?'售罄':'在售',m.sold?'cancelled':'green')}</div>
      <div class="kt-edits">
        ${trash?`<button data-restore="${m.id}" class="btn">${svg('restore')}恢复</button>
        <button data-purge="${m.id}" class="kt-link kt-danger">永久删除</button>`:
        `<div class="kt-priority">
          <button class="kt-icon" aria-label="上移${esc(m.name)}" title="上移" data-move="${m.id}" data-step="-1" ${i?'':'disabled'}>${svg('arrow-up',15)}</button>
          <button class="kt-icon" aria-label="下移${esc(m.name)}" title="下移" data-move="${m.id}" data-step="1" ${i===rows.length-1?'disabled':''}>${svg('arrow-down',15)}</button>
        </div>
        <button class="kt-link" data-edit="${m.id}">${svg('edit',15)}编辑</button>
        <button class="kt-icon" title="复制为新菜品" aria-label="复制${esc(m.name)}" data-copy="${m.id}">${svg('copy',16)}</button>
        <button class="btn ${m.sold?'kt-resume':''}" data-toggle="${m.id}">${m.sold?'恢复供应':'售罄'}</button>
        <button type="button" class="kt-link kt-danger" data-delete="${m.id}">${svg('trash',15)}删除</button>`}
      </div></article>`;
    }).join(''):`<div class="kt-blank">${svg(trash?'trash':'search',34)}
      <h3>${allDishes().length?'未找到匹配的菜品':trash?'回收站为空':'菜单为空'}</h3>
      <p>${allDishes().length?'试试其他关键词或清除筛选。':trash?'删除的菜品可以在这里恢复。':'添加一道菜，或从回收站恢复。'}</p>
      ${allDishes().length?'<button data-clear="1" class="btn">清除筛选</button>':trash?'<a href="#menu" class="btn">返回菜单</a>':'<button data-new="1" class="btn primary">新增菜品</button>'}</div>`;
    renderBatch(rows);
  }
  function renderBatch(rows){
    $('all').checked=!!rows.length&&chosen.size===rows.length;
    $('all').indeterminate=!!chosen.size&&chosen.size<rows.length;
    $('all').disabled=!rows.length;
    $('export').disabled=!rows.length;
    $('menu-count').textContent=chosen.size?'已选 '+chosen.size+' 道':'共 '+rows.length+' 道菜';
    $('feature-summary').hidden=inBin()||!!chosen.size||seen===null;
    const selected=rows.filter(m=>chosen.has(m.id));
    const featureActions=(selected.some(m=>!m.featured)?'<button data-action="feature">'+svg('star',16)+'批量推荐</button>':'')+
      (selected.some(m=>m.featured)?'<button data-action="unfeature">取消推荐</button>':'');
    $('bulk').innerHTML=chosen.size?(inBin()?
      '<button data-action="restore">批量恢复</button><button data-action="purge" class="kt-danger">永久删除</button>':
      featureActions+'<button data-action="category">更改分类</button><button data-action="available">恢复供应</button><button data-action="sold">批量售罄</button><button data-action="delete" class="kt-danger">批量删除</button>'):'';
    $('dishes').querySelectorAll('[data-select]').forEach(c=>{
      c.checked=chosen.has(+c.dataset.select);
      c.closest('.kt-dish').classList.toggle('kt-selected',c.checked);
    });
  }
  function setupCategory(id,selected=''){
    const select=$(id),custom=$(id+'-custom'),field=$(id+'-name');
    const values=categories();
    if(selected&&!values.includes(selected))values.push(selected);
    let newValue='@new';
    while(values.includes(newValue))newValue='@'+newValue;
    select.innerHTML=(selected?'':'<option value="" disabled>请选择分类</option>')+
      choose(values)+'<option value="'+newValue+'" data-create>＋ 新建分类</option>';
    select.value=selected;field.value='';
    select.onchange=()=>{
      const creating=select.selectedOptions[0]?.hasAttribute('data-create')===true;
      custom.hidden=field.disabled=!creating;
      if(creating)field.focus();
    };
    select.onchange();
  }
  function readCategory(id){
    const value=$(id).value;
    if(!$(id).selectedOptions[0]?.hasAttribute('data-create'))return value;
    const field=$(id+'-name'),name=field.value.trim();
    if(!name){
      field.value='';field.reportValidity();
    }
    return name;
  }
  function batch(action,selected){
    if(!selected.length||busy||$('prompt').open)return;
    const n=selected.length;
    const copy={
      feature:['设为店主推荐','在售菜品将出现在顾客首页。最新推荐优先展示，同批按菜单顺序轮播。售罄时暂停展示。','确认推荐','已设为推荐'],
      unfeature:['取消店主推荐','所选菜品会退出首页推荐，仍保留在菜单中。','确认取消推荐','已取消推荐'],
      delete:['删除菜品','顾客将无法再点这些菜，已提交的订单不受影响。您可稍后在回收站恢复。','确认删除','已移至回收站'],
      restore:['恢复菜品','菜品将按原价和售罄状态回到菜单。','确认恢复','已恢复'],
      purge:['永久删除','此操作无法撤回。历史订单不受影响。请在下方输入“永久删除”。','确认永久删除','已永久删除'],
      category:['更改分类','统一调整所选菜品的分类。','保存分类','已更新分类'],
      available:['恢复供应','恢复后顾客可立即下单。','确认恢复','已恢复供应'],
      sold:['标记售罄','所选菜品将保留在菜单，顾客暂时无法点单。','确认售罄','已标记售罄']
    }[action];
    const names=selected.slice(0,4).map(m=>esc(m.name)).join('、')+(n>4?'…':'');
    const extra=action==='purge'?'<label>确认文字<input id="kt-verify" required autocomplete="off" placeholder="永久删除"></label>':
      action==='category'?'<label>分类<select id="kt-new-cat" required aria-controls="kt-new-cat-custom"></select></label><label id="kt-new-cat-custom" hidden>新分类名称<input type="text" id="kt-new-cat-name" required disabled maxlength="12" placeholder="输入 1 至 12 个字"></label>':'';
    confirmAction(copy[0]+' · '+n+' 道',`<strong>${names}</strong><p>${copy[1]}</p>`,copy[2],()=>{
      const payload={items:ids(selected)};
      if(action==='category'){
        payload.category=readCategory('new-cat');
        if(!payload.category)return;
      }
      if(action==='purge')payload.challenge=$('verify').value;
      return commit(action,payload,n+' 道菜'+copy[3],$('proceed'),$('prompt'));
    },extra,['delete','purge'].includes(action));
    if(action==='category')setupCategory('new-cat');
  }
  $('q').oninput=$('cat').onchange=renderMenu;
  $('sale-filter').onclick=e=>{
    const b=e.target.closest('[data-available]');if(!b)return;
    availability=b.dataset.available;chosen.clear();renderMenu();
  };
  $('all').onchange=()=>{
    const rows=displayed();chosen.clear();
    if($('all').checked)for(const m of rows)chosen.set(m.id,m.rev);
    renderBatch(rows);
  };
  $('bulk').onclick=e=>{
    const b=e.target.closest('[data-action]');if(b)batch(b.dataset.action,displayed().filter(m=>chosen.get(m.id)===m.rev));
  };
  $('dishes').onchange=e=>{
    const c=e.target.closest('[data-select]');if(!c)return;
    const m=allDishes().find(m=>m.id===+c.dataset.select);
    if(!m)return;
    if(c.checked)chosen.set(m.id,m.rev);else chosen.delete(m.id);renderBatch(displayed());
  };
  $('dishes').onclick=e=>{
    const b=e.target.closest('button');if(!b||busy)return;
    const d=b.dataset;
    if(d.clear){availability='';$('q').value='';$('cat').value='';chosen.clear();renderMenu();return}
    if(d.new)return openDish();
    const m=allDishes().find(m=>m.id===Number(d.edit||d.toggle||d.copy||d.delete||d.restore||d.purge||d.move||d.feature));
    if(!m)return;
    if(d.feature)return commit(m.featured?'unfeature':'feature',{items:ids([m])},
      m.name+(m.featured?' 已取消推荐':m.sold?' 已推荐，恢复供应后展示':' 已加入店主推荐'),b);
    if(d.edit)return openDish(m);
    if(d.copy)return openDish({...m,id:0,name:(m.name.slice(0,21)+' 副本'),featured:0});
    if(d.move){
      const rows=displayed(),neighbor=rows[rows.indexOf(m)+Number(d.step)];
      if(neighbor)commit('swap',{items:ids([m,neighbor])},'已同步点餐顺序',b);
      return;
    }
    if(d.toggle)return commit(m.sold?'available':'sold',{id:m.id,rev:m.rev},m.name+(m.sold?' 已恢复供应':' 已标记售罄'),b);
    if(d.delete)return batch('delete',[m]);
    if(d.restore)return batch('restore',[m]);
    if(d.purge)return batch('purge',[m]);
  };
  $('export').onclick=()=>{
    const clean=v=>{
      const s=String(v);return '"'+(/^[=+\-@\t\r]/.test(s)?"'":'')+s.replaceAll('"','""')+'"';
    };
    const rows=[['顺序','菜品','售价（元）','分类','介绍','状态','推荐','删除时间'],...displayed().map(m=>[m.position,m.name,money(m.price),m.category,m.note,m.sold?'售罄':'在售',m.featured?'是':'否',m.deleted_at])];
    const blob=new Blob(['\ufeff'+rows.map(r=>r.map(clean).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8;'});
    const link=document.createElement('a');link.href=URL.createObjectURL(blob);
    link.download=(inBin()?'回收站':'在店菜单')+'.csv';link.click();
    setTimeout(()=>URL.revokeObjectURL(link.href),3000);
  };
  let priorImage=null;
  function preview(key,ai=false){
    editing.photo=key;editing.aiPhoto=!!ai;
    $('preview').innerHTML=dishPhoto(key,ai);
    $('preview').disabled=$('remove-img').hidden=key==='plain';
    $('undo').hidden=!priorImage;
  }
  function showAI(open){
    $('ai-panel').hidden=!open;
    $('ai').setAttribute('aria-expanded',String(open));
    if(open)$('ai-panel').scrollIntoView({block:'nearest'});
  }
  function mediaNote(message='',error=''){
    $('media-status').textContent=message;
    $('media-error').textContent=error;
    if(error)$('media-error').scrollIntoView({block:'nearest'});
  }
  function finishPicture(){
    if(!pictureBusy)return;
    for(const el of pictureBusy.locked)el.disabled=false;
    $('stop').hidden=true;
    $('preview').removeAttribute('aria-busy');
    pictureBusy=false;
  }
  async function runPicture(source,produce){
    if(!editing||busy||pictureBusy)return;
    const ai=source==='ai';
    const ids=['photo','camera','ai','generate','ai-hide','ai-prompt','save','remove-img','undo'];
    if(ai)ids.push('name','note','category','category-name');
    const request={locked:ids.map($).filter(el=>!el.disabled)};
    pictureBusy=request;
    for(const el of request.locked)el.disabled=true;
    $('error').textContent='';$('stop').hidden=!ai;
    $('preview').setAttribute('aria-busy','true');
    mediaNote(ai?'正在生成菜图，关闭窗口将放弃结果。':'正在上传图片…');
    try{
      const image=await produce();
      if(pictureBusy!==request)return;
      if(!imageUrl(image.key)||(ai&&image.knownAI!==true))throw Error('未取得有效图片，请重试。');
      // 图片可读后才替换原图。关闭编辑窗口或停止等待后，旧请求不能覆盖其他菜品。
      const probe=new Image();probe.src=imageUrl(image.key);
      try{await probe.decode()}catch{throw Error('图片未能加载，请检查网络后重试。')}
      if(pictureBusy!==request)return;
      if(editing.photo!==image.key)priorImage=editing.photo==='plain'?null:{key:editing.photo,ai:editing.aiPhoto};
      preview(image.key,image.knownAI);
      showAI(false);
      mediaNote(ai?'已加「AI 生成」水印，点图核对后再保存。':'图片已就绪，点图可放大。');
      $('preview').scrollIntoView({block:'nearest'});
    }catch(e){
      if(pictureBusy===request)mediaNote('',e.message||'图片处理失败，请重试。');
    }finally{if(pictureBusy===request)finishPicture()}
  }
  function openDish(m){
    if(busy||$('dialog').open)return;
    finishPicture();priorImage=null;
    editing=m?{...m}:{id:0,name:'',category:$('cat').value||'主食',note:'',sold:0,photo:'plain',featured:0};
    $('dialog-title').textContent=editing.id?'编辑菜品':'新增菜品';
    $('name').value=editing.name;
    $('price').value=editing.price?(editing.price/100).toFixed(2):'';
    setupCategory('category',editing.category);
    $('note').value=editing.note;$('sold').checked=!!editing.sold;$('featured').checked=!!editing.featured;
    $('error').textContent='';$('file').value=$('capture').value=$('ai-prompt').value='';
    mediaNote();showAI(false);preview(editing.photo,editing.aiPhoto);
    $('dialog').showModal();$('dialog').scrollTop=0;
    if(!m&&window.innerWidth>720)$('name').focus()
  }
  $('add').onclick=()=>openDish();
  $('cancel').onclick=$('close').onclick=()=>{
    if(busy)return;
    finishPicture();editing=null;$('dialog').close();
  };
  $('dialog').oncancel=e=>{e.preventDefault();$('cancel').click()};
  $('dialog').onclose=()=>{
    if($('dialog').open)return;
    finishPicture();editing=null;
  };
  $('stop').onclick=()=>{
    finishPicture();mediaNote('已停止等待。模型可能仍在生成并消耗额度。');
  };
  $('undo').onclick=()=>{
    if(!priorImage||busy||pictureBusy)return;
    const old=priorImage;priorImage=null;preview(old.key,old.ai);mediaNote('已恢复上张图片。');
  };
  $('preview').onclick=()=>{
    $('zoom-image').innerHTML=dishPhoto(editing.photo,editing.aiPhoto);
    $('zoom').showModal();
  };
  $('zoom-close').onclick=()=>$('zoom').close();
  $('zoom').onclose=()=>$('zoom-image').replaceChildren();
  $('photo').onclick=()=>$('file').click();
  $('remove-img').onclick=()=>{
    priorImage={key:editing.photo,ai:editing.aiPhoto};preview('plain');mediaNote('图片将在保存后移除。');
  };
  $('file').onchange=$('capture').onchange=e=>{
    const file=e.target.files[0];e.target.value='';
    if(file)runPicture('upload',()=>uploadImage(file,true));
  };
  $('ai').onclick=()=>showAI($('ai-panel').hidden);
  $('ai-hide').onclick=()=>showAI(false);
  $('generate').onclick=()=>{
    const name=$('name').value.trim();
    if(!name){$('name').value='';$('name').reportValidity();return}
    const category=readCategory('category');if(!category)return;
    const note=$('note').value.trim(),prompt=$('ai-prompt').value.trim();
    runPicture('ai',()=>api('/api/media/generate',{name,category,note,prompt}));
  };

  // 手机优先系统后摄，局域网 HTTP 也可使用原生拍照。电脑在本机或 HTTPS 调用摄像头。
  const camera=$('camera-dialog'),video=$('video'),shot=$('shot');
  let stream=null,cameraSession=0;
  function releaseCamera(){
    ++cameraSession;
    if(stream)for(const track of stream.getTracks())track.stop();
    stream=null;video.srcObject=null;video.hidden=true;
    video.onloadeddata=null;video.onerror=null;
  }
  function cameraState(state,message){
    $('camera-status').textContent=message;
    video.hidden=state!=='live';shot.hidden=state!=='still';
    $('shutter').hidden=state==='still'||state==='error';
    $('shutter').disabled=state!=='live';
    $('retake').hidden=$('use-shot').hidden=state!=='still';
    $('camera-file').hidden=state!=='error';
  }
  function cameraFailure(message){
    releaseCamera();cameraState('error',message);
  }
  async function startCamera(){
    releaseCamera();
    const session=cameraSession;
    cameraState('loading','请允许浏览器使用摄像头。');
    if(!navigator.mediaDevices?.getUserMedia){
      return cameraFailure('请在开店电脑本机或 HTTPS 页面拍照，也可以直接选图。');
    }
    try{
      const device=await navigator.mediaDevices.getUserMedia({
        video:{facingMode:{ideal:'environment'},width:{ideal:1920},height:{ideal:1440}},audio:false
      });
      if(session!==cameraSession||!camera.open){device.getTracks().forEach(t=>t.stop());return}
      stream=device;
      const lost=()=>{if(session===cameraSession)cameraFailure('摄像头连接中断，请重新打开或选择图片。')};
      device.getVideoTracks().forEach(t=>t.onended=lost);
      video.onerror=lost;
      video.onloadeddata=()=>{if(session===cameraSession)cameraState('live','将菜品放在画面中央，再按拍摄。')};
      video.srcObject=device;await video.play();
    }catch(e){
      if(session!==cameraSession)return;
      cameraFailure(e.name==='NotAllowedError'?'未获得摄像头权限。请在浏览器中允许拍照，或选择已有图片。':
        '找不到可用的摄像头，请检查设备是否连接或被占用。');
    }
  }
  $('camera').onclick=()=>{
    if(busy||pictureBusy)return;
    if(navigator.userAgentData?.mobile||/Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent)||
      (navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1)){
      $('capture').click();return;
    }
    camera.showModal();startCamera();
  };
  function closeCamera(){
    releaseCamera();shot.width=shot.height=0;camera.close();
  }
  $('camera-close').onclick=$('camera-back').onclick=closeCamera;
  camera.oncancel=e=>{e.preventDefault();closeCamera()};
  camera.onclose=()=>{if(!camera.open)releaseCamera()};
  document.addEventListener('visibilitychange',()=>{if(document.hidden&&camera.open&&!$('shutter').hidden)closeCamera()});
  window.addEventListener('pagehide',()=>{if(camera.open)closeCamera()});
  $('camera-file').onclick=()=>{closeCamera();$('file').click()};
  $('retake').onclick=startCamera;
  $('shutter').onclick=()=>{
    if(!stream||!video.videoWidth||!video.videoHeight)return;
    try{
      const scale=Math.min(1,2400/Math.max(video.videoWidth,video.videoHeight));
      shot.width=Math.round(video.videoWidth*scale);shot.height=Math.round(video.videoHeight*scale);
      shot.getContext('2d').drawImage(video,0,0,shot.width,shot.height);
      releaseCamera();cameraState('still','请核对照片，确认后上传。');
    }catch{cameraFailure('无法读取摄像头画面，请重新打开或直接选图。')}
  };
  $('use-shot').onclick=()=>{
    const file=new Promise((resolve,reject)=>shot.toBlob(blob=>blob?resolve(blob):reject(Error('照片读取失败，请重拍。')),'image/jpeg',.95));
    closeCamera();runPicture('camera',async()=>uploadImage(await file,true));
  };
  $('form').onsubmit=e=>{
    e.preventDefault();
    if(pictureBusy||busy)return;
    const text=$('price').value.trim(),[yuan,fraction='']=text.split('.');
    const cents=Number(yuan)*100+Number(fraction.padEnd(2,'0'));
    if(!/^\d{1,3}(\.\d{1,2})?$/.test(text)||cents<1||cents>99999){
      $('error').textContent='请输入 0.01 至 999.99 元的售价，保留至多两位小数。';
      $('price').focus();return;
    }
    $('error').textContent='';
    const category=readCategory('category');
    if(!category)return;
    commit('save',{id:editing.id,rev:editing.rev,name:$('name').value.trim(),price:cents,category,
      note:$('note').value.trim(),sold:Number($('sold').checked),featured:Number($('featured').checked),photo:editing.photo},
      '菜品已保存，顾客菜单会自动更新。',$('save'),$('dialog'));
  };
  window.addEventListener('hashchange',switchView);
  switchView(); refresh();setInterval(tick,15000);setInterval(()=>{if(!document.hidden)refresh()},1500);
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh()});
})();
