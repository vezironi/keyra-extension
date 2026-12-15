import "fake-indexeddb/auto";
import { forceCloseDatabase } from "fake-indexeddb";
import test from "node:test";
import assert from "node:assert/strict";
import { openStore } from "../src/lib/account/store.js";
import { loadItems, queueItem, syncOnce } from "../src/lib/account/sync.js";
import { canonicalJson } from "../src/lib/account/merge.js";
import { open, recordAad, seal } from "../src/lib/account/crypto.js";
import { FakeServer } from "./fake-server.js";

const key = new Uint8Array(32).fill(7);
const otherKey = new Uint8Array(32).fill(9);
const uid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const id = uid(1);
const at = (n) => new Date(Date.UTC(2026, 0, 1) + n * 1000).toISOString();
const login = (o = {}) => ({
  id, type: "login", name: "Example", username: "ann", password: "p0", urls: ["https://example.com"],
  attachments: [], passwordHistory: [], updatedAt: at(0), ...o,
});
const byId = (items, i = id) => items.find((x) => x.id === i);

let dbs = 0;
async function setup() {
  const name = `db${++dbs}`;
  const store = await openStore(name);
  const server = new FakeServer(key);
  return { name, store, server, client: server.client() };
}

// How the vault edits an item: one read-modify-write under the store's lock.
const change = (store, patch, i = id) => store.exclusive(async () => {
  const { items } = await loadItems(store, key);
  await queueItem(store, key, { ...byId(items, i), ...patch });
});

// Runs `fn` once, when the next request of this kind has been processed but not answered.
function during(server, kind, fn) {
  server.after = async (k) => {
    if (k !== kind) return;
    server.after = async () => {};
    await fn();
  };
}

// --- store ---

test("meta is merged, clear empties everything", async () => {
  const { store } = await setup();
  assert.deepEqual(await store.getMeta(), {});
  await Promise.all([store.setMeta({ a: 1 }), store.setMeta({ b: 2 })]);
  await store.setMeta({ a: 3 });
  assert.deepEqual(await store.getMeta(), { a: 3, b: 2 });
  await queueItem(store, key, login());
  await store.clear();
  assert.deepEqual([await store.getMeta(), await store.allRecords(), await store.allPending()], [{}, [], []]);
});

test("exclusive runs one at a time and survives a throw", async () => {
  const { store } = await setup();
  const log = [];
  const a = store.exclusive(async () => {
    log.push("a1");
    await new Promise((r) => setTimeout(r, 5));
    log.push("a2");
    throw new Error("x");
  });
  const b = store.exclusive(() => { log.push("b"); throw new Error("y"); });
  const c = store.exclusive(async () => { log.push("c"); return 5; });
  const results = await Promise.allSettled([a, b, c]);
  assert.deepEqual(results.map((r) => r.reason?.message ?? r.value), ["x", "y", 5]);
  assert.deepEqual(log, ["a1", "a2", "b", "c"]);
});

test("putPending takes the stored revision once and keeps it", async () => {
  const { store, server } = await setup();
  await queueItem(store, key, login());
  assert.equal((await store.allPending())[0].baseRevision, 0);
  await store.clear();
  server.write(login());
  await store.applyPull({ upserts: [server.write(login())], removeKeys: [], cursor: 2 });
  await queueItem(store, key, login({ password: "p1" }));
  assert.equal((await store.allPending())[0].baseRevision, 2);
  await store.applyPull({ upserts: [server.write(login())], removeKeys: [], cursor: 3 });
  await queueItem(store, key, login({ password: "p2" }));
  assert.equal((await store.allPending())[0].baseRevision, 2);
});

test("a failing write leaves the whole transaction out", async () => {
  const { store, server } = await setup();
  const good = server.write(login());
  await assert.rejects(store.applyPull({ upserts: [good, { ...good, id: uid(2), bad: () => {} }], removeKeys: [], cursor: 9 }));
  assert.deepEqual(await store.allRecords(), []);
  assert.deepEqual(await store.getMeta(), {});
});

