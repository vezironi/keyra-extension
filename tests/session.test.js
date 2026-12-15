import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import test from "node:test";
import assert from "node:assert/strict";
import { installChrome } from "./chrome-mock.js";
import { EMAIL, FakeApi, PASSWORD, SERVER, secondPassword, vectors, wrap } from "./fake-api.js";
import { open, seal, unb64 } from "../src/lib/account/crypto.js";
import { openStore } from "../src/lib/account/store.js";
import { queueItem } from "../src/lib/account/sync.js";
import { setSettings } from "../src/lib/settings.js";
import { getMode, setMode } from "../src/lib/source.js";

const MINUTE = 60_000;
const REFRESH_AAD = "keyra-ext-refresh-v1";
const key = unb64(vectors.vaultKey);
const uid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const login = (o = {}) => ({
  id: uid(1), type: "login", name: "Example", username: "ann", password: "p0", urls: ["https://example.com"],
  attachments: [], passwordHistory: [], updatedAt: "2026-01-01T00:00:00.000Z", ...o,
});
const PAGE = { url: "https://example.com/" };
const NEW = { url: "https://new.example.org/", username: "bob", password: "fresh-secret" };

const realNow = Date.now;
let skew = 0;
Date.now = () => realNow() + skew;

let loads = 0;
/** The module as a worker sees it after a restart: empty memory, same storage. */
const restart = () => import(`../src/lib/account/session.js?${++loads}`);

async function setup() {
  skew = 0;
  globalThis.indexedDB = new IDBFactory();
  const env = installChrome();
  const api = new FakeApi();
  globalThis.fetch = api.fetch;
  return { ...env, api, s: await restart() };
}

/** A signed-in vault without running the key derivation. */
async function signedIn({ unlocked = true } = {}) {
  const env = await setup();
  const tokens = env.api.handle("POST", "/v1/auth/login", { email: EMAIL, authKey: vectors.authKey, deviceName: "test" }).body;
  env.api.sync.write(login());
  Object.assign(env.local.data, {
    mode: "account",
    account: {
      server: SERVER, email: EMAIL, kdf: vectors.kdf, kdfSalt: vectors.salt, wrappedVaultKey: vectors.wrappedVaultKey,
      sessionId: tokens.sessionId, refresh: seal(key, tokens.refreshToken, REFRESH_AAD),
    },
  });
  if (unlocked) {
    Object.assign(env.session.data, { vaultKey: vectors.vaultKey, accessToken: tokens.accessToken, lastActivity: Date.now() });
    await env.s.syncNow();
  }
  return env;
}

/** Adds a sign-in waiting for its code: finishing it needs no key derivation. */
async function waiting(prepared) {
  const env = await prepared;
  env.api.code = "123456";
  const { challenge } = env.api.handle("POST", "/v1/auth/login", { email: EMAIL, authKey: vectors.authKey, deviceName: "test" }).body;
  env.session.data.signIn2fa = { server: SERVER, email: EMAIL, kdf: vectors.kdf, kdfSalt: vectors.salt, challenge, wrapKey: vectors.wrapKey, expiresAt: Date.now() + 5 * MINUTE };
  return env;
}

const creds = (o = {}) => ({ server: SERVER, email: EMAIL, password: PASSWORD, ...o });

function signal() {
  let fire;
  const promise = new Promise((r) => { fire = r; });
  return { promise, fire };
}

/** Holds the next request to `path` after the server has processed it. */
function hold(api, path) {
  const reached = signal();
  const release = signal();
  api.after = async (p) => {
    if (p !== path) return;
    api.after = async () => {};
    reached.fire();
    await release.promise;
  };
  return { reached: reached.promise, release: release.fire };
}

const quiet = () => new Promise((r) => setTimeout(r, 30));
const storedRefresh = (local) => open(key, local.data.account.refresh, REFRESH_AAD);
const pendingOnDisk = async () => (await (await openStore()).allPending()).length;
const onlySession = (api) => [...api.sessions.values()][0];

// --- mode ---

test("existing pairing stays in app mode", async () => {
  const { local } = await setup();
  assert.equal(await getMode(), null);
  local.data.pairing = { client: "c", token: "t", name: "n" };
  assert.equal(await getMode(), "app");
});

test("app mode is refused while an account is stored, null goes back to the choice", async () => {
  const { local } = await setup();
  await setMode("app");
  assert.equal(await getMode(), "app");
  await setMode(null);
  assert.equal(await getMode(), null);
  assert.ok(!("mode" in local.data));
  await assert.rejects(setMode("other"), { code: "bad_request" });

  const env = await signedIn();
  await assert.rejects(setMode("app"), { code: "account_exists" });
  await assert.rejects(setMode(null), { code: "account_exists" });
  assert.equal(env.local.data.mode, "account");
});

// --- signing in ---

