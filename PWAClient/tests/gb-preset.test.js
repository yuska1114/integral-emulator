// SPDX-License-Identifier: GPL-3.0-or-later
import test from 'node:test';
import assert from 'node:assert/strict';
import {gbLaunchPreference,gbLaunchPreset,accountScope} from '../storage.js';
const a={slot:3,sha256:'a'.repeat(64),rom_id:'a',platform:'gb'},b={slot:6,sha256:'b'.repeat(64),rom_id:'b',platform:'gb'};
test('last launched GB ROM is remembered by identity; two-slot order and distinct slots are restored',()=>{
 assert.deepEqual(gbLaunchPreset([a,b],gbLaunchPreference([b])),{count:1,slots:['6','3']});
 assert.deepEqual(gbLaunchPreset([a,b],gbLaunchPreference([b,a])),{count:2,slots:['6','3']});
 assert.deepEqual(gbLaunchPreference([b]),{count:1,roms:[{slot:6,sha256:b.sha256}]});
});
test('same ROM in separate save slots keeps the original pair without duplicating a slot',()=>{
 const copy={...a,slot:6,rom_id:'copy'};
 assert.deepEqual(gbLaunchPreset([a,copy],gbLaunchPreference([copy,a])),{count:2,slots:['6','3']});
});
test('moved, replaced or deleted registrations fall back to current GB slots safely',()=>{
 assert.equal(gbLaunchPreset([a,{...b,slot:8}],gbLaunchPreference([b])).slots[0],'8');
 assert.deepEqual(gbLaunchPreset([a],gbLaunchPreference([b,a])),{count:1,slots:['3','']});
 assert.deepEqual(gbLaunchPreset([{slot:1,platform:'n64',rom_id:'n'},a],null),{count:1,slots:['3','']});
 assert.deepEqual(gbLaunchPreset([],undefined),{count:1,slots:['','']});
 assert.deepEqual(gbLaunchPreset([a,b],{count:2,roms:null}),{count:1,slots:['3','6']});
});
test('launch preferences use the existing account/server namespace',()=>{
 assert.notEqual(accountScope('https://a.test','primary','alice'),accountScope('https://a.test','primary','bob'));
 assert.notEqual(accountScope('https://a.test','primary','alice'),accountScope('https://b.test','primary','alice'));
});