test("settle: accepted drops the sent pending, rebases a newer one", async () => {
  const { store, server } = await setup();
  await queueItem(store, key, login());
  const [sent] = await store.allPending();
  const record = server.write(login());
  await queueItem(store, key, login({ password: "p1" }));
  const [newer] = await store.allPending();
  await store.settle({ key: sent.key, sentNonce: sent.nonce, outcome: "accepted", record });
  assert.deepEqual(await store.allPending(), [{ ...newer, baseRevision: 1 }]);
  assert.deepEqual(await store.allRecords(), [record]);
  await store.settle({ key: sent.key, sentNonce: newer.nonce, outcome: "accepted", record });
  assert.deepEqual(await store.allPending(), []);
});

test("settle: conflict replaces or drops the sent pending, never touches a newer one", async () => {
  const { store, server } = await setup();
  await queueItem(store, key, login());
  const [sent] = await store.allPending();
  const record = server.write(login({ password: "s" }));
  const merged = { ...sent, baseRevision: 1, nonce: "merged" };
  await store.settle({ key: sent.key, sentNonce: "older", outcome: "conflict", record, pending: merged });
  assert.deepEqual(await store.allPending(), [sent]);
  assert.deepEqual(await store.allRecords(), [record]);
  await store.settle({ key: sent.key, sentNonce: sent.nonce, outcome: "conflict", record, pending: merged });
  assert.deepEqual(await store.allPending(), [merged]);
  await store.settle({ key: sent.key, sentNonce: "merged", outcome: "conflict", record: null, pending: null });
  assert.deepEqual([await store.allPending(), await store.allRecords()], [[], []]);
});

test("reading around a settle never misses the item", async () => {
  const { store, server } = await setup();
  await queueItem(store, key, login());
  const [p] = await store.allPending();
  const record = server.write(login());
  const [before, , after] = await Promise.all([
    loadItems(store, key),
    store.settle({ key: p.key, sentNonce: p.nonce, outcome: "accepted", record }),
    loadItems(store, key),
  ]);
  assert.equal(before.items.length, 1);
  assert.equal(after.items.length, 1);
});

// --- sync ---

test("a new item is pushed and reaches a second device", async () => {
  const a = await setup();
  const b = await openStore(`${a.name}b`);
  await queueItem(a.store, key, login({ custom: { x: 1 } }));
  assert.deepEqual(await syncOnce(a.store, a.client, key), { pulled: 0, pushed: 1, pending: 0 });
  assert.deepEqual(await syncOnce(b, a.client, key), { pulled: 1, pushed: 0, pending: 0 });
  assert.deepEqual(await loadItems(b, key), { items: [login({ custom: { x: 1 } })], broken: 0 });
  assert.deepEqual(await syncOnce(b, a.client, key), { pulled: 0, pushed: 0, pending: 0 });
});

test("lost push response does not duplicate or add history", async () => {
  const { store, server, client } = await setup();
  await queueItem(store, key, login());
  server.dropNextPushResponse();
  await assert.rejects(syncOnce(store, client, key), { code: "offline" });
  assert.equal((await store.allPending()).length, 1);
  await syncOnce(store, client, key);
  assert.equal(server.liveItems().length, 1);
  assert.equal(server.records.get(id).revision, 1);
  assert.deepEqual(server.plain(id).passwordHistory, []);
  assert.equal((await store.allPending()).length, 0);
});

test("an edit while a lost push is being confirmed is rebased, without history", async () => {
  const { store, server, client } = await setup();
  await queueItem(store, key, login());
  server.dropNextPushResponse();
  await assert.rejects(syncOnce(store, client, key), { code: "offline" });
  during(server, "push", () => change(store, { password: "p1", updatedAt: at(1) }));
  await syncOnce(store, client, key);
  assert.equal(server.plain(id).password, "p1");
  assert.deepEqual(server.plain(id).passwordHistory, []);
  assert.equal((await store.allPending()).length, 0);
});

