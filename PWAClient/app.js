// SPDX-FileCopyrightText: 2026 yuska (GitHub: @yuska1114)
// SPDX-License-Identifier: GPL-3.0-or-later
import {Storage, SaveJournal, accountScope, inspectROM, digest, encode, gbLaunchPreference, gbLaunchPreset, gbRuntimeOptions, saveRecoveryRecords, orderSaveRecoveryRecords} from "./storage.js";
import {positionCanvasOverlay} from "./screen.js";
import {Server} from "./server.js";
import {MobileEmulator} from "./mobile-emulator.js";
import {MobileSessions} from "./mobile-session.js";
import {Emulator} from "./emulator.js";
import {Controller, DEFAULT_KEYS, KEY_NAMES} from "./controller.js";
import {ButtonLayout, normalizeLayout} from "./layout.js";
import {mountRoomUI} from "./room-ui.js";
import {N64Emulator} from "./n64-emulator.js";
import {N64Controller,N64_KEY_ACTIONS,N64_DEFAULT_KEYS,normalizeN64Keys} from "./n64-controller.js";
import {N64_LAYOUT_PROFILE} from "./n64-layout.js";
import {runtimeBuild as loadN64RuntimeBuild} from './n64-memory.js';
import {mountN64LogUI} from "./n64-log-ui.js";
import {N64Recovery} from "./n64-recovery.js";
import {rememberN64Exit,takeN64Exit,confirmN64Stopped} from "./n64-exit-return.js";

const $ = selector => document.querySelector(selector);
const pwaVersion = document.querySelector('meta[name="integral-pwa-version"]').content;
$("#pwa-version").textContent = pwaVersion;
const storage = new Storage();
const sessionKey = "integral-pwa-session";
const loginInfoKey = "integral-pwa-login-info";
const updateReturnKey = "integral-pwa-update-return";
let applicationUpdating = false;
let automaticLoginPending = false;
let server, user, scope, journal, slots = [], run = null, releaseTab;
let screen = "login", fileAction = null;
let resumeAfterMenu = false;
let gameHasError = false;
let resumePending = false;
const DEFAULT_SETTINGS = {volume: 0.7, display: "pixelated", keys: DEFAULT_KEYS, n64Keys:N64_DEFAULT_KEYS, ...gbRuntimeOptions()};
let settings = structuredClone(DEFAULT_SETTINGS);
let operations = Promise.resolve();
let n64ROMsReady=false;
let n64ExitReloading=false;
const controller = new Controller($("#touch-controls"), () => Boolean(run && run.kind!=="n64" && emulator.running && !$("#game-menu").open));
const layout = new ButtonLayout($("#touch-controls"), () => settings.layouts, async layouts => { settings.layouts = layouts; await saveSettings(); });
const gbEmulator = new Emulator($("#display"), () => controller.mask(), error => {
  perform(() => { throw error; });
});
let emulator = gbEmulator;
const n64Emulator = new N64Emulator($("#game-screen .game-display"), error=>perform(()=>{throw error;}));
const n64Controller = new N64Controller($("#n64-controls"),(player,id,value)=>n64Emulator.input(player,id,value));
const n64Layout=new ButtonLayout($("#n64-controls"),()=>settings.n64Layouts,async layouts=>{settings.n64Layouts=layouts;await saveSettings();},N64_LAYOUT_PROFILE);
n64Emulator.clock = () => server.clock.nowUS();
const n64LogUI=mountN64LogUI(n64Emulator);
n64Emulator.runtimeBuildForProfile=id=>loadN64RuntimeBuild(id).then(p=>({abi:p.abi,files:p.files,settings:p.settings,build:p.build,memoryProfile:p.memoryProfile,sourceArchive:p.sourceArchive||null,diagnostics:p.diagnostics||null,gliden64_backports:p.gliden64_backports||null,sources:Object.fromEntries(Object.entries(p.sources||{}).map(([k,v])=>[k,v.commit])),pwaVersion}));
const n64Recovery=new N64Recovery(n64Emulator,{queue:job=>perform(job),prepare:prepareN64Recovery,restored:()=>{
  gameHasError=false;resumeAfterMenu=false;
  if(!document.hidden&&screen==="game"&&!$("#game-menu").open&&navigator.onLine&&n64Emulator.audio?.state==="running")n64Emulator.resume();
  $("#pause").textContent=n64Emulator.running?"PAUSE":"RESUME";updateResumeOverlay();
},changed:updateN64RecoveryUI});
n64Emulator.recovery=n64Recovery;
n64Emulator.onCloseStateChange=updateN64ClosingUI;
function updateN64StartButton(){
  const button=$("#start-n64");button.disabled=n64ExitReloading||!n64ROMsReady||!!n64Emulator.closing||!!n64Emulator.closeError;
  button.textContent=n64ExitReloading?"再読み込み中…":n64Emulator.closing?"終了処理中…":n64Emulator.closeError?"終了処理エラー":"START";
}
function updateN64ClosingUI(){updateN64StartButton();updateN64RecoveryUI({phase:n64Recovery.phase,active:n64Recovery.active,text:n64Recovery.text});}
function n64SAVHeld(){return run?.kind==="n64"&&(n64Recovery.holdsSAV||n64Emulator.faulted||!n64Emulator.ready);}
function updateN64RecoveryUI(info){
  const notice=$("#n64-recovery-status");notice.hidden=!(run?.kind==="n64"&&info.active&&info.text);notice.textContent=info.text;notice.dataset.phase=info.phase;
  for(const id of ['pause','reset-game','restart-n64-checkpoint','stop-game','open-game-menu'])$("#"+id).disabled=run?.kind==="n64"&&(info.phase==="recovering"||n64Emulator.closing);
  $("#save-game").disabled=Boolean(run?.record.mobile)||n64SAVHeld();
  if(run?.kind==="n64"&&info.phase==="stopped"){resumeAfterMenu=false;gameHasError=true;}
  updateResumeOverlay();
}
let n64LeaseJob=null;
async function keepN64RecoveryLease(){
  const current=run;if(current?.kind!=="n64")throw Error('N64の実行セッションがありません。');
  if(n64LeaseJob?.run===current)return n64LeaseJob.promise;
  const job={run:current};n64LeaseJob=job;
  job.promise=(async()=>{const lock=(await server.heartbeat(current.record.lock)).game_session;if(run!==current)throw Error('N64セッションが変更されました。');for(const record of current.records)record.lock=lock;})().finally(()=>{if(n64LeaseJob===job)n64LeaseJob=null;});
  return job.promise;
}
async function prepareN64Recovery(){
  const current=run;if(current?.kind!=="n64")throw Error('N64の実行セッションがありません。');
  await server.synchronizeClock();const status=await server.status(),lock=status.game_session;
  if(run!==current||!status.active||!lock.is_owner_auth_session||lock.game_session_id!==current.record.lock.game_session_id||lock.fencing_token!==current.record.lock.fencing_token||lock.save_bindings.length!==current.records.length||!lock.save_bindings.every(b=>current.records.some(r=>r.saveID===b.save_id)))throw Error('SAVロックを確認できません。自動で新しいセッションは作成しません。');
  await keepN64RecoveryLease();
}
function clearControls(){controller.clear();n64Controller.clear();}
const mobileEmulator = new MobileEmulator($("#display"), () => controller.mask(), error => perform(() => {throw error;}));
for (const core of [gbEmulator,mobileEmulator]) {
  core.clock = () => server.clock.nowUS();
  core.speed = () => core === mobileEmulator ? 1 : controller.speed;
  core.onGeometry = () => {layout.apply();updateResumeOverlay();};
  core.onStateChange = updateResumeOverlay;
}
n64Emulator.onGeometry=()=>{n64Layout.apply();updateResumeOverlay();};
n64Emulator.onStateChange=updateResumeOverlay;
const mobileSessions = () => new MobileSessions(server,storage,scope);
let mobileScenarios = [];
const roomUI = mountRoomUI({server:()=>server,user:()=>user,settings:()=>settings,show,onAuthError:error=>perform(()=>{throw error;}),
  resolveROM:async(m,role)=>{const candidates=(await server.slots()).slots.filter(s=>s.game_type===m[role+'_game_type']&&s.platform===m[role+'_platform']&&s.rom_header_title===m[role+'_rom_header_title']&&(role!=='host'||s.save_id===m.host_save_id));for(const slot of candidates){const local=await storage.get('roms',romKey(slot));if(local?.data)return {...slot,data:local.data.slice()};}throw new Error('Hostには両者のROMが必要です。ROM REGISTERで登録し、ROMファイルを端末に用意してください。');},
  place:(frame,surface,canvas)=>{const orientation=layout.currentOrientation();layout.place(frame,surface,canvas,normalizeLayout(settings.layouts?.[orientation],orientation),orientation);}});
