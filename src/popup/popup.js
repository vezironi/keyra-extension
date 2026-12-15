import { generate, passwordStrength } from "../lib/generator.js";
import { errorText } from "../lib/keyra.js";
import { AUTO_LOCK_MINUTES, getSettings, setSettings } from "../lib/settings.js";
import { siteHost } from "../lib/domain.js";
import { askSignOut, renderChoose, renderFooter, renderSignIn, renderTwoFactor, renderUnlock, renderVaultChanged, screenOf, updateSignOut } from "./account.js";
import { $, ICON, bg, copy, emptyCard, errText, errorCard, follower, h, iconBtn, screen, siteTile, spinner, t, throttled, toast, typeTile } from "./dom.js";

// ---------------------------------------------------------------------------
// State
//
// The background is asked again and again while the popup is open. A new answer updates the header,
// the footer and, through `onData`, parts of the view; the view is drawn anew only when another
// screen is due, so nothing the user is doing gets lost.

const POLL_MS = 1500;
const ACTIVITY_MS = 30_000;

let tab = null;
/** The background's last answer to "state". */
let data = { mode: null, state: "unpaired" };
/** Failed questions in a row. One can be a worker that was just stopped; more are shown. */
let failures = 0;
let reached = false;
let current = localStorage.getItem("tab") || "site";
/** The open sign-in form: { email, server, error }. */
let signIn = null;
/** The sign-in whose code is asked on the screen: { email, server }. */
let waiting = null;
let pairError = "";

/** Identifies what is drawn, see screenKey(). */
let shown = "";
/** Counts the drawings: who waited for something checks it before drawing. */
let drawn = 0;
/** The drawing whose form is being sent; it stays until the answer is there. */
let sending = null;
/** The view's own update for new data, if it has one. */
let onData = null;
let updateFooter = null;

let asked = 0;
let answered = 0;

async function load() {
  const n = ++asked;
  const next = await bg("state").catch(() => null);
  if (n < answered) return; // a later question was answered first
  answered = n;
  failures = next ? 0 : failures + 1;
  if (!next) return;
  data = next;
  if (reached) return;
  reached = true;
  if (data.account && data.state === "unlocked") void syncNow({ auto: true });
}

const unreachable = () => !reached || failures > 1;
const screenDue = () => screenOf(data, { current, signIn, unreachable: unreachable() });

/** Identifies the screen that is due. Another account or mode is another screen. */
const screenKey = () => [screenDue(), data.mode, data.account?.email, data.pairing?.pairedAt, data.pairingCode].join("|");

function update() {
  renderHeader();
  updateSignOut(data.account);
  if (sending !== drawn) {
    if (waiting && !data.account2fa) codeGone();
    if (screenKey() !== shown) return render();
    onData?.();
  }
  renderFooterFor(shown);
}

async function refresh() {
  await load();
  update();
}

/** Sends something the user asked for; a failure is shown as a toast. */
async function act(type, params) {
  try {
    await bg(type, params);
  } catch (e) {
    toast(errText(e));
  }
  await refresh();
}

/**
 * Sends the form on the screen and resolves to its error code or null. `settle(error)` runs with
 * the new state in place, before the next screen is chosen.
 */
async function submit(type, params, settle = () => {}) {
  const form = drawn;
  sending = form;
  let error = null;
  try {
    await bg(type, params);
  } catch (e) {
    error = e.message;
  }
  await load();
  if (sending === form) sending = null;
  if (drawn === form) settle(error);
  update();
  return error;
}

/** Nobody waits for the code anymore: back to the form, unless there is nothing to sign in to. */
function codeGone(error) {
  const done = data.account && (error ? error === "cancelled" : data.state === "locked" || data.account.sync !== "relogin");
  signIn = done ? null : { ...waiting, error: error ?? "invalid_challenge" };
  waiting = null;
}

async function syncNow(params) {
  const run = bg("sync", params).catch(() => {}); // how it went is in the state
  await refresh();
  await run;
  await refresh();
}

function openSignIn() {
  signIn = {};
  update();
}

