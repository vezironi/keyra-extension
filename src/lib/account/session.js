// The signed-in account: sign-in, lock, sign-out, vault requests and when to sync.
//
// chrome.storage.local "account" survives restarts and holds nothing that opens the vault
// without the master password; its refresh token is sealed with the vault key.
// chrome.storage.session (memory) holds the secrets in SECRETS: having `vaultKey` there is
// what "unlocked" means. The worker can be killed at any await, so a module variable below is
// either a cache or only concerns operations that would die together with the worker.
//
// Two counters decide whether an operation that was waiting may still write:
// - `epoch` moves on lock and sign-out. Who started before must not unlock or edit anymore.
// - `accountEpoch` moves when the stored account is replaced or removed. Who started before
//   must not touch the stored account or its sync state anymore.
// Check the counter in the same tick as the write: a lock or sign-out that comes later
// queues its removal behind that write.
//
// Locks: `store.exclusive` outside, `withState` inside, never the other way around.
import { KeyraError, browserName } from "../keyra.js";
import { getSettings } from "../settings.js";
import { DEFAULT_SERVER, createClient, login, login2fa, parseServer } from "./api.js";
import { b64, deriveKeys, open, seal, unb64, unwrapVaultKey } from "./crypto.js";
import { handleRequest } from "./requests.js";
import { keyOf, openStore } from "./store.js";
import { loadItems, queueItem, syncOnce } from "./sync.js";

const REFRESH_AAD = "keyra-ext-refresh-v1";
const SECRETS = ["vaultKey", "accessToken", "lastActivity", "signIn2fa"];
const CODE_TTL = 5 * 60_000;
const AUTO_SYNC_GAP = 10_000;
const SYNC_MINUTES = 5;
const LOGOUT_TIMEOUT = 5000;
const ALARM_LOCK = "keyra-lock";
const ALARM_SYNC = "keyra-sync";
const ALARM_2FA = "keyra-2fa";

const fail = (code) => new KeyraError(code);

let epoch = 0;
let accountEpoch = 0;
/** Moves when a newer sign-in starts or the waiting one is cancelled. */
let signInAttempt = 0;

// ---------------------------------------------------------------------------
// Storage

let stateTail = Promise.resolve();

/** Runs `fn` alone among everything that writes the account, its mode or the secrets. */
export function withState(fn) {
  const run = stateTail.then(fn);
  stateTail = run.catch(() => {});
  return run;
}

export async function getAccount() {
  return (await chrome.storage.local.get("account")).account ?? null;
}

let storePromise = null;

function getStore() {
  storePromise ??= openStore().catch((e) => {
    storePromise = null;
    throw e;
  });
  return storePromise;
}

const listeners = [];

/**
 * Calls `fn` with "unlocked", "locked", "items" (a sync changed the vault) or "signedOut".
 * "signedOut" comes in the same withState turn as the removal of the captured logins and
 * generated passwords: who writes one has to check for it inside withState.
 */
export function onSessionChange(fn) {
  listeners.push(fn);
}

function notify(what) {
  for (const fn of listeners) fn(what);
}

// ---------------------------------------------------------------------------
// Locking

let clearing = Promise.resolve(); // the last removal of the secrets; readers wait for it

/** Ends the unlocked session at once; resolves when the secrets are removed. */
function dropSecrets() {
  epoch++;
  dropCache();
  const removed = chrome.storage.session.remove(SECRETS);
  for (const name of [ALARM_LOCK, ALARM_SYNC, ALARM_2FA]) void chrome.alarms.clear(name);
  notify("locked");
  return removed;
}

export async function lock() {
  const removed = dropSecrets();
  // Again behind the writes that were already on their way.
  clearing = withState(async () => {
    await removed;
    await chrome.storage.session.remove(SECRETS);
  });
  await clearing;
}

