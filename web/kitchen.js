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
      (!category||category===m.category)&&(inBin()||availability===''||m.sold===Number(availability)));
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
    $('sale-filter').hidden=trash;
    $('sale-filter').innerHTML=[['','全部',menu.length],['0','在售',menu.length-sold],['1','售罄',sold]].map(([filter,title,total])=>
      `<button data-available="${filter}" aria-pressed="${filter===availability}">${title} <span>${total}</span></button>`).join('');
    $('hint').textContent=trash?'恢复会保留原售价和售罄状态。永久删除仅移除菜品，历史订单保留交易时的明细。':'调整显示顺序会同步到点单页。删除后移至回收站，已下单的顾客保留原价。';
    $('dishes').innerHTML=rows.length?rows.map((m,i)=>{
      const mark=chosen.has(m.id);
      return `<article class="kt-dish ${m.sold?'kt-sold':''} ${mark?'kt-selected':''}">
      <label class="kt-pick"><input aria-label="选择${esc(m.name)}" type="checkbox" data-select="${m.id}" ${mark?'checked':''}></label>
      <div class="kt-photo">${dishPhoto(m.photo,m.aiPhoto)}</div>
      <div class="kt-info"><div class="kt-inline"><strong>${esc(m.name)}</strong>${m.featured?pill('推荐','recommend'):''}${pill(m.category,'category')}</div>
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
    $('bulk').innerHTML=chosen.size?(inBin()?
      '<button data-action="restore">批量恢复</button><button data-action="purge" class="kt-danger">永久删除</button>':
      '<button data-action="category">更改分类</button><button data-action="available">恢复供应</button><button data-action="sold">批量售罄</button><button data-action="delete" class="kt-danger">批量删除</button>'):'';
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
    const m=allDishes().find(m=>m.id===Number(d.edit||d.toggle||d.copy||d.delete||d.restore||d.purge||d.move));
    if(!m)return;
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
  function preview(key){
    editing.photo=key;
    $('preview').innerHTML=dishPhoto(key,editing.aiPhoto);
    $('remove-img').hidden=key==='plain';
  }
  function openDish(m){
    editing=m?{...m}:{id:0,name:'',category:$('cat').value||'主食',note:'',sold:0,photo:'plain',featured:0};
    $('dialog-title').textContent=editing.id?'编辑菜品':'新增菜品';
    $('name').value=editing.name;
    $('price').value=editing.price?(editing.price/100).toFixed(2):'';
    setupCategory('category',editing.category);
    $('note').value=editing.note;$('sold').checked=!!editing.sold;$('featured').checked=!!editing.featured;
    $('error').textContent='';$('file').value='';preview(editing.photo);
    $('dialog').showModal();$('dialog').scrollTop=0;
    if(!m&&window.innerWidth>720)$('name').focus()
  }
  $('add').onclick=()=>openDish();
  $('cancel').onclick=$('close').onclick=()=>{if(!busy&&!pictureBusy)$('dialog').close()};
  $('dialog').oncancel=e=>{if(busy||pictureBusy)e.preventDefault()};
  $('photo').onclick=()=>$('file').click();
  $('remove-img').onclick=()=>{editing.aiPhoto=false;preview('plain')};
  $('file').onchange=async e=>{
    const file=e.target.files[0];if(!file||pictureBusy||busy)return;
    const setBusy=on=>{
      pictureBusy=on;for(const key of ['save','photo','remove-img'])$(key).disabled=on;
      $('photo').innerHTML=svg('camera')+(on?'上传中…':'选择图片');
    };
    try{
      setBusy(true);$('error').textContent='';
      const uploaded=await uploadImage(file,true);
      editing.aiPhoto=uploaded.knownAI;preview(uploaded.key);
    }catch(e){$('error').textContent=e.message}
    finally{setBusy(false);$('file').value=''}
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
