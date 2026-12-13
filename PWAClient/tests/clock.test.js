import test from 'node:test';
import assert from 'node:assert/strict';
import {ClockProvider,RTC_POLICY} from '../clock.js';
test('UTC progresses with real time, including pauses; OS jumps require resynchronization',()=>{
  let mono=1000,wall=1800000000000000;
  const clock=new ClockProvider({monotonic:()=>mono,wall:()=>wall});
  clock.sample({unix_time_us:wall,rtc_policy:RTC_POLICY},mono,mono);
  for(let i=0;i<1000;i++)assert.equal(clock.nowUS(),1800000000000000);
  mono+=1000000;wall+=1000000;
  assert.equal(clock.nowUS(),1800000001000000);
  wall+=3600000000;assert.throws(()=>clock.nowUS());
  clock.sample({unix_time_us:1800000001000000,rtc_policy:RTC_POLICY},mono,mono);
  assert.equal(clock.nowUS(),1800000001000000);
  assert.throws(()=>clock.sample({unix_time_us:1799999900000000,rtc_policy:RTC_POLICY},mono,mono));
});
test('select lowest RTT and account for time spent on subsequent probes',async()=>{
  let mono=0,wall=1800000000000000,n=0;
  const clock=new ClockProvider({monotonic:()=>mono,wall:()=>wall});
  await clock.synchronize(async()=>{const delta=[2000,200,4000][n++];mono+=delta;wall+=delta;return {server_time:{unix_time_us:wall-delta/2,rtc_policy:RTC_POLICY}};});
  assert.equal(clock.uncertainty,100);assert.equal(clock.nowUS(),wall);
});

test('periodic synchronization tolerates transport loss but never hides authentication or policy failures',async()=>{
  const {Server,APIError}=await import('../server.js');
  const server=new Server('https://example.test');
  let mono=1000;
  server.clock=new ClockProvider({monotonic:()=>mono,wall:()=>1800000000000000+mono-1000});
  server.clock.sample({unix_time_us:1800000000000000,rtc_policy:RTC_POLICY},1000,1000);
  server.request=async()=>{throw new TypeError('network unavailable');};
  assert.equal(await server.synchronizeClock({force:false}),server.clock);
  assert.equal(server.clock.nowUS(),1800000000000000);
  mono+=5e6;
  server.request=async()=>{throw new APIError(401,{message:'login required'});};
  await assert.rejects(server.synchronizeClock({force:false}),e=>e.status===401);
  server.request=async()=>{throw new APIError(426,{message:'update required'});};
  await assert.rejects(server.synchronizeClock({force:false}),e=>e.status===426);
  server.request=async()=>({server_time:{unix_time_us:1800000000000000,rtc_policy:'unknown'}});
  await assert.rejects(server.synchronizeClock({force:false}));
});

function fixture(){
  const base=1800000000000000;let mono=0;
  const clock=new ClockProvider({monotonic:()=>mono,wall:()=>base+mono});
  clock.sample({unix_time_us:base,rtc_policy:RTC_POLICY},0,0);
  return {clock,base,advance:us=>mono+=us,get mono(){return mono;},
    reply(rtt=20000,offset=0){const sent=mono;mono+=rtt;clock.nowUS();return {server_time:{unix_time_us:base+sent+rtt/2+offset,rtc_policy:RTC_POLICY}};}};
}

