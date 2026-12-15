import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { hkdf } from "../src/vendor/noble/hashes/hkdf.js";
import { sha256 } from "../src/vendor/noble/hashes/sha2.js";
import {
  deriveKeys, checkKdf, seal, open, unwrapVaultKey, recordAad, b64, unb64,
} from "../src/lib/account/crypto.js";

const v = JSON.parse(readFileSync(new URL("./vectors.json", import.meta.url), "utf8"));

test("vectors: keys", async () => {
  const k = await deriveKeys(v.password, v.salt, v.kdf);
  assert.equal(k.authKey, v.authKey);
  assert.equal(b64(k.wrapKey), v.wrapKey);
  assert.equal(b64(unwrapVaultKey(k.wrapKey, v.wrappedVaultKey)), v.vaultKey);
});

test("NFD password gives the NFC key", async () => {
  const k = await deriveKeys(v.unicode.passwordNfd, v.salt, v.kdf);
  const want = hkdf(sha256, unb64(v.unicode.master), new Uint8Array(0), new TextEncoder().encode("keyra-auth-v1"), 32);
  assert.equal(k.authKey, b64(want));
});

test("vectors: record blob opens with the record AAD", () => {
  const aad = recordAad("item", v.item.id);
  assert.equal(aad, v.item.aad);
  assert.equal(open(unb64(v.vaultKey), v.item.blob, aad), v.item.plaintext);
});

test("seal/open round trip; wrong aad throws", () => {
  const key = new Uint8Array(32).fill(7);
  const blob = seal(key, "héllo", "a");
  assert.equal(unb64(blob.nonce).length, 24);
  assert.equal(open(key, blob, "a"), "héllo");
  assert.throws(() => open(key, blob, "b"));
  assert.notEqual(seal(key, "x", "a").nonce, seal(key, "x", "a").nonce);
});

test("checkKdf", () => {
  checkKdf({ m: 65536, t: 3, p: 1 });
  checkKdf({ m: 1048576, t: 10, p: 1 });
  for (const bad of [
    { m: 65535, t: 3, p: 1 }, { m: 65536, t: 2, p: 1 },
    { m: 65536, t: 3, p: 2 }, { m: 1048577, t: 3, p: 1 }, { m: 65536, t: 11, p: 1 },
  ]) assert.throws(() => checkKdf(bad), /weak_kdf/);
});

test("deriveKeys rejects a weak kdf before deriving", async () => {
  await assert.rejects(deriveKeys("x", v.salt, { m: 8, t: 1, p: 1 }), /weak_kdf/);
});