function openSignOut() {
  askSignOut(data.account, async (force) => {
    let error = null;
    try {
      await bg("signOut", { force });
      signIn = null;
    } catch (e) {
      error = e.message;
    }
    await refresh();
    return error;
  });
}

function renderHeader() {
  const { mode, state, pairing } = data;
  const status = $("status");
  const text = { unlocked: t("stateUnlocked"), locked: t("stateLocked"), offline: t("stateOffline"), unpaired: mode === "app" && t("stateUnpaired") }[state];
  status.hidden = !text || unreachable();
  status.className = `status ${state}`;
  status.textContent = text || "";
  $("btn-open").hidden = unreachable() || mode !== "app" || state === "unpaired";
  const badge = $("test-badge");
  badge.hidden = unreachable() || mode !== "app" || !pairing?.test;
  badge.textContent = t("testBadge");
}

// ---------------------------------------------------------------------------
// Rendering

const onForm = (key) => /^(signIn|vaultChanged|code)\|/.test(key);

function renderTabs() {
  const tabs = $("tabs");
  const form = onForm(shown);
  $("btn-settings").hidden = form;
  tabs.hidden = form || shown.startsWith("settings|");
  tabs.replaceChildren(
    ...[
      ["site", t("tabSite")],
      ["vault", t("tabVault")],
      ["generator", t("tabGenerator")],
    ].map(([id, label]) =>
      h("button", { class: current === id ? "active" : "", type: "button", onclick: () => go(id) }, label),
    ),
  );
}

function renderFooterFor(key) {
  updateFooter(data, !unreachable() && !onForm(key) && !key.startsWith("choose|"));
}

function go(view) {
  current = view;
  pairError = "";
  if (view !== "settings") localStorage.setItem("tab", view);
  render();
}

function render() {
  shown = screenKey();
  drawn++;
  onData = null;
  renderTabs();
  renderFooterFor(shown);
  const view = $("view");
  view.scrollTop = 0;
  SCREENS[screenDue()](view);
}

/** For after an await: whether the view still belongs to who asks. */
function drawing() {
  const mine = drawn;
  return () => mine === drawn;
}

const SCREENS = {
  choose: (view) => renderChoose(view, { onAccount: openSignIn, onApp: () => act("setMode", { mode: "app" }) }),
  signIn: (view) =>
    renderSignIn(view, {
      ...signIn,
      account: data.account,
      onSignOut: openSignOut,
      onBack() {
        signIn = null;
        if (data.mode === "account" && !data.account) void act("setMode", { mode: null });
        else update();
      },
      send: (params) =>
        submit("signIn", params, (error) => {
          if (error === "vault_changed") signIn = { error };
          if (error) return;
          signIn = null;
          if (!data.account2fa) current = "site";
        }),
    }),
  vaultChanged: (view) =>
    renderVaultChanged(view, {
      onSignOut: openSignOut,
      onBack() {
        signIn = null;
        update();
      },
    }),
  code(view) {
    waiting = data.account2fa;
    signIn = null;
    renderTwoFactor(view, {
      onBack() {
        signIn = { ...waiting };
        waiting = null;
        void act("cancel2fa");
      },
      send: (code) =>
        submit("signIn2fa", { code }, (error) => {
          if (data.account2fa) return;
          if (error) return codeGone(error);
          waiting = null;
          current = "site";
        }),
    });
  },
  unlock: (view) => renderUnlock(view, { account: data.account, onSignOut: openSignOut, send: (password) => submit("unlock", { password }) }),
  pair: renderPair,
  pairing: (view) =>
    view.replaceChildren(
      screen(
        { title: t("pairWaitTitle"), body: t("pairWaitBody"), back: () => act("cancelPair") },
        h("div", { class: "card pad" }, h("div", { class: "code" }, data.pairingCode), h("div", { class: "waiting muted" }, h("span", { class: "spin" }), t("pairWaiting"))),
      ),
    ),
  locked: (view) =>
    view.replaceChildren(
      screen(
        { title: t("lockedTitle"), body: t("lockedBody") },
        h("div", { class: "card pad" }, h("button", { class: "btn primary", type: "button", html: ICON.external, onclick: () => bg("show").catch(() => {}) }, t("openKeyra"))),
      ),
    ),
  offline: (view) =>
    view.replaceChildren(
      screen(
        { title: t("offlineTitle"), body: t("offlineBody") },
        h(
          "div",
          { class: "card pad" },
          h("ol", { class: "steps" }, h("li", {}, t("offlineStep1")), h("li", {}, t("offlineStep2"))),
          h("button", { class: "btn", type: "button", html: ICON.refresh, onclick: refresh }, t("retry")),
        ),
      ),
    ),
  unreachable: (view) =>
    view.replaceChildren(
      screen(
        { title: t("unreachableTitle"), body: t("unreachableBody") },
        h("div", { class: "card pad" }, h("button", { class: "btn", type: "button", html: ICON.refresh, onclick: refresh }, t("retry"))),
      ),
    ),
  site: renderSite,
  vault: renderVault,
  generator: renderGenerator,
  settings: renderSettings,
};

