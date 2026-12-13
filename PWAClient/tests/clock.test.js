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
  server.clock=new ClockProvider({monotonic:()=>1000,wall:()=>1800000000000000});
  server.clock.sample({unix_time_us:1800000000000000,rtc_policy:RTC_POLICY},1000,1000);
  server.request=async()=>{throw new TypeError('network unavailable');};
  assert.equal(await server.synchronizeClock({force:false}),server.clock);
  assert.equal(server.clock.nowUS(),1800000000000000);
  server.request=async()=>{throw new APIError(401,{message:'login required'});};
  await assert.rejects(server.synchronizeClock({force:false}),e=>e.status===401);
  server.request=async()=>({server_time:{unix_time_us:1800000000000000,rtc_policy:'unknown'}});
  await assert.rejects(server.synchronizeClock({force:false}));
});
