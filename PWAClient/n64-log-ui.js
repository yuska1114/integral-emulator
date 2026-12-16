// SPDX-License-Identifier: GPL-3.0-or-later
import {MEMORY_PROFILES,memoryProfile,memoryLabel} from './n64-memory.js';
import {CPU_BACKENDS,cpuBackend} from './n64-cpu.js';
import {N64LogStore} from './n64-log-store.js';
import {logFilename} from './n64-log-data.js';
import {CheckpointStore} from './n64-checkpoint-store.js';
import {packRepro,checkpointInputTail} from './n64-repro.js';
export function mountN64LogUI(emulator){
  const $=id=>document.getElementById(id),store=new N64LogStore(),dialog=$('n64-log-dialog'),select=$('n64-log-list');
  let rows=[],url=null,checkpointURL=null;const checkpoints=new CheckpointStore();
  const status=(text,error=false)=>{$('n64-log-status').textContent=text;$('n64-log-status').classList.toggle('error',error);if(!dialog.open)$('n64-log-live-status').textContent=text;};
  const action=fn=>async()=>{try{await fn();}catch(error){status(error.message,true);}};
  const preference='integral-n64-diagnostics-enabled';
  try{emulator.diagnosticsEnabled=localStorage.getItem(preference)!=='0';}catch{emulator.diagnosticsEnabled=true;}
  $('n64-log-enabled').checked=emulator.diagnosticsEnabled;
  try{emulator.checkpointsEnabled=localStorage.getItem('integral-n64-checkpoints')==='1';}catch{emulator.checkpointsEnabled=false;}
  try{emulator.rollbackEnabled=localStorage.getItem('integral-n64-rollback')==='1';}catch{emulator.rollbackEnabled=false;}
  $('n64-rollback-enabled').checked=emulator.rollbackEnabled;
  const rollbackControls=()=>{$('n64-checkpoint-enabled').checked=emulator.checkpointsEnabled||emulator.rollbackEnabled;$('n64-checkpoint-enabled').disabled=emulator.rollbackEnabled;};
  rollbackControls();
  $('n64-rollback-enabled').onchange=()=>{emulator.rollbackEnabled=$('n64-rollback-enabled').checked;try{localStorage.setItem('integral-n64-rollback',emulator.rollbackEnabled?'1':'0');}catch{}rollbackControls();status('次回N64起動・RESETから適用します。ON時はステート記録を有効にします。詳細ログは独立した設定です。');};
  $('n64-checkpoint-enabled').onchange=()=>{emulator.checkpointsEnabled=$('n64-checkpoint-enabled').checked;try{localStorage.setItem('integral-n64-checkpoints',emulator.checkpointsEnabled?'1':'0');}catch{}status('次回N64起動・RESETから適用します。ログとは独立した設定です。');};
  $('n64-log-enabled').onchange=()=>{emulator.diagnosticsEnabled=$('n64-log-enabled').checked;try{localStorage.setItem(preference,emulator.diagnosticsEnabled?'1':'0');}catch{}status('次回N64起動・RESETから適用します。');};
  const memorySelect=$('n64-memory-profile');memorySelect.replaceChildren(...MEMORY_PROFILES.map(p=>new Option(memoryLabel(p),p.id)));
  try{emulator.memoryProfile=memoryProfile(localStorage.getItem('integral-n64-memory-profile')||'A').id;}catch{emulator.memoryProfile='A';}
  memorySelect.value=emulator.memoryProfile;
  memorySelect.onchange=()=>{emulator.memoryProfile=memoryProfile(memorySelect.value).id;try{localStorage.setItem('integral-n64-memory-profile',emulator.memoryProfile);}catch{}status('次回N64起動・RESETから比較ランタイムを適用します。');};
  const cpuSelect=$('n64-cpu-backend');cpuSelect.replaceChildren(...CPU_BACKENDS.map(b=>new Option(b.label,b.id)));
  try{emulator.cpuBackend=cpuBackend(localStorage.getItem('integral-n64-cpu-backend')||'cached_interpreter').id;}catch{emulator.cpuBackend='cached_interpreter';}
  cpuSelect.value=emulator.cpuBackend;
  cpuSelect.onchange=()=>{emulator.cpuBackend=cpuBackend(cpuSelect.value).id;try{localStorage.setItem('integral-n64-cpu-backend',emulator.cpuBackend);}catch{}status('次回N64起動・RESETからCPU設定を適用します。ステートからの再走は起動時のCPU設定を維持します。');};
  const currentID=()=>emulator.log?.id||emulator.checkpoints?.session;
  function selection(){const row=rows.find(s=>s.id===select.value);$('n64-log-download').disabled=!row||!!row.checkpointOnly;$('n64-log-delete').disabled=!row||select.value===currentID();}
  emulator.onLogStatus=(text,error)=>{$('n64-log-live-status').textContent=text;if(dialog.open&&error)status(text,true);};
  async function refresh(wanted=currentID()||emulator.lastSessionID||select.value){
    const [logs,runs]=await Promise.all([store.list(),checkpoints.listRuns()]);
    const ids=new Set(logs.map(s=>s.id));
    rows=[...logs,...runs.filter(s=>!ids.has(s.id)).map(s=>({...s,checkpointOnly:true,status:s.frozen?'ended':'recording',updated:s.created}))].sort((a,b)=>b.created-a.created);
    select.replaceChildren(...rows.map(s=>new Option(`${new Date(s.created).toLocaleString()} · ${s.metadata.cartridge.title||s.metadata.cartridge.filename||'N64'} · ${s.checkpointOnly?'ステートのみ':s.status==='ended'?'終了':Date.now()-s.updated<15000?'記録中':'終了未確認'}${s.truncatedEvents||s.droppedEvents?' · 一部記録を省略':''}`,s.id)));
    if(rows.some(s=>s.id===wanted))select.value=wanted;
    selection();
    $('n64-log-details').textContent=rows.length?`${rows.length}件保存済み。ログとステートの記録は個別に設定できます。各記録は最大10試行分を保持します。`:'保存した診断ログ・ステートはありません。';
    await refreshCheckpoints();
  }
  async function refreshCheckpoints(){const states=select.value?await checkpoints.list(select.value):[];$('n64-checkpoint-list').replaceChildren(...states.map(s=>new Option(`${s.metadata?.frame??s.frame}f${s.metadata?.generation?` · 再走${s.metadata.generation}`:''} · ${new Date(s.created).toLocaleTimeString()}`,String(s.frame))));$('n64-checkpoint-download').disabled=!states.length;}
  async function show(){dialog.showModal();status('端末内のログを読み込んでいます…');await emulator.log?.flush();await emulator.checkpoints?.flush();await emulator.checkpointFinishing;await refresh();status('JSONにはROM・SAV本体・ログイン情報を含めません。');}
  for(const id of ['login-n64-logs','settings-n64-logs','game-n64-logs','n64-prelaunch-logs'])$(id).onclick=action(show);
  $('n64-log-close').onclick=()=>dialog.close();
  select.onchange=()=>{selection();refreshCheckpoints().catch(error=>status(error.message,true));};
  $('n64-checkpoint-download').onclick=action(async()=>{
    emulator.checkpoints?.freeze('export');
    await emulator.checkpoints?.flush();await emulator.checkpointFinishing;
    const entry=await checkpoints.read(select.value,Number($('n64-checkpoint-list').value)),run=await checkpoints.run(select.value);if(!entry||!run)throw Error('ステートが見つかりません。');
    const report=rows.find(s=>s.id===select.value)?.checkpointOnly?{session:{id:run.id,created:run.created,metadata:run.metadata},events:[],diagnosticLogging:false}:await store.read(select.value),blob=await packRepro({run:{...run,...checkpointInputTail(run,entry.metadata)},checkpoint:{...entry.metadata,inputs:[]},frame:entry.metadata.frame??entry.frame},{...entry.files,'diagnostic.json':new Blob([JSON.stringify(report)])});
    if(checkpointURL)URL.revokeObjectURL(checkpointURL);checkpointURL=URL.createObjectURL(blob);const link=$('n64-checkpoint-file');link.href=checkpointURL;link.download=`integral-n64-${select.value}-${entry.frame}f.n64repro`;link.hidden=false;link.click();status('再現データを準備しました。');
  });
  async function prepareDownload(id){
    if(emulator.log?.id===id)await emulator.log.flush();
    await emulator.logFinishing;
    const report=await store.read(id);if(!report)throw Error('この試行はログ記録がOFFです。ステートは再現データとしてダウンロードできます。');if(url)URL.revokeObjectURL(url);url=URL.createObjectURL(new Blob([JSON.stringify(report,null,2)],{type:'application/json'}));
    const link=$('n64-log-file');link.href=url;link.download=logFilename(report.session);link.hidden=false;link.textContent='JSONをダウンロード';link.click();
    status('ダウンロードを準備しました。始まらない場合は「JSONをダウンロード」を押してください。');
  }
  $('n64-log-download').onclick=action(()=>prepareDownload(select.value));
  $('n64-log-delete').onclick=action(async()=>{if(select.value===currentID())throw new Error('記録中のログは削除できません。');await store.remove(select.value);await checkpoints.remove(select.value);if(url){URL.revokeObjectURL(url);url=null;}$('n64-log-file').hidden=true;$('n64-log-file').removeAttribute('href');await refresh();status('選択した診断ログを削除しました。');});
  $('n64-log-refresh').onclick=action(()=>refresh());
  $('save-n64-log').onclick=action(async()=>{if(!emulator.log)throw new Error('記録中のN64ログがありません。');await emulator.log.flush();$('n64-log-live-status').textContent='診断ログを端末に保存しました。';});
  $('download-n64-log').onclick=action(async()=>{await show();if(!emulator.lastSessionID)throw new Error('診断ログがありません。');await prepareDownload(emulator.lastSessionID);});
  $('mark-n64-freeze').onclick=async()=>{try{if(!emulator.log&&!emulator.checkpoints)throw new Error('ログとステートの記録がOFFです。');emulator.checkpoints?.freeze('user-marker');await emulator.log?.mark();await emulator.checkpoints?.flush();$('n64-log-live-status').textContent='フリーズ時点の記録を保存しました。';}catch(error){$('n64-log-live-status').textContent=error.message;}};
  return {show,refresh,store};
}