function renderPair(view) {
  const btn = h("button", { class: "btn primary", type: "button", html: ICON.plug }, t("pairButton"));
  const testBtn = h("button", { class: "btn", type: "button", html: ICON.flask }, t("pairTestButton"));
  const error = h("p", { class: "error", role: "alert" }, pairError && errorText(pairError));
  const start = async (test) => {
    btn.disabled = testBtn.disabled = true;
    error.textContent = pairError = "";
    const request = bg("pair", { test });
    // Show the code as soon as the background has made it.
    setTimeout(refresh, 250);
    try {
      await request;
      toast(t("pairDone"));
    } catch (e) {
      if (e.message === "cancelled") return refresh();
      if (!/^pair/.test(shown)) toast(errText(e));
      else {
        pairError = e.message;
        shown = ""; // the same screen, now with the error
      }
    }
    await refresh();
  };
  btn.onclick = () => start(false);
  testBtn.onclick = () => start(true);
  view.replaceChildren(
    screen(
      { title: t("pairTitle"), body: t("pairBody"), back: () => ((pairError = ""), act("setMode", { mode: null })) },
      h("div", { class: "card pad" }, h("ol", { class: "steps" }, h("li", {}, t("pairStep1")), h("li", {}, t("pairStep2")), h("li", {}, t("pairStep3"))), error, btn),
      h("div", { class: "test-box" }, testBtn, h("p", { class: "muted" }, t("pairTestBody"))),
    ),
  );
}

/** Moves when a sync or an edit may have changed what a list shows. */
const vaultVersion = () => JSON.stringify([data.account?.sync, data.account?.lastSyncedAt, data.account?.pending]);

/**
 * Redraws a part of the view without taking the focus or the scroll position from the user. The
 * button that had the focus is found again by the `data-key` around it.
 */
function redraw(fn) {
  const view = $("view");
  const top = view.scrollTop;
  const focused = document.activeElement;
  const key = focused.closest?.("[data-key]")?.dataset.key;
  const label = focused.getAttribute?.("aria-label");
  fn();
  view.scrollTop = top;
  if (key === undefined || focused.isConnected) return;
  const box = [...view.querySelectorAll("[data-key]")].find((el) => el.dataset.key === key);
  const again = box?.matches("button") ? box : [...(box?.querySelectorAll("button") ?? [])].find((el) => el.getAttribute("aria-label") === label);
  again?.focus({ preventScroll: true });
}

// ----- Logins

async function fillLogin(login) {
  try {
    const r = await bg("fillLogin", { tabId: tab.id, id: login.id });
    if (!r.filled) return toast(t("nothingToFill"));
    const settings = await getSettings();
    if (r.totp && !r.otpFilled && settings.autoCopyTotp) {
      await navigator.clipboard.writeText(r.totp.code).catch(() => {});
    }
    window.close();
  } catch (e) {
    toast(errText(e));
  }
}

