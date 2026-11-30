// SPDX-License-Identifier: GPL-3.0-or-later
import {test} from 'node:test';import assert from 'node:assert/strict';
import {saveRecoveryRecords,gbRuntimeOptions} from '../storage.js';
const record=(extra={})=>({key:'save1',baseHash:'base',latest:{hash:'new'},pending:null,...extra});
test('recovery warning excludes ordinary gameplay journals and every acknowledged sync',()=>{
 const active=record();assert.deepEqual(saveRecoveryRecords([active],[active]),[]);
 assert.equal(saveRecoveryRecords([active],[active],true).length,1);
 const synced=record({latest:{hash:'base'}});assert.deepEqual(saveRecoveryRecords([synced],[synced],true),[]);assert.deepEqual(saveRecoveryRecords([synced]),[]);
 assert.equal(saveRecoveryRecords([active]).length,1);
});
test('uncertain upload stays visible even when a newer checkpoint equals the old server hash',()=>{
 const uncertain=record({latest:{hash:'base'},pending:{hash:'in-flight'}});assert.equal(saveRecoveryRecords([uncertain],[uncertain]).length,1);
 const other=record({key:'save2'});assert.deepEqual(saveRecoveryRecords([record(),other],[record()]),[other]);
});
test('Mobile drafts follow EXIT policy: ordinary/abnormal drafts are not sync warnings, unfinished clean EXIT is',()=>{
 for(const mobile of [{cleanExit:false},{cleanExit:false,runtimeFailed:true},{cleanExit:true,runtimeFailed:true}]){const a=record({mobile});assert.deepEqual(saveRecoveryRecords([a],[a],true),[]);assert.deepEqual(saveRecoveryRecords([a]),[]);}
 const exit=record({mobile:{cleanExit:true,runtimeFailed:false}});assert.deepEqual(saveRecoveryRecords([exit],[exit]),[exit]);assert.deepEqual(saveRecoveryRecords([exit]),[exit]);
});
test('GB settings retain Desktop defaults and normalize incompatible persisted values',()=>{
 assert.deepEqual(gbRuntimeOptions(),{sgbEnabled:true,irOffDelayTicks:32});assert.deepEqual(gbRuntimeOptions(null),gbRuntimeOptions());
 for(const n of [0,32,64,256])assert.deepEqual(gbRuntimeOptions({sgbEnabled:false,irOffDelayTicks:n}),{sgbEnabled:false,irOffDelayTicks:n});
 for(const n of [-1,257,1.5,NaN,'64',null])assert.equal(gbRuntimeOptions({irOffDelayTicks:n}).irOffDelayTicks,32);
});
