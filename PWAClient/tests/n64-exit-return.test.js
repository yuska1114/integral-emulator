// SPDX-License-Identifier: GPL-3.0-or-later
import test from 'node:test';import assert from 'node:assert/strict';
import {N64_EXIT_RETURN_KEY,rememberN64Exit,takeN64Exit,confirmN64Stopped} from '../n64-exit-return.js';
const target={scope:'["server","wakaba","user"]',path:'/integral-emulator_pwa_dev/'};
const memory=()=>{const data=new Map();return {getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)};};
test('completed N64 exit returns to the same account and app once, with no credentials or game data',()=>{
 const s=memory();rememberN64Exit(s,{...target,result:'saved'},1000);
 assert.deepEqual(JSON.parse(s.getItem(N64_EXIT_RETURN_KEY)),{schema:1,...target,result:'saved',created:1000});
 assert.equal(takeN64Exit(s,target,2000).result,'saved');assert.equal(takeN64Exit(s,target,2000),null);
});
test('explicit SAV discard stays distinct from a successful SAV sync on return',()=>{
 const s=memory();rememberN64Exit(s,{...target,result:'discarded'},1000);assert.equal(takeN64Exit(s,target,1500).result,'discarded');
});
test('stale, future, corrupted and foreign return hints are consumed without redirecting',()=>{
 for(const [change,now,raw] of [[{scope:'another-account'},1000],[{path:'/other-pwa/'},1000],[{},1000+16*60*1000],[{},999],[{},1000,'{bad-json']]){
  const s=memory();rememberN64Exit(s,{...target,result:'saved'},1000);if(raw)s.setItem(N64_EXIT_RETURN_KEY,raw);
  assert.equal(takeN64Exit(s,{...target,...change},now),null);assert.equal(s.getItem(N64_EXIT_RETURN_KEY),null);
 }
});
test('failed navigation-hint persistence is reported instead of silently reloading to main',()=>{
 const s=memory();s.setItem=()=>{};assert.throws(()=>rememberN64Exit(s,{...target,result:'saved'}),/保存できません/);
 s.setItem=()=>{throw Error('storage blocked');};assert.throws(()=>rememberN64Exit(s,{...target,result:'saved'}),/storage blocked/);
});
test('reload requires an explicit inactive server status and never clears a server lock itself',async()=>{
 let calls=0;await confirmN64Stopped({status:async()=>{calls++;return {active:false};}});assert.equal(calls,1);
 for(const status of [{active:true},{},null])await assert.rejects(confirmN64Stopped({status:async()=>status}),/再読み込みせず/);
 await assert.rejects(confirmN64Stopped({status:async()=>{throw Error('network failure');}}),/network failure/);
});