/** When the vault locks by itself, or null for "when the browser closes". */
async function lockTime(lastActivity) {
  const { autoLockMinutes } = await getSettings();
  return autoLockMinutes ? (lastActivity ?? 0) + autoLockMinutes * 60_000 : null;
}

// A clock set back by more than the limit also counts as expired.
const isPast = (deadline, lastActivity) => deadline !== null && (Date.now() >= deadline || lastActivity - Date.now() > deadline - lastActivity);

/** Locks when the time is up, otherwise sets the alarm. Call it after the setting changed. */
export function applyAutoLock() {
  return withState(checkAutoLock);
}

/** Runs inside withState. Resolves to whether the vault is open. */
async function checkAutoLock() {
  const { vaultKey, lastActivity } = await chrome.storage.session.get(["vaultKey", "lastActivity"]);
  if (!vaultKey) return false;
  const deadline = await lockTime(lastActivity);
  if (isPast(deadline, lastActivity)) {
    clearing = dropSecrets();
    await clearing;
    return false;
  }
  if (deadline === null) await chrome.alarms.clear(ALARM_LOCK);
  else await chrome.alarms.create(ALARM_LOCK, { when: deadline });
  return true;
}

/**
 * Call it first thing when the worker starts. An earlier worker may have died before it
 * could remove a secret, or an alarm may be gone. It looks only at what is stored and takes
 * its turn before anything the event that woke the worker can start.
 */
export function resume() {
  return withState(async () => {
    const { signIn2fa } = await chrome.storage.session.get("signIn2fa");
    if (signIn2fa && Date.now() >= signIn2fa.expiresAt) await chrome.storage.session.remove("signIn2fa");
    else if (signIn2fa) await chrome.alarms.create(ALARM_2FA, { when: signIn2fa.expiresAt });
    if ((await checkAutoLock()) && !(await chrome.alarms.get(ALARM_SYNC))) await startSyncAlarm();
  });
}

const startSyncAlarm = () => chrome.alarms.create(ALARM_SYNC, { periodInMinutes: SYNC_MINUTES });

/** The user did something: the auto-lock time starts again. Never revives an expired session. */
export async function touch() {
  await applyAutoLock();
  await withState(async () => {
    const at = epoch;
    const { vaultKey } = await chrome.storage.session.get("vaultKey");
    if (vaultKey && at === epoch) await chrome.storage.session.set({ lastActivity: Date.now() });
  });
}

/**
 * The unlocked session: the account and an own copy of its vault key. Throws "signed_out" or
 * "locked". Re-check with assertOpen() after every await before using the result.
 */
async function openSession() {
  const at = epoch;
  const atAccount = accountEpoch;
  await clearing;
  const [account, { vaultKey, lastActivity }] = await Promise.all([getAccount(), chrome.storage.session.get(["vaultKey", "lastActivity"])]);
  if (!account) throw fail("signed_out");
  if (!vaultKey) throw fail("locked");
  if (isPast(await lockTime(lastActivity), lastActivity)) {
    await applyAutoLock();
    throw fail("locked");
  }
  const session = { epoch: at, accountEpoch: atAccount, account, key: unb64(vaultKey) };
  assertOpen(session);
  return session;
}

function assertOpen(session) {
  if (session.epoch !== epoch) throw fail("locked");
}

/**
 * Puts the secrets in place. Runs inside withState; false when `at` is over. The alarm comes
 * first, so a worker killed in between leaves no open vault that nothing locks; one that is
 * already earlier stays, it belongs to a session that is still open.
 */
async function openVault(at, vaultKey, accessToken) {
  const lastActivity = Date.now();
  const deadline = await lockTime(lastActivity);
  if (deadline !== null) {
    const armed = await chrome.alarms.get(ALARM_LOCK);
    if (!(armed?.scheduledTime <= deadline)) await chrome.alarms.create(ALARM_LOCK, { when: deadline });
  }
  if (at !== epoch) return false;
  await chrome.storage.session.set({ vaultKey: b64(vaultKey), lastActivity, ...(accessToken && { accessToken }) });
  return at === epoch;
}

