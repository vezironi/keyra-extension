// End-to-end check of account mode against the real keyra-server code on this computer. Skipped
// unless both variables are set:
//
//   KEYRA_E2E_SERVER=http://127.0.0.1:18787 KEYRA_E2E_MAILBOX=<data folder>/mail.jsonl \
//     node --test tests/e2e.test.js
//
// Only a loopback address is accepted, and every account is a made-up one: never point it at a
// server anybody uses. The mailbox is the file the server writes its mails to, one JSON object
// `{ to, subject, text }` per line; the sign-up codes are read from it.
//
// A throwaway server (in-memory database, nothing written inside keyra-server): save the part
// below without the comment marks as server.mjs, next to an empty data folder, and run it from
// the keyra-server folder after its `pnpm install`:
//
//   node --import tsx <folder>/server.mjs <folder>/data
//
//   import { randomBytes } from "node:crypto";
//   import { appendFileSync, writeFileSync } from "node:fs";
//   import { createRequire } from "node:module";
//   import { resolve } from "node:path";
//   import { pathToFileURL } from "node:url";
//   const [data, port = "18787"] = process.argv.slice(2);
//   const load = (path) => import(pathToFileURL(resolve(path)));
//   const { serve } = await load(createRequire(resolve("package.json")).resolve("@hono/node-server"));
//   const { createApp } = await load("src/app.ts");
//   const { loadConfig } = await load("src/config.ts");
//   const { createBlobStore } = await load("src/blobs/index.ts");
//   const { createConsoleMailer } = await load("src/mail/console.ts");
//   const { createMemoryLimiter } = await load("src/ratelimit/memory.ts");
//   const { createPgliteDb } = await load("test/db.ts");
//   const secret = () => randomBytes(32).toString("hex");
//   const config = loadConfig({
//     DATABASE_URL: "unused", JWT_SECRET: secret(), FAKE_SALT_SECRET: secret(), CRON_SECRET: secret(),
//     BLOB_DIR: resolve(data, "blobs"), PUBLIC_URL: `http://127.0.0.1:${port}`,
//   });
//   const mailbox = resolve(data, "mail.jsonl");
//   writeFileSync(mailbox, "");
//   const now = () => new Date();
//   const app = createApp({
//     config, now, db: await createPgliteDb(), blobs: createBlobStore(config), limiter: createMemoryLimiter(now),
//     mailer: createConsoleMailer(({ to, subject, text }) => appendFileSync(mailbox, JSON.stringify({ to, subject, text }) + "\n")),
//   });
//   serve({ fetch: app.fetch, hostname: "127.0.0.1", port: Number(port) }, () => console.log(`ready, mailbox ${mailbox}`));
//
// The server's rate limits apply (20 sign-ups an hour; one run makes 4): restart it to reset them.
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { installChrome } from "./chrome-mock.js";
import { createClient, login } from "../src/lib/account/api.js";
import { b64, deriveKeys, unwrapVaultKey } from "../src/lib/account/crypto.js";
import { canonicalJson } from "../src/lib/account/merge.js";
import { handleRequest } from "../src/lib/account/requests.js";
import { openStore } from "../src/lib/account/store.js";
import { loadItems, queueItem, syncOnce } from "../src/lib/account/sync.js";
import { generateTotp, parseTotp } from "../src/lib/totp.js";
import { xchacha20poly1305 } from "../src/vendor/noble/ciphers/chacha.js";

const SERVER = process.env.KEYRA_E2E_SERVER ?? "";
const MAILBOX = process.env.KEYRA_E2E_MAILBOX ?? "";
const skip = SERVER && MAILBOX ? false : "set KEYRA_E2E_SERVER and KEYRA_E2E_MAILBOX";
if (!skip && !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(SERVER)) throw new Error("KEYRA_E2E_SERVER must be http://127.0.0.1:<port> or http://localhost:<port>");

const KDF = { m: 65536, t: 3, p: 1 };
const PASSWORD = "correct horse battery staple";
const PAGE = { url: "https://shop.example.com/login" };

const realNow = Date.now;
/** The browser's time while set, in ms. */
let clock = null;
Date.now = () => clock ?? realNow();

const realFetch = globalThis.fetch;
let online = true;
// Everything the code under test sends goes through here: nothing but the local server.
globalThis.fetch = (url, init) => {
  if (new URL(url).origin !== new URL(SERVER).origin) throw new Error(`not the local server: ${url}`);
  return online ? realFetch(url, init) : Promise.reject(new TypeError("offline"));
};

async function request(method, path, body, token) {
  const res = await realFetch(SERVER + path, {
    method,
    headers: { ...(body && { "content-type": "application/json" }), ...(token && { authorization: `Bearer ${token}` }) },
    body: body && JSON.stringify(body),
  });
  const json = await res.json();
  if (!res.ok) throw Object.assign(new Error(`${path}: ${json.error}`), { code: json.error });
  return json;
}