test("sign-in keeps the pairing, stores no secret in local storage and syncs", async () => {
  const { s, api, local, session } = await setup();
  api.sync.write(login());
  local.data.pairing = { client: "c", token: "t", name: "n" };
  assert.deepEqual(await s.signIn(creds({ email: ` ${EMAIL.toUpperCase()} `, server: `${SERVER}/` })), { status: "done" });
  await s.syncNow();

  assert.equal(await getMode(), "account");
  assert.ok(local.data.pairing);
  assert.equal(local.data.account.email, EMAIL);
  assert.equal(local.data.account.server, SERVER);
  assert.deepEqual(Object.keys(local.data.account).sort(), ["email", "kdf", "kdfSalt", "refresh", "server", "sessionId", "wrappedVaultKey"]);
  const disk = JSON.stringify(local.data);
  for (const secret of [PASSWORD, vectors.vaultKey, vectors.wrapKey, vectors.authKey, vectors.master, "refresh-", "access-"]) {
    assert.ok(!disk.includes(secret), secret);
  }
  assert.equal(storedRefresh(local), "refresh-1");
  assert.ok(!JSON.stringify(session.data).includes(PASSWORD));
  assert.equal((await s.accountCall("logins", PAGE)).length, 1);
  assert.equal((await s.accountState()).state, "unlocked");

  const { deviceName } = api.calls.find((c) => c.path === "/v1/auth/login").body;
  assert.match(deviceName, /^Keyra extension · /);
  assert.ok(deviceName.length <= 64);
});

test("a failed sign-in stores nothing", async () => {
  const { s, api, local, session } = await setup();
  await assert.rejects(s.signIn(creds({ password: "wrong" })), { code: "invalid_credentials" });
  api.online = false;
  await assert.rejects(s.signIn(creds()), { code: "offline" });
  await assert.rejects(s.signIn(creds({ server: "http://example.com" })), { code: "invalid_server" });
  await assert.rejects(s.signIn(creds({ password: "" })), { code: "bad_request" });
  assert.deepEqual([local.data, session.data], [{}, {}]);
  await assert.rejects(s.accountCall("items"), { code: "signed_out" });
  assert.equal((await s.accountState()).state, "signed_out");
});

test("a first sign-in clears what an earlier account left in the store", async () => {
  const { s, api } = await setup();
  const store = await openStore();
  await queueItem(store, key, login({ id: uid(9), name: "left over" }));
  await store.setMeta({ cursor: 99 });
  await s.signIn(creds());
  await s.syncNow();
  assert.equal(await pendingOnDisk(), 0);
  assert.equal(api.sync.pushes.length, 0);
  assert.equal(api.sync.pulls[0].since, 0);
});

test("2FA: survives a worker restart, a wrong code can be corrected, only the email and server are shown", async () => {
  const { s, api, session, local } = await setup();
  api.code = "123456";
  assert.deepEqual(await s.signIn(creds()), { status: "2fa" });
  assert.deepEqual(local.data, {});
  assert.deepEqual(await s.accountState(), { state: "signed_out", account: null, account2fa: { email: EMAIL, server: SERVER } });

  const s2 = await restart();
  await assert.rejects(s2.signIn2fa("000000"), { code: "invalid_code" });
  assert.deepEqual((await s2.accountState()).account2fa, { email: EMAIL, server: SERVER });
  assert.deepEqual(await s2.signIn2fa("123 456"), { status: "done" });
  assert.ok(!("signIn2fa" in session.data));
  assert.equal((await s2.accountState()).account2fa, null);
  assert.equal((await s2.accountState()).state, "unlocked");
  await s2.syncNow();
});

test("2FA: a waiting sign-in expires after 5 minutes and can be cancelled", async () => {
  const { s, api, session, alarms } = await setup();
  api.code = "123456";
  await s.signIn(creds());
  assert.ok(session.data.signIn2fa.wrapKey);
  skew = 5 * MINUTE;
  await assert.rejects(s.signIn2fa("123456"), { code: "invalid_challenge" });
  assert.deepEqual(session.data, {});

  await s.signIn(creds());
  skew += 5 * MINUTE;
  assert.ok(alarms.has("keyra-2fa"));
  await s.handleAlarm("keyra-2fa"); // nobody reads it: the alarm still removes the key
  assert.deepEqual(session.data, {});

  await s.signIn(creds());
  await s.cancel2fa();
  assert.deepEqual(session.data, {});
  await assert.rejects(s.signIn2fa("123456"), { code: "invalid_challenge" });
});

test("2FA: cancelling while the code is checked does not sign in, and ends the new server session", async () => {
  const { s, api, local, session } = await setup();
  api.code = "123456";
  await s.signIn(creds());
  const h = hold(api, "/v1/auth/login/2fa");
  const done = s.signIn2fa("123456");
  await h.reached;
  await s.cancel2fa();
  h.release();
  await assert.rejects(done, { code: "cancelled" });
  assert.deepEqual([local.data, session.data], [{}, {}]);
  await quiet();
  assert.equal(api.sessions.size, 0);
});

test("2FA: an accepted code leaves no waiting sign-in, also when the sign-in fails", async () => {
  const { s, api, session, local } = await waiting(signedIn());
  const before = structuredClone(local.data);
  api.account.wrappedVaultKey = wrap(unb64(vectors.wrapKey), new Uint8Array(32).fill(5));
  await assert.rejects(s.signIn2fa("123456"), { code: "vault_changed" });
  assert.ok(!session.data.signIn2fa);
  assert.ok(session.data.vaultKey, "the open vault stays open");
  assert.equal((await s.accountState()).account2fa, null);
  assert.deepEqual(local.data, before);

  const broken = await waiting(setup());
  broken.api.account.wrappedVaultKey = { nonce: "", ciphertext: "" };
  await assert.rejects(broken.s.signIn2fa("123456"), { code: "bad_response" });
  assert.deepEqual(broken.session.data, {});
});