function loginRow(l, { fill = true } = {}) {
  const acts = h(
    "div",
    { class: "acts" },
    l.username ? iconBtn("user", t("copyUsername"), () => copy(l.username, t("username"))) : null,
    iconBtn("key", t("copyPassword"), async () => {
      try {
        const full = await bg("login", { id: l.id });
        copy(full.password, t("password"));
      } catch (e) {
        toast(errText(e));
      }
    }),
    l.hasTotp
      ? iconBtn("timer", t("copyTotp"), async () => {
          try {
            const code = await bg("totp", { id: l.id });
            copy(code.code, t("totp"));
          } catch (e) {
            toast(errText(e));
          }
        })
      : null,
    data.mode === "app" ? iconBtn("external", t("openInKeyra"), () => bg("open", { id: l.id }).catch((e) => toast(errText(e)))) : null,
  );
  return h(
    "div",
    { class: "row", "data-key": l.id, title: fill ? t("fillHint") : "", onclick: () => (fill ? fillLogin(l) : copy(l.username, t("username"))) },
    siteTile(l.url, l.name),
    h("div", { class: "txt" }, h("div", { class: "t1" }, l.name || siteHost(l.url)), h("div", { class: "t2" }, l.username || t("noUsername"))),
    l.favorite ? h("span", { class: "star", role: "img", title: t("favorite"), "aria-label": t("favorite"), html: ICON.star }) : null,
    acts,
  );
}

async function renderSite(view) {
  const isCurrent = drawing();
  const seen = vaultVersion();
  const host = siteHost(tab?.url || "");
  if (!host) {
    view.replaceChildren(emptyCard("login", t("notWebTitle"), t("notWebBody")));
    return;
  }
  view.replaceChildren(spinner());
  const read = (params) => bg("tabLogins", { tabId: tab.id, ...params });
  let logins;
  try {
    logins = await read();
  } catch (e) {
    if (isCurrent()) view.replaceChildren(errorCard(e));
    return;
  }
  if (!isCurrent()) return;
  const draw = (list) => {
    const head = h("div", { class: "card list" }, h("div", { class: "row plain" }, siteTile(tab.url, host), h("div", { class: "txt" }, h("div", { class: "t1" }, host), h("div", { class: "t2" }, t("loginsCount", list.length)))));
    if (!list.length) return view.replaceChildren(head, emptyCard("key", t("noLoginsTitle"), t("noLoginsBody")));
    view.replaceChildren(head, h("div", { class: "section-title" }, t("sectionLogins")), h("div", { class: "card list" }, list.map((l) => loginRow(l))));
  };
  draw(logins);
  onData = follower({ version: vaultVersion, seen, shown: logins, read: () => read({ auto: true }), draw: (list) => isCurrent() && redraw(() => draw(list)) });
}

// ----- Vault

let vaultKind = "logins";
let vaultQuery = "";

const fold = (str) =>
  String(str || "")
    .toLocaleLowerCase("tr-TR")
    .replace(/ı/g, "i")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "");

