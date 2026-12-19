/* 只在店主管理页面加载。 */
(()=>{
  const dialog=document.createElement('dialog');
  dialog.id='settlement';
  dialog.setAttribute('aria-labelledby','tx-heading');
  dialog.innerHTML='<header><h2 id="tx-heading">外卖与收款</h2><button type="button" aria-label="关闭" data-exit>×</button></header><div id="tx-content"></div><div id="tx-message" role="status"></div>';
  document.body.appendChild(dialog);
  const body=dialog.querySelector('#tx-content'),title=dialog.querySelector('h2'),message=dialog.querySelector('#tx-message');
  const escape=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const money=n=>'¥'+(n/100).toFixed(2);
  const name={wx:'微信支付',ali:'支付宝'};
  let version=0,timer,order,charge,amount,loading=false;
  async function request(method,payload={}){
    const res=await fetch('/api/business/'+method,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
    const data=await res.json();
    if(!res.ok)throw Error(data.error||'请重试');
    return data
  }
  function reset(t){
    clearTimeout(timer); version++; loading=false;
    title.textContent=t; message.textContent=''; body.innerHTML='<p>正在核对…</p>';
    if(!dialog.open)dialog.showModal();dialog.scrollTop=0;
    return version
  }
  function report(e){ message.textContent=e.message||'连接中断，请重新核对订单。' }
  function tag(reason){return '<span class="tx-tag '+(reason?'':'tx-ok')+'">'+(reason?'待配置':'已配置')+'</span>'}
  function row(label,reason,detail){
    return '<div class="tx-line"><div><strong>'+escape(label)+'</strong><small>'+escape(reason||detail)+'</small></div>'+tag(reason)+'</div>'
  }
  function selectPanel(name){
    body.querySelectorAll('[data-part]').forEach(el=>el.hidden=el.dataset.part!==name);
    body.querySelectorAll('[data-panel]').forEach(el=>el.setAttribute('aria-pressed',String(el.dataset.panel===name)));
    dialog.scrollTop=0;
  }
  async function settings(panel='orders'){
    const v=reset('外卖与收款');
    try{
      const d=await request('status');
      if(v!==version)return;
      const hooks=['/hooks/kry','/hooks/pay/wx','/hooks/pay/ali'];
      body.innerHTML='<div class="tx-switch" role="group" aria-label="管理渠道"><button data-panel="orders">外卖订单</button><button data-panel="pay">到店收款'+(d.charges.length?' · '+d.charges.length:'')+'</button><button data-panel="config">接入设置</button></div><section data-part="orders"><div class="tx-channels">'+
        d.platforms.map((p,i)=>'<div><b>'+escape(p.label)+'</b><small>'+(i===1?'原饿了么 · ':'')+p.count+' 单</small></div>').join('')+
        '</div><p>由客如云统一接入。请在平台端接单，已付款并确认的订单可同步到出餐看板。配送与退款在原平台处理。</p>'+
        row('实时推送',d.push,'等待授权门店推送')+row('已完成订单同步',d.pull,'按商家实收入账')+
        '<p>订单推送为客如云收费服务。配置状态仅表示本机参数齐全，实际权限以平台授权为准。</p>'+
        '<div class="tx-actions"><select aria-label="补单范围" id="tx-days"><option value="1">今天</option><option value="3">近 3 天</option><option value="7">近 7 天</option></select><button data-fetch '+(d.pull?'disabled':'')+'>同步已完成订单</button></div><p id="tx-summary" role="status"></p></section>'+
        (d.recent.length?'<section data-part="orders"><h3>最近的外卖订单</h3>'+d.recent.map(r=>'<div class="tx-line"><div><b>'+escape(r.label)+' · '+escape(r.number)+'</b><small>'+escape(r.updated)+' '+escape(r.problem)+'</small></div><span>'+({cancel:'已取消',new:'已接收',completed:'已完成'}[r.state]||'待核对')+'</span></div>').join('')+'</section>':'')+
        '<section data-part="pay"><h3>收款渠道</h3>'+Object.keys(name).map(k=>row(name[k],d.gateways[k],k==='wx'?'Native 扫码支付':'当面付 · 扫码支付')).join('')+
        '<p>在出餐看板选择订单，点「扫码收款」。顾客使用手机扫收银屏上的二维码。付款确认后，完单自动记入账本。</p>'+
        (d.charges.length?'<h3>待确认的收款</h3>'+d.charges.map(c=>'<div class="tx-line"><b>#'+c.oid+' · '+name[c.channel]+' '+money(c.cents)+'</b><button data-collect="'+c.oid+'">核对</button></div>').join(''):'')+
        '</section><section data-part="config"><h3>连接设置与通知地址</h3><p>在门店电脑运行「配置外卖与支付.cmd」，重启后刷新。私钥与令牌只保存在门店电脑。公网回调请配置 HTTPS 域名，并保留原始 Host。</p>'+
        hooks.map((h,i)=>'<small>'+['客如云','微信支付','支付宝'][i]+'</small><code>'+escape(d.base||'https://你的域名')+h+'</code>').join('')+
        '<p>微信请开通 Native 支付，支付宝请签约当面付。外卖需取得客如云的渠道授权。详细步骤见交付目录中的《外卖与收款》。</p></section><div class="tx-actions"><button data-reload>重新检查配置</button><a href="/kitchen.html#orders">出餐看板 →</a></div>';
      selectPanel(panel);
    }catch(e){if(v===version){body.innerHTML='<button data-reload>重新检查</button>';report(e)}}
  }
  function qr(text){
    const q=new QRCode(0,1);q.addData(text);q.make();
    const n=q.getModuleCount(),s=n+8;
    let path='';
    for(let r=0;r<n;r++)for(let c=0;c<n;c++)if(q.isDark(r,c))path+='M'+(4+c)+' '+(4+r)+'h1v1h-1z';
    return '<svg class="tx-code" role="img" aria-label="付款二维码" viewBox="0 0 '+s+' '+s+'" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="#fff"/><path d="'+path+'" fill="#000"/></svg>'
  }
  async function inspect(id){
    const v=reset('订单 #'+id+' · 扫码收款');
    order=id;
    try{
      const d=await request('inspect',{id});
      if(v!==version)return;
      amount=d.cents;
      if(d.charge.state!=='none')return show(d.charge);
      body.innerHTML='<div class="tx-center"><small>本单应收</small><strong class="tx-value">'+money(amount)+'</strong></div><p>核对金额后选择渠道生成收款码。请让顾客直接扫码。</p>'+
        Object.keys(name).map(k=>'<button class="tx-choice" data-create="'+k+'" '+(d.gateways[k]||amount<=0?'disabled':'')+'><b>'+name[k]+'</b><span>'+(d.gateways[k]?'待配置':'生成收款码 →')+'</span></button>').join('')+
        '<button data-pay-settings>查看收款渠道设置</button>'
    }catch(e){if(v===version){body.textContent='';report(e)}}
  }
  function show(c){
    clearTimeout(timer);
    charge=c;
    if(c.state==='closed'||c.state==='none'){
      body.innerHTML='<p>本次收款已关闭。</p><button data-collect="'+order+'">重新选择渠道</button>';return
    }
    const paid=c.state==='paid';
    body.innerHTML='<div class="tx-center"><strong>'+name[c.channel]+' · '+(paid?'已收款':'等待付款')+'</strong><strong class="tx-value">'+money(c.cents)+'</strong>'+
      (paid?'<p>已确认到账。请按出餐进度完单。</p>':c.code?qr(c.code)+'<small>请用'+name[c.channel]+'扫码，二维码约 '+Math.ceil(c.left/60)+' 分钟内有效</small>':'<p>收款码已过期或尚未确认，请先查单。</p>')+
      '<small>商户单号 '+escape(c.out_no)+'</small>'+(paid?'<small>平台交易号 '+escape(c.transaction)+'</small>':'')+'</div>'+
      (paid?'<button data-exit>返回</button>':'<div class="tx-actions"><button data-query>查询到账</button><button data-stop>关闭收款单</button></div><p>退出窗口不撤销收款。更换渠道或改付现金前，请先确认关单成功。</p>');
    if(!paid&&c.left>0)timer=setTimeout(()=>update('query'),Math.min(c.left*1000,5000))
  }
  async function update(method,channel){
    if(loading)return;
    const v=version;
    loading=true;clearTimeout(timer);
    message.textContent=method==='create'?'正在提交收款请求…':'正在核对…';
    try{
      const result=await request(method,{id:order,channel,cents:amount,out_no:charge?.out_no});
      if(v!==version)return;
      message.textContent='';
      show(result);
    }catch(e){
      if(v!==version)return;
      if(method==='create')await inspect(order);
      if(method==='query'&&v===version)timer=setTimeout(()=>inspect(order),10000);
      report(e)
    }finally{if(v===version)loading=false}
  }
  document.addEventListener('click',async e=>{
    const b=e.target.closest('button');if(!b)return;
    const d=b.dataset;
    if('business' in d)return settings();
    if(dialog.contains(b)&&'panel' in d)return selectPanel(d.panel);
    if('paySettings' in d)return settings('pay');
    if(dialog.contains(b)&&'reload' in d)return settings(body.querySelector('[data-panel][aria-pressed=true]')?.dataset.panel);
    if(d.collect)return inspect(+d.collect);
    if(!dialog.contains(b))return;
    if('exit' in d)return dialog.close();
    if('create' in d)return update('create',d.create);
    if('query' in d)return update('query');
    if('stop' in d&&confirm('确认关闭本次收款？请先确认顾客没有正在支付。'))return update('close');
    if('fetch' in d){
      const v=version;
      if(!confirm('将把选定日期的已完成外卖订单写入历史订单和我的账本，确认继续？'))return;
      b.disabled=true; b.textContent='正在同步…';
      try{
        const r=await request('sync',{days:+dialog.querySelector('#tx-days').value});
        if(v!==version)return;
        await settings();
        const p=dialog.querySelector('#tx-summary');
        if(p)p.textContent='新增 '+r.added+' 单，更新 '+r.updated+' 单，跳过 '+r.skipped+' 单，待核对 '+r.conflicts+' 单。'
      }catch(err){if(v===version){report(err);b.disabled=false;b.textContent='再次同步'}}
    }
  });
  dialog.addEventListener('click',e=>{if(e.target.closest('a'))dialog.close()});
  dialog.addEventListener('close',()=>{version++;clearTimeout(timer);body.replaceChildren()});
})();