$("#join-room").onclick=()=>perform(async()=>{if(!run&&user){await requireNoJournal();await roomUI.enter();}});
$("#create-room").onclick=()=>perform(async()=>{if(!run&&user){await requireNoJournal();await roomUI.enter(true);}});

function message(text, error = false) {
  $("#status").textContent = text;
  $("#status").classList.toggle("error", error);
  $("#game-message").textContent = screen === "game" ? text : "";
  $("#game-message").classList.toggle("error", error);
  updateResumeOverlay();
}
function loginProgress(text) {
  if (automaticLoginPending) $("#login-progress-message").textContent = text;
}
$("#login-progress").addEventListener("cancel", event => event.preventDefault());
async function report(error) {
  emulator.pause();
  if(run?.record.mobile && error.mobileRuntimeError) run.record.mobile.runtimeFailed=true;
  clearControls();
  $("#pause").textContent = "RESUME";
  message(error.message || String(error), true);
  if (run && emulator.ready) {
    gameHasError = true;
    run.syncFailed = true;
    openGameMenu(false);
    try {
      await checkpoint(false);
      await renderRecovery();
    } catch (storageError) {
      message(`${error.message} / 端末保存にも失敗しました。画面を閉じずに、通信と端末の空き容量を確認してSYNC SAVを再試行してください。${storageError.message}`, true);
    }
  }
  if (error.status === 401 && user) {
    if (run) {
      try { await checkpoint(false); }
      catch (storageError) {
        message(`端末保存に失敗しました。画面を閉じずに、空き容量を確認してSYNC SAVを再試行してください。${storageError.message}`, true);
        return;
      }
      await (run.record.mobile ? mobileSessions().cancel(run.record.mobile,"authentication expired") : stopLock(run.record.lock)).catch(() => {});
      emulator.close(); emulator=gbEmulator;run = null;controller.setTwoSlot(false);controller.setRoomMode(false);
    }
    releaseTab?.(); releaseTab = null; user = null;
    clearSession();
    $("#identity").textContent = "";
    $("#recovery").hidden = true;
    show("login");
    message("ログインの有効期限が切れました。同じアカウントでログインするとSAVを再送します。", true);
  }
}
function perform(operation) {
  operations = operations.then(operation).catch(report);
  return operations;
}
function button(text, action, className = "") {
  const element = document.createElement("button");
  element.textContent = text;
  element.className = className;
  element.onclick = () => perform(action);
  return element;
}
function show(name) {
  if (name !== "login" && !user) return;
  if (user?.must_change_password && name !== "password") name = "password";
  for (const element of document.querySelectorAll(".screen")) element.hidden = element.id !== `${name}-screen`;
  const titles = {login: "LOGIN", password: "CHANGE PASSWORD", main: "MAIN MENU", play: "PLAY GAME", gb: "GB MODE", n64:"N64 MODE", mobile: "MOBILE MODE", rom: "ROM REGISTER", settings: "SETTINGS", keys: "GB KEY CONFIG", "n64-keys":"N64 KEY CONFIG", screenshots: "SCREENSHOTS", "room-create":"CREATE ROOM", "room-join":"JOIN ROOM", room:"LINK CABLE ROOM", "room-game":"GB ROOM", game:run?.kind==="n64"?"N64 MODE": run?.record.mobile ? "MOBILE MODE" : `GB MODE · ${run?.slots.length || 1} SLOT`};
  $("#screen-title").textContent = titles[name];
  if (["room-create", "room-join", "room"].includes(name)) message("");
  screen = name;
  const n64=name==="game"&&run?.kind==="n64";
  $("#game-screen").classList.toggle("n64-game",n64);
  $("#mark-n64-freeze").hidden=!n64;$("#n64-log-actions").hidden=!n64;
  $("#display").hidden=n64;$("#touch-controls").hidden=n64;$("#n64-controls").hidden=!n64;
  const playing=["game","room-game"].includes(name);
  document.documentElement.classList.toggle("playing", playing);
  document.querySelector('meta[name="viewport"]').content = `width=device-width,initial-scale=1,viewport-fit=cover${playing ? ",maximum-scale=1,user-scalable=no" : ""}`;
  $("#save-game").disabled=Boolean(run?.record.mobile);
  $("#save-game").title=run?.record.mobile ? "MOBILE MODEのSAVは正常なEXIT時に同期します。" : "";
  if (name === "game") {
    $("#game-recovery").append($("#recovery"));
    window.scrollTo(0, 0);
    (n64?n64Layout:layout).apply();
    emulator.fitDisplay();
  } else {
    $("#game-menu").close();
    $("#open-game-menu").setAttribute("aria-expanded", "false");
    $("#recovery-home").append($("#recovery"));
  }
  controller.capture = null;n64Controller.capture=null;
  if (name === "keys") renderKeys();
  if (name === "n64-keys") renderN64Keys();
  updateResumeOverlay();
  document.querySelector(`#${name}-screen button:not(:disabled)`)?.focus({preventScroll: true});
}
function openGameMenu(resumeOnClose = emulator.running) {
  if (!run) return;
  if (!$("#game-menu").open) resumeAfterMenu = resumeOnClose;
  if (!resumeOnClose) resumeAfterMenu = false;
  emulator.pause("game-menu");
  clearControls();
  $("#pause").textContent = "RESUME";
  $("#open-game-menu").setAttribute("aria-expanded", "true");
  if (!$("#game-menu").open) $("#game-menu").showModal();
  updateResumeOverlay();
}
function updateResumeOverlay() {
  n64Controller.setEnabled(Boolean(screen==="game"&&run?.kind==="n64"&&emulator.running&&!$("#game-menu").open));
  const overlay=$("#resume-display");
  overlay.hidden=!(screen==="game" && run && emulator.ready && !emulator.running && !$("#game-menu").open);
  if(overlay.hidden)return;
  const finalizing=run.record.mobile?.cleanExit || run.record.mobile?.runtimeFailed;
  overlay.disabled=resumePending || Boolean(finalizing) || (run?.kind==="n64"&&(n64Emulator.faulted||["recovering","stopped"].includes(n64Recovery.phase)));
  overlay.querySelector("small").textContent=run?.kind==="n64"&&n64Recovery.phase==="stopped" ? "メニューから手動再走またはEXIT" : finalizing ? "メニューからEXITで終了してください" : resumePending ? "再開しています…" : gameHasError ? ($("#status").textContent || "再開できませんでした。タップして再試行") : "タップして再開";
  positionCanvasOverlay(overlay,emulator.canvas||$("#display"));
}
function requestResume() {
  if(!run || resumePending)return;
  resumePending=true;updateResumeOverlay();
  // Start Web Audio in this tap, before any authority/network await.
  const audio=emulator.prepareAudio(settings.volume,{recreate:true});audio.catch(()=>{});
  perform(async()=>{
    try{await audio;await resumeGame();closeGameMenu(false);}
    catch(error){await report(error);closeGameMenu(false);}
    finally{resumePending=false;updateResumeOverlay();}
  });
}
function closeGameMenu(resume = resumeAfterMenu) {
  $("#game-menu").close();
  $("#open-game-menu").setAttribute("aria-expanded", "false");
  resumeAfterMenu = false;
  updateResumeOverlay();
  if(resume && run && !gameHasError)requestResume();
}
function playSlotCount() { return $("#slot-count").value === "2" ? 2 : 1; }
function selectedSlot(index = 0) {
  const slot=slots.find(item=>String(item.slot)===$(index ? "#game-slot2" : "#game-slot").value);
  if (!slot?.rom_id || slot.platform!=="gb") throw new Error(`SLOT${index+1}に登録済みのGB / GBC ROMを選んでください。`);
  return slot;
}
function romKey(slot) { return JSON.stringify([scope,slot.sha256]); }
async function refreshSlots({restoreLaunch=false}={}) {
  ({slots}=await server.slots());
  for (const selector of ["#game-slot","#game-slot2"]) {
    const element=$(selector),previous=element.value;
    element.replaceChildren(...slots.filter(item=>item.rom_id && item.platform==="gb").map(slot=>new Option(`ROM${slot.slot} · ${slot.filename}`,String(slot.slot))));
    if ([...element.options].some(option=>option.value===previous)) element.value=previous;
  }
  if(restoreLaunch){
    const preset=gbLaunchPreset(slots,settings.lastGBLaunch);
    $("#slot-count").value=String(preset.count);
    $("#game-slot").value=preset.slots[0];$("#game-slot2").value=preset.slots[1];
  }
  avoidDuplicateSlot();await renderPresence();await renderSlots();
}
function avoidDuplicateSlot() {
  if ($("#game-slot2").value===$("#game-slot").value) {
    const other=[...$("#game-slot2").options].find(option=>option.value!==$("#game-slot").value);
    if (other) $("#game-slot2").value=other.value;
  }
}
async function renderPresence() {
  const count=playSlotCount();$("#slot2-fields").hidden=count!==2;
  const selected=[0,1].map(index=>slots.find(item=>String(item.slot)===$(index?"#game-slot2":"#game-slot").value));
  const roms=await Promise.all(selected.map(slot=>slot?.sha256 ? storage.get("roms",romKey(slot)) : null));
  for (let index=0;index<2;index++) {
    const slot=selected[index],rom=roms[index];
    $(index?"#rom-presence2":"#rom-presence").textContent=!slot ? "ROM REGISTERでGB / GBC ROMを登録してください。" : rom ? "ROM保存済み · サーバーのSAVを使用します。" : "ROM本体がこの端末にありません。「ROMファイルを選択」から同じROMを選んでください。";
    $(index?"#attach-rom2":"#attach-rom").disabled=!slot;
  }
  const duplicate=count===2 && selected[0]?.save_id===selected[1]?.save_id;
  if (duplicate) $("#rom-presence2").textContent="SLOT1とは別の登録枠を選んでください。各SLOTのSAVは別々に保存します。";
  $("#start-game").disabled=duplicate || roms.slice(0,count).some(rom=>!rom);
}
async function renderSlots() {
  const root = $("#rom-slots");
  root.replaceChildren();
  for (const slot of slots) {
    const row = document.createElement("div");
    row.className = "rom-row";
    const title = document.createElement("p");
    title.textContent = `ROM${slot.slot} · ${slot.filename || "EMPTY"}`;
    row.append(title);
    const canEdit = !slot.rom_id || ["gb","n64"].includes(slot.platform);
    if (canEdit) {
      row.append(button(slot.rom_id ? "REPLACE" : "REGISTER", () => selectFile({kind: "register", slot})));
      if (slot.rom_id) row.append(button("DELETE", () => deleteROM(slot)));
    } else {
      const note = document.createElement("p");
      note.textContent = "N64登録済み · デスクトップ版で管理してください。";
      row.append(note);
    }
    root.append(row);
  }
}
function selectFile(action) {
  if (run) throw new Error("EXITでゲームを終了してください。");
  fileAction = action;
  $("#rom-file").accept=action.kind==="attach"?(action.slot.platform==="n64"?".z64,.n64,.v64":".gb,.gbc"):".gb,.gbc,.z64,.n64,.v64";
  $("#rom-file").value = "";
  $("#rom-file").click();
}
async function requireNoJournal() {
  await recoverPending();
  if ((await journal.list()).length) throw new Error("端末内のSAVを保持しています。通信とログイン状態を確認してください。");
}
async function addROM(file, action) {
  const rom = await inspectROM(file);
  if (action.kind === "attach") {
    if (rom.sha256 !== action.slot.sha256 || rom.platform!==action.slot.platform) throw new Error("登録済みROMのSHA-256と一致しません。");
    await storage.put("roms", {key: romKey(action.slot), scope, data: rom.data});
  } else {
    await requireNoJournal();
    if (action.slot.rom_id && !confirm(`ROM${action.slot.slot}の置換で、共有している旧SAVが削除されます。続けますか？`)) return;
    let initialSave;
    if(rom.platform==="gb"){
      await server.synchronizeClock();
      gbEmulator.options=gbRuntimeOptions(settings);
      initialSave=gbEmulator.load(rom.data);gbEmulator.close();
    }
    // Persist ROM first so a failed server response never leaves an unusable registration.
    await storage.put("roms", {key: JSON.stringify([scope, rom.sha256]), scope, data: rom.data});
    const {data, ...metadata} = rom;
    const result = await server.applySlot({...metadata, slot: action.slot.slot,...(initialSave?{generated_initial_save_data:encode(initialSave)}:{})});
    if (!result.slots) throw new Error("ROM登録の応答を確認できません。再読み込みしてください。");
  }
  await refreshSlots();
  if (action.kind === "register" && action.slot.sha256 && !slots.some(slot => slot.sha256 === action.slot.sha256)) {
    await storage.remove("roms", romKey(action.slot));
  }
  if(action.kind==="register"&&action.slot.platform==="n64"&&!slots.some(slot=>slot.save_id===action.slot.save_id))await storage.remove("settings",n64MempakKey(action.slot));
  if(screen==="mobile") await refreshMobile();
  if(screen==="n64") await refreshN64();
  message("ROMを端末に保存しました。");
}
async function deleteROM(slot) {
  await requireNoJournal();
  if (!confirm(`ROM${slot.slot}の登録とサーバーのSAVを削除します。デスクトップ版にも反映されます。続けますか？`)) return;
  await server.applySlot({slot: slot.slot, filename: "", sha256: ""});
  await refreshSlots();
  if (!slots.some(item => item.sha256 === slot.sha256)) await storage.remove("roms", romKey(slot));
  if(slot.platform==="n64")await storage.remove("settings",n64MempakKey(slot));
  message("ROM登録とSAVを削除しました。");
}
async function claimTab() {
  if (!navigator.locks) throw new Error("このブラウザーではタブ間の排他制御が使えません。ブラウザーを更新してください。");
  let resolveClaim, rejectClaim;
  const claimed = new Promise((resolve, reject) => { resolveClaim = resolve; rejectClaim = reject; });
  navigator.locks.request(`integral-pwa:${scope}`, {ifAvailable: true}, async lock => {
    if (!lock) { rejectClaim(new Error("同じアカウントが別のタブで開かれています。先にそのタブを閉じてください。")); return; }
    const held = new Promise(resolve => { releaseTab = resolve; });
    resolveClaim();
    await held;
  }).catch(rejectClaim);
  await claimed;
}
async function enterSession(identity) {
  loginProgress("設定とROM一覧を読み込んでいます…");
  user = identity.user;
  scope = accountScope(server.baseURL, identity.server.id, user.id);
  try { await claimTab(); } catch (error) { user = null; throw error; }
  $("#server-url").value = server.baseURL + "/";
  $("#server-id").value = identity.server.id;
  $("#username").value = user.username;
  journal = new SaveJournal(storage, scope);
  const saved = await storage.get("settings", scope);
  settings = structuredClone({...DEFAULT_SETTINGS, ...saved?.value, ...gbRuntimeOptions(saved?.value)});
  controller.keys = DEFAULT_KEYS.map((key, index) => settings.keys[index] || key);
  settings.keys = [...controller.keys];
  settings.n64Keys=n64Controller.setKeys(normalizeN64Keys(settings.n64Keys));
  $("#identity").textContent = `ID ${user.username} · ${identity.server.id}`;
  $("#volume").value = settings.volume;
  $("#display-mode").value = settings.display;
  $("#sgb-mode").value = settings.sgbEnabled ? "enable" : "disable";
  $("#ir-release-delay").value = settings.irOffDelayTicks;
  $("#display").style.imageRendering = settings.display;
  saveSession(identity);
  renderKeys();
  if (!user.must_change_password) await refreshSlots({restoreLaunch:true});
  await renderRecovery();
  const n64Return=user.must_change_password?null:takeN64Exit(sessionStorage,{scope,path:location.pathname});
  if(n64Return)await refreshN64({restoreLaunch:true});
  show(user.must_change_password ? "password" : n64Return ? "n64" : "main");
  message(n64Return?(n64Return.result==="discarded"?"未送信SAVを反映せず終了し、画面を再読み込みしました。":"SAVをサーバーに保存して終了し、画面を再読み込みしました。") : "ログインしました。");
  if (!user.must_change_password) await recoverPending();
}
async function acquireLock(saveIDs, record = null, executionMode = record?.executionMode||"LOCAL_CLIENT") {
  const ids=Array.isArray(saveIDs)?saveIDs:[saveIDs];
  const status=await server.status();
  if (!status.active) return (await server.start(ids,executionMode)).game_session;
  const lock=status.game_session;
  if (record && lock.is_owner_auth_session && lock.game_session_id===record.lock.game_session_id &&
      lock.save_bindings.length===ids.length && lock.save_bindings.every(binding=>ids.includes(binding.save_id))) {
    return (await server.heartbeat(lock)).game_session;
  }
  throw new Error("このアカウントは別のゲームを実行中です。先に終了してください。");
}
async function stopLock(lock) {
  try { await server.stop(lock); }
  catch (error) {
    if (error.code === "game_session_expired") return;
    const status = await server.status();
    if (status.active && status.game_session.game_session_id === lock.game_session_id) throw error;
  }
}
function updatePlayerPresentation(index = controller.player) {
  if (!run) return;
  if(run.kind==="n64"){$("#game-screen .game-header span").textContent="INTEGRAL EMULATOR · N64";return;}
  $("#game-screen .game-header span").textContent=run.slots.length===2 ? `INTEGRAL EMULATOR · ${index+1}P` : "INTEGRAL EMULATOR";
  $("#display").setAttribute("aria-label",run.slots.length===2 ? `${index+1}P Game Boy画面` : "Game Boy画面");
}
controller.onPlayerChange=index=>{emulator.selectPlayer(index);updatePlayerPresentation(index);};
async function startGame() {
  if (run) return;
  await server.synchronizeClock();
  await requireNoJournal();
  emulator=gbEmulator;controller.setRoomMode(false);
  const selected=Array.from({length:playSlotCount()},(_,index)=>selectedSlot(index));
  if (new Set(selected.map(slot=>slot.save_id)).size!==selected.length) throw new Error("SLOT1とSLOT2には別の登録枠を選んでください。");
  const roms=await Promise.all(selected.map(slot=>storage.get("roms",romKey(slot))));
  for (let index=0;index<selected.length;index++) {
    if (!roms[index] || await digest(roms[index].data)!==selected[index].sha256) throw new Error(`SLOT${index+1}のROMファイルをもう一度選択してください。`);
  }
  message("サーバーのSAVを取得しています…");
  const lock=await acquireLock(selected.map(slot=>slot.save_id));
  try {
    const saves=await Promise.all(selected.map(slot=>server.downloadSave(slot.save_id)));
    emulator.options=gbRuntimeOptions(settings);
    if (selected.length===2) emulator.loadPair(roms.map(rom=>rom.data),saves.map(save=>save.data));
    else emulator.load(roms[0].data,saves[0].data);
    const records=await journal.beginMany(selected.map((slot,index)=>({slot,...saves[index]})),lock);
    run={slot:selected[0],record:records[0],slots:selected,records,lastUpload:performance.now()};
    controller.setTwoSlot(selected.length===2);
    gameHasError=false;message("");show("game");updatePlayerPresentation(0);
    if (!document.hidden) emulator.resume();
    $("#pause").textContent=emulator.running ? "PAUSE" : "RESUME";
  } catch(error) { emulator.close();await stopLock(lock);throw error; }
  settings.lastGBLaunch=gbLaunchPreference(selected);
  await saveSettings();
}
function n64MempakKey(slot){return JSON.stringify([scope,"n64-mempak",slot.save_id]);}
function selectedN64Slot(index=0){
  const value=$(index?"#n64-tp"+index:"#n64-slot").value,platform=index?"gb":"n64";
  if(index&&!value)return null;
  const slot=slots.find(slot=>String(slot.slot)===value&&slot.platform===platform&&slot.rom_id);
  if(!slot)throw new Error(index?`${index}PのGB ROMを確認してください。`:"登録済みのN64 ROMを選択してください。");return slot;
}
function n64Slots(){
  const cart=selectedN64Slot(),transfer=Array.from({length:4},(_,index)=>selectedN64Slot(index+1));
  const selected=[cart,...transfer.filter(Boolean)];
  if(new Set(selected.map(slot=>slot.save_id)).size!==selected.length)throw new Error("Transfer Pakにはそれぞれ別の登録枠を選択してください。");
  return {cart,transfer,selected};
}
async function refreshN64({restoreLaunch=false}={}){
  const remember=settings.lastN64Launch;
  for(let index=0;index<5;index++){
    const select=$(index?"#n64-tp"+index:"#n64-slot"),previous=select.value,platform=index?"gb":"n64",available=slots.filter(slot=>slot.rom_id&&slot.platform===platform);
    select.replaceChildren(...(index?[new Option("NONE","")]:[]),...available.map(slot=>new Option(`ROM${slot.slot} · ${slot.filename}`,String(slot.slot))));
    if([...select.options].some(option=>option.value===previous))select.value=previous;
    if(restoreLaunch){
      const wanted=index?remember?.transfer?.[index-1]:remember?.cart;
      const candidates=available.filter(slot=>slot.sha256===wanted?.sha256),matching=candidates.find(slot=>Number(slot.slot)===wanted?.slot)||candidates[0];
      select.value=matching?String(matching.slot):index?"":available[0]?String(available[0].slot):"";
    }
  }
  await renderN64Presence();
}
async function renderN64Presence(){
  let missing=false;
  for(let index=0;index<5;index++){
    const value=$(index?"#n64-tp"+index:"#n64-slot").value,slot=slots.find(slot=>String(slot.slot)===value),local=slot?.rom_id?await storage.get("roms",romKey(slot)):null;
    $(index?"#attach-n64-tp"+index:"#attach-n64-rom").disabled=!slot?.rom_id;
    $(index?"#n64-tp-presence"+index:"#n64-presence").textContent=slot?.rom_id?(local?"ROM保存済み · サーバーのSAVを使用します。":"ROMファイルを選択してください。"):index?"接続なし":"ROM REGISTERでN64 ROMを登録してください。";
    if((!index||value)&&!local)missing=true;
  }
  try{n64Slots();}catch(error){missing=true;$("#n64-presence").textContent=error.message;}
  n64ROMsReady=!missing;updateN64StartButton();
}
async function startN64(){
  if(run||n64ExitReloading)return;await n64Emulator.waitForClose();await requireNoJournal();
  await server.synchronizeClock();
  const {cart,transfer,selected}=n64Slots(),roms=await Promise.all(selected.map(slot=>storage.get("roms",romKey(slot))));
  for(let index=0;index<selected.length;index++)if(!roms[index]||await digest(roms[index].data)!==selected[index].sha256)throw new Error(`ROM${selected[index].slot}のファイルをもう一度選択してください。`);
  message("N64とTransfer PakのSAVを取得しています…");
  const lock=await acquireLock(selected.map(slot=>slot.save_id),null,"N64_RUNTIME_CLIENT");let records;
  try{
    const saves=await Promise.all(selected.map(slot=>server.downloadSave(slot.save_id))),mempak=await storage.get("settings",n64MempakKey(cart));let index=1;
    const attachments=transfer.map(slot=>{if(!slot)return null;const current=index++;return {rom:roms[current].data,save:saves[current].data};});
    emulator=n64Emulator;emulator.logContext={version:pwaVersion,cartridge:{...cart,size:roms[0].data.length},transfer:transfer.map(slot=>slot?{...slot,size:roms[selected.indexOf(slot)]?.data.length}:null)};emulator.setDisplay(settings.display);await emulator.load(roms[0].data,saves[0].data,attachments,mempak?.data);
    records=await journal.beginMany(selected.map((slot,index)=>({slot,...saves[index]})),lock,{executionMode:"N64_RUNTIME_CLIENT"});
    run={kind:"n64",slot:cart,slots:selected,record:records[0],records,lastUpload:performance.now()};
    clearControls();controller.setTwoSlot(false);gameHasError=false;message("");show("game");updatePlayerPresentation();
    n64Recovery.start(emulator.activeRecoveryEnabled);if(!document.hidden)emulator.resume();$("#pause").textContent=emulator.running?"PAUSE":"RESUME";
  }catch(error){try{await n64Emulator.close();}finally{emulator=gbEmulator;run=null;try{if(records)await journal.removeMany(records);}finally{await stopLock(lock);}}throw error;}
  const identity=slot=>slot?{slot:Number(slot.slot),sha256:slot.sha256}:null;
  settings.lastN64Launch={cart:identity(cart),transfer:transfer.map(identity)};await saveSettings();
}
function mobileSlot(){
  const slot=slots.find(s=>String(s.slot)===$("#mobile-slot").value);
  if(!slot?.rom_id||slot.platform!=="gb")throw new Error("登録済みのGB / GBC ROMを選んでください。");return slot;
}
async function refreshMobile({restoreLaunch=false}={}){
  const select=$("#mobile-slot"),previous=select.value;
  select.replaceChildren(...slots.filter(s=>s.rom_id&&s.platform==="gb").map(s=>new Option(`ROM${s.slot} · ${s.filename}`,String(s.slot))));
  if([...select.options].some(o=>o.value===previous))select.value=previous;
  if(restoreLaunch)select.value=gbLaunchPreset(slots,settings.lastMobileLaunch).slots[0];
  $("#start-mobile").disabled=true;$("#attach-mobile-rom").disabled=!select.value;
  $("#mobile-scenario").replaceChildren();mobileScenarios=[];
  if(!select.value){$("#mobile-presence").textContent="ROM REGISTERでROMを登録してください。";return;}
  const slot=mobileSlot(),rom=await storage.get("roms",romKey(slot));
  $("#mobile-presence").textContent=rom ? "ROM保存済み · サーバーのSAVを使用します。" : "ROMファイルを選択してください。";
  try{
    mobileScenarios=await mobileSessions().scenarios(slot);
    $("#mobile-scenario").replaceChildren(...mobileScenarios.map(s=>new Option(s.display_name,s.scenario_id,false,s.default)));
    $("#start-mobile").disabled=!rom;
  }catch(error){if(error.status===401)throw error;$("#mobile-presence").textContent=error.message;}
}
async function startMobile(){
  if(run)return;
  await server.synchronizeClock();
  await requireNoJournal();
  const slot=mobileSlot(),scenario=$("#mobile-scenario").value,rom=await storage.get("roms",romKey(slot));
  if(!rom||await digest(rom.data)!==slot.sha256||!mobileScenarios.some(s=>s.scenario_id===scenario))throw new Error("ROMとシナリオを確認してください。");
  message("Mobileセッションを準備しています…");await mobileEmulator.initialize();
  const api=mobileSessions(),{session,contract}=await api.create(slot,scenario);
  try{
    const save=await server.downloadSave(slot.save_id);emulator=mobileEmulator;
    emulator.options=gbRuntimeOptions(settings);
    emulator.loadMobile(rom.data,save.data,contract);
    const record=await journal.begin(slot,save.save,save.data,api.fence(session),{...session,cleanExit:false,runtimeFailed:false});
    run={slot,slots:[slot],record,records:[record],lastUpload:performance.now()};
    controller.setTwoSlot(false);controller.setRoomMode(true);gameHasError=false;
    message("");show("game");updatePlayerPresentation(0);
    if(!document.hidden)emulator.resume();$("#pause").textContent=emulator.running?"PAUSE":"RESUME";
  }catch(error){mobileEmulator.close();emulator=gbEmulator;run=null;controller.setRoomMode(false);await api.cancel(session,"startup failed").catch(()=>{});throw error;}
  finally{for(const a of contract.artifacts)a.bytes.fill(0);}
  settings.lastMobileLaunch=gbLaunchPreference([slot]);
  await saveSettings();
}
function assertMobilePlayable(){
  if(!run?.record.mobile)return;
  if(run.record.mobile.cleanExit||run.record.mobile.runtimeFailed)throw new Error("Mobileの終了処理中です。EXITで終了を再試行してください。");
  emulator.assertHealthy();
}
async function stopMobile(){
  const record=run.record,api=mobileSessions();
  if(record.mobile.runtimeFailed){
    if(!confirm("Mobileの実行が異常終了しました。今回のSAVを反映せず終了しますか？"))return;
    await api.cancel(record.mobile,"runtime failed");await journal.remove(record);
  }else{
    if(!record.mobile.cleanExit){emulator.assertHealthy();await checkpoint(false);record.mobile.cleanExit=true;await journal.store(record);}
    await api.finish(record,journal);
  }
  const failed=record.mobile.runtimeFailed;
  emulator.close();emulator=gbEmulator;run=null;controller.setTwoSlot(false);controller.setRoomMode(false);
  show("mobile");await renderRecovery();message(failed?"今回のSAVは反映せず終了しました。":"SAVをサーバーに保存して終了しました。");
}
async function flushRecords(records, allowed=()=>true) {
  for (const record of records) {if(!allowed()||await journal.flush(record,server,{allowed})===false||!allowed()||await journal.flush(record,server,{allowed})===false)return false;}
  return true;
}
async function checkpoint(upload = true) {
  if (!run || run.record.mobile?.cleanExit) return;
  const current=run,core=emulator,token=core.runtimeToken;
  const allowed=()=>run===current&&emulator===core&&(current.kind!=="n64"||(!n64SAVHeld()&&core.runtimeToken===token));
  if(!allowed())return false;
  // Snapshot all batteries and mempak in the same turn before yielding to storage.
  const data=current.records.map((_,index)=>core.save(index)),mempak=current.kind==="n64"?n64Emulator.mempak():null;
  await journal.checkpointMany(current.records,data,{allowed});
  if(!allowed())return false;
  if(current.kind==="n64")await storage.put("settings",{key:n64MempakKey(current.slot),scope,data:mempak});
  if(!allowed())return false;
  if (upload && !current.record.mobile) {if(!await flushRecords(current.records,allowed))return false;current.lastUpload=performance.now();current.syncFailed=false;await renderRecovery();}
  return true;
}
async function maintain() {
  if (!run) return;
  if(run.kind==="n64"&&n64Recovery.holdsSAV){await keepN64RecoveryLease();return;}
  await server.synchronizeClock({force:false});
  await checkpoint(false);
  const lock=run.record.mobile ? mobileSessions().fence(await mobileSessions().heartbeat(run.record.mobile)) : (await server.heartbeat(run.record.lock)).game_session;
  for (const record of run.records) record.lock=lock;
  await journal.storeMany(run.records);
  if (performance.now()-run.lastUpload>=10000) await checkpoint(true);
}
async function resumeGame() {
  if (!run) return;
  if(run.kind==="n64"&&["recovering","stopped"].includes(n64Recovery.phase))throw Error("メニューから手動再走またはEXITを選んでください。");
  await server.synchronizeClock();
  assertMobilePlayable();
  await checkpoint(false);
  if(run.kind==="n64"&&n64Recovery.active&&n64Recovery.holdsSAV)await prepareN64Recovery();else await refreshAuthority(run.records);
  await checkpoint(true);
  if(document.hidden){updateResumeOverlay();return;}
  emulator.resume();
  gameHasError = false;
  updateResumeOverlay();
  $("#pause").textContent = "PAUSE";
  message("");
}
async function resetGame() {
  if (!run) return;
  if(n64SAVHeld())throw Error("SAV同期保留中です。手動再走またはEXITを選んでください。");
  assertMobilePlayable();
  emulator.pause();
  clearControls();
  if(await checkpoint(false)===false)throw Error("SAV同期保留へ切り替わりました。手動再走またはEXITを選んでください。");
  await refreshAuthority(run.records);
  if(await checkpoint(true)===false)throw Error("SAV同期保留へ切り替わりました。手動再走またはEXITを選んでください。");
  controller.turboButtons = 0;
  await emulator.reset();
  if(run.kind==="n64")n64Recovery.start(n64Emulator.activeRecoveryEnabled);
  await checkpoint(false);
  gameHasError = false;
  message("");
  if (!document.hidden) {
    emulator.resume();
    $("#pause").textContent = "PAUSE";
    closeGameMenu(false);
  } else {
    resumeAfterMenu = false;
    message("ゲームをリセットしました。RESUMEで再開してください。");
  }
}
async function restartN64Checkpoint() {
  if(run?.kind!=="n64")return;
  emulator.pause("checkpoint-retry-menu");clearControls();
  if(n64Recovery.active){await prepareN64Recovery();n64Recovery.manualBegin();}else await refreshAuthority(run.records);
  // Never read batteries from the possibly damaged old WASM instance.
  let detail;try{detail=await n64Emulator.restartCheckpoint({keepFrozen:n64Recovery.active});if(n64Recovery.active)n64Recovery.manualRestored(detail);}catch(error){if(n64Recovery.active)n64Recovery.halt("手動再走に失敗しました。",error);throw error;}
  gameHasError=false;run.syncFailed=false;
  message(`ステート（${detail.frame}f）の読込みが完了しました。${n64Recovery.active?"ゲーム描画の再開を確認中です。":"描画復旧は未確認です。"}診断ログは継続します。`);
  resumeAfterMenu=false;
  if(!document.hidden){emulator.resume();$("#pause").textContent="PAUSE";closeGameMenu(false);}
}
async function stopGame() {
  if (!run) return;
  if(run.record.mobile){emulator.pause();clearControls();return stopMobile();}
  const discardN64=n64SAVHeld();
  emulator.pause();
  clearControls();
  if(!discardN64){if(await checkpoint(false)===false)throw Error("SAV同期保留へ切り替わりました。EXITをもう一度選んで終了方法を確認してください。");await refreshAuthority(run.records);if(await checkpoint(true)===false)throw Error("SAV同期保留へ切り替わりました。EXITをもう一度選んで終了方法を確認してください。");}
  await stopLock(run.record.lock);
  if(run.kind==="n64")await confirmN64Stopped(server);
  await journal.removeMany(run.records);
  const destination=run.kind==="n64"?"n64":"gb";
  let closeError=null;
  if(run.kind==="n64")message("N64の終了処理中です…");
  try{await emulator.close();}catch(error){closeError=error;}
  run=null;emulator=gbEmulator;controller.setTwoSlot(false);
  $("#game-screen .game-header span").textContent="INTEGRAL EMULATOR";
  await renderRecovery();
  if(destination==="n64"&&!closeError){
    try{
      rememberN64Exit(sessionStorage,{scope,path:location.pathname,result:discardN64?"discarded":"saved"});
      n64ExitReloading=true;updateN64StartButton();show("n64");
      message("N64を終了しました。画面を再読み込みしています…");
      location.reload();return;
    }catch(error){n64ExitReloading=false;try{takeN64Exit(sessionStorage,{scope,path:location.pathname});}catch{}updateN64StartButton();show("n64");throw Error("ゲーム終了後の再読み込みに失敗しました。 "+error.message);}
  }
  show(destination);
  if(closeError)throw Error("N64の終了処理に失敗しました。ページを再読み込みしてください。 "+closeError.message);
  message(discardN64?"未送信SAVを反映せず終了しました。":"SAVをサーバーに保存して終了しました。");
}
async function refreshAuthority(records) {
  if(records[0].mobile){await mobileSessions().prepare(records[0],journal);return;}
  const lock=await acquireLock(records.map(record=>record.saveID),records[0]);
  try {
    const saves=await Promise.all(records.map(record=>server.downloadSave(record.saveID)));
    await journal.reconcileMany(records,saves.map(result=>result.save),lock);
  } catch(error) {
    if (lock.game_session_id!==records[0].lock.game_session_id) await stopLock(lock).catch(()=>{});
    throw error;
  }
}
async function recover(records) {
  if (run) throw new Error("先にEXITでゲームを終了してください。");
  records=orderSaveRecoveryRecords(records);
  for (const record of records) {
    if (!slots.some(slot=>slot.save_id===record.saveID && slot.sha256===record.romHash)) throw new Error("ROM登録が変更されています。未送信SAVを端末内に保持しています。");
  }
  if(records[0].mobile){const result=await mobileSessions().recover(records[0],journal);await renderRecovery();message(result==="saved"?"Mobile SAVの同期が完了しました。":"前回は正常終了を確認できなかったため、Mobile SAVを反映せず終了しました。");return;}
  await refreshAuthority(records);
  try {
    await flushRecords(records);await stopLock(records[0].lock);await journal.removeMany(records);
  } catch(error) { await stopLock(records[0].lock).catch(()=>{});throw error; }
  await renderRecovery();message("SAVの再送が完了しました。");
}
async function recoverPending() {
  if (!journal || run || !navigator.onLine) return;
  const records=await journal.list(),seen=new Set();
  if (records.length) loginProgress("SAVを同期中…");
  for (const record of records) {
    const group=record.groupID || record.key;
    if (seen.has(group)) continue;
    seen.add(group);
    const members=record.groupID ? records.filter(item=>item.groupID===group) : [record];
    try { await recover(members); }
    catch(error) { await renderRecovery();message(`SAVを端末内に保持しています。${error.message}`,true);return; }
  }
}
async function renderRecovery() {
  const records = saveRecoveryRecords(await journal.list(),run?.records,run?.syncFailed);
  $("#recovery").hidden = records.length === 0;
  $("#recovery-message").textContent = run?.record.mobile ? "MOBILE MODEのSAVは正常なEXIT時に同期します。" : run ? "SYNC SAVでサーバーに保存できます。" : "接続後に自動で再送します。";
  $("#recovery-list").replaceChildren(...records.map(record => {
    const name = document.createElement("p");
    name.textContent = record.filename;
    return name;
  }));
}
function renderKeys() {
  $("#key-settings").replaceChildren();
  KEY_NAMES.forEach((name, index) => {
    const row = document.createElement("div");
    row.className = "key-row";
    const label = document.createElement("span");
    label.textContent = name;
    const change = button(settings.keys[index], () => {
      change.textContent = "PRESS A KEY";
      controller.capture = code => perform(async () => {
        const duplicate = settings.keys.indexOf(code);
        if (duplicate !== -1 && duplicate !== index) throw new Error("そのキーは別のボタンに割り当てられています。");
        settings.keys[index] = code;
        controller.keys = [...settings.keys];
        await saveSettings();
        renderKeys();
      });
    });
    row.append(label, change);
    $("#key-settings").append(row);
  });
}
function renderN64Keys(){
  $("#n64-key-settings").replaceChildren();
  const names={UP:"DPAD UP",DOWN:"DPAD DOWN",LEFT:"DPAD LEFT",RIGHT:"DPAD RIGHT",CUP:"C UP",CDOWN:"C DOWN",CLEFT:"C LEFT",CRIGHT:"C RIGHT",STICK_UP:"STICK UP",STICK_DOWN:"STICK DOWN",STICK_LEFT:"STICK LEFT",STICK_RIGHT:"STICK RIGHT"};
  for(const action of N64_KEY_ACTIONS){
    const row=document.createElement("div");row.className="key-row";const label=document.createElement("span");label.textContent=names[action]||action;
    const change=button(settings.n64Keys[action],()=>{
      change.textContent="PRESS A KEY";message("");
      n64Controller.capture=code=>perform(async()=>{
        try{
          if(!code)return;
          if(Object.entries(settings.n64Keys).some(([key,value])=>key!==action&&value===code))throw Error("そのキーは別のN64ボタンに割り当てられています。");
          settings.n64Keys=n64Controller.setKeys({...settings.n64Keys,[action]:code});await saveSettings();message("N64キー設定を保存しました。");
        }finally{renderN64Keys();}
      });
    });row.append(label,change);$("#n64-key-settings").append(row);
  }
}
async function saveSettings() {
  await storage.put("settings", {key: scope, scope, value: settings});
}
let screenshotURLs = [];
async function renderScreenshots() {
  screenshotURLs.forEach(url => URL.revokeObjectURL(url));
  screenshotURLs = [];
  $("#screenshots").replaceChildren();
  const shots = (await storage.list("screenshots", scope)).sort((a, b) => b.created - a.created);
  for (const shot of shots) {
    const blob = shot.blob || new Blob([shot.data], {type: "image/png"});
    const url = URL.createObjectURL(blob);
    screenshotURLs.push(url);
    const card = document.createElement("div");
    const image = document.createElement("img");
    image.src = url;
    image.alt = shot.filename;
    const link = document.createElement("a");
    link.href = url;
    link.download = `${shot.created}.png`;
    link.textContent = "PNG DOWNLOAD";
    card.append(image, link, button("DELETE", async () => {
      await storage.remove("screenshots", shot.key);
      await renderScreenshots();
    }));
    $("#screenshots").append(card);
  }
}

