// SPDX-License-Identifier: GPL-3.0-or-later
// Browser acceptance with synthetic identities/API replies; never uses a real account.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {once} from "node:events";
import {pathToFileURL} from "node:url";
import {serveDev} from "../tools/dev_server.mjs";

const [pwPath, engine = "webkit", output = "/tmp/pwa-auto-login", publicURL] = process.argv.slice(2);
fs.mkdirSync(output, {recursive: true});
const pw = await import(pathToFileURL(path.resolve(pwPath)));
const server = publicURL ? null : serveDev({port: 0});
if (server) await once(server, "listening");
const url = publicURL || `http://127.0.0.1:${server.address().port}/integral_emulator_pwa/`;
const browser = await pw[engine].launch({headless: true, ...(engine === "chromium" ? {channel: "chrome"} : {})});
const results = [];
const identity = {user: {id: "auto-user", username: "auto_test", must_change_password: false}, server: {id: "primary"}};
const slot = {slot: 1, filename: "synthetic.gb", save_id: "save-auto", rom_id: "rom-auto", sha256: "a".repeat(64), platform: "gb"};
function gate() { let release; const wait = new Promise(resolve => {release = resolve;}); return {wait, release}; }
async function scenario(mode) {
  const context = await browser.newContext({viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true, serviceWorkers: "block"});
  const page = await context.newPage(), errors = [], calls = [], auth = gate(), slots = gate(), recovery = gate();
  page.on("pageerror", error => errors.push(error.message));
  await context.route("**/WAKABA/**", async route => {
    const request = route.request(), endpoint = new URL(request.url()).pathname.slice("/WAKABA".length);
    calls.push({method: request.method(), endpoint});
    const reply = (body, status = 200) => route.fulfill({status, contentType: "application/json", body: JSON.stringify(body)});
    if (endpoint === "/me") {
      assert.equal(request.headers().authorization, "Bearer synthetic-auto-token");
      await auth.wait;
      if (mode === "expired") return reply({error: {code: "authentication_error", message: "token expired"}}, 401);
      if (mode === "network") return route.abort("failed");
      return reply(identity);
    }
    if (endpoint === "/rom-slots") { await slots.wait; return reply({slots: mode === "recovery" ? [slot] : []}); }
    if (endpoint === "/game/status" && mode === "recovery") {
      await recovery.wait;
      // A competing game must retain the recovery SAV rather than overwrite it.
      return reply({active: true, game_session: {game_session_id: "other-game", is_owner_auth_session: false}});
    }
    throw new Error(`Unexpected API call: ${request.method()} ${endpoint}`);
  });
  try {
    await page.goto(url);
    await page.waitForFunction(() => document.querySelector("#status").textContent === "サーバーのアカウントでログインしてください。");
    assert.equal(await page.locator("#login-progress").evaluate(dialog => dialog.open), false);
    if (mode === "manual") { results.push({mode, ok: true}); return; }
    await page.evaluate(async ({identity, slot, recoveryMode}) => {
      const baseURL = new URL(document.querySelector('meta[name="integral-api-base"]').content, location.href).href.replace(/\/$/, "");
      const session = {baseURL, token: "synthetic-auto-token", remember: true};
      localStorage.setItem("integral-pwa-login-info", JSON.stringify({baseURL, serverID: "primary", username: "auto_test"}));
      localStorage.setItem("integral-pwa-session", JSON.stringify(session));
      sessionStorage.setItem("integral-pwa-session", JSON.stringify(session));
      if (recoveryMode) {
        const {Storage, SaveJournal, accountScope} = await import("./storage.js");
        const storage = await new Storage().open(), journal = new SaveJournal(storage, accountScope(baseURL, "primary", identity.user.id));
        await journal.begin(slot, {revision: 1, sha256: "b".repeat(64)}, new Uint8Array([1, 2, 3]), {game_session_id: "old-game", fencing_token: 1});
        storage.db.close();
      }
    }, {identity, slot, recoveryMode: mode === "recovery"});
    await page.reload();
    await page.locator("#login-progress").waitFor({state: "visible"});
    assert.match(await page.locator("#login-progress-message").textContent(), /ログイン状態/);
    await page.keyboard.press("Escape");
    await page.mouse.click(2, 2);
    await page.evaluate(() => document.querySelector("#login-form").dispatchEvent(new Event("submit", {bubbles: true, cancelable: true})));
    assert.equal(await page.locator("#login-progress").evaluate(dialog => dialog.open), true);
    assert.equal(calls.some(call => call.endpoint === "/auth/login"), false);
    assert.equal(await page.locator("#login-form button").evaluate(button => {
      const r = button.getBoundingClientRect(); return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === button;
    }), false);
    if (mode === "timeout") {
      await page.locator("#login-progress").waitFor({state: "hidden", timeout: 20000});
      assert.equal(await page.locator("#login-screen").isVisible(), true);
      assert.ok(await page.locator("#status.error").count());
    } else {
      auth.release();
      if (["expired", "network"].includes(mode)) {
        await page.locator("#login-progress").waitFor({state: "hidden"});
        assert.equal(await page.locator("#login-screen").isVisible(), true);
        assert.ok(await page.locator("#status.error").count());
        assert.equal(await page.evaluate(() => Boolean(localStorage.getItem("integral-pwa-session"))), mode !== "expired");
      } else {
        await page.waitForFunction(() => document.querySelector("#login-progress-message").textContent.includes("設定とROM"));
        await page.screenshot({path: path.join(output, `${engine}-login-progress.png`)});
        slots.release();
        if (mode === "recovery") {
          await page.waitForFunction(() => document.querySelector("#login-progress-message").textContent === "SAVを同期中…");
          assert.equal(await page.locator("#login-progress").evaluate(dialog => dialog.open), true);
          recovery.release();
        }
        await page.locator("#login-progress").waitFor({state: "hidden"});
        assert.equal(await page.locator("#main-screen").isVisible(), true);
        assert.equal(await page.evaluate(() => document.activeElement.closest("#main-screen") !== null), true);
        if (mode === "recovery") {
          assert.match(await page.locator("#status").textContent(), /SAVを端末内に保持/);
          assert.equal(calls.some(call => call.method === "PUT"), false);
          assert.equal(await page.locator("#recovery").isVisible(), true);
        }
      }
    }
    assert.deepEqual(errors, []);
    assert.equal(calls.filter(call => call.endpoint === "/me").length, 1);
    results.push({mode, ok: true});
  } finally {
    auth.release(); slots.release(); recovery.release();
    await context.close();
  }
}
try {
  for (const mode of ["manual", "success", "expired", "network", "timeout", "recovery"]) await scenario(mode);
  console.log(JSON.stringify({engine, url, results}));
} finally {
  fs.writeFileSync(path.join(output, `${engine}-results.json`), JSON.stringify({engine, url, results}, null, 2) + "\n");
  await browser.close();
  if (server) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
}
