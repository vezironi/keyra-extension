// What the popup's views are built from.
import { siteHost } from "../lib/domain.js";
import { errorText } from "../lib/keyra.js";

export const t = (key, ...subs) => chrome.i18n.getMessage(key, subs.map(String)) || key;

// The app's mark (Logo.tsx) and the Lucide icons it uses (lucide.dev, ISC license).
export const ICON = {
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
  eye: s('<path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0"/><circle cx="12" cy="12" r="3"/>'),
  eyeOff: s('<path d="M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.747 10.747 0 0 1-1.444 2.49"/><path d="M14.084 14.158a3 3 0 0 1-4.242-4.242"/><path d="M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143"/><path d="m2 2 20 20"/>'),
  signIn: s('<path d="m10 17 5-5-5-5"/><path d="M15 12H3"/><path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/>'),
  signOut: s('<path d="m16 17 5-5-5-5"/><path d="M21 12H9"/><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/>'),
  relogin: s('<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/>'),
  lock: s('<rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>'),
  app: s('<rect width="20" height="14" x="2" y="3" rx="2"/><line x1="8" x2="16" y1="21" y2="21"/><line x1="12" x2="12" y1="17" y2="21"/>'),
  chevron: s('<path d="m6 9 6 6 6-6"/>'),
};

function s(paths) {
  return `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`;
}

/** Small DOM builder; strings become text nodes, so vault data is never parsed as HTML. */
export function h(tag, props = {}, ...children) {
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

export const $ = (id) => document.getElementById(id);

export async function bg(type, params = {}) {
  const res = await chrome.runtime.sendMessage({ type, ...params });
  if (!res?.ok) throw new Error(res?.error || "unknown");
  return res.result;
}

export const errText = (e) => errorText(e.message);

let toastTimer;
export function toast(text) {
  const el = $("toast");
  el.textContent = text;
  el.classList.add("on");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("on"), 1800);
}

export async function copy(text, label) {
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    toast(t("copied", label));
  } catch {
    toast(t("err_unknown"));
  }
}

export function iconBtn(icon, title, onclick) {
  return h("button", { class: "icon-btn", type: "button", title, "aria-label": title, html: ICON[icon], onclick: (e) => (e.stopPropagation(), onclick(e)) });
}

// Category and letter colors of keyra-app/src/components/visuals.tsx.
const TYPE_COLOR = { login: "#2f6fe0", card: "#3fa35b", identity: "#9b55d6" };
const TILE_COLORS = ["#2e8bc6", "#5e5d63", "#fd933f", "#646f85", "#2944af", "#f38c4a", "#9761ed", "#2d3037", "#5085ef", "#e05692", "#f4aa3f", "#686fe3", "#3fa35b", "#e5484d"];

export function typeTile(type, size = "") {
  return h("span", { class: `tile ${size}`, style: `--tile:${TYPE_COLOR[type]}`, html: ICON[type] });
}

/** The first letter as a reader sees it: an emoji or a flag is several code units. */
export function firstLetter(name) {
  const text = name.trim();
  const first = Intl.Segmenter ? [...new Intl.Segmenter().segment(text)][0]?.segment : [...text][0]; // Firefox 125+
  return (first ?? "?").toLocaleUpperCase();
}

/** The first letter on a color picked by name, so an item looks the same here and in the app. */
export function letterTile(name) {
  let hash = 0;
  for (const ch of name.toLowerCase()) hash = (hash * 31 + ch.codePointAt(0)) >>> 0;
  return h("span", { class: "tile", style: `--tile:${TILE_COLORS[hash % TILE_COLORS.length]}` }, firstLetter(name));
}

// Chrome's local favicon cache ("favicon" permission), so vault sites are never sent to a third
// party. Firefox has no such API: the request fails there and the letter is shown.
const iconUrl = (pageUrl) => `${chrome.runtime.getURL("/_favicon/")}?pageUrl=${encodeURIComponent(pageUrl)}&size=32`;

async function iconBytes(pageUrl) {
  const res = await fetch(iconUrl(pageUrl));
  if (!res.ok) throw new Error("no icon");
  return String(new Uint8Array(await res.arrayBuffer()));
}

/** What the browser answers for a site it has no icon of; ".invalid" never exists (RFC 2606). */
let genericIcon = null;
/** Page address -> whether the browser has an icon of it; a promise until that is known. */
const hasIcon = new Map();

function checkIcon(pageUrl) {
  if (!hasIcon.has(pageUrl)) {
    genericIcon ??= iconBytes("https://keyra.invalid/");
    const known = Promise.all([iconBytes(pageUrl), genericIcon]).then(
      ([icon, generic]) => icon !== generic,
      () => false,
    );
    hasIcon.set(pageUrl, known);
    known.then((has) => hasIcon.set(pageUrl, has));
  }
  return hasIcon.get(pageUrl);
}

export function siteTile(url, name) {
  const host = siteHost(url);
  const letter = () => letterTile(name || host || "?");
  if (!host || host.includes(":")) return letter();
  const pageUrl = /^https?:\/\//i.test(url) ? url : `https://${host}/`;
  const box = h("span", { class: "tile plain" });
  const show = (has) => {
    if (!has) return box.replaceWith(letter());
    const img = h("img", { src: iconUrl(pageUrl), alt: "" });
    img.onerror = () => box.replaceWith(letter());
    box.append(img);
  };
  const has = checkIcon(pageUrl);
  if (has === false) return letter();
  if (has === true) show(true);
  else has.then(show);
  return box;
}

/** Calls `fn` at most once per `ms`. */
export function throttled(ms, fn, now = Date.now) {
  let last = -Infinity;
  return () => {
    if (now() - last < ms) return;
    last = now();
    fn();
  };
}

/**
 * Keeps a list in step with the vault. The function it gives is called with every new state: it
 * reads again when `version()` moved on from `seen`, the version before `shown` was read, and
 * draws only when the answer differs. A failed read is tried again the next time.
 */
export function follower({ version, seen, shown, read, draw }) {
  let last = JSON.stringify(shown);
  let reading = false;
  return async () => {
    const due = version();
    if (reading || due === seen) return;
    reading = true;
    let next;
    try {
      next = await read();
    } catch {
      return;
    } finally {
      reading = false;
    }
    seen = due;
    const text = JSON.stringify(next);
    if (text === last) return;
    last = text;
    draw(next);
  };
}

/** A full-view screen: the mark, a title, a line of text, then the controls. */
export function screen({ title, body, back }, ...children) {
  return h(
    "div",
    { class: "screen" },
    h("div", { class: "screen-top" }, h("span", { class: "logo", html: ICON.logo }), back && h("button", { class: "btn", type: "button", html: ICON.back, onclick: back }, t("back"))),
    h("h2", {}, title),
    h("p", { class: "lead" }, body),
    children,
  );
}

export function emptyCard(icon, title, body) {
  return h("div", { class: "card empty" }, h("span", { class: "glyph", html: ICON[icon] }), h("h2", {}, title), h("p", { class: "muted" }, body));
}

export function errorCard(e) {
  return h("div", { class: "card pad" }, h("p", { class: "error" }, errText(e)));
}

export function spinner() {
  return h("div", { class: "waiting" }, h("span", { class: "spin" }));
}