async function renderVault(view) {
  const isCurrent = drawing();
  const seen = vaultVersion();
  view.replaceChildren(spinner());
  const read = (params) => bg("items", params);
  let items;
  try {
    items = await read();
  } catch (e) {
    if (isCurrent()) view.replaceChildren(errorCard(e));
    return;
  }
  if (!isCurrent()) return;
  const input = h("input", { type: "search", placeholder: t("searchPlaceholder"), value: vaultQuery, autofocus: true });
  const list = h("div", { class: "card list" });
  const empty = h("div", { class: "card empty muted" }, t("noResults"));
  const cats = h("div", { class: "cats" });

  const draw = () => {
    const q = fold(vaultQuery);
    const match = (...fields) => !q || fields.some((f) => fold(f).includes(q));
    let rows = [];
    if (vaultKind === "logins") rows = items.logins.filter((l) => match(l.name, l.username, l.url)).slice(0, 100).map((l) => loginRow(l));
    if (vaultKind === "cards")
      rows = items.cards
        .filter((c) => match(c.name, c.cardholder, c.brand, c.last4))
        .map((c) =>
          h(
            "div",
            { class: "row", "data-key": c.id, title: t("fillHint"), onclick: () => fillOther("fillCard", c.id) },
            typeTile("card"),
            h("div", { class: "txt" }, h("div", { class: "t1" }, c.name || c.brand || t("card")), h("div", { class: "t2" }, [c.brand, c.last4 && `•••• ${c.last4}`, c.exp].filter(Boolean).join(" · "))),
            h(
              "div",
              { class: "acts" },
              iconBtn("copy", t("copyNumber"), async () => {
                try {
                  copy((await bg("card", { id: c.id })).number, t("cardNumber"));
                } catch (e) {
                  toast(errText(e));
                }
              }),
              iconBtn("fill", t("fill"), () => fillOther("fillCard", c.id)),
            ),
          ),
        );
    if (vaultKind === "identities")
      rows = items.identities
        .filter((i) => match(i.name, i.fullName, i.email))
        .map((i) =>
          h(
            "div",
            { class: "row", "data-key": i.id, title: t("fillHint"), onclick: () => fillOther("fillIdentity", i.id) },
            typeTile("identity"),
            h("div", { class: "txt" }, h("div", { class: "t1" }, i.name || i.fullName), h("div", { class: "t2" }, [i.fullName, i.email].filter(Boolean).join(" · "))),
            h("div", { class: "acts" }, i.email ? iconBtn("copy", t("copyEmail"), () => copy(i.email, t("email"))) : null, iconBtn("fill", t("fill"), () => fillOther("fillIdentity", i.id))),
          ),
        );
    list.replaceChildren(...rows);
    list.hidden = !rows.length;
    empty.hidden = !!rows.length;
    cats.replaceChildren(
      ...[
        ["logins", "login", t("kindLogins"), items.logins.length],
        ["cards", "card", t("kindCards"), items.cards.length],
        ["identities", "identity", t("kindIdentities"), items.identities.length],
      ].map(([k, type, label, n]) =>
        h("button", { class: `cat${vaultKind === k ? " active" : ""}`, "data-key": k, type: "button", onclick: () => ((vaultKind = k), redraw(draw)) }, typeTile(type, "sm"), h("span", { class: "name" }, label), h("span", { class: "n" }, n)),
      ),
    );
  };
  input.addEventListener("input", () => ((vaultQuery = input.value), draw()));
  view.replaceChildren(h("label", { class: "field", html: ICON.search }, input), cats, list, empty);
  draw();
  input.focus();
  onData = follower({
    version: vaultVersion,
    seen,
    shown: items,
    read: () => read({ auto: true }),
    draw(next) {
      if (!isCurrent()) return;
      items = next;
      redraw(draw);
    },
  });
}

async function fillOther(type, id) {
  try {
    const r = await bg(type, { tabId: tab.id, id });
    if (!r.filled) return toast(t("nothingToFill"));
    window.close();
  } catch (e) {
    toast(errText(e));
  }
}

// ----- Generator

async function addHistory(password) {
  const { history = [] } = await chrome.storage.session.get("history");
  await chrome.storage.session.set({ history: [{ password, at: Date.now() }, ...history].slice(0, 20) });
}

function colored(pw) {
  const out = h("div", { class: "gen-out" });
  for (const ch of pw) out.append(/\d/.test(ch) ? h("span", { class: "d" }, ch) : /[^a-zA-Z0-9]/.test(ch) ? h("span", { class: "s" }, ch) : ch);
  return out;
}

