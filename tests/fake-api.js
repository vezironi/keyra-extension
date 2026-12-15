// keyra-server's sign-in, session and sync routes (../keyra-server/protocol/API.md) over the
// in-memory sync of fake-server.js. `handle` is the whole HTTP surface; `fetch` wraps it.
import { hkdf } from "../src/vendor/noble/hashes/hkdf.js";
import { sha256 } from "../src/vendor/noble/hashes/sha2.js";
import { readFileSync } from "node:fs";
import { b64, unb64 } from "../src/lib/account/crypto.js";
import { xchacha20poly1305 } from "../src/vendor/noble/ciphers/chacha.js";
import { FakeServer } from "./fake-server.js";

export const vectors = JSON.parse(readFileSync(new URL("./vectors.json", import.meta.url), "utf8"));
export const SERVER = "https://api.example.test";
export const EMAIL = "ann@mail.com";
export const PASSWORD = vectors.password;

/** The vault key wrapped with a key, as the server stores it. */
export function wrap(wrapKey, vaultKey) {
  const nonce = new Uint8Array(24).fill(3);
  return { nonce: b64(nonce), ciphertext: b64(xchacha20poly1305(wrapKey, nonce, new TextEncoder().encode("keyra-vaultkey-v1")).encrypt(vaultKey)) };
}

/** Password material for NFC `unicode.passwordNfd`: a second password without a second KDF run. */
export function secondPassword(vaultKey) {
  const part = (info) => hkdf(sha256, unb64(vectors.unicode.master), new Uint8Array(0), new TextEncoder().encode(info), 32);
  return { password: vectors.unicode.passwordNfd, authKey: b64(part("keyra-auth-v1")), wrappedVaultKey: wrap(part("keyra-wrap-v1"), vaultKey) };
}

export class FakeApi {
  account = { email: EMAIL, kdf: vectors.kdf, kdfSalt: vectors.salt, authKey: vectors.authKey, wrappedVaultKey: vectors.wrappedVaultKey };
  /** A 2FA code turns two-step verification on. */
  code = null;
  sessions = new Map();
  /** Requests as received: { path, body }. */
  calls = [];
  online = true;
  /** Async hooks per request: before it is processed, and before its response arrives. */
  before = async () => {};
  after = async () => {};
  /** Answers instead of the sync routes: { status, body }. */
  syncError = null;
  #n = 0;
  #challenges = new Set();

  constructor(vaultKey = unb64(vectors.vaultKey)) {
    this.sync = new FakeServer(vaultKey);
  }

  paths() {
    return this.calls.map((c) => c.path);
  }

  count(path) {
    return this.calls.filter((c) => c.path === path).length;
  }

  #issue(id, deviceName) {
    const n = ++this.#n;
    const session = { id, deviceName, access: `access-${n}`, refresh: `refresh-${n}`, used: this.sessions.get(id)?.used ?? [] };
    this.sessions.set(id, session);
    return { accessToken: session.access, refreshToken: session.refresh, expiresIn: 900, sessionId: id };
  }

  #login(deviceName) {
    return { ...this.#issue(`session-${this.#n + 1}`, deviceName), wrappedVaultKey: this.account.wrappedVaultKey };
  }

  expireAccessTokens() {
    for (const s of this.sessions.values()) s.access = `expired-${++this.#n}`;
  }

  handle(method, url, body, token) {
    const { pathname: path, searchParams } = new URL(url, SERVER);
    this.calls.push({ path, body });
    const error = (status, code) => ({ status, body: { error: code } });
    const ok = (value) => ({ status: 200, body: value });
    switch (path) {
      case "/v1/auth/prelogin":
        return ok({ kdf: this.account.kdf, kdfSalt: this.account.kdfSalt });
      case "/v1/auth/login": {
        if (body.email !== this.account.email || body.authKey !== this.account.authKey) return error(401, "invalid_credentials");
        if (!this.code) return ok(this.#login(body.deviceName));
        const challenge = `challenge-${++this.#n}`;
        this.#challenges.add(challenge);
        return ok({ twoFactorRequired: true, challenge });
      }
      case "/v1/auth/login/2fa":
        if (!this.#challenges.has(body.challenge)) return error(401, "invalid_challenge");
        if (body.code !== this.code) return error(401, "invalid_code");
        this.#challenges.delete(body.challenge);
        return ok(this.#login("2fa"));
      case "/v1/auth/refresh": {
        for (const s of this.sessions.values()) {
          if (s.refresh === body.refreshToken) {
            s.used.push(s.refresh);
            return ok(this.#issue(s.id, s.deviceName));
          }
          if (s.used.includes(body.refreshToken)) {
            this.sessions.delete(s.id);
            return error(401, "session_revoked");
          }
        }
        return error(401, "invalid_refresh_token");
      }
    }
    const session = [...this.sessions.values()].find((s) => s.access === token);
    if (!session) return error(401, "unauthorized");
    if (path === "/v1/auth/logout") {
      this.sessions.delete(session.id);
      return ok({});
    }
    if (path !== "/v1/sync") return error(404, "not_found");
    if (this.syncError) return this.syncError;
    try {
      return ok(method === "GET" ? this.sync.pull(Number(searchParams.get("since")), searchParams.has("resume")) : this.sync.push(body.changes));
    } catch (e) {
      return error(400, e.code ?? "internal_error");
    }
  }

  fetch = async (url, init) => {
    const { pathname } = new URL(url);
    if (!this.online) throw new TypeError("network down");
    await this.before(pathname);
    const res = this.handle(init.method, url, init.body && JSON.parse(init.body), init.headers.authorization?.slice(7));
    const text = JSON.stringify(res.body);
    await this.after(pathname);
    if (!this.online) throw new TypeError("network down");
    return new Response(text, { status: res.status });
  };
}
