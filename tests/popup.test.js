// The popup's parts that need no browser: which screen, which text, which color.
import { beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const texts = Object.fromEntries(["en", "tr"].map((l) => [l, JSON.parse(readFileSync(new URL(`../_locales/${l}/messages.json`, import.meta.url), "utf8"))]));
let lang = "en";
globalThis.chrome = {
  i18n: {
    getUILanguage: () => lang,
    // Like the real one: "" for a missing key.
    getMessage: (key, subs = []) => (texts[lang][key]?.message ?? "").replace(/\$(\d)/g, (_, n) => subs[n - 1] ?? ""),
  },
};
const { errorText } = await import("../src/lib/keyra.js");
const { covers, initials, relativeTime, screenOf, syncStatus } = await import("../src/popup/account.js");
const { firstLetter } = await import("../src/popup/dom.js");

beforeEach(() => {
  lang = "en";
});

test("error text: known codes, server failures and codes nobody knows", () => {
  assert.equal(errorText("invalid_code"), "The code is wrong or has expired.");
  assert.equal(errorText("http_502"), errorText("http_500"));
  assert.equal(errorText("internal_error"), errorText("http_500"));
  assert.notEqual(errorText("http_500"), errorText("unknown"));
  for (const code of ["brand_new_code", undefined, "", "Could not establish connection."]) assert.equal(errorText(code), "Something went wrong.");
});

const NOW = 1_800_000_000_000;
const account = (over) => ({ sync: "idle", syncError: null, lastSyncedAt: NOW - 120_000, pending: 0, ...over });

test("sync text and dot for each state", () => {
  const cases = [
    [{}, "Synced 2m ago", "ok"],
    [{ lastSyncedAt: null }, "Not synced yet", "ok"],
    [{ sync: "syncing" }, "Syncing…", "busy"],
    [{ sync: "offline" }, "Offline", "off"],
    [{ sync: "relogin" }, "Sign-in required", "warn"],
    [{ sync: "error", syncError: "record_quota_exceeded" }, "Sync failed: Your account's storage is full", "bad"],
    [{ sync: "error", syncError: "who_knows" }, "Sync failed: Something went wrong", "bad"],
    [{ sync: "offline", pending: 3 }, "Offline · Unsynced changes: 3", "off"],
    [{ pending: 1 }, "Synced 2m ago · Unsynced changes: 1", "ok"],
  ];
  for (const [over, text, dot] of cases) assert.deepEqual(syncStatus(account(over), NOW), { text, dot });
});

test("relative time, in the language of the texts", () => {
  assert.equal(relativeTime(NOW - 20_000, NOW), "now");
  assert.equal(relativeTime(NOW + 5_000, NOW), "now"); // the clock moved back
  assert.equal(relativeTime(NOW - 3 * 3_600_000, NOW), "3h ago");
  assert.equal(relativeTime(NOW - 86_400_000, NOW), "yesterday");
  lang = "de"; // the texts fall back to English
  assert.equal(relativeTime(NOW - 120_000, NOW), "2m ago");
  lang = "tr";
  assert.match(relativeTime(NOW - 120_000, NOW), /^2 dk\.? önce$/);
});

test("initials from an email", () => {
  assert.equal(initials("ann.kaya@mail.com"), "AK");
  assert.equal(initials("ann@mail.com"), "A");
  assert.equal(initials("a_b-c@mail.com"), "AB");
  assert.equal(initials("@mail.com"), "?");
});

test("the first letter never splits a character", () => {
  assert.equal(firstLetter(" example"), "E");
  assert.equal(firstLetter("😀 smile"), "😀");
  assert.equal(firstLetter("🇹🇷 site"), "🇹🇷");
  assert.equal(firstLetter("𝒜bc"), "𝒜");
  assert.equal(firstLetter(""), "?");
});

test("a server address already covered by the given permissions", () => {
  assert.equal(covers(["http://*/*", "https://*/*"], "https://api.keyra.live/*"), true);
  assert.equal(covers(["<all_urls>"], "https://api.keyra.live/*"), true);
  assert.equal(covers(["https://api.keyra.live/*"], "https://api.keyra.live/*"), true);
  assert.equal(covers(["http://*/*"], "https://api.keyra.live/*"), false);
  assert.equal(covers([], "https://api.keyra.live/*"), false);
});

const state = (over) => ({ mode: null, state: "choose", pairingCode: null, account: null, account2fa: null, ...over });
const inAccount = (over) => state({ mode: "account", state: "unlocked", account: { email: "a@b.c" }, ...over });

test("the screen for each state", () => {
  const cases = [
    [state(), "choose"],
    [state({ mode: "app", state: "unpaired" }), "pair"],
    [state({ mode: "app", state: "unpaired", pairingCode: "1-2" }), "pairing"],
    [state({ mode: "app", state: "locked" }), "locked"],
    [state({ mode: "app", state: "offline" }), "offline"],
    [state({ mode: "app", state: "unlocked" }), "site"],
    [state({ mode: "account", state: "unpaired" }), "signIn"],
    [inAccount({ state: "locked" }), "unlock"],
    [inAccount(), "site"],
    [state({ state: "error" }), "error"],
  ];
  for (const [data, screen] of cases) assert.equal(screenOf(data, { current: "site", signIn: null }), screen);
});

test("a waiting code comes first, then the sign-in form, then pages that need no vault", () => {
  const waiting = inAccount({ account2fa: { email: "a@b.c" } });
  assert.equal(screenOf(waiting, { current: "generator", signIn: {} }), "code");
  assert.equal(screenOf(inAccount(), { current: "settings", signIn: {} }), "signIn");
  assert.equal(screenOf(inAccount({ state: "locked" }), { current: "generator", signIn: null }), "generator");
  assert.equal(screenOf(state(), { current: "settings", signIn: null }), "settings");
});
