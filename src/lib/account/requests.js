// Answers the extension's vault requests from decrypted items, without the desktop app.
// Same requests and response shapes as keyra-app/src/lib/browser.ts. Records come from other
// clients, so every field is read defensively: one odd item must not break a request.
import { KeyraError } from "../keyra.js";
import { siteHost, siteMatch } from "../domain.js";
import { generateTotp, parseTotp } from "../totp.js";

const MAX_FIELD = 4096;
const MAX_HISTORY = 10;

const str = (v) => (typeof v === "string" ? v : "");
const norm = (s) => s.trim().toLowerCase();
const iso = (ms) => new Date(ms).toISOString();

/** Live (not trashed) items that can be addressed by id. */
const live = (items) => items.filter((i) => i && typeof i === "object" && typeof i.id === "string" && typeof i.deletedAt !== "string");
const ofType = (items, type) => items.filter((i) => i.type === type);
const find = (items, id, type) => items.find((i) => i.id === id && i.type === type);

const urlsOf = (l) => (Array.isArray(l.urls) ? l.urls.filter((u) => typeof u === "string") : []);

function loginSummary(l) {
  return { id: l.id, name: str(l.name), username: str(l.username), url: urlsOf(l).find(Boolean) ?? "", favorite: l.favorite === true, hasTotp: !!parseTotp(l.totp) };
}

/** Logins for a page, best match first (same host, then favorites, then name). */
function loginsFor(items, url) {
  return ofType(items, "login")
    .map((l) => ({ l, match: Math.max(0, ...urlsOf(l).map((u) => siteMatch(u, url))) }))
    .filter((x) => x.match > 0)
    .sort((a, b) => b.match - a.match || Number(b.l.favorite === true) - Number(a.l.favorite === true) || str(a.l.name).localeCompare(str(b.l.name)))
    .map((x) => x.l);
}

async function totpOf(l, now) {
  const cfg = parseTotp(l.totp);
  if (!cfg) return null;
  return { code: await generateTotp(cfg, now), period: cfg.period, remaining: cfg.period - (Math.floor(now / 1000) % cfg.period) };
}

function cardSummary(c) {
  const digits = str(c.number).replace(/\D/g, "");
  const month = str(c.expMonth);
  const year = str(c.expYear);
  return { id: c.id, name: str(c.name), brand: str(c.brand), last4: digits.slice(-4), cardholder: str(c.cardholder), exp: month && year ? `${month.padStart(2, "0")}/${year.slice(-2)}` : "" };
}

function identitySummary(i) {
  return { id: i.id, name: str(i.name), fullName: [str(i.firstName), str(i.lastName)].filter(Boolean).join(" "), email: str(i.email) };
}

function newLogin(host, origin, username, password, now) {
  const at = iso(now);
  return {
    id: crypto.randomUUID(),
    name: host,
    folderId: null,
    collectionIds: [],
    favorite: false,
    notes: "",
    fields: [],
    attachments: [],
    createdAt: at,
    updatedAt: at,
    type: "login",
    username: username.trim(),
    password,
    urls: [origin],
    totp: "",
    passwordUpdatedAt: at,
    passwordHistory: [],
  };
}

function update(item, req, now) {
  const next = { ...item };
  let changed = false;
  const username = typeof req.username === "string" ? req.username.trim() : "";
  if (!str(item.username) && username) {
    next.username = username;
    changed = true;
  }
  if (item.password !== req.password) {
    const history = Array.isArray(item.passwordHistory) ? item.passwordHistory : [];
    next.password = req.password;
    next.passwordHistory = (typeof item.password === "string" ? [...history, { password: item.password, date: iso(now) }] : history).slice(-MAX_HISTORY);
    next.passwordUpdatedAt = iso(now);
    changed = true;
  }
  if (!changed) return null;
  // The sync conflict rule compares updatedAt, so it must move forward even if this clock is behind.
  const previous = Date.parse(item.updatedAt);
  next.updatedAt = iso(Number.isFinite(previous) ? Math.max(now, previous + 1) : now);
  return next;
}

export async function handleRequest(req, items, now = Date.now()) {
  const type = req && typeof req === "object" ? req.type : undefined;
  const all = live(Array.isArray(items) ? items : []);
  const notFound = () => new KeyraError("not_found");
  const bad = () => new KeyraError("bad_request");

  switch (type) {
    case "logins":
      if (typeof req.url !== "string") throw bad();
      return { result: loginsFor(all, req.url).map(loginSummary) };

    case "items":
      return {
        result: {
          logins: ofType(all, "login").map(loginSummary),
          cards: ofType(all, "card").map(cardSummary),
          identities: ofType(all, "identity").map(identitySummary),
        },
      };

    case "login": {
      const l = find(all, req.id, "login");
      if (!l) throw notFound();
      return { result: { ...loginSummary(l), password: str(l.password), totp: await totpOf(l, now) } };
    }

    case "totp": {
      const l = find(all, req.id, "login");
      const totp = l && (await totpOf(l, now));
      if (!totp) throw notFound();
      return { result: totp };
    }

    case "card": {
      const c = find(all, req.id, "card");
      if (!c) throw notFound();
      return {
        result: {
          ...cardSummary(c),
          cardholder: str(c.cardholder),
          number: str(c.number).replace(/\s/g, ""),
          brand: str(c.brand),
          expMonth: str(c.expMonth),
          expYear: str(c.expYear),
          cvv: str(c.cvv),
        },
      };
    }

    case "identity": {
      const i = find(all, req.id, "identity");
      if (!i) throw notFound();
      const fields = ["firstName", "lastName", "email", "phone", "nationalId", "birthDate", "company", "address", "city", "postalCode", "country"];
      return { result: { ...identitySummary(i), ...Object.fromEntries(fields.map((f) => [f, str(i[f])])) } };
    }

    case "check": {
      if (typeof req.url !== "string" || typeof req.username !== "string" || typeof req.password !== "string") throw bad();
      const site = loginsFor(all, req.url);
      const user = norm(req.username);
      const same = site.filter((l) => norm(str(l.username)) === user);
      if (same.some((l) => l.password === req.password) || (!user && site.some((l) => l.password === req.password))) {
        return { result: { status: "exists" } };
      }
      const current = typeof req.currentPassword === "string" && req.currentPassword ? req.currentPassword : "";
      const changed = same[0] ?? (current ? site.find((l) => l.password === current) : undefined);
      if (changed) return { result: { status: "changed", id: changed.id, name: str(changed.name) } };
      return { result: { status: "new", name: siteHost(req.url) } };
    }

    case "save": {
      if (typeof req.url !== "string" || typeof req.username !== "string" || typeof req.password !== "string") throw bad();
      const host = siteHost(req.url);
      if (!host || !req.password || req.password.length > MAX_FIELD || req.username.length > MAX_FIELD) throw bad();
      const put = newLogin(host, new URL(req.url).origin, req.username, req.password, now);
      return { result: { id: put.id }, put };
    }

    case "update": {
      const l = find(all, req.id, "login");
      if (!l) throw notFound();
      if (typeof req.password !== "string" || !req.password || req.password.length > MAX_FIELD) throw bad();
      if (req.username !== undefined && (typeof req.username !== "string" || req.username.length > MAX_FIELD)) throw bad();
      const put = update(l, req, now);
      return put ? { result: {}, put } : { result: {} };
    }

    case "open":
    case "show":
      throw new KeyraError("unsupported");

    default:
      throw bad();
  }
}
