// Keyra extension background: gets logins from the desktop app or the Keyra account and routes
// fills between the popup and pages.
//
// Trust boundary: page content scripts may only get credentials for logins that match
// the tab's site, and only from frames on the same site as the tab. The popup is a
// trusted extension page and may fill any item the user picks.

import * as account from "./lib/account/session.js";
import { KeyraError, browserName, connectionState, errorText, getPairing, requestPairing, unpair } from "./lib/keyra.js";
import { call, getMode, setMode } from "./lib/source.js";
import { recent } from "./lib/recent.js";
import { getSettings, setSettings } from "./lib/settings.js";
import { generate } from "./lib/generator.js";
import { sameSite, siteHost } from "./lib/domain.js";

const PENDING_TTL = 3 * 60_000;
/** A save prompt is offered on at most this many page loads. */
const PENDING_MAX_SHOWS = 3;
const USERNAME_TTL = 5 * 60_000;
const HISTORY_MAX = 20;

const t = (key, ...subs) => chrome.i18n.getMessage(key, subs.map(String)) || key;
const codeOf = (e) => (e instanceof KeyraError ? e.code : "unknown");
const isWeb = (url) => /^https?:/.test(url || "");

// Session storage holds the vault key, local storage the pairing's token and the account: closed
// to content scripts, which use neither. Firefox may lack this; there only the session is always
// closed to them.
for (const area of [chrome.storage.session, chrome.storage.local]) {
  area.setAccessLevel?.({ accessLevel: "TRUSTED_CONTEXTS" }).catch(() => {});
}

// ---------------------------------------------------------------------------
// Session storage helpers (survive service worker restarts, cleared with the browser).

async function sessionGet(key) {
  return (await chrome.storage.session.get(key))[key];
}
const sessionSet = (key, value) => chrome.storage.session.set({ [key]: value });
const sessionRemove = (key) => chrome.storage.session.remove(key);

// ---------------------------------------------------------------------------
// The account session: what its changes mean here.

/** Moves in the same turn of withState that removes the captured logins and generated passwords. */
let signOuts = 0;

/**
 * Writes captured data (`pending:<tab>`, `user:<tab>`) unless a sign-out finished since
 * `before`, the value of `signOuts` when the data came in. One that finishes later removes it.
 */
const captureSet = (before, key, value) =>
  account.withState(async () => {
    if (before === signOuts) await sessionSet(key, value);
  });
const captureRemove = (keys) => account.withState(() => sessionRemove(keys));

/** Keeps a generated password for the popup's list, unless a sign-out finished since `before`, as in captureSet. */
const addHistory = (before, password) =>
  account.withState(async () => {
    if (before !== signOuts) return;
    const history = (await sessionGet("history")) || [];
    await sessionSet("history", [{ password, at: Date.now() }, ...history].slice(0, HISTORY_MAX));
  });

/** The vault opened, closed or is another one: nothing shown for pages is valid anymore. */
function vaultChanged() {
  pageCache.clear();
  pageEpoch++;
  // Other tabs refresh their badge when they are activated.
  chrome.tabs
    .query({ active: true })
    .then((tabs) => Promise.all(tabs.map((tab) => updateBadge(tab.id, tab.url))))
    .catch(() => {});
}

account.onSessionChange((what) => {
  if (what === "signedOut") signOuts++;
  if (what === "signedOut" || what === "locked") recentCaptures.clear();
  vaultChanged();
});

void account.resume();

chrome.alarms.onAlarm.addListener((alarm) => void account.handleAlarm(alarm.name));

chrome.storage.onChanged.addListener((changes, area) => {
  const { oldValue, newValue } = changes.settings ?? {};
  if (area === "local" && oldValue?.autoLockMinutes !== newValue?.autoLockMinutes) void account.applyAutoLock();
});

/** Opens where the vault is unlocked: the desktop app, or the popup in account mode. */
async function show() {
  if ((await getMode()) !== "account") return call("show");
  try {
    await chrome.action.openPopup();
  } catch {
    // Not supported, no focused window or no user gesture.
    await chrome.tabs.create({ url: chrome.runtime.getURL("src/popup/popup.html") });
  }
  return {};
}

// ---------------------------------------------------------------------------
// Frames and filling.

async function frames(tabId, tabUrl, sameSiteOnly) {
  let list = [];
  try {
    list = (await chrome.webNavigation.getAllFrames({ tabId })) || [];
  } catch {
    /* permission or tab gone */
  }
  if (!list.length) return [{ frameId: 0 }];
  return list.filter((f) => !sameSiteOnly || sameSite(f.url, tabUrl));
}

