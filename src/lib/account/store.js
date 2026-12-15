// The account's local copy in IndexedDB. Holds ciphertext only:
// - records: the server's wire records (tombstones included), keyed `type:id`
// - pending: local edits not accepted yet, { key, id, type, baseRevision, nonce, ciphertext }
// - meta: one plain object; `cursor` is the sync position
// Every method is one transaction, so a worker killed at any point leaves either the old or
// the new state. Open the store once per worker: the lock below lives in memory.
import { KeyraError } from "../keyra.js";

const META = "meta";

export const keyOf = (type, id) => `${type}:${id}`;

function openDb(name) {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(name, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore("records");
      req.result.createObjectStore("pending", { keyPath: "key" });
      req.result.createObjectStore(META);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function openStore(name = "keyra-account") {
  const db = await openDb(name);
  let tail = Promise.resolve();
  let generation = 0;

  // Runs `fn(tx)` in one transaction; resolves with what `fn` returned once it is committed.
  function transact(stores, mode, fn, options) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(stores, mode, options);
      let result;
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => reject(tx.error ?? new Error("store_aborted"));
      try {
        result = fn(tx);
      } catch (e) {
        reject(e);
        tx.abort(); // otherwise the writes made before the throw would be committed
      }
    });
  }

  // Both lists from one transaction: an item moving between them is never missed.
  async function snapshot() {
    const [records, pending] = await transact(["records", "pending"], "readonly", (tx) => [
      tx.objectStore("records").getAll(),
      tx.objectStore("pending").getAll(),
    ]);
    return { records: records.result, pending: pending.result };
  }

  function assertGeneration(expected) {
    if (expected !== undefined && expected !== generation) throw new KeyraError("store_cleared");
  }

  return {
    /** Changes whenever the store is cleared. */
    get generation() {
      return generation;
    },

    /**
     * Runs `fn` alone: every read-modify-write of the local data goes through here. Never
     * nest it and never hold it across a network call. The methods below do not take it.
     */
    exclusive(fn) {
      const run = tail.then(fn);
      tail = run.catch(() => {});
      return run;
    },

    async getMeta() {
      const req = await transact([META], "readonly", (tx) => tx.objectStore(META).get(META));
      return req.result ?? {};
    },

    async setMeta(patch) {
      await transact([META], "readwrite", (tx) => mergeMeta(tx, patch));
    },

    snapshot,

    async allRecords() {
      return (await transact(["records"], "readonly", (tx) => tx.objectStore("records").getAll())).result;
    },

    async allPending() {
      return (await transact(["pending"], "readonly", (tx) => tx.objectStore("pending").getAll())).result;
    },

    /**
     * Stores an edit `{ key, id, type, nonce, ciphertext }`. Its baseRevision is the revision
     * the edit started from: an earlier pending edit's, else the stored record's, else 0.
     */
    async putPending(p) {
      await transact(["records", "pending"], "readwrite", (tx) => {
        const pending = tx.objectStore("pending");
        const prev = pending.get(p.key);
        const record = tx.objectStore("records").get(p.key);
        record.onsuccess = () => {
          pending.put({ ...p, baseRevision: prev.result?.baseRevision ?? record.result?.revision ?? 0 });
        };
      }, { durability: "strict" }); // the only copy of the user's edit
    },

    /** Applies a complete pull together with its cursor. Pending edits are not touched. */
    async applyPull({ upserts, removeKeys, cursor, generation: expected }) {
      assertGeneration(expected);
      await transact(["records", META], "readwrite", (tx) => {
        const records = tx.objectStore("records");
        for (const key of removeKeys) records.delete(key);
        for (const r of upserts) records.put(r, keyOf(r.type, r.id));
        mergeMeta(tx, { cursor });
      });
    },

    /**
     * Records the server's answer to one pushed edit. `sentNonce` tells whether the pending
     * edit is still the pushed one or was replaced by a newer edit meanwhile.
     *
     * outcome "accepted": the server holds what was sent, as `record`. The sent edit is done;
     * a newer one was made on top of it, so it continues from the record's revision.
     *
     * outcome "conflict": the server holds something else, `record` (null: nothing). The sent
     * edit becomes `pending`, the merged version to push next (null: the server's version
     * won). A newer edit has not seen the server's version, so it stays exactly as it is: its
     * old baseRevision makes the next push conflict and merge. Moving it would silently
     * overwrite the other device's change.
     */
    async settle({ key, sentNonce, outcome, record, pending = null, generation: expected }) {
      assertGeneration(expected);
      await transact(["records", "pending"], "readwrite", (tx) => {
        const records = tx.objectStore("records");
        const edits = tx.objectStore("pending");
        if (record) records.put(record, key);
        else records.delete(key);
        const req = edits.get(key);
        req.onsuccess = () => {
          const current = req.result;
          if (!current) return;
          if (current.nonce !== sentNonce) {
            if (outcome === "accepted") edits.put({ ...current, baseRevision: record.revision });
          } else if (outcome === "conflict" && pending) {
            edits.put(pending);
          } else {
            edits.delete(key);
          }
        };
      });
    },

    /** Empties everything. A sync still in flight fails with "store_cleared" instead of writing. */
    async clear() {
      generation++;
      await transact(["records", "pending", META], "readwrite", (tx) => {
        for (const s of ["records", "pending", META]) tx.objectStore(s).clear();
      });
    },
  };
}

function mergeMeta(tx, patch) {
  const store = tx.objectStore(META);
  const req = store.get(META);
  req.onsuccess = () => store.put({ ...req.result, ...patch }, META);
}