async function renderGenerator(view) {
  const isCurrent = drawing();
  const settings = await getSettings();
  if (!isCurrent()) return;
  let opts = settings.generator;
  let password = generate(opts);
  let saved = false;

  const out = h("div");
  const meter = h("div", { class: "meter" });
  const optsBox = h("div", { class: "card" });
  const historyBox = h("div", { class: "group" });

  const keep = async () => {
    if (!saved && password) {
      saved = true;
      await addHistory(password);
    }
  };

  const drawOutput = () => {
    out.replaceChildren(colored(password));
    const st = passwordStrength(password);
    meter.replaceChildren(
      h("div", { class: "bars" }, [0, 1, 2, 3].map((i) => h("span", { style: i < Math.max(1, st.score) ? `background:var(--s${st.score})` : "" }))),
      h("span", { class: "muted" }, `${t(`strength${st.score}`)} · ${t("bits", st.bits)}`),
    );
  };

  const regenerate = () => {
    password = generate(opts);
    saved = false;
    drawOutput();
  };

  const update = async (patch) => {
    opts = { ...opts, ...patch };
    if (!["upper", "lower", "digits", "symbols"].some((k) => opts[k])) opts.lower = true;
    await setSettings({ generator: opts });
    drawOptions();
    regenerate();
  };

  const toggle = (key, label, desc) =>
    h(
      "div",
      { class: "opt" },
      h("div", {}, h("div", { class: "lbl" }, label), desc ? h("div", { class: "muted" }, desc) : null),
      h("button", { class: "switch", type: "button", role: "switch", "aria-checked": String(!!opts[key]), "aria-label": label, onclick: () => update({ [key]: !opts[key] }) }),
    );

  const drawOptions = () => {
    const isPin = opts.mode === "pin";
    const lenKey = isPin ? "pinLength" : "length";
    const num = h("span", { class: "num" }, opts[lenKey]);
    const [min, max] = isPin ? [4, 12] : [8, 64];
    const range = h("input", { type: "range", min, max, value: opts[lenKey], "aria-label": t("genLength") });
    const drawRange = () => range.style.setProperty("--pos", `${((range.value - min) / (max - min)) * 100}%`);
    drawRange();
    range.addEventListener("input", () => {
      opts = { ...opts, [lenKey]: Number(range.value) };
      num.textContent = range.value;
      drawRange();
      regenerate();
    });
    range.addEventListener("change", () => setSettings({ generator: opts }));
    optsBox.replaceChildren(
      h(
        "div",
        { class: "opt" },
        h("div", { class: "lbl" }, t("genType")),
        h(
          "div",
          { class: "seg" },
          h("button", { type: "button", class: isPin ? "" : "active", onclick: () => update({ mode: "password" }) }, t("genPassword")),
          h("button", { type: "button", class: isPin ? "active" : "", onclick: () => update({ mode: "pin" }) }, t("genPin")),
        ),
      ),
      h("div", { class: "opt length" }, h("div", { class: "lbl" }, t("genLength")), num, range),
      ...(isPin
        ? []
        : [toggle("upper", "A–Z"), toggle("lower", "a–z"), toggle("digits", "0–9"), toggle("symbols", "!@#$%^&*"), toggle("avoidAmbiguous", t("genAvoid"), t("genAvoidDesc"))]),
    );
  };

  const drawHistory = async () => {
    const { history = [] } = await chrome.storage.session.get("history");
    if (!history.length) return historyBox.replaceChildren();
    historyBox.replaceChildren(
      h("div", { class: "section-title" }, t("genHistory"), iconBtn("trash", t("genHistoryClear"), async () => (await chrome.storage.session.set({ history: [] }), drawHistory()))),
      h(
        "div",
        { class: "card list" },
        history.map((x) =>
          h(
            "div",
            { class: "row plain" },
            h("div", { class: "txt" }, h("div", { class: "pw" }, x.password), h("div", { class: "t2" }, new Date(x.at).toLocaleTimeString(chrome.i18n.getUILanguage(), { hour: "2-digit", minute: "2-digit" }))),
            h("div", { class: "acts" }, iconBtn("copy", t("copy"), () => copy(x.password, t("password")))),
          ),
        ),
      ),
    );
  };

  const actions = h(
    "div",
    { class: "gen-actions" },
    h("button", { class: "btn", type: "button", html: ICON.refresh, onclick: regenerate }, t("genRegenerate")),
    h(
      "button",
      {
        class: "btn",
        type: "button",
        html: ICON.copy,
        onclick: async () => {
          await copy(password, t("password"));
          await keep();
          drawHistory();
        },
      },
      t("copy"),
    ),
    h(
      "button",
      {
        class: "btn primary",
        type: "button",
        html: ICON.fill,
        disabled: !siteHost(tab?.url || ""),
        onclick: async () => {
          try {
            const r = await bg("fillPassword", { tabId: tab.id, password });
            if (!r.filled) return toast(t("noPasswordField"));
            await navigator.clipboard.writeText(password).catch(() => {});
            await keep();
            window.close();
          } catch (e) {
            toast(errText(e));
          }
        },
      },
      t("fill"),
    ),
  );

  drawOptions();
  drawOutput();
  view.replaceChildren(h("div", { class: "card pad" }, out, meter, actions), optsBox, historyBox);
  drawHistory();
}