async function broadcast(tabId, frameList, msg) {
  const results = await Promise.all(frameList.map((f) => chrome.tabs.sendMessage(tabId, msg, { frameId: f.frameId }).catch(() => null)));
  return results.filter(Boolean);
}

async function fillLogin(tab, id) {
  const login = await call("login", { id });
  const results = await broadcast(tab.id, await frames(tab.id, tab.url, true), {
    type: "fill-login",
    login: { username: login.username, password: login.password, totp: login.totp?.code || "" },
  });
  return { filled: results.some((r) => r.filled), totp: login.totp, otpFilled: results.some((r) => r.otpFilled) };
}

/** Cards often live in payment-provider iframes, so every frame is asked; each fills only if it has card fields. */
async function fillCard(tab, id) {
  const card = await call("card", { id });
  const results = await broadcast(tab.id, await frames(tab.id, tab.url, false), { type: "fill-card", card });
  return { filled: results.some((r) => r.filled) };
}

async function fillIdentity(tab, id) {
  const identity = await call("identity", { id });
  const results = await broadcast(tab.id, await frames(tab.id, tab.url, true), { type: "fill-identity", identity });
  return { filled: results.some((r) => r.filled) };
}

async function fillPassword(tab, password, frameId) {
  const list = frameId !== undefined ? [{ frameId }] : await frames(tab.id, tab.url, true);
  const results = await broadcast(tab.id, list, { type: "fill-generated", password });
  return { filled: results.some((r) => r.filled) };
}

async function generateNew(before = signOuts) {
  const { generator } = await getSettings();
  const password = generate(generator);
  await addHistory(before, password);
  return password;
}

function toast(tabId, text) {
  chrome.tabs.sendMessage(tabId, { type: "toast", text }, { frameId: 0 }).catch(() => {});
}

// ---------------------------------------------------------------------------
// Saving logins: content scripts report submitted credentials; the top frame shows the prompt.

/** A submit is often seen twice (button click and form submit). The keys hold passwords. */
const recentCaptures = recent(10_000);

async function onCapture(sender, { username = "", password = "", currentPassword = "" }) {
  const before = signOuts;
  const tab = sender.tab;
  if (!tab?.id || !isWeb(tab.url) || !password || password.length > 4096 || username.length > 4096) return;
  if (!sameSite(sender.url || tab.url, tab.url)) return;
  const settings = await getSettings();
  const host = siteHost(tab.url);
  if (!settings.savePrompt || !host || settings.never.includes(host)) return;

  // Multi-step logins ask for the username on an earlier page.
  if (!username) {
    const remembered = await sessionGet(`user:${tab.id}`);
    if (remembered && remembered.host === host && Date.now() - remembered.at < USERNAME_TTL) username = remembered.username;
  }

  if (before !== signOuts || !recentCaptures.add(`${tab.id}|${host}|${username}|${password}`)) return;

  let status;
  try {
    status = await call("check", { url: tab.url, username, password, currentPassword });
  } catch (e) {
    if (codeOf(e) !== "locked") return;
    status = { status: "locked" };
  }
  if (status.status === "exists") return;

  await captureSet(before, `pending:${tab.id}`, {
    kind: status.status === "changed" ? "update" : "save",
    locked: status.status === "locked",
    name: status.name || host,
    username,
    password,
    currentPassword,
    host,
    at: Date.now(),
    shows: 0,
  });
  // Single-page apps don't navigate after login; give a failed login a moment to show its error first.
  setTimeout(() => void offerPending(tab.id), 1200);
}

// One turn for reading and writing: an entry removed in between must not come back.
const takePending = (tabId) =>
  account.withState(async () => {
    const p = await sessionGet(`pending:${tabId}`);
    if (!p) return null;
    if (Date.now() - p.at > PENDING_TTL || p.shows >= PENDING_MAX_SHOWS) {
      await sessionRemove(`pending:${tabId}`);
      return null;
    }
    p.shows += 1;
    await sessionSet(`pending:${tabId}`, p);
    // The page never sees the password.
    return { kind: p.kind, locked: p.locked, name: p.name, username: p.username, host: p.host, at: p.at };
  });

async function offerPending(tabId) {
  const p = await takePending(tabId);
  if (p) chrome.tabs.sendMessage(tabId, { type: "show-pending", pending: p }, { frameId: 0 }).catch(() => {});
}

/** Removes the captured login the bar was about, not one that came after it. */
const dropPending = (tabId, at) =>
  account.withState(async () => {
    if ((await sessionGet(`pending:${tabId}`))?.at === at) await sessionRemove(`pending:${tabId}`);
  });