function mailedCode(email) {
  const mails = readFileSync(MAILBOX, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
  return mails.findLast((m) => m.to === email).text.match(/\b\d{6}\b/)[0];
}

const random = (n) => crypto.getRandomValues(new Uint8Array(n));

/** The vault key wrapped as PROTOCOL.md section 2 says; the extension itself only unwraps. */
function wrap(wrapKey, vaultKey) {
  const nonce = random(24);
  const aad = new TextEncoder().encode("keyra-vaultkey-v1");
  return { nonce: b64(nonce), ciphertext: b64(xchacha20poly1305(wrapKey, nonce, aad).encrypt(vaultKey)) };
}

/** Creates an account the way the app does and returns what its first device knows. */
async function signUp(name) {
  const email = `${name}-${Date.now()}@example.com`;
  const vaultKey = random(32);
  const kdfSalt = b64(random(16));
  const { authKey, wrapKey } = await deriveKeys(PASSWORD, kdfSalt, KDF);
  await request("POST", "/v1/auth/signup/start", { email, lang: "en" });
  const { accessToken } = await request("POST", "/v1/auth/signup/finish", {
    email, code: mailedCode(email), kdf: KDF, kdfSalt, authKey, wrappedVaultKey: wrap(wrapKey, vaultKey),
    recoveryAuthKey: b64(random(32)), recoveryWrappedVaultKey: wrap(random(32), vaultKey), deviceName: "App", lang: "en",
  });
  return { email, authKey, accessToken };
}

let loads = 0;
/** The extension: its real session code over an empty browser profile. */
async function browser() {
  online = true;
  clock = null;
  globalThis.indexedDB = new IDBFactory();
  const env = installChrome();
  const s = await import(`../src/lib/account/session.js?e2e${++loads}`);
  const account = async () => (await s.accountState()).account;
  return { ...env, s, account, logins: () => s.accountCall("logins", PAGE) };
}

/** A second device with its own store, syncing only when told to. */
async function otherDevice(email) {
  const signedIn = await login({ server: SERVER, email, password: PASSWORD, deviceName: "Other device" });
  let { tokens } = signedIn;
  const key = unwrapVaultKey(signedIn.wrapKey, signedIn.wrappedVaultKey);
  const store = await openStore(`other-${email}`);
  const client = createClient({ server: SERVER, getTokens: async () => tokens, setTokens: async (next) => { tokens = next; } });
  return {
    key,
    client,
    accessToken: () => tokens.accessToken,
    sync: () => syncOnce(store, client, key),
    items: async () => (await loadItems(store, key)).items,
    /** A vault request, made at `now`; an edit stays here until the next sync. */
    async call(type, params, now) {
      const { result, put } = await handleRequest({ type, ...params }, (await loadItems(store, key)).items, now);
      if (put) await queueItem(store, key, put);
      return result;
    },
  };
}

const creds = (email, password = PASSWORD) => ({ server: SERVER, email, password });
const passwordsOf = (item) => [item.password, ...item.passwordHistory.map((h) => h.password)].sort();

test("e2e: a saved login reaches the other device both ways, encrypted", { skip }, async () => {
  const { email } = await signUp("sync");
  const b = await browser();
  const other = await otherDevice(email);

  assert.deepEqual(await b.s.signIn(creds(email)), { status: "done" });
  const { id } = await b.s.accountCall("save", { ...PAGE, username: "ann-from-browser", password: "pw-from-browser" });
  await b.s.syncNow();
  assert.deepEqual([(await b.account()).sync, (await b.account()).pending], ["idle", 0]);
  await other.sync();
  assert.deepEqual((await other.call("logins", PAGE)).map((l) => l.username), ["ann-from-browser"]);
  assert.equal((await other.call("login", { id })).password, "pw-from-browser");

  await other.call("save", { ...PAGE, username: "bob-from-other", password: "pw-from-other" });
  await other.sync();
  await b.s.syncNow();
  const bob = (await b.logins()).find((l) => l.username === "bob-from-other");
  assert.equal((await b.s.accountCall("login", { id: bob.id })).password, "pw-from-other");

  const { records } = await other.client.pull(0);
  assert.equal(records.length, 2);
  for (const record of records) {
    const seen = JSON.stringify(record) + Buffer.from(record.ciphertext, "base64").toString("latin1");
    for (const secret of ["from-browser", "from-other", "shop.example"]) assert.ok(!seen.includes(secret), secret);
  }
});

test("e2e: a password changed on both sides keeps both", { skip }, async () => {
  const { email } = await signUp("conflict");
  const b = await browser();
  const other = await otherDevice(email);
  await b.s.signIn(creds(email));
  const { id } = await b.s.accountCall("save", { ...PAGE, username: "ann", password: "first" });
  await b.s.syncNow();
  await other.sync();

  // The other device's change is on the server first; the browser's is later and wins.
  const start = Date.now();
  await other.call("update", { id, password: "other-1" }, start + 1000);
  await other.sync();
  clock = start + 2000;
  await b.s.accountCall("update", { id, password: "browser-1" });
  await b.s.syncNow();
  await other.sync();
  assert.equal((await other.call("login", { id })).password, "browser-1");

  // The other way round: the browser is first on the server, but the other's change is later.
  clock = start + 3000;
  await b.s.accountCall("update", { id, password: "browser-2" });
  await b.s.syncNow();
  await other.call("update", { id, password: "other-2" }, start + 4000);
  await other.sync();
  await b.s.syncNow();
  assert.equal((await b.s.accountCall("login", { id })).password, "other-2");

  const { records } = await other.client.pull(0);
  assert.equal(records.length, 1);
  const [item] = await other.items();
  const kept = new Set(passwordsOf(item));
  for (const p of ["first", "other-1", "browser-1", "browser-2", "other-2"]) assert.ok(kept.has(p), p);
  // Both devices hold the very same version, with nothing left to send.
  const local = await loadItems(await openStore(), other.key);
  assert.equal(canonicalJson(local.items), canonicalJson([item]));
  assert.equal((await b.account()).pending, 0);
});

test("e2e: wrong password, lost access token, revoked session, sign-out", { skip }, async () => {
  const { email } = await signUp("session");
  const b = await browser();
  const other = await otherDevice(email);

  await assert.rejects(b.s.signIn(creds(email, "wrong")), { code: "invalid_credentials" });
  await assert.rejects(b.s.signIn(creds("nobody@example.com")), { code: "invalid_credentials" });
  assert.deepEqual([b.local.data, b.session.data], [{}, {}]);

  await b.s.signIn(creds(email));
  await b.s.syncNow();
  const { sessionId } = b.local.data.account;

  // Lost and unusable access tokens: the refresh token gets a new one, in the same session.
  for (const accessToken of [undefined, "expired"]) {
    const before = b.local.data.account.refresh;
    if (accessToken) b.session.data.accessToken = accessToken;
    else delete b.session.data.accessToken;
    await b.s.syncNow();
    assert.equal((await b.account()).sync, "idle");
    assert.notDeepEqual(b.local.data.account.refresh, before);
    assert.equal(b.local.data.account.sessionId, sessionId);
    assert.notEqual(b.session.data.accessToken, accessToken);
  }

  // Locked and offline: only the right password opens the vault.
  await b.s.lock();
  online = false;
  await assert.rejects(b.s.unlock("wrong"), { code: "invalid_credentials" });
  await b.s.unlock(PASSWORD);
  await b.s.syncNow();
  assert.equal((await b.account()).sync, "offline");
  online = true;

  // Revoked on another device: the vault stays usable, the edit goes out after signing in again.
  await request("DELETE", `/v1/account/sessions/${sessionId}`, undefined, other.accessToken());
  await b.s.syncNow();
  assert.equal((await b.account()).sync, "relogin");
  await b.s.accountCall("save", { ...PAGE, username: "kept", password: "kept" });
  assert.deepEqual([(await b.account()).sync, (await b.account()).pending], ["relogin", 1]);
  await b.s.signIn(creds(email));
  await b.s.syncNow();
  assert.deepEqual([(await b.account()).sync, (await b.account()).pending], ["idle", 0]);
  await other.sync();
  assert.deepEqual((await other.call("logins", PAGE)).map((l) => l.username), ["kept"]);

  // Signing out ends the session on the server and leaves nothing here.
  const { accessToken } = b.session.data;
  const last = b.local.data.account.sessionId;
  const sessions = async () => (await request("GET", "/v1/account/sessions", undefined, other.accessToken())).map((s) => s.id);
  assert.ok((await sessions()).includes(last));
  await b.s.signOut();
  for (let i = 0; i < 50 && (await sessions()).includes(last); i++) await new Promise((r) => setTimeout(r, 50));
  assert.ok(!(await sessions()).includes(last));
  await assert.rejects(request("GET", "/v1/account", undefined, accessToken), { code: "unauthorized" });
  assert.deepEqual([b.local.data, b.session.data], [{}, {}]);
  const store = await openStore();
  assert.deepEqual([await store.snapshot(), await store.getMeta()], [{ records: [], pending: [] }, {}]);
});

test("e2e: two-step verification", { skip }, async () => {
  const { email, authKey, accessToken } = await signUp("totp");
  const { uri } = await request("POST", "/v1/account/2fa/setup", { authKey }, accessToken);
  const totp = parseTotp(uri);
  await request("POST", "/v1/account/2fa/enable", { code: await generateTotp(totp) }, accessToken);

  const b = await browser();
  assert.deepEqual(await b.s.signIn(creds(email)), { status: "2fa" });
  assert.equal((await b.s.accountState()).state, "signed_out");
  // The server refuses a code of a step it has seen, and accepts the next one a step early.
  const code = await generateTotp(totp, Date.now() + 30_000);
  const wrong = String((Number(code) + 1) % 1_000_000).padStart(6, "0");
  await assert.rejects(b.s.signIn2fa(wrong), { code: "invalid_code" });
  assert.deepEqual(await b.s.signIn2fa(`${code.slice(0, 3)} ${code.slice(3)}`), { status: "done" });
  await b.s.syncNow();
  assert.deepEqual([(await b.s.accountState()).state, (await b.account()).sync], ["unlocked", "idle"]);
});