// ----- Settings

async function renderSettings(view) {
  const isCurrent = drawing();
  const settings = await getSettings();
  const shortcuts = await chrome.commands.getAll().catch(() => []);
  if (!isCurrent()) return;
  const row = (key, label, desc) =>
    h(
      "div",
      { class: "opt" },
      h("div", {}, h("div", { class: "lbl" }, label), h("div", { class: "muted" }, desc)),
      h("button", {
        class: "switch",
        type: "button",
        role: "switch",
        "aria-label": label,
        "aria-checked": String(settings[key]),
        onclick: async (e) => {
          settings[key] = !settings[key];
          e.currentTarget.setAttribute("aria-checked", String(settings[key]));
          await setSettings({ [key]: settings[key] });
        },
      }),
    );

  const neverBox = h("div");
  const drawNever = () => {
    neverBox.replaceChildren(
      settings.never.length
        ? h(
            "div",
            { class: "card list" },
            settings.never.map((host) =>
              h(
                "div",
                { class: "row plain" },
                siteTile(`https://${host}`, host),
                h("div", { class: "txt" }, h("div", { class: "t1" }, host)),
                iconBtn("trash", t("remove"), async () => {
                  settings.never = settings.never.filter((x) => x !== host);
                  await setSettings({ never: settings.never });
                  drawNever();
                }),
              ),
            ),
          )
        : h("div", { class: "card pad muted" }, t("neverEmpty")),
    );
  };
  drawNever();

  const { pairing } = data;
  const connection = () => [
    h("div", { class: "section-title" }, t("sectionConnection")),
    pairing
      ? h(
          "div",
          { class: "card list" },
          h(
            "div",
            { class: "row plain" },
            h("span", { class: "tile plain", html: ICON.plug }),
            h("div", { class: "txt" }, h("div", { class: "t1" }, pairing.name), h("div", { class: "t2" }, t("pairedSince", new Date(pairing.pairedAt).toLocaleDateString(chrome.i18n.getUILanguage())))),
            h(
              "button",
              {
                class: "btn danger",
                type: "button",
                onclick: async () => {
                  await bg("unpair");
                  toast(t("unpaired"));
                  current = "site";
                  await refresh();
                },
              },
              t("unpair"),
            ),
          ),
        )
      : h("div", { class: "card pad muted" }, t("stateUnpaired")),
    h("button", { class: "btn", type: "button", html: ICON.signIn, onclick: openSignIn }, t("chooseAccount")),
  ];

  const account = () => {
    const { email, server } = data.account;
    const select = h(
      "select",
      { "aria-label": t("autoLock"), onchange: () => setSettings({ autoLockMinutes: Number(select.value) }) },
      AUTO_LOCK_MINUTES.map((n) => h("option", { value: n, selected: n === settings.autoLockMinutes }, n ? t("minutes", n) : t("autoLockBrowser"))),
    );
    const broken = h("p", { class: "muted note" });
    onData = () => {
      broken.hidden = !data.account.broken;
      broken.textContent = t("brokenEntries", data.account.broken);
    };
    onData();
    return [
      h("div", { class: "section-title" }, t("sectionAccount")),
      h(
        "div",
        { class: "card list" },
        h(
          "div",
          { class: "row plain" },
          h("span", { class: "tile plain", html: ICON.user }),
          h("div", { class: "txt" }, h("div", { class: "t1" }, email), h("div", { class: "t2" }, server)),
          h("button", { class: "btn danger", type: "button", onclick: openSignOut }, t("signOut")),
        ),
      ),
      broken,
      h("p", { class: "muted note" }, t("switchToApp")),
      h("div", { class: "card" }, h("div", { class: "opt" }, h("div", {}, h("div", { class: "lbl" }, t("autoLock")), h("div", { class: "muted" }, t("autoLockDesc"))), select)),
    ];
  };

  const testResults = h("div", { class: "group" });
  const testBtn = h("button", { class: "btn", type: "button", html: ICON.flask }, t("testRun"));
  testBtn.onclick = async () => {
    testBtn.disabled = true;
    testResults.replaceChildren(spinner());
    try {
      const steps = await bg("selfTest", { tabId: tab?.id });
      const passed = steps.every((x) => x.ok);
      testResults.replaceChildren(
        h(
          "div",
          { class: "card checks" },
          steps.map((x) =>
            h(
              "div",
              { class: `check ${x.ok ? "ok" : "fail"}` },
              h("span", { class: "mark", html: x.ok ? ICON.check : ICON.x }),
              h("span", { class: "lbl" }, t(x.key)),
              h("span", { class: "muted" }, x.ok ? x.detail : errorText(x.detail)),
            ),
          ),
        ),
        h("p", { class: "muted" }, t(passed ? "testAllPassed" : "testSomeFailed")),
      );
    } catch (e) {
      testResults.replaceChildren(errorCard(e));
    }
    testBtn.disabled = false;
  };

  const shortcutRows = shortcuts.map((c) =>
    h("div", { class: "opt" }, h("div", { class: "lbl" }, c.name === "_execute_action" ? t("cmdOpen") : c.description), c.shortcut ? h("kbd", {}, c.shortcut) : h("span", { class: "muted" }, t("shortcutNotSet"))),
  );
  // Chrome-only page; Firefox manages shortcuts in about:addons, which extensions can't open.
  const editShortcuts = /Firefox\//.test(navigator.userAgent)
    ? null
    : h("button", { class: "btn", type: "button", onclick: () => chrome.tabs.create({ url: "chrome://extensions/shortcuts" }) }, t("shortcutEdit"));

  view.replaceChildren(
    h("div", { class: "page-title" }, iconBtn("back", t("back"), () => go(localStorage.getItem("tab") || "site")), t("settingsTitle")),
    ...(data.account ? account() : connection()),
    h("div", { class: "section-title" }, t("sectionTest")),
    testBtn,
    testResults,
    h("div", { class: "section-title" }, t("sectionAutofill")),
    h("div", { class: "card" }, row("inlineMenu", t("optInline"), t("optInlineDesc")), row("savePrompt", t("optSave"), t("optSaveDesc")), row("autoCopyTotp", t("optTotp"), t("optTotpDesc"))),
    h("div", { class: "section-title" }, t("sectionNever")),
    neverBox,
    shortcutRows.length ? h("div", { class: "section-title" }, t("sectionShortcuts")) : null,
    shortcutRows.length ? h("div", { class: "card" }, shortcutRows) : null,
    shortcutRows.length ? editShortcuts : null,
  );
}

