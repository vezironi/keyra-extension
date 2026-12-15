// The account's screens and footer. The functions draw and report; popup.js decides what is shown
// and talks to the background.
//
// The master password lives in its input only: it is read when the form is sent, the input is
// emptied on success and removed with the screen.
import { DEFAULT_SERVER, parseServer } from "../lib/account/api.js";
import { errorText } from "../lib/keyra.js";
import { ICON, firstLetter, h, iconBtn, screen, t } from "./dom.js";

// ---------------------------------------------------------------------------
// Which screen, which text (no browser needed, see tests/popup.test.js)

/**
 * The screen for the background's state. `ui.current` is the chosen tab or "settings",
 * `ui.signIn` is set while the sign-in form is open, `ui.unreachable` while the background
 * doesn't answer: the state is then an old one or a guess.
 */
export function screenOf({ mode, state, pairingCode, account, account2fa }, { current, signIn, unreachable }) {
  if (account2fa) return "code";
  if (signIn) return account && signIn.error === "vault_changed" ? "vaultChanged" : "signIn";
  if (current === "generator") return current;
  if (unreachable) return "unreachable";
  if (current === "settings" || state === "unlocked") return current;
  if (state === "unpaired") return mode === "account" ? "signIn" : pairingCode ? "pairing" : "pair";
  if (state === "locked" && mode === "account") return "unlock";
  return state; // "choose", "locked" or "offline"
}

/** The language of the texts: a browser in another language shows the English ones. */
const textLanguage = () => (/^tr\b/.test(chrome.i18n.getUILanguage()) ? "tr" : "en");

/** "2 minutes ago", or "" for less than a minute. */
export function relativeTime(ms, now = Date.now()) {
  const format = new Intl.RelativeTimeFormat(textLanguage(), { numeric: "auto" });
  const sec = Math.max(0, Math.round((now - ms) / 1000));
  if (sec < 60) return "";
  if (sec < 3600) return format.format(-Math.floor(sec / 60), "minute");
  if (sec < 86_400) return format.format(-Math.floor(sec / 3600), "hour");
  return format.format(-Math.floor(sec / 86_400), "day");
}

function syncedText(ms, now) {
  if (!ms) return t("syncNever");
  const when = relativeTime(ms, now);
  const text = when ? t("syncedAgo", when) : t("syncedNow");
  return text[0].toLocaleUpperCase(textLanguage()) + text.slice(1); // Turkish starts with the time
}

/** The footer's sync line and the kind of its dot, as in the app's Sidebar.tsx. */
export function syncStatus({ sync, syncError, lastSyncedAt, pending }, now = Date.now()) {
  const [text, dot] = {
    syncing: () => [t("syncSyncing"), "busy"],
    offline: () => [t("stateOffline"), "off"],
    relogin: () => [t("syncRelogin"), "warn"],
    error: () => [t("syncError", errorText(syncError).replace(/\.$/, "")), "bad"],
    idle: () => [syncedText(lastSyncedAt, now), "ok"],
  }[sync]();
  return { text: pending ? `${text} · ${t("unsyncedCount", pending)}` : text, dot };
}

function appStatus(state) {
  if (state === "unlocked") return { text: t("appConnected"), dot: "ok" };
  return state === "locked" ? { text: t("stateLocked"), dot: "warn" } : { text: t("stateOffline"), dot: "off" };
}

/** What the account menu offers. A locked vault, or one without a session, can't be synced. */
export function menuEntries(state, sync) {
  const open = state === "unlocked";
  const relogin = sync === "relogin";
  return [relogin && "relogin", open && !relogin && "sync", open && "lock", "signOut"].filter(Boolean);
}

export function initials(email) {
  const words = email.split("@")[0].split(/[\s._-]+/).filter(Boolean);
  return words.slice(0, 2).map(firstLetter).join("") || "?";
}

/** Whether a host permission pattern is among the granted ones, or under one for every site. */
export function covers(granted, pattern) {
  const everySite = pattern.replace(/\/\/.*/, "//*/*");
  return ["<all_urls>", "*://*/*", everySite, pattern].some((p) => granted.includes(p));
}

// ---------------------------------------------------------------------------
// Screens

export function renderChoose(view, { onAccount, onApp }) {
  const choice = (icon, title, body, kind, onclick) =>
    h("button", { class: `choice ${kind}`, type: "button", onclick }, h("span", { class: "glyph", html: ICON[icon] }), h("span", {}, h("span", { class: "t1" }, title), h("span", { class: "muted" }, body)));
  view.replaceChildren(
    screen(
      { title: t("welcomeTitle"), body: t("welcomeBody") },
      h("div", { class: "card pad" }, choice("signIn", t("chooseAccount"), t("chooseAccountBody"), "primary", onAccount), choice("app", t("chooseApp"), t("chooseAppBody"), "", onApp)),
    ),
  );
}

