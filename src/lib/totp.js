// RFC 6238 TOTP; same behaviour as keyra-app/src/lib/totp.ts, but malformed values count as "no secret".

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

function base32Decode(input) {
  const clean = input.toUpperCase().replace(/[\s=-]/g, "");
  let bits = 0;
  let value = 0;
  const out = [];
  for (const ch of clean) {
    const idx = ALPHABET.indexOf(ch);
    if (idx === -1) throw new Error("invalid base32");
    value = ((value << 5) | idx) & 0xffff;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return new Uint8Array(out);
}

const ALGORITHMS = { SHA1: "SHA-1", SHA256: "SHA-256", SHA512: "SHA-512" };

/** Accepts a bare base32 secret or an `otpauth://totp/...` URI. Returns null when there is no usable secret. */
export function parseTotp(raw) {
  if (typeof raw !== "string") return null;
  const text = raw.trim();
  if (!text) return null;
  try {
    if (text.toLowerCase().startsWith("otpauth://")) {
      const params = new URL(text).searchParams;
      const secret = params.get("secret");
      if (!secret) return null;
      const key = base32Decode(secret);
      const digits = Number(params.get("digits") ?? 6);
      const period = Number(params.get("period") ?? 30);
      const algorithm = ALGORITHMS[(params.get("algorithm") ?? "SHA1").toUpperCase()] ?? "SHA-1";
      if (key.length === 0 || !Number.isInteger(digits) || digits < 6 || digits > 8) return null;
      if (!Number.isInteger(period) || period < 1) return null;
      return { secret: key, digits, period, algorithm };
    }
    const secret = base32Decode(text);
    if (secret.length === 0) return null;
    return { secret, digits: 6, period: 30, algorithm: "SHA-1" };
  } catch {
    return null;
  }
}

export async function generateTotp(cfg, now = Date.now()) {
  const counter = Math.floor(now / 1000 / cfg.period);
  const msg = new ArrayBuffer(8);
  const view = new DataView(msg);
  view.setUint32(0, Math.floor(counter / 2 ** 32));
  view.setUint32(4, counter >>> 0);
  const key = await crypto.subtle.importKey("raw", cfg.secret, { name: "HMAC", hash: cfg.algorithm }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, msg));
  const offset = mac[mac.length - 1] & 0x0f;
  const code = (((mac[offset] & 0x7f) << 24) | (mac[offset + 1] << 16) | (mac[offset + 2] << 8) | mac[offset + 3]) % 10 ** cfg.digits;
  return code.toString().padStart(cfg.digits, "0");
}
