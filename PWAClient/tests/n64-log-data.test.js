// SPDX-License-Identifier: GPL-3.0-or-later
import test from 'node:test';
import assert from 'node:assert/strict';
import {diagnosticValue,logMetadata,logFilename} from '../n64-log-data.js';
test('diagnostic data omits credentials and binary payloads recursively',()=>{
  const out=diagnosticValue({token:'secret',nested:{PASSWORD:'secret',rom:new Uint8Array([1,2]),save:'private',blob:new Uint8Array([4]),message:'Bearer abc123 token=def password="ghi" {"token":"jkl"}'}});
  const text=JSON.stringify(out);for(const s of ['secret','private','abc123','def','ghi','jkl'])assert.ok(!text.includes(s),s);
  assert.equal(out.nested.blob,'[binary omitted]');assert.match(out.nested.message,/redacted/);
});
test('metadata explicitly selects cartridge identity and declares unavailable native diagnostics',()=>{
  const meta=logMetadata({version:'0.2.5',cartridge:{filename:'test.z64',sha256:'a'.repeat(64),data:[1,2],save_id:'private',rom_header_title:'TEST',size:4096},transfer:[null,{filename:'tp.gb',password:'bad'}]});
  assert.equal(meta.cartridge.title,'TEST');assert.equal(meta.cartridge.sha256,'a'.repeat(64));assert.equal(meta.transfer[0],null);
  assert.match(meta.capabilities.cpu,/selected registers/);assert.equal(meta.capabilities.frameCounter,'frontend');assert.ok(!JSON.stringify(meta).includes('private'));
});
test('errors retain their original stack and cyclic values remain bounded',()=>{
  const error=new WebAssembly.RuntimeError('Out of bounds memory access'),out=diagnosticValue(error);
  assert.equal(out.message,error.message);assert.match(out.stack,/RuntimeError/);
  const cyclic={};cyclic.self=cyclic;assert.ok(JSON.stringify(diagnosticValue(cyclic)).length<300);
  assert.equal(diagnosticValue('x'.repeat(30000)).length,24000);
});
test('log filenames are JSON and contain no unsafe characters',()=>{
  const name=logFilename({id:'trial-12345678',created:Date.UTC(2026,11,14)});assert.match(name,/^integral-pwa-n64-[a-zA-Z0-9T.\-]+\.json$/);
});
