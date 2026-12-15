import { generate, passwordStrength } from "../lib/generator.js";
import { getSettings, setSettings } from "../lib/settings.js";
import { siteHost } from "../lib/domain.js";

const t = (key, ...subs) => chrome.i18n.getMessage(key, subs.map(String)) || key;

// The app's mark (Logo.tsx) and the Lucide icons it uses (lucide.dev, ISC license).
const ICON = {
  logo: '<svg viewBox="5 5.75 90 90" fill="none" aria-hidden="true"><path d="M32,46 V31 A18,18 0 0 1 68,31 V46" stroke="currentColor" stroke-width="11"/><path fill="currentColor" fill-rule="evenodd" d="M36,40 H64 A20,20 0 0 1 84,60 V74 A20,20 0 0 1 64,94 H36 A20,20 0 0 1 16,74 V60 A20,20 0 0 1 36,40 Z M35,66 a5.5,9 0 1 0 11,0 a5.5,9 0 1 0 -11,0 Z M54,66 a5.5,9 0 1 0 11,0 a5.5,9 0 1 0 -11,0 Z"/></svg>',
  settings: s('<path d="M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915"/><circle cx="12" cy="12" r="3"/>'),
  external: s('<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>'),
  user: s('<path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>'),
  key: s('<path d="M2.586 17.414A2 2 0 0 0 2 18.828V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.172a2 2 0 0 0 1.414-.586l.814-.814a6.5 6.5 0 1 0-4-4z"/><circle cx="16.5" cy="7.5" r=".5" fill="currentColor"/>'),
  timer: s('<line x1="10" x2="14" y1="2" y2="2"/><line x1="12" x2="15" y1="14" y2="11"/><circle cx="12" cy="14" r="8"/>'),
  fill: s('<path d="M5 12h14"/><path d="m12 5 7 7-7 7"/>'),
  copy: s('<rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>'),
  refresh: s('<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>'),
  search: s('<path d="m21 21-4.34-4.34"/><circle cx="11" cy="11" r="8"/>'),
  plug: s('<path d="M12 22v-5"/><path d="M15 8V2"/><path d="M17 8a1 1 0 0 1 1 1v4a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V9a1 1 0 0 1 1-1z"/><path d="M9 8V2"/>'),
  login: s('<circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/>'),
  card: s('<rect width="20" height="14" x="2" y="5" rx="2"/><line x1="2" x2="22" y1="10" y2="10"/><path d="M6 14h2"/>'),
  identity: s('<path d="M13 19a4 4 0 00-8 0"/><path d="M16 10h2"/><path d="M16 14h2"/><circle cx="9" cy="12" r="3"/><rect x="2" y="5" width="20" height="14" rx="2"/>'),
  back: s('<path d="m15 18-6-6 6-6"/>'),
  trash: s('<path d="M10 11v6"/><path d="M14 11v6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M3 6h18"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>'),
  flask: s('<path d="M14 2v6a2 2 0 0 0 .245.96l5.51 10.08A2 2 0 0 1 18 22H6a2 2 0 0 1-1.755-2.96l5.51-10.08A2 2 0 0 0 10 8V2"/><path d="M6.453 15h11.094"/><path d="M8.5 2h7"/>'),
  star: s('<path d="M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.123 2.123 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.123 2.123 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.122 2.122 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.122 2.122 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.122 2.122 0 0 0 1.597-1.16z"/>'),
  check: s('<path d="M20 6 9 17l-5-5"/>'),
  x: s('<path d="M18 6 6 18"/><path d="m6 6 12 12"/>'),
};

function s(paths) {
  return `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`;
}

/** Small DOM builder; strings become text nodes, so vault data is never parsed as HTML. */
function h(tag, props = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === "class") e.className = v;
    else if (k === "html") e.innerHTML = v;
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children.flat()) if (c !== null && c !== undefined && c !== false) e.append(c instanceof Node ? c : document.createTextNode(String(c)));
  return e;
}