function labelled(label, input, button) {
  return h("div", { class: "labelled" }, h("label", { for: input.id }, label), h("div", { class: "field" }, input, button));
}

function passwordField() {
  const input = h("input", { id: "password", type: "password", autocomplete: "current-password", spellcheck: "false" });
  const eye = iconBtn("eye", t("show"), () => {
    const shown = input.type === "text";
    input.type = shown ? "password" : "text";
    eye.innerHTML = ICON[shown ? "eye" : "eyeOff"];
    eye.title = t(shown ? "show" : "hide");
    eye.setAttribute("aria-label", eye.title);
  });
  return { input, field: labelled(t("masterPassword"), input, eye) };
}

const link = (text, onclick) => h("button", { class: "link", type: "button", onclick }, text);

/**
 * A screen with one form. `ready` tells whether it can be sent. `send` sends it and resolves to
 * the error code to show, or null; it starts in the same turn as the click. `focus(error)` gives
 * the input to start in, or to correct after an error.
 */
function formScreen(view, head, { fields, label, busyLabel = label, note, ready, send, focus, describe = errorText, error = "" }) {
  let busy = false;
  const message = h("p", { class: "error", role: "alert" }, error && describe(error));
  const spin = h("span", { class: "spin", hidden: true });
  const text = h("span", {}, label);
  const button = h("button", { class: "btn primary", type: "submit" }, spin, text);
  const check = () => {
    button.disabled = busy || !ready();
  };
  const setBusy = (on) => {
    busy = on;
    spin.hidden = !on;
    text.textContent = on ? busyLabel : label;
    for (const el of box.querySelectorAll("input, button")) el.disabled = on;
    check();
  };
  const submit = async (e) => {
    e.preventDefault();
    if (busy || !ready()) return;
    message.textContent = "";
    const sent = send();
    setBusy(true);
    const code = await sent;
    if (!box.isConnected) return;
    setBusy(false);
    if (!code) return;
    message.textContent = describe(code);
    const input = focus(code);
    input.focus();
    input.select();
  };
  const box = screen(head, h("form", { class: "card pad", novalidate: true, oninput: check, onsubmit: submit }, fields, message, button, note));
  check();
  view.replaceChildren(box);
  focus(error).focus();
}

/** "offline" is about the server here, and an email that is already known can't be wrong. */
const describeFor = (emailKnown) => (code) => {
  if (code === "offline") return errorText("server_offline");
  return errorText(emailKnown && code === "invalid_credentials" ? "wrong_password" : code);
};

/** Sites the extension may reach already, read ahead: see allow(). */
let granted = [];

/**
 * Asks for access to the server if needed (Firefox lets the user turn it off). The request has to
 * start in the click itself, so nothing may be awaited before it.
 */
async function allow(server) {
  const { protocol, hostname } = new URL(server);
  const pattern = `${protocol}//${hostname}/*`; // without the port, which Firefox refuses; it matches any
  if (!chrome.permissions?.request || covers(granted, pattern)) return true;
  try {
    return await chrome.permissions.request({ origins: [pattern] });
  } catch {
    return true; // could not ask: the sign-in itself tells whether the server can be reached
  }
}

/**
 * Signing in, or signing in again when `account` is the stored one: its email and server are
 * fixed. `send` gets { server, email, password } and resolves to an error code or null.
 */