/** `at` tells which captured login the bar shows: the tab may have a newer one by now. */
async function pendingAction(tabId, action, at) {
  const before = signOuts;
  const p = await sessionGet(`pending:${tabId}`);
  if (!p || p.at !== at) return { done: "gone" };
  if (action === "never") {
    const s = await getSettings();
    await setSettings({ never: [...new Set([...s.never, p.host])] });
  }
  if (action !== "save") {
    await dropPending(tabId, at);
    return { done: action };
  }

  await account.touch();
  const tab = await chrome.tabs.get(tabId);
  const url = isWeb(tab.url) && siteHost(tab.url) === p.host ? tab.url : `https://${p.host}/`;
  // Checked again: the vault may have been locked when the login was captured.
  const status = await call("check", { url, username: p.username, password: p.password, currentPassword: p.currentPassword });
  // Captured for an account that is gone: not for the app or the next account.
  if (before !== signOuts) return { done: "gone" };
  let done = "exists";
  if (status.status === "changed") {
    await call("update", { id: status.id, password: p.password, username: p.username });
    done = "updated";
  } else if (status.status === "new") {
    await call("save", { url, username: p.username, password: p.password });
    done = "saved";
  }
  await dropPending(tabId, at);
  void updateBadge(tabId, tab.url);
  return { done };
}

// ---------------------------------------------------------------------------
// Data for the in-page menu.

const pageCache = new Map();
let pageEpoch = 0;

async function pageInfo(sender) {
  const tab = sender.tab;
  const settings = await getSettings();
  const base = { inlineMenu: settings.inlineMenu, autoCopyTotp: settings.autoCopyTotp };
  if (!tab?.id || !isWeb(tab.url) || !sameSite(sender.url || tab.url, tab.url)) return { ...base, state: "cross-site", logins: [] };

  // In account mode the vault is already in memory, and every answer must check the auto-lock.
  const inAccount = (await getMode()) === "account";
  const cached = pageCache.get(tab.id);
  if (cached && !inAccount && cached.url === tab.url && Date.now() - cached.at < 5000) return { ...base, ...cached.info };
  const before = pageEpoch;
  let info;
  try {
    info = { state: "unlocked", logins: await call("logins", { url: tab.url }, 5000) };
  } catch (e) {
    const code = codeOf(e);
    info = { state: code === "not_paired" || code === "signed_out" ? "unpaired" : code === "locked" ? "locked" : "offline", logins: [] };
  }
  if (before === pageEpoch && !inAccount) pageCache.set(tab.id, { url: tab.url, at: Date.now(), info });
  return { ...base, ...info };
}

async function fillFromMenu(sender, id) {
  const tab = sender.tab;
  if (!tab?.id || !sameSite(sender.url || tab.url, tab.url)) throw new KeyraError("forbidden");
  await account.touch();
  const matches = await call("logins", { url: tab.url });
  if (!matches.some((l) => l.id === id)) throw new KeyraError("forbidden");
  const login = await call("login", { id });
  return { username: login.username, password: login.password, totp: login.totp?.code || "" };
}

// ---------------------------------------------------------------------------
// Toolbar badge: number of logins for the current site.

async function updateBadge(tabId, url) {
  let text = "";
  if (isWeb(url) && (await getMode())) {
    try {
      const list = await call("logins", { url }, 3000);
      text = list.length ? String(list.length) : "";
    } catch {
      /* offline or locked */
    }
  }
  chrome.action.setBadgeText({ tabId, text }).catch(() => {});
  chrome.action.setBadgeBackgroundColor({ tabId, color: "#2052cf" }).catch(() => {});
}

chrome.tabs.onActivated.addListener(({ tabId }) => {
  chrome.tabs.get(tabId).then((tab) => updateBadge(tabId, tab.url)).catch(() => {});
});
chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
  if (info.status === "complete") void updateBadge(tabId, tab.url);
});
chrome.tabs.onRemoved.addListener((tabId) => {
  pageCache.delete(tabId);
  void captureRemove([`pending:${tabId}`, `user:${tabId}`]);
});

// ---------------------------------------------------------------------------
// Keyboard shortcuts and context menu.

async function autofillTab(tab) {
  if (!tab?.id || !isWeb(tab.url)) return;
  try {
    await account.touch();
    const [first] = await call("logins", { url: tab.url });
    if (!first) return toast(tab.id, t("noLoginsForSite"));
    const r = await fillLogin(tab, first.id);
    if (!r.filled) toast(tab.id, t("nothingToFill"));
  } catch (e) {
    const code = codeOf(e);
    if (code === "locked") void show().catch(() => {});
    toast(tab.id, errorText(code));
  }
}

