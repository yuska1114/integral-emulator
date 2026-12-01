// SPDX-License-Identifier: GPL-3.0-or-later
import {BUILD,PROTOCOL,hex} from '../room-protocol.js';
export async function roomSession(role='host',mode='trade'){
 const manifest={session_id:'s',session_epoch:1,host_user_id:'host',remote_user_id:'remote',host_save_id:'hs',remote_save_id:'rs',host_game_type:'gb_test',remote_game_type:'gb_test',host_platform:'gb',remote_platform:'gb',host_rom_header_title:'TEST',remote_rom_header_title:'TEST',host_base_revision:1,remote_base_revision:1,requested_mode:mode,save_policy:mode==='trade'?'commit_pair':'discard',runtime_build_id:BUILD,protocol_id:PROTOCOL};
 const stable=JSON.stringify(Object.fromEntries(Object.entries({schema:'gb-runtime-fixed-host-manifest-v1',...manifest}).sort(([a],[b])=>a.localeCompare(b))));
 return {id:'s',role,protocol_id:PROTOCOL,manifest,manifest_digest:hex(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(stable)))),state:'RUNNING'};
}