export function renderSignIn(view, { account, email, server, error, onBack, onSignOut, send }) {
  chrome.permissions?.getAll?.().then(
    (p) => (granted = p.origins ?? []),
    () => {},
  );
  const known = account ?? { email, server };
  const fixed = !!account;
  const mail = h("input", { id: "email", type: "email", autocomplete: "username", spellcheck: "false", value: known.email, readonly: fixed });
  const address = h("input", { id: "server", type: "text", inputmode: "url", autocomplete: "off", spellcheck: "false", value: known.server ?? DEFAULT_SERVER, readonly: fixed });
  const password = passwordField();
  const advanced = h(
    "details",
    { open: address.value !== DEFAULT_SERVER },
    h("summary", {}, h("span", { class: "chevron", html: ICON.chevron }), t("advanced")),
    labelled(t("serverAddress"), address),
    fixed ? null : h("p", { class: "muted" }, t("serverHint")),
  );
  formScreen(
    view,
    { title: t(fixed ? "reloginTitle" : "signIn"), body: t(fixed ? "reloginBody" : "signInBody"), back: onBack },
    {
      fields: [labelled(t("email"), mail), password.field, advanced],
      label: t("signIn"),
      note: fixed ? link(t("signOut"), onSignOut) : h("p", { class: "muted center" }, t("signInNote")),
      ready: () => mail.value.trim() && password.input.value,
      focus(code) {
        if (code === "invalid_server") {
          advanced.open = true;
          return address;
        }
        return !mail.value || (code === "invalid_email" && !fixed) ? mail : password.input;
      },
      describe: describeFor(fixed),
      error,
      async send() {
        let url;
        try {
          url = parseServer(address.value.trim() || DEFAULT_SERVER);
        } catch (e) {
          return e.code;
        }
        if (!(await allow(url))) return "no_permission";
        const code = await send({ server: url, email: mail.value.trim(), password: password.input.value });
        if (!code) password.input.value = "";
        return code;
      },
    },
  );
}

/** The server has another vault for this account: no password helps, only signing out does. */
export function renderVaultChanged(view, { onBack, onSignOut }) {
  const button = h("button", { class: "btn danger", type: "button", html: ICON.signOut, onclick: onSignOut }, t("signOut"));
  view.replaceChildren(screen({ title: t("vaultChangedTitle"), body: errorText("vault_changed"), back: onBack }, h("div", { class: "card pad" }, button)));
  button.focus();
}

/** The 6-digit code. `send` gets the digits and resolves to an error code or null. */
export function renderTwoFactor(view, { onBack, send }) {
  const code = h("input", { id: "code", class: "digits", type: "text", inputmode: "numeric", autocomplete: "one-time-code", placeholder: "000000" });
  const digits = () => code.value.replace(/\s/g, "");
  formScreen(
    view,
    { title: t("totp"), body: t("codeBody"), back: onBack },
    {
      fields: labelled(t("totp"), code),
      label: t("verify"),
      ready: () => /^\d{6}$/.test(digits()),
      focus: () => code,
      describe: describeFor(false),
      send: () => send(digits()),
    },
  );
}

/** The locked account. `send` gets the password and resolves to an error code or null. */
export function renderUnlock(view, { account, onSignOut, send }) {
  const password = passwordField();
  formScreen(
    view,
    { title: t("unlockTitle"), body: t("accountAs", account.email) },
    {
      fields: password.field,
      label: t("unlock"),
      busyLabel: t("unlocking"),
      note: link(t("signOut"), onSignOut),
      ready: () => password.input.value,
      focus: () => password.input,
      describe: describeFor(true),
      async send() {
        const code = await send(password.input.value);
        if (!code) password.input.value = "";
        return code;
      },
    },
  );
}

// ---------------------------------------------------------------------------
// Signing out

let question = null; // the open dialog: { show(account), close() }

/** Asks first. `signOut(force)` resolves to an error code or null. */
export function askSignOut(account, signOut) {
  let pending = 0;
  const title = h("h2", { id: "ask-title" });
  const text = h("p", { id: "ask-text" });
  const message = h("p", { class: "error", role: "alert" });
  const cancel = h("button", { class: "btn", type: "button", onclick: () => close() }, t("cancel"));
  const ok = h("button", { class: "btn danger", type: "button", html: ICON.signOut });
  const label = h("span");
  ok.append(label);
  const box = h("dialog", { class: "dialog", "aria-labelledby": "ask-title", "aria-describedby": "ask-text" }, title, text, message, h("div", { class: "btns" }, cancel, ok));

  const close = () => {
    if (cancel.disabled) return; // signing out
    question = null;
    box.close();
    box.remove();
  };
  // What is shown decides whether unsynced changes may be dropped.
  const show = (now) => {
    pending = now.pending;
    setText(title, t(pending ? "unsyncedTitle" : "signOut"));
    setText(text, pending ? t("unsyncedBody", pending) : t("signOutBody"));
    setText(label, t(pending ? "signOutAnyway" : "signOut"));
  };
  ok.onclick = async () => {
    cancel.disabled = ok.disabled = true;
    message.textContent = "";
    const code = await signOut(pending > 0);
    cancel.disabled = ok.disabled = false;
    if (!code || code === "signed_out") return close();
    // "unsynced": a change came in meanwhile, and show() has already put its number there.
    if (code !== "unsynced") message.textContent = errorText(code);
    cancel.focus();
  };
  // Handled here, or Escape closes the whole popup.
  box.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    close();
  });
  box.addEventListener("cancel", (e) => e.preventDefault());

  show(account);
  document.body.append(box);
  box.showModal();
  cancel.focus();
  question = { show, close };
}

