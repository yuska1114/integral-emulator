// SPDX-License-Identifier: GPL-3.0-or-later
// One-use navigation hint only; no credentials, ROM or SAV data.
export const N64_EXIT_RETURN_KEY='integral-pwa-n64-exit-return';
const MAX_AGE=15*60*1000;
export function rememberN64Exit(storage,{scope,path,result},now=Date.now()){
 if(typeof scope!=='string'||!scope||typeof path!=='string'||!path.startsWith('/')||!['saved','discarded'].includes(result))throw Error('N64終了後の画面情報が不正です。');
 const raw=JSON.stringify({schema:1,scope,path,result,created:now});storage.setItem(N64_EXIT_RETURN_KEY,raw);
 if(storage.getItem(N64_EXIT_RETURN_KEY)!==raw)throw Error('N64終了後の画面情報を保存できません。');
}
export function takeN64Exit(storage,{scope,path},now=Date.now()){
 const raw=storage.getItem(N64_EXIT_RETURN_KEY);if(!raw)return null;
 storage.removeItem(N64_EXIT_RETURN_KEY);
 try{const m=JSON.parse(raw);return m?.schema===1&&m.scope===scope&&m.path===path&&['saved','discarded'].includes(m.result)&&Number.isSafeInteger(m.created)&&now>=m.created&&now-m.created<=MAX_AGE?m:null;}catch{return null;}
}
export async function confirmN64Stopped(server){
 const status=await server.status();if(status?.active!==false)throw Error('サーバーのゲーム終了を確認できません。再読み込みせず停止しています。');
}
