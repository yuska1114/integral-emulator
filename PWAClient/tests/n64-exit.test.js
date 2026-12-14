// SPDX-License-Identifier: GPL-3.0-or-later
import test from 'node:test';import assert from 'node:assert/strict';
import {N64Emulator} from '../n64-emulator.js';
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
function instance(audio){return Object.assign(Object.create(N64Emulator.prototype),{audio,gain:{gain:{value:1},disconnect(){}},api:{pause(){},close(){}},canvas:{remove(){}},ready:true,running:true,loaded:{},inputLog:new Map([['0:0',1]])});}
test('N64 EXIT waits for checkpoint, log and audio termination before allowing START',async()=>{
 const cp=deferred(),log=deferred(),audio=deferred(),states=[],e=instance({state:'running',close:()=>audio.promise});
 e.checkpoints={end:()=>cp.promise};e.log={record(){},end:()=>log.promise};e.onCloseStateChange=()=>states.push(e.closing);
 let finished=false;const closing=e.close().then(()=>finished=true);
 assert.equal(e.closing,true);assert.equal(e.close(),e.closePromise);assert.equal(e.waitForClose(),e.closePromise);
 assert.equal(e.api,null);assert.equal(e.audio,null);assert.equal(e.gain,null);assert.equal(e.loaded,null);assert.equal(e.canvas,null);assert.equal(e.inputLog.size,0);
 await assert.rejects(e.prepareAudio(.7),/終了処理中/);
 cp.resolve();log.resolve();await Promise.resolve();await Promise.resolve();assert.equal(finished,false);
 audio.resolve();await closing;assert.equal(e.closing,false);assert.equal(finished,true);assert.deepEqual(states,[true,false]);await e.waitForClose();
});
test('failed audio termination blocks a new N64 start and preserves the failure',async()=>{
 const error=Error('audio close failed'),e=instance({state:'running',close:()=>Promise.reject(error)});
 await assert.rejects(e.close(),/audio close failed/);assert.equal(e.closeError,error);
 await assert.rejects(e.waitForClose(),/audio close failed/);await assert.rejects(e.prepareAudio(.7),/ページを再読み込み/);
 assert.equal(e.close(),e.closePromise);
});
