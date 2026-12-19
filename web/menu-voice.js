/* Customer menu dictation and playback. No cloud speech fallback. */
(() => {
 'use strict';
 const $ = id => document.getElementById(id);
 const panel = $('askBox'), form = $('ask'), query = $('query');
 const AudioCtx = window.AudioContext || window.webkitAudioContext;
 const direct = !!(AudioCtx && navigator.mediaDevices?.getUserMedia && window.isSecureContext !== false);
 const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
 const localSR = SR && 'processLocally' in SR.prototype;
 const endpoint = '/api/shop/voice', maxSeconds = 12;
 let session = null, stopPlayback = null, ready = null, autoRead = false, checking = false, fromVoice = false;
 const box = document.createElement('section');
 box.className = 'menu-voice';
 box.setAttribute('aria-label','语音问菜单');
 box.innerHTML =
   '<div class="mv-row"><button type="button" class="btn" id="mv-start" aria-describedby="mv-help"></button>'+
   '<button type="button" class="btn" id="mv-file">选录音</button>'+
   '<button type="button" class="btn" id="mv-cancel" hidden>取消</button></div>'+
   '<input type="file" accept="audio/*,.m4a,.wav,.mp3,.aac,.webm,.ogg" id="mv-picker" hidden>'+
   '<input type="file" accept="audio/*" capture="user" id="mv-capture" hidden>'+
   '<small id="mv-help"></small><small id="mv-status" role="status"></small>';
 form.before(box);
 const mic = $('mv-start'), file = $('mv-file'), cancel = $('mv-cancel');
 const hint = $('mv-help'), status = $('mv-status');
 const isCurrent = s => session === s && panel.open;
 const micLabel = label => {mic.innerHTML = icon('mic',21) + label};
 const safeHint = '请用键盘上的麦克风说话，再点「问一问」。';
 function idle() {
  const useDevice = ready === false && localSR && direct;
  const useKeyboard = !useDevice && (!AudioCtx || ready === false);
  mic.disabled = false;
  micLabel(useKeyboard ? '用输入法说话' : direct ? '语音提问' : '录音提问');
  mic.setAttribute('aria-pressed','false');
  file.hidden = !AudioCtx || ready === false;
  cancel.hidden = true;
  hint.textContent = useDevice ? '使用设备的中文离线听写，最多 12 秒。' :
    useKeyboard ? safeHint :
    (direct ? '说完点「说好了」，最多 12 秒。' : '用手机录音或选一段 12 秒内的录音。') +
    '语音发到门店电脑识别，不保存录音。' + (!window.isSecureContext ? '当前为 HTTP，请勿透露隐私。' : '');
 }
 function release(s) {
  clearTimeout(s.limit);
  clearInterval(s.timer);
  s.stream?.getTracks().forEach(t=>{t.onended=null;t.stop()});
  if (s.node) {s.node.onaudioprocess=null;s.node.disconnect()}
  s.source?.disconnect();
  if (s.context && s.context.state !== 'closed') s.context.close().catch(()=>{});
  if (s.rec) {
   s.rec.onresult=s.rec.onend=s.rec.onerror=s.rec.onstart=null;
   try {s.rec.abort()} catch {}
  }
  s.context=s.node=s.stream=s.source=s.rec=null;
 }
 function reset(message='') {
  const previous = session;
  session = null;
  if (previous) release(previous);
  idle();
  status.textContent = message;
 }
 function stop() {
  if (session) reset();
  if (stopPlayback) stopPlayback();
 }
 function begin() {
  stop();
  autoRead=false;
  $('answer').hidden=true;
  panel.dispatchEvent(new Event('voicebegin'));
  session = {};
  cancel.hidden = false;
  file.hidden = true;
  mic.disabled = true;
  status.textContent = '';
  return session;
 }
 function submit(s,text) {
  if (!isCurrent(s)) return;
  text = String(text||'').trim();
  if (!text) return reset('没听清，请重说或直接打字。');
  if (text.length > query.maxLength) return reset('这句话太长了，请分开提问。');
  reset('已识别，可在下方修改后再问。');
  query.value = text;
  fromVoice = true;
  try {
   if (form.requestSubmit) form.requestSubmit();
   else form.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));
  } finally {fromVoice=false}
 }
 function timed(s,finish) {
  const started = Date.now();
  micLabel('说好了');
  mic.disabled = false;
  mic.setAttribute('aria-pressed','true');
  s.finish = () => {
   if (!isCurrent(s) || !s.finish) return;
   s.finish = null;
   clearInterval(s.timer);
   clearTimeout(s.limit);
   mic.disabled = true;
   mic.setAttribute('aria-pressed','false');
   micLabel('听写中…');
   status.textContent = '正在识别，请稍候。';
   finish();
  };
  const tick = () => {
   status.textContent = '正在听，请说话。还可说 ' + Math.max(0,maxSeconds-Math.floor((Date.now()-started)/1000)) + ' 秒。';
  };
  tick();
  s.timer = setInterval(tick,1000);
  clearTimeout(s.limit);
  s.limit = setTimeout(s.finish,maxSeconds*1000);
 }
 function onDevice(s) {
  try {
   const rec = s.rec = new SR();
   rec.lang = 'zh-CN';
   rec.processLocally = true;
   rec.continuous = false;
   rec.onstart = () => {
    if (isCurrent(s)) timed(s,()=>{
     s.limit = setTimeout(()=>{if (isCurrent(s)) reset('设备听写超时。'+safeHint)},7000);
     try {rec.stop()} catch {reset(safeHint)}
    });
   };
   rec.onerror = ev => {
    if (isCurrent(s)) reset((ev.error==='not-allowed' ? '未获麦克风权限。' : '设备中文离线听写不可用。')+safeHint);
   };
   rec.onend = () => {if (isCurrent(s)) reset('没听清，请重说或直接打字。')};
   rec.onresult = e => submit(s,e.results[0][0].transcript);
   rec.start();
  } catch {reset('设备听写不可用。'+safeHint)}
 }
 // Convert in the browser. Filenames, metadata and original files never go to the shop.
 async function transcribe(s,samples,rate) {
  release(s);
  if (!isCurrent(s)) return;
  const n = Math.floor(samples.length * 16000/rate);
  if (n < 6400 || n > 16000*maxSeconds) return reset('请录制 1 至 12 秒的提问。');
  const pcm = new DataView(new ArrayBuffer(2*n));
  let peak = 0;
  for (let i=0;i<n;i++) {
   const start=Math.floor(i*rate/16000),end=Math.max(start+1,Math.floor((i+1)*rate/16000));
   let sum=0;
   for (let j=start;j<end;j++) sum+=samples[j];
   const sample = Math.max(-1,Math.min(1,sum/(end-start)));
   peak = Math.max(peak,Math.abs(sample));
   pcm.setInt16(i*2,Math.round(sample*32767),true);
  }
  if (peak < .01) return reset('声音太小了，请靠近麦克风重说。');
  const raw = new Uint8Array(pcm.buffer);
  let bytes = '';
  for (let i=0;i<raw.length;i+=8192) bytes+=String.fromCharCode(...raw.subarray(i,i+8192));
  micLabel('听写中…');
  mic.disabled = true;
  cancel.textContent = '忽略结果';
  status.textContent = '门店正在识别语音，请稍候。';
  try {
   const reply = await api(endpoint,{pcm:btoa(bytes)});
   submit(s,reply.text);
  } catch (e) {
   if (isCurrent(s)) reset(e.message);
  }
 }
 async function record() {
  const s = begin();
  status.textContent = '请允许使用麦克风。';
  s.limit=setTimeout(()=>{if(isCurrent(s)) reset('麦克风未开启。'+safeHint)},20000);
  if (ready===false && localSR) return onDevice(s);
  try {
   const ctx = s.context = new AudioCtx();
   await ctx.resume();
   if (!isCurrent(s)) return;
   const stream = await navigator.mediaDevices.getUserMedia({audio:{channelCount:1,noiseSuppression:true,echoCancellation:true}});
   if (!isCurrent(s)) {stream.getTracks().forEach(t=>t.stop());return}
   s.stream=stream;
   const source = s.source = ctx.createMediaStreamSource(stream);
   // Mono samples, with silent output so the restaurant never hears a feedback loop.
   const node = s.node = ctx.createScriptProcessor(2048,1,1);
   const chunks = [], rate=ctx.sampleRate;
   let length=0;
   node.onaudioprocess = event => {
    if (!isCurrent(s)) return;
    const block = event.inputBuffer.getChannelData(0).slice(0,rate*maxSeconds-length);
    chunks.push(block);
    length+=block.length;
    if (length>=rate*maxSeconds) s.finish?.();
   };
   stream.getAudioTracks()[0].onended=()=>{if(isCurrent(s)) reset('麦克风已断开，请重试。')};
   source.connect(node);node.connect(ctx.destination);
   timed(s,()=>{
    const samples=new Float32Array(length);
    let offset=0;
    for(const chunk of chunks){samples.set(chunk,offset);offset+=chunk.length}
    transcribe(s,samples,rate);
   });
  } catch (error) {
   if (isCurrent(s)) reset((error.name==='NotAllowedError' ? '未获麦克风权限。' : '麦克风未能开启。')+'可选录音或用键盘输入。');
  }
 }
 function choose(input) {
  stop();
  status.textContent='请选择短录音。若无法录音，可直接使用键盘语音输入。';
  input.value='';
  input.click();
 }
 async function fromFile(ev) {
  const input = ev.currentTarget, selected = input.files[0];
  input.value='';
  if (!selected || !panel.open) return;
  if (selected.size > 3000000 || !selected.size) return reset('请选择 3 MB 内的短录音。');
  const s=begin();
  status.textContent='正在读取录音…';
  try {
   const ctx = s.context = new AudioCtx();
   const buffer = await ctx.decodeAudioData(await selected.arrayBuffer());
   if (!isCurrent(s)) return;
   if (buffer.duration < .4 || buffer.duration > maxSeconds) return reset('请选 1 至 12 秒的录音。');
   const samples = buffer.getChannelData(0).slice(), rate=buffer.sampleRate;
   release(s);
   micLabel('发送提问');
   mic.disabled=false;
   status.textContent='录音 '+buffer.duration.toFixed(1)+' 秒。确认将语音发到门店电脑识别？';
   s.finish=()=>{
    s.finish=null;
    transcribe(s,samples,rate);
   };
  } catch {if (isCurrent(s)) reset('无法读取这段录音，请换用 WAV、MP3 或键盘输入。')}
 }
 mic.onclick = () => {
  if (session) return session.finish?.();
  cancel.textContent = '取消';
  if (direct && (ready!==false || localSR)) return record();
  if (AudioCtx && ready!==false) return choose($('mv-capture'));
  query.focus();
  status.textContent='说完可修改文字，再点「问一问」。';
 };
 file.onclick=()=>{cancel.textContent='取消';choose($('mv-picker'))};
 $('mv-picker').onchange=$('mv-capture').onchange=fromFile;
 cancel.onclick=()=>reset(cancel.textContent==='取消'?'已取消。':'已忽略本次识别结果。');
 // A typed question, another shortcut or closing the dialog supersedes the recording.
 form.addEventListener('submit',()=>{autoRead=fromVoice;if (!autoRead) reset()},true);
 query.addEventListener('input',()=>{autoRead=false;reset()});
 $('prompts')?.addEventListener('click',()=>{autoRead=false;reset()},true);
 panel.addEventListener('close',()=>{stop();stopPlayback=null;autoRead=false;reset()});
 document.addEventListener('visibilitychange',()=>{
  if(document.hidden) {stop();autoRead=false}
 });
 $('assistant')?.addEventListener('click',async()=>{
  if (checking) return;
  checking=true;
  try {ready=(await api(endpoint,{check:true})).ready}
  catch {ready=null}
  finally {checking=false;if(!session) idle()}
 });
 idle();

 function bind(btn,answer,live) {
  stop();
  const automatic=autoRead;
  autoRead=false;
  const halt = document.createElement('button');
  halt.type='button';
  halt.id='mv-stop';
  halt.className='btn';
  halt.textContent='停止朗读';
  btn.after(halt);
  let player=null, utterance=null, phase='idle', timeout;
  function render(next,message) {
   clearTimeout(timeout);
   phase=next;
   halt.hidden=next==='idle';
   btn.disabled=next==='loading';
   btn.setAttribute('aria-pressed',String(next==='playing'));
   const label={idle:'听推荐',playing:'暂停朗读',paused:'继续朗读',loading:'准备中…'}[next];
   btn.innerHTML=icon('sound')+label;
   live.textContent=message;
  }
  function clearPlayer() {
   if (!player) return;
   player.onplaying=player.onended=player.onerror=null;
   player.pause();player=null;
  }
  function done(message='') {
   clearPlayer();
   if (utterance) {
    utterance.onstart=utterance.onend=utterance.onerror=null;
    window.speechSynthesis.cancel();
    utterance=null;
   }
   render('idle',message);
  }
  function reading(){render('playing','正在朗读')}
  function deviceFallback(){
   if (phase==='idle'||utterance) return;
   clearPlayer();
   const synth=window.speechSynthesis;
   const voice=synth?.getVoices().find(v=>v.localService&&v.lang?.startsWith('zh'));
   if (!voice||!window.SpeechSynthesisUtterance) return done('暂时无法朗读，请看文字或请店员帮忙。');
   try {
    utterance=new SpeechSynthesisUtterance(answer.msg);
    utterance.voice=voice;utterance.lang=voice.lang;utterance.rate=.93;
    utterance.onstart=reading;
    utterance.onend=()=>done();
    utterance.onerror=()=>done('设备朗读不可用，请查看文字。');
    render('loading','正在切换到设备朗读…');
    timeout=setTimeout(()=>done('设备未响应，请查看文字。'),7000);
    synth.resume();synth.speak(utterance);
   } catch {done('设备朗读不可用，请查看文字。')}
  }
  function play() {
   render('loading','正在准备朗读…');
   if (utterance) {window.speechSynthesis.resume();reading();return}
   if (!answer.voice || !window.Audio) return deviceFallback();
   const audio = player || (player=new Audio(answer.voice));
   audio.setAttribute('playsinline','');
   audio.setAttribute('webkit-playsinline','');
   audio.onplaying=reading;
   audio.onended=()=>done();
   audio.onerror=deviceFallback;
   timeout=setTimeout(deviceFallback,12000);
   try {
    audio.play()?.catch(error=>{
     if (player!==audio) return;
     if (error.name==='NotAllowedError') done('点「听推荐」即可播放。');
     else deviceFallback();
    });
   } catch {deviceFallback()}
  }
  stopPlayback=()=>done();
  halt.onclick=()=>done();
  btn.onclick=()=>{
   if (phase!=='playing') return play();
   if (player) player.pause();
   else if (utterance) window.speechSynthesis.pause();
   render('paused','已暂停');
  };
  done();
  if (automatic) {
   $('answer').scrollIntoView?.({block:'nearest'});
   play();
  }
 }
 window.menuVoice={stop,bind};
})();
