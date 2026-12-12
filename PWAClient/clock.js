// SPDX-License-Identifier: GPL-3.0-or-later
export const RTC_POLICY = 'utc-monotonic-v1';
const MIN_US = 852076800 * 1e6, MAX_US = 253402300799 * 1e6;
export class ClockProvider {
  constructor({monotonic=()=>performance.now()*1000, wall=()=>Date.now()*1000}={}) {
    this.monotonic=monotonic; this.wall=wall; this.ready=false; this.healthy=false; this.last=0;
  }
  nowUS() {
    if(!this.ready||!this.healthy)throw new Error('サーバーとの時刻同期が必要です。');
    const elapsed=this.monotonic()-this.mono;
    if(elapsed<0||Math.abs((this.wall()-this.device)-elapsed)>2000000){
      this.healthy=false;throw new Error('時計の変化を検出しました。再開時に時刻を同期してください。');
    }
    return this.last=Math.max(this.last,Math.floor(this.utc+elapsed));
  }
  sample(sample,sent,received) {
    const utc=sample?.unix_time_us, uncertainty=(received-sent)/2;
    if(sample?.rtc_policy!==RTC_POLICY||!Number.isSafeInteger(utc)||utc<MIN_US||utc>Number.MAX_SAFE_INTEGER||
       utc>MAX_US||!Number.isFinite(sent)||!Number.isFinite(received)||uncertainty<0||uncertainty>5000000)
      throw new Error('サーバーの時刻情報に対応していません。');
    const target=utc+uncertainty;
    // Even after suspend, no sample may rewind the already observed UTC.
    if(target+uncertainty+100000<this.last){this.healthy=false;throw new Error('サーバー時刻の逆行を検出しました。SAVは変更しません。');}
    Object.assign(this,{utc:Math.max(target,this.last),mono:received,device:this.wall(),uncertainty,ready:true,healthy:true});
  }
  async synchronize(request) {
    let best=null;
    for(let i=0;i<3;i++) {
      const sent=this.monotonic();
      try {
        const {server_time}=await request(),received=this.monotonic();
        const probe=new ClockProvider({monotonic:this.monotonic,wall:this.wall});
        probe.sample(server_time,sent,received);
        if(!best||received-sent<best.rtt)best={sample:server_time,sent,received,rtt:received-sent};
      }catch(error){this.syncError=error;if(error.status===401||error.status===426)throw error;}
    }
    if(!best)throw this.syncError||new Error('サーバー時刻を取得できません。');
    this.sample(best.sample,best.sent,best.received);
    // The chosen response can precede later probes; retain its original wall anchor.
    this.device-=this.monotonic()-best.received;
    return this;
  }
}
