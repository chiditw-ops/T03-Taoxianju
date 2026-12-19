/* The account forms only exist on the customer page. */
window.memberAccount = (() => {
  'use strict';
  const params = new URLSearchParams(location.search);
  const order = new URL('/order.html',location.origin);
  const table = params.get('table');
  if (params.has('table')){
    const valid=params.getAll('table').length===1 && /^[\u4e00-\u9fffA-Za-z0-9_-]{1,12}$/.test(table);
    // An invalid scan must still stop checkout when the customer returns.
    order.searchParams.set('table',valid?table:'');
  }
  const link=document.getElementById('mc-order-link');
  link.href=order.pathname+order.search;
  if (order.searchParams.has('table')) link.firstChild.nodeValue='返回点餐 ';
  const bigButton=document.getElementById('mc-big');
  function scale(big){
    document.getElementById('loyalty').classList.toggle('mc-large',big);
    bigButton.setAttribute('aria-pressed',String(big));
    bigButton.textContent=big?'标准字':'大字版';
  }
  try{scale(localStorage.getItem('txo.big')==='true')}catch{}
  bigButton.onclick=()=>{
    const big=bigButton.getAttribute('aria-pressed')!=='true';
    scale(big);
    try{localStorage.setItem('txo.big',String(big))}catch{}
  };
  let register = params.get('register')==='1';
  const privacy = window.isSecureContext ? '' :
    '<p class="mc-network">此页面使用 HTTP，连接未加密。请在可信网络使用专用密码。</p>';
  const phone = () => `<label class="mc-field" for="mc-phone">手机号</label>
    <input id="mc-phone" type="tel" name="username" inputmode="tel" placeholder="请输入大陆手机号" maxlength="24"
      required autocomplete="username" autocapitalize="off" spellcheck="false">`;
  const secret = (id,title,placeholder,fresh) => `<label class="mc-field" for="${id}">${title}</label>
    <div class="mc-secret"><input id="${id}" name="${id}" type="password" required maxlength="64"
      autocomplete="${fresh?'new-password':'current-password'}" placeholder="${placeholder}" autocapitalize="off" spellcheck="false">
      <button type="button" aria-label="显示${title}" aria-pressed="false" data-reveal="${id}">${icon('eye',20)}</button></div>`;
  const credentials = (fresh) => secret('mc-password',fresh?'设置密码':'登录密码',fresh?'请设 8–64 位专用密码':'请输入密码',fresh);
  const notice = '<p class="mc-private">手机号仅作登录账号，未核验归属，不发短信。</p>';
  const submit = name => `<p class="mc-auth-error" role="alert" hidden></p>
    <button type="submit" id="mc-submit" class="btn primary">${name} ${icon('arrowRight',18)}</button>`;
  function enrollment(birth){
    return `<div class="mc-white mc-apply">
      <div class="mc-auth-tabs" role="group" aria-label="会员账户">
        <button id="mc-login-tab" data-mode="login" aria-pressed="${!register}">会员登录</button>
        <button id="mc-register-tab" data-mode="register" aria-pressed="${register}">注册会员</button>
      </div>
      <form data-account="${register?'register':'login'}" method="post" novalidate>
        ${phone()}${credentials(register)}
        ${register?`<div class="mc-tools mc-bday"><label for="mc-month">生日 <small>选填</small></label>${birth()}</div>
          <label class="mc-check"><input type="checkbox" id="mc-want"><span>同意接收到店提醒
          <small>仅发至卡内收件箱，每天至多一条，随时可退订。</small></span></label>`:''}
        ${privacy}${submit(register?'自愿注册并领卡':'登录熟客卡')}
        ${notice}
      </form></div>
      <section class="mc-white mc-perks" aria-label="熟客权益">
        <div class="mc-benefit"><i>${icon('wallet',20)}</i><div><strong>消费攒积分</strong><p>实付每满 1 元积 1 分，每 10 分抵 1 元。</p></div></div>
        <div class="mc-benefit"><i>${icon('ticket',20)}</i><div><strong>生日月领 5 元券</strong><p>满 18 元可用，每年一次，可叠加积分。</p></div></div>
      </section>`;
  }
  function banner(data){
    if(data.account)return `<div class="mc-tools mc-profile">
      <span>${icon('users',17)} ${esc(data.account.phone)}</span>
      <button class="mc-link" data-act="logout">${icon('exit',17)}退出登录</button></div>`;
    const login='<button class="mc-link" data-act="existing">登录已有账号</button>';
    if(data.card.archived)return login;
    return `<div class="mc-white mc-old"><div><b>将熟客卡绑定到手机号</b><p>原卡号、权益和订单会随账号保留，换设备也可登录。</p></div>
      <div><button class="btn primary" data-act="bind">绑定手机</button>${login}</div></div>`;
  }
  function edit(data,mode){
    const changing=mode==='password';
    const hint=changing?'当前账号 '+esc(data.account.phone)+'，改密后其他设备需重新登录。':
      mode==='login'?'原卡留在当前浏览器，退出登录后可继续使用。两张卡的积分和订单不会合并。':
      '绑定后，原卡的积分、生日券和订单将随账号保留。';
    const button=changing?'保存新密码':mode==='login'?'登录熟客卡':'绑定并登录';
    return `<p class="mc-form-hint">${hint}</p>
      <form data-account="${mode}" method="post" novalidate>
        ${!changing?phone()+credentials(mode==='bind'):
          secret('mc-current','原密码','请输入当前密码',false)+
          secret('mc-password','新密码','请设 8–64 位专用密码',true)+
          secret('mc-confirm','确认新密码','再次输入新密码',true)}
        ${privacy}${submit(button)}${changing?'':notice}
      </form>`;
  }
  function fields(form,data,birthday){
    const mode=form.dataset.account;
    const val=id=>form.querySelector('#mc-'+id)?.value;
    const fail=(id,message)=>{form.querySelector('#mc-'+id)?.focus();throw Error(message)};
    const body={password:val('password')};
    if(mode!=='password'){
      body.phone=val('phone').trim().replace(/[\s-]/g,'').replace(/^\+86/,'');
      if(!/^1[3-9][0-9]{9}$/.test(body.phone))fail('phone','请输入 11 位大陆手机号，支持 +86。');
    }
    if(mode==='password'){
      body.current_password=val('current');
      if(!body.current_password)fail('current','请输入原密码。');
    }
    if(!body.password||body.password.length<8||body.password.length>64||!body.password.trim())
      fail('password','请填写 8–64 位密码。');
    if(mode==='password'){
      if(body.password===body.current_password) fail('password','新密码不能与原密码相同。');
      if(body.password!==val('confirm'))fail('confirm','两次输入的新密码不同，请再确认。');
    }
    if(mode==='bind'||mode==='password')body.code=data.card.code;
    if(mode==='register')Object.assign(body,{agree:true,birthday:birthday(),subscribed:form.querySelector('#mc-want').checked});
    return body;
  }
  function mode(next){
    register=next==='register';
    const u = new URL(location.href);
    if(register)u.searchParams.set('register','1');else u.searchParams.delete('register');
    try{history.replaceState(null,'',u.pathname+u.search)}catch{}
  }
  function reveal(btn){
    const field=document.getElementById(btn.dataset.reveal);
    const visible=field.type==='password';
    field.type=visible?'text':'password';
    btn.setAttribute('aria-pressed',String(visible));
    btn.setAttribute('aria-label',(visible?'隐藏':'显示')+document.querySelector('label[for="'+field.id+'"]').textContent);
  }
  function announce(){
    try{localStorage.setItem('tx.member.change',String(Date.now())+'-'+Math.random())}catch{}
  }
  function disclosure(data){
    document.getElementById('mc-disclosure').textContent=data.account?'退出后仍可在原设备查看登录前的游客订单。使用公共设备时，请记得退出。':
      data.card?'暂仅绑定当前浏览器。绑定手机前，请保留本站 Cookie。':'入会自愿，直接点餐也可以。';
  }
  return {enrollment,banner,edit,fields,mode,reveal,announce,disclosure,
    closePassword:()=>secret('mc-close-password','登录密码','输入密码确认注销',false)};
})();