async function generateInto(tab, frameId) {
  if (!tab?.id) return;
  const before = signOuts;
  await account.touch();
  const password = await generateNew(before);
  const r = await fillPassword(tab, password, frameId);
  chrome.tabs.sendMessage(tab.id, { type: "copy", text: password, toast: t(r.filled ? "generatedFilled" : "generatedCopied") }, { frameId: frameId ?? 0 }).catch(() => {});
}

chrome.commands.onCommand.addListener(async (command, tab) => {
  tab ??= (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0];
  if (command === "autofill") void autofillTab(tab);
  if (command === "generate") void generateInto(tab);
});

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: "keyra-autofill", title: t("ctxAutofill"), contexts: ["editable", "page"] });
    chrome.contextMenus.create({ id: "keyra-generate", title: t("ctxGenerate"), contexts: ["editable"] });
  });
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === "keyra-autofill") void autofillTab(tab);
  if (info.menuItemId === "keyra-generate") void generateInto(tab, info.frameId);
});

// ---------------------------------------------------------------------------
// Connection test: walks the same path a fill takes and reports each step.
// Results carry counts only, never vault data.

async function selfTest(tab) {
  const steps = [];
  const step = async (key, run) => {
    try {
      steps.push({ key, ok: true, detail: (await run()) ?? "" });
      return true;
    } catch (e) {
      steps.push({ key, ok: false, detail: codeOf(e) });
      return false;
    }
  };

  const testApp = async () =>
    (await step("testPaired", async () => {
      const pairing = await getPairing();
      if (!pairing) throw new KeyraError("not_paired");
      return pairing.name;
    })) &&
    (await step("testReachable", async () => {
      const s = await call("status", {}, 3000);
      if (!s.unlocked) throw new KeyraError("locked");
      return `Keyra ${s.version}`;
    }));
  const testAccount = async () => {
    const open = await step("testAccount", async () => {
      const { state } = await account.accountState();
      if (state !== "unlocked") throw new KeyraError(state);
    });
    // The vault also works while syncing does not.
    if (open) await step("testSync", testSync);
    return open;
  };
  if (await ((await getMode()) === "account" ? testAccount() : testApp())) {
    let items;
    await step("testVault", async () => {
      items = await call("items", {}, 5000);
      return `${items.logins.length} / ${items.cards.length} / ${items.identities.length}`;
    });
    if (isWeb(tab?.url)) await step("testSite", async () => `${siteHost(tab.url)}: ${(await call("logins", { url: tab.url }, 5000)).length}`);
    const withTotp = items?.logins.find((l) => l.hasTotp);
    if (withTotp) await step("testTotp", async () => `${(await call("totp", { id: withTotp.id }, 5000)).remaining}s`);
  }
  await step("testGenerator", async () => {
    const { generator } = await getSettings();
    return `${generate(generator).length}`;
  });
  return steps;
}

async function testSync() {
  await account.syncNow();
  const { sync, syncError } = (await account.accountState()).account;
  if (sync === "error") throw new KeyraError(syncError === "record_quota_exceeded" ? syncError : "sync_failed");
  if (sync === "offline" || sync === "relogin") throw new KeyraError(sync);
}

// ---------------------------------------------------------------------------
// Pairing with the desktop app.

/**
 * The pairing waiting for the app's answer: { code, abort, stored }. Kept in memory only: its
 * request dies with the worker, and then there must be no code left either.
 */
let pairRun = null;

async function startPairing(test) {
  void cancelPairing();
  const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 100_000_000).padStart(8, "0").replace(/(\d{4})(\d{4})/, "$1-$2");
  const run = { code, abort: new AbortController(), stored: false };
  pairRun = run;
  try {
    const pairing = await requestPairing(test ? `${browserName()} · Test` : browserName(), code, test, run.abort.signal);
    await account.withState(async () => {
      if (pairRun !== run) return;
      run.stored = true;
      await chrome.storage.local.set({ pairing });
    });
  } catch (e) {
    if (pairRun === run) {
      pairRun = null;
      throw e;
    }
  }
  if (pairRun !== run) throw new KeyraError("cancelled");
  pairRun = null;
  vaultChanged();
}

