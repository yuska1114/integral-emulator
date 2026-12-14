// SPDX-License-Identifier: GPL-3.0-or-later
import {unpackRepro,inflateState,sha256} from '/pwa/n64-repro.js';
import {memoryProfile,runtimeBuild} from '/pwa/n64-memory.js';
import {N64Controller} from '/pwa/n64-controller.js';
const $=id=>document.getElementById(id);let api,manifest,originalState,frame,audio,events=[],inputEvents=[],inputIndex=0,clockUS=0,clockSince=null;
const clock=()=>clockUS+(clockSince===null?0:performance.now()-clockSince)*1000;
const status=text=>$('status').textContent=text;
const controls=new N64Controller($('n64-controls'),(player,id,value)=>{api?.input(player,id,value);events.push({kind:'manual-input',player,id,value});});
function download(blob,name){const u=URL.createObjectURL(blob),a=document.createElement('a');a.href=u;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(u),30000);}
$('load').onclick=async()=>{try{
 controls.setEnabled(false);api?.close();api=null;audio?.close();frame?.remove();events=[];inputIndex=0;clockSince=null;delete window.replay;delete window.replayError;
 $('run').disabled=$('pause').disabled=$('log').disabled=$('state').disabled=true;
 audio=new AudioContext();const gain=audio.createGain();gain.gain.value=.5;gain.connect(audio.destination);await audio.resume();
 const file=$('bundle').files[0];if(!file)throw Error('再現データを選択してください。');const parsed=await unpackRepro(file);manifest=parsed.manifest;
 const selected=memoryProfile(manifest.run.metadata.runtime?.memoryProfile?.id||'A'),provenance=await runtimeBuild(selected.id);
 for(const name of ['mupen64plus_next_libretro.wasm','mupen64plus_next_libretro.js'])if(provenance.files[name]!==manifest.run.metadata.runtime?.files[name])throw Error('Runtimeが保存時と一致しません。同じリリースのPWAソースで起動してください。');
 if(manifest.run.inputTraceComplete===false&&$('trace').checked)throw Error('保存後の入力履歴の末尾を確認できません。「保存後の入力も再生」を外すと、ステートだけを復元して手動操作できます。');
 const roms=new Map();for(const rom of $('roms').files){const data=new Uint8Array(await rom.arrayBuffer());roms.set(await sha256(data),data);}
 const rom=roms.get(manifest.run.metadata.cartridge.sha256);if(!rom)throw Error('N64 ROMのSHA-256が一致しません。');
 const bytes=async name=>parsed.files[name]?new Uint8Array(await parsed.files[name].arrayBuffer()):null;
 let saveIndex=1;const transfer=[];for(const entry of manifest.run.metadata.transfer){if(!entry){transfer.push(null);continue;}const data=roms.get(entry.sha256);if(!data)throw Error('Transfer Pak ROMが不足: '+entry.filename);transfer.push({rom:data,save:await bytes('save'+(saveIndex++)+'.sav')});}
 originalState=await inflateState(parsed.files['state.gz']);
 frame=document.createElement('iframe');frame.src='/pwa/n64-frame.html'+(selected.id==='A'?'':'#memory='+selected.id);$('surface').append(frame);await new Promise((resolve,reject)=>{frame.onload=resolve;frame.onerror=reject;});api=frame.contentWindow.n64Runtime;
 clockUS=manifest.checkpoint.clockUS;
 await api.load({rom,save:await bytes('save0.sav'),transfer,mempak:await bytes('mempak.bin'),clock,context:audio,gain,videoProbeEnabled:true,diagnostic:(kind,detail)=>events.push({kind,detail,at:performance.now()}),error:e=>status('実行エラー: '+e.message)});
 const active=api.status().effectiveCoreOptions;for(const [name,value] of Object.entries(manifest.checkpoint.status.effectiveCoreOptions))if(active?.[name]!==value)throw Error('設定不一致: '+name);
 await api.importState(originalState);
 for(const e of manifest.checkpoint.held)api.input(e.player,e.id,e.value);
 const seq=manifest.checkpoint.inputSeq;inputEvents=$('trace').checked?(manifest.run.inputs||manifest.checkpoint.inputs||[]).filter(e=>e.seq>seq):[];
 let replayFrame=0;api.replayInputs(()=>{while(inputIndex<inputEvents.length&&inputEvents[inputIndex].frame-manifest.checkpoint.frontendFrame<=replayFrame){const e=inputEvents[inputIndex++];api.input(e.player,e.id,e.value);events.push({kind:'replay-input',frame:replayFrame,input:e});}replayFrame++;});
 $('run').disabled=$('pause').disabled=$('log').disabled=$('state').disabled=false;
 window.replay={api,manifest,events};status('復元完了（停止中）。元のフレーム: '+manifest.frame);
 }catch(error){api?.pause();status(error.stack);window.replayError=error.message;}};
$('run').onclick=async()=>{await audio.resume();if(clockSince===null)clockSince=performance.now();controls.setEnabled(true);api.resume();status('再生中');};$('pause').onclick=()=>{api.pause();clockUS=clock();clockSince=null;controls.setEnabled(false);status('停止中');};
setInterval(()=>{if(api){events.push({kind:'snapshot',at:performance.now(),detail:api.diagnostics()});if(events.length>10000)events.splice(0,events.length-10000);}},1000);
$('log').onclick=()=>download(new Blob([JSON.stringify({schema:'integral-n64-replay-log-v1',manifest,events},null,2)],{type:'application/json'}),'n64-replay.json');
$('state').onclick=()=>download(new Blob([originalState]),'checkpoint-'+manifest.frame+'.state');
