import test from "node:test";
import assert from "node:assert/strict";
import { canonicalJson, resolve } from "../src/lib/account/merge.js";

const T1 = "2026-01-01T00:00:00.000Z";
const T2 = "2026-02-01T00:00:00.000Z";
const login = (password, updatedAt, extra = {}) =>
  canonicalJson({ type: "login", id: "i1", password, passwordHistory: [], updatedAt, ...extra });
const edit = (plain) => ({ deleted: false, plain });
const tomb = { deleted: true };
const att = (id) => ({ id, name: `${id}.pdf`, fileKey: "AAAA" });

test("canonicalJson sorts keys, keeps arrays, drops undefined, keeps odd keys", () => {
  assert.equal(canonicalJson({ b: [2, { d: 1, c: null }], a: undefined, A: "x" }), '{"A":"x","b":[2,{"c":null,"d":1}]}');
  assert.equal(canonicalJson(JSON.parse('{"b":1,"__proto__":{"x":1}}')), '{"__proto__":{"x":1},"b":1}');
});

test("later updatedAt wins, ties and unparseable dates go to the server", () => {
  const a = login("a", T1);
  const b = login("a", T2);
  assert.deepEqual(resolve("item", edit(b), edit(a)), { winner: "local", plain: b, changed: false });
  assert.deepEqual(resolve("item", edit(a), edit(b)), { winner: "server", plain: b, changed: false });
  const s = login("a", "2026-01-01T00:00:00Z", { name: "S" });
  assert.equal(resolve("item", edit(a), edit(s)).winner, "server");
  assert.equal(resolve("item", edit(login("a", "nope")), edit(login("a", undefined))).winner, "server");
});

test("the losing password goes into the winner's history once, capped at 10", () => {
  const history = Array.from({ length: 10 }, (_, n) => ({ password: `p${n}`, date: T1 }));
  const newer = login("new", T2, { passwordHistory: history });
  const older = login("old", T1);
  for (const [local, server, winner] of [[newer, older, "local"], [older, newer, "server"]]) {
    const r = resolve("item", edit(local), edit(server));
    assert.equal(r.winner, winner);
    assert.equal(r.changed, true);
    const h = JSON.parse(r.plain).passwordHistory;
    assert.equal(h.length, 10);
    assert.equal(h[0].password, "p1");
    assert.deepEqual(h[9], { password: "old", date: T1 });
    assert.equal(resolve("item", edit(r.plain), edit(older)).plain, r.plain, "resolving again adds nothing");
  }
  assert.equal(resolve("item", edit(login("", T2)), edit(older)).changed, false);
});

test("edit beats tombstone, two tombstones go to the server", () => {
  const e = login("a", T1);
  assert.deepEqual(resolve("item", edit(e), tomb), { winner: "local", plain: e, changed: false });
  assert.deepEqual(resolve("item", tomb, edit(e)), { winner: "server", plain: e, changed: false });
  assert.deepEqual(resolve("item", tomb, tomb), { winner: "server", changed: false });
});

test("the winner keeps the loser's attachments", () => {
  const local = login("a", T1, { attachments: [att("a"), att("p")] });
  const server = login("a", T2, { attachments: [att("b"), att("a")] });
  const r = resolve("item", edit(local), edit(server));
  assert.equal(r.winner, "server");
  assert.equal(r.changed, true);
  assert.deepEqual(JSON.parse(r.plain).attachments.map((a) => a.id), ["b", "a", "p"]);
  assert.equal(resolve("folder", edit(local), edit(server)).changed, false);
});

test("unparseable JSON loses", () => {
  const ok = login("a", T1);
  assert.equal(resolve("item", edit("{oops"), edit(ok)).winner, "server");
  assert.equal(resolve("item", edit(ok), edit("{oops")).winner, "local");
});
