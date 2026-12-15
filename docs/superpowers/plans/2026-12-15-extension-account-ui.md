# Extension Keyra Hesabı ve App Görünümü Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Extension, Keyra hesabıyla app olmadan çalışsın ve app ile aynı görünsün.

**Architecture:** `src/lib/source.js`, bugünkü `call(type, params)` isteklerini etkin moda göre app köprüsüne veya yeni hesap motoruna yönlendirir; yanıt biçimleri aynı olduğu için doldurma kodu değişmez. Hesap motoru şifreli kayıtları IndexedDB'de tutar, yalnızca kilit açıkken worker belleğinde çözer.

**Tech Stack:** Build adımı olmayan ES modülleri, MV3, repoya kopyalanan `@noble/hashes` ve `@noble/ciphers`, `node --test`, test için `fake-indexeddb`.

**Spec:** `docs/superpowers/specs/2026-12-15-extension-account-ui-design.md`

**Sözleşmeler:** `../keyra-server/protocol/PROTOCOL.md` ve `API.md`. App referansları `../keyra-app/src/lib/` altında.

## Global Constraints

- Çalışma dalı: `feat/account`. Yalnızca bu repo değişir; push ve mağaza yüklemesi yapılmaz.
- Mağaza paketinde build adımı ve uzaktan kod yok. `tests/`, `package.json`, `package-lock.json` ve `node_modules` pakete girmez.
- Firefox 121+ ve Chromium desteklenir.
- Varsayılan sunucu `https://api.keyra.live`; `http://` yalnızca `localhost` ve `127.0.0.1`.
- KDF kabul aralığı: `m 65536..1048576`, `t 3..10`, `p = 1`.
- Ana parola, masterKey ve authKey hiçbir depoya veya loga yazılmaz. wrapKey yalnızca 2FA kodu beklenirken, en fazla 5 dakika `chrome.storage.session` (bellek) içinde durabilir.
- Otomatik kilit: `5 | 10 | 30 | 60 | 0` dakika, `0` = tarayıcı kapanınca, varsayılan `10`.
- Extension sunucudan kayıt veya ek dosya silmez; tanımadığı alanları güncellemede korur.
- Her yeni metin hem `en` hem `tr` dosyasına eklenir. Kasa verisi yalnızca `textContent` ile yazılır.

## Review Focus

1. Push sunucuya ulaştı ama yanıt kayboldu: tekrar gönderim kopya kayıt veya sahte parola geçmişi üretmemeli (Task 4).
2. Senkronizasyon sürerken aynı giriş yeniden değişti: yeni değişiklik kaybolmamalı (Task 4).
3. Tek bir bozuk kayıt: kasanın geri kalanı açılmalı, bozuk kayıt yerinde kalmalı (Task 4).
4. Sunucu zayıf KDF değeri döndürdü: authKey gönderilmeden giriş durmalı (Task 2).
5. Aynı anda iki istek 401 aldı: refresh bir kez yapılmalı, yoksa sunucu oturumu iptal eder (Task 2).

---

### Task 1: Test altyapısı ve kripto

**Files:**
- Create: `package.json`, `.gitignore`, `src/vendor/noble/**`, `src/vendor/README.md`, `src/lib/account/crypto.js`, `tests/vectors.json`, `tests/crypto.test.js`
- Modify: `.gitattributes`

**Interfaces (Produces):**
- `deriveKeys(password, saltB64, kdf) -> Promise<{ authKey: string, wrapKey: Uint8Array }>` (`authKey` base64)
- `checkKdf(kdf) -> void`, aralık dışında `Error("weak_kdf")`
- `seal(key, text, aad) -> { nonce, ciphertext }`, `open(key, blob, aad) -> string`
- `unwrapVaultKey(wrapKey, wrapped) -> Uint8Array`
- `recordAad(type, id) -> string`, `b64(bytes)`, `unb64(text)`

- [ ] **Step 1:** `feat/account` dalını aç. `package.json`: `private: true`, `type: "module"`, `"test": "node --test tests/*.test.js"`. devDependencies olarak `@noble/hashes`, `@noble/ciphers`, `fake-indexeddb` kur, sürümleri sabitle.
- [ ] **Step 2:** `../keyra-server/protocol/vectors.json` dosyasını `tests/vectors.json` olarak kopyala ve testi yaz:

