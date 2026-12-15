// Just enough of a page to run the real src/content.js: elements, focus, and events that say
// whether the user or a script caused them. Layout, native behavior (Enter submitting a form,
// a button's click) and the browser's own pointer events are not imitated: they are checked in
// a real browser.
import { readFileSync } from "node:fs";

const SCRIPT = readFileSync(new URL("../src/content.js", import.meta.url), "utf8");

/** "tag", ".class", "*" and `tag[name="value"]`, separated by commas. */
function matches(el, selector) {
  return selector.split(",").some((part) => {
    const [, tag, cls, attr, value] = part.trim().match(/^([\w-]+|\*)?(?:\.([\w-]+))?(?:\[([\w-]+)="([^"]*)"\])?$/);
    return (!tag || tag === "*" || el.tagName === tag.toUpperCase()) && (!cls || el.className.split(" ").includes(cls)) && (!attr || el.getAttribute(attr) === value);
  });
}

/** A NodeList is not an array. */
class FakeList {
  constructor(items) { Object.assign(this, items, { length: items.length }); }
  forEach(fn) { [...this].forEach(fn); }
  *[Symbol.iterator]() { for (let i = 0; i < this.length; i++) yield this[i]; }
}

class FakeElement {
  children = [];
  parentNode = null;
  listeners = [];
  attributes = {};
  className = "";
  style = {};
  box = { left: 20, top: 20, width: 200, height: 30 };
  shadowRoot = null;
  #text = "";

  constructor(page, tag, attributes = {}) {
    this.page = page;
    this.tagName = this.nodeName = tag.toUpperCase();
    Object.assign(this.attributes, attributes);
  }

  getAttribute(name) { return this.attributes[name] ?? null; }
  setAttribute(name, value) { this.attributes[name] = value; }
  append(...nodes) {
    for (const n of nodes) {
      n.remove();
      n.parentNode = this;
      this.children.push(n);
    }
  }
  appendChild(node) { this.append(node); }
  remove() {
    const siblings = this.parentNode?.children;
    siblings?.splice(siblings.indexOf(this), 1);
    this.parentNode = null;
  }
  replaceChildren(...nodes) {
    for (const c of [...this.children]) c.remove();
    this.append(...nodes);
  }
  get textContent() { return this.#text + this.children.map((c) => c.textContent).join(""); }
  set textContent(text) { this.replaceChildren(); this.#text = text; }
  set innerHTML(_) {} // content.js sets its own icons with it
  get classList() {
    const has = (c) => this.className.split(" ").includes(c);
    return {
      contains: has,
      toggle: (c, on = !has(c)) => { this.className = [...this.className.split(" ").filter((x) => x && x !== c), ...(on ? [c] : [])].join(" "); },
      add: (c) => this.classList.toggle(c, true),
      remove: (c) => this.classList.toggle(c, false),
    };
  }
  all(selector) { return this.children.flatMap((c) => [...(matches(c, selector) ? [c] : []), ...c.all(selector)]); }
  querySelectorAll(selector) { return new FakeList(this.all(selector)); }
  querySelector(selector) { return this.all(selector)[0] ?? null; }
  closest(selector) { return matches(this, selector) ? this : this.parentNode?.closest?.(selector) ?? null; }
  get form() { return this.closest("form"); }
  getRootNode() { return this.parentNode?.getRootNode() ?? this; }
  /** Where an event goes next: a shadow root leads to its host. */
  get up() { return this.parentNode ?? this.host ?? null; }
  get isConnected() { return this === this.page.document || !!this.up?.isConnected; }
  attachShadow() {
    this.closedRoot = new FakeElement(this.page, "#shadow-root");
    this.closedRoot.host = this;
    return this.closedRoot;
  }
  compareDocumentPosition(other) {
    const all = this.page.document.all("*");
    return all.indexOf(other) > all.indexOf(this) ? 4 : 2;
  }
  getBoundingClientRect() {
    for (let e = this; e; e = e.up) if (e.style.display === "none") return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 };
    const px = (name) => (this.style[name] ? parseFloat(this.style[name]) : this.box[name]);
    const [left, top, width, height] = ["left", "top", "width", "height"].map(px);
    return { left, top, width, height, right: left + width, bottom: top + height };
  }
  get offsetHeight() { return this.getBoundingClientRect().height; }
  focus() {
    const { document } = this.page;
    if (document.activeElement === this) return;
    document.activeElement = this;
    this.page.fire(this, "focusin");
  }
  addEventListener(type, fn, options) { this.listeners.push({ type, fn, capture: options === true || options?.capture === true }); }
  /** What a script can do: the event is never trusted. */
  dispatchEvent(event) { this.page.fire(this, event.type, { ...event.init, isTrusted: false }); }
}

class FakeInput extends FakeElement {
  #value = "";
  get value() { return this.#value; }
  set value(v) { this.#value = v; }
  get type() { return this.getAttribute("type") ?? "text"; }
}
class FakeSelect extends FakeElement {
  get value() { return ""; }
  set value(_) {}
}
class FakeForm extends FakeElement {}
class FakeEvent {
  constructor(type, init) { Object.assign(this, { type, init }); }
}

/**
 * A sign-in page with content.js running. `answer(msg)` is the background; what it was sent is
 * in `sent`. `fire(target, type, init)` is the user or the browser unless init.isTrusted is false.
 */
export async function openPage(answer) {
  const sent = [];
  let receive;
  const page = {};
  page.fire = (target, type, init = {}) => {
    const path = [];
    for (let e = target; e; e = e.up) path.push(e);
    path.push(page.window);
    const event = {
      type, isTrusted: true, defaultPrevented: false, stopped: false, ...init, target,
      preventDefault() { this.defaultPrevented = true; },
      stopPropagation() { this.stopped = true; },
      // Outside a closed shadow root the path starts at its host.
      composedPath() { return path.slice(Math.max(0, ...path.map((e, i) => (e.host && i < path.indexOf(this.at) ? i + 1 : 0)))); },
    };
    for (const capture of [true, false]) {
      for (const el of capture ? [...path].reverse() : path) {
        event.at = el;
        for (const l of [...el.listeners]) if (!event.stopped && l.type === type && l.capture === capture) l.fn(event);
      }
    }
    return event;
  };
  const document = (page.document = new FakeElement(page, "#document"));
  const window = (page.window = new FakeElement(page, "#window"));
  window.top = window;
  document.createElement = (tag) => new FakeElement(page, tag);
  document.createTextNode = (text) => Object.assign(new FakeElement(page, "#text"), { textContent: text });
  document.documentElement = new FakeElement(page, "html");
  document.append(document.documentElement);

  const form = new FakeForm(page, "form");
  const user = new FakeInput(page, "input", { name: "user", autocomplete: "username" });
  const password = new FakeInput(page, "input", { name: "pw", type: "password", autocomplete: "current-password" });
  const button = new FakeElement(page, "button", { type: "submit" });
  form.append(user, password, button);
  document.documentElement.append(form);
  document.activeElement = document.documentElement;

  const chrome = {
    i18n: { getMessage: (key) => key },
    runtime: {
      sendMessage: (msg, reply) => {
        sent.push(msg);
        Promise.resolve(answer(msg)).then((result) => reply({ ok: true, result }));
      },
      onMessage: { addListener: (fn) => { receive = fn; } },
    },
  };
  const globals = {
    window, document, chrome, navigator: {}, innerWidth: 1000, innerHeight: 800,
    Element: FakeElement, HTMLInputElement: FakeInput, HTMLSelectElement: FakeSelect, HTMLFormElement: FakeForm,
    Node: { DOCUMENT_POSITION_FOLLOWING: 4 }, Event: FakeEvent, InputEvent: FakeEvent, KeyboardEvent: FakeEvent,
    getComputedStyle: () => ({ visibility: "visible", display: "block", opacity: "1" }),
    requestAnimationFrame: (fn) => setImmediate(fn),
    setTimeout: (fn, ms) => setTimeout(fn, ms).unref(),
  };
  new Function(...Object.keys(globals), SCRIPT)(...Object.values(globals));
  page.settled = () => new Promise((r) => setTimeout(r, 5));
  await page.settled();
  const ui = (selector) => document.querySelector("keyra-ui")?.closedRoot.all(selector) ?? [];
  return Object.assign(page, {
    form, user, password, button, sent, ui,
    count: (type) => sent.filter((m) => m.type === type).length,
    key: (target, key, init) => page.fire(target, "keydown", { key, ...init }),
    message: (msg) => receive(msg, {}, () => {}),
    menuOpen: () => ui(".menu").some((m) => m.style.display === "flex"),
    highlighted: () => ui(".item").findIndex((b) => b.classList.contains("active")),
  });
}