test("edit during push survives", async () => {
  const { store, server, client } = await setup();
  await queueItem(store, key, login());
  during(server, "push", () => change(store, { password: "p1", updatedAt: at(1) }));
  await syncOnce(store, client, key);
  await syncOnce(store, client, key);
  assert.equal(server.plain(id).password, "p1");
  assert.deepEqual(server.plain(id).passwordHistory, []);
  assert.equal((await store.allPending()).length, 0);
});

test("edit during pull survives", async () => {
  const { store, server, client } = await setup();
  server.write(login());
  await syncOnce(store, client, key);
  server.write(login({ password: "theirs", updatedAt: at(1) }));
  during(server, "pull", () => change(store, { password: "mine", updatedAt: at(2) }));
  await syncOnce(store, client, key);
  assert.equal(server.plain(id).password, "mine");
  assert.deepEqual(server.plain(id).passwordHistory, [{ password: "theirs", date: at(1) }]);
});

test("a pull waits for an edit that has read its item but not queued it yet", async () => {
  const { store, server, client } = await setup();
  server.write(login());
  await syncOnce(store, client, key);
  server.write(login({ password: "theirs", updatedAt: at(1) }));
  const edit = store.exclusive(async () => {
    const { items } = await loadItems(store, key);
    await new Promise((r) => setTimeout(r, 20)); // long enough for an unguarded pull to be applied
    await queueItem(store, key, { ...items[0], password: "mine", updatedAt: at(2) });
  });
  await Promise.all([edit, syncOnce(store, client, key)]);
  assert.equal(server.plain(id).password, "mine");
  assert.deepEqual(server.plain(id).passwordHistory, [{ password: "theirs", date: at(1) }]);
});

test("edit during a conflicting push keeps its old base and is merged with the other device's", async () => {
  const { store, server, client } = await setup();
  server.write(login());
  await syncOnce(store, client, key);
  await change(store, { password: "mine", updatedAt: at(1) });
  let newer;
  server.before = async (kind) => {
    if (kind === "push" && server.records.get(id).revision === 1) {
      server.write(login({ password: "theirs", updatedAt: at(2) })); // gets in between our pull and push
    } else if (kind === "pull" && server.records.get(id).revision === 2) {
      newer ??= (await store.allPending())[0];
    }
  };
  during(server, "push", () => change(store, { username: "bob", updatedAt: at(3) }));
  await syncOnce(store, client, key);
  assert.equal(newer.baseRevision, 1);
  const final = server.plain(id);
  assert.equal(final.password, "mine");
  assert.equal(final.username, "bob");
  assert.deepEqual(final.passwordHistory, [{ password: "theirs", date: at(2) }]);
  assert.equal((await store.allPending()).length, 0);
});

test("both sides changed the password", async () => {
  for (const [mine, theirs, winner, loser] of [[2, 1, "mine", "theirs"], [1, 2, "theirs", "mine"]]) {
    const { store, server, client } = await setup();
    server.write(login());
    await syncOnce(store, client, key);
    await change(store, { password: "mine", updatedAt: at(mine) });
    server.write(login({ password: "theirs", updatedAt: at(theirs) }));
    await syncOnce(store, client, key);
    assert.equal(server.plain(id).password, winner);
    assert.deepEqual(server.plain(id).passwordHistory, [{ password: loser, date: at(1) }]);
    assert.deepEqual((await loadItems(store, key)).items, [server.plain(id)]);
    assert.equal((await store.allPending()).length, 0);
  }
});

test("when the server's version wins unchanged nothing is pushed back", async () => {
  const { store, server, client } = await setup();
  server.write(login());
  await syncOnce(store, client, key);
  await change(store, { name: "mine", updatedAt: at(1) });
  server.write(login({ name: "theirs", updatedAt: at(2) }));
  await syncOnce(store, client, key);
  assert.equal(server.records.get(id).revision, 2);
  assert.equal((await loadItems(store, key)).items[0].name, "theirs");
  assert.equal((await store.allPending()).length, 0);
});