test("2FA: the waiting sign-in stays when the code can be sent again", async () => {
  const { s, api, session } = await waiting(setup());
  await assert.rejects(s.signIn2fa("000000"), { code: "invalid_code" });
  api.online = false;
  await assert.rejects(s.signIn2fa("123456"), { code: "offline" });
  api.online = true;
  const { fetch } = globalThis;
  globalThis.fetch = async () => new Response('{"error":"rate_limited"}', { status: 429 });
  await assert.rejects(s.signIn2fa("123456"), { code: "rate_limited" });
  globalThis.fetch = fetch;
  assert.ok(session.data.signIn2fa);
  assert.deepEqual(await s.signIn2fa("123456"), { status: "done" });
  await s.syncNow();
});

test("2FA: a code sent twice is checked once", async () => {
  const { s, api } = await setup();
  api.code = "123456";
  await s.signIn(creds());
  const results = await Promise.all([s.signIn2fa("123456"), s.signIn2fa("123456")]);
  assert.deepEqual(results, [{ status: "done" }, { status: "done" }]);
  assert.equal(api.count("/v1/auth/login/2fa"), 1);
  await s.syncNow();
});

test("a newer sign-in replaces one still in flight", async () => {
  const { s, api, local } = await setup();
  const h = hold(api, "/v1/auth/login");
  const first = s.signIn(creds());
  await h.reached;
  const second = s.signIn(creds());
  h.release();
  await assert.rejects(first, { code: "cancelled" });
  assert.deepEqual(await second, { status: "done" });
  await s.syncNow();
  assert.equal((await s.accountState()).account.sync, "idle");
  assert.ok(api.sessions.has(local.data.account.sessionId));
});

// --- signing in again ---

test("relogin keeps pending changes; email is fixed", async () => {
  const { s, api, local } = await signedIn();
  api.online = false;
  await s.accountCall("save", NEW);
  await s.syncNow();
  api.online = true;
  const before = structuredClone(local.data);
  await assert.rejects(s.signIn(creds({ email: "other@mail.com" })), { code: "account_exists" });
  await assert.rejects(s.signIn(creds({ server: "https://other.test" })), { code: "account_exists" });
  await assert.rejects(s.signIn(creds({ password: "wrong" })), { code: "invalid_credentials" });
  assert.deepEqual(local.data, before);
  assert.equal(await pendingOnDisk(), 1);

  // The password was changed on another device: the vault key stays, its wrapping is new.
  const next = secondPassword(key);
  Object.assign(api.account, { authKey: next.authKey, wrappedVaultKey: next.wrappedVaultKey });
  assert.deepEqual(await s.signIn(creds({ password: next.password })), { status: "done" });
  await s.syncNow();
  assert.equal(api.sync.liveItems().length, 2);
  assert.equal((await s.accountState()).account.pending, 0);
  await s.lock();
  await assert.rejects(s.unlock(PASSWORD), { code: "invalid_credentials" });
  await s.unlock(next.password);
  await s.syncNow();
});

test("relogin into a re-created account is vault_changed and modifies nothing", async () => {
  const { s, api, local, session } = await signedIn();
  api.online = false;
  await s.accountCall("save", NEW);
  await s.syncNow();
  api.online = true;
  const before = structuredClone([local.data, session.data]);
  const other = secondPassword(new Uint8Array(32).fill(5));
  Object.assign(api.account, { authKey: other.authKey, wrappedVaultKey: other.wrappedVaultKey });
  await assert.rejects(s.signIn(creds({ password: other.password })), { code: "vault_changed" });
  assert.deepEqual([local.data, session.data], before);
  assert.equal(await pendingOnDisk(), 1);
});

// --- locking ---

test("locked: calls reject with locked, session storage is empty", async () => {
  const { s, session, alarms } = await signedIn();
  await s.lock();
  assert.deepEqual(session.data, {});
  for (const [type, params] of [["items"], ["logins", PAGE], ["login", { id: uid(1) }], ["save", NEW]]) {
    await assert.rejects(s.accountCall(type, params), { code: "locked" });
  }
  assert.equal((await s.accountState()).state, "locked");
  assert.equal(alarms.size, 0);
  assert.equal(await pendingOnDisk(), 0);
});

test("unlock works offline; wrong password -> invalid_credentials", async () => {
  const { s, api, session } = await signedIn();
  await s.lock();
  api.online = false;
  const requests = api.calls.length;
  await assert.rejects(s.unlock("wrong"), { code: "invalid_credentials" });
  assert.deepEqual(session.data, {});
  await s.unlock(PASSWORD);
  assert.equal((await s.accountCall("login", { id: uid(1) })).password, "p0");
  await s.syncNow();
  assert.equal(api.calls.length, requests);
  assert.equal((await s.accountState()).account.sync, "offline");
});

test("worker restart while unlocked keeps working", async () => {
  const { api } = await signedIn();
  const s2 = await restart();
  assert.equal((await s2.accountState()).state, "unlocked");
  assert.equal((await s2.accountCall("logins", PAGE)).length, 1);
  await s2.accountCall("save", NEW);
  await s2.syncNow();
  assert.equal(api.sync.liveItems().length, 2);
});