```js
test("vectors: keys", async () => {
  const k = await deriveKeys(v.password, v.salt, v.kdf);
  assert.equal(k.authKey, v.authKey);
  assert.equal(b64(k.wrapKey), v.wrapKey);
  assert.equal(b64(unwrapVaultKey(k.wrapKey, v.wrappedVaultKey)), v.vaultKey);
});
test("NFD password gives the NFC key", ...);   // v.unicode.passwordNfd -> v.unicode.master'dan türeyen authKey
test("seal/open round trip; wrong aad throws", ...);
test("checkKdf", () => {
  for (const bad of [{ m: 65535, t: 3, p: 1 }, { m: 65536, t: 2, p: 1 }, { m: 65536, t: 3, p: 2 }, { m: 1048577, t: 3, p: 1 }])
    assert.throws(() => checkKdf(bad), /weak_kdf/);
});
```

- [ ] **Step 3:** `npm test` çalıştır. Beklenen: modül bulunamadığı için FAIL.
- [ ] **Step 4:** noble'dan yalnızca `argon2`, `hkdf`, `sha2`, `chacha` ve bunların import ettiği dosyaları değiştirmeden, lisanslarıyla `src/vendor/noble/{hashes,ciphers}/` altına kopyala. Sürüm ve SHA-256 değerlerini `src/vendor/README.md` içine yaz.
- [ ] **Step 5:** `crypto.js` dosyasını yaz: `argon2idAsync`, boş salt'lı HKDF-SHA256, `xchacha20poly1305`. Kasa anahtarının AAD'si `keyra-vaultkey-v1`, kayıtlarınki `keyra-rec-v1|<type>|<id>`.
- [ ] **Step 6:** `npm test`. Beklenen: PASS.
- [ ] **Step 7:** `m=65536, t=3` türetme süresini gerçek Chrome'da extension worker'ında ölç. 3 saniyeyi aşarsa dur ve kullanıcıya bildir; seçenek, `wasm-unsafe-eval` izni gerektiren libsodium'dur.
- [ ] **Step 8:** `.gitattributes` içine test ve npm dosyaları için `export-ignore` ekle, commit: `feat: account crypto`.

### Task 2: API istemcisi

**Files:** Create `src/lib/account/api.js`, `tests/api.test.js`

**Interfaces:**
- Consumes: `checkKdf`, `deriveKeys`
- Produces: `class ApiError extends Error { code }`; ağ hatası `offline`, diğerleri sunucunun kodu
- `parseServer(text) -> string`, geçersizse `ApiError("invalid_server")`; sondaki `/` atılır, kullanıcı adı, sorgu ve hash reddedilir
- `login({ server, email, password, deviceName }) -> { tokens, wrappedVaultKey, wrapKey, kdf, kdfSalt } | { challenge, wrapKey, kdf, kdfSalt }`
- `login2fa({ server, challenge, code }) -> { tokens, wrappedVaultKey }`
- `createClient({ server, getTokens, setTokens, fetch }) -> { pull(since, resume), push(changes), logout() }`

- [ ] **Step 1:** Sahte `fetch` ile testleri yaz:

```js
test("weak kdf stops before login", async () => {
  // prelogin { m: 1024, t: 1, p: 1 } döner
  await assert.rejects(login(args), { code: "weak_kdf" });
  assert.deepEqual(paths, ["/v1/auth/prelogin"]);
});
test("two parallel 401s refresh once", async () => {
  await Promise.all([client.pull(0, false), client.pull(0, false)]);
  assert.equal(count("/v1/auth/refresh"), 1);
});
test("rotated tokens are stored before the retry", ...);
test("invalid_refresh_token and session_revoked surface as relogin", ...); // code === "relogin"
test("refresh failing offline keeps the tokens", ...);                     // code === "offline"
test("parseServer", ...); // https://x.com/ -> https://x.com; http://x.com ve https://u:p@x.com reddedilir; http://127.0.0.1:8787 kabul
```

- [ ] **Step 2:** `npm test`, FAIL beklenir.
- [ ] **Step 3:** Uygula. E-posta trim edilip küçük harfe çevrilir, zaman aşımı 20 sn, `redirect: "error"`, `credentials: "omit"`. Refresh tek bir ortak promise ile yapılır.
- [ ] **Step 4:** `npm test` PASS, commit: `feat: account api client`.

### Task 3: Kasa istekleri

**Files:** Create `src/lib/account/requests.js`, `src/lib/totp.js`, `tests/requests.test.js`; Modify `src/lib/domain.js`