test("edit beats tombstone", async () => {
  for (const purge of [false, true]) {
    const { store, server, client } = await setup();
    server.write(login());
    await syncOnce(store, client, key);
    await change(store, { password: "mine", updatedAt: at(-5) });
    server.remove(id);
    if (purge) server.purge();
    await syncOnce(store, client, key);
    assert.equal(server.plain(id).password, "mine");
    assert.equal((await loadItems(store, key)).items.length, 1);
    assert.equal((await store.allPending()).length, 0);
  }
});

test("tombstones hide the item", async () => {
  const { store, server, client } = await setup();
  server.write(login());
  await syncOnce(store, client, key);
  server.remove(id);
  await syncOnce(store, client, key);
  assert.deepEqual(await loadItems(store, key), { items: [], broken: 0 });
});

test("full resync drops unlisted records, keeps pending", async () => {
  const { store, server, client } = await setup();
  for (const n of [1, 2, 3]) server.write(login({ id: uid(n) }));
  await syncOnce(store, client, key);
  await change(store, { name: "edited", updatedAt: at(1) }, uid(2));
  server.remove(uid(1));
  server.remove(uid(2));
  server.purge();
  let mid;
  server.before = async (kind) => {
    if (kind === "push") mid ??= [await store.allRecords(), await store.allPending()];
  };
  await syncOnce(store, client, key);
  assert.deepEqual(mid.map((list) => list.map((r) => r.id)), [[uid(3)], [uid(2)]]);
  const { items } = await loadItems(store, key);
  assert.deepEqual(items.map((i) => i.id).sort(), [uid(2), uid(3)]);
  assert.equal(server.plain(uid(2)).name, "edited");
});

test("2500 records page with resume=1", async () => {
  const { store, server, client } = await setup();
  for (let n = 1; n <= 2500; n++) server.write(login({ id: uid(n) }));
  assert.equal((await syncOnce(store, client, key)).pulled, 2500);
  assert.deepEqual(server.pulls, [{ since: 0, resume: false }, { since: 1000, resume: true }, { since: 2000, resume: true }]);
  assert.equal((await store.allRecords()).length, 2500);
  assert.equal((await store.getMeta()).cursor, 2500);
});

test("a pull interrupted between pages changes nothing", async () => {
  const { store, server, client } = await setup();
  for (let n = 1; n <= 3; n++) server.write(login({ id: uid(n) }));
  await syncOnce(store, client, key);
  server.remove(uid(1));
  server.purge();
  for (let n = 4; n <= 1500; n++) server.write(login({ id: uid(n) }));
  let pulls = 0;
  server.before = async () => { if (++pulls === 2) throw new Error("killed"); };
  await assert.rejects(syncOnce(store, client, key), /killed/);
  assert.equal((await store.allRecords()).length, 3);
  assert.equal((await store.getMeta()).cursor, 3);
  server.before = async () => {};
  await syncOnce(store, client, key);
  assert.equal((await store.allRecords()).length, 1499);
});

test("a server restored to an older state is followed", async () => {
  const { store, client } = await setup();
  const restored = new FakeServer(key);
  for (let n = 1; n <= 1200; n++) restored.write(login({ id: uid(n) }));
  await store.setMeta({ cursor: 5000 });
  await syncOnce(store, restored.client(), key);
  assert.equal((await store.allRecords()).length, 1200);
  assert.equal((await store.getMeta()).cursor, 1200);
  await syncOnce(store, client, key); // and one that lost everything
  assert.equal((await store.allRecords()).length, 0);
});