test("auto-lock uses touch, not page lookups", async () => {
  const { s, session } = await signedIn();
  skew = 6 * MINUTE;
  await s.accountCall("logins", PAGE);
  await s.accountState();
  await s.syncNow();
  skew = 10 * MINUTE;
  await assert.rejects(s.accountCall("logins", PAGE), { code: "locked" });
  assert.deepEqual(session.data, {});

  await s.unlock(PASSWORD);
  skew += 6 * MINUTE;
  await s.touch();
  skew += 6 * MINUTE;
  assert.equal((await s.accountCall("logins", PAGE)).length, 1);
  skew += 4 * MINUTE;
  await s.touch(); // too late: activity after the deadline does not bring the vault back
  assert.equal((await s.accountState()).state, "locked");
  assert.deepEqual(session.data, {});
});

test("the alarm locks at the deadline and follows later activity", async () => {
  const { s, session, alarms } = await signedIn({ unlocked: false });
  await s.unlock(PASSWORD);
  const first = alarms.get("keyra-lock").when;
  skew = 5 * MINUTE;
  await s.touch();
  skew = 10 * MINUTE;
  await s.handleAlarm("keyra-lock");
  assert.ok(session.data.vaultKey);
  assert.ok(alarms.get("keyra-lock").when >= first + 5 * MINUTE - 1000);
  skew = 15 * MINUTE + 1000;
  await s.handleAlarm("keyra-lock");
  assert.deepEqual(session.data, {});
});

test("auto-lock setting: 0 keeps the vault open, a shorter time applies at once, invalid is 10", async () => {
  const { s, session, alarms } = await signedIn();
  await setSettings({ autoLockMinutes: 0 });
  await s.applyAutoLock();
  assert.ok(!alarms.has("keyra-lock"));
  skew = 7 * MINUTE;
  assert.equal((await s.accountState()).state, "unlocked");
  await setSettings({ autoLockMinutes: 7 });
  await s.applyAutoLock();
  assert.ok(session.data.vaultKey);
  await setSettings({ autoLockMinutes: 5 });
  await s.applyAutoLock();
  assert.deepEqual(session.data, {});
});

test("a worker started after the deadline locks on the first access", async () => {
  const { session } = await signedIn();
  skew = 30 * MINUTE;
  const s2 = await restart();
  assert.equal((await s2.accountState()).state, "locked");
  assert.deepEqual(session.data, {});
});

/**
 * Runs `op` again and again, calling `interrupt` at its 1st, 2nd, ... storage step. With
 * `pause` that step waits, so the interruption gets as far as it can before `op` goes on.
 */
async function atEveryStep(prepare, op, interrupt, check, { pause = false } = {}) {
  for (let step = 1; ; step++) {
    for (const when of ["before", "after"]) {
      const env = await prepare();
      let n = 0;
      let interrupted = null;
      const hook = async () => {
        if (++n !== step) return;
        interrupted = interrupt(env);
        if (pause) await quiet();
      };
      const areas = [env.local, env.session, env.alarmHooks];
      for (const area of areas) area[when] = hook;
      const outcome = await op(env).then((value) => ({ value }), (error) => ({ error }));
      for (const area of areas) area[when] = null;
      await interrupted;
      await env.s.syncNow().catch(() => {});
      await quiet();
      if (!interrupted) return step - 1;
      await check(env, outcome, `${when} step ${step}`);
    }
  }
}

/**
 * Runs `op` again and again in a worker that dies at its 1st, 2nd, ... storage or alarm step.
 * Whatever secret is left must have the alarm that removes it.
 */
async function killAtEveryStep(prepare, op, check = () => {}) {
  for (let step = 1; ; step++) {
    const env = await prepare();
    let n = 0;
    const dead = signal();
    let killed = false;
    const hook = () => {
      if (++n < step) return null;
      killed = true;
      dead.fire();
      return new Promise(() => {}); // the worker is gone: nothing after this step happens
    };
    const areas = [env.local, env.session, env.alarmHooks];
    for (const area of areas) area.after = hook;
    await Promise.race([op(env), dead.promise]);
    await quiet();
    for (const area of areas) area.after = null;
    const at = `step ${step}`;
    const { vaultKey, lastActivity, signIn2fa } = env.session.data;
    if (vaultKey) assert.ok(env.alarms.get("keyra-lock")?.when <= lastActivity + 10 * MINUTE, `${at}: lock alarm`);
    if (signIn2fa) assert.ok(env.alarms.get("keyra-2fa")?.when <= signIn2fa.expiresAt, `${at}: 2fa alarm`);
    await check(env, at);
    if (!killed) return step - 1;
  }
}

test("a worker killed at any step leaves no secret without its alarm", async () => {
  const asks2fa = async () => {
    const env = await setup();
    env.api.code = "123456";
    return env;
  };
  assert.ok(await killAtEveryStep(asks2fa, ({ s }) => s.signIn(creds())) >= 4);
  assert.ok(await killAtEveryStep(() => signedIn({ unlocked: false }), ({ s }) => s.unlock(PASSWORD)) >= 4);
});

