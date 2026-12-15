import test from "node:test";
import assert from "node:assert/strict";
import { ApiError, parseServer, login, login2fa, createClient } from "../src/lib/account/api.js";
import { KeyraError } from "../src/lib/keyra.js";

const SERVER = "https://api.example.test";
const GOOD_KDF = { m: 65536, t: 3, p: 1 };
const SALT = Buffer.alloc(16, 7).toString("base64");

function json(status, body) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

// Fake fetch driven by a handler(path, init, url) -> Response; records every call.
function fake(handler) {
  const calls = [];
  const f = async (url, init) => {
    const u = new URL(url);
    const path = u.pathname;
    calls.push({ path, init, url });
    return handler(path, init, u);
  };
  f.calls = calls;
  f.paths = () => calls.map((c) => c.path);
  f.count = (p) => calls.filter((c) => c.path === p).length;
  return f;
}

const TOKENS = (n) => ({ accessToken: `a${n}`, refreshToken: `r${n}`, expiresIn: 900, sessionId: "s" });

function store(initial) {
  const s = { tokens: initial, sets: [] };
  s.getTokens = async () => s.tokens;
  s.setTokens = async (t) => { await Promise.resolve(); s.sets.push(t); s.tokens = t; };
  return s;
}

const syncBody = { seq: 1, fullResync: false, hasMore: false, records: [] };

test("weak kdf stops before login", async () => {
  const f = fake(() => json(200, { kdfSalt: SALT, kdf: { m: 1024, t: 1, p: 1 } }));
  await assert.rejects(
    login({ server: SERVER, email: "a@b.co", password: "pw", deviceName: "d", fetch: f }),
    (e) => e instanceof ApiError && e instanceof KeyraError && e.code === "weak_kdf",
  );
  assert.deepEqual(f.paths(), ["/v1/auth/prelogin"]);
});

test("login normalises email, derives keys and returns tokens", async () => {
  let loginBody;
  const f = fake((path, init) => {
    if (path === "/v1/auth/prelogin") return json(200, { kdfSalt: SALT, kdf: GOOD_KDF });
    loginBody = JSON.parse(init.body);
    return json(200, { ...TOKENS(1), wrappedVaultKey: { nonce: "n", ciphertext: "c" } });
  });
  const r = await login({ server: SERVER + "/", email: "  Me@Mail.COM ", password: "pw", deviceName: "Dev", fetch: f });
  assert.equal(loginBody.email, "me@mail.com");
  assert.equal(loginBody.deviceName, "Dev");
  assert.equal(typeof loginBody.authKey, "string");
  assert.equal(JSON.parse(f.calls[0].init.body).email, "me@mail.com");
  assert.equal(f.calls[0].init.redirect, "error");
  assert.equal(f.calls[0].init.credentials, "omit");
  assert.equal(r.tokens.accessToken, "a1");
  assert.deepEqual(r.wrappedVaultKey, { nonce: "n", ciphertext: "c" });
  assert.ok(r.wrapKey instanceof Uint8Array);
  assert.deepEqual(r.kdf, GOOD_KDF);
  assert.equal(r.kdfSalt, SALT);
});

test("login with 2fa returns a challenge, login2fa finishes it", async () => {
  const f = fake((path) => {
    if (path === "/v1/auth/prelogin") return json(200, { kdfSalt: SALT, kdf: GOOD_KDF });
    if (path === "/v1/auth/login") return json(200, { twoFactorRequired: true, challenge: "ch" });
    return json(200, { ...TOKENS(2), wrappedVaultKey: { nonce: "n", ciphertext: "c" } });
  });
  const r = await login({ server: SERVER, email: "a@b.co", password: "pw", deviceName: "d", fetch: f });
  assert.equal(r.challenge, "ch");
  assert.equal(r.tokens, undefined);
  const r2 = await login2fa({ server: SERVER, challenge: "ch", code: "123456", fetch: f });
  assert.equal(r2.tokens.accessToken, "a2");
  assert.deepEqual(JSON.parse(f.calls.at(-1).init.body), { challenge: "ch", code: "123456" });
});

test("login surfaces the server error code", async () => {
  const f = fake((path) => (path === "/v1/auth/prelogin"
    ? json(200, { kdfSalt: SALT, kdf: GOOD_KDF }) : json(401, { error: "invalid_credentials" })));
  await assert.rejects(login({ server: SERVER, email: "a@b.co", password: "pw", deviceName: "d", fetch: f }),
    { code: "invalid_credentials" });
});