test("a pull that makes no progress or is malformed is an error", async () => {
  const { store, server } = await setup();
  const push = async () => assert.fail("no push expected");
  const rec = server.write(login());
  const answers = [
    (since) => ({ seq: since, fullResync: false, hasMore: true, records: [] }),
    () => ({ seq: 1, fullResync: true, hasMore: true, records: [rec] }), // restarts for ever
    () => ({ seq: 1, fullResync: true, hasMore: false, records: [{ ...rec, revision: "1" }] }),
  ];
  for (const answer of answers) {
    await assert.rejects(syncOnce(store, { pull: async (since) => answer(since), push }, key), { code: "bad_response" });
  }
  assert.deepEqual(await store.allRecords(), []);
});

test("only items are stored, the cursor still advances", async () => {
  const { store, server, client } = await setup();
  server.write(login());
  server.write({ id: uid(2), name: "Folder" }, "folder");
  await syncOnce(store, client, key);
  assert.deepEqual((await store.allRecords()).map((r) => r.type), ["item"]);
  assert.equal((await store.getMeta()).cursor, 2);
});

test("700 pending items go in batches", async () => {
  const { store, server, client } = await setup();
  for (let n = 1; n <= 700; n++) await queueItem(store, key, login({ id: uid(n) }));
  assert.deepEqual(await syncOnce(store, client, key), { pulled: 0, pushed: 700, pending: 0 });
  assert.deepEqual(server.pushes.map((p) => p.length), [500, 200]);
});

test("large pending items are split by size", async () => {
  const { store, server, client } = await setup();
  for (let n = 1; n <= 6; n++) await queueItem(store, key, login({ id: uid(n), notes: "x".repeat(700_000) }));
  assert.equal((await syncOnce(store, client, key)).pushed, 6);
  assert.equal(server.pushes.length, 2);
  for (const p of server.pushes) assert.ok(JSON.stringify({ changes: p }).length <= 3.5 * 1024 * 1024);
});

// --- bad entries ---

test("one broken record leaves the rest", async () => {
  const { store, server, client } = await setup();
  server.write(login());
  server.write(login({ id: uid(2) }));
  server.writeBroken(uid(3));
  await syncOnce(store, client, key);
  const { items, broken } = await loadItems(store, key);
  assert.equal(items.length, 2);
  assert.equal(broken, 1);
  assert.equal((await store.allRecords()).length, 3);
});

test("non-object plaintext and a foreign id count as broken", async () => {
  const { store } = await setup();
  const rec = (n, plain) => ({ id: uid(n), type: "item", revision: 1, seq: n, deleted: false, keyId: null, ...seal(key, plain, recordAad("item", uid(n))) });
  await store.applyPull({ upserts: [rec(1, "[]"), rec(2, "null"), rec(3, "{"), rec(4, JSON.stringify(login()))], removeKeys: [], cursor: 4 });
  assert.deepEqual(await loadItems(store, key), { items: [], broken: 4 });
});

test("a broken pending falls back to the server record and is never pushed", async () => {
  const { store, server, client } = await setup();
  server.write(login());
  await syncOnce(store, client, key);
  await queueItem(store, otherKey, login({ password: "lost" }));
  await queueItem(store, key, login({ id: uid(2) }));
  const { items, broken } = await loadItems(store, key);
  assert.equal(broken, 1);
  assert.equal(byId(items).password, "p0");
  assert.deepEqual(await syncOnce(store, client, key), { pulled: 0, pushed: 1, pending: 1 });
  assert.equal(server.plain(id).password, "p0");
  assert.equal(server.liveItems().length, 2);
});

test("bad conflicts and oversized items do not stop the others", async () => {
  const { store, server, client } = await setup();
  await queueItem(store, key, login()); // the server's copy cannot be opened
  await queueItem(store, key, login({ id: uid(2) })); // the id belongs to a folder
  await queueItem(store, key, login({ id: uid(3), notes: "x".repeat(1024 * 1024) }));
  await queueItem(store, key, login({ id: uid(4) }));
  server.writeBroken(id);
  server.write({ id: uid(2), name: "Folder" }, "folder");
  const before = await store.allPending();
  assert.deepEqual(await syncOnce(store, client, key), { pulled: 1, pushed: 1, pending: 3 });
  assert.deepEqual(await store.allPending(), before.slice(0, 3));
  assert.equal(server.pushes.length, 1);
  assert.equal(server.plain(uid(4)).password, "p0");
  const { items, broken } = await loadItems(store, key);
  assert.equal(items.length, 4);
  assert.equal(broken, 1);
});