async function afterOpening() {
  notify("unlocked");
  await startSyncAlarm();
  await applyAutoLock();
  syncSoon();
}

/** Opens the vault from stored data; works offline. */
export async function unlock(password) {
  const at = epoch;
  if (typeof password !== "string" || !password) throw fail("invalid_credentials");
  const account = await getAccount();
  if (!account) throw fail("signed_out");
  const { wrapKey } = await deriveKeys(password, account.kdfSalt, account.kdf);
  let vaultKey;
  try {
    vaultKey = unwrapVaultKey(wrapKey, account.wrappedVaultKey);
  } catch {
    throw fail("invalid_credentials");
  } finally {
    wrapKey.fill(0);
  }
  const opened = await withState(() => openVault(at, vaultKey));
  vaultKey.fill(0);
  if (!opened) throw fail("locked");
  await afterOpening();
}

// ---------------------------------------------------------------------------
// Signing in

/** The sign-in waiting for its code, or null. Expired ones are removed. */
async function waitingSignIn() {
  const { signIn2fa } = await chrome.storage.session.get("signIn2fa");
  if (!signIn2fa) return null;
  if (Date.now() < signIn2fa.expiresAt) return signIn2fa;
  await dropWaiting(signIn2fa.challenge);
  return null;
}

/** Forgets the waiting sign-in; with `challenge`, only if it is still that one. */
function dropWaiting(challenge) {
  return withState(async () => {
    const { signIn2fa } = await chrome.storage.session.get("signIn2fa");
    if (signIn2fa && (!challenge || signIn2fa.challenge === challenge)) await chrome.storage.session.remove("signIn2fa");
  });
}

/** Tells whether the sign-in started now was neither replaced, cancelled, locked nor signed out. */
function signInGuard() {
  const at = epoch;
  const attempt = signInAttempt;
  return () => at === epoch && attempt === signInAttempt;
}

/**
 * Signs in, or signs in again to the stored account (same email and server), which keeps its
 * pending edits. `{ status: "2fa" }` means signIn2fa() has to follow within 5 minutes.
 */
export async function signIn({ server, email, password }) {
  signInAttempt++;
  const isCurrent = signInGuard();
  if (typeof email !== "string" || !email.trim() || typeof password !== "string" || !password) throw fail("bad_request");
  const who = { server: parseServer(server || DEFAULT_SERVER), email: email.trim().toLowerCase() };
  assertSameAccount(await getAccount(), who);
  await dropWaiting();

  const deviceName = `Keyra extension · ${browserName()}`.slice(0, 64);
  const { tokens, challenge, wrappedVaultKey, wrapKey, kdf, kdfSalt } = await login({ ...who, password, deviceName });
  if (!challenge) {
    await finishSignIn({ ...who, kdf, kdfSalt, wrappedVaultKey }, tokens, wrapKey, isCurrent);
    return { status: "done" };
  }
  const expiresAt = Date.now() + CODE_TTL;
  await withState(async () => {
    await chrome.alarms.create(ALARM_2FA, { when: expiresAt }); // first: see openVault()
    if (!isCurrent()) throw fail("cancelled");
    await chrome.storage.session.set({ signIn2fa: { ...who, kdf, kdfSalt, challenge, wrapKey: b64(wrapKey), expiresAt } });
  });
  wrapKey.fill(0);
  return { status: "2fa" };
}

let checking = null; // { challenge, isCurrent, promise }: a code is spent once, also when it is sent twice

/** Finishes a waiting sign-in. After "invalid_code" another code can be tried. */
export async function signIn2fa(code) {
  const isCurrent = signInGuard();
  const waiting = await waitingSignIn();
  // Once its code is accepted the waiting sign-in is gone, but the sign-in is not over yet.
  if (!waiting && checking?.isCurrent()) return checking.promise;
  if (!waiting) throw fail("invalid_challenge");
  if (checking?.challenge !== waiting.challenge) {
    const run = { challenge: waiting.challenge, isCurrent };
    run.promise = checkCode(waiting, code, isCurrent).finally(() => {
      if (checking === run) checking = null;
    });
    checking = run;
  }
  return checking.promise;
}