test("two parallel 401s refresh once", async () => {
  const st = store(TOKENS(1));
  const f = fake((path, init) => {
    if (path === "/v1/auth/refresh") return json(200, TOKENS(2));
    return init.headers.authorization === "Bearer a2" ? json(200, syncBody) : json(401, { error: "unauthorized" });
  });
  const client = createClient({ server: SERVER, ...st, fetch: f });
  await Promise.all([client.pull(0, false), client.pull(0, false)]);
  assert.equal(f.count("/v1/auth/refresh"), 1);
  assert.equal(st.sets.length, 1);
});

test("a late 401 with a replaced access token retries without refreshing again", async () => {
  const st = store(TOKENS(1));
  let release;
  const gate = new Promise((r) => { release = r; });
  const f = fake(async (path, init) => {
    if (path === "/v1/auth/refresh") return json(200, TOKENS(2));
    if (init.headers.authorization === "Bearer a2") return json(200, syncBody);
    if (f.count("/v1/sync") === 1) await gate; // first request answers 401 only after the refresh finished
    return json(401, { error: "unauthorized" });
  });
  const client = createClient({ server: SERVER, ...st, fetch: f });
  const slow = client.pull(0, false);
  const fast = client.pull(0, false);
  await fast;
  release();
  await slow;
  assert.equal(f.count("/v1/auth/refresh"), 1);
});

test("rotated tokens are stored before the retry", async () => {
  const st = store(TOKENS(1));
  let storedAtRetry;
  const f = fake((path, init) => {
    if (path === "/v1/auth/refresh") return json(200, TOKENS(2));
    if (init.headers.authorization === "Bearer a2") { storedAtRetry = st.tokens.accessToken; return json(200, syncBody); }
    return json(401, { error: "unauthorized" });
  });
  await createClient({ server: SERVER, ...st, fetch: f }).pull(0, false);
  assert.equal(storedAtRetry, "a2");
});

test("a request is retried at most once", async () => {
  const st = store(TOKENS(1));
  const f = fake((path) => (path === "/v1/auth/refresh" ? json(200, TOKENS(2)) : json(401, { error: "unauthorized" })));
  await assert.rejects(createClient({ server: SERVER, ...st, fetch: f }).pull(0, false), { code: "unauthorized" });
  assert.equal(f.count("/v1/sync"), 2);
  assert.equal(f.count("/v1/auth/refresh"), 1);
});

for (const code of ["invalid_refresh_token", "session_revoked"]) {
  test(`${code} surfaces as relogin`, async () => {
    const st = store(TOKENS(1));
    const f = fake((path) => (path === "/v1/auth/refresh" ? json(401, { error: code }) : json(401, { error: "unauthorized" })));
    await assert.rejects(createClient({ server: SERVER, ...st, fetch: f }).pull(0, false), { code: "relogin" });
  });
}

test("refresh failing offline keeps the tokens", async () => {
  const st = store(TOKENS(1));
  const f = fake((path) => {
    if (path === "/v1/auth/refresh") throw new TypeError("network down");
    return json(401, { error: "unauthorized" });
  });
  await assert.rejects(createClient({ server: SERVER, ...st, fetch: f }).pull(0, false), { code: "offline" });
  assert.equal(st.sets.length, 0);
  assert.equal(st.tokens.refreshToken, "r1");
});

test("refresh rate limited keeps its own code", async () => {
  const st = store(TOKENS(1));
  const f = fake((path) => (path === "/v1/auth/refresh" ? json(429, { error: "rate_limited" }) : json(401, { error: "unauthorized" })));
  await assert.rejects(createClient({ server: SERVER, ...st, fetch: f }).pull(0, false), { code: "rate_limited" });
  assert.equal(st.sets.length, 0);
});

test("no stored tokens means relogin", async () => {
  const f = fake(() => json(200, syncBody));
  await assert.rejects(createClient({ server: SERVER, ...store(null), fetch: f }).pull(0, false), { code: "relogin" });
  assert.equal(f.calls.length, 0);
});

test("pull builds the query and push posts changes", async () => {
  const st = store(TOKENS(1));
  const f = fake((path, init, u) => {
    if (init.method === "POST") return json(200, { seq: 5, accepted: [], conflicts: [] });
    return json(200, { ...syncBody, seq: 9 });
  });
  const client = createClient({ server: SERVER, ...st, fetch: f });
  const r = await client.pull(7, true);
  assert.equal(r.seq, 9);
  assert.equal(new URL(f.calls[0].url).search, "?since=7&resume=1");
  await client.pull(0, false);
  assert.equal(new URL(f.calls[1].url).search, "?since=0");
  const changes = [{ id: "x" }];
  const p = await client.push(changes);
  assert.deepEqual(p.accepted, []);
  assert.deepEqual(JSON.parse(f.calls[2].init.body), { changes });
  assert.equal(f.calls[2].init.headers["content-type"], "application/json");
});