test("queueItem refuses an id the server would reject", async () => {
  const { store } = await setup();
  for (const bad of ["x", undefined, uid(1).replace("4", "G")]) {
    await assert.rejects(queueItem(store, key, login({ id: bad })), { code: "bad_request" });
  }
  assert.deepEqual(await store.allPending(), []);
});

// --- interruption and concurrency ---

test("a run in flight cannot write into a cleared store", async () => {
  const { store, server, client } = await setup();
  server.write(login());
  during(server, "pull", () => store.clear());
  await assert.rejects(syncOnce(store, client, key), { code: "store_cleared" });
  assert.deepEqual([await store.allRecords(), await store.getMeta()], [[], {}]);

  await queueItem(store, key, login({ id: uid(2) }));
  during(server, "push", () => store.clear());
  await assert.rejects(syncOnce(store, client, key), { code: "store_cleared" });
  assert.deepEqual([await store.allRecords(), await store.allPending()], [[], []]);
});

test("runs on one store do not overlap, a failed one does not block the next", async () => {
  const { store, server, client } = await setup();
  await queueItem(store, key, login());
  let active = 0;
  let most = 0;
  server.before = async () => {
    most = Math.max(most, ++active);
    await new Promise((r) => setTimeout(r, 1));
  };
  server.after = async () => { active--; };
  server.dropNextPushResponse();
  const results = await Promise.allSettled([1, 2, 3].map(() => syncOnce(store, client, key)));
  assert.equal(most, 1);
  assert.deepEqual(results.map((r) => r.reason?.code ?? r.value.pending), ["offline", 0, 0]);
});

// --- the browser closes the database ---

/** Every connection opened from now on. */
function connections(t) {
  const list = [];
  const real = indexedDB.open;
  indexedDB.open = function (...args) {
    const req = real.apply(this, args);
    req.addEventListener("success", () => list.push(req.result));
    return req;
  };
  t.after(() => { indexedDB.open = real; });
  return list;
}

const deleteDb = (name) => new Promise((resolve, reject) => {
  const req = indexedDB.deleteDatabase(name);
  req.onsuccess = () => resolve();
  req.onerror = () => reject(req.error);
});

test("a connection the browser closed is opened again, whether or not the event has arrived", async (t) => {
  const opened = connections(t);
  const { store, server, client } = await setup();
  await queueItem(store, key, login());
  forceCloseDatabase(opened.at(-1));
  assert.equal((await store.allPending()).length, 1);
  opened.at(-1).close(); // closed, and no event
  await change(store, { password: "p1" });
  await syncOnce(store, client, key);
  assert.equal(server.plain(id).password, "p1");
  assert.equal(opened.length, 3);
  assert.equal(store.generation, 0); // nothing was lost: runs in flight may go on
});

test("a closed connection does not let an edit and a sync interleave", async (t) => {
  const opened = connections(t);
  const { store, server, client } = await setup();
  server.write(login());
  await syncOnce(store, client, key);
  server.write(login({ username: "other-device", updatedAt: at(1) }));
  let release;
  const held = new Promise((r) => { release = r; });
  const editing = store.exclusive(async () => {
    const { items } = await loadItems(store, key);
    forceCloseDatabase(opened.at(-1));
    await held;
    await queueItem(store, key, { ...byId(items), password: "p1", updatedAt: at(2) });
  });
  const syncing = syncOnce(store, client, key);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal((await store.allRecords())[0].revision, 1); // the pull still waits for the edit
  release();
  await Promise.all([editing, syncing]);
  await syncOnce(store, client, key);
  assert.equal(server.plain(id).password, "p1");
  assert.deepEqual(await store.allPending(), []);
});