async function checkCode({ server, email, kdf, kdfSalt, challenge, wrapKey }, code, isCurrent) {
  let res;
  try {
    res = await login2fa({ server, challenge, code: String(code).replace(/\s/g, "") });
  } catch (e) {
    // After the others the same challenge can be tried again.
    if (e.code === "invalid_challenge" || e.code === "bad_response") await dropWaiting(challenge);
    throw e;
  }
  await dropWaiting(challenge); // spent, however the rest goes
  await finishSignIn({ server, email, kdf, kdfSalt, wrappedVaultKey: res.wrappedVaultKey }, res.tokens, unb64(wrapKey), isCurrent);
  return { status: "done" };
}

export async function cancel2fa() {
  signInAttempt++;
  await dropWaiting();
}

function assertSameAccount(stored, { email, server }) {
  if (stored && (stored.email !== email || stored.server !== server)) throw fail("account_exists");
}

/**
 * Stores the account and opens the vault. A failure before the account is stored leaves
 * everything as it was and ends the new server session; a lock after it only keeps the vault
 * closed.
 */
async function finishSignIn(account, tokens, wrapKey, isCurrent) {
  const at = epoch;
  let vaultKey = null;
  let saved = false;
  let opened;
  try {
    try {
      vaultKey = unwrapVaultKey(wrapKey, account.wrappedVaultKey);
    } catch {
      throw fail("bad_response");
    }
    const store = await getStore();
    opened = await store.exclusive(() => withState(async () => {
      if (!isCurrent()) throw fail("cancelled");
      const stored = await getAccount();
      assertSameAccount(stored, account);
      if (stored) assertSameVault(vaultKey, stored);
      else await store.clear(); // whatever an earlier account left
      if (!isCurrent()) throw fail("cancelled");
      accountEpoch++; // before the write: an old sync run must not pick up the new tokens
      const refresh = seal(vaultKey, tokens.refreshToken, REFRESH_AAD);
      await chrome.storage.local.set({ account: { ...account, sessionId: tokens.sessionId, refresh }, mode: "account" });
      saved = true;
      return openVault(at, vaultKey, tokens.accessToken);
    }));
  } catch (e) {
    if (!saved) endServerSession(account.server, tokens);
    throw e;
  } finally {
    wrapKey.fill(0);
    vaultKey?.fill(0);
  }
  if (opened) await afterOpening();
}

// An account deleted and created again has another vault key: the pending edits would be lost.
function assertSameVault(vaultKey, stored) {
  try {
    open(vaultKey, stored.refresh, REFRESH_AAD);
  } catch {
    throw fail("vault_changed");
  }
}

/** Best effort, in the background. */
function endServerSession(server, tokens) {
  const client = createClient({
    server,
    getTokens: async () => tokens,
    setTokens: async (next) => { tokens = next; },
    fetch: (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(LOGOUT_TIMEOUT) }),
  });
  client.logout().catch(() => {});
}

// ---------------------------------------------------------------------------
// Signing out

/**
 * Removes the account and its data. Throws "unsynced" when edits would be lost, unless
 * `force`, which locks first, whatever happens after that.
 */
export async function signOut({ force = false } = {}) {
  let ended = null;
  if (force) {
    epoch++; // no edit or unlock already on its way gets in before the store's lock
    ended = await serverSession();
    await lock();
  }
  const store = await getStore();
  await store.exclusive(async () => {
    if (!force && (await store.allPending()).length) throw fail("unsynced");
    ended ??= await serverSession();
    accountEpoch++;
    await lock();
    await store.clear();
    // Last: a worker killed before this point still shows the account, so it can be repeated.
    await withState(async () => {
      const captured = Object.keys(await chrome.storage.session.get(null)).filter((k) => /^(pending|user):|^history$/.test(k));
      await chrome.storage.session.remove(captured);
      await chrome.storage.local.remove(["account", "mode"]);
      notify("signedOut");
    });
  });
  if (ended) endServerSession(ended.server, ended.tokens);
}

