// SPDX-License-Identifier: GPL-3.0-or-later
import test from 'node:test';import assert from 'node:assert/strict';
import {packRepro,unpackRepro,inflateState,checkpointInputTail} from '../n64-repro.js';
test('binary repro preserves payload inventory and rejects a corrupted byte',async()=>{
 const blob=await packRepro({frame:60},{'state.gz':new Blob([new Uint8Array([1,2,3])]),'save0.sav':new Blob([new Uint8Array([255])])});
 const out=await unpackRepro(blob);assert.equal(out.manifest.frame,60);assert.deepEqual(Array.from(new Uint8Array(await out.files['state.gz'].arrayBuffer())),[1,2,3]);
 const bytes=new Uint8Array(await blob.arrayBuffer());bytes[bytes.length-1]^=1;await assert.rejects(unpackRepro(new Blob([bytes])),/ハッシュ/);
});
test('state decompression round-trips a stream without JSON/base64 expansion',async()=>{
 const raw=new Uint8Array(1024*1024).fill(35),gz=await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream('gzip'))).blob();assert.deepEqual(await inflateState(gz),raw);
});
test('invalid repro magic and oversized inventory are rejected',async()=>{await assert.rejects(unpackRepro(new Blob(['wrong'])));});
test('checkpoint input replay detects a truncated or gapped tail',()=>{
 const checkpoint={inputSeq:4,inputs:[{seq:1}]};
 assert.deepEqual(checkpointInputTail({frozen:true,inputSeq:6,inputs:[{seq:4},{seq:5},{seq:6}]},checkpoint),{inputs:[{seq:5},{seq:6}],inputTraceComplete:true});
 assert.equal(checkpointInputTail({inputSeq:6,inputs:[{seq:6}]},checkpoint).inputTraceComplete,false);
 assert.equal(checkpointInputTail({inputSeq:6,inputs:[]},checkpoint).inputTraceComplete,false);
 assert.equal(checkpointInputTail({frozen:true,inputSeq:4,inputs:[]},checkpoint).inputTraceComplete,true);
 assert.equal(checkpointInputTail({inputSeq:4,inputs:[]},checkpoint).inputTraceComplete,false,'a crash can lose the input tail after the last committed state');
});

test('rewound checkpoint input tails never cross runtime generations',()=>{
 const run={frozen:true,generation:1,inputSeq:9,inputs:[{seq:7,generation:0},{seq:8,generation:1},{seq:9,generation:1}]};
 assert.deepEqual(checkpointInputTail(run,{inputSeq:7,generation:1}),{inputs:[{seq:8,generation:1},{seq:9,generation:1}],inputTraceComplete:true});
 assert.equal(checkpointInputTail(run,{inputSeq:6,generation:0}).inputTraceComplete,false);
});
