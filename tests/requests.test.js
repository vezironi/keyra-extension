import test from "node:test";
import assert from "node:assert/strict";
import { handleRequest } from "../src/lib/account/requests.js";
import { generateTotp, parseTotp } from "../src/lib/totp.js";
import { siteMatch } from "../src/lib/domain.js";
import { KeyraError } from "../src/lib/keyra.js";

const NOW = Date.parse("2026-12-15T10:00:00.000Z");
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

const base = { folderId: null, collectionIds: [], favorite: false, notes: "", fields: [], attachments: [], createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z" };
const login = (o) => ({ ...base, type: "login", id: "l1", name: "Example", username: "ann", password: "pw", urls: ["https://example.com"], totp: "", passwordUpdatedAt: base.createdAt, passwordHistory: [], ...o });
const card = (o) => ({ ...base, type: "card", id: "c1", name: "Visa", cardholder: "Ann", number: "4111 1111 1111 1234", brand: "visa", expMonth: "3", expYear: "2030", cvv: "123", bank: "", color: "graphite", kind: "credit", ...o });
const identity = (o) => ({ ...base, type: "identity", id: "i1", name: "Me", firstName: "Ann", lastName: "Lee", email: "a@b.c", phone: "1", nationalId: "2", birthDate: "2000-01-01", company: "", address: "x", city: "y", postalCode: "z", country: "tr", ...o });
const run = (req, items, now = NOW) => handleRequest(req, items, now);
const code = async (p) => p.then(() => null, (e) => (e instanceof KeyraError ? e.code : "other"));

const b32 = (s) => {
  const A = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const c of Buffer.from(s)) bits += c.toString(2).padStart(8, "0");
  return bits.match(/.{1,5}/g).map((c) => A[parseInt(c.padEnd(5, "0"), 2)]).join("");
};

test("siteMatch ranks host, site and others", () => {
  assert.equal(siteMatch("https://www.example.com", "https://example.com/x"), 2);
  assert.equal(siteMatch("https://accounts.example.com", "https://mail.example.com"), 1);
  assert.equal(siteMatch("https://example.org", "https://example.com"), 0);
  assert.equal(siteMatch("example.com", "https://example.com"), 2);
  assert.equal(siteMatch("", "https://example.com"), 0);
});

test("totp matches RFC 6238 vectors for all algorithms", async () => {
  const cases = [
    ["SHA1", "12345678901234567890", "94287082"],
    ["SHA256", "12345678901234567890123456789012", "46119246"],
    ["SHA512", "1234567890123456789012345678901234567890123456789012345678901234", "90693936"],
  ];
  for (const [algo, secret, expected] of cases) {
    const cfg = parseTotp(`otpauth://totp/x?secret=${b32(secret)}&digits=8&algorithm=${algo}`);
    assert.equal(await generateTotp(cfg, 59000), expected, algo);
  }
  assert.equal(await generateTotp(parseTotp(b32("12345678901234567890")), 59000), "287082");
});

test("malformed otpauth values count as no secret", () => {
  const s = b32("12345678901234567890");
  for (const q of ["period=0", "period=abc", "period=-5", "digits=abc", "digits=0", "digits=20", "digits=5"]) {
    assert.equal(parseTotp(`otpauth://totp/x?secret=${s}&${q}`), null, q);
  }
  assert.equal(parseTotp("otpauth://totp/x?secret="), null);
  assert.equal(parseTotp("otpauth://totp/x?secret=!!!"), null);
  assert.equal(parseTotp("otpauth://totp/x"), null);
  assert.equal(parseTotp(""), null);
  assert.equal(parseTotp(undefined), null);
  assert.equal(parseTotp(5), null);
});

test("logins are sorted by host match, favorite, then name; summaries hold no secrets", async () => {
  const items = [
    login({ id: "a", name: "B site", urls: ["https://mail.example.com"] }),
    login({ id: "b", name: "A site", urls: ["https://login.example.com"] }),
    login({ id: "c", name: "Z fav", urls: ["https://shop.example.com"], favorite: true }),
    login({ id: "d", name: "Exact", urls: ["https://example.com"] }),
    login({ id: "e", name: "Other", urls: ["https://other.org"] }),
    card({ id: "x", urls: ["https://example.com"] }),
  ];
  const { result, put } = await run({ type: "logins", url: "https://example.com/login" }, items);
  assert.deepEqual(result.map((r) => r.id), ["d", "c", "b", "a"]);
  assert.equal(put, undefined);
  for (const r of result) {
    assert.equal("password" in r, false);
    assert.deepEqual(Object.keys(r).sort(), ["favorite", "hasTotp", "id", "name", "url", "username"]);
  }
});

test("items lists summaries without secrets", async () => {
  const { result } = await run({ type: "items" }, [login({ totp: b32("abcdefghij") }), card(), identity()]);
  assert.equal(result.logins[0].hasTotp, true);
  assert.equal("password" in result.logins[0], false);
  assert.deepEqual(result.cards, [{ id: "c1", name: "Visa", brand: "visa", last4: "1234", cardholder: "Ann", exp: "03/30" }]);
  assert.equal("number" in result.cards[0], false);
  assert.deepEqual(result.identities, [{ id: "i1", name: "Me", fullName: "Ann Lee", email: "a@b.c" }]);
});