/** What ending the server session takes, or null while locked: its token is sealed. */
async function serverSession() {
  const session = await openSession().catch(() => null);
  if (!session) return null;
  const tokens = await loadTokens(session).catch(() => null);
  session.key.fill(0);
  return tokens && { server: session.account.server, tokens };
}

// ---------------------------------------------------------------------------
// Vault requests

let cache = null; // the decrypted vault, only while unlocked: { items, broken }
let cacheVersion = 0;

function dropCache() {
  cacheVersion++;
  cache = null;
}

async function readVault(session) {
  if (cache) return cache;
  const version = cacheVersion;
  const loaded = await loadItems(await getStore(), session.key);
  assertOpen(session);
  if (version === cacheVersion) cache = loaded;
  return loaded;
}

/** Answers a vault request like the desktop app does, see requests.js. */
export async function accountCall(type, params = {}) {
  const session = await openSession();
  const req = { ...params, type };
  try {
    if (type === "save" || type === "update") return await edit(session, req);
    const { items } = await readVault(session);
    const { result } = await handleRequest(req, items);
    assertOpen(session);
    return result;
  } finally {
    session.key.fill(0);
  }
}

async function edit(session, req) {
  const store = await getStore();
  const { result, put } = await store.exclusive(async () => {
    assertOpen(session);
    const { items } = await loadItems(store, session.key);
    const answer = await handleRequest(req, items);
    assertOpen(session);
    if (answer.put) await queueItem(store, session.key, answer.put);
    dropCache();
    return answer;
  });
  if (put) syncSoon();
  return result;
}

// ---------------------------------------------------------------------------
// Syncing

let active = null; // the run in progress: { epoch, accountEpoch, again, promise }
let lastRunAt = -Infinity;

const isActive = () => active !== null && active.epoch === epoch && active.accountEpoch === accountEpoch;

/**
 * Syncs now, or joins the run in progress. Resolves when it is over; how it went is in
 * accountState(). Throws only "signed_out" and "locked". `auto` skips it when the last one
 * started less than 10 seconds ago.
 */
export function syncNow({ auto = false } = {}) {
  if (isActive()) return active.promise;
  if (auto && Math.abs(Date.now() - lastRunAt) < AUTO_SYNC_GAP) return Promise.resolve();
  lastRunAt = Date.now();
  const run = { epoch, accountEpoch, again: false };
  active = run;
  run.promise = runSync(run);
  return run.promise;
}

/** Syncs without waiting; a run in progress is followed by another one. */
function syncSoon() {
  if (isActive()) active.again = true;
  else syncNow().catch(() => {});
}

async function runSync(run) {
  try {
    do {
      run.again = false;
      await syncSession(await openSession());
    } while (run.again && active === run && isActive());
  } finally {
    if (active === run) active = null;
  }
}

async function syncSession(session) {
  const store = await getStore();
  try {
    if (needsRelogin(await store.getMeta(), session.account)) return;
    const before = await versions(store);
    assertOpen(session);
    let sync;
    try {
      await syncOnce(store, syncClient(session), session.key);
      sync = { state: "idle" };
    } catch (e) {
      sync = syncFailure(e);
    }
    dropCache();
    // `sessionId` ties it to this sign-in: a relogin starts clean.
    const meta = { sync: { ...sync, sessionId: session.account.sessionId } };
    if (sync.state === "idle") meta.lastSyncedAt = Date.now();
    await store.exclusive(async () => {
      if (session.accountEpoch === accountEpoch) await store.setMeta(meta);
    });
    // Compared instead of counted: a run that fails can have changed items before.
    const changed = (await versions(store)) !== before;
    if (changed && session.accountEpoch === accountEpoch) notify("items");
  } finally {
    session.key.fill(0);
  }
}