function storedJSON(storage, key) {
  const value = storage.getItem(key);
  if (!value) return null;
  try {
    const parsed = JSON.parse(value);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
  } catch { /* Remove an incomplete record without preventing manual login. */ }
  storage.removeItem(key);
  return null;
}
function saveSession(identity) {
  const session = {baseURL: server.baseURL, token: server.token, remember: $("#remember-login").checked};
  sessionStorage.setItem(sessionKey, JSON.stringify(session));
  if ($("#remember-login").checked) {
    localStorage.setItem(loginInfoKey, JSON.stringify({baseURL: server.baseURL, serverID: identity.server.id, username: identity.user.username}));
    localStorage.setItem(sessionKey, JSON.stringify(session));
  }
}
function clearSession() {
  sessionStorage.removeItem(sessionKey);
  const saved = storedJSON(localStorage, sessionKey);
  // Logging out of one tab must not remove another account's saved session.
  if (saved?.token === server?.token && saved?.baseURL === server?.baseURL) localStorage.removeItem(sessionKey);
}
$("#remember-login").onchange = () => {
  if (!$("#remember-login").checked) {
    localStorage.removeItem(sessionKey);
    localStorage.removeItem(loginInfoKey);
  }
};
$("#login-form").onsubmit = event => {
  event.preventDefault();
  if (automaticLoginPending) return;
  const password = $("#password").value;
  const login = {baseURL: $("#server-url").value, username: $("#username").value.trim(), serverID: $("#server-id").value, remember: $("#remember-login").checked};
  $("#password").value = "";
  perform(async () => {
    if (user) return;
    server = new Server(login.baseURL);
    const identity = await server.login(login.username, password, login.serverID);
    $("#remember-login").checked = login.remember;
    if (!login.remember) {
      localStorage.removeItem(sessionKey);
      localStorage.removeItem(loginInfoKey);
    }
    try { await enterSession(identity); }
    catch (error) {
      releaseTab?.(); releaseTab = null; user = null;
      show("login");
      throw error;
    }
  });
};
$("#password-form").onsubmit = event => {
  event.preventDefault();
  const password = $("#new-password").value;
  $("#new-password").value = "";
  perform(async () => {
    ({user} = await server.changePassword(password));
    await refreshSlots({restoreLaunch:true});
    show("main");
    message("パスワードを変更しました。");
  });
};
for (const element of document.querySelectorAll("[data-screen]")) element.onclick = () => perform(async () => {
  if (run) return;
  if (element.dataset.screen === "rom" || element.dataset.screen === "gb") await refreshSlots({restoreLaunch:element.dataset.screen === "gb"});
  if (element.dataset.screen === "mobile") {await refreshSlots();await refreshMobile({restoreLaunch:true});}
  if (element.dataset.screen === "n64") {await refreshSlots();await refreshN64({restoreLaunch:true});}
  if (element.dataset.screen === "screenshots") await renderScreenshots();
  message("");
  show(element.dataset.screen);
});
$("#game-slot").onchange = () => perform(async()=>{avoidDuplicateSlot();await renderPresence();});
$("#game-slot2").onchange = () => perform(renderPresence);
$("#slot-count").onchange = () => perform(async()=>{avoidDuplicateSlot();await renderPresence();});
$("#attach-rom2").onclick = () => perform(()=>selectFile({kind:"attach",slot:selectedSlot(1)}));
$("#attach-rom").onclick = () => perform(() => selectFile({kind: "attach", slot: selectedSlot()}));
$("#rom-file").onchange = () => {
  const file = $("#rom-file").files[0];
  const action = fileAction;
  if (file && action) perform(() => addROM(file, action));
};
$("#mobile-slot").onchange=()=>perform(()=>refreshMobile());
$("#attach-mobile-rom").onclick=()=>perform(()=>selectFile({kind:"attach",slot:mobileSlot()}));
$("#start-mobile").onclick=()=>{const audio=mobileEmulator.prepareAudio(settings.volume);audio.catch(()=>{});perform(async()=>{await audio;await startMobile();});};
$("#n64-slot").onchange=()=>perform(renderN64Presence);
$("#attach-n64-rom").onclick=()=>perform(()=>selectFile({kind:"attach",slot:selectedN64Slot()}));
for(let id=1;id<=4;id++){
  $("#n64-tp"+id).onchange=()=>perform(renderN64Presence);
  $("#attach-n64-tp"+id).onclick=()=>perform(()=>selectFile({kind:"attach",slot:selectedN64Slot(id)}));
}
$("#start-n64").onclick=()=>{if(n64ExitReloading||n64Emulator.closing||n64Emulator.closeError)return;const audio=n64Emulator.prepareAudio(settings.volume);audio.catch(()=>{});perform(async()=>{await audio;await startN64();});};
$("#start-game").onclick = () => {
  // Unlock audio in the user gesture before waiting on network requests (iOS).
  const audio = emulator.prepareAudio(settings.volume);
  audio.catch(() => {});
  perform(async () => { await audio; await startGame(); });
};
$("#resume-display").onclick = requestResume;
$("#pause").onclick = () => {
  if (emulator.running) {
    emulator.pause("pause-button"); clearControls(); $("#pause").textContent = "RESUME";
    perform(() => checkpoint(true));
  } else requestResume();
};
$("#open-game-menu").onclick = () => {
  openGameMenu();
  perform(() => checkpoint(true));
};
$("#close-game-menu").onclick = () => closeGameMenu();
$("#game-menu").addEventListener("cancel", event => {
  event.preventDefault();
  closeGameMenu();
});
$("#game-menu").addEventListener("click", event => {
  if (event.target !== $("#game-menu")) return;
  const bounds = $("#game-menu").getBoundingClientRect();
  if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) closeGameMenu();
});
$("#reset-game").onclick = () => {
  const audio = emulator.prepareAudio(settings.volume);
  audio.catch(()=>{});
  perform(async () => { await audio; await resetGame(); });
};
$("#restart-n64-checkpoint").onclick = () => {
  const audio=emulator.prepareAudio(settings.volume);audio.catch(()=>{});
  perform(async()=>{await audio;await restartN64Checkpoint();});
};
$("#stop-game").onclick = () => {
  if(!run)return;
  // A failed Mobile runtime has its own confirmation explaining SAV discard.
  if(!run.record.mobile?.runtimeFailed && !confirm(n64SAVHeld()?"SAV同期保留中です。\n端末内の未送信SAVを反映せず、サーバーに保存済みのSAVを維持して終了しますか？":"ゲームを終了しますか？\nSAVをサーバーに保存して終了します。"))return;
  emulator.pause();perform(stopGame);
};
$("#save-game").onclick = () => perform(async () => {
  if (!run || run.record.mobile) return;
  if(n64SAVHeld())throw Error("復旧後の安定動作を確認するまでSAV同期を保留しています。");
  if(await checkpoint(false)===false)throw Error("SAV同期保留へ切り替わったため同期を中止しました。");
  await refreshAuthority(run.records);
  if(await checkpoint(true)===false)throw Error("SAV同期保留へ切り替わったため同期を中止しました。");
  gameHasError = false;
  await renderRecovery();
  message("SAVをサーバーに保存しました。");
});
$("#edit-layout").onclick = () => layout.open();
$("#edit-n64-layout").onclick = () => n64Layout.open();
$("#n64-keys-reset").onclick=()=>perform(async()=>{settings.n64Keys=n64Controller.setKeys(N64_DEFAULT_KEYS);await saveSettings();renderN64Keys();});
$("#volume").oninput = () => {
  settings.volume = Number($("#volume").value);
  if (emulator.gain) emulator.gain.gain.value = settings.volume;
  perform(saveSettings);
};
$("#sgb-mode").onchange=()=>perform(async()=>{settings.sgbEnabled=$("#sgb-mode").value==="enable";await saveSettings();message("SGB設定を保存しました。次回起動時に反映します。");});
$("#ir-release-delay").onchange=()=>perform(async()=>{
  const input=$("#ir-release-delay"),value=input.valueAsNumber;
  if(!Number.isInteger(value)||value<0||value>256){input.value=settings.irOffDelayTicks;throw new Error("IR RELEASE DELAYは0〜256の整数を指定してください。");}
  settings.irOffDelayTicks=value;await saveSettings();message("IR設定を保存しました。次回起動時に反映します。");
});
$("#display-mode").onchange = () => perform(async () => {
  settings.display = $("#display-mode").value;
  $("#display").style.imageRendering = settings.display;
  await saveSettings();
  n64Emulator.setDisplay(settings.display);
});
function waitForWorkerInstall(worker) {
  return new Promise((resolve,reject) => {
    const timer = setTimeout(() => finish(new Error("更新のダウンロードに時間がかかっています。通信を確認してもう一度お試しください。")),45000);
    const finish = error => { clearTimeout(timer); worker.removeEventListener("statechange",check); error ? reject(error) : resolve(); };
    const check = () => {
      if (["installed","activated"].includes(worker.state)) finish();
      else if (worker.state === "redundant") finish(new Error("最新版を取得できませんでした。通信を確認してもう一度お試しください。"));
    };
    worker.addEventListener("statechange",check); check();
  });
}
function requestWorkerUpdate(worker) {
  return new Promise((resolve,reject) => {
    const channel = new MessageChannel();
    const finish = (error,value) => { clearTimeout(timer);channel.port1.close();error ? reject(error) : resolve(value); };
    const timer = setTimeout(() => finish(new Error("更新の応答がありません。もう一度お試しください。")),10000);
    channel.port1.onmessage = event => finish(null,event.data);
    try { worker.postMessage({type:"APPLY_UPDATE"},[channel.port2]); }
    catch (error) { finish(error); }
  });
}
async function updateApplication() {
  if (applicationUpdating) return;
  if (run || roomUI.active()) throw new Error("EXITでゲームを終了してから更新してください。");
  if (!navigator.onLine) throw new Error("インターネットに接続してから更新してください。");
  if (!("serviceWorker" in navigator)) throw new Error("このブラウザーではアプリの更新機能を利用できません。ページを再読み込みしてください。");
  applicationUpdating = true;
  const controls = [...document.querySelectorAll("button,input,select")].map(element=>({element,disabled:element.disabled}));
  controls.forEach(({element})=>{element.disabled = true;});
  let reloading = false, cancelActivation;
  try {
    message("最新版を確認しています…");
    const registration = await navigator.serviceWorker.register("./service-worker.js",{updateViaCache:"none"});
    await registration.update();
    if (registration.installing) await waitForWorkerInstall(registration.installing);
    const worker = registration.waiting;
    if (!worker) { message("このアプリは最新版です。");return; }
    message("最新版に更新しています…");
    const activation = new Promise((resolve,reject) => {
      const check = () => { if (navigator.serviceWorker.controller === worker) { cancelActivation();resolve(); } };
      const timer = setTimeout(() => { cancelActivation();reject(new Error("更新を切り替えられませんでした。もう一度お試しください。")); },20000);
      cancelActivation = () => { clearTimeout(timer);navigator.serviceWorker.removeEventListener("controllerchange",check); };
      navigator.serviceWorker.addEventListener("controllerchange",check);check();
    });
    activation.catch(()=>{});
    sessionStorage.setItem(updateReturnKey,screen);
    const reply = await requestWorkerUpdate(worker);
    if (!reply?.ok) throw new Error(reply?.message || "更新を適用できませんでした。もう一度お試しください。");
    await activation;
    reloading = true;
    location.reload();
  } catch (error) {
    throw new Error(`アプリを更新できませんでした。${error.message}`);
  } finally {
    cancelActivation?.();
    if (!reloading) sessionStorage.removeItem(updateReturnKey);
    controls.forEach(({element,disabled})=>{element.disabled = disabled;});
    applicationUpdating = false;
  }
}
$("#update-app").onclick = () => perform(updateApplication);
$("#login-update-app").onclick = () => perform(updateApplication);
$("#take-screenshot").onclick = () => perform(async () => {
  const blob = emulator.screenshot?await emulator.screenshot():await new Promise(resolve => $("#display").toBlob(resolve));
  if (!blob) throw new Error("スクリーンショットを保存できません。");
  const data = await blob.arrayBuffer();
  await storage.put("screenshots", {key: crypto.randomUUID(), scope, data, created: Date.now(), filename: run.slots[emulator.selectedPlayer].filename});
  message("スクリーンショットを保存しました。");
});
$("#logout").onclick = () => perform(async () => {
  if (run) await checkpoint(false);
  await server.logout();
  clearSession();
  releaseTab?.(); releaseTab = null;
  user = null; slots = []; server.token = "";
  $("#identity").textContent = "";
  $("#recovery").hidden = true;
  show("login");
  message("ログアウトしました。");
});
document.addEventListener("keydown", event => {
  if (applicationUpdating || $("#layout-editor").open) return;
  if (event.code !== "Escape" || event.target.closest("input, select") || controller.capture || n64Controller.capture) return;
  if(screen === "room-game") {event.preventDefault();if(!$("#room-game-menu").open)$("#room-menu-open").click();return;}
  if (screen === "game") {
    if (!$("#game-menu").open) { event.preventDefault(); openGameMenu(); perform(() => checkpoint(true)); }
    return;
  }
  const parent = {play: "main", gb: "play", mobile: "play", rom: "main", settings: "main", keys: "settings", "n64-keys":"settings", screenshots: "main"}[screen];
  if (parent) { event.preventDefault(); show(parent); }
});
for (const name of ["contextmenu", "selectstart", "dragstart"]) {
  document.addEventListener(name, event => {
    if (["game","room-game"].includes(screen) || event.target.closest?.("button, canvas")) event.preventDefault();
  });
}
for (const name of ["gesturestart", "gesturechange", "gestureend", "touchstart", "touchmove"]) {
  document.addEventListener(name, event => {
    const playing = ["game","room-game"].includes(screen);
    const editing = $("#layout-editor").open;
    if (!playing && !editing) return;
    if (name.startsWith("gesture") || event.touches?.length > 1 ||
        (playing && event.target.closest?.(".touch-controls, .dpad")) ||
        (name === "touchmove" && playing && !event.target.closest?.("#game-menu, #room-game-menu, #n64-log-dialog"))) event.preventDefault();
  }, {passive: false});
}
function updateViewport() {
  const viewport = window.visualViewport;
  const style = document.documentElement.style;
  style.setProperty("--game-height", `${viewport?.height || window.innerHeight}px`);
  style.setProperty("--game-width", `${viewport?.width || window.innerWidth}px`);
  style.setProperty("--game-top", `${viewport?.offsetTop || 0}px`);
  style.setProperty("--game-left", `${viewport?.offsetLeft || 0}px`);
  layout.apply();n64Layout.apply();
  emulator.fitDisplay();
}
window.addEventListener("resize", updateViewport);
window.visualViewport?.addEventListener("resize", updateViewport);
window.visualViewport?.addEventListener("scroll", updateViewport);
updateViewport();
document.addEventListener("visibilitychange", () => {
  if (document.hidden && run) {
    emulator.pause("visibility-hidden"); clearControls(); $("#pause").textContent = "RESUME";
    resumeAfterMenu = false;
    perform(() => checkpoint(true));
  }
  updateResumeOverlay();
});
window.addEventListener("pagehide", () => {
  if(n64ExitReloading){releaseTab?.();releaseTab=null;}
  if (run) { emulator.pause("pagehide"); perform(() => checkpoint(false)); }
});
window.addEventListener("beforeunload", event => {
  if (run) { event.preventDefault(); event.returnValue = ""; }
});
function connectionStatus() { $("#connection").textContent = navigator.onLine ? "ONLINE" : "OFFLINE"; }
window.addEventListener("offline", () => {
  connectionStatus();
  if (run) { emulator.pause("offline"); $("#pause").textContent = "RESUME"; perform(() => checkpoint(false)); }
  message("通信が切断されました。SAVを端末内に保持します。", true);
});
window.addEventListener("online", () => { connectionStatus(); if (!run && user) perform(recoverPending); });
let maintenanceQueued = false;
setInterval(() => {
  if(run?.kind==="n64"&&n64Recovery.holdsSAV){const current=run;keepN64RecoveryLease().catch(error=>{if(run!==current||!n64Recovery.active)return;if(n64Recovery.phase!=="stopped")n64Recovery.halt("サーバーとの接続・SAVロックを確認できません。",error);if(error.status===401)perform(()=>{throw error;});});return;}
  if (!run || (!emulator.running && (!run.record.mobile || run.record.mobile.cleanExit)) || maintenanceQueued) return;
  maintenanceQueued = true;
  perform(maintain).finally(() => { maintenanceQueued = false; });
}, 3000);