/** The app may still approve it: the answer is ignored, or taken back if it is being stored. */
async function cancelPairing() {
  const run = pairRun;
  if (!run) return;
  pairRun = null;
  run.abort.abort();
  await account.withState(async () => {
    if (run.stored) await unpair();
  });
}

// ---------------------------------------------------------------------------
// Messages from the popup and content scripts.

/** What the popup shows first. Holds no key, token or 2FA challenge. */
async function popupState() {
  const [mode, pairing, session] = await Promise.all([getMode(), getPairing(), account.accountState()]);
  let state = "choose";
  if (mode === "app") state = await connectionState();
  if (mode === "account") state = session.state === "signed_out" ? "unpaired" : session.state;
  return {
    mode,
    state,
    pairing: pairing && { name: pairing.name, pairedAt: pairing.pairedAt, test: !!pairing.test },
    pairingCode: pairRun?.code ?? null,
    account: session.account,
    account2fa: session.account2fa,
  };
}

// Everything the popup sends restarts the auto-lock, except what it sends on its own ("state" and
// anything marked `auto`) and what must lock or cancel without waiting for anything.
const NO_TOUCH = new Set(["state", "lock", "signOut", "cancelPair"]);

async function fromPopup(msg) {
  const before = signOuts;
  if (!NO_TOUCH.has(msg.type) && msg.auto !== true) await account.touch();
  const tab = msg.tabId !== undefined ? await chrome.tabs.get(msg.tabId) : null;
  switch (msg.type) {
    case "state":
      return popupState();
    case "signIn":
      return account.signIn({ server: msg.server, email: msg.email, password: msg.password });
    case "signIn2fa":
      return account.signIn2fa(msg.code);
    case "cancel2fa":
      await account.cancel2fa();
      return {};
    case "unlock":
      await account.unlock(msg.password);
      return {};
    case "lock":
      await account.lock();
      return {};
    case "signOut":
      await account.signOut({ force: msg.force === true });
      return {};
    case "sync":
      await account.syncNow({ auto: msg.auto === true });
      return {};
    case "activity": // typing and clicking that needs nothing else from here
      return {};
    case "setMode":
      await setMode(msg.mode);
      vaultChanged();
      return {};
    case "pair":
      await startPairing(msg.test === true);
      return {};
    case "cancelPair":
      await cancelPairing();
      return {};
    case "unpair":
      await unpair();
      vaultChanged();
      return {};
    case "selfTest":
      return selfTest(tab);
    case "show":
      return show();
    case "open":
      return call("open", { id: msg.id });
    case "tabLogins":
      return isWeb(tab?.url) ? call("logins", { url: tab.url }) : [];
    case "items":
      return call("items");
    case "login":
      return call("login", { id: msg.id });
    case "totp":
      return call("totp", { id: msg.id });
    case "fillLogin":
      return fillLogin(tab, msg.id);
    case "fillCard":
      return fillCard(tab, msg.id);
    case "fillIdentity":
      return fillIdentity(tab, msg.id);
    case "fillPassword":
      return fillPassword(tab, msg.password);
    case "keepPassword":
      await addHistory(before, msg.password);
      return {};
    default:
      throw new KeyraError("bad_request");
  }
}

async function fromContent(msg, sender) {
  switch (msg.type) {
    case "pageInfo":
      return pageInfo(sender);
    case "fillFromMenu":
      return fillFromMenu(sender, msg.id);
    case "generate":
      return { password: await generateNew() };
    case "show":
      return show();
    case "capture":
      await onCapture(sender, msg);
      return {};
    case "rememberUsername": {
      const tabUrl = sender.tab?.url;
      if (!sameSite(sender.url || tabUrl, tabUrl)) return {};
      const host = siteHost(tabUrl);
      if (host && msg.username && msg.username.length < 512) await captureSet(signOuts, `user:${sender.tab.id}`, { username: msg.username, host, at: Date.now() });
      return {};
    }
    case "getPending":
      return sender.frameId === 0 ? takePending(sender.tab.id) : null;
    case "pendingAction":
      return pendingAction(sender.tab.id, msg.action, msg.at);
    default:
      throw new KeyraError("bad_request");
  }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id) return false;
  // Extension pages (the popup, also when opened in a tab) are trusted; everything else is a page.
  const extensionPage = (sender.url || "").startsWith(chrome.runtime.getURL(""));
  const handler = extensionPage ? fromPopup(msg) : sender.tab ? fromContent(msg, sender) : Promise.reject(new KeyraError("forbidden"));
  handler.then(
    (result) => sendResponse({ ok: true, result }),
    (e) => sendResponse({ ok: false, error: codeOf(e) }),
  );
  return true;
});