test('playing frames during all three probes never turn request latency into RTC reversal',async()=>{
  const f=fixture(),rtts=[20000,100000,100000];let calls=0;
  await f.clock.synchronize(async()=>f.reply(rtts[calls++]));
  assert.equal(f.clock.nowUS(),f.base+220000);assert.equal(f.clock.healthy,true);assert.equal(f.clock.uncertainty,10000);
  f.advance(1e6);assert.equal(f.clock.nowUS(),f.base+1220000);
});
test('failed later probes do not make the successful early reply stale',async()=>{
  const f=fixture();let calls=0;
  await f.clock.synchronize(async()=>{if(!calls++)return f.reply();f.advance(2e6);f.clock.nowUS();throw new TypeError('timeout');});
  assert.equal(f.clock.nowUS(),f.base+4020000);assert.equal(f.clock.healthy,true);
});
test('small stale samples are discarded without poisoning a trusted RTC and other candidates are considered',async()=>{
  const f=fixture(),rtts=[20000,40000,60000];let calls=0;
  await f.clock.synchronize(async()=>{const n=calls++;return f.reply(rtts[n],n===0?-5e5:0);});
  assert.equal(f.clock.uncertainty,20000);assert.equal(f.clock.nowUS(),f.base+120000);
  await assert.rejects(f.clock.synchronize(async()=>f.reply(20000,-5e5)),error=>error.retryable===true);
  assert.equal(f.clock.healthy,true);f.advance(1e6);assert.equal(f.clock.nowUS(),f.base+f.mono);
});
test('excessively slow replies are ignored while the established clock continues',async()=>{
  const f=fixture();
  await assert.rejects(f.clock.synchronize(async()=>f.reply(11e6)),error=>error.retryable===true);
  assert.equal(f.clock.healthy,true);assert.equal(f.clock.nowUS(),f.base+33e6);
});
test('real server reversal and invalid policy still prevent RTC reads until trusted resynchronization',async()=>{
  const f=fixture();
  await assert.rejects(f.clock.synchronize(async()=>f.reply(20000,-5e6)),/逆行/);
  assert.equal(f.clock.healthy,false);assert.throws(()=>f.clock.nowUS());
  await f.clock.synchronize(async()=>({server_time:{unix_time_us:f.base+f.mono,rtc_policy:RTC_POLICY}}));
  assert.equal(f.clock.nowUS(),f.base+f.mono);
  await assert.rejects(f.clock.synchronize(async()=>({server_time:{unix_time_us:f.base+f.mono,rtc_policy:'wrong'}})),/時刻情報/);
  assert.equal(f.clock.healthy,false);
});
test('periodic stale-clock recovery is retried after five seconds without restarting emulation',async()=>{
  const {Server}=await import('../server.js'),f=fixture(),server=new Server('https://example.test');server.clock=f.clock;let calls=0,offset=-5e5;
  server.request=async()=>{calls++;return f.reply(20000,offset);};
  assert.equal(await server.synchronizeClock({force:false}),f.clock);assert.equal(calls,3);assert.ok(server.clockSyncError.retryable);
  f.advance(4e6);assert.equal(await server.synchronizeClock({force:false}),f.clock);assert.equal(calls,3);
  offset=0;f.advance(1e6);assert.equal(await server.synchronizeClock({force:false}),f.clock);assert.equal(calls,6);
  assert.equal(server.clockSyncError,null);assert.equal(f.clock.nowUS(),f.base+f.mono);
  f.advance(59e6);await server.synchronizeClock({force:false});assert.equal(calls,6);
});
test('concurrent periodic and required synchronizations share requests but required synchronization never falls back',async()=>{
  const {Server}=await import('../server.js'),f=fixture(),server=new Server('https://example.test');server.clock=f.clock;let calls=0;
  server.request=async()=>{calls++;throw new TypeError('offline');};
  const periodic=server.synchronizeClock({force:false}),required=server.synchronizeClock();
  const results=await Promise.allSettled([periodic,required]);
  assert.equal(results[0].status,'fulfilled');assert.equal(results[1].status,'rejected');assert.equal(calls,3);
  f.advance(1e6);await server.synchronizeClock({force:false});assert.equal(calls,3);
  f.advance(4e6);await server.synchronizeClock({force:false});assert.equal(calls,6);
});
test('a wall/monotonic discontinuity cannot be concealed by the transport fallback or retry timer',async()=>{
  const {Server}=await import('../server.js'),f=fixture(),server=new Server('https://example.test');server.clock=f.clock;
  server.request=async()=>{throw new TypeError('offline');};await server.synchronizeClock({force:false});
  f.clock.wall=()=>f.base+f.mono+3e6;
  await assert.rejects(server.synchronizeClock({force:false}),/時計の変化/);assert.equal(f.clock.healthy,false);
});
test('non-JSON 503 time responses are retried, while non-JSON 401 is still an authentication failure',async t=>{
  const {Server,APIError}=await import('../server.js'),f=fixture(),server=new Server('https://example.test');server.clock=f.clock;
  t.mock.method(globalThis,'fetch',async()=>new Response('<html>temporarily unavailable</html>',{status:503}));
  assert.equal(await server.synchronizeClock({force:false}),f.clock);assert.equal(server.clockSyncError.status,503);
  f.advance(5e6);globalThis.fetch=async()=>new Response('<html>unauthorized</html>',{status:401});
  await assert.rejects(server.synchronizeClock({force:false}),error=>error instanceof APIError&&error.status===401);
});
