// SPDX-FileCopyrightText: 2026 yuska (GitHub: @yuska1114)
// SPDX-License-Identifier: GPL-3.0-or-later
import {ClockProvider,ClockSyncError} from "./clock.js";
import {decode, digest} from "./storage.js";

export class APIError extends Error {
  constructor(status, error) {
    super(error?.message || `サーバー応答エラー（${status}）`);
    this.status = status;
    this.code = error?.code;
  }
}

export class Server {
  constructor(baseURL, token = "") {
    const url = new URL(baseURL);
    if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.search || url.hash) {
      throw new Error("有効なサーバーURLを指定してください。");
    }
    this.baseURL = url.href.replace(/\/$/, "");
    this.token = token;
    this.clock = new ClockProvider();
  }
  async request(method, path, body, {timeoutMS=15000}={}) {
    const headers = {Accept: "application/json"};
    if (this.token) headers.Authorization = `Bearer ${this.token}`;
    if (body !== undefined) headers["Content-Type"] = "application/json";
    const response = await fetch(this.baseURL + path, {
      method, headers, body: body === undefined ? undefined : JSON.stringify(body),
      cache: "no-store", credentials: "omit", redirect: "error", signal: AbortSignal.timeout(timeoutMS),
    });
    const payload = await response.json().catch(error=>{if(!response.ok)throw new APIError(response.status);throw error;});
    if (!response.ok) throw new APIError(response.status, payload.error);
    return payload;
  }
  async login(username, password, serverID) {
    const result = await this.request("POST", "/auth/login", {
      username, password, server_id: serverID, client_version: "0.5.0-beta",
    });
    this.token = result.token.token;
    await this.synchronizeClock();
    return result;
  }
  async synchronizeClock({force=true}={}) {
    if(!force&&this.clock.ready&&this.clock.healthy){
      this.clock.nowUS();
      if(this.clock.monotonic()/1000<(this.clockSyncDueAt||0))return this.clock;
    }
    try {
      if(!this.clockSyncPromise){
        this.clockSyncPromise=this.clock.synchronize(() => this.request("GET", "/time", undefined, {timeoutMS:2000})).then(clock=>{
          this.clockSyncedAt=this.clock.monotonic()/1000;this.clockSyncDueAt=this.clockSyncedAt+60000;this.clockSyncError=null;return clock;
        }).finally(()=>{this.clockSyncPromise=null;});
      }
      return await this.clockSyncPromise;
    } catch(error) {
      const transportFailure=error instanceof TypeError||['AbortError','TimeoutError'].includes(error.name)||error.status>=500;
      const retryable=transportFailure||(error instanceof ClockSyncError&&error.retryable);
      if(!force&&retryable&&this.clock.ready&&this.clock.healthy){
        this.clock.nowUS();this.clockSyncError=error;this.clockSyncDueAt=this.clock.monotonic()/1000+5000;return this.clock;
      }
      throw error;
    }
  }
  async me() { await this.synchronizeClock(); return this.request("GET", "/me"); }
  slots() { return this.request("GET", "/rom-slots"); }
  applySlot(slot) { return this.request("POST", "/rom-slots/apply", {slots: [slot], confirm_delete_saves: true}); }
  async downloadSave(saveID) {
    const result = await this.request("GET", `/saves/${encodeURIComponent(saveID)}`);
    const data = decode(result.save_data);
    if (await digest(data) !== result.save.sha256) throw new Error("SAVのSHA-256が一致しません。");
    return {...result, data};
  }
  uploadSave(saveID, body) { return this.request("PUT", `/saves/${encodeURIComponent(saveID)}`, body); }
  status() { return this.request("GET", "/game/status"); }
  start(saveIDs,executionMode="LOCAL_CLIENT") { return this.request("POST", "/game/start", {execution_mode: executionMode, save_ids: Array.isArray(saveIDs)?saveIDs:[saveIDs]}); }
  heartbeat(lock) { return this.request("POST", "/game/heartbeat", this.fence(lock)); }
  stop(lock) { return this.request("POST", "/game/stop", this.fence(lock)); }
  fence(lock) { return {game_session_id: lock.game_session_id, fencing_token: lock.fencing_token}; }
  logout() { return this.request("POST", "/auth/logout", {}); }
  changePassword(password) { return this.request("POST", "/auth/change-password", {new_password: password}); }
}
