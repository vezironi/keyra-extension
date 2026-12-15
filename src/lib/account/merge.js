// Conflict rule of ../keyra-server/protocol/PROTOCOL.md section 6. Same results as
// keyra-app/src/lib/sync/merge.ts: every client must resolve a conflict identically.

const HISTORY_CAP = 10;

/** Canonical JSON: keys sorted recursively, no whitespace, arrays keep order, `undefined` dropped. */
export function canonicalJson(value) {
  return JSON.stringify(sortKeys(value));
}

function sortKeys(v) {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === "object") {
    const out = Object.create(null); // so a "__proto__" key stays an ordinary field
    for (const k of Object.keys(v).sort()) {
      if (v[k] !== undefined) out[k] = sortKeys(v[k]);
    }
    return out;
  }
  return v;
}

function parse(plain) {
  try {
    const obj = JSON.parse(plain);
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) return { ok: false, at: 0 };
    const t = typeof obj.updatedAt === "string" ? Date.parse(obj.updatedAt) : NaN;
    return { ok: true, obj, at: Number.isNaN(t) ? 0 : t };
  } catch {
    return { ok: false, at: 0 };
  }
}

// The winner's attachments plus the loser's it lacks (by id), so a conflict never drops a
// file. Null when there is nothing to add or a side's `attachments` is not an array.
function attachmentUnion(winner, loser) {
  const wa = winner.attachments === undefined ? [] : winner.attachments;
  const la = loser.attachments;
  if (!Array.isArray(wa) || !Array.isArray(la)) return null;
  const ids = new Set(wa.map((a) => a?.id));
  const extra = la.filter((a) => a && typeof a.id === "string" && !ids.has(a.id) && ids.add(a.id));
  return extra.length > 0 ? [...wa, ...extra] : null;
}

/**
 * A side is `{ deleted: true }` or `{ deleted: false, plain }` with canonical JSON. Returns
 * `{ winner: "local" | "server", plain?, changed }`; `changed` means `plain` differs from the
 * winner's own version, so it must be pushed even when the server won.
 *
 * An edit beats a tombstone. Otherwise the later `updatedAt` wins and ties go to the server;
 * a missing or unparseable date is the epoch, unparseable JSON loses. When two logins have
 * different passwords, the loser's goes into the winner's history (newest 10 kept).
 */
export function resolve(kind, local, server) {
  if (local.deleted && server.deleted) return { winner: "server", changed: false };
  if (local.deleted) return { winner: "server", plain: server.plain, changed: false };
  if (server.deleted) return { winner: "local", plain: local.plain, changed: false };

  const l = parse(local.plain);
  const s = parse(server.plain);
  let winner;
  if (l.ok !== s.ok) winner = l.ok ? "local" : "server";
  else winner = l.at > s.at ? "local" : "server";

  const win = winner === "local" ? local.plain : server.plain;
  if (!l.ok || !s.ok) return { winner, plain: win, changed: false };

  const [w, lo] = winner === "local" ? [l.obj, s.obj] : [s.obj, l.obj];
  let obj = w;
  const attachments = kind === "item" ? attachmentUnion(w, lo) : null;
  if (attachments) obj = { ...obj, attachments };

  const wp = w.password;
  const lp = lo.password;
  if (w.type === "login" && lo.type === "login" && typeof wp === "string" && typeof lp === "string" && wp && lp && wp !== lp) {
    const date = typeof lo.updatedAt === "string" ? lo.updatedAt : new Date(0).toISOString();
    const prev = Array.isArray(w.passwordHistory) ? w.passwordHistory : [];
    if (!prev.some((h) => h && h.password === lp && h.date === date)) {
      obj = { ...obj, passwordHistory: [...prev, { password: lp, date }].slice(-HISTORY_CAP) };
    }
  }
  if (obj === w) return { winner, plain: win, changed: false };
  const plain = canonicalJson(obj);
  return { winner, plain, changed: plain !== win };
}