const $ = (id) => document.getElementById(id);

async function bg(type, params = {}) {
  const res = await chrome.runtime.sendMessage({ type, ...params });
  if (!res?.ok) throw new Error(res?.error || "unknown");
  return res.result;
}

const errText = (e) => t(`err_${e.message}`) || t("err_unknown");

let toastTimer;
function toast(text) {
  const el = $("toast");
  el.textContent = text;
  el.classList.add("on");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("on"), 1800);
}

async function copy(text, label) {
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    toast(t("copied", label));
  } catch {
    toast(t("err_unknown"));
  }
}

function iconBtn(icon, title, onclick) {
  return h("button", { class: "icon-btn", type: "button", title, "aria-label": title, html: ICON[icon], onclick: (e) => (e.stopPropagation(), onclick(e)) });
}

// Category and letter colors of keyra-app/src/components/visuals.tsx.
const TYPE_COLOR = { login: "#2f6fe0", card: "#3fa35b", identity: "#9b55d6" };
const TILE_COLORS = ["#2e8bc6", "#5e5d63", "#fd933f", "#646f85", "#2944af", "#f38c4a", "#9761ed", "#2d3037", "#5085ef", "#e05692", "#f4aa3f", "#686fe3", "#3fa35b", "#e5484d"];

function typeTile(type, size = "") {
  return h("span", { class: `tile ${size}`, style: `--tile:${TYPE_COLOR[type]}`, html: ICON[type] });
}

/** The first letter on a color picked by name, so an item looks the same here and in the app. */
function letterTile(name) {
  let hash = 0;
  for (const ch of name.toLowerCase()) hash = (hash * 31 + ch.codePointAt(0)) >>> 0;
  return h("span", { class: "tile", style: `--tile:${TILE_COLORS[hash % TILE_COLORS.length]}` }, (name.trim()[0] ?? "?").toLocaleUpperCase());
}

function siteTile(url, name) {
  const host = siteHost(url);
  const letter = () => letterTile(name || host || "?");
  if (!host || host.includes(":")) return letter();
  // Chrome's local favicon cache ("favicon" permission), so vault sites are never sent to a third party.
  // Firefox has no such API; the request fails there and the letter fallback is shown.
  const pageUrl = /^https?:\/\//i.test(url) ? url : `https://${host}/`;
  const src = `${chrome.runtime.getURL("/_favicon/")}?pageUrl=${encodeURIComponent(pageUrl)}&size=32`;
  const img = h("img", { src, alt: "" });
  const box = h("span", { class: "tile plain" }, img);
  img.onerror = () => box.replaceWith(letter());
  return box;
}

/** A full-view screen: the mark, a title, a line of text, then the controls. */
function screen(title, body, ...children) {
  return h("div", { class: "screen" }, h("span", { class: "logo", html: ICON.logo }), h("h2", {}, title), h("p", { class: "lead" }, body), children);
}

function emptyCard(icon, title, body) {
  return h("div", { class: "card empty" }, h("span", { class: "glyph", html: ICON[icon] }), h("h2", {}, title), h("p", { class: "muted" }, body));
}

function errorCard(e) {
  return h("div", { class: "card pad" }, h("p", { class: "error" }, errText(e)));
}

function spinner() {
  return h("div", { class: "waiting" }, h("span", { class: "spin" }));
}

// ---------------------------------------------------------------------------
// State

let tab = null;
let state = "loading";
let pairing = null;
let pairingCode = null;
let current = localStorage.getItem("tab") || "site";
let poll = null;

async function refreshState() {
  try {
    const r = await bg("state");
    // The choice and sign-in screens are not here yet: offer pairing, as before.
    state = r.state === "choose" ? "unpaired" : r.state;
    if (state === "unlocked" && r.mode === "account") bg("sync", { auto: true }).catch(() => {});
    pairing = r.pairing;
    pairingCode = r.pairingCode;
  } catch {
    state = "offline";
  }
  renderHeader();
}

