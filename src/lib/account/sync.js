// Items of the signed-in account: reading, editing and syncing the encrypted local store.
// Contract: ../keyra-server/protocol/API.md "Sync" and PROTOCOL.md section 6.
// A smaller cousin of keyra-app/src/lib/sync/engine.ts: the server's ciphertext is stored as
// it is, only `item` records are kept, and nothing is ever deleted on the server.
import { KeyraError } from "../keyra.js";
import { ApiError } from "./api.js";
import { open, recordAad, seal } from "./crypto.js";
import { canonicalJson, resolve } from "./merge.js";
import { keyOf } from "./store.js";

const TYPE = "item";
const MAX_ROUNDS = 5;
const MAX_FULL_RESYNCS = 3;
const MAX_CHANGES = 500;
const MAX_BATCH_BYTES = 3.5 * 1024 * 1024;
const MAX_CIPHERTEXT_BYTES = 1024 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const b64Len = (s) => (s.length / 4) * 3 - (s.endsWith("==") ? 2 : s.endsWith("=") ? 1 : 0);

/** The decrypted item of a record or pending entry, or null when it is broken. */
function openItem(vaultKey, rec) {
  try {
    const item = JSON.parse(open(vaultKey, rec, recordAad(rec.type, rec.id)));
    return item && typeof item === "object" && !Array.isArray(item) && item.id === rec.id ? item : null;
  } catch {
    return null;
  }
}

/**
 * Decrypts the vault. A pending edit hides the server's version of the same item. `broken`
 * counts the items with an entry that cannot be read; those entries stay in the store.
 * Does not take the store's lock, see queueItem.
 */
export async function loadItems(store, vaultKey) {
  const { records, pending } = await store.snapshot();
  const items = new Map();
  const broken = new Set();
  // Pending last, so a readable edit replaces the record and a broken one leaves it shown.
  for (const rec of [...records, ...pending]) {
    if (rec.deleted) continue;
    const key = keyOf(rec.type, rec.id);
    const item = openItem(vaultKey, rec);
    if (item) items.set(key, item);
    else broken.add(key);
  }
  return { items: [...items.values()], broken: broken.size };
}

/**
 * Encrypts an item and queues it for the next sync. Does not take the store's lock: an edit
 * must hold it around the whole read-modify-write, or a sync in between could replace the
 * version the edit started from:
 *   store.exclusive(async () => { const { items } = await loadItems(...); ...; await queueItem(...); })
 */
export async function queueItem(store, vaultKey, item) {
  if (typeof item.id !== "string" || !UUID.test(item.id)) throw new KeyraError("bad_request");
  await store.putPending(sealItem(vaultKey, item.id, canonicalJson(item)));
}

function sealItem(vaultKey, id, plain) {
  return { key: keyOf(TYPE, id), id, type: TYPE, ...seal(vaultKey, plain, recordAad(TYPE, id)) };
}

const runs = new WeakMap(); // store -> the last run, to keep them from overlapping

/**
 * Pulls, pushes the pending edits and resolves conflicts, until nothing is left to send (at
 * most 5 rounds). Returns `{ pulled, pushed, pending }`: server records that changed the local
 * copy, accepted edits, and edits still waiting. Entries that cannot be sent or merged are
 * left as they are and tried again by the next run, so `pending` can stay above zero.
 *
 * Network errors are thrown; what was settled before stays settled. Calls on one store run
 * one after another. After `store.clear()` a running call fails with "store_cleared".
 *
 * Works on its own copy of `vaultKey`, taken before anything is awaited and wiped at the end:
 * the caller may lock the vault and wipe its key at any time.
 */
export function syncOnce(store, client, vaultKey) {
  const generation = store.generation;
  const ownKey = new Uint8Array(vaultKey);
  const last = runs.get(store);
  const ready = last?.generation === generation ? last.done : Promise.resolve();
  const run = ready.then(() => sync({ store, client, vaultKey: ownKey, generation })).finally(() => ownKey.fill(0));
  runs.set(store, { generation, done: run.catch(() => {}) });
  return run;
}

async function sync(ctx) {
  const blocked = new Set(); // keys not to push again in this run
  let pulled = 0;
  let pushed = 0;
  for (let round = 0; round < MAX_ROUNDS; round++) {
    pulled += await pull(ctx);
    const sent = await push(ctx, blocked);
    pushed += sent.accepted;
    if (!sent.any) break;
  }
  return { pulled, pushed, pending: (await ctx.store.allPending()).length };
}

// A cleared store may already belong to another account: stop before talking to the server.
function assertCurrent({ store, generation }) {
  if (store.generation !== generation) throw new KeyraError("store_cleared");
}

function isWireRecord(r) {
  return r !== null && typeof r === "object" && typeof r.id === "string" && typeof r.type === "string"
    && typeof r.deleted === "boolean" && Number.isInteger(r.revision) && r.revision >= (r.deleted ? 0 : 1)
    && typeof r.nonce === "string" && typeof r.ciphertext === "string";
}

