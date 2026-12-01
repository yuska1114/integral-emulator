// SPDX-License-Identifier: GPL-3.0-or-later
import {Controller,DEFAULT_KEYS} from './controller.js';
import {RoomMedia} from './room-media.js';
import {RoomRemote} from './room-remote.js';
import {RoomHost} from './room-host.js';
import {RoomHostEncoder} from './room-host-media.js';
import {fitGameCanvas,positionCanvasOverlay} from './screen.js';
export function mountRoomUI(options){
  const create=document.createElement('section');create.id='room-create-screen';create.className='screen menu';create.hidden=true;
  create.innerHTML=`<button id="room-create-link">LINK CABLE ROOM</button><button id="room-create-n64" disabled>N64 ROOM<small>PWAでは非対応</small></button><p class="help">SELECT ROOM MODE</p><p id="room-create-status" role="status"></p><button id="room-create-back" class="quiet">BACK</button>`;
  const join=document.createElement('section');join.id='room-join-screen';join.className='screen';join.hidden=true;
  join.innerHTML=`<form id="room-join-form" novalidate><label>ROOM CODE<input id="room-code" type="text" inputmode="numeric" autocomplete="off" maxlength="5" pattern="[1-9][0-9]{4}" placeholder="-----" aria-describedby="room-code-help room-save-notice"></label><p id="room-code-help" class="help">5 DIGITS</p><div id="room-save-notice" class="room-save-notice"><h2>SAVE DATA NOTICE</h2><p>通信プレイ開始時、選択したSAVを一時的にROOMのHostへ送信します。公式クライアントはエミュレーターのメモリ上でのみ使用し、Hostの端末にファイルとして保存しません。信頼できる相手から受け取ったROOM CODEで参加してください。</p></div><p id="room-join-status" role="status"></p><button id="room-join" class="primary" type="submit">JOIN</button><button id="room-join-back" class="quiet" type="button">BACK</button></form>`;
  const lobby=document.createElement('section');lobby.id='room-screen';lobby.className='screen';lobby.hidden=true;lobby.setAttribute('aria-labelledby','room-heading');
  lobby.innerHTML=`<h2 id="room-heading" hidden>ROOM CODE -----</h2><div id="room-members" aria-live="polite"></div>
    <div class="room-slot-row"><label id="room-slot-label1">USER1 GB SLOT</label><div id="room-slot-value1"><select id="room-slot"></select><span id="room-peer-slot1"></span></div></div>
    <div class="room-slot-row"><label id="room-slot-label2">USER2 GB SLOT</label><div id="room-slot-value2"><span id="room-peer-slot2"></span></div></div>
    <div class="room-setting-row"><label for="room-mode">SAVE</label><select id="room-mode" disabled><option value="battle">SAVE OFF</option><option value="trade">SAVE ON</option></select><p id="room-mode-description" class="help"></p></div>
    <div class="room-ready-row"><button id="room-ready" class="primary">READY</button><p id="room-phase" role="status"></p></div>
    <label for="room-chat-log">CHAT LOG</label><div id="room-chat-log" role="log" aria-live="polite" tabindex="0"></div>
    <form id="room-chat-form"><label for="room-chat-input">CHAT INPUT</label><div class="room-chat-input-row"><input id="room-chat-input" maxlength="160" autocomplete="off"><button id="room-chat-send" type="submit">SEND</button></div></form>
    <p id="room-status" role="status"></p><button id="room-back" class="quiet">BACK</button>`;
  const game=document.createElement('section');game.id='room-game-screen';game.className='screen game-frame';game.hidden=true;
  game.innerHTML=`<nav class="game-header"><span>GB ROOM · <small id="room-connection-state" aria-live="polite">READY</small></span><button id="room-menu-open" aria-label="ROOMメニュー">☰</button></nav><div class="game-display"><canvas id="room-display" width="160" height="144"></canvas><button id="room-resume-display" class="resume-overlay" aria-label="ROOMを再開" hidden><span aria-hidden="true">▶</span><small>タップして再開</small></button></div>`;
  const controls=document.querySelector('#touch-controls').cloneNode(true);controls.id='room-touch-controls';game.append(controls);
  const menu=document.createElement('dialog');menu.id='room-game-menu';menu.innerHTML=`<p id="room-menu-note">メニュー中もHost側のゲームは進行します。</p><p id="room-game-status" role="status"></p><button id="room-menu-close">CLOSE</button><button id="room-finish" hidden>FINISH ROOM</button><button id="room-reconnect">RECONNECT</button><button id="room-exit">EXIT ROOM</button>`;
  document.querySelector('#app').append(create,join,lobby,game,menu);
  const $=id=>document.getElementById(id);let room=null,remote=null,timer=null,busy=false,connecting=false,sessionID=null,menuInput=false,generation=0,admitting=false,lobbyNumber=null,resumePending=false;
  const controller=new Controller(controls,()=>Boolean(remote?.running&&!menu.open&&!menuInput));controller.setRoomMode(true);
  const status=(text,error=false)=>{for(const id of ['room-create-status','room-join-status','room-status','room-game-status']){$(id).textContent=text;$(id).classList.toggle('error',error);}$('room-connection-state').textContent=error?'DISCONNECTED':/^(Trade完了|Battleが終了)/.test(text)?'FINISHED':remote?.terminal?'FINISHING':remote?.running?'CONNECTED':'CONNECTING';if((error||remote?.terminal)&&!game.hidden&&!menu.open)menu.showModal();updateResumeOverlay();};
  const media=new RoomMedia($('room-display'),error=>{remote?.fail(error);menu.showModal();},()=>renderLayout());
  function updateResumeOverlay(){
    const overlay=$('room-resume-display');
    overlay.hidden=game.hidden||!remote||remote.running||remote.closed||remote.terminal||menu.open;
    if(overlay.hidden)return;
    const pending=connecting||resumePending||Boolean(remote.connectFlight)||remote.ws?.readyState===WebSocket.CONNECTING;
    overlay.disabled=pending;overlay.querySelector('small').textContent=pending?'再接続しています…':'タップして再開';
    positionCanvasOverlay(overlay,$('room-display'));
  }
  function renderLayout(){if(game.hidden)return;fitGameCanvas($('room-display'));options.place(game,controls,$('room-display'));updateResumeOverlay();}
  new ResizeObserver(renderLayout).observe(game);
  function handleError(error,authority){
    if(authority!==options.server())return;
    if(error.status===401){controller.clear();remote?.stopTransport();media.close();remote=null;room=null;sessionID=null;menu.close();clearInterval(timer);timer=null;options.onAuthError(error);return;}
    status(error.message,true);
  }
  async function act(action){const authority=options.server();try{await action();}catch(error){handleError(error,authority);}}
  function updateRoom(value){room=value;if(!room){$('room-slot').disabled=false;$('room-mode').disabled=true;$('room-ready').disabled=true;$('room-phase').textContent='ROOMに未参加です。';$('room-finish').hidden=!remote?.finish;return;}
    $('room-heading').textContent=`ROOM CODE ${room.room_code}`;
    if(!lobby.hidden)$('screen-title').textContent=$('room-heading').textContent;
    $('room-finish').hidden=!room.creator;
    $('room-mode').disabled=admitting||!room.creator||Boolean(room.game_started);
    $('room-menu-note').textContent=room.creator?'FINISH ROOMで両者の終了を確認します。Tradeは両方のSAVを確定し、BattleはSAVを更新しません。EXIT ROOMは中止です。':'メニュー中もHost側のゲームは進行します。終了はHostが操作します。';
    $('room-members').replaceChildren(...[0,1].map(i=>{const p=document.createElement('p'),u=room.users[i];p.textContent=`USER${i+1} : ${u?.username||'<EMPTY>'}${u?.ready?' READY':''}`;return p;}));
    if(room.link_mode)$('room-mode').value=room.link_mode;
    const self=room.users.find(u=>u.user_id===options.user()?.id);
    const seat=room.users.findIndex(u=>u.user_id===options.user()?.id)+1;
    for(const i of [1,2]){
      const local=i===seat,peer=$('room-peer-slot'+i),label=$('room-slot-label'+i),row=$('room-slot-value'+i),u=room.users[i-1];
      label.htmlFor=local?'room-slot':'';peer.hidden=local;
      if(local&&$('room-slot').parentElement!==row)row.prepend($('room-slot'));
      peer.textContent=u?.slot?`${u.slot}${u.slot_rom_header_title?' · '+u.slot_rom_header_title:''}`:'<EMPTY>';
    }
    if(self?.slot)$('room-slot').value=self.slot;
    $('room-slot').disabled=admitting||Boolean(room.game_started&&room.link_session_id);
    $('room-slot').setAttribute('aria-label',`USER${seat} GB SLOT`);
    $('room-mode-description').textContent=`${room.link_mode==='trade'?'TRADE':'BATTLE'} · ${room.game_started?'LOCKED':room.creator?'USER1 SELECTS':'USER1 SELECTS · 変更できません'}`;
    $('room-ready').textContent=remote?.terminal?'GAME ENDED':self?.ready?'READY OK':'READY';
    $('room-ready').disabled=admitting||Boolean(remote?.terminal)||!$('room-slot').value;
    $('room-phase').textContent=remote?.terminal?'GAME ENDED':room.game_started?'CONNECTING':room.users.length===2&&room.users.every(u=>u.ready)?'BOTH OK':self?.ready?'WAIT PEER':'ROOM';
    const chat=room.chat||[],signature=JSON.stringify(chat),log=$('room-chat-log');
    if(log.dataset.messages!==signature){log.dataset.messages=signature;log.replaceChildren(...(chat.length?chat.map(message=>{const p=document.createElement('p');p.textContent=`${message.username}: ${message.message}`;return p;}):[Object.assign(document.createElement('p'),{textContent:'NO MESSAGES'})]));log.scrollTop=log.scrollHeight;}
  }
  function showLobby(value){if(lobbyNumber!==value.room_number){$('room-chat-input').value='';lobbyNumber=value.room_number;}options.show('room');updateRoom(value);clearInterval(timer);timer=setInterval(()=>void poll(),3000);}
  async function poll(){if(busy||!options.user())return;const authority=options.server(),epoch=generation;busy=true;try{
    const current=(await options.server().request('GET','/room-matching/current')).room;
    if(authority!==options.server()||!options.user()||epoch!==generation)return;
    if(current&&current.room_type!=='link_cable'){remote?.stopTransport();updateRoom(null);throw new Error('GB Link Cable ROOMを選択してください。');}
    updateRoom(current);
    // A committed Trade can remove the lobby before its HTTP reply reaches Host.
    // Keep its immutable RAM-only finish claim available for result confirmation.
    if(!current){if(!remote?.terminal&&!remote?.finishing)remote?.stopTransport();return;}
    await options.server().request('POST','/rooms/heartbeat',{});
    if(current.game_started&&current.link_session_id&&!remote&&!connecting){sessionID=current.link_session_id;status('接続の準備ができました。READYを押してください。');}
  }catch(error){handleError(error,authority);}finally{busy=false;}}
  async function enter(create=false){
    const epoch=++generation;controller.clear();clearInterval(timer);timer=null;status('');options.show(create?'room-create':'room-join');
    $('room-code').value='';
    const result=await options.server().slots(),slots=result.slots.filter(s=>s.rom_id&&/\.gbc?$/i.test(s.filename));
    if(epoch!==generation)return;
    $('room-slot').replaceChildren(...slots.map(s=>{const o=document.createElement('option');o.value=`ROM${s.slot}`;o.textContent=`ROM${s.slot} · ${s.filename}${s.rom_header_title?' ('+s.rom_header_title+')':''}`;return o;}));
    controller.keys=[...(options.settings().keys||DEFAULT_KEYS)];await poll();
    if(epoch!==generation)return;
    if(room)showLobby(room);else if(!create)$('room-code').focus({preventScroll:true});
  }
  async function admit(action){
    if(admitting)return;admitting=true;
    for(const id of ['room-create-link','room-create-back','room-join','room-join-back'])$(id).disabled=true;
    try{await action();}finally{admitting=false;for(const id of ['room-create-link','room-create-back','room-join','room-join-back'])$(id).disabled=false;updateRoom(room);}
  }
  async function selectInitialSlot(){if($('room-slot').value)updateRoom((await options.server().request('POST',`/rooms/${room.room_number}/state`,{slot:$('room-slot').value,ready:false})).room);}
  $('room-create-link').onclick=()=>act(()=>admit(async()=>{
    if(room)throw new Error('現在のROOMを退出してから作成してください。');
    status('Hostの映像送信機能を確認しています。');await new RoomHostEncoder(()=>false,()=>{}).prepare();
    showLobby((await options.server().request('POST','/room-matching/create',{mode:'link_cable'})).room);
    await selectInitialSlot();status('ROOM CODEを相手に伝えてください。');
  }));
  $('room-code').oninput=()=>{$('room-code').value=$('room-code').value.replace(/[^0-9]/g,'').slice(0,5);};
  $('room-join-form').onsubmit=event=>{event.preventDefault();void act(()=>admit(async()=>{
    const code=$('room-code').value.trim();if(!/^[1-9][0-9]{4}$/.test(code))throw new Error('5桁のROOM CODEを入力してください。');
    if(room)throw new Error('現在のROOMを退出してから参加してください。');
    updateRoom((await options.server().request('POST','/room-matching/join',{room_code:code})).room);
    if(room.room_type!=='link_cable'||room.creator){await options.server().request('POST','/room-matching/leave',{});updateRoom(null);throw new Error('GB ROOMへ参加してください。');}
    showLobby(room);await selectInitialSlot();status('GB SLOTを選択してREADYを押してください。SAVEはUSER1の設定に従います。');
  }));};
  $('room-slot').onchange=()=>act(async()=>{
    if(!room||room.game_started)return;
    await selectInitialSlot();status('GB SLOTを変更しました。READYを押してください。');
  });
  $('room-mode').onchange=()=>act(async()=>{
    if(!room?.creator||room.game_started)return;
    updateRoom((await options.server().request('POST',`/rooms/${room.room_number}/state`,{link_mode:$('room-mode').value})).room);
    status('SAVE設定を更新しました。両者でREADYを押してください。');
  });
  $('room-chat-form').onsubmit=event=>{event.preventDefault();void act(async()=>{
    const text=$('room-chat-input').value.trim();if(!room||!text||$('room-chat-send').disabled)return;
    $('room-chat-send').disabled=true;
    try{updateRoom((await options.server().request('POST',`/rooms/${room.room_number}/chat`,{message:text})).room);if($('room-chat-input').value.trim()===text)$('room-chat-input').value='';}
    finally{$('room-chat-send').disabled=false;}
  });};
  async function launch(){
    if(connecting||remote?.running)return;
    // Begin unlocking audio in this click, before HTTP requests.
    const audio=media.prepare(options.settings().volume,{decode:!room?.creator});connecting=true;
    try{
      await audio;
      media.audio.onstatechange=()=>{if(!document.hidden&&remote?.running&&media.audio.state!=='running'){controller.clear();remote.suspend();status('音声が中断されました。再接続を押してください。',true);}};
      if(!room)throw new Error('先にROOMへ参加してください。');
      if(room.room_type!=='link_cable')throw new Error('GB Link Cable ROOMを選択してください。');
      if(room.creator&&remote){if(remote.closed)throw new Error('Hostの状態を復旧できません。ROOMを退出してください。');await remote.reconnect();return;}
      if(remote?.terminal)throw new Error(remote.closed?'ゲームは終了しました。EXIT ROOMで退出してください。':'終了結果を確認中です。ROOMを終了するまでお待ちください。');
      if(!room.game_started){
        updateRoom((await options.server().request('POST',`/rooms/${room.room_number}/state`,{slot:$('room-slot').value,ready:true,...(room.creator?{link_mode:$('room-mode').value}:{})})).room);
        if(room.users.length!==2||!room.users.every(u=>u.ready)){status('READY：相手の準備を待っています。');return;}
        const started=await options.server().request('POST',`/rooms/${room.room_number}/start`,room.creator?{link_mode:$('room-mode').value}:{});updateRoom(started.room);sessionID=started.link_session.id;
      }else sessionID=room.link_session_id;
      if(!sessionID)throw new Error('ROOMセッションが見つかりません。');
      remote?.stopTransport();await remote?.connectFlight?.catch(()=>{});
      remote=room.creator?new RoomHost(options.server(),options.user().id,media,()=>menu.open||menuInput?0:controller.mask(),status,options.resolveROM,options.settings()):new RoomRemote(options.server(),options.user().id,media,()=>menu.open||menuInput?0:controller.mask(),status);
      const authority=options.server();remote.onAuthError=error=>handleError(error,authority);
      const gateway=document.querySelector('meta[name="integral-room-gateway"]')?.content||'/gb-room-relay';
      options.show('room-game');renderLayout();await remote.start(sessionID,gateway);
    }finally{connecting=false;updateResumeOverlay();}
  }
  $('room-ready').onclick=()=>act(async()=>{
    if(!room)throw new Error('先にROOMへ参加してください。');
    const self=room.users.find(u=>u.user_id===options.user()?.id);
    if(!room.game_started&&self?.ready){updateRoom((await options.server().request('POST',`/rooms/${room.room_number}/state`,{ready:false})).room);status('READYを解除しました。');return;}
    await launch();
  });
  $('room-finish').onclick=()=>act(async()=>{
    if(!remote?.finish)throw new Error('Hostの開始後に終了してください。');
    if(remote.closed)return;
    if(!remote.terminal&&!confirm(room?.link_mode==='trade'?'Tradeを終了して両方のSAVを確定しますか？':'Battleを終了しますか？ SAVは更新しません。'))return;
    $('room-finish').disabled=true;
    try{await remote.finish();}finally{$('room-finish').disabled=false;}
  });
  // Auto-start after both READY only with an audio context already unlocked by this user.
  const wait=setInterval(()=>{if(room&&!remote&&!connecting&&media.audio?.state==='running'&&(room.game_started&&room.link_session_id||room.creator&&room.users.length===2&&room.users.every(u=>u.ready)))void act(launch);},1000);
  async function leave(){
    if(remote?.terminal&&!remote.closed)throw new Error('Tradeの終了結果を確認中です。しばらくお待ちください。');
    if(remote && !remote.terminal && !confirm('ROOMを終了しますか？ 未完了のTradeはSAVを更新しません。'))return;
    ++generation;await remote?.cancel();remote=null;await options.server().request('POST','/room-matching/leave',{});updateRoom(null);sessionID=null;lobbyNumber=null;media.close();menu.close();clearInterval(timer);timer=null;options.show('main');
  }
  $('room-exit').onclick=()=>act(leave);
  function back(){if(admitting)return;return act(async()=>{if(room)await leave();else{++generation;clearInterval(timer);timer=null;status('');options.show('main');}});}
  for(const id of ['room-back','room-create-back','room-join-back'])$(id).onclick=back;
  document.addEventListener('keydown',event=>{
    if(event.code==='Escape'&&(!create.hidden||!join.hidden||!lobby.hidden)){
      event.preventDefault();event.stopPropagation();if(event.target===$('room-chat-input')){event.target.blur();return;}void back();
    }
    if(!create.hidden&&['ArrowDown','ArrowUp','ArrowLeft','ArrowRight'].includes(event.code)){
      event.preventDefault();const choices=[$('room-create-link'),$('room-create-back')],index=choices.indexOf(document.activeElement),delta=['ArrowDown','ArrowRight'].includes(event.code)?1:-1;choices[(index+delta+choices.length)%choices.length].focus();
    }
  });
  $('room-menu-open').onclick=()=>{controller.clear();menuInput=true;remote?.input?.(true);menu.showModal();updateResumeOverlay();};
  function closeMenu(){menu.close();controller.clear();menuInput=false;remote?.input?.(true);updateResumeOverlay();}
  $('room-menu-close').onclick=closeMenu;menu.addEventListener('cancel',event=>{event.preventDefault();closeMenu();});
  function resumeRoom(){
    if(resumePending||connecting)return;
    resumePending=true;$('room-resume-display').disabled=true;
    // Unlock Web Audio immediately in this tap, including on iOS.
    const audio=media.prepare(options.settings().volume,{decode:!room?.creator});audio.catch(()=>{});
    void act(async()=>{try{await audio;remote?.suspend();if(room?.creator&&remote)await remote.reconnect();else await launch();closeMenu();}finally{resumePending=false;updateResumeOverlay();}});
  }
  $('room-reconnect').onclick=resumeRoom;
  $('room-resume-display').onclick=resumeRoom;
  for(const name of ['contextmenu','selectstart','gesturestart','gesturechange','gestureend'])game.addEventListener(name,event=>event.preventDefault(),{passive:false});
  game.addEventListener('touchmove',event=>event.preventDefault(),{passive:false});
  document.addEventListener('visibilitychange',()=>{if(document.hidden){controller.clear();remote?.suspend();}else if(remote&&!remote.closed&&!remote.running){status('停止中です。画面の▶をタップして再開してください。');}updateResumeOverlay();});
  window.addEventListener('pagehide',()=>{controller.clear();remote?.suspend();updateResumeOverlay();});
  window.addEventListener('offline',()=>{controller.clear();remote?.suspend();updateResumeOverlay();});
  return {enter,active:()=>Boolean(room||remote&&!remote.closed),debug:()=>({room,remote,media}),dispose(){clearInterval(timer);clearInterval(wait);remote?.stopTransport();media.close();}};
}