async function initialize() {
  if (!isSecureContext) throw new Error("HTTPSまたはlocalhostで開いてください。");
  await storage.open();
  await emulator.initialize();
  const apiBase = document.querySelector('meta[name="integral-api-base"]')?.content || "../";
  $("#server-url").value = new URL(apiBase, location.href).href;
  connectionStatus();
  show("login");
  message("サーバーのアカウントでログインしてください。");
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("./service-worker.js",{updateViaCache:"none"}).catch(error => message(`PWAキャッシュを用意できませんでした。${error.message}`, true));
  const info = storedJSON(localStorage, loginInfoKey);
  if (info && typeof info.baseURL === "string" && typeof info.username === "string" && ["primary", "secondary"].includes(info.serverID)) {
    $("#server-url").value = info.baseURL + "/";
    $("#server-id").value = info.serverID;
    $("#username").value = info.username;
    $("#remember-login").checked = true;
  }
  const session = storedJSON(sessionStorage, sessionKey) || (info && storedJSON(localStorage, sessionKey));
  if (session && typeof session.baseURL === "string" && typeof session.token === "string") {
    $("#remember-login").checked = session.remember === true;
    server = new Server(session.baseURL, session.token);
    automaticLoginPending = true;
    loginProgress("ログイン状態を確認しています…");
    $("#login-progress").showModal();
    try { await enterSession(await server.me()); }
    catch (error) {
      releaseTab?.(); releaseTab = null; user = null;
      if (error.status === 401) clearSession();
      show("login");
      throw error;
    } finally {
      automaticLoginPending = false;
      $("#login-progress").close();
      document.querySelector(`#${screen}-screen button:not(:disabled)`)?.focus({preventScroll: true});
    }
  }
  const updateReturnScreen = sessionStorage.getItem(updateReturnKey);
  if (updateReturnScreen) {
    sessionStorage.removeItem(updateReturnKey);
    if (user && updateReturnScreen === "settings") show("settings");
    message("最新版に更新しました。");
  }
}
perform(initialize);