test("a killed re-opening does not move the lock alarm of the open session", async () => {
  const prepare = async () => {
    const env = await waiting(signedIn());
    await env.s.resume();
    skew = 5 * MINUTE;
    env.session.data.signIn2fa.expiresAt += skew;
    return env;
  };
  await killAtEveryStep(prepare, ({ s }) => s.signIn2fa("123456"));
});

test("worker start: expired secrets are removed, others get their alarms back", async () => {
  const { session, alarms } = await waiting(signedIn());
  alarms.clear();
  await (await restart()).resume();
  assert.ok(session.data.vaultKey && session.data.signIn2fa);
  assert.equal(alarms.get("keyra-lock").when, session.data.lastActivity + 10 * MINUTE);
  assert.equal(alarms.get("keyra-2fa").when, session.data.signIn2fa.expiresAt);
  assert.ok(alarms.has("keyra-sync"));
  skew = 5 * MINUTE;
  await (await restart()).resume();
  assert.ok(session.data.vaultKey && !session.data.signIn2fa);
  skew = 10 * MINUTE;
  await (await restart()).resume();
  assert.deepEqual(session.data, {});
});

test("the check at worker start does not disturb an unlock that woke the worker", async () => {
  const { session } = await signedIn();
  skew = 20 * MINUTE;
  const s2 = await restart();
  const resumed = s2.resume();
  await s2.touch();
  await s2.unlock(PASSWORD);
  await resumed;
  assert.ok(session.data.vaultKey);
  await s2.syncNow();
});

test("lock() at any step of an unlock wins", async () => {
  const steps = await atEveryStep(
    () => signedIn({ unlocked: false }),
    ({ s }) => s.unlock(PASSWORD),
    ({ s }) => s.lock(),
    ({ session }, _outcome, at) => assert.deepEqual(session.data, {}, at),
  );
  assert.ok(steps >= 2);
});

test("lock() at any step of a sign-in wins", async () => {
  for (const prepare of [setup, () => signedIn({ unlocked: false })]) {
    const steps = await atEveryStep(
      () => waiting(prepare()),
      ({ s }) => s.signIn2fa("123456"),
      ({ s }) => s.lock(),
      async ({ api, session, local }, outcome, at) => {
        assert.deepEqual(session.data, {}, at);
        if (outcome.error) assert.ok(["cancelled", "invalid_challenge"].includes(outcome.error.code), at);
        else assert.equal(local.data.mode, "account", at);
        // Whatever was stored belongs to a living server session.
        if (local.data.account) assert.equal(api.sessions.get(local.data.account.sessionId).refresh, storedRefresh(local), at);
      },
    );
    assert.ok(steps >= 4);
  }
});

test("cancel2fa() at any step: cancelled means nothing was stored", async () => {
  await atEveryStep(
    () => waiting(setup()),
    ({ s }) => s.signIn2fa("123456"),
    ({ s }) => s.cancel2fa(),
    ({ session, local }, outcome, at) => {
      if (outcome.error) assert.deepEqual([local.data, session.data], [{}, {}], at);
      else assert.ok(local.data.account && session.data.vaultKey, at);
    },
  );
});

test("signOut() at any step of a sign-in wins", async () => {
  await atEveryStep(
    () => waiting(setup()),
    ({ s }) => s.signIn2fa("123456"),
    ({ s }) => s.signOut({ force: true }),
    ({ session, local }, _outcome, at) => assert.deepEqual([local.data, session.data], [{}, {}], at),
  );
});

test("lock() while the login request is answered: not signed in, server session ended", async () => {
  const { s, api, local, session } = await setup();
  const h = hold(api, "/v1/auth/login");
  const p = s.signIn(creds());
  await h.reached;
  await s.lock();
  h.release();
  await assert.rejects(p, { code: "cancelled" });
  await quiet();
  assert.deepEqual([local.data, session.data, api.sessions.size], [{}, {}, 0]);
});

test("locking drops a sign-in waiting for its code: its key opens the stored vault key", async () => {
  const { s, api, session } = await signedIn();
  api.code = "123456";
  await s.signIn(creds());
  await s.lock();
  assert.deepEqual(session.data, {});
  await assert.rejects(s.signIn2fa("123456"), { code: "invalid_challenge" });
});

test("a worker killed at any step of a sign-in leaves a usable state", async () => {
  let before;
  const prepare = async () => {
    const env = await waiting(signedIn({ unlocked: false }));
    await env.s.resume(); // arms the 2FA alarm
    before = structuredClone(env.local.data);
    return env;
  };
  await killAtEveryStep(prepare, ({ s }) => s.signIn2fa("123456"), async (env, at) => {
    if (env.local.data.account.sessionId === before.account.sessionId) assert.deepEqual(env.local.data, before);
    assert.equal(env.api.sessions.get(env.local.data.account.sessionId).refresh, storedRefresh(env.local), at);
    const s2 = await restart();
    if ((await s2.accountState()).state === "unlocked") assert.equal((await s2.accountCall("items")).logins.length, env.api.sync.pulls.length ? 1 : 0, at);
    else await assert.rejects(s2.accountCall("items"), { code: "locked" });
  });
});

// --- edits ---