/** Changes when an item does, not when a pending edit is accepted. */
async function versions(store) {
  const { records, pending } = await store.snapshot();
  const nonces = new Map([...records, ...pending].map((r) => [keyOf(r.type, r.id), r.nonce]));
  return JSON.stringify([...nonces].sort());
}

function syncFailure(e) {
  const code = e instanceof KeyraError ? e.code : "unknown";
  return code === "offline" || code === "relogin" ? { state: code } : { state: "error", code };
}

/** How the last run of this sign-in ended. */
const lastSync = (meta, account) => (meta.sync?.sessionId === account.sessionId ? meta.sync : { state: "idle" });
const needsRelogin = (meta, account) => lastSync(meta, account).state === "relogin";

async function loadTokens(session) {
  const [account, { accessToken }] = await Promise.all([getAccount(), chrome.storage.session.get("accessToken")]);
  return account && { accessToken, refreshToken: open(session.key, account.refresh, REFRESH_AAD) };
}

/**
 * The HTTP client of one run. A lock does not stop the run: it has its own key, and a rotated
 * refresh token must reach the disk, the old one is already worthless.
 */
function syncClient(session) {
  const isCurrent = () => session.accountEpoch === accountEpoch;
  let tokens = null;
  return createClient({
    server: session.account.server,
    async getTokens() {
      if (isCurrent()) tokens ??= await loadTokens(session);
      return isCurrent() ? tokens : null;
    },
    async setTokens(next) {
      tokens = next;
      await withState(async () => {
        const account = await getAccount();
        if (!account || !isCurrent()) return;
        const { sessionId } = next;
        session.account = { ...account, sessionId, refresh: seal(session.key, next.refreshToken, REFRESH_AAD) };
        await chrome.storage.local.set({ account: session.account });
        if (session.epoch === epoch) await chrome.storage.session.set({ accessToken: next.accessToken });
      });
    },
  });
}

// ---------------------------------------------------------------------------
// State and alarms

/**
 * `{ state: "signed_out" | "locked" | "unlocked", account, account2fa }`. Safe to show: no
 * key, token or challenge.
 */
export async function accountState() {
  const waiting = await waitingSignIn();
  const account2fa = waiting && { email: waiting.email, server: waiting.server };
  const account = await getAccount();
  if (!account) return { state: "signed_out", account: null, account2fa };

  const vault = await readIfOpen();
  const store = await getStore();
  const [meta, pending] = await Promise.all([store.getMeta(), store.allPending()]);
  const last = lastSync(meta, account);
  return {
    state: vault ? "unlocked" : "locked",
    account: {
      email: account.email,
      server: account.server,
      sync: isActive() && last.state !== "relogin" ? "syncing" : last.state,
      syncError: last.code ?? null,
      lastSyncedAt: meta.lastSyncedAt ?? null,
      pending: pending.length,
      broken: vault?.broken ?? 0,
    },
    account2fa,
  };
}

async function readIfOpen() {
  try {
    const session = await openSession();
    try {
      return await readVault(session);
    } finally {
      session.key.fill(0);
    }
  } catch (e) {
    if (e.code === "locked" || e.code === "signed_out") return null;
    throw e;
  }
}

export async function handleAlarm(name) {
  if (name === ALARM_LOCK) await applyAutoLock();
  if (name === ALARM_2FA) await waitingSignIn();
  if (name === ALARM_SYNC) {
    await syncNow({ auto: true }).catch((e) => {
      // Nothing to sync until the next unlock. Anything else may work the next time.
      if (e.code === "locked" || e.code === "signed_out") return chrome.alarms.clear(ALARM_SYNC);
    });
  }
}