function renderHeader() {
  const status = $("status");
  status.className = `status ${state}`;
  status.textContent = { unlocked: t("stateUnlocked"), locked: t("stateLocked"), offline: t("stateOffline"), unpaired: t("stateUnpaired"), loading: "…" }[state];
  $("btn-open").hidden = state === "unpaired";
  const badge = $("test-badge");
  badge.hidden = !pairing?.test;
  badge.textContent = t("testBadge");
}

function setPolling(on) {
  clearInterval(poll);
  poll = null;
  if (!on) return;
  poll = setInterval(async () => {
    const before = state;
    await refreshState();
    if (state !== before || (state === "unpaired" && !pairingCode)) render();
  }, 1500);
}

// ---------------------------------------------------------------------------
// Rendering

function renderTabs() {
  const tabs = $("tabs");
  tabs.hidden = current === "settings";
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

function go(view) {
  current = view;
  if (view !== "settings") localStorage.setItem("tab", view);
  render();
}

async function render() {
  renderTabs();
  const view = $("view");
  setPolling(false);
  if (current === "generator") return renderGenerator(view);
  if (current === "settings") return renderSettings(view);
  if (state !== "unlocked") return renderStatePanel(view);
  if (current === "vault") return renderVault(view);
  return renderSite(view);
}

function renderStatePanel(view) {
  if (state === "unpaired") {
    if (pairingCode) {
      setPolling(true);
      view.replaceChildren(
        screen(
          t("pairWaitTitle"),
          t("pairWaitBody"),
          h("div", { class: "card pad" }, h("div", { class: "code" }, pairingCode), h("div", { class: "waiting muted" }, h("span", { class: "spin" }), t("pairWaiting"))),
        ),
      );
      return;
    }
    const btn = h("button", { class: "btn primary", type: "button", html: ICON.plug }, t("pairButton"));
    const testBtn = h("button", { class: "btn", type: "button", html: ICON.flask }, t("pairTestButton"));
    const error = h("p", { class: "error" });
    const start = async (test) => {
      btn.disabled = testBtn.disabled = true;
      error.textContent = "";
      const pairingPromise = bg("pair", { test });
      // Show the code as soon as the background has made it.
      setTimeout(async () => {
        await refreshState();
        if (pairingCode) render();
      }, 250);
      try {
        await pairingPromise;
        await refreshState();
        toast(t("pairDone"));
        render();
      } catch (e) {
        await refreshState();
        render();
        const msg = $("view").querySelector(".screen .error");
        if (msg) msg.textContent = errText(e);
      }
    };
    btn.onclick = () => start(false);
    testBtn.onclick = () => start(true);
    view.replaceChildren(
      screen(
        t("pairTitle"),
        t("pairBody"),
        h("div", { class: "card pad" }, h("ol", { class: "steps" }, h("li", {}, t("pairStep1")), h("li", {}, t("pairStep2")), h("li", {}, t("pairStep3"))), error, btn),
        h("div", { class: "test-box" }, testBtn, h("p", { class: "muted" }, t("pairTestBody"))),
      ),
    );
    return;
  }

  if (state === "locked") {
    setPolling(true);
    view.replaceChildren(
      screen(
        t("lockedTitle"),
        t("lockedBody"),
        h("div", { class: "card pad" }, h("button", { class: "btn primary", type: "button", html: ICON.external, onclick: () => bg("show").catch(() => {}) }, t("openKeyra"))),
      ),
    );
    return;
  }

  setPolling(true);
  view.replaceChildren(
    screen(
      t("offlineTitle"),
      t("offlineBody"),
      h(
        "div",
        { class: "card pad" },
        h("ol", { class: "steps" }, h("li", {}, t("offlineStep1")), h("li", {}, t("offlineStep2"))),
        h("button", { class: "btn", type: "button", html: ICON.refresh, onclick: async () => (await refreshState(), render()) }, t("retry")),
      ),
    ),
  );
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
    iconBtn("external", t("openInKeyra"), () => bg("open", { id: l.id }).catch((e) => toast(errText(e)))),
  );
  return h(
    "div",
    { class: "row", title: fill ? t("fillHint") : "", onclick: () => (fill ? fillLogin(l) : copy(l.username, t("username"))) },
    siteTile(l.url, l.name),
    h("div", { class: "txt" }, h("div", { class: "t1" }, l.name || siteHost(l.url)), h("div", { class: "t2" }, l.username || t("noUsername"))),
    l.favorite ? h("span", { class: "star", html: ICON.star }) : null,
    acts,
  );
}