test("save and update are stored locally, then synced", async () => {
  const { s, api } = await signedIn();
  const { id } = await s.accountCall("save", NEW);
  assert.equal((await s.accountCall("login", { id })).password, NEW.password);
  await s.accountCall("update", { id: uid(1), password: "p1" });
  await s.syncNow();
  await s.syncNow();
  assert.equal(api.sync.plain(id).password, NEW.password);
  assert.equal(api.sync.plain(uid(1)).password, "p1");
});

test("an edit that loses to lock() or signOut() writes nothing", async () => {
  for (const interrupt of [(s) => s.lock(), (s) => s.signOut({ force: true })]) {
    const { s, api } = await signedIn();
    api.online = false;
    const edit = s.accountCall("save", NEW);
    const stop = interrupt(s);
    await assert.rejects(edit, (e) => ["locked", "signed_out"].includes(e.code));
    await stop;
    assert.equal(await pendingOnDisk(), 0);
  }
});

test("an edit reading the vault when it locks fails with locked", async () => {
  const { s } = await signedIn();
  const real = IDBObjectStore.prototype.getAll;
  let locked = null;
  IDBObjectStore.prototype.getAll = function (...args) {
    locked ??= s.lock();
    return real.apply(this, args);
  };
  try {
    await assert.rejects(s.accountCall("save", NEW), { code: "locked" });
  } finally {
    IDBObjectStore.prototype.getAll = real;
  }
  await locked;
  assert.equal(await pendingOnDisk(), 0);
});

// --- signing out ---

test("sign-out with pending changes -> unsynced; force wipes", async () => {
  const { s, api, local, session, alarms } = await signedIn();
  api.online = false;
  await s.accountCall("save", NEW);
  await s.syncNow();
  const before = structuredClone([local.data, session.data]);
  await assert.rejects(s.signOut(), { code: "unsynced" });
  assert.deepEqual([local.data, session.data], before);
  assert.equal(await pendingOnDisk(), 1);

  Object.assign(session.data, { "pending:4": { password: "x" }, "user:4": { username: "y" }, history: [1], other: 1 });
  local.data.pairing = { client: "c" };
  api.online = true;
  await s.signOut({ force: true });
  assert.deepEqual(local.data, { pairing: { client: "c" } });
  assert.deepEqual(session.data, { other: 1 });
  const store = await openStore();
  assert.deepEqual([await store.getMeta(), await store.allRecords(), await store.allPending()], [{}, [], []]);
  assert.equal(alarms.size, 0);
  assert.equal(await getMode(), "app");
  await assert.rejects(s.accountCall("items"), { code: "signed_out" });
  await quiet();
  assert.equal(api.sessions.size, 0);
});

test("sign-out works while locked, and never waits for the server", async () => {
  const locked = await signedIn();
  await locked.s.lock();
  await locked.s.signOut();
  assert.deepEqual(locked.local.data, {});

  const { s, api, local } = await signedIn();
  api.before = () => new Promise(() => {});
  await s.signOut();
  assert.deepEqual(local.data, {});
});

test("a forced sign-out locks even when the store cannot be opened", async () => {
  const { session, local } = await signedIn();
  const s2 = await restart();
  const real = globalThis.indexedDB;
  globalThis.indexedDB = { open: () => { throw new Error("no database"); } };
  await assert.rejects(s2.signOut({ force: true }), /no database/);
  assert.deepEqual(session.data, {});
  assert.ok(local.data.account);
  globalThis.indexedDB = real;
  await s2.signOut({ force: true });
  assert.deepEqual(local.data, {});
});

test("the sync alarm survives a temporary failure, not a lock", async () => {
  const { alarms } = await signedIn();
  const s2 = await restart();
  await s2.resume();
  const real = globalThis.indexedDB;
  globalThis.indexedDB = { open: () => { throw new Error("no database"); } };
  await s2.handleAlarm("keyra-sync");
  globalThis.indexedDB = real;
  assert.ok(alarms.has("keyra-sync"));
  await s2.lock();
  alarms.set("keyra-sync", {});
  skew = 10_000;
  await s2.handleAlarm("keyra-sync");
  assert.ok(!alarms.has("keyra-sync"));
});

test("listeners hear about a sync that changed items, also one that failed halfway", async () => {
  const { s, api } = await signedIn();
  const heard = [];
  s.onSessionChange((what) => heard.push(what));
  await s.syncNow();
  assert.deepEqual(heard, []);
  api.sync.write(login({ id: uid(2) }));
  await s.syncNow();
  assert.deepEqual(heard, ["items"]);

  api.online = false;
  await s.accountCall("save", NEW);
  await s.syncNow();
  api.online = true;
  api.sync.write(login({ id: uid(3) }));
  api.after = async (path) => {
    if (path === "/v1/sync") api.syncError = { status: 500, body: { error: "internal_error" } };
  };
  await s.syncNow(); // pulls, then fails to push
  assert.equal((await s.accountState()).account.sync, "error");
  assert.deepEqual(heard, ["items", "items"]);
});

test("the account stays listed until its local data is gone", async () => {
  const { s, local } = await signedIn();
  const real = IDBObjectStore.prototype.clear;
  let listed = null;
  IDBObjectStore.prototype.clear = function () {
    listed ??= !!local.data.account;
    return real.call(this);
  };
  try {
    await s.signOut();
  } finally {
    IDBObjectStore.prototype.clear = real;
  }
  assert.equal(listed, true);
});

// --- tokens ---