/** Keeps an open question in step with the account. */
export function updateSignOut(account) {
  if (account) question?.show(account);
  else question?.close();
}

// ---------------------------------------------------------------------------
// Footer

function setText(el, text) {
  if (el.textContent !== text) el.textContent = text;
}

/**
 * Builds the footer in `root` and gives the function that brings it up to date in place.
 * `actions`: { sync, lock, relogin, signOut }.
 */
export function renderFooter(root, actions) {
  let data = null;
  let closeMenu = () => {};

  const line = () => {
    const name = h("span", { class: "t1" });
    const dot = h("span", { class: "dot" });
    const text = h("span");
    return { name, dot, text, txt: h("span", { class: "txt" }, name, h("span", { class: "t2" }, dot, text)) };
  };
  const app = line();
  const appRow = h("div", { class: "who" }, h("span", { class: "avatar", html: ICON.plug }), app.txt);

  const account = line();
  const avatar = h("span", { class: "avatar", "aria-hidden": "true" });
  const button = h("button", { class: "who", type: "button", "aria-haspopup": "menu", "aria-expanded": "false" }, avatar, account.txt);
  const menu = h("div", { class: "menu", role: "menu", hidden: true });
  const notice = h("div", { class: "notice" }, h("span", {}, t("reloginNotice")), h("button", { class: "btn", type: "button", onclick: () => actions.relogin() }, t("reloginTitle")));
  root.replaceChildren(notice, menu, button, appRow);

  const ENTRIES = {
    relogin: ["relogin", "reloginTitle"],
    sync: ["refresh", "syncNow"],
    lock: ["lock", "lock"],
    signOut: ["signOut", "signOut"],
  };
  /** Brings the entries in line with the state; the focus stays on its entry or goes to the first. */
  const fillMenu = () => {
    const due = menuEntries(data.state, data.account.sync);
    if (due.join() === [...menu.children].map((el) => el.dataset.entry).join()) return;
    const focused = menu.contains(document.activeElement) && document.activeElement.dataset.entry;
    const item = (entry) => {
      const [icon, text] = ENTRIES[entry];
      return h("button", { class: "item", type: "button", role: "menuitem", tabindex: "-1", "data-entry": entry, html: ICON[icon], onclick: () => (closeMenu(true), actions[entry]()) }, t(text));
    };
    menu.replaceChildren(...due.map(item));
    if (focused) (menu.querySelector(`[data-entry="${focused}"]`) ?? menu.firstChild).focus();
  };
  const openMenu = () => {
    fillMenu();
    menu.hidden = false;
    button.setAttribute("aria-expanded", "true");
    menu.firstChild.focus();
    const outside = (e) => {
      if (!menu.contains(e.target) && !button.contains(e.target)) closeMenu();
    };
    document.addEventListener("pointerdown", outside, true);
    closeMenu = (refocus) => {
      document.removeEventListener("pointerdown", outside, true);
      closeMenu = () => {};
      menu.hidden = true;
      button.setAttribute("aria-expanded", "false");
      if (refocus) button.focus();
    };
    menu.dataset.state = data.state;
  };
  button.onclick = () => (menu.hidden ? openMenu() : closeMenu());
  menu.addEventListener("keydown", (e) => {
    const items = [...menu.children];
    const at = items.indexOf(document.activeElement);
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: -1 }[e.key];
    if (to !== undefined) items.at(to % items.length).focus();
    else if (e.key === "Escape" || e.key === "Tab") closeMenu(true);
    else return;
    e.preventDefault(); // Escape would close the popup
  });

  return (next, visible) => {
    data = next;
    const inAccount = visible && !!data.account;
    const inApp = visible && data.mode === "app" && !!data.pairing;
    root.hidden = !inAccount && !inApp;
    button.hidden = !inAccount;
    appRow.hidden = !inApp;
    notice.hidden = !inAccount || data.account.sync !== "relogin";
    if (!menu.hidden && (!inAccount || menu.dataset.state !== data.state)) closeMenu();
    if (!menu.hidden) fillMenu();
    if (!inAccount && !inApp) return;
    const row = inAccount ? account : app;
    const status = inAccount ? syncStatus(data.account) : appStatus(data.state);
    setText(row.name, inAccount ? data.account.email : data.pairing.name);
    if (inAccount) setText(avatar, initials(data.account.email));
    setText(row.text, status.text);
    row.dot.className = `dot ${status.dot}`;
  };
}