// ---------------------------------------------------------------------------

async function init() {
  $("brand-mark").innerHTML = ICON.logo;
  const open = $("btn-open");
  open.innerHTML = ICON.external;
  open.title = t("openKeyra");
  open.onclick = () => bg("show").catch((e) => toast(errText(e)));
  const gear = $("btn-settings");
  gear.innerHTML = ICON.settings;
  gear.title = t("settingsTitle");
  gear.onclick = () => go(current === "settings" ? localStorage.getItem("tab") || "site" : "settings");
  document.documentElement.lang = chrome.i18n.getUILanguage();
  updateFooter = renderFooter($("footer"), { sync: () => syncNow(), lock: () => act("lock"), relogin: openSignIn, signOut: openSignOut });

  [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  await refresh();

  // What the background doesn't hear of otherwise, such as typing in the search, is activity too.
  const reportActivity = throttled(ACTIVITY_MS, () => void bg("activity").catch(() => {}));
  for (const type of ["input", "click"]) {
    document.addEventListener(type, (e) => e.isTrusted && data.account && data.state === "unlocked" && reportActivity(), true);
  }

  // One question at a time: the app may take seconds to answer that it is closed.
  for (;;) {
    await new Promise((r) => setTimeout(r, POLL_MS));
    await refresh();
  }
}

init();
