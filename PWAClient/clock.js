// SPDX-License-Identifier: GPL-3.0-or-later
export const RTC_POLICY = 'utc-monotonic-v1';
const MIN_US = 852076800 * 1e6, MAX_US = 253402300799 * 1e6;
const DISCONTINUITY_US = 2000000;
export class ClockSyncError extends Error {
  constructor(message, retryable=false) { super(message); this.retryable=retryable; }
}
export class ClockProvider {
  constructor({monotonic=()=>performance.now()*1000, wall=()=>Date.now()*1000}={}) {
    this.monotonic=monotonic; this.wall=wall; this.ready=false; this.healthy=false; this.last=0;
  }
  nowUS() {
    if(!this.ready||!this.healthy)throw new Error('サーバーとの時刻同期が必要です。');
    const elapsed=this.monotonic()-this.mono, wall=this.wall();
    if(!Number.isFinite(elapsed)||!Number.isFinite(wall)||elapsed<0||Math.abs((wall-this.device)-elapsed)>DISCONTINUITY_US||!Number.isSafeInteger(Math.floor(this.utc+elapsed))){
      this.healthy=false;throw new Error('時計の変化を検出しました。再開時に時刻を同期してください。');
    }
    return this.last=Math.max(this.last,Math.floor(this.utc+elapsed));
  }
  sample(sample,sent,received) {
    const utc=sample?.unix_time_us, uncertainty=(received-sent)/2, now=this.monotonic(), wall=this.wall();
    if(sample?.rtc_policy!==RTC_POLICY||!Number.isSafeInteger(utc)||utc<MIN_US||utc>Number.MAX_SAFE_INTEGER||
       utc>MAX_US||!Number.isFinite(sent)||!Number.isFinite(received)||!Number.isFinite(now)||!Number.isFinite(wall)||now<received||uncertainty<0){
      this.healthy=false;throw new ClockSyncError('サーバーの時刻情報に対応していません。');
    }
    if(uncertainty>5000000)throw new ClockSyncError('時刻取得に時間がかかったため、測定結果を破棄しました。',true);
    // Compare both clocks at application time, not at the selected reply's time.
    // Other requests and emulation can continue after this reply was received.
    const target=Math.floor(utc+uncertainty+now-received);
    if(!Number.isSafeInteger(target)||target>MAX_US){this.healthy=false;throw new ClockSyncError('サーバーの時刻情報に対応していません。');}
    const previous=this.ready&&this.healthy&&now>=this.mono?Math.max(this.last,Math.floor(this.utc+now-this.mono)):this.last;
    const backwards=previous-target;
    if(backwards>uncertainty+100000){
      if(backwards<=DISCONTINUITY_US)throw new ClockSyncError('時刻の測定結果が古いため採用できませんでした。',true);
      this.last=previous;this.healthy=false;throw new ClockSyncError('サーバー時刻の逆行を検出しました。SAVは変更しません。');
    }
    Object.assign(this,{utc:Math.max(target,previous),mono:now,device:wall,uncertainty,ready:true,healthy:true});
  }
  async synchronize(request) {
    const samples=[];let failure;
    for(let i=0;i<3;i++) {
      const sent=this.monotonic();
      try {
        const {server_time}=await request(),received=this.monotonic();
        const probe=new ClockProvider({monotonic:this.monotonic,wall:this.wall});
        probe.sample(server_time,sent,received);
        samples.push({sample:server_time,sent,received,rtt:received-sent});
      }catch(error){
        this.syncError=failure=error;
        if(error instanceof ClockSyncError&&!error.retryable){this.healthy=false;throw error;}
        if(error.status===401||error.status===426)throw error;
      }
    }
    for(const candidate of samples.sort((a,b)=>a.rtt-b.rtt)){
      try{this.sample(candidate.sample,candidate.sent,candidate.received);this.syncError=null;return this;}
      catch(error){this.syncError=failure=error;if(!error.retryable)throw error;}
    }
    throw failure||new Error('サーバー時刻を取得できません。');
  }
}
