// SPDX-License-Identifier: GPL-3.0-or-later
// Retry only the same immutable receipt. A transport error is never commit proof.
export const retryableFinish = error => !error.status&&['TypeError','TimeoutError','AbortError'].includes(error.name) || error.status>=500 ||
  error.status===400&&error.code==='validation_failed'&&error.message.endsWith('was changed concurrently');
export async function submitReceipt(server,path,body,readState,delay=ms=>new Promise(r=>setTimeout(r,ms))){
  for(let attempt=0;;attempt++){
    try{await server.request('POST',path,body);break;}
    catch(error){if(!retryableFinish(error)||attempt>=3)throw error;await delay(500);}
  }
  for(let i=0;i<40;i++){
    let s;try{s=await readState();}catch(error){if(!retryableFinish(error)||i===39)throw error;await delay(500);continue;}
    if(s.state==='FINISHED')return s;
    if(['ABORTED','BLOCKED'].includes(s.state))throw new Error('Tradeは確定されませんでした。ROOMの状態を確認してください。');
    if(!['RUNNING','FINALIZING'].includes(s.state))throw new Error('Tradeの確定状態が不正です。');
    await delay(500);
  }
  throw new Error('Tradeの確定を確認できません。終了確認を再試行してください。');
}
