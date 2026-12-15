// The texts: both languages complete, every key the code uses present, nothing left over.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

const root = new URL("../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");
const en = JSON.parse(read("_locales/en/messages.json"));
const tr = JSON.parse(read("_locales/tr/messages.json"));

const files = readdirSync(new URL("src", root), { recursive: true })
  .map((f) => `src/${f.replaceAll("\\", "/")}`)
  .filter((f) => f.endsWith(".js") && !f.startsWith("src/vendor/"));
const code = files.map(read).join("\n");

// Keys put together at run time.
const ERRORS = [
  // the desktop app's bridge
  "not_paired", "unauthorized", "forbidden", "not_found", "bad_request", "pair_denied", "pair_busy", "app_busy",
  // the account
  "invalid_credentials", "wrong_password", "invalid_code", "invalid_challenge", "invalid_email", "invalid_server",
  "invalid_request", "payload_too_large", "weak_kdf", "bad_response", "rate_limited", "record_quota_exceeded", "server",
  "offline", "server_offline", "relogin", "account_exists", "vault_changed", "unsynced", "cancelled", "no_permission",
  "locked", "signed_out", "sync_failed", "unsupported", "unknown",
].map((code) => `err_${code}`);
const STATES = ["stateUnlocked", "stateLocked", "stateOffline", "stateUnpaired"];
const SYNC = ["syncSyncing", "stateOffline", "syncError", "syncRelogin", "syncedAgo", "syncedNow", "syncNever", "unsyncedCount"];
const STRENGTH = [0, 1, 2, 3, 4].map((n) => `strength${n}`);
const SELF_TEST = ["testPaired", "testReachable", "testAccount", "testSync", "testVault", "testSite", "testTotp", "testGenerator"];
const DYNAMIC = [...ERRORS, ...STATES, ...SYNC, ...STRENGTH, ...SELF_TEST];
const MANIFEST = [...read("manifest.json").matchAll(/__MSG_(\w+)__/g)].map((m) => m[1]);

test("English and Turkish have the same keys, none empty", () => {
  assert.deepEqual(Object.keys(tr).sort(), Object.keys(en).sort());
  for (const [key, { message }] of [...Object.entries(en), ...Object.entries(tr)]) assert.ok(message.trim(), key);
});

test("a text takes the same values in both languages", () => {
  const holes = ({ message }) => [...new Set(message.match(/\$\d/g))].sort();
  for (const key of Object.keys(en)) assert.deepEqual(holes(tr[key]), holes(en[key]), key);
});

test("every key written out in the code exists", () => {
  const used = [...code.matchAll(/\bt\(\s*"(\w+)"/g)].map((m) => m[1]);
  // t(condition ? "one" : "other")
  for (const [call] of code.matchAll(/\bt\([^"`()]*\?\s*"\w+"\s*:[^)]*\)/g)) used.push(...[...call.matchAll(/[?:]\s*"(\w+)"/g)].map((m) => m[1]));
  assert.ok(used.length > 100);
  assert.deepEqual([...new Set(used)].filter((key) => !en[key]), []);
});

test("every key put together at run time exists", () => {
  assert.deepEqual([...DYNAMIC, ...MANIFEST].filter((key) => !en[key]), []);
});

test("no text is left over", () => {
  const known = new Set([...DYNAMIC, ...MANIFEST]);
  assert.deepEqual(Object.keys(en).filter((key) => !known.has(key) && !code.includes(`"${key}"`)), []);
});