// Fetches every page before anything is stored: an interrupted full resync changes nothing.
async function pullPages(ctx) {
  const listed = new Map();
  let since = (await ctx.store.getMeta()).cursor ?? 0;
  let fullResyncs = 0;
  for (;;) {
    assertCurrent(ctx);
    const page = await ctx.client.pull(since, fullResyncs > 0);
    if (page.fullResync) {
      listed.clear();
      fullResyncs++;
    }
    // A full resync counts from 0: a restored server can be behind this device's cursor.
    const from = page.fullResync ? 0 : since;
    const progress = page.hasMore ? page.seq > from : page.seq >= from;
    if (!progress || fullResyncs > MAX_FULL_RESYNCS || !page.records.every(isWireRecord)) throw new ApiError("bad_response");
    for (const r of page.records) {
      if (r.type === TYPE) listed.set(keyOf(r.type, r.id), r);
    }
    since = page.seq;
    if (!page.hasMore) return { listed, full: fullResyncs > 0, cursor: since };
  }
}

async function pull(ctx) {
  const { store, generation } = ctx;
  const { listed, full, cursor } = await pullPages(ctx);
  return store.exclusive(async () => {
    const local = new Map((await store.allRecords()).map((r) => [keyOf(r.type, r.id), r]));
    const upserts = [...listed].filter(([key, r]) => {
      const have = local.get(key);
      return !have || have.revision !== r.revision || have.nonce !== r.nonce;
    }).map(([, r]) => r);
    const removeKeys = full ? [...local.keys()].filter((key) => !listed.has(key)) : [];
    await store.applyPull({ upserts, removeKeys, cursor, generation });
    return upserts.length + removeKeys.length;
  });
}

// Pushes the pending edits once. `any` is false when there was nothing to send.
async function push(ctx, blocked) {
  const edits = [];
  for (const p of await ctx.store.allPending()) {
    if (blocked.has(p.key)) continue;
    // An edit that does not open would replace a good record with garbage: never send it.
    const item = b64Len(p.ciphertext) <= MAX_CIPHERTEXT_BYTES ? openItem(ctx.vaultKey, p) : null;
    if (item) edits.push({ p, plain: canonicalJson(item), change: changeOf(p) });
    else blocked.add(p.key);
  }
  let accepted = 0;
  for (const batch of batches(edits)) {
    assertCurrent(ctx);
    const res = await ctx.client.push(batch.map((e) => e.change));
    accepted += await ctx.store.exclusive(() => settleBatch(ctx, batch, res, blocked));
  }
  return { any: edits.length > 0, accepted };
}

function changeOf({ id, type, baseRevision, nonce, ciphertext }) {
  return { id, type, baseRevision, deleted: false, keyId: null, nonce, ciphertext };
}

function* batches(edits) {
  const empty = JSON.stringify({ changes: [] }).length;
  let batch = [];
  let bytes = empty;
  for (const e of edits) {
    const size = JSON.stringify(e.change).length + 1; // with its comma
    if (batch.length > 0 && (batch.length >= MAX_CHANGES || bytes + size > MAX_BATCH_BYTES)) {
      yield batch;
      batch = [];
      bytes = empty;
    }
    batch.push(e);
    bytes += size;
  }
  if (batch.length > 0) yield batch;
}

// Stores the server's answer to a batch; returns how many edits it now holds.
async function settleBatch({ store, vaultKey, generation }, batch, res, blocked) {
  const acceptedById = new Map(res.accepted.map((a) => [a?.id, a]));
  const conflictById = new Map(res.conflicts.map((c) => [c?.id, c]));
  let accepted = 0;
  for (const { p, plain, change } of batch) {
    const ok = acceptedById.get(p.id);
    const result = ok ? acceptedResult(change, ok) : conflictResult(vaultKey, p, plain, conflictById.get(p.id));
    if (!result) {
      blocked.add(p.key);
      continue;
    }
    await store.settle({ key: p.key, sentNonce: p.nonce, generation, ...result });
    if (result.outcome === "accepted") accepted++;
  }
  return accepted;
}

function acceptedResult({ baseRevision: _base, ...blob }, { revision, seq }) {
  return Number.isInteger(revision) && revision > 0 ? { outcome: "accepted", record: { ...blob, revision, seq } } : null;
}

// What to do with a conflict, or null when it cannot be resolved.
function conflictResult(vaultKey, p, plain, server) {
  if (!isWireRecord(server) || server.type !== p.type) return null;
  let side = { deleted: true };
  if (!server.deleted) {
    const item = openItem(vaultKey, server);
    if (!item) return null;
    side = { deleted: false, plain: canonicalJson(item) };
    // Our own push whose answer was lost: it did arrive.
    if (side.plain === plain) return { outcome: "accepted", record: server };
  }
  const merged = resolve(p.type, { deleted: false, plain }, side).plain;
  let pending = null;
  if (merged !== side.plain) {
    // An edit that won unchanged keeps its ciphertext, only its base moves.
    const sealed = merged === plain ? p : sealItem(vaultKey, p.id, merged);
    pending = { ...sealed, baseRevision: server.revision };
  }
  // Revision 0: the server has nothing for this id.
  return { outcome: "conflict", record: server.revision === 0 ? null : server, pending };
}
