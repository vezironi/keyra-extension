// Keyra account HTTP client. Contract: ../keyra-server/protocol/API.md.
// Errors never carry tokens, passwords, auth keys or emails.
import { KeyraError } from "../keyra.js";
import { checkKdf, deriveKeys } from "./crypto.js";

export const DEFAULT_SERVER = "https://api.keyra.live";

const TIMEOUT_MS = 20000;
/** A sync page is up to 1000 records, a push up to 4 MB: they may take longer on a slow line. */
const SYNC_TIMEOUT_MS = 60000;

// The codes in API.md. Any other answer becomes http_<status>: a server must not be able to
// produce the codes that mean something here, such as "vault_changed" or "locked".
const SERVER_CODES = new Set([
  "invalid_request", "invalid_email", "unauthorized", "not_found", "payload_too_large", "attachment_too_large", "rate_limited", "internal_error",
  "invalid_code", "email_taken", "invalid_credentials", "invalid_challenge", "invalid_refresh_token", "session_revoked",
  "invalid_recovery", "invalid_recovery_token", "totp_already_enabled", "totp_not_pending", "totp_not_enabled",
  "invalid_prefs_id", "duplicate_id", "invalid_id", "record_quota_exceeded",
  "attachment_exists", "quota_exceeded", "upload_incomplete", "invalid_signature",
]);

export class ApiError extends KeyraError {}

const fail = (code) => new ApiError(code);

export function parseServer(text) {
  let url;
  try {
    if (typeof text !== "string") throw 0;
    const t = text.trim();
    if (t.includes("?") || t.includes("#")) throw 0;
    url = new URL(t);
  } catch {
    throw fail("invalid_server");
  }
  const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
  const okScheme = url.protocol === "https:" || (url.protocol === "http:" && local);
  if (!okScheme || url.username || url.password || url.search || url.hash) throw fail("invalid_server");
  return url.origin + url.pathname.replace(/\/+$/, "");
}

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

// One HTTP exchange; resolves to the parsed JSON object of a 2xx answer.
async function send(fetchFn, server, method, path, { body, token, timeout = TIMEOUT_MS } = {}) {
  const headers = {};
  if (body !== undefined) headers["content-type"] = "application/json";
  if (token) headers.authorization = `Bearer ${token}`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  let status;
  let text;
  try {
    const res = await fetchFn(server + path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: "error",
      credentials: "omit",
      cache: "no-store",
      signal: ctrl.signal,
    });
    status = res.status;
    text = await res.text();
  } catch {
    throw fail("offline");
  } finally {
    clearTimeout(timer);
  }
  let data;
  try { data = JSON.parse(text); } catch { data = undefined; }
  if (status < 200 || status >= 300) {
    throw fail(isObj(data) && SERVER_CODES.has(data.error) ? data.error : `http_${status}`);
  }
  if (!isObj(data)) throw fail("bad_response");
  return data;
}

const resolveFetch = (f) => f || ((...a) => globalThis.fetch(...a));

const isTokens = (t) => isObj(t) && typeof t.accessToken === "string" && typeof t.refreshToken === "string";
const isWrapped = (w) => isObj(w) && typeof w.nonce === "string" && typeof w.ciphertext === "string";

function tokensOf(data) {
  const { accessToken, refreshToken, expiresIn, sessionId } = data;
  return { accessToken, refreshToken, expiresIn, sessionId };
}

export async function login({ server, email, password, deviceName, fetch }) {
  const base = parseServer(server);
  const f = resolveFetch(fetch);
  const mail = String(email).trim().toLowerCase();
  const pre = await send(f, base, "POST", "/v1/auth/prelogin", { body: { email: mail } });
  const { kdf, kdfSalt } = pre;
  if (typeof kdfSalt !== "string" || !isObj(kdf)) throw fail("bad_response");
  try {
    checkKdf(kdf);
  } catch {
    throw fail("weak_kdf");
  }
  let keys;
  try {
    keys = await deriveKeys(password, kdfSalt, kdf);
  } catch {
    throw fail("bad_response");
  }
  const res = await send(f, base, "POST", "/v1/auth/login", { body: { email: mail, authKey: keys.authKey, deviceName } });
  if (res.twoFactorRequired === true) {
    if (typeof res.challenge !== "string") throw fail("bad_response");
    return { challenge: res.challenge, wrapKey: keys.wrapKey, kdf, kdfSalt };
  }
  if (!isTokens(res) || !isWrapped(res.wrappedVaultKey)) throw fail("bad_response");
  return { tokens: tokensOf(res), wrappedVaultKey: res.wrappedVaultKey, wrapKey: keys.wrapKey, kdf, kdfSalt };
}

export async function login2fa({ server, challenge, code, fetch }) {
  const res = await send(resolveFetch(fetch), parseServer(server), "POST", "/v1/auth/login/2fa", { body: { challenge, code } });
  if (!isTokens(res) || !isWrapped(res.wrappedVaultKey)) throw fail("bad_response");
  return { tokens: tokensOf(res), wrappedVaultKey: res.wrappedVaultKey };
}

export function createClient({ server, getTokens, setTokens, fetch }) {
  const base = parseServer(server);
  const f = resolveFetch(fetch);
  let refreshing = null;

  // Shared by every request that needs a new access token, so the rotating
  // refresh token is spent exactly once.
  function refresh() {
    if (!refreshing) {
      refreshing = (async () => {
        const current = await getTokens();
        if (!current || !current.refreshToken) throw fail("relogin");
        let res;
        try {
          res = await send(f, base, "POST", "/v1/auth/refresh", { body: { refreshToken: current.refreshToken } });
        } catch (e) {
          if (e.code === "invalid_refresh_token" || e.code === "session_revoked") throw fail("relogin");
          throw e;
        }
        if (!isTokens(res)) throw fail("bad_response");
        const next = tokensOf(res);
        await setTokens(next);
        return next;
      })().finally(() => { refreshing = null; });
    }
    return refreshing;
  }

  async function authed(method, path, body, timeout) {
    let tokens = await getTokens();
    if (!tokens) throw fail("relogin");
    if (!tokens.accessToken) tokens = await refresh();
    const used = tokens.accessToken;
    try {
      return await send(f, base, method, path, { body, token: used, timeout });
    } catch (e) {
      if (e.code !== "unauthorized") throw e;
    }
    // Reuse tokens another request already rotated in; otherwise refresh.
    tokens = refreshing ? await refreshing : await getTokens();
    if (!tokens || !tokens.accessToken) throw fail("relogin");
    if (tokens.accessToken === used) tokens = await refresh();
    return send(f, base, method, path, { body, token: tokens.accessToken, timeout });
  }

  return {
    async pull(since, resume) {
      if (!Number.isInteger(since) || since < 0) throw fail("invalid_request");
      const res = await authed("GET", `/v1/sync?since=${since}${resume ? "&resume=1" : ""}`, undefined, SYNC_TIMEOUT_MS);
      const ok = Number.isInteger(res.seq) && Array.isArray(res.records)
        && typeof res.hasMore === "boolean" && typeof res.fullResync === "boolean";
      if (!ok) throw fail("bad_response");
      return res;
    },
    async push(changes) {
      const res = await authed("POST", "/v1/sync", { changes }, SYNC_TIMEOUT_MS);
      if (!Number.isInteger(res.seq) || !Array.isArray(res.accepted) || !Array.isArray(res.conflicts)) throw fail("bad_response");
      return res;
    },
    async logout() {
      await authed("POST", "/v1/auth/logout", {});
    },
  };
}
