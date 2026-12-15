// keyra-server's sync semantics in memory (../keyra-server/protocol/API.md "Sync"), holding
// records encrypted with the real crypto. `client()` has the shape of createClient().
import { open, recordAad, seal } from "../src/lib/account/crypto.js";
import { ApiError } from "../src/lib/account/api.js";

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const TYPES = ["item", "folder", "collection", "subscription", "prefs"];
const PAGE_SIZE = 1000;
const copy = (v) => JSON.parse(JSON.stringify(v));
const bytes = (b64) => Buffer.from(b64, "base64").length;

export class FakeServer {
  seq = 0;
  purgedSeq = 0;
  records = new Map();
  /** Requests as received: { since, resume } and arrays of changes. */
  pulls = [];
  pushes = [];
  /** Async hooks: before a request is processed, and after it but before its response arrives. */
  before = async () => {};
  after = async () => {};
  #drop = false;

  constructor(key) {
    this.key = key;
  }

  dropNextPushResponse() {
    this.#drop = true;
  }

  client() {
    const call = async (kind, fn) => {
      await this.before(kind);
      const res = copy(fn());
      await this.after(kind);
      if (kind === "push" && this.#drop) {
        this.#drop = false;
        throw new ApiError("offline");
      }
      return res;
    };
    return {
      pull: (since, resume) => call("pull", () => this.pull(since, resume)),
      push: (changes) => call("push", () => this.push(copy(changes))),
    };
  }

  pull(since, resume) {
    this.pulls.push({ since, resume });
    const fullResync = since === 0 || since > this.seq || (since < this.purgedSeq && !resume);
    const rows = [...this.records.values()]
      .filter((r) => (fullResync ? !r.deleted : r.seq > since))
      .sort((a, b) => a.seq - b.seq);
    const hasMore = rows.length > PAGE_SIZE;
    const records = rows.slice(0, PAGE_SIZE);
    return { seq: hasMore ? records.at(-1).seq : this.seq, fullResync, hasMore, records };
  }

  push(changes) {
    if (JSON.stringify({ changes }).length > 4 * 1024 * 1024) throw new ApiError("payload_too_large");
    if (changes.length > 500) throw new ApiError("invalid_request");
    if (new Set(changes.map((c) => c.id)).size !== changes.length) throw new ApiError("duplicate_id");
    for (const c of changes) {
      if (!ID.test(c.id)) throw new ApiError("invalid_id");
      const blobOk = c.deleted ? c.nonce === "" && c.ciphertext === ""
        : bytes(c.nonce) === 24 && bytes(c.ciphertext) >= 16 && bytes(c.ciphertext) <= 1024 * 1024;
      if (!TYPES.includes(c.type) || !Number.isInteger(c.baseRevision) || c.baseRevision < 0
        || typeof c.deleted !== "boolean" || c.keyId !== null || !blobOk) throw new ApiError("invalid_request");
    }
    this.pushes.push(changes);
    const accepted = [];
    const conflicts = [];
    for (const { baseRevision, ...c } of changes) {
      const cur = this.records.get(c.id);
      if ((cur && cur.type !== c.type) || baseRevision !== (cur?.revision ?? 0)) {
        conflicts.push(cur ?? { id: c.id, type: c.type, revision: 0, seq: 0, deleted: true, keyId: null, nonce: "", ciphertext: "" });
        continue;
      }
      const rec = { ...c, revision: baseRevision + 1, seq: ++this.seq };
      this.records.set(c.id, rec);
      accepted.push({ id: rec.id, revision: rec.revision, seq: rec.seq });
    }
    return { seq: this.seq, accepted, conflicts };
  }

  /** Another device writes an item (or any plaintext under another type). */
  write(item, type = "item") {
    return this.#force({ id: item.id, type, deleted: false, ...seal(this.key, JSON.stringify(item), recordAad(type, item.id)) });
  }

  /** Another device deletes a record. */
  remove(id) {
    return this.#force({ id, type: this.records.get(id).type, deleted: true, nonce: "", ciphertext: "" });
  }

  /** Stores a live item record nobody can open. */
  writeBroken(id) {
    return this.#force({ id, type: "item", deleted: false, ...seal(new Uint8Array(32), "{}", "other") });
  }

  #force(rec) {
    const full = { ...rec, keyId: null, revision: (this.records.get(rec.id)?.revision ?? 0) + 1, seq: ++this.seq };
    this.records.set(rec.id, full);
    return full;
  }

  /** The retention job: drops tombstones. */
  purge() {
    for (const [id, r] of this.records) {
      if (!r.deleted) continue;
      this.records.delete(id);
      this.purgedSeq = Math.max(this.purgedSeq, r.seq);
    }
  }

  liveItems() {
    return [...this.records.values()].filter((r) => r.type === "item" && !r.deleted);
  }

  plain(id) {
    const r = this.records.get(id);
    return JSON.parse(open(this.key, r, recordAad(r.type, id)));
  }
}
