(() => {
  'use strict';
  const $=q=>document.querySelector(q), guest=!!$('#mc-pass'), panel=$('#mc-panel'), page=$('#loyalty');
  const ic=(name,size=17)=>typeof icon==='function'?icon(name,size):'';
  const fmt=n=>'¥'+(n/100).toLocaleString('zh-CN',{minimumFractionDigits:n%100?2:0,maximumFractionDigits:2});
  const stamp=s=>s?s.slice(0,16).replace(/-/g,'/'):'暂无';
  const token=()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),x=>x.toString(16).padStart(2,'0')).join('');
  async function req(action,params={}){
    const version=serial;
    const data=await api('/api/'+(guest?'join/':'members/')+action,params);
    if(guest&&version!==serial)throw Error('登录状态已变化，请重新核对。');
    return data;
  }
  const labels=['','过早','午市','晚市','堂食','打包'];
  const opts=(n,s)=>Array.from({length:n},(_,i)=>`<option value="${String(i+1).padStart(2,'0')}">${i+1} ${s}</option>`).join('');
  const labelOptions=()=>labels.map(t=>`<option value="${t}">${t||'未分组'}</option>`).join('');
  const birth=()=>`<div class="mc-birth"><select aria-label="生日月份" id="mc-month"><option value="">月</option>${opts(12,'月')}</select><select aria-label="生日日期" id="mc-day"><option value="">日</option>${opts(31,'日')}</select></div>`;
  function initBirth(s=''){
    const mm=$('#mc-month'),dd=$('#mc-day');
    if(!mm)return;
    if(s){mm.value=s.slice(0,2);dd.value=s.slice(3)}
    mm.onchange=()=>{
      const last=mm.value?new Date(2000,Number(mm.value),0).getDate():31;
      if(Number(dd.value)>last)dd.value='';
      Array.from(dd.options).forEach((opt,i)=>opt.disabled=i>last);
    };
    mm.onchange();
  }
  function birthday(){
    const mm=$('#mc-month').value, dd=$('#mc-day').value;
    if(!mm&&!dd)return '';
    if(!mm||!dd)throw Error('请将生日的月、日填写完整');
    return mm+'-'+dd;
  }
  const etching=`<svg class="mc-art" viewBox="0 0 250 240" fill="none" aria-hidden="true">
    <defs><linearGradient id="mc-foil" x1="0" y1="0" x2="1" y2=".8"><stop stop-color="#916a27"/><stop offset=".42" stop-color="#ffdf9a"/><stop offset=".8" stop-color="#c5a261"/><stop offset="1" stop-color="#f4d693"/></linearGradient></defs>
    <g stroke="url(#mc-foil)" stroke-linecap="round">
      <circle cx="132" cy="127" r="105" opacity=".28"/><circle cx="132" cy="127" r="98" opacity=".52" stroke-dasharray="1 5"/>
      <g stroke-width="1.4"><path d="M48 127H207C193 172 167 185 128 185S60 170 48 127Zm8 15h144M98 181v8h59v-8"/>
      <path d="M60 124c11-19 26-21 38-9m64 7c10-15 20-16 32 2m-13-11 8-10m-13 10 5-14M112 79l114-54m-110 61 117-47" />
      ${Array.from({length:9},(_,i)=>`<path d="M${91+i*7} 124c0-14 14-22 10-37q-2-9 7-9q6 0 4 10" opacity=".88"/>`).join('')}
      ${Array.from({length:7},(_,i)=>`<path d="M${60+i*10} ${149+i*4.6}h${135-20*i}" stroke-dasharray="2 4" opacity=".74"/>`).join('')}
      <path d="M75 90c-14-16 10-22 1-36m13 29c-12-11 13-17 3-32m11 11c-8-5 8-14 4-20" opacity=".65"/>
      <circle cx="164" cy="105" r="4"/><circle cx="156" cy="116" r="3"/><circle cx="169" cy="114" r="3"/>
      </g>
    </g></svg>`;
  let current,board,busy=false,serial=0,request=0,reading=0,resync=false,signature='',group='active',offset=0,rows=[],tab='pay';
  const badge=(text,cls='')=>`<span class="mc-badge ${cls}">${esc(text)}</span>`;
  const closeButton=()=>`<button class="mc-close" aria-label="关闭" data-act="close">${ic('x',21)}</button>`;
  const message=()=>'<p id="mc-alert" role="status" hidden></p>';
  function inform(text,bad=false){
    const node=$('#mc-alert');
    if(!panel.open||!node){toast(text);return}
    node.textContent=text;
    node.hidden=false;
    node.classList.toggle('mc-error',bad);
    node.scrollIntoView({block:'nearest'});
  }
  const history=(data,owner=false)=>{
    if(!data.receipts.length)return '<p class="mc-faint mc-nodata">暂时没有消费记录</p>';
    return data.receipts.map(r=>`<article class="mc-record ${r.voided?'mc-voided':''}">
      <div><b>${r.order_id?'点单 #'+r.order_id:'到店消费'}　${fmt(r.paid)}</b><p>${stamp(r.at)}</p>
        <p>原价 ${fmt(r.price)}${r.coupon?' · 生日券抵 ¥5':''}${r.spent?' · 抵扣 '+r.spent+' 分':''}</p>
        ${r.voided?`<p>${stamp(r.voided)} 已撤销</p>`:''}</div>
      <div><strong>${r.voided?'已撤销':'+'+r.earned+' 分'}</strong>
      ${owner&&data.undo===r.id&&!data.card.archived?'<button class="mc-link mc-danger" data-act="ask-void">撤销此笔</button>':''}</div>
    </article>`).join('');
  };
  const letters=d=>d.notes.map(n=>`<article class="mc-letter"><time>${stamp(n.at)} · 陶仙居</time><p>${esc(n.content)}</p></article>`).join('');
  function ticket(c){
    return `<div class="mc-ticket">
      ${etching}<span class="mc-mark">街坊专享</span>
      <h1>熟客卡</h1>
      ${!c?'<p>一碗面，一次相见。</p>':`<p>${c.archived?'已归档 · 联系店主恢复':'结账时出示卡号'}</p>
      <button data-act="show-card" aria-label="放大卡号 ${c.code}"><strong>${c.code.slice(0,3)} ${c.code.slice(3)}</strong>${ic('external',15)}</button>`}
      <div class="mc-edition">${c?'入会于 '+c.joined.slice(0,10).replace(/-/g,'.'):'陶仙居 · 鱼籽炸酱面'}</div></div>`;
  }
  const accounts=guest?window.memberAccount:null;
  function benefits(data){
    const c=data.card;
    const held=[c.held_points?c.held_points+' 积分':'',c.coupon==='订单已锁定'?'生日券':''].filter(Boolean);
    return `<div class="mc-white mc-balance">
      <div><small>可用积分</small><strong>${c.points}</strong><p>可抵 ${fmt(Math.floor(c.points/10)*100)}</p></div>
      <div><small>累计消费</small><strong>${c.visits}<i> 笔</i></strong><p>满 1 元积 1 分</p></div>
      <button class="mc-action" data-act="refresh" aria-label="刷新熟客卡">${ic('refresh',18)}</button>
    </div>
    ${data.account&&!c.archived?'<p class="mc-faint">下单可选积分和生日券，完单后自动积累积分。</p>':''}
    ${held.length?'<p class="mc-reserved">订单已预留 '+held.join(' 和 ')+'，取消订单后自动退回。</p>':''}
    ${c.archived?'<div class="mc-white mc-warn">店主已归档此卡，消费登记和提醒已暂停，积分仍保留。如需恢复，请出示卡号联系店主。</div>':`
    ${data.eligible.length||data.presented.length?`<div class="mc-white">
      <h2>今日已完成点单</h2><p>仅出示未登记的旧单。会员新单完单自动入卡，无需重复登记。</p>
      ${data.eligible.map(o=>`<div class="mc-record"><b>#${o.id} · ${fmt(o.total)}</b>
      <button class="btn" data-act="present" data-order="${o.id}">向店主出示</button></div>`).join('')}
      ${data.presented.map(o=>`<div class="mc-record"><div><b>#${o.id} · ${fmt(o.total)}</b><p>等待店主登记</p></div>
      <button class="mc-link" data-act="withdraw" data-order="${o.id}">撤回出示</button></div>`).join('')}</div>`:''}
    <div class="mc-white mc-coupon">
      <div class="mc-value"><small>¥</small>5</div>
      <div><h3>生日月专享</h3><p>满 18 元可用，<span class="mc-expiry">${c.coupon==='可使用'?'有效至 '+c.expires:'每年一次'}</span></p></div>
      ${c.birthday||c.coupon==='已核销'||c.coupon==='订单已锁定'?badge(c.coupon,c.coupon==='可使用'?'hot':''):'<button class="mc-link" data-act="manage">补填生日</button>'}
    </div>
    <div class="mc-white">
      <div class="mc-tools"><h2>到店提醒</h2>
        <button class="mc-link" data-act="subscribe">${c.subscribed?'一键退订':'订阅站内提醒'}</button>
      </div>
      <p>${c.subscribed?'已订阅':'未订阅'} · 仅发至卡内收件箱，每天至多一条。</p>
      ${letters(data)}
    </div>`}
    <div class="mc-white"><h2>消费记录</h2><p>每 10 分可抵 1 元。展示近 30 笔。</p>${history(data)}</div>
    <div class="mc-tools mc-settings">
      <button class="mc-link" data-act="manage">${ic('edit',16)} 管理熟客卡</button>
      ${data.account?'<button class="mc-link" data-act="password">'+ic('lock',16)+' 修改密码</button>':''}
    </div>`;
  }
  function renderGuest(data){
    if(current?.card&&!data.card)accounts.mode('login');
    current=data;signature=JSON.stringify(data);
    const pass=$('#mc-pass');
    pass.classList.toggle('mc-signin',!data.card);
    pass.innerHTML=ticket(data.card)+(data.card?accounts.banner(data)+benefits(data):accounts.enrollment(birth));
    if(!data.card)initBirth();
    accounts.disclosure(data);
    $('#mc-sync').hidden=true;
  }
  function editAccount(mode){
    const heading={login:'登录已有账号',bind:'绑定手机号',password:'修改密码'}[mode];
    panel.innerHTML=`<div class="mc-tools"><h2 id="mc-dialog-title">${heading}</h2>${closeButton()}</div>${accounts.edit(current,mode)}`;
    panel.showModal();
  }
  async function submitAccount(e){
    const form=e.target;
    if(!form.dataset.account)return;
    e.preventDefault();
    if(busy)return;
    busy=true;serial++;
    const error=form.querySelector('.mc-auth-error'),btn=form.querySelector('#mc-submit'),op=form.dataset.account;
    error.hidden=true;
    const html=btn.innerHTML;
    try{
      const body=accounts.fields(form,current,birthday);
      btn.disabled=true;btn.textContent='正在处理…';
      const data=await req(op,body);
      if(panel.open)panel.close();
      renderGuest(data);
      accounts.announce();
      window.scrollTo(0,0);
      toast(!data.card?'请重新登录。':({login:'登录成功',register:'注册成功，已领取熟客卡',bind:'已绑定手机号，原卡权益已保留',password:'密码已更新'})[op]);
    }catch(ex){
      error.textContent=ex.message||'暂时无法处理，请稍后重试。';error.hidden=false;
      error.scrollIntoView({block:'nearest'});
    }finally{finishAction();btn.disabled=false;btn.innerHTML=html}
  }
  function showGuest(mode){
    const c=current.card;
    panel.innerHTML=`<div class="mc-tools"><h2 id="mc-dialog-title">${mode==='manage'?'管理熟客卡':'结账时出示'}</h2>${closeButton()}</div>
      ${message()}
      ${mode==='manage'?`
        ${c.archived?'':`<div class="mc-section">
          <h3>生日月日</h3>
          <p>生日仅用于发券。更正日期不会再次发放本年已核销的生日券。</p>
          <div class="mc-tools">${birth()}<button class="btn primary" data-act="correct">保存生日</button></div>
          ${c.birthday?'<button class="mc-link" data-act="clear-birth">移除生日</button>':''}
        </div>`}
        <div class="mc-section"><h3>注销熟客卡</h3>
          <p>将停止所有提醒，清除卡片绑定、收件箱、生日与分组。剩余 ${c.points} 分和未用权益一并失效。保留历史交易核算与当年防重复用券标记。</p>
          <button class="mc-link mc-danger" data-act="ask-cancel">注销此卡</button><div id="mc-sure" hidden></div>
        </div>
      `:`<div class="mc-bigcode"><small>陶仙居 · 熟客卡</small><b>${c.code.slice(0,3)} ${c.code.slice(3)}</b>
        <span>可用 ${c.points} 分 · 生日券${c.coupon}</span></div><button class="btn primary mc-done" data-act="close">完成</button>`}`;
    panel.showModal();
    if(mode==='manage')initBirth(c.birthday);
  }
  function finishAction(){
    busy=false;
    if(resync){resync=false;poll()}
  }
  // Another tab changed the session. Drop private data before waiting for the
  // next network response, including when offline or restoring a cached page.
  function sessionChanged(){
    serial++;reading=0;
    if(current?.card){
      if(panel.open)panel.close();
      panel.replaceChildren();
      current=null;signature='';
      accounts.mode('login');accounts.disclosure({});
      $('#mc-pass').textContent='正在重新确认登录状态…';
    }
    if(busy)resync=true;else poll();
  }
  async function poll(){
    if(busy||reading||document.hidden)return;
    const version=serial,id=++request;
    reading=id;
    try{
      const data=await req('status');
      if(busy||version!==serial)return;
      const changed=!current||data.card?.code!==current.card?.code||data.account?.phone!==current.account?.phone;
      if(changed){
        if(panel.open)panel.close();
        renderGuest(data);
      }else if(data.card&&!panel.open&&JSON.stringify(data)!==signature)renderGuest(data);
      $('#mc-sync').hidden=true;
    }catch{if(version===serial)$('#mc-sync').hidden=false}
    finally{if(reading===id)reading=0}
  }


  function summary(){
    const b=board;
    const previous=b.retention, unique=b.return_days;
    const percentage=rate=>rate===null?'—':rate+'%';
    const bar=rate=>`<div class="mc-meter" aria-hidden="true"><i style="width:${rate||0}%"></i></div>`;
    $('#mc-active').textContent=b.active;$('#mc-archived').textContent=b.archived;
    const metrics=[
      ['users','在用会员',b.active,'已有 '+b.optins+' 人订阅提醒'],
      ['wallet','会员实付',fmt(b.sales),'近 '+b.days+' 天 · 优惠后实付'],
      ['ticket','生日券可用',b.cards.filter(c=>!c.archived&&c.coupon==='可使用').length,'生日当月 · 满 18 元减 5 元']
    ];
    $('#mc-dates').textContent=b.start.replaceAll('-','.')+' — '+b.end.replaceAll('-','.');
    $('#mc-summary').innerHTML=`<div class="mc-metrics">
      <div class="mc-hero"><div><span>近 ${b.days} 天复购率</span><b>${b.rate===null?'—':b.rate+'%'}</b><small>${b.repeats} 人复购 / ${b.buyers} 人消费</small></div>
        <svg aria-hidden="true" viewBox="0 0 80 80" fill="none" stroke-width="7"><circle cx="40" cy="40" r="33" stroke="#ffffff24"/>
          <circle cx="40" cy="40" r="33" pathLength="100" stroke="#f7d79d" stroke-linecap="round" stroke-dasharray="${b.rate||0} 100" transform="rotate(-90 40 40)" opacity="${b.rate?1:0}"/></svg>
      </div>
      ${metrics.map(([i,t,n,d])=>`<div class="mc-metric"><span>${ic(i)} ${t}</span><b>${n}</b><small>${d}</small></div>`).join('')}
    </div>
    <section class="mc-return mc-white" aria-label="复购与留存分析">
      <div>
        <h2>跨日复购率 <b>${percentage(unique.rate)}</b></h2>
        ${bar(unique.rate)}
        <p>${b.buyers?`${b.buyers} 位消费会员中，${unique.buyers} 位在不同日期消费，同日多单只计一天。`:'本期还没有会员消费，暂无样本。'}</p>
      </div>
      <div>
        <h2>上期顾客留存率 <b>${percentage(previous.rate)}</b></h2>
        ${bar(previous.rate)}
        <p>上期（${previous.start.slice(5).replace('-','/')} 至 ${previous.end.slice(5).replace('-','/')}）${previous.prior?`${previous.prior} 位消费会员中，${previous.returned} 位本期再次消费。`:'没有会员消费，暂无样本。'}</p>
      </div>
      <p class="mc-calculation">${ic('book',16)} 复购率按本期消费至少两笔的会员数除以本期消费会员数计算，按卡去重，含同日多单。</p>
    </section>`;
    $('#mc-formula').textContent='仅计有效消费，按北京时间汇总，排除已撤销记录。已归档、已注销卡的历史实付仍计入消费和复购统计。订阅及生日券按当前状态统计。';
  }
  function list(reset=true){
    if(!board)return;
    if(reset)offset=0;
    const q=$('#mc-search').value.replace(/\s/g,''),filter=$('#mc-flt').value,label=$('#mc-label').value,sort=$('#mc-sort').value;
    rows=board.cards.filter(c=>Boolean(c.archived)===(group==='archived')&&(c.code.includes(q)||(q.length===4&&c.phone?.endsWith(q)))&&(label==='all'||label===c.label)&&
      (filter==='all'||filter==='coupon'&&!c.archived&&c.coupon==='可使用'||filter==='repeat'&&c.purchases>=2||filter==='optin'&&c.subscribed||filter==='none'&&c.purchases===0||filter==='first'&&c.purchases===1));
    if(sort!=='recent')rows.sort((a,b)=>sort==='last'?(b.last||'').localeCompare(a.last||''):sort==='cash'?b.revenue-a.revenue:sort==='visits'?b.purchases-a.purchases:b.points-a.points);
    if(offset>=rows.length)offset=Math.max(0,Math.floor((rows.length-1)/12)*12);
    const filtered=q||filter!=='all'||label!=='all';
    $('#mc-list').innerHTML=rows.length?`<div class="mc-grid mc-table-head">
        <span>会员卡号</span><span>近 ${board.days} 天消费</span><span>最近消费</span><span>可用积分</span><span>生日券</span><span>到店提醒</span><span>操作</span></div>`
      +rows.slice(offset,offset+12).map(c=>`<div class="mc-item mc-grid">
        <div><button class="mc-id" data-code="${c.code}" data-act="info" aria-label="查看卡号 ${c.code} 的明细">
          <span class="mc-avatar">${ic('wallet',18)}</span>
          <span><strong>${c.code}</strong><small>${c.phone?'尾号 '+esc(c.phone.slice(-4)):'原卡'}${c.label?' · '+esc(c.label):''}</small></span></button></div>
        <div class="mc-revenue"><strong>${fmt(c.revenue)}</strong><small>${c.purchases} 笔</small></div>
        <span class="mc-last"><i>最近消费 </i>${c.last?c.last.slice(0,10).replaceAll('-','/'):'—'}</span>
        <span class="mc-points"><i>积分 </i>${c.points}</span>
        <div class="mc-reward"><i>生日券 </i>${c.archived?'已暂停':c.coupon==='可使用'?badge('可使用','hot'):esc(c.coupon)}</div>
        <div class="mc-opt">${c.subscribed?badge(c.today_sent?'今日已提醒':'已订阅','on'):'未订阅'}</div>
        <div class="mc-actions">${c.archived?`<button data-act="manage-owner" data-code="${c.code}">恢复会员</button>`:`<button data-act="detail" data-code="${c.code}">登记消费</button>`}
        <button data-act="info" data-code="${c.code}">详情</button></div>
      </div>`).join(''):`<section class="mc-empty">
        <span>${ic(filtered?'search':group==='active'?'users':'archive',28)}</span>
        <h3>${filtered?'没有符合条件的会员':group==='archived'?'没有已归档的会员':'还没有在用会员'}</h3>
        ${filtered?'<button class="mc-link" data-act="reset">清除筛选</button>':group==='active'?`
          <p>顾客自愿加入后，在这里查看卡号并登记消费。</p>
          <div class="mc-row"><a class="btn primary" href="/index.html#codes?join">查看入会码</a></div>`:''}
      </section>`;
    $('#mc-export').disabled=!rows.length;
    $('#mc-pages').hidden=!rows.length;
    $('#mc-pages').innerHTML=`<span>共 ${rows.length} 张卡</span><div class="mc-row"><button class="mc-action" data-act="prev" ${offset?'':'disabled'}>上一页</button><span>${offset/12+1} / ${Math.ceil(rows.length/12)}</span><button class="mc-action" data-act="next" ${offset+12>=rows.length?'disabled':''}>下一页</button></div>`;
  }
  function clearFilters(){
    $('#mc-search').value='';$('#mc-flt').value='all';$('#mc-label').value='all';
  }
  function changeGroup(key){
    group=key;
    document.querySelectorAll('[data-group]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.group===key)));
    clearFilters();list();
  }
  function exportRows(){
    if(!rows.length)return;
    const lines=[['会员卡号','状态','分组','来源','入会日期','统计起始日','统计截止日','消费笔数','实付元','最近消费','积分','生日券','提醒状态'],
      ...rows.map(c=>[c.code,c.archived?'归档':'在用',c.label,'门店',c.joined,board.start,board.end,c.purchases,(c.revenue/100).toFixed(2),c.last||'',c.points,c.archived?'暂停':c.coupon,c.subscribed?'已订阅':'未订阅'])];
    const url=URL.createObjectURL(new Blob(['\ufeff'+lines.map(line=>line.map(v=>'"'+String(v).replaceAll('"','""')+'"').join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}));
    const a=document.createElement('a');a.href=url;a.download='熟客名册-'+(group==='active'?'在用':'归档')+'-'+board.end+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1500);
  }
  async function loadBoard(reset=false){
    const n=++request,scope='live',days=Number($('#mc-days').value);
    $('#mc-refresh').disabled=true;$('#mc-export').disabled=true;
    if(!board||board.scope!==scope||board.days!==days){
      clearBoard();
      $('#mc-list').textContent='';
      $('#mc-summary').textContent='正在读取会员数据…';
    }
    try{
      const data=await req('board',{scope,days});
      if(request!==n)return;
      board=data;summary();list(reset);
    }catch(e){
      if(request!==n)return;
      clearBoard();
      $('#mc-summary').textContent='无法获取最新数据，请重新加载';
      $('#mc-list').innerHTML='<div class="mc-empty"><button class="btn" data-act="reload">重新加载名册</button></div>';
      throw e;
    }finally{if(request===n)$('#mc-refresh').disabled=false}
  }
  function clearBoard(){
    board=null;rows=[];$('#mc-pages').hidden=true;$('#mc-export').disabled=true;
    $('#mc-active').textContent=$('#mc-archived').textContent='—';
    $('#mc-dates').textContent=$('#mc-formula').textContent='';
  }
  const refresh=(reset=false)=>loadBoard(reset).catch(e=>toast(e.message));
  function amount(){
    const s=$('#mc-price').value.trim();
    if(!/^\d{1,4}(\.\d{1,2})?$/.test(s))return 0;
    const [units,parts='']=s.split('.');
    return Number(units)*100+Number(parts.padEnd(2,'0'));
  }
  function estimate(){
    const price=amount(), field=$('#mc-spend'), spent=Number(field.value), box=$('#mc-voucher');
    box.disabled=price<1800||current.card.coupon!=='可使用';
    if(box.disabled)box.checked=false;
    const coupon=box.checked, paid=price-(coupon?500:0)-spent*10;
    const max=Math.max(0,Math.floor(Math.min(current.card.points,(price-(coupon?500:0)-1)/10)/10)*10);
    const valid=!field.validity.badInput&&Number.isInteger(spent)&&spent>=0&&spent%10===0&&spent<=max&&paid>0&&price>0;
    $('#mc-max').disabled=!max&&!spent;
    $('#mc-max').textContent=spent?'清零':'全抵';
    $('#mc-max').dataset.spend=spent?0:max;
    $('#mc-discount').textContent=valid?'已抵 '+fmt(price-paid)+' · 新增 '+Math.floor(paid/100)+' 分':!$('#mc-price').value?'输入原价后核对实收':!price?'请输入有效金额，最多两位小数':'请输入不超过 '+max+' 的 10 的倍数';
    $('#mc-total').textContent=valid?fmt(paid):'—';
    $('#mc-confirm').disabled=!valid;
    return {valid,price,spent,coupon,paid};
  }
  function checkoutPanel(c){
    return `<div class="mc-form">
      ${current.presented?.length?`<label>金额来源<select id="mc-order">
        ${current.presented.map(o=>`<option value="${o.id}">顾客出示 #${o.id} · ${fmt(o.total)}</option>`).join('')}
        <option value="">另笔手工登记</option></select></label>`:'<p class="mc-tip">请先核对顾客出示的卡号和本笔原价。</p>'}
      <div class="mc-pair"><label>原价（元）<input id="mc-price" placeholder="0.00" inputmode="decimal" maxlength="7" autocomplete="off"></label>
        <label>抵扣积分<span class="mc-spend"><input id="mc-spend" type="number" min="0" step="10" max="${c.points}" placeholder="0" inputmode="numeric" ${c.points<10?'disabled':''}>
        <button id="mc-max" type="button" data-act="max">全抵</button></span></label></div>
      <p class="mc-faint">每 10 分抵 1 元，实付须大于 0 元。每实付满 1 元积 1 分。</p>
      <label class="mc-voucher"><input id="mc-voucher" type="checkbox"><span>使用生日券<small>满 18 元减 5 元 · 每年一次</small></span>${badge(c.coupon,c.coupon==='可使用'?'hot':'')}</label>
      <div class="mc-charge"><div class="mc-tools"><b>应收金额</b><strong id="mc-total"></strong></div><p id="mc-discount" role="status"></p></div>
      <button class="btn primary mc-done" id="mc-confirm" data-act="checkout">确认已收款</button>
      <p class="mc-faint mc-center">仅登记本次消费，不会向顾客扣款。</p>
    </div>`;
  }
  function notifyPanel(c){
    const allowed=c.subscribed&&!c.today_sent;
    return `<div class="mc-section">
      <h3>站内到店提醒</h3>
      <p>${!c.subscribed?'顾客未订阅，不能发送。':c.today_sent?'今天已发送，每位顾客每天至多一条。':'顾客于 '+c.consent_at+' 同意站内提醒，每天至多一条。'}</p>
      ${allowed?`<select id="mc-notice" aria-label="选择提醒"><option value="return">街坊问候</option><option value="morning">过早邀约</option><option value="noon">午餐邀约</option></select>
        <p id="mc-preview"></p><button class="btn primary mc-done" data-act="send">${ic('bell')}发送站内信</button>`:''}
      ${current.notes.length?`<h3 class="mc-separated">已投递记录</h3>${letters(current)}`:''}
    </div>`;
  }
  function adminPanel(c){
    return `<div class="mc-section">
      <h3>会员分组</h3>
      <p>仅供店内筛选，不会调整顾客的积分或订阅状态。</p>
      <div class="mc-tools"><select id="mc-edit-label" aria-label="编辑会员分组" ${c.archived?'disabled':''}>${labelOptions()}</select>
       ${!c.archived?'<button class="btn" data-act="save-label">保存分组</button>':''}</div>
      <div class="mc-rule"></div>
      <h3>${c.archived?'恢复会员':'归档会员'}</h3>
      <p>${c.archived?'恢复后可继续登记消费。顾客须主动重新订阅才能接收到店提醒。':'归档后暂停登记、退订提醒并撤回待核对的订单，保留积分和历史消费。顾客可在自己的熟客卡里注销。'}</p>
      <button class="btn ${c.archived?'primary':''}" data-act="ask-archive">${ic(c.archived?'restore':'archive')}${c.archived?'恢复会员':'归档会员'}</button>
      <div id="mc-sure" hidden></div>
      ${current.events.length?`<h3 class="mc-separated">管理记录</h3>${current.events.map(r=>`<div class="mc-record"><b>${esc(r.action)}</b><small>${stamp(r.at)}</small></div>`).join('')}`:''}
    </div>`;
  }
  function drawPanel(success=''){
    const c=current.card;
    const tabs=c.archived?[['orders','消费明细'],['manage','会员管理']]:[['pay','登记消费'],['orders','消费明细'],['inbox','到店提醒'],['manage','会员管理']];
    if(!tabs.some(([k])=>k===tab))tab='orders';
    panel.dataset.token=token();
    panel.innerHTML=`<div class="mc-drawer-top"><div class="mc-tools">
        <div><h2 id="mc-dialog-title">熟客卡 ${c.code}</h2>
          <p class="mc-faint">${c.phone?esc(c.phone):'未绑定手机号'} · ${c.joined.slice(0,10)} 入会${c.label?' · '+esc(c.label):''}</p></div>${closeButton()}</div>
        <div class="mc-strip"><div><small>可用积分</small><b>${c.points} 分</b></div><div><small>累计消费</small><b>${c.visits} 笔</b></div><div><small>生日券</small><b>${c.archived?'已暂停':c.coupon}</b></div></div>
        <div class="mc-tabs">${tabs.map(([k,t])=>`<button data-act="tab" data-tab="${k}" aria-pressed="${k===tab}">${t}</button>`).join('')}</div></div>
        <div class="mc-drawer-body">${message()}
        ${tab==='pay'?checkoutPanel(c):tab==='inbox'?notifyPanel(c):tab==='manage'?adminPanel(c):`
        <div class="mc-section"><p>展示近 30 笔消费。最近一笔登记可撤销，撤销后如需更正，请重新登记。</p>
        <div id="mc-sure" hidden></div>${history(current,true)}</div>`}</div>`;
    if(!panel.open)panel.showModal();
    if(tab==='pay'){
      ['#mc-price','#mc-spend','#mc-voucher'].forEach(s=>$(s).oninput=estimate);
      if($('#mc-order')){
        const pick=()=>{
          const selected=current.presented.find(o=>o.id===Number($('#mc-order').value));
          $('#mc-price').readOnly=Boolean(selected);
          $('#mc-price').value=selected?(selected.total/100).toFixed(2):'';
          $('#mc-spend').value='';$('#mc-voucher').checked=false;estimate();
        };
        $('#mc-order').onchange=pick;pick();
      }
      estimate();
    }
    if($('#mc-notice')){
      const preview=()=>$('#mc-preview').textContent=current.notices[$('#mc-notice').value];
      $('#mc-notice').onchange=preview;preview();
    }
    if($('#mc-edit-label'))$('#mc-edit-label').value=c.label;
    panel.scrollTop=0;
    if(success)inform(success);
  }
  function sure(text,label,op){
    const box=$('#mc-sure');box.hidden=false;
    box.innerHTML=`<p>${text}</p><div class="mc-row"><button class="btn" data-act="no">取消</button><button class="btn ${op==='restore'?'primary':'red'}" data-act="${op}">${label}</button></div>`;
    box.scrollIntoView({block:'nearest'});
  }


  async function userUpdate(action,data,note){
    const value=await req(action,{...data,code:current.card.code});
    if(panel.open)panel.close();
    renderGuest(value);toast(note);
  }
  async function update(action,data,note,next=tab){
    current=await req(action,{...data,code:current.card.code});
    tab=next;drawPanel(note);await refresh();
  }
  async function open(btn,section){
    const scope=board?.scope;
    const detail=await req('detail',{code:btn.dataset.code});
    if(!board||scope!==board.scope)return;
    current=detail;
    tab=section;drawPanel();
  }
  async function applyArchive(restore){
    await req(restore?'restore':'archive',{code:current.card.code,confirm:true});
    panel.close();toast(restore?'已恢复。提醒保持关闭。':'已归档，提醒与登记已暂停。');
    await refresh();
  }
  const actions={
    bind:()=>editAccount('bind'),
    existing:()=>editAccount('login'),
    password:()=>editAccount('password'),
    logout:async()=>{
      const value=await req('logout');
      renderGuest(value);
      accounts.announce();
      window.scrollTo(0,0);
      toast('已退出登录，会员权益已保留。');
    },
    subscribe:()=>{
      const on=!current.card.subscribed;
      return userUpdate('subscribe',{subscribed:on,previous_consent:current.card.consent},on?'已订阅站内提醒':'已退订，不再收到新提醒');
    },
    manage:()=>showGuest('manage'),
    'show-card':()=>showGuest('show'),
    correct:()=>{
      const date=birthday();if(!date)throw Error('请填写完整日期');
      return userUpdate('correct-birthday',{birthday:date,previous:current.card.birthday,confirm:true},'生日已保存');
    },
    'clear-birth':()=>sure('移除生日后，将暂停未使用的生日权益。','确认移除','remove-birth'),
    'remove-birth':()=>userUpdate('correct-birthday',{birthday:'',previous:current.card.birthday,confirm:true},'生日已移除'),
    'ask-cancel':()=>{
      sure('确认注销 '+current.card.code+'？注销后无法恢复。','确认注销','cancel-card');
      if(current.account){
        $('#mc-sure .mc-row').insertAdjacentHTML('beforebegin',accounts.closePassword());
        $('#mc-close-password').focus();
      }
    },
    'cancel-card':async()=>{
      const data={confirm:true};
      if(current.account){
        data.password=$('#mc-close-password')?.value;
        if(!data.password)throw Error('请输入登录密码。');
      }
      await userUpdate('close',data,'熟客卡已注销');
      accounts.announce();
    },
    refresh:async()=>{
      const data=await req('status');
      if(!current||current.card||data.card)renderGuest(data);
      $('#mc-sync').hidden=true;
      toast(data.card?'熟客卡已更新':'已重新连接');
    },
    present:b=>userUpdate('present',{order:Number(b.dataset.order)},'请店主核对本单金额'),
    withdraw:b=>userUpdate('withdraw',{order:Number(b.dataset.order)},'已撤回出示'),
    close:()=>panel.close(),
    detail:b=>open(b,'pay'),
    'manage-owner':b=>open(b,'manage'),
    info:b=>open(b,'orders'),
    reload:()=>refresh(),
    reset:()=>{clearFilters();list()},
    next:()=>{offset+=12;list(false);$('.mc-roster').scrollIntoView({block:'start'})},
    prev:()=>{offset=Math.max(0,offset-12);list(false);$('.mc-roster').scrollIntoView({block:'start'})},
    max:b=>{$('#mc-spend').value=b.dataset.spend;estimate()},
    tab:async b=>{
      if(tab===b.dataset.tab)return;
      const data=await req('detail',{code:current.card.code});
      if(!panel.open)return;
      current=data;tab=b.dataset.tab;drawPanel();
    },
    checkout:()=>{
      const est=estimate();
      if(!est.valid)throw Error('请核对金额或积分');
      return update('checkout',{token:panel.dataset.token,order:Number($('#mc-order')?.value)||null,
        price:est.price,spent:est.spent,coupon:est.coupon},
        '已登记 '+fmt(est.paid)+'，新增 '+Math.floor(est.paid/100)+' 分。','orders');
    },
    'ask-void':()=>sure('撤销最近一笔登记，并恢复本笔积分与生日券？','确认撤销','void'),
    no:()=>{const box=$('#mc-sure');box.hidden=true;box.replaceChildren()},
    void:()=>update('void',{id:current.undo},'已撤销本笔，积分与生日券已恢复。'),
    send:()=>update('send',{token:panel.dataset.token,consent:current.card.consent,notice:$('#mc-notice').value},'提醒已投递至顾客站内收件箱。'),
    'save-label':()=>update('label',{label:$('#mc-edit-label').value,previous:current.card.label},'分组已更新。'),
    'ask-archive':()=>current.card.archived?sure('恢复会员后不会自动订阅提醒。','确认恢复','restore'):sure('归档 '+current.card.code+' 后需恢复才能继续登记。','确认归档','archive'),
    archive:()=>applyArchive(false),
    restore:()=>applyArchive(true)
  };
  page.addEventListener('click',async e=>{
    const b=e.target.closest('[data-act]');
    if(!b||busy||b.disabled)return;
    busy=true;serial++;b.setAttribute('aria-busy','true');
    try{await actions[b.dataset.act](b)}
    catch(e){inform(e.message||'操作失败，请刷新重试',true)}
    finally{finishAction();b.removeAttribute('aria-busy')}
  });
  panel.oncancel=e=>{if(busy)e.preventDefault()};
  if(guest){
    $('#mc-pass').insertAdjacentHTML('beforebegin','<p id="mc-sync" class="mc-warn" hidden>连接中断，暂时无法确认最新的会员状态。<button class="mc-link" data-act="refresh">重试</button></p>');
    $('#mc-order-link').addEventListener('click',e=>{
      if(busy){e.preventDefault();toast('请等本次操作完成后再返回点餐。')}
    });
    page.addEventListener('submit',submitAccount);
    page.addEventListener('click',e=>{
      if(busy)return;
      const toggle=e.target.closest('[data-reveal]');
      if(toggle)return accounts.reveal(toggle);
      const mode=e.target.closest('.mc-auth-tabs [data-mode]');
      if(!mode||mode.getAttribute('aria-pressed')==='true')return;
      const existing=$('#mc-phone')?.value||'';
      accounts.mode(mode.dataset.mode);
      renderGuest(current);
      $('#mc-phone').value=existing;
    });
    panel.addEventListener('close',()=>{if(!panel.open)panel.replaceChildren()});
    poll();
    setInterval(poll,4500);
    window.addEventListener('focus',poll);
    window.addEventListener('pageshow',e=>e.persisted?sessionChanged():poll());
    document.addEventListener('visibilitychange',poll);
    window.addEventListener('storage',e=>{if(e.key==='tx.member.change')sessionChanged()});
  }else{
    shell('21','熟客经营');
    $('#mc-label').insertAdjacentHTML('beforeend',labelOptions());
    $('#mc-groups').onclick=e=>{const b=e.target.closest('[data-group]');if(b)changeGroup(b.dataset.group)};
    $('#mc-search').oninput=()=>list();
    $('#mc-flt').onchange=$('#mc-label').onchange=$('#mc-sort').onchange=()=>list();
    $('#mc-days').onchange=()=>refresh(true);
    $('#mc-refresh').onclick=()=>refresh();
    $('#mc-export').onclick=exportRows;
    window.addEventListener('focus',()=>{if(!panel.open&&!busy)refresh()});
    refresh();
    setInterval(()=>{if(!document.hidden&&!panel.open&&!busy&&!$('#mc-refresh').disabled&&!page.contains(document.activeElement?.closest('input,select,button')))refresh()},6500);
  }
  page.querySelectorAll('[data-ic]').forEach(el=>el.innerHTML=ic(el.dataset.ic));
})();
