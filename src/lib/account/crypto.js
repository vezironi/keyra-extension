// Keyra account crypto (protocol v1): Argon2id -> HKDF-SHA256 -> XChaCha20-Poly1305.
// Contract: ../keyra-server/protocol/PROTOCOL.md sections 1, 2 and 5.
import { argon2idAsync } from "../../vendor/noble/hashes/argon2.js";
import { hkdf } from "../../vendor/noble/hashes/hkdf.js";
import { sha256 } from "../../vendor/noble/hashes/sha2.js";
import { xchacha20poly1305 } from "../../vendor/noble/ciphers/chacha.js";

const enc = new TextEncoder();
const dec = new TextDecoder("utf-8", { fatal: true });
const EMPTY = new Uint8Array(0);
const VAULT_KEY_AAD = "keyra-vaultkey-v1";

export function b64(bytes) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(s);
}

export function unb64(text) {
  const s = atob(text);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

// Accepted server-supplied KDF range; anything weaker must stop the login.
export function checkKdf(kdf) {
  const ok = kdf && Number.isInteger(kdf.m) && Number.isInteger(kdf.t) && Number.isInteger(kdf.p)
    && kdf.m >= 65536 && kdf.m <= 1048576
    && kdf.t >= 3 && kdf.t <= 10
    && kdf.p === 1;
  if (!ok) throw new Error("weak_kdf");
}

export async function deriveKeys(password, saltB64, kdf) {
  checkKdf(kdf);
  const master = await argon2idAsync(enc.encode(password.normalize("NFC")), unb64(saltB64), {
    t: kdf.t, m: kdf.m, p: kdf.p, dkLen: 32,
  });
  const authKey = hkdf(sha256, master, EMPTY, enc.encode("keyra-auth-v1"), 32);
  const wrapKey = hkdf(sha256, master, EMPTY, enc.encode("keyra-wrap-v1"), 32);
  master.fill(0);
  return { authKey: b64(authKey), wrapKey };
}

export function seal(key, text, aad) {
  const nonce = crypto.getRandomValues(new Uint8Array(24));
  const ct = xchacha20poly1305(key, nonce, enc.encode(aad)).encrypt(enc.encode(text));
  return { nonce: b64(nonce), ciphertext: b64(ct) };
}

export function open(key, blob, aad) {
  const pt = xchacha20poly1305(key, unb64(blob.nonce), enc.encode(aad)).decrypt(unb64(blob.ciphertext));
  return dec.decode(pt);
}

export function unwrapVaultKey(wrapKey, wrapped) {
  return xchacha20poly1305(wrapKey, unb64(wrapped.nonce), enc.encode(VAULT_KEY_AAD))
    .decrypt(unb64(wrapped.ciphertext));
}

export function recordAad(type, id) {
  return `keyra-rec-v1|${type}|${id}`;
}