test("a run that was in flight when the data was deleted does not write into the new database", async () => {
  const { name, store, server, client } = await setup();
  server.write(login());
  await syncOnce(store, client, key);
  server.write(login({ id: uid(2) }));
  during(server, "pull", () => deleteDb(name)); // the answer holds only what is new
  await assert.rejects(syncOnce(store, client, key), { code: "store_cleared" });
  assert.deepEqual([await store.allRecords(), await store.getMeta()], [[], {}]);
  await syncOnce(store, client, key);
  assert.equal((await store.allRecords()).length, 2);
});

// The vault can be locked, wiping the caller's key, at any moment of a run.
async function assertReadable({ store, server }, password) {
  assert.deepEqual(await store.allPending(), []);
  assert.equal(server.plain(id).password, password);
  assert.deepEqual((await loadItems(store, key)).items, [server.plain(id)]);
  assert.throws(() => open(new Uint8Array(32), server.records.get(id), recordAad("item", id)));
}

test("a key wiped during a push that meets a tombstone does not spoil the item", async () => {
  const s = await setup();
  s.server.write(login());
  await syncOnce(s.store, s.client, key);
  await change(s.store, { password: "mine", updatedAt: at(1) });
  s.server.remove(id);
  const callerKey = key.slice();
  during(s.server, "push", () => callerKey.fill(0));
  assert.deepEqual(await syncOnce(s.store, s.client, callerKey), { pulled: 1, pushed: 1, pending: 0 });
  await assertReadable(s, "mine");
});

test("a key wiped during a push that meets another edit does not stop the merge", async () => {
  const s = await setup();
  s.server.write(login());
  await syncOnce(s.store, s.client, key);
  await change(s.store, { password: "mine", updatedAt: at(2) });
  s.server.write(login({ password: "theirs", updatedAt: at(1) }));
  const callerKey = key.slice();
  during(s.server, "push", () => callerKey.fill(0));
  assert.deepEqual(await syncOnce(s.store, s.client, callerKey), { pulled: 1, pushed: 1, pending: 0 });
  await assertReadable(s, "mine");
  assert.deepEqual(s.server.plain(id).passwordHistory, [{ password: "theirs", date: at(1) }]);
});

test("a key wiped while the run waits for another one does not matter", async () => {
  const s = await setup();
  await queueItem(s.store, key, login());
  s.server.dropNextPushResponse(); // leaves the edit to the waiting run
  const first = syncOnce(s.store, s.client, key);
  const callerKey = key.slice();
  const second = syncOnce(s.store, s.client, callerKey);
  callerKey.fill(0);
  await assert.rejects(first, { code: "offline" });
  assert.deepEqual(await second, { pulled: 1, pushed: 1, pending: 0 });
  await assertReadable(s, "p0");
  assert.equal(key[0], 7, "the caller's own key is left alone");
});

test("an edit that wins unchanged keeps its ciphertext, a newer one still replaces it", async () => {
  for (const newer of [false, true]) {
    const s = await setup();
    s.server.write(login());
    await syncOnce(s.store, s.client, key);
    await change(s.store, { password: "mine", updatedAt: at(1) });
    const [sent] = await s.store.allPending();
    s.server.remove(id);
    if (newer) during(s.server, "push", () => change(s.store, { password: "newer", updatedAt: at(2) }));
    await syncOnce(s.store, s.client, key);
    await assertReadable(s, newer ? "newer" : "mine");
    assert.equal(s.server.records.get(id).nonce === sent.nonce, !newer);
  }
});

// Wraps the store and the client so `hook(n, "before" | "after")` runs around every async step.
function instrument(store, client, hook) {
  let n = 0;
  const wrap = (target, names) => new Proxy(target, {
    get(t, name) {
      if (!names.includes(name)) return t[name];
      return async (...args) => {
        const step = n++;
        hook(step, "before");
        const res = await t[name](...args);
        hook(step, "after");
        return res;
      };
    },
  });
  return {
    store: wrap(store, ["getMeta", "allRecords", "allPending", "applyPull", "settle"]),
    client: wrap(client, ["pull", "push"]),
    steps: () => n,
  };
}

