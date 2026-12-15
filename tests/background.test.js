// The background as a whole: messages in, tab messages and badges out.
import "fake-indexeddb/auto";
import { beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { installChrome } from "./chrome-mock.js";
import { EMAIL, FakeApi, PASSWORD, SERVER, vectors } from "./fake-api.js";
import { seal, unb64 } from "../src/lib/account/crypto.js";

const env = installChrome();
const { chrome, local, session, tabs, log, origin } = env;
let api;
/** Answers the desktop app's bridge: `(body) => response`, or null when the app is closed. */
let app = null;
globalThis.fetch = async (url, init) => {
  if (!url.startsWith("http://127.0.0.1:47390/")) return api.fetch(url, init);
  if (!app) throw new TypeError("connection refused");
  return new Response(JSON.stringify(await app(JSON.parse(init.body), init.signal)));
};
// What an earlier worker left behind, long past its time.
session.data = { vaultKey: vectors.vaultKey, lastActivity: 1, signIn2fa: { challenge: "c", expiresAt: 1 } };
await import("../src/background.js");
await new Promise((r) => setTimeout(r, 30));
const afterStart = structuredClone(session.data);

const MINUTE = 60_000;
const realNow = Date.now;
let skew = 0;
Date.now = () => realNow() + skew;

const settled = () => new Promise((r) => setTimeout(r, 30));
const item = { id: "00000000-0000-4000-8000-000000000001", type: "login", name: "Example", username: "ann", password: "p0", urls: ["https://example.com"], updatedAt: "2026-01-01T00:00:00.000Z" };
const tab = { id: 1, url: "https://example.com/login" };
const page = { id: "keyra-test", url: tab.url, tab, frameId: 0 };
const popupPage = { id: "keyra-test", url: `${origin}src/popup/popup.html` };

function send(msg, sender) {
  return new Promise((resolve) => chrome.runtime.onMessage.emit(msg, sender, resolve));
}
const popup = async (type, params = {}) => {
  const res = await send({ type, ...params }, popupPage);
  if (!res.ok) throw Object.assign(new Error(res.error), { code: res.error });
  return res.result;
};
const signIn = () => popup("signIn", { server: SERVER, email: EMAIL, password: PASSWORD });

beforeEach(async () => {
  skew = 0;
  app = null;
  api = new FakeApi();
  await popup("signOut", { force: true });
  await settled();
  local.data = {};
  session.data = {};
  tabs.clear();
  tabs.set(tab.id, tab);
  log.badges.clear();
  Object.assign(log, { tabMessages: [], opened: [], popups: 0 });
  api = new FakeApi();
  api.sync.write(item);
});

test("state: choose, then the account; the session is closed to pages", async () => {
  assert.deepEqual(await popup("state"), { mode: null, state: "choose", pairing: null, pairingCode: null, account: null, account2fa: null });
  assert.equal(session.accessLevel, "TRUSTED_CONTEXTS");
  assert.equal(local.accessLevel, "TRUSTED_CONTEXTS");
  assert.deepEqual(await signIn(), { status: "done" });
  await popup("sync");
  const r = await popup("state");
  assert.deepEqual([r.mode, r.state, r.account.email, r.account.sync], ["account", "unlocked", EMAIL, "idle"]);
  assert.equal((await popup("items")).logins.length, 1);
  await popup("lock");
  assert.equal((await popup("state")).state, "locked");
  await assert.rejects(popup("items"), { code: "locked" });
  await assert.rejects(popup("setMode", { mode: "app" }), { code: "account_exists" });
});

test("a starting worker removes expired secrets", () => {
  assert.deepEqual(afterStart, {});
});

test("a paired browser keeps using the app", async () => {
  local.data.pairing = { client: "c", token: "t", name: "Chrome", pairedAt: 1 };
  assert.deepEqual([(await popup("state")).mode, (await popup("state")).state], ["app", "offline"]);
  app = (body) => ({ ok: true, result: body.type === "status" ? { unlocked: true, version: "1" } : { logins: [], cards: [], identities: [] } });
  const r = await popup("state");
  assert.deepEqual([r.state, r.pairing, r.account], ["unlocked", { name: "Chrome", pairedAt: 1, test: false }, null]);
  assert.deepEqual(await popup("items"), { logins: [], cards: [], identities: [] });
});

test("pages cannot reach account messages or account data", async () => {
  await signIn();
  for (const type of ["state", "signIn", "signIn2fa", "cancel2fa", "unlock", "lock", "signOut", "sync", "setMode", "pair", "cancelPair", "activity", "keepPassword", "items", "login", "selfTest"]) {
    assert.deepEqual(await send({ type, id: item.id, force: true, mode: null }, page), { ok: false, error: "bad_request" }, type);
  }
  assert.ok(local.data.account && session.data.vaultKey);
  const info = (await send({ type: "pageInfo" }, page)).result;
  assert.deepEqual(Object.keys(info).sort(), ["autoCopyTotp", "inlineMenu", "logins", "state"]);
  assert.ok(!JSON.stringify(info).includes(EMAIL));
});

test("nothing the popup is told holds a key, a token or the challenge", async () => {
  api.code = "123456";
  const answers = [await signIn(), await popup("state")];
  assert.deepEqual(answers[1].account2fa, { email: EMAIL, server: SERVER });
  const { challenge, wrapKey } = session.data.signIn2fa;
  answers.push(await popup("signIn2fa", { code: "123456" }), await popup("sync"), await popup("state"), await popup("selfTest", { tabId: 1 }));
  const text = JSON.stringify(answers);
  for (const secret of [challenge, wrapKey, session.data.vaultKey, session.data.accessToken, "refresh-", vectors.authKey]) assert.ok(!text.includes(secret));
});

test("page state follows the vault at once: unlocked, locked, unpaired", async () => {
  const state = async () => (await send({ type: "pageInfo" }, page)).result.state;
  assert.equal(await state(), "unpaired");
  await signIn();
  await popup("sync");
  assert.equal(await state(), "unlocked");
  await popup("lock");
  await settled();
  assert.equal(await state(), "locked");
  assert.equal(log.badges.get(1), "");
  await popup("unlock", { password: PASSWORD });
  await settled();
  assert.equal(await state(), "unlocked");
  assert.equal(log.badges.get(1), "1");
  await popup("signOut", { force: true });
  await settled();
  assert.equal(await state(), "unpaired");
  assert.equal(log.badges.get(1), "");
  await popup("setMode", { mode: "account" });
  assert.equal((await popup("state")).state, "unpaired");
  assert.equal(await state(), "unpaired");
});

test("user actions restart the auto-lock, polling and pages do not", async () => {
  await signIn();
  const last = () => session.data.lastActivity;
  const start = last();
  skew = MINUTE;
  await popup("state");
  await popup("sync", { auto: true });
  await popup("items", { auto: true });
  await send({ type: "pageInfo" }, page);
  await send({ type: "capture", username: "x", password: "y" }, page);
  await send({ type: "getPending" }, page);
  assert.equal(last(), start);
  await popup("tabLogins", { tabId: 1 });
  assert.ok(last() >= start + MINUTE);
  skew = 2 * MINUTE;
  assert.equal((await send({ type: "fillFromMenu", id: item.id }, page)).result.password, "p0");
  assert.ok(last() >= start + 2 * MINUTE);
  skew = 3 * MINUTE;
  assert.deepEqual((await send({ type: "pendingAction", action: "save", at: session.data["pending:1"].at }, page)).result, { done: "saved" });
  assert.ok(last() >= start + 3 * MINUTE);
  skew = 4 * MINUTE;
  chrome.commands.onCommand.emit("autofill", tab);
  await settled();
  assert.ok(last() >= start + 4 * MINUTE);
  skew = 5 * MINUTE;
  await popup("sync");
  assert.ok(last() >= start + 5 * MINUTE);
  skew = 6 * MINUTE;
  await popup("activity");
  assert.ok(last() >= start + 6 * MINUTE);
  skew = 30 * MINUTE;
  await popup("activity"); // too late: it must not bring an expired session back
  assert.equal(session.data.vaultKey, undefined);
});

/** The app asking the user: the test answers each request, also after the extension gave it up. */
function pairingApp({ heedAbort = false } = {}) {
  const requests = [];
  app = (body, signal) => {
    if (body.type !== "pair") return { ok: true, result: { unlocked: true, version: "1" } };
    return new Promise((resolve, reject) => {
      requests.push({ code: body.code, signal, approve: (client) => resolve({ ok: true, result: { client, token: `t-${client}` } }) });
      if (heedAbort) signal.addEventListener("abort", () => reject(new DOMException("", "AbortError")));
    });
  };
  return requests;
}

test("pairing: the code is in the state until the app answers", async () => {
  const requests = pairingApp();
  const done = popup("pair");
  await settled();
  assert.equal((await popup("state")).pairingCode, requests[0].code);
  requests[0].approve("a");
  await done;
  const r = await popup("state");
  assert.deepEqual([r.mode, r.pairingCode, local.data.pairing.client], ["app", null, "a"]);
});

test("pairing can be cancelled: the request ends, the code is gone, nothing is stored", async () => {
  const requests = pairingApp({ heedAbort: true });
  await popup("setMode", { mode: "app" });
  const failed = assert.rejects(popup("pair"), { code: "cancelled" });
  await settled();
  await popup("cancelPair");
  assert.equal(requests[0].signal.aborted, true);
  await failed;
  const r = await popup("state");
  assert.deepEqual([r.mode, r.state, r.pairingCode, r.pairing], ["app", "unpaired", null, null]);
  await popup("cancelPair"); // nothing running
});

test("a cancelled pairing approved later is ignored, also by an account or a newer pairing", async () => {
  const requests = pairingApp();
  const first = assert.rejects(popup("pair"), { code: "cancelled" });
  await settled();
  await popup("cancelPair");
  await signIn();
  requests[0].approve("late");
  await first;
  assert.deepEqual([local.data.mode, local.data.pairing], ["account", undefined]);

  await popup("signOut", { force: true });
  const second = assert.rejects(popup("pair"), { code: "cancelled" });
  await settled();
  const third = popup("pair"); // replaces the second
  await settled();
  requests[1].approve("late");
  await second;
  const r = await popup("state");
  assert.deepEqual([r.pairingCode, r.pairing], [requests[2].code, null]);
  requests[2].approve("new");
  await third;
  assert.equal(local.data.pairing.client, "new");
});

test("a pairing cancelled while it is being stored is removed again", async () => {
  const requests = pairingApp();
  const failed = assert.rejects(popup("pair"), { code: "cancelled" });
  await settled();
  let cancelled;
  local.before = async (op, values) => {
    if (op !== "set" || !values.pairing) return;
    local.before = null;
    cancelled = popup("cancelPair");
    await settled();
  };
  requests[0].approve("a");
  await failed;
  await cancelled;
  assert.equal(local.data.pairing, undefined);
});

test("a code whose request died with an earlier worker is not shown", async () => {
  session.data.pairingCode = "1234-5678";
  assert.equal((await popup("state")).pairingCode, null);
});

test("a shorter auto-lock applies at once, the alarm locks too", async () => {
  await signIn();
  skew = 6 * MINUTE;
  await chrome.storage.local.set({ settings: { autoLockMinutes: 5 } });
  await settled();
  assert.deepEqual(session.data, {});
  skew = 0;
  await popup("unlock", { password: PASSWORD });
  skew = 5 * MINUTE;
  chrome.alarms.onAlarm.emit({ name: "keyra-lock" });
  await settled();
  assert.deepEqual(session.data, {});
});

/** Signs in on the page; resolves to what the save bar gets. */
async function captured(password) {
  await send({ type: "capture", username: "bob", password }, page);
  return session.data["pending:1"];
}
const act = async (action, at) => (await send({ type: "pendingAction", action, at }, page)).result;

test("a save bar acts only on the login it shows", async () => {
  seedSignedIn();
  const old = await captured("first");
  skew = 1;
  const now = await captured("second");
  assert.notEqual(old.at, now.at);
  for (const action of ["save", "dismiss", "never"]) {
    for (const at of [old.at, undefined]) {
      assert.deepEqual(await act(action, at), { done: "gone" }, action);
      assert.deepEqual(session.data["pending:1"], now, action);
    }
  }
  assert.equal(local.data.settings?.never, undefined);
  assert.equal((await popup("items")).logins.length, 0);
  assert.deepEqual(await act("save", now.at), { done: "saved" });
  assert.equal(session.data["pending:1"], undefined);
  for (const action of ["save", "dismiss", "never"]) assert.deepEqual(await act(action, now.at), { done: "gone" });
});

test("an answer to the save bar leaves a login captured meanwhile", async () => {
  for (const action of ["save", "dismiss", "never"]) {
    local.data = {};
    seedSignedIn();
    const old = await captured(`old-${action}`);
    let newer;
    session.after = async (op, key) => {
      if (op !== "get" || key !== "pending:1") return;
      session.after = null;
      newer = { ...old, password: "newer", at: old.at + 1 };
      session.data["pending:1"] = newer;
    };
    await act(action, old.at);
    assert.deepEqual(session.data["pending:1"], newer, action);
  }
});

test("only frames of the tab's own site can have a username remembered", async () => {
  const remember = (url) => send({ type: "rememberUsername", username: "eve" }, { ...page, url });
  await remember("https://ads.test/frame");
  assert.equal(session.data["user:1"], undefined);
  await remember("https://login.example.com/frame");
  assert.equal(session.data["user:1"].username, "eve");
});

test("a lock and a sign-out forget which sign-ins were just seen", async () => {
  seedSignedIn();
  const first = await captured("typed");
  skew = 1000;
  assert.equal((await captured("typed")).at, first.at); // the same sign-in, seen twice
  await popup("lock");
  assert.notEqual((await captured("typed")).at, first.at);
  await popup("signOut", { force: true });
  seedSignedIn();
  assert.ok(await captured("typed"));
});

test("signing out forgets captured logins, also one being shown or checked", async () => {
  await signIn();
  await send({ type: "capture", username: "bob", password: "captured" }, page);
  assert.ok(session.data["pending:1"]);
  let out;
  session.after = async (op, key) => {
    if (op === "get" && key === "pending:1") out ??= popup("signOut", { force: true });
  };
  await send({ type: "getPending" }, page);
  session.after = null;
  await out;
  await settled();
  assert.deepEqual(session.data, {});

});

/** Signed in and unlocked without a key derivation. */
function seedSignedIn() {
  const tokens = api.handle("POST", "/v1/auth/login", { email: EMAIL, authKey: vectors.authKey, deviceName: "test" }).body;
  local.data = {
    mode: "account",
    account: {
      server: SERVER, email: EMAIL, kdf: vectors.kdf, kdfSalt: vectors.salt, wrappedVaultKey: vectors.wrappedVaultKey,
      sessionId: tokens.sessionId, refresh: seal(unb64(vectors.vaultKey), tokens.refreshToken, "keyra-ext-refresh-v1"),
    },
  };
  session.data = { vaultKey: vectors.vaultKey, accessToken: tokens.accessToken, lastActivity: Date.now() };
}

test("nothing captured at any step of a sign-out stays behind", async () => {
  const other = { ...tab, id: 2 };
  for (let step = 1, reached = true; reached; step++) {
    for (const when of ["before", "after"]) {
      seedSignedIn();
      session.data["pending:2"] = { kind: "save", name: "x", username: "u", password: "shown", host: "example.com", at: Date.now(), shows: 0 };
      reached = false;
      let n = 0;
      let work;
      let during = true;
      const start = () => {
        reached = true;
        during = !!local.data.account;
        work = Promise.all([
          send({ type: "capture", username: "eve", password: `typed-${when}-${step}` }, page),
          send({ type: "rememberUsername", username: "eve" }, page),
          send({ type: "getPending" }, { ...page, tab: other }),
          send({ type: "generate" }, page),
          send({ type: "keepPassword", password: `made-${when}-${step}` }, popupPage),
        ]);
      };
      // Their writes are slow: an unguarded one lands after the sign-out.
      session.before = async (op, values) => {
        if (op === "set" && Object.keys(values).some((k) => /^(pending|user):|^history$/.test(k))) await settled();
        else if (when === "before" && ++n === step) start();
      };
      session.after = () => { if (when === "after" && ++n === step) start(); };
      local.before = () => { if (when === "before" && ++n === step) start(); };
      local.after = () => { if (when === "after" && ++n === step) start(); };
      await popup("signOut", { force: true });
      await work;
      await settled();
      await settled();
      session.before = session.after = local.before = local.after = null;
      // Once the account is gone a page may have its username remembered again, as before, and
      // the generator keeps its passwords again.
      if (!during) for (const k of ["user:1", "history"]) delete session.data[k];
      assert.deepEqual(session.data, {}, `${when} ${step}`);
      if (!reached) break;
    }
  }
});

test("generated passwords are kept while locked and in app mode, and removed by signing out", async () => {
  seedSignedIn();
  const kept = () => (session.data.history ?? []).map((x) => x.password);
  const { password } = (await send({ type: "generate" }, page)).result;
  await Promise.all([popup("keepPassword", { password: "one" }), popup("keepPassword", { password: "two" })]);
  assert.deepEqual(kept(), ["two", "one", password]);
  await popup("lock");
  assert.deepEqual(kept(), ["two", "one", password]);
  await popup("signOut", { force: true });
  assert.deepEqual(session.data, {});

  local.data.pairing = { client: "c", token: "t", name: "Chrome", pairedAt: 1 };
  for (let n = 1; n <= 25; n++) await popup("keepPassword", { password: `${n}` });
  await popup("unpair");
  assert.deepEqual([kept().length, kept()[0]], [20, "25"]);
});

test("a username remembered while signing out is removed", async () => {
  seedSignedIn();
  let work;
  session.before = async (op, values) => {
    if (op === "set" && "user:1" in values) await settled();
  };
  local.before = (op) => {
    if (op === "remove") work ??= send({ type: "rememberUsername", username: "eve" }, page);
  };
  await popup("signOut", { force: true });
  await work;
  await settled();
  session.before = local.before = null;
  assert.deepEqual(session.data, {});
});

test("lock and sign-out do not wait for the activity check", async () => {
  for (const type of ["lock", "signOut"]) {
    seedSignedIn();
    const ops = [];
    session.before = (op) => void ops.push(op);
    await popup(type, { force: true });
    session.before = null;
    assert.ok(!ops.includes("set"), type);
    assert.deepEqual(session.data, {});
  }
});

test("login names are not served from the cache past the auto-lock", async () => {
  seedSignedIn();
  await popup("sync");
  skew = 10 * MINUTE - 1000;
  assert.equal((await send({ type: "pageInfo" }, page)).result.logins.length, 1);
  skew = 10 * MINUTE + 1000;
  const info = (await send({ type: "pageInfo" }, page)).result;
  assert.deepEqual([info.state, info.logins], ["locked", []]);
});

test("the badge is right after the first sync", async () => {
  await signIn();
  await popup("sync");
  await settled();
  assert.equal(log.badges.get(1), "1");
});

test("show opens the popup in account mode, or a tab when it cannot", async () => {
  await signIn();
  assert.equal((await send({ type: "show" }, page)).ok, true);
  assert.equal(log.popups, 1);
  const { openPopup } = chrome.action;
  chrome.action.openPopup = async () => { throw new Error("no window"); };
  await popup("show");
  chrome.action.openPopup = openPopup;
  assert.deepEqual(log.opened, [`${origin}src/popup/popup.html`]);
});

test("self test: account and sync steps, every key has a text in both languages", async () => {
  await signIn();
  const ok = await popup("selfTest", { tabId: 1 });
  assert.deepEqual(ok.map((s) => [s.key, s.ok]), [["testAccount", true], ["testSync", true], ["testVault", true], ["testSite", true], ["testGenerator", true]]);
  const failures = [];
  api.online = false;
  failures.push(...await popup("selfTest", { tabId: 1 }));
  api.online = true;
  for (const error of ["internal_error", "record_quota_exceeded"]) {
    api.syncError = { status: 500, body: { error } };
    failures.push(...await popup("selfTest", { tabId: 1 }));
  }
  api.syncError = null;
  api.sessions.clear();
  failures.push(...await popup("selfTest", { tabId: 1 }));
  await popup("lock");
  failures.push(...await popup("selfTest", { tabId: 1 }));
  await popup("signOut", { force: true });
  await popup("setMode", { mode: "account" });
  failures.push(...await popup("selfTest", { tabId: 1 }));
  const codes = failures.filter((s) => !s.ok).map((s) => s.detail);
  assert.deepEqual(codes, ["offline", "sync_failed", "record_quota_exceeded", "relogin", "locked", "signed_out"]);
  for (const lang of ["en", "tr"]) {
    const texts = JSON.parse(readFileSync(new URL(`../_locales/${lang}/messages.json`, import.meta.url), "utf8"));
    for (const key of [...ok.map((s) => s.key), ...codes.map((c) => `err_${c}`)]) assert.ok(texts[key]?.message, `${lang} ${key}`);
  }
});

test("manifest: only alarms and unlimitedStorage are new permissions, the content policy is explicit", () => {
  const manifest = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8"));
  assert.equal(manifest.version, "0.2.0");
  // Firefox's default also upgrades http://127.0.0.1, where the desktop app listens.
  assert.deepEqual(manifest.content_security_policy, { extension_pages: "script-src 'self'; object-src 'self';" });
  assert.deepEqual(manifest.permissions, ["storage", "tabs", "contextMenus", "webNavigation", "clipboardWrite", "favicon", "alarms", "unlimitedStorage"]);
});