test("a missing or expired access token is refreshed", async () => {
  const { s, api, local, session } = await signedIn();
  api.expireAccessTokens();
  await s.syncNow();
  assert.equal(api.count("/v1/auth/refresh"), 1);
  assert.equal(storedRefresh(local), onlySession(api).refresh);
  assert.equal(session.data.accessToken, onlySession(api).access);
  await s.lock();
  await s.unlock(PASSWORD);
  await s.syncNow();
  assert.equal(api.count("/v1/auth/refresh"), 2);
  assert.equal((await s.accountState()).account.sync, "idle");
});

test("a rotation finishing after lock() is saved, but not in the session", async () => {
  const { s, api, local, session } = await signedIn();
  api.expireAccessTokens();
  const h = hold(api, "/v1/auth/refresh");
  const run = s.syncNow();
  await h.reached;
  await s.lock();
  h.release();
  await run;
  assert.deepEqual(session.data, {});
  assert.equal(storedRefresh(local), onlySession(api).refresh);
});

test("unlocking during a rotation does not spend the same refresh token twice", async () => {
  const { s, api, local } = await signedIn();
  api.expireAccessTokens();
  const h = hold(api, "/v1/auth/refresh");
  const run = s.syncNow();
  await h.reached;
  await s.lock();
  await s.unlock(PASSWORD);
  const second = s.syncNow();
  await quiet();
  h.release();
  await Promise.all([run, second]);
  assert.equal(storedRefresh(local), onlySession(api).refresh);
  assert.equal((await s.accountState()).account.sync, "idle");
});

test("a rotation finishing after signOut() writes nothing, also into the next account", async () => {
  const { s, api, local, session } = await signedIn();
  api.expireAccessTokens();
  const h = hold(api, "/v1/auth/refresh");
  const run = s.syncNow();
  await h.reached;
  await s.signOut({ force: true });
  assert.deepEqual([local.data, session.data], [{}, {}]);

  const other = new FakeApi();
  other.account.email = "other@mail.com";
  globalThis.fetch = other.fetch;
  await s.signIn(creds({ email: "other@mail.com" }));
  await s.syncNow();
  const before = structuredClone([local.data, session.data]);
  h.release();
  await run.catch(() => {});
  await quiet();
  assert.deepEqual([local.data, session.data], before);
  assert.equal((await s.accountState()).account.sync, "idle");
});

test("a rotation of the old session does not replace the tokens of a relogin", async () => {
  const { s, api, local } = await signedIn();
  api.expireAccessTokens();
  const h = hold(api, "/v1/auth/refresh");
  const run = s.syncNow();
  await h.reached;
  await s.signIn(creds());
  const fresh = storedRefresh(local);
  h.release();
  await run.catch(() => {});
  await s.syncNow();
  assert.equal(storedRefresh(local), fresh);
  assert.equal((await s.accountState()).account.sync, "idle");
});

test("lock() at any step of a token rotation: saved on disk, nothing in the session", async () => {
  const steps = await atEveryStep(
    async () => {
      const env = await signedIn();
      env.api.expireAccessTokens();
      return env;
    },
    ({ s }) => s.syncNow(),
    ({ s }) => s.lock(),
    ({ api, session, local }, _outcome, at) => {
      assert.deepEqual(session.data, {}, at);
      assert.equal(storedRefresh(local), onlySession(api).refresh, at);
    },
  );
  assert.ok(steps >= 5);
});

test("a relogin at any step of a token rotation keeps its own tokens", async () => {
  for (const pause of [false, true]) {
    await atEveryStep(
      async () => {
        const env = await waiting(signedIn());
        env.api.expireAccessTokens();
        return env;
      },
      ({ s }) => s.syncNow(),
      ({ s }) => s.signIn2fa("123456"),
      async ({ s, api, local }, _outcome, at) => {
        const { account } = await s.accountState();
        assert.equal(account.sync, "idle", at);
        assert.equal(storedRefresh(local), api.sessions.get(local.data.account.sessionId)?.refresh, at);
      },
      { pause },
    );
  }
});

test("signOut() at any step of a token rotation leaves nothing", async () => {
  await atEveryStep(
    async () => {
      const env = await signedIn();
      env.api.expireAccessTokens();
      return env;
    },
    ({ s }) => s.syncNow(),
    ({ s }) => s.signOut({ force: true }),
    async ({ session, local }, _outcome, at) => {
      assert.deepEqual([local.data, session.data], [{}, {}], at);
      const store = await openStore();
      assert.deepEqual([await store.getMeta(), await store.allRecords()], [{}, []], at);
    },
  );
});

test("a worker killed at any step of a sign-out: still signed in and locked or unlocked, or all gone", async () => {
  const prepare = async () => {
    const env = await signedIn();
    await env.s.applyAutoLock();
    return env;
  };
  await killAtEveryStep(prepare, ({ s }) => s.signOut(), async (env, at) => {
    const records = (await (await openStore()).allRecords()).length;
    if (!env.local.data.account) assert.deepEqual([env.local.data, records], [{}, 0], at);
    const s2 = await restart();
    await s2.signOut();
    assert.deepEqual([env.local.data, env.session.data], [{}, {}], at);
    await quiet();
  });
});

// --- sync state ---