test("login returns the password and totp", async () => {
  const { result } = await run({ type: "login", id: "l1" }, [login({ totp: b32("12345678901234567890") })]);
  assert.equal(result.password, "pw");
  assert.equal(result.totp.period, 30);
  assert.equal(result.totp.remaining, 30 - (Math.floor(NOW / 1000) % 30));
  assert.match(result.totp.code, /^\d{6}$/);
  assert.equal((await run({ type: "login", id: "l1" }, [login()])).result.totp, null);
  assert.equal(await code(run({ type: "login", id: "nope" }, [login()])), "not_found");
  assert.equal(await code(run({ type: "login", id: "c1" }, [card()])), "not_found");
});

test("totp request", async () => {
  const items = [login({ totp: b32("12345678901234567890") }), login({ id: "l2" })];
  const { result } = await run({ type: "totp", id: "l1" }, items, 59000);
  assert.deepEqual(result, { code: "287082", period: 30, remaining: 1 });
  assert.equal(await code(run({ type: "totp", id: "l2" }, items)), "not_found");
});

test("card and identity return full details", async () => {
  const c = (await run({ type: "card", id: "c1" }, [card()])).result;
  assert.deepEqual(c, { id: "c1", name: "Visa", brand: "visa", last4: "1234", cardholder: "Ann", exp: "03/30", number: "4111111111111234", expMonth: "3", expYear: "2030", cvv: "123" });
  const i = (await run({ type: "identity", id: "i1" }, [identity()])).result;
  assert.equal(i.fullName, "Ann Lee");
  assert.equal(i.nationalId, "2");
  assert.equal(i.country, "tr");
  assert.equal(await code(run({ type: "card", id: "x" }, [card()])), "not_found");
  assert.equal(await code(run({ type: "identity", id: "c1" }, [card()])), "not_found");
});

test("check: exists, changed, new", async () => {
  const items = [login({ id: "a", username: "Ann", password: "pw" }), login({ id: "b", name: "Other", username: "bob", password: "bobpw" })];
  const check = async (o) => (await run({ type: "check", url: "https://example.com/x", username: "ann", password: "pw", ...o }, items)).result;
  assert.deepEqual(await check({}), { status: "exists" });
  assert.deepEqual(await check({ username: "" }), { status: "exists" });
  assert.deepEqual(await check({ password: "new" }), { status: "changed", id: "a", name: "Example" });
  assert.deepEqual(await check({ username: "", password: "new", currentPassword: "bobpw" }), { status: "changed", id: "b", name: "Other" });
  assert.deepEqual(await check({ username: "zed", password: "new" }), { status: "new", name: "example.com" });
  assert.deepEqual(await check({ url: "https://unknown.net", password: "new" }), { status: "new", name: "unknown.net" });
});