async function renderSite(view) {
  const host = siteHost(tab?.url || "");
  view.replaceChildren(spinner());
  if (!host) {
    view.replaceChildren(emptyCard("login", t("notWebTitle"), t("notWebBody")));
    return;
  }
  let logins = [];
  try {
    logins = await bg("tabLogins", { tabId: tab.id });
  } catch (e) {
    view.replaceChildren(errorCard(e));
    return;
  }
  const head = h("div", { class: "card list" }, h("div", { class: "row plain" }, siteTile(tab.url, host), h("div", { class: "txt" }, h("div", { class: "t1" }, host), h("div", { class: "t2" }, t("loginsCount", logins.length)))));
  if (!logins.length) {
    view.replaceChildren(head, emptyCard("key", t("noLoginsTitle"), t("noLoginsBody")));
    return;
  }
  view.replaceChildren(head, h("div", { class: "section-title" }, t("sectionLogins")), h("div", { class: "card list" }, logins.map((l) => loginRow(l))));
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
  view.replaceChildren(spinner());
  let items;
  try {
    items = await bg("items");
  } catch (e) {
    view.replaceChildren(errorCard(e));
    return;
  }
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
            { class: "row", title: t("fillHint"), onclick: () => fillOther("fillCard", c.id) },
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
            { class: "row", title: t("fillHint"), onclick: () => fillOther("fillIdentity", i.id) },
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
        h("button", { class: `cat${vaultKind === k ? " active" : ""}`, type: "button", onclick: () => ((vaultKind = k), draw()) }, typeTile(type, "sm"), h("span", { class: "name" }, label), h("span", { class: "n" }, n)),
      ),
    );
  };
  input.addEventListener("input", () => ((vaultQuery = input.value), draw()));
  view.replaceChildren(h("label", { class: "field", html: ICON.search }, input), cats, list, empty);
  draw();
  input.focus();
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
  const settings = await getSettings();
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
  const settings = await getSettings();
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

  const connection = pairing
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
                await refreshState();
                toast(t("unpaired"));
                go("site");
              },
            },
            t("unpair"),
          ),
        ),
      )
    : h("div", { class: "card pad muted" }, t("stateUnpaired"));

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
              h("span", { class: "muted" }, x.ok ? x.detail : t(`err_${x.detail}`) || x.detail),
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

  const shortcuts = await chrome.commands.getAll().catch(() => []);
  const shortcutRows = shortcuts.map((c) =>
    h("div", { class: "opt" }, h("div", { class: "lbl" }, c.name === "_execute_action" ? t("cmdOpen") : c.description), c.shortcut ? h("kbd", {}, c.shortcut) : h("span", { class: "muted" }, t("shortcutNotSet"))),
  );
  // Chrome-only page; Firefox manages shortcuts in about:addons, which extensions can't open.
  const editShortcuts = /Firefox\//.test(navigator.userAgent)
    ? null
    : h("button", { class: "btn", type: "button", onclick: () => chrome.tabs.create({ url: "chrome://extensions/shortcuts" }) }, t("shortcutEdit"));

  view.replaceChildren(
    h("div", { class: "page-title" }, iconBtn("back", t("back"), () => go(localStorage.getItem("tab") || "site")), t("settingsTitle")),
    h("div", { class: "section-title" }, t("sectionConnection")),
    connection,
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

  [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  renderHeader();
  await refreshState();
  render();
}

init();
