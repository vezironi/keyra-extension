// The parts of the extension API the background uses, in memory. `chrome.storage` keeps its
// data across module reloads, so importing a module again acts as a worker restart.
const copy = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

class Area {
  data = {};
  /** Hooks `(op, argument)` awaited before and after an operation is applied. */
  before = null;
  after = null;

  constructor(name, changed) {
    this.name = name;
    this.changed = changed;
  }

  async #run(op, arg, apply) {
    if (this.before) await this.before(op, arg);
    const result = apply();
    await null;
    if (this.after) await this.after(op, arg);
    return result;
  }

  get(keys) {
    return this.#run("get", keys, () => {
      const wanted = keys == null ? Object.keys(this.data) : [keys].flat();
      return copy(Object.fromEntries(wanted.filter((k) => k in this.data).map((k) => [k, this.data[k]])));
    });
  }

  set(values) {
    const next = copy(values);
    return this.#run("set", next, () => {
      const changes = {};
      for (const [k, newValue] of Object.entries(next)) {
        changes[k] = { oldValue: copy(this.data[k]), newValue: copy(newValue) };
        this.data[k] = newValue;
      }
      this.changed.emit(changes, this.name);
    });
  }

  remove(keys) {
    return this.#run("remove", keys, () => {
      const changes = {};
      for (const k of [keys].flat()) {
        if (k in this.data) changes[k] = { oldValue: copy(this.data[k]) };
        delete this.data[k];
      }
      if (Object.keys(changes).length) this.changed.emit(changes, this.name);
    });
  }

  async setAccessLevel({ accessLevel }) {
    this.accessLevel = accessLevel;
  }
}

function event() {
  const listeners = [];
  return { addListener: (fn) => listeners.push(fn), emit: (...args) => listeners.map((fn) => fn(...args)) };
}

export function installChrome() {
  const id = "keyra-test";
  const origin = `chrome-extension://${id}/`;
  const onChanged = event();
  const alarms = new Map();
  /** Like the storage hooks, for alarms. */
  const alarmHooks = { before: null, after: null };
  const alarmStep = (op, apply) => async (name, info) => {
    if (alarmHooks.before) await alarmHooks.before(op, name);
    const result = apply(name, info);
    if (alarmHooks.after) await alarmHooks.after(op, name);
    return result;
  };
  const tabs = new Map();
  const log = { badges: new Map(), tabMessages: [], opened: [], popups: 0 };
  const chrome = {
    storage: { local: new Area("local", onChanged), session: new Area("session", onChanged), onChanged },
    alarms: {
      create: alarmStep("create", (name, info) => void alarms.set(name, info)),
      clear: alarmStep("clear", (name) => alarms.delete(name)),
      get: alarmStep("get", (name) => alarms.has(name) ? { name, scheduledTime: alarms.get(name).when } : undefined),
      onAlarm: event(),
    },
    runtime: { id, getURL: (path) => origin + path.replace(/^\//, ""), onMessage: event(), onInstalled: event() },
    i18n: { getMessage: (key) => key },
    tabs: {
      get: async (tabId) => tabs.get(tabId),
      query: async () => [...tabs.values()],
      create: async (info) => void log.opened.push(info.url),
      sendMessage: async (tabId, msg) => {
        log.tabMessages.push({ tabId, msg });
        return { filled: true };
      },
      onActivated: event(),
      onUpdated: event(),
      onRemoved: event(),
    },
    action: {
      setBadgeText: async ({ tabId, text }) => void log.badges.set(tabId, text),
      setBadgeBackgroundColor: async () => {},
      openPopup: async () => void log.popups++,
    },
    webNavigation: { getAllFrames: async () => [] },
    commands: { onCommand: event() },
    contextMenus: { removeAll: () => {}, create: () => {}, onClicked: event() },
  };
  globalThis.chrome = chrome;
  return { chrome, local: chrome.storage.local, session: chrome.storage.session, alarms, alarmHooks, tabs, log, origin };
}