test("logout posts with the access token", async () => {
  const st = store(TOKENS(1));
  const f = fake(() => json(200, {}));
  await createClient({ server: SERVER, ...st, fetch: f }).logout();
  assert.equal(f.calls[0].path, "/v1/auth/logout");
  assert.equal(f.calls[0].init.headers.authorization, "Bearer a1");
});

test("non-JSON error body gives a stable http_<status> code", async () => {
  const st = store(TOKENS(1));
  const f = fake(() => new Response("<html>bad gateway</html>", { status: 502 }));
  await assert.rejects(createClient({ server: SERVER, ...st, fetch: f }).pull(0, false), { code: "http_502" });
});

test("malformed success bodies are errors", async () => {
  const st = store(TOKENS(1));
  const bodies = [
    "not json", "{}", "null", JSON.stringify({ seq: "x", records: [] }),
    JSON.stringify({ ...syncBody, hasMore: undefined }), JSON.stringify({ ...syncBody, fullResync: "false" }),
  ];
  for (const body of bodies) {
    const f = fake(() => new Response(body, { status: 200 }));
    await assert.rejects(createClient({ server: SERVER, ...st, fetch: f }).pull(0, false), (e) => e instanceof ApiError && e.code === "bad_response");
  }
  const f = fake((path) => (path === "/v1/auth/prelogin" ? new Response("", { status: 200 }) : json(200, {})));
  await assert.rejects(login({ server: SERVER, email: "a@b.co", password: "p", deviceName: "d", fetch: f }), { code: "bad_response" });
});

test("timeout covers the body and maps to offline", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const f = async (url, init) => ({
    ok: true, status: 200,
    text: () => new Promise((_, reject) => init.signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")))),
  });
  const p = createClient({ server: SERVER, ...store(TOKENS(1)), fetch: f }).pull(0, false);
  await new Promise((r) => setImmediate(r));
  t.mock.timers.tick(20000);
  await assert.rejects(p, { code: "offline" });
});

test("errors never carry secrets", async () => {
  const f = fake((path) => (path === "/v1/auth/prelogin"
    ? json(200, { kdfSalt: SALT, kdf: GOOD_KDF }) : json(401, { error: "invalid_credentials" })));
  try {
    await login({ server: SERVER, email: "secret@mail.com", password: "hunter2", deviceName: "d", fetch: f });
    assert.fail("should reject");
  } catch (e) {
    assert.ok(!/secret@mail|hunter2/.test(e.message + e.stack));
  }
});

test("parseServer", () => {
  assert.equal(parseServer("https://x.com/"), "https://x.com");
  assert.equal(parseServer("  https://x.com "), "https://x.com");
  assert.equal(parseServer("http://127.0.0.1:8787"), "http://127.0.0.1:8787");
  assert.equal(parseServer("http://localhost:3000/"), "http://localhost:3000");
  for (const bad of ["http://x.com", "https://u:p@x.com", "https://x.com/?a=1", "https://x.com/#h", "https://x.com?", "ftp://x.com", "x.com", "", "javascript:alert(1)"]) {
    assert.throws(() => parseServer(bad), { code: "invalid_server" }, bad);
  }
  assert.throws(() => parseServer(null), { code: "invalid_server" });
});

test("invalid server is rejected by login and createClient", async () => {
  await assert.rejects(login({ server: "http://x.com", email: "a@b.co", password: "p", deviceName: "d", fetch: fake(() => json(200, {})) }), { code: "invalid_server" });
  assert.throws(() => createClient({ server: "http://x.com", ...store(null) }), { code: "invalid_server" });
});

test("a missing access token is refreshed first", async () => {
  const st = store({ accessToken: undefined, refreshToken: "r1" });
  const f = fake((path) => (path === "/v1/auth/refresh" ? json(200, TOKENS(2)) : json(200, syncBody)));
  await createClient({ server: SERVER, ...st, fetch: f }).pull(0, false);
  assert.deepEqual(f.paths(), ["/v1/auth/refresh", "/v1/sync"]);
  assert.equal(f.calls[1].init.headers.authorization, "Bearer a2");
});