// Item 1: both devices changed the password. Item 2: new here. Item 3: deleted there, edited here.
async function busy() {
  const s = await setup();
  s.server.write(login());
  s.server.write(login({ id: uid(3) }));
  await syncOnce(s.store, s.client, key);
  await change(s.store, { password: "mine", updatedAt: at(2) });
  await queueItem(s.store, key, login({ id: uid(2), password: "new" }));
  await change(s.store, { password: "kept", updatedAt: at(1) }, uid(3));
  s.server.write(login({ password: "theirs", updatedAt: at(1) }));
  s.server.remove(uid(3));
  return s;
}

async function countSteps() {
  const s = await busy();
  const w = instrument(s.store, s.client, () => {});
  await syncOnce(w.store, w.client, key);
  assert.ok(w.steps() > 8);
  return w.steps();
}

async function assertSettled(store, server) {
  assert.deepEqual(await store.allPending(), []);
  const { items, broken } = await loadItems(store, key);
  assert.equal(broken, 0);
  assert.deepEqual(items.map((i) => i.id).sort(), [uid(1), uid(2), uid(3)]);
  for (const i of items) assert.equal(canonicalJson(i), canonicalJson(server.plain(i.id)));
  assert.equal(server.plain(uid(2)).password, "new");
  assert.deepEqual(server.plain(uid(2)).passwordHistory, []);
  assert.equal(server.plain(uid(3)).password, "kept");
}

test("a worker killed at any step converges on the next run", async () => {
  const steps = await countSteps();
  for (let step = 0; step < steps; step++) {
    for (const when of ["before", "after"]) {
      const s = await busy();
      const w = instrument(s.store, s.client, (n, phase) => {
        if (n === step && phase === when) throw new Error("killed");
      });
      await assert.rejects(syncOnce(w.store, w.client, key), /killed/);
      const store = await openStore(s.name); // the restarted worker
      await syncOnce(store, s.client, key);
      await assertSettled(store, s.server);
      assert.equal(s.server.plain(id).password, "mine");
      assert.deepEqual(s.server.plain(id).passwordHistory, [{ password: "theirs", date: at(1) }], `${when} step ${step}`);
    }
  }
});

test("an edit at any step survives together with the other device's", async () => {
  const steps = await countSteps();
  for (let step = 0; step < steps; step++) {
    for (const when of ["before", "after"]) {
      const s = await busy();
      let edited;
      const w = instrument(s.store, s.client, (n, phase) => {
        if (n === step && phase === when) edited = change(s.store, { username: "bob", password: "last", updatedAt: at(9) });
      });
      await syncOnce(w.store, w.client, key);
      assert.ok(edited);
      await edited;
      await syncOnce(s.store, s.client, key);
      await assertSettled(s.store, s.server);
      const final = s.server.plain(id);
      assert.equal(final.password, "last");
      assert.equal(final.username, "bob");
      assert.ok(final.passwordHistory.some((h) => h.password === "theirs"), `${when} step ${step}`);
    }
  }
});

test("disk holds no plaintext", async () => {
  const { store, server, client } = await setup();
  const secret = { name: "SecretSite", username: "secret-user", password: "hunter2hunter2", urls: ["https://secret.example"] };
  server.write(login(secret));
  await syncOnce(store, client, key);
  await queueItem(store, key, login({ ...secret, id: uid(2) }));
  const dump = JSON.stringify([await store.allRecords(), await store.allPending(), await store.getMeta()]);
  assert.ok(dump.includes(id) && dump.includes(uid(2)));
  for (const s of ["SecretSite", "secret-user", "hunter2", "secret.example", "passwordHistory"]) assert.ok(!dump.includes(s), s);
  const [p] = await store.allPending();
  assert.equal(JSON.parse(open(key, p, recordAad("item", p.id))).password, "hunter2hunter2");
});