test("sync state: offline, error with its code, syncing, idle", async () => {
  const { s, api } = await signedIn();
  const first = (await s.accountState()).account;
  assert.deepEqual(first, { email: EMAIL, server: SERVER, sync: "idle", syncError: null, lastSyncedAt: first.lastSyncedAt, pending: 0, broken: 0 });
  assert.ok(first.lastSyncedAt > 0);

  api.online = false;
  await s.accountCall("save", NEW);
  await s.syncNow();
  const offline = (await s.accountState()).account;
  assert.deepEqual([offline.sync, offline.syncError, offline.pending], ["offline", null, 1]);

  api.online = true;
  api.syncError = { status: 409, body: { error: "record_quota_exceeded" } };
  await s.syncNow();
  const failed = (await (await restart()).accountState()).account;
  assert.deepEqual([failed.sync, failed.syncError, failed.pending], ["error", "record_quota_exceeded", 1]);

  api.syncError = null;
  const h = hold(api, "/v1/sync");
  const run = s.syncNow();
  await h.reached;
  assert.equal((await s.accountState()).account.sync, "syncing");
  h.release();
  await run;
  const done = (await s.accountState()).account;
  assert.deepEqual([done.sync, done.syncError, done.pending], ["idle", null, 0]);
});

test("relogin stays until a successful relogin, the vault keeps working", async () => {
  const { s, api } = await signedIn();
  api.sessions.clear();
  await s.syncNow();
  assert.equal((await s.accountState()).account.sync, "relogin");
  const requests = api.calls.length;
  await s.syncNow();
  assert.equal(api.calls.length, requests, "a dead session is not tried again");

  await s.accountCall("save", NEW);
  await s.lock();
  await s.unlock(PASSWORD);
  assert.equal((await s.accountCall("items")).logins.length, 2);
  const s2 = await restart();
  assert.equal((await s2.accountState()).account.sync, "relogin");
  await assert.rejects(s2.signIn(creds({ password: "wrong" })), { code: "invalid_credentials" });
  assert.equal((await s2.accountState()).account.sync, "relogin");
  await s2.signIn(creds());
  await s2.syncNow();
  const { account } = await s2.accountState();
  assert.deepEqual([account.sync, account.pending], ["idle", 0]);
});

test("overlapping syncs share one run", async () => {
  const { s, api } = await signedIn();
  const before = api.sync.pulls.length;
  const h = hold(api, "/v1/sync");
  const a = s.syncNow();
  await h.reached;
  const b = s.syncNow();
  h.release();
  await Promise.all([a, b]);
  assert.equal(api.sync.pulls.length, before + 1);
});

test("an edit made during a run gets a follow-up run", async () => {
  const { s, api } = await signedIn();
  api.syncError = { status: 500, body: { error: "internal_error" } };
  const h = hold(api, "/v1/sync");
  const run = s.syncNow();
  await h.reached;
  api.syncError = null;
  await s.accountCall("update", { id: uid(1), password: "second" });
  h.release(); // this run fails
  await run;
  assert.equal(api.sync.plain(uid(1)).password, "second");
  assert.equal(await pendingOnDisk(), 0);
});

test("edits that stay pending are not retried in a loop", async () => {
  const { s, api } = await signedIn();
  api.syncError = { status: 500, body: { error: "internal_error" } };
  const before = api.count("/v1/sync");
  await s.accountCall("save", NEW);
  await quiet();
  await quiet();
  assert.ok(api.count("/v1/sync") - before <= 2);
  assert.equal((await s.accountState()).account.pending, 1);
});

test("automatic syncs keep 10 seconds between them", async () => {
  const { s, api } = await signedIn();
  const before = api.count("/v1/sync");
  await s.syncNow({ auto: true });
  assert.equal(api.count("/v1/sync"), before);
  skew = 10_000;
  await s.syncNow({ auto: true });
  assert.equal(api.count("/v1/sync"), before + 1);
});

test("items are reloaded after a sync, unreadable ones are counted", async () => {
  const { s, api } = await signedIn();
  assert.equal((await s.accountCall("items")).logins.length, 1);
  api.sync.write(login({ id: uid(2), name: "Second" }));
  api.sync.writeBroken(uid(3));
  await s.syncNow();
  assert.equal((await s.accountCall("items")).logins.length, 2);
  assert.equal((await s.accountState()).account.broken, 1);
  await s.lock();
  assert.equal((await s.accountState()).account.broken, 0);
});

test("the state holds no key, token or challenge", async () => {
  const { s, api, session } = await signedIn();
  api.code = "123456";
  await s.signIn(creds());
  const text = JSON.stringify(await s.accountState());
  const { vaultKey, accessToken, signIn2fa } = session.data;
  for (const secret of [vaultKey, accessToken, signIn2fa.challenge, signIn2fa.wrapKey, "refresh-", "p0"]) {
    assert.ok(secret && !text.includes(secret), secret);
  }
});

test("listeners hear about unlocking, locking and signing out", async () => {
  const { s } = await setup();
  const heard = [];
  s.onSessionChange((what) => heard.push(what));
  await s.signIn(creds());
  await s.lock();
  await s.unlock(PASSWORD);
  await s.signOut({ force: true });
  assert.deepEqual(heard, ["unlocked", "locked", "unlocked", "locked", "locked", "signedOut"]);
});
