// SPDX-License-Identifier: GPL-3.0-or-later
import {BUILD,PROTOCOL,SCOPE,TYPES,RelayStream,frame,view,nowUS,hex,validateManifest} from './room-protocol.js';
import {submitReceipt} from './room-finalize.js';
export class RoomRemote {
  constructor(server,userID,media,keys,onStatus) {Object.assign(this,{server,userID,media,keys,onStatus});this.sequence=0;this.metrics={rttMs:0,inputMs:0,appliedFrame:'0'};this.closed=false;this.pendingInputs=new Map();}
  path(suffix){return `/gb-runtime-fixed-host-sessions/${encodeURIComponent(this.session.id)}/${suffix}`;}
  async manifest(id){return (await this.server.request('GET',`/gb-runtime-fixed-host-sessions/${encodeURIComponent(id)}/manifest`)).gb_runtime_fixed_host_session;}
  async start(id,gatewayURL){
    this.session=await this.manifest(id);await validateManifest(this.session,this.userID);
    const url=new URL(gatewayURL,location.href);
    if(url.origin!==location.origin || url.search||url.hash||url.username||url.password)throw new Error('Gatewayは同じサイトの固定パスに設定してください。');
    if(url.protocol!=='https:' && !(url.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(url.hostname)))throw new Error('GatewayにはHTTPSが必要です。');
    this.gateway=url;
    const response=await fetch(url.href+'/config',{cache:'no-store',credentials:'omit',redirect:'error',signal:AbortSignal.timeout(10000)});
    if(!response.ok)throw new Error('ROOM Gatewayが設定されていません。');this.pin=await response.json();
    if(this.closed)return;
    const digest=this.session.manifest_digest;
    const accept=async session=>{
      await validateManifest(session,this.userID);
      if(session.manifest_digest!==digest)throw new Error('Hostの準備中にmanifestが変わりました。');
      this.session=session;
    };
    if(['PREFLIGHT','READY'].includes(this.session.state)){
      await accept((await this.server.request('POST',this.path('preflight'),{manifest_digest:digest,protocol_id:PROTOCOL,runtime_build_id:BUILD,available_roms:[]})).gb_runtime_fixed_host_session);
    }
    this.onStatus('Hostの準備を待っています。');
    // Desktop Host starts only at READY. It validates both SAVs and issues the
    // first ticket, moving control to WAITING_PEER, before Remote may connect.
    // Taking a Remote ticket at READY can make Host miss its startup boundary.
    for(let i=0;['PREFLIGHT','READY'].includes(this.session.state)&&i<45;i++){
      await new Promise(resolve=>setTimeout(resolve,1000));if(this.closed)return;await accept(await this.manifest(id));
    }
    if(this.closed)return;
    if(['PREFLIGHT','READY'].includes(this.session.state))throw new Error('Hostの準備が時間内に完了しませんでした。ROOMを終了して、もう一度お試しください。');
    if(!['WAITING_PEER','RUNNING','PAUSED_REMOTE'].includes(this.session.state))throw new Error(`ROOMを開始できません（${this.session.state}）。`);
    await this.connect(['RUNNING','PAUSED_REMOTE'].includes(this.session.state));
  }
  connect(resume){
    if(this.connectFlight)return this.connectFlight;
    this.connectFlight=this.openTransport(resume).finally(()=>{this.connectFlight=null;});return this.connectFlight;
  }
  async openTransport(resume){
    if(this.closed)return;
    const previous=this.ws;this.ws=null;previous?.close();
    this.sequence=0;this.pendingInputs.clear();this.pendingPing=null;this.media.reset();
    const result=await this.server.request('POST',this.path('relay-ticket'),resume?{resume:true}:{});
    if(this.closed)return;
    await validateManifest(result.gb_runtime_fixed_host_session,this.userID);
    if(result.gb_runtime_fixed_host_session.manifest_digest!==this.session.manifest_digest)throw new Error('再接続でmanifestが変わりました。');
    const c=result.connection;
    if(c.role!=='remote'||c.scope!==SCOPE||!['tls','plain'].includes(c.relay_transport)||c.relay_host!==this.pin.relay_host||c.relay_port!==this.pin.relay_port||c.relay_transport!==this.pin.relay_transport||c.runtime_config?.save_policy!==this.session.manifest.save_policy||c.runtime_config?.requested_mode!==this.session.manifest.requested_mode)throw new Error('Relay接続先・transport・契約がGatewayと一致しません。');
    if(!/^[A-Za-z0-9_-]{24,256}$/.test(c.ticket)||!/^[A-Za-z0-9_-]{1,128}$/.test(this.session.id))throw new Error('Relayチケット形式が不正です。');
    const url=new URL(this.gateway);url.protocol=url.protocol==='https:'?'wss:':'ws:';
    const ws=this.ws=new WebSocket(url);ws.binaryType='arraybuffer';
    const stream=new RelayStream(this.session.id,()=>{
      if(this.ws!==ws||this.closed)return;this.running=true;this.recoveryDeadline=0;this.onStatus('接続中');
      clearInterval(this.inputTimer);this.inputTimer=setInterval(()=>this.input(),16);this.input(true);
    },(...args)=>this.receive(...args));
    ws.onopen=()=>ws.send(new TextEncoder().encode(`N64RUNTIME1 ${this.session.id} remote ${SCOPE} ${c.ticket}\n`));
    ws.onmessage=event=>{
      if(this.ws!==ws||this.closed)return;
      try{if(!(event.data instanceof ArrayBuffer))throw new Error('Relayからバイナリー以外を受信しました。');stream.feed(new Uint8Array(event.data));}catch(error){this.fail(error);}
    };
    ws.onclose=()=>{if(this.ws===ws&&!this.closed&&!this.terminal)this.disconnected();};
    ws.onerror=()=>{}; // onclose owns retry; tickets never enter logs.
    this.onStatus('Relayに接続しています。');
  }
  send(type,payload){
    if(this.ws?.readyState!==WebSocket.OPEN||this.ws.bufferedAmount>65536){if(this.ws?.bufferedAmount>65536)this.ws.close();return false;}
    this.sequence=((this.sequence+1)>>>0)||1;this.ws.send(frame(type,this.sequence,payload));return this.sequence;
  }
  input(force=false){
    if(!this.running)return;const now=performance.now(),buttons=document.hidden?0:this.keys()&255;
    if(force||buttons!==this.lastButtons||now-(this.lastInput||0)>=100){
      const data=new Uint8Array(16),v=view(data),sent=nowUS();v.setBigUint64(0,BigInt(buttons));v.setBigUint64(8,sent);
      const seq=this.send(TYPES.INPUT,data);if(seq){this.pendingInputs.set(seq,sent);if(this.pendingInputs.size>128)this.pendingInputs.delete(this.pendingInputs.keys().next().value);this.lastButtons=buttons;this.lastInput=now;}
    }
    if(!this.lastPing||now-this.lastPing>=1000){const data=new Uint8Array(8);this.pendingPing=nowUS();view(data).setBigUint64(0,this.pendingPing);this.send(TYPES.PING,data);this.lastPing=now;}
  }
  receive(type,flags,sequence,payload){
    if([TYPES.CONFIG,TYPES.VIDEO,TYPES.AUDIO].includes(type)&&(!this.running||document.hidden))return;
    const v=view(payload);
    if(type===TYPES.CONFIG)this.media.configure(payload);
    else if(type===TYPES.VIDEO)this.media.video(payload,Boolean(flags&1));
    else if(type===TYPES.AUDIO)this.media.audioPacket(payload);
    else if(type===TYPES.ACK){const seq=v.getUint32(0),sent=v.getBigUint64(8),applied=v.getBigUint64(16);
      if(v.getUint32(4)!==0||!sent||!applied)throw new Error('入力ACKが不正です。');
      if(this.pendingInputs.get(seq)===sent){this.metrics.inputMs=Number(nowUS()-sent)/1000;this.metrics.appliedFrame=String(applied);this.pendingInputs.delete(seq);}
    }else if(type===TYPES.PONG){if(this.pendingPing===v.getBigUint64(0))this.metrics.rttMs=Number(nowUS()-this.pendingPing)/1000;}
    else if(type===TYPES.STATE){const state=v.getUint32(0);if(state===3){this.fail(new Error('ROOMセッションが終了しました。未完了のTradeは保存されません。'));}else if(state===1){this.running=false;this.media.reset();this.onStatus(`Hostの再接続を待っています（${Math.ceil(v.getUint32(4)/1000)}秒）。`);}else if(state===2){this.running=true;this.media.reset();this.onStatus('再接続しました。キーフレームを待っています。');}else throw new Error('セッション状態が不正です。');}
    else if(type===TYPES.TERMINAL){void this.finish(payload).catch(error=>this.fail(error));}
  }
  async finish(payload){
    const v=view(payload),finalFrame=v.getBigUint64(0);if(!finalFrame||finalFrame>BigInt(Number.MAX_SAFE_INTEGER)||payload.subarray(8).every(v=>v===0))throw new Error('終了結果が不正です。');
    if(this.terminal){if(hex(payload)!==this.terminal)throw new Error('終了結果が変更されました。');return;}
    this.terminal=hex(payload);this.running=false;clearInterval(this.inputTimer);
    if(!this.send(TYPES.TERMINAL_ACK,payload))throw new Error('終了ACKを送信できません。');
    this.onStatus('Hostの終了結果を確認しています。');
    if(this.session.manifest.save_policy==='commit_pair'){
      await submitReceipt(this.server,this.path('terminal-receipt'),{terminal_digest:hex(payload.subarray(8)),final_frame:Number(finalFrame)},async()=>{
        const s=await this.manifest(this.session.id);
        await validateManifest(s,this.userID);
        if(s.manifest_digest!==this.session.manifest_digest)throw new Error('終了時のmanifestが変わりました。');
        return s;
      });
      this.onStatus('Trade完了：両方のSAVが確定しました。');this.stopTransport();return;
    }
    // Let Host consume the terminal ACK before closing our side. Immediate
    // Remote EOF can overtake the Relay's queued ACK and fail Host agreement.
    await new Promise((resolve,reject)=>{
      if(this.ws.readyState===WebSocket.CLOSED){resolve();return;}
      const timeout=setTimeout(()=>{this.ws.removeEventListener('close',done);reject(new Error('Hostの終了を確認できませんでした。SAVは更新しません。'));},6000);
      const done=()=>{clearTimeout(timeout);resolve();};this.ws.addEventListener('close',done,{once:true});
    });
    this.onStatus('Battleが終了しました。SAVは更新しません。');this.stopTransport();
  }
  disconnected(){
    this.running=false;clearInterval(this.inputTimer);this.media.reset();
    if(!this.recoveryDeadline)this.recoveryDeadline=performance.now()+25000;
    if(document.hidden){this.onStatus('画面が非表示になったため切断しました。25秒以内に再接続してください。');return;}
    this.onStatus('一時切断しました。再接続しています。');
    if(this.retrying)return;
    this.retrying=true;void (async()=>{
      try{for(let i=0;i<4&&!this.closed&&!this.running&&performance.now()<this.recoveryDeadline;i++){
        await new Promise(resolve=>setTimeout(resolve,3000));if(document.hidden)return;
        try{await this.connect(true);await new Promise(resolve=>setTimeout(resolve,1500));}catch(error){if(error.status===401){this.fail(error);return;}this.onStatus(error.message);}
      }
      if(!this.closed&&!this.running&&!document.hidden)this.onStatus('再接続できませんでした。再接続ボタンで状態を確認してください。',true);
      }finally{this.retrying=false;}
    })();
  }
  suspend(){this.input(true);this.running=false;this.media.reset();clearInterval(this.inputTimer);this.ws?.close();}
  stopTransport(){this.closed=true;this.running=false;clearInterval(this.inputTimer);this.ws?.close();this.media.reset();}
  fail(error){this.stopTransport();if(error.status===401&&this.onAuthError){this.onAuthError(error);return;}this.onStatus(error.message,true);}
  async cancel(){this.stopTransport();if(this.session&&!this.terminal)await this.server.request('POST',this.path('cancel'),{});}
}