**Interfaces (Produces):**
- `handleRequest(req, items, now = Date.now()) -> Promise<{ result, put? }>`; `put` yazılacak tam öğedir, hata `KeyraError` olarak fırlatılır
- `siteMatch(stored, page) -> 0 | 1 | 2` (`domain.js`), `parseTotp`, `generateTotp` (`totp.js`)

- [ ] **Step 1:** `../keyra-app/src/lib/browser.ts` davranışı için testleri yaz: `logins` sıralaması (aynı host, favori, ad), özetlerde `password` ve `number` alanlarının olmaması, `login`, `totp` (RFC 6238 vektörü), `card`, `identity`, `check` (`exists | changed | new`, `currentPassword` ile eşleşme), `save`, `update`. Ayrıca:

```js
test("update keeps unknown fields and adds history", async () => {
  const { put } = await handleRequest({ type: "update", id, password: "new" }, [{ ...login, password: "old", futureField: 1 }]);
  assert.equal(put.futureField, 1);
  assert.equal(put.password, "new");
  assert.equal(put.passwordHistory.at(-1).password, "old");
});
test("trashed items are never returned", ...); // deletedAt olan öğe
```

- [ ] **Step 2:** FAIL gör. `browser.ts`, `totp.ts`, `siteMatch` ve `newItem("login")` mantığını JS'e taşı. Parola geçmişi en fazla 10, alan sınırı 4096 karakter. `open` ve `show` hesap modunda `unsupported` döner.
- [ ] **Step 3:** `npm test` PASS, commit: `feat: vault requests without the app`.

### Task 4: Yerel depo ve senkronizasyon

**Files:** Create `src/lib/account/store.js`, `src/lib/account/merge.js`, `src/lib/account/sync.js`, `tests/fake-server.js`, `tests/sync.test.js`

**Interfaces:**
- Consumes: `seal`, `open`, `recordAad`, Task 2'nin `pull` ve `push` metotları
- Produces: `openStore(name = "keyra-account")` -> `{ getMeta(), setMeta(patch), allRecords(), allPending(), putPending(p), applyPull({ upserts, removeKeys, cursor }), settle({ key, sentNonce, record, pending }), clear() }`. `applyPull` ve `settle` tek transaction'dır.
- Kayıt: sunucunun wire kaydı, anahtarı `type:id`. Bekleyen: `{ key, id, type, baseRevision, nonce, ciphertext }`.
- `loadItems(store, vaultKey) -> { items, broken }`; bekleyen sürüm sunucu sürümünün önüne geçer
- `queueItem(store, vaultKey, item)`, `syncOnce(store, client, vaultKey) -> { pulled, pushed, pending }`
- `resolve(kind, local, server)` ve `canonicalJson(value)` (`merge.js`)

- [ ] **Step 1:** `API.md` Sync bölümüne uyan bellek içi sunucuyu yaz (sayfalama, tam yenileme, çakışma, sentetik silme kaydı), ardından testleri:

```js
test("lost push response does not duplicate or add history", async () => {
  server.dropNextPushResponse();
  await assert.rejects(syncOnce(store, client, key));
  await syncOnce(store, client, key);
  assert.equal(server.liveItems().length, 1);
  assert.deepEqual(server.plain(id).passwordHistory, []);
  assert.equal((await store.allPending()).length, 0);
});
test("edit during push survives", ...);          // push sırasında queueItem; ikinci sync sonrası sunucuda son parola
test("one broken record leaves the rest", ...);  // items.length === 2, broken === 1, kayıt depoda durur
test("both sides changed the password", ...);    // geç olan kazanır, diğeri passwordHistory'ye girer
test("edit beats tombstone", ...);
test("full resync drops unlisted records, keeps pending", ...);
test("2500 records page with resume=1", ...);
test("disk holds no plaintext", ...);            // depo dökümünde kullanıcı adı, parola ve site adı geçmez
```

- [ ] **Step 2:** FAIL gör. `merge.ts` içindeki `resolve` ile `records.ts` içindeki `canonicalJson` fonksiyonunu taşı.
- [ ] **Step 3:** `syncOnce` uygula: tüm sayfaları çek, uygula, bekleyenleri en fazla 500'lük ve 3,5 MB'lık gruplarla gönder, çakışmaları çöz, en fazla 5 tur. Sunucudaki açık metin yerelle aynıysa çakışma kabul sayılır. `settle`, bekleyeni yalnızca nonce'u gönderilenle aynıysa siler; değilse `baseRevision` değerini yeni sürüme taşır.
- [ ] **Step 4:** `npm test` PASS, commit: `feat: encrypted store and sync`.