test("save creates a login with the app's new-item fields", async () => {
  const items = [login()];
  const { result, put } = await run({ type: "save", url: "https://www.Example.com:8443/path?q=1", username: "  me  ", password: "secret" }, items);
  assert.match(put.id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.deepEqual(result, { id: put.id });
  assert.deepEqual(put, {
    id: put.id, name: "example.com", folderId: null, collectionIds: [], favorite: false, notes: "", fields: [], attachments: [],
    createdAt: "2026-12-15T10:00:00.000Z", updatedAt: "2026-12-15T10:00:00.000Z", type: "login", username: "me", password: "secret",
    urls: ["https://www.example.com:8443"], totp: "", passwordUpdatedAt: "2026-12-15T10:00:00.000Z", passwordHistory: [],
  });
  assert.equal(items.length, 1);
});

test("save rejects bad input", async () => {
  const ok = { type: "save", url: "https://example.com", username: "a", password: "p" };
  for (const o of [{ url: "chrome://settings" }, { url: "nonsense" }, { password: "" }, { password: "x".repeat(4097) }, { username: "x".repeat(4097) }, { username: 5 }, { password: null }, { url: 3 }]) {
    assert.equal(await code(run({ ...ok, ...o }, [])), "bad_request", JSON.stringify(o).slice(0, 40));
  }
  assert.ok((await run({ ...ok, password: "x".repeat(4096) }, [])).put);
});

test("update keeps unknown fields and adds history", async () => {
  const input = { ...login({ password: "old", futureField: 1 }) };
  const snapshot = structuredClone(input);
  const { put, result } = await run({ type: "update", id: "l1", password: "new" }, [input]);
  assert.deepEqual(result, {});
  assert.equal(put.futureField, 1);
  assert.equal(put.password, "new");
  assert.deepEqual(put.passwordHistory.at(-1), { password: "old", date: "2026-12-15T10:00:00.000Z" });
  assert.equal(put.passwordUpdatedAt, "2026-12-15T10:00:00.000Z");
  assert.equal(put.updatedAt, "2026-12-15T10:00:00.000Z");
  assert.deepEqual(input, snapshot);
});

test("update caps history at 10, fills a missing username, and ignores an unchanged password", async () => {
  const history = Array.from({ length: 10 }, (_, n) => ({ password: `p${n}`, date: base.createdAt }));
  const { put } = await run({ type: "update", id: "l1", password: "new" }, [login({ passwordHistory: history })]);
  assert.equal(put.passwordHistory.length, 10);
  assert.equal(put.passwordHistory[0].password, "p1");
  assert.equal(put.passwordHistory.at(-1).password, "pw");

  const named = await run({ type: "update", id: "l1", password: "pw", username: " me " }, [login({ username: "" })]);
  assert.equal(named.put.username, "me");
  assert.equal(named.put.passwordHistory.length, 0);
  assert.equal(named.put.passwordUpdatedAt, base.createdAt);

  assert.equal((await run({ type: "update", id: "l1", password: "pw", username: "other" }, [login()])).put, undefined);
  assert.equal((await run({ type: "update", id: "l1", password: "pw" }, [login({ username: "" })])).put, undefined);
});

test("update moves updatedAt forward even when this clock is behind", async () => {
  const future = "2027-06-01T00:00:00.000Z";
  const { put } = await run({ type: "update", id: "l1", password: "new" }, [login({ updatedAt: future })]);
  assert.equal(put.updatedAt, "2027-06-01T00:00:00.001Z");
  assert.match(put.updatedAt, ISO);
  const odd = await run({ type: "update", id: "l1", password: "new" }, [login({ updatedAt: undefined })]);
  assert.equal(odd.put.updatedAt, "2026-12-15T10:00:00.000Z");
});

test("update validates", async () => {
  assert.equal(await code(run({ type: "update", id: "zz", password: "n" }, [login()])), "not_found");
  assert.equal(await code(run({ type: "update", id: "l1", password: "" }, [login()])), "bad_request");
  assert.equal(await code(run({ type: "update", id: "l1", password: "x".repeat(4097) }, [login()])), "bad_request");
  assert.equal(await code(run({ type: "update", id: "l1", password: "n", username: 4 }, [login()])), "bad_request");
});

test("trashed items are never returned or changed", async () => {
  const items = [login({ id: "t", deletedAt: "2026-12-01T00:00:00.000Z", password: "trashpw" }), card({ id: "tc", deletedAt: "2026-12-01T00:00:00.000Z" })];
  assert.deepEqual((await run({ type: "logins", url: "https://example.com" }, items)).result, []);
  const all = (await run({ type: "items" }, items)).result;
  assert.deepEqual(all, { logins: [], cards: [], identities: [] });
  for (const req of [{ type: "login", id: "t" }, { type: "totp", id: "t" }, { type: "card", id: "tc" }, { type: "update", id: "t", password: "n" }]) {
    assert.equal(await code(run(req, items)), "not_found", req.type);
  }
  const check = await run({ type: "check", url: "https://example.com", username: "ann", password: "trashpw" }, items);
  assert.equal(check.result.status, "new");
});

test("odd records do not break list requests, and unknown types are ignored", async () => {
  const items = [
    null, 5, "str",
    { type: "login", id: "m1" },
    { type: "login", id: "m2", name: 7, username: null, password: 9, urls: "https://example.com", totp: 4, passwordHistory: "x", favorite: "yes" },
    { type: "login", id: "m3", urls: [null, 3, "https://example.com"] },
    { type: "card", id: "m4", number: 12, expMonth: 3, expYear: null },
    { type: "identity", id: "m5", firstName: 1 },
    { type: "passkey", id: "m6", urls: ["https://example.com"] },
    { type: "login", urls: ["https://example.com"] },
    login(),
  ];
  const { result } = await run({ type: "logins", url: "https://example.com" }, items);
  assert.deepEqual(result.map((r) => r.id).sort(), ["l1", "m3"]);
  const all = (await run({ type: "items" }, items)).result;
  assert.equal(all.logins.length, 4);
  assert.deepEqual(all.cards, [{ id: "m4", name: "", brand: "", last4: "", cardholder: "", exp: "" }]);
  assert.equal(all.identities[0].fullName, "");
  const chk = await run({ type: "check", url: "https://example.com", username: "ann", password: "zz" }, items);
  assert.equal(chk.result.status, "changed");
  const up = await run({ type: "update", id: "m3", password: "n" }, items);
  assert.deepEqual(up.put.passwordHistory, []);
});

test("unknown types are bad_request; open and show are unsupported", async () => {
  assert.equal(await code(run({ type: "nope" }, [])), "bad_request");
  assert.equal(await code(run(null, [])), "bad_request");
  assert.equal(await code(run({ type: "logins" }, [])), "bad_request");
  assert.equal(await code(run({ type: "open", id: "l1" }, [login()])), "unsupported");
  assert.equal(await code(run({ type: "show" }, [])), "unsupported");
});

test("handleRequest does not mutate its input", async () => {
  const items = [login({ password: "old" }), card()];
  const snapshot = structuredClone(items);
  await run({ type: "update", id: "l1", password: "new" }, items);
  await run({ type: "save", url: "https://example.com", username: "a", password: "p" }, items);
  await run({ type: "items" }, items);
  assert.deepEqual(items, snapshot);
});