### Task 5: Hesap oturumu ve yönlendirme

**Files:** Create `src/lib/account/session.js`, `src/lib/source.js`, `tests/session.test.js`, `tests/chrome-mock.js`; Modify `src/background.js`, `src/lib/keyra.js`, `src/lib/settings.js`, `manifest.json`

**Interfaces (Produces):**
- `session.js`: `signIn({ server, email, password })` -> `{ status: "done" | "2fa" }`, `signIn2fa(code)`, `unlock(password)`, `lock()`, `signOut({ force })`, `accountCall(type, params)`, `accountState()`, `syncNow()`, `touch()`
- `source.js`: `getMode() -> "account" | "app" | null`, `setMode(mode)`, `call(type, params, timeoutMs)`. Mod kayıtlı değil ama `pairing` varsa `"app"`.
- Arka plan `state` yanıtı: `{ mode, state, pairing, pairingCode, account }`. `state`: `choose | unpaired | offline | locked | unlocked`. `account`: `{ email, server, sync: "idle" | "syncing" | "offline" | "error" | "relogin", lastSyncedAt, pending }`.
- Yeni popup mesajları: `signIn`, `signIn2fa`, `cancel2fa`, `unlock`, `lock`, `signOut`, `sync`, `setMode`

- [ ] **Step 1:** Testleri yaz:

```js
test("existing pairing stays in app mode", ...);
test("locked: calls reject with locked, session storage is empty", ...);
test("unlock works offline; wrong password -> invalid_credentials", ...);
test("worker restart while unlocked keeps working", ...);     // modül belleği sıfırlanır, session deposu kalır
test("auto-lock uses touch, not page lookups", ...);          // 10 dk; arada "logins" çağrısı süreyi uzatmaz
test("sign-out with pending changes -> unsynced; force wipes", ...);
test("relogin keeps pending changes; email is fixed", ...);
test("local storage holds no password or refresh token", ...);
```

- [ ] **Step 2:** FAIL gör, `session.js` ve `source.js` dosyalarını uygula. Refresh token, kasa anahtarıyla `keyra-ext-refresh-v1` AAD'siyle şifrelenir. `save` ve `update` yerelde yazılınca döner, senkronizasyon hemen arkadan başlar. Bekleyen 2FA girişi (challenge, wrapKey, KDF bilgisi, e-posta, sunucu) yalnızca `storage.session` içinde tutulur; başarıda, iptalde veya 5 dakika sonunda silinir.
- [ ] **Step 3:** `background.js` içindeki `call` importunu `source.js` yap. Senkronizasyon: kilit açılınca, popup açılınca (en az 10 sn arayla), kayıttan sonra ve kilit açıkken 5 dakikada bir. `manifest.json`: `alarms` izni, sürüm `0.2.0`. Yeni mesajlar yalnızca `fromPopup` içinde işlenir.
- [ ] **Step 4:** Hesap modunda `show`: `chrome.action.openPopup()`, olmazsa `popup.html` sekmede açılır. `selfTest` hesap modunda eşleşme adımları yerine hesap ve senkronizasyon adımlarını çalıştırır.
- [ ] **Step 5:** `npm test` PASS, commit: `feat: account mode`.

### Task 6: App görünümü

**Files:** Create `src/popup/fonts/inter-latin{,-ext}-wght-normal.woff2`; Delete eski Manrope dosyaları; Modify `src/popup/popup.css`, `src/popup/popup.js`, `src/content.js`, `icons/*.png`

- [ ] **Step 1:** `popup.css` değişkenlerini `keyra-app/src/index.css` içindeki açık ve koyu değerlerle birebir değiştir (`--canvas #ebeaef / #202023`, `--surface #ffffff / #18181a`, `--brand #2052cf / #3a6ff0` ve diğerleri). Zemin `--canvas`, gruplar `--surface` kart, birincil düğme `--brand`.
- [ ] **Step 2:** Font dosyalarını `keyra-app/node_modules/@fontsource-variable/inter/files/` altından al. Logoyu popup'ta ve sayfa içinde `Logo.tsx` çizimiyle değiştir. 16, 32, 48 ve 128 px ikonları `keyra-app/app-icon.png` dosyasından üret.
- [ ] **Step 3:** Kasa kategorilerini app'teki `TYPE_ICON` ve `TYPE_COLOR` (`src/components/visuals.tsx`) ile renkli karolara çevir.
- [ ] **Step 4:** `content.js` renklerini aynı değerlere getir; font listesi `"Inter", system-ui, sans-serif`. Font için `web_accessible_resources` eklenmez.
- [ ] **Step 5:** Extension'ı Chrome'a yükle; üç sekme, ayarlar, sayfa içi menü ve kaydetme penceresinin açık ve koyu temada ekran görüntüsünü alıp app ile karşılaştır. Commit: `feat: match the app's look`.

### Task 7: Popup hesap ekranları

**Files:** Create `src/popup/account.js`, `src/popup/dom.js`, `tests/locales.test.js`; Modify `src/popup/popup.js`, `src/popup/popup.html`, `src/popup/popup.css`, `_locales/*/messages.json`

**Interfaces:** Consumes Task 5 mesajları. `dom.js`: `popup.js` içindeki `h`, `ICON`, `iconBtn`, `toast`. `account.js`: `renderChoose`, `renderSignIn`, `renderTwoFactor`, `renderUnlock`, `renderFooter`.

- [ ] **Step 1:** `locales.test.js`: `en` ve `tr` anahtarları aynı olmalı; `t("...")` ile kullanılan her sabit anahtar iki dosyada da bulunmalı.
- [ ] **Step 2:** Seçim, giriş, 2FA ve kilit ekranlarını app'in `LockScreen.tsx` ve `SignInFlow.tsx` düzeniyle yaz; metinleri app'in `i18n` dosyalarından al. Girişin altında "Hesabın yok mu? / Parolanı mı unuttun? Keyra app'ini kullan" yazar. Kısa süreli popup kapanmasında 2FA ekranı geri gelir, parola gelmez.
- [ ] **Step 3:** Giriş düğmesinde, tıklama anında sunucu adresi için `chrome.permissions.request` çağır (Firefox'ta izin kapalı olabilir).
- [ ] **Step 4:** Alt çubuk: baş harfli avatar, e-posta, durum noktası ve metni; menüde "Şimdi senkronize et", "Kilitle", "Yeniden giriş yap" (gerekliyse), "Çıkış yap". Bekleyen değişiklik varsa çıkış onay ister. App modunda bağlantı adı ve durumu görünür.
- [ ] **Step 5:** Ayarlara otomatik kilit seçimi ve mod değiştirme ekle. Hesap modunda "Keyra'da aç" düğmelerini ve test modu kutusunu gizle. Sayfa içi kilitli uyarısı hesap modunda popup'ı açar.
- [ ] **Step 6:** `npm test` PASS, commit: `feat: account screens`.

### Task 8: Uçtan uca doğrulama ve dokümanlar

**Files:** Create `tests/e2e.test.js`, `docs/store-listing.md`; Modify `README.md`, `_locales/*/messages.json`

- [ ] **Step 1:** `KEYRA_E2E_SERVER` ve `KEYRA_E2E_MAILBOX` varsa çalışan, yoksa atlanan test: yerel `keyra-server` üzerinde hesap açar; iki ayrı depoyla giriş yapar; birinde kaydedilen giriş diğerine gelir; çıkıştan sonra oturum geçersizdir. Yalnızca loopback adresi kabul edilir.
- [ ] **Step 2:** Testi yerel sunucuya karşı çalıştır. Sonra gerçek Chrome'da app kapalıyken giriş, doldurma, kaydetme, kilitleme, tarayıcıyı yeniden açma ve çıkışı dene; app modunun eskisi gibi çalıştığını da doğrula.
- [ ] **Step 3:** README'de "No cloud", "talks only to the Keyra app" ve "Keyra has no servers" ifadelerini düzelt; iki modu, saklanan verileri, `alarms` iznini ve testleri anlat. Mağaza açıklaması ile AMO veri beyanı gerekçesini `docs/store-listing.md` içine Türkçe ve İngilizce yaz. Yeni görünüme uymayan README ekran görüntülerini yenile.
- [ ] **Step 4:** `git archive` ile paketi üret; `manifest.json` kökte olmalı, test dosyaları bulunmamalı. `npx addons-linter@10` 0 hata vermeli; `addons-linter` Firefox'ta çalıştığını kanıtlamaz, Firefox'ta elle giriş de denenir.
- [ ] **Step 5:** `npm test` PASS, commit: `docs: account mode`.
