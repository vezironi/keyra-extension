// Keyra content script: finds login fields, shows the in-field menu, fills
// credentials, notices sign-ins to offer saving them, and shows the save bar.
// All UI lives in a closed shadow root so the page can't style or read it.
//
// A page's scripts can focus fields and dispatch events like the user's. Only event.isTrusted
// tells them apart, so everything that acts looks at it: else a script could have the login
// filled and read it from the field.

(() => {
  if (window.__keyraContent) return;
  window.__keyraContent = true;

  const isTop = window === window.top;
  const t = (key, ...subs) => chrome.i18n.getMessage(key, subs.map(String)) || key;

  /** errorText() of lib/keyra.js, which a content script can't import. */
  const errorText = (code) => chrome.i18n.getMessage(`err_${code}`) || t("err_unknown");

  function send(msg) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(msg, (res) => {
          if (chrome.runtime.lastError || !res) resolve({ ok: false, error: "offline" });
          else resolve(res);
        });
      } catch {
        // The extension was reloaded; this page's script is orphaned.
        resolve({ ok: false, error: "offline" });
      }
    });
  }

  /** Calls `fn` for the user's clicks on one of our own buttons. */
  const onUserClick = (node, fn) => node.addEventListener("click", (e) => e.isTrusted && fn());

  // -------------------------------------------------------------------------
  // Field detection

  const TEXT_TYPES = new Set(["text", "email", "tel"]);
  const USER_HINT = /user|login|e-?mail|account|acct|kullan|eposta|uye|üye|tckn|kimlik|phone|telefon|gsm|customer|musteri|müşteri|member|nick|identifier|signin/i;
  const NOT_USER = /search|arama|query|captcha|coupon|kupon|promo|otp|totp|2fa|code|kod|verif|doğrula|dogrula|zip|postal|city|şehir|address|adres|first.?name|last.?name|surname|soyad|card|kart|cvv|cvc|amount|tutar|quantity|adet|comment|yorum|message|mesaj/i;
  const OTP_HINT = /one.?time|otp|totp|2fa|mfa|two.?factor|verification.?code|verify.?code|auth.?code|security.?code|doğrulama|dogrulama|tek.?kullan|sms.?code|onay.?kodu/i;
  const NEW_HINT = /new|confirm|repeat|again|retype|verify|yeni|tekrar|onay|register|signup|sign-up|kayit|kayıt|create/i;
  const CURRENT_HINT = /current|old|mevcut|eski|existing/i;
  const SIGNUP_FORM = /register|signup|sign-up|kayit|kayıt|uye-?ol|join|create/i;
  const SUBMIT_TEXT = /log\s?in|sign\s?in|giriş|giris|oturum|continue|devam|next|ileri|submit|gönder|gonder|sign\s?up|register|kaydol|üye ol|save|kaydet|update|güncelle|change|değiştir|degistir|onayla|confirm/i;

  const autocomplete = (el) => (el.getAttribute("autocomplete") || "").toLowerCase();

  function labelText(el) {
    try {
      return [...(el.labels || [])].map((l) => l.textContent).join(" ").slice(0, 120);
    } catch {
      return "";
    }
  }

  /** Everything that describes a field (getAttribute avoids DOM clobbering by named children). */
  const attrs = (el) =>
    ["name", "id", "placeholder", "aria-label", "autocomplete", "data-testid", "title"].map((a) => el.getAttribute(a) || "").join(" ") + " " + labelText(el);

  function visible(el) {
    if (!el.isConnected) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 16 || r.height < 8) return false;
    const s = getComputedStyle(el);
    return s.visibility !== "hidden" && s.display !== "none" && Number(s.opacity) > 0.05;
  }

  const editable = (el) => !el.disabled && !el.readOnly;

  /** Inputs and selects, including those inside open shadow roots. */
  function allFields(root = document, selector = "input") {
    const out = [...root.querySelectorAll(selector)];
    for (const host of root.querySelectorAll("*")) if (host.shadowRoot) out.push(...allFields(host.shadowRoot, selector));
    return out;
  }

  const formOf = (el) => el.form || el.closest?.("form") || null;

  /** The element actually focused, looking inside shadow roots. */
  function deepActive() {
    let el = document.activeElement;
    while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
    return el;
  }

  // A "show password" toggle switches type=password to text; keep treating it as a password.
  const seenPassword = new WeakSet();
  function isPassword(el) {
    if (!(el instanceof HTMLInputElement)) return false;
    if (el.type === "password") {
      seenPassword.add(el);
      return true;
    }
    return el.type === "text" && seenPassword.has(el);
  }

  const passwords = (scope = document) => allFields(scope).filter((el) => isPassword(el) && visible(el) && editable(el));

  function isUserish(el) {
    if (!(el instanceof HTMLInputElement) || !TEXT_TYPES.has(el.type) || isPassword(el) || !editable(el)) return false;
    const ac = autocomplete(el);
    if (/\b(username|email)\b/.test(ac)) return true;
    if (/one-time-code|cc-|address|postal|given-name|family-name|organization|search/.test(ac)) return false;
    return !NOT_USER.test(attrs(el));
  }

  const strongUserHint = (el) => /\b(username|email)\b/.test(autocomplete(el)) || el.type === "email" || USER_HINT.test(attrs(el));

  /** The username field that belongs to a password field: the closest suitable input before it. */
  function usernameFor(pw, visibleOnly = true) {
    const form = formOf(pw);
    const scope = form || pw.getRootNode() || document;
    const before = allFields(scope).filter((el) => el !== pw && isUserish(el) && (!visibleOnly || visible(el)) && el.compareDocumentPosition(pw) & Node.DOCUMENT_POSITION_FOLLOWING);
    if (!before.length) return null;
    const explicit = before.find((el) => /\b(username|email)\b/.test(autocomplete(el)));
    if (explicit) return explicit;
    for (let i = before.length - 1; i >= 0; i--) if (strongUserHint(before[i])) return before[i];
    return form ? before[before.length - 1] : null;
  }

  function isNewPassword(pw) {
    const ac = autocomplete(pw);
    if (ac.includes("new-password")) return true;
    if (ac.includes("current-password")) return false;
    const a = attrs(pw);
    if (CURRENT_HINT.test(a)) return false;
    if (NEW_HINT.test(a)) return true;
    const form = formOf(pw);
    if (form && SIGNUP_FORM.test(["id", "name", "action", "class"].map((x) => form.getAttribute(x) || "").join(" "))) return true;
    return passwords(form || document).length >= 2;
  }

  function otpField() {
    return allFields().find(
      (el) =>
        visible(el) &&
        editable(el) &&
        !isPassword(el) &&
        ["text", "tel", "number"].includes(el.type) &&
        (autocomplete(el) === "one-time-code" || OTP_HINT.test(attrs(el))) &&
        !/cc-csc|cvv|cvc/i.test(attrs(el)),
    );
  }

  /** "password" | "new-password" | "username" | null */
  function fieldKind(el) {
    if (!(el instanceof HTMLInputElement) || !visible(el) || !editable(el)) return null;
    if (isPassword(el)) return isNewPassword(el) ? "new-password" : "password";
    if (!isUserish(el)) return null;
    const pws = passwords(formOf(el) || document);
    if (pws.some((pw) => el.compareDocumentPosition(pw) & Node.DOCUMENT_POSITION_FOLLOWING && usernameFor(pw) === el)) return "username";
    // Username-first sign-in step.
    if (!passwords().length && strongUserHint(el)) return "username";
    return null;
  }

  // -------------------------------------------------------------------------
  // Filling

  let filling = false;
  const inputValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
  const selectValue = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set;

  function setValue(el, value) {
    el.focus({ preventScroll: true });
    (el instanceof HTMLSelectElement ? selectValue : inputValue).call(el, value);
    el.dispatchEvent(new InputEvent("input", { bubbles: true, composed: true, inputType: "insertReplacementText", data: value }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    el.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true, composed: true }));
    flash(el);
  }

  function setSelect(sel, candidates) {
    const norm = (s) => String(s).trim().toLowerCase();
    const wanted = candidates.filter(Boolean).map(norm);
    const opt = [...sel.options].find((o) => wanted.includes(norm(o.value)) || wanted.includes(norm(o.text)));
    if (!opt) return false;
    setValue(sel, opt.value);
    return true;
  }

  function withFilling(fn) {
    filling = true;
    userActed = true; // only ever runs because the user asked for it, here or in the popup
    try {
      return fn();
    } finally {
      setTimeout(() => (filling = false), 50);
    }
  }

  function fillLogin({ username, password, totp }, prefer = deepActive()) {
    return withFilling(() => {
      const all = passwords();
      let pw = prefer && isPassword(prefer) && visible(prefer) ? prefer : all.find((p) => !isNewPassword(p)) || all[0] || null;
      let user = pw ? usernameFor(pw) : null;
      if (!user && prefer && isUserish(prefer) && visible(prefer)) user = prefer;
      if (!user && !pw) user = allFields().find((el) => fieldKind(el) === "username") || null;

      let filled = false;
      let otpFilled = false;
      if (user && username) {
        setValue(user, username);
        filled = true;
      }
      if (pw && password) {
        setValue(pw, password);
        filled = true;
      }
      // Second-step pages ask only for the code.
      if (totp && !pw) {
        const otp = otpField();
        if (otp) {
          setValue(otp, totp);
          filled = otpFilled = true;
        }
      }
      return { filled, otpFilled };
    });
  }

  function fillGenerated(password) {
    return withFilling(() => {
      const focused = deepActive();
      const all = passwords();
      const fresh = all.filter(isNewPassword);
      let targets;
      if (focused && isPassword(focused)) {
        // The focused field and its confirmation in the same form.
        targets = [focused, ...fresh.filter((p) => p !== focused && formOf(p) === formOf(focused))];
      } else {
        targets = fresh.length ? fresh : all.length === 1 ? all : [];
      }
      targets.forEach((el) => setValue(el, password));
      return targets.length > 0;
    });
  }

  function classify(el, spec) {
    const ac = autocomplete(el).split(/\s+/);
    for (const [key, s] of spec) if (s.ac.some((a) => ac.includes(a))) return key;
    const a = attrs(el);
    for (const [key, s] of spec) if (s.re.test(a)) return key;
    return null;
  }

  function fieldsBy(spec) {
    const found = {};
    for (const el of allFields(document, "input, select")) {
      if (!visible(el) || !editable(el) || isPassword(el) || ["hidden", "submit", "button", "checkbox", "radio", "file", "image"].includes(el.type)) continue;
      const key = classify(el, spec);
      if (key && !found[key]) found[key] = el;
    }
    return found;
  }

  // Order matters: earlier entries win when several patterns match.
  const CARD_SPEC = [
    ["number", { ac: ["cc-number"], re: /card.?num|cc.?num|cardnumber|card.?no|kart.?n(o|umara)|credit.?card|\bpan\b/i }],
    ["cvv", { ac: ["cc-csc"], re: /cvv|cvc|csc|cvn|security.?code|güvenlik.?kod|guvenlik.?kod|card.?code/i }],
    ["month", { ac: ["cc-exp-month"], re: /exp.*month|month|\bmm\b|exp_?m\b|\bay\b/i }],
    ["year", { ac: ["cc-exp-year"], re: /exp.*year|year|\byy(yy)?\b|exp_?y\b|y[ıi]l/i }],
    ["exp", { ac: ["cc-exp"], re: /exp(iry|iration)?.?date|mm.?\/?.?yy|son.?kullan|valid.?thru|expir/i }],
    ["name", { ac: ["cc-name"], re: /card.?holder|holder|name.?on.?card|cc.?name|kart.?(üzerindeki|sahibi)|ad.?soyad|isim/i }],
  ];

  function fillCard(card) {
    const f = fieldsBy(CARD_SPEC);
    if (!f.number) return false;
    return withFilling(() => {
      const mm = String(card.expMonth || "").padStart(2, "0");
      const yyyy = String(card.expYear || "").length === 2 ? `20${card.expYear}` : String(card.expYear || "");
      const yy = yyyy.slice(-2);
      setValue(f.number, card.number);
      if (f.name && card.cardholder) setValue(f.name, card.cardholder);
      if (f.cvv && card.cvv) setValue(f.cvv, card.cvv);
      if (card.expMonth) {
        if (f.month) f.month instanceof HTMLSelectElement ? setSelect(f.month, [mm, String(Number(mm))]) : setValue(f.month, mm);
        if (f.year) f.year instanceof HTMLSelectElement ? setSelect(f.year, [yyyy, yy]) : setValue(f.year, f.year.maxLength === 2 ? yy : yyyy);
        if (f.exp && !f.month) {
          const long = f.exp.maxLength >= 7 || /yyyy/i.test(f.exp.getAttribute("placeholder") || "");
          setValue(f.exp, `${mm}/${long ? yyyy : yy}`);
        }
      }
      return true;
    });
  }

  const IDENTITY_SPEC = [
    ["email", { ac: ["email"], re: /e-?mail|eposta|e-posta/i }],
    ["phone", { ac: ["tel", "tel-national"], re: /phone|telefon|\btel\b|gsm|mobile|cep/i }],
    ["nationalId", { ac: [], re: /tc.?kimlik|tckn|national.?id|identity.?n(o|umber)|kimlik.?n(o|umara)/i }],
    ["birthDate", { ac: ["bday"], re: /birth|doğum|dogum|\bdob\b/i }],
    ["fullName", { ac: ["name"], re: /full.?name|ad.?soyad|your.?name|^\s*name\b/i }],
    ["lastName", { ac: ["family-name"], re: /last.?name|surname|family.?name|lname|soyad/i }],
    ["firstName", { ac: ["given-name"], re: /first.?name|given.?name|fname|\bad[ıi]?\b|\bisim\b/i }],
    ["company", { ac: ["organization"], re: /company|organi[sz]ation|firma|şirket|sirket/i }],
    ["postalCode", { ac: ["postal-code"], re: /zip|postal|posta.?kod/i }],
    ["city", { ac: ["address-level2"], re: /\bcity\b|town|şehir|sehir|\bil\b/i }],
    ["country", { ac: ["country", "country-name"], re: /country|ülke|ulke/i }],
    ["address", { ac: ["street-address", "address-line1"], re: /address|street|adres|sokak|cadde/i }],
  ];

  function fillIdentity(id) {
    const f = fieldsBy(IDENTITY_SPEC);
    const values = { ...id, fullName: [id.firstName, id.lastName].filter(Boolean).join(" ") };
    const keys = Object.keys(f).filter((k) => values[k]);
    if (keys.length < 2 && !(keys.length === 1 && keys[0] === "email")) return false;
    return withFilling(() => {
      for (const k of keys) {
        const el = f[k];
        if (el instanceof HTMLSelectElement) setSelect(el, [values[k]]);
        else setValue(el, values[k]);
      }
      return true;
    });
  }

  // -------------------------------------------------------------------------
  // UI (closed shadow root)

  // The app's mark (Logo.tsx) and the Lucide icons it uses (lucide.dev, ISC license).
  const LOGO =
    '<svg viewBox="5 5.75 90 90" fill="none" aria-hidden="true"><path d="M32,46 V31 A18,18 0 0 1 68,31 V46" stroke="currentColor" stroke-width="11"/><path fill="currentColor" fill-rule="evenodd" d="M36,40 H64 A20,20 0 0 1 84,60 V74 A20,20 0 0 1 64,94 H36 A20,20 0 0 1 16,74 V60 A20,20 0 0 1 36,40 Z M35,66 a5.5,9 0 1 0 11,0 a5.5,9 0 1 0 -11,0 Z M54,66 a5.5,9 0 1 0 11,0 a5.5,9 0 1 0 -11,0 Z"/></svg>';
  const icon = (paths) => `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`;
  const ICONS = {
    login: icon('<circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/>'),
    wand: icon('<path d="m21.64 3.64-1.28-1.28a1.21 1.21 0 0 0-1.72 0L2.36 18.64a1.21 1.21 0 0 0 0 1.72l1.28 1.28a1.2 1.2 0 0 0 1.72 0L21.64 5.36a1.2 1.2 0 0 0 0-1.72"/><path d="m14 7 3 3"/><path d="M5 6v4"/><path d="M19 14v4"/><path d="M10 2v2"/><path d="M7 8H3"/><path d="M21 16h-4"/><path d="M11 3H9"/>'),
    lock: icon('<rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>'),
    info: icon('<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>'),
    check: icon('<path d="M20 6 9 17l-5-5"/>'),
    close: icon('<path d="M18 6 6 18"/><path d="m6 6 12 12"/>'),
  };

  // Colors and sizes of keyra-app/src/index.css, as in popup.css; the page can't read that file.
  const CSS = `
    :host { all: initial; }
    * { box-sizing: border-box; font-family: "Inter", system-ui, sans-serif; }
    .layer { color-scheme:light; --surface:#ffffff; --subtle:#ececee; --hover:rgb(0 0 0 / .045); --selected:#d9d8dd; --line:#e2e2e4; --fg:#1d1d1f; --fg-2:#3c3c43; --muted:color-mix(in srgb, var(--fg-2) 80%, transparent); --brand:#2052cf; --primary:var(--brand); --primary-hover:#1a46b5; --ok:oklch(50.8% .118 165.612); --gray:#697281; --shadow:0 8px 24px rgb(0 0 0 / .14), 0 1px 3px rgb(0 0 0 / .08); color:var(--fg); line-height:1.4; -webkit-font-smoothing:antialiased; }
    @media (prefers-color-scheme: dark) {
      .layer { color-scheme:dark; --surface:#18181a; --subtle:#2a2a2e; --hover:rgb(255 255 255 / .06); --selected:#323236; --line:#3a3a3e; --fg:#f5f5f7; --fg-2:#d1d1d6; --muted:#98989d; --brand:#3a6ff0; --primary:color-mix(in srgb, var(--brand) 98%, black); --primary-hover:color-mix(in srgb, var(--brand) 80%, var(--surface)); --ok:oklch(69.6% .17 162.48); --shadow:0 8px 24px rgb(0 0 0 / .5); }
    }
    svg { display:block; width:100%; height:100%; }
    button { cursor:pointer; }
    :focus-visible { outline:2px solid var(--brand); outline-offset:2px; }
    .icon { position:fixed; z-index:2147483647; width:22px; height:22px; padding:4px; border:0; border-radius:6px; background:var(--primary); color:#fff; display:none; }
    .icon:hover { background:var(--primary-hover); }
    .logo { flex:none; width:18px; height:18px; padding:3.5px; border-radius:5px; background:var(--primary); color:#fff; }
    .menu { position:fixed; z-index:2147483647; display:none; flex-direction:column; gap:2px; padding:4px; background:var(--surface); border:1px solid var(--line); border-radius:12px; box-shadow:var(--shadow); max-height:280px; overflow-y:auto; }
    .head { display:flex; align-items:center; gap:7px; padding:5px 8px 4px; font-size:12.5px; font-weight:600; color:var(--muted); }
    .item { display:flex; align-items:center; gap:10px; width:100%; padding:7px 8px; border:0; border-radius:8px; background:none; color:inherit; text-align:left; }
    .item.passive { cursor:default; }
    .item:not(.passive):hover { background:var(--hover); }
    .item.active { background:var(--selected); }
    .tile { flex:none; width:28px; height:28px; padding:6.5px; border-radius:7px; background:linear-gradient(180deg, color-mix(in oklab, var(--tile) 85%, white), var(--tile)); box-shadow:inset 0 0 0 .5px rgb(0 0 0 / .1); color:#fff; }
    .tile.login { --tile:#2f6fe0; }
    .tile.wand { --tile:#1f9aa6; }
    .tile.lock, .tile.info { --tile:var(--gray); }
    .item .txt { min-width:0; display:flex; flex-direction:column; }
    .item .t1 { font-size:14px; font-weight:600; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
    .item .t2 { font-size:12.5px; color:var(--muted); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
    .item.passive .txt > * { white-space:normal; }
    .item.active .t2 { color:var(--fg-2); }
    .flash { position:fixed; z-index:2147483646; pointer-events:none; border-radius:6px; box-shadow:0 0 0 2px var(--brand); opacity:1; transition:opacity .6s ease .3s; }
    .toast { position:fixed; z-index:2147483647; right:16px; bottom:16px; display:flex; align-items:center; gap:8px; max-width:calc(100vw - 32px); padding:10px 14px 10px 10px; border-radius:8px; border:1px solid var(--line); background:var(--surface); font-size:13px; font-weight:500; box-shadow:var(--shadow); opacity:0; transform:translateY(6px); transition:opacity .2s, transform .2s; pointer-events:none; }
    .toast.on { opacity:1; transform:none; }
    .bar { position:fixed; z-index:2147483647; top:14px; right:14px; width:min(370px, calc(100vw - 28px)); background:var(--surface); border:1px solid var(--line); border-radius:12px; box-shadow:var(--shadow); padding:14px; display:flex; flex-direction:column; gap:14px; animation:in .18s cubic-bezier(.2,.8,.2,1); }
    @keyframes in { from { opacity:0; transform:translateY(-6px); } }
    .bar .top { display:flex; gap:12px; align-items:flex-start; }
    .bar .mark { flex:none; width:36px; height:36px; padding:8px; border-radius:9px; background:var(--primary); color:#fff; }
    .bar .txt { flex:1; min-width:0; }
    .bar .t1 { font-size:14px; font-weight:600; }
    .bar .t2 { font-size:12.5px; color:var(--muted); margin-top:1px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
    .bar .note { font-size:12.5px; color:var(--fg-2); margin-top:6px; }
    .bar .x { flex:none; width:24px; height:24px; margin:-2px -2px 0 0; padding:4px; border:0; border-radius:6px; background:none; color:var(--muted); }
    .bar .x:hover { background:var(--hover); color:var(--fg); }
    .bar .btns { display:flex; flex-wrap:wrap; gap:8px; }
    .bar .main { display:flex; gap:8px; margin-left:auto; }
    .btn { height:32px; padding:0 10px; border-radius:8px; border:1px solid var(--line); background:var(--surface); color:var(--fg); font-size:13.5px; font-weight:500; white-space:nowrap; }
    .btn:hover { background:var(--subtle); }
    .btn.primary { background:var(--primary); border-color:transparent; color:#fff; }
    .btn.primary:hover { background:var(--primary-hover); }
    .btn.ghost { border-color:transparent; color:var(--muted); margin-left:-10px; }
    .btn.ghost:hover { color:var(--fg); }
    .btn:disabled { opacity:.5; cursor:default; }
    .done { display:flex; align-items:center; gap:8px; font-size:14px; font-weight:600; color:var(--ok); }
    .done.none { color:var(--fg-2); font-weight:500; }
    .done .ok { flex:none; width:18px; height:18px; }
    @media (prefers-reduced-motion: reduce) {
      * { animation:none !important; transition:none !important; }
    }
  `;

  let ui = null;

  function el(tag, cls, html) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (html) e.innerHTML = html; // only our own static markup; page data always goes through textContent
    return e;
  }

  function getUi() {
    if (ui && ui.host.isConnected) return ui;
    const host = document.createElement("keyra-ui");
    host.style.cssText = "all:initial;position:fixed;top:0;left:0;width:0;height:0;z-index:2147483647;";
    const root = host.attachShadow({ mode: "closed" });
    const style = document.createElement("style");
    style.textContent = CSS;
    const layer = el("div", "layer");
    root.append(style, layer);
    document.documentElement.appendChild(host);

    const icon = el("button", "icon", LOGO);
    icon.type = "button";
    icon.title = "Keyra";
    const menu = el("div", "menu");
    layer.append(icon, menu);
    // Keep focus in the page field while the user clicks our UI.
    for (const node of [icon, menu]) node.addEventListener("mousedown", (e) => e.preventDefault());
    onUserClick(icon, () => (menuOpen ? closeMenu() : openMenu()));
    menu.addEventListener("pointermove", onMenuPointer);
    menu.addEventListener("pointerleave", () => {
      pointer = null;
      if (highlight?.byPointer) setHighlight(-1);
    });
    ui = { host, root, layer, icon, menu };
    return ui;
  }

  function flash(target) {
    const r = target.getBoundingClientRect();
    if (!r.width) return;
    const f = el("div", "flash");
    Object.assign(f.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
    getUi().layer.append(f);
    requestAnimationFrame(() => (f.style.opacity = "0"));
    setTimeout(() => f.remove(), 1000);
  }

  let toastTimer;
  function toast(text) {
    const { layer } = getUi();
    layer.querySelector(".toast")?.remove();
    const box = el("div", "toast", `<span class="logo">${LOGO}</span>`);
    box.append(document.createTextNode(text));
    layer.append(box);
    requestAnimationFrame(() => box.classList.add("on"));
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      box.classList.remove("on");
      setTimeout(() => box.remove(), 250);
    }, 2600);
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback for pages without focus / user activation.
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.cssText = "position:fixed;opacity:0;top:0;left:0;";
      getUi().layer.append(ta);
      ta.select();
      let ok = false;
      try {
        ok = document.execCommand("copy");
      } catch {
        /* not allowed */
      }
      ta.remove();
      return ok;
    }
  }

  // -------------------------------------------------------------------------
  // In-field menu

  let field = null;
  let kind = null;
  let info = null;
  let entries = [];
  let menuOpen = false;
  /** The entry Enter fills, or null: `{ index, byPointer, spot }`. See setHighlight(). */
  let highlight = null;
  /** Where the pointer last was over the menu: `{ spot, x, y }`, on the screen. */
  let pointer = null;

  /** Where the menu is, or null while it can't be seen. The page can move or hide our element. */
  function menuSpot() {
    const r = ui.menu.getBoundingClientRect();
    return menuOpen && r.width && r.height ? [r.left, r.top, r.width, r.height].join() : null;
  }

  /**
   * Highlights an entry. Only the user's own arrow key or pointer may lead here: it is their
   * choice of what Enter fills. It holds while the menu stays open in the same place.
   */
  function setHighlight(index, byPointer = false) {
    const spot = index < 0 ? null : menuSpot();
    highlight = spot && { index, byPointer, spot };
    ui.menu.querySelectorAll(".item").forEach((b, i) => b.classList.toggle("active", i === highlight?.index));
  }

  /** The highlighted entry's index or -1; forgets a highlight whose menu has moved. */
  function highlighted() {
    if (highlight && highlight.spot !== menuSpot()) setHighlight(-1);
    return highlight?.index ?? -1;
  }

  function moveHighlight(step) {
    const selectable = entries.map((x, i) => (x.type === "info" ? -1 : i)).filter((i) => i >= 0);
    if (!selectable.length) return;
    const pos = selectable.indexOf(highlighted());
    const next = pos < 0 ? (step > 0 ? 0 : selectable.length - 1) : (pos + step + selectable.length) % selectable.length;
    setHighlight(selectable[next]);
  }

  /**
   * Browsers also send (trusted) pointer events when something appears or moves under a resting
   * pointer. The user moved it only if its place on the screen changed while the menu's did not.
   */
  function onMenuPointer(e) {
    if (!e.isTrusted) return;
    const last = pointer;
    pointer = { spot: menuSpot(), x: e.screenX, y: e.screenY };
    if (!last || last.spot !== pointer.spot || (last.x === pointer.x && last.y === pointer.y)) return;
    const index = [...ui.menu.querySelectorAll(".item")].indexOf(e.target.closest(".item"));
    if (entries[index] && entries[index].type !== "info") setHighlight(index, true);
    else if (highlight?.byPointer) setHighlight(-1);
  }

  function place() {
    if (!field || !ui) return;
    const r = field.getBoundingClientRect();
    if (!r.width || r.bottom < 0 || r.top > innerHeight) {
      ui.icon.style.display = "none";
      ui.menu.style.display = "none";
      return;
    }
    if (r.width >= 90) {
      Object.assign(ui.icon.style, { display: "block", left: `${r.right - 28}px`, top: `${r.top + (r.height - 22) / 2}px` });
    } else ui.icon.style.display = "none";

    if (menuOpen) {
      const width = Math.min(Math.max(r.width, 260), 340);
      const left = Math.max(8, Math.min(r.left, innerWidth - width - 8));
      ui.menu.style.display = "flex";
      ui.menu.style.width = `${width}px`;
      ui.menu.style.left = `${left}px`;
      const h = ui.menu.offsetHeight;
      const below = r.bottom + 6 + h <= innerHeight || r.top - 6 - h < 0;
      ui.menu.style.top = `${below ? r.bottom + 6 : r.top - 6 - h}px`;
    } else ui.menu.style.display = "none";
    highlighted();
  }

  let placeQueued = false;
  function queuePlace() {
    if (placeQueued) return;
    placeQueued = true;
    requestAnimationFrame(() => {
      placeQueued = false;
      place();
    });
  }

  function buildEntries() {
    const list = [];
    if (kind === "new-password") list.push({ type: "generate", icon: "wand", t1: t("menuGenerate"), t2: t("menuGenerateSub") });
    const state = info?.state;
    if (state === "unlocked") {
      for (const l of info.logins) list.push({ type: "login", id: l.id, icon: "login", t1: l.name, t2: l.username || t("noUsername") });
      if (!info.logins.length && kind !== "new-password") list.push({ type: "info", icon: "info", t1: t("menuNoLogins"), t2: t("menuNoLoginsSub") });
    } else if (state === "locked") list.push({ type: "show", icon: "lock", t1: t("menuLocked"), t2: t("menuLockedSub") });
    else if (state === "offline") list.push({ type: "info", icon: "info", t1: t("menuOffline"), t2: t("menuOfflineSub") });
    else if (state === "unpaired") list.push({ type: "info", icon: "info", t1: t("menuUnpaired"), t2: t("menuUnpairedSub") });
    return list;
  }

  function renderMenu() {
    const { menu } = getUi();
    menu.replaceChildren();
    const head = el("div", "head", `<span class="logo">${LOGO}</span>`);
    head.append(document.createTextNode("Keyra"));
    menu.append(head);
    for (const entry of entries) {
      const passive = entry.type === "info";
      const b = el("button", `item${passive ? " passive" : ""}`);
      b.type = "button";
      const ic = el("span", `tile ${entry.icon}`, ICONS[entry.icon]);
      const txt = el("span", "txt");
      const t1 = el("span", "t1");
      t1.textContent = entry.t1;
      const t2 = el("span", "t2");
      t2.textContent = entry.t2 || "";
      txt.append(t1, t2);
      b.append(ic, txt);
      if (!passive) onUserClick(b, () => choose(entry));
      menu.append(b);
    }
  }

  function openMenu() {
    if (!field || !entries.length) return;
    menuOpen = true;
    highlight = pointer = null;
    renderMenu();
    place();
  }

  function closeMenu() {
    menuOpen = false;
    highlight = pointer = null;
    if (ui) ui.menu.style.display = "none";
  }

  function detach() {
    closeMenu();
    field = null;
    kind = null;
    if (ui) ui.icon.style.display = "none";
  }

  async function attach(target, k) {
    closeMenu();
    entries = []; // another field's, until the answer is here
    field = target;
    kind = k;
    const res = await send({ type: "pageInfo" });
    if (field !== target) return; // focus moved on meanwhile
    info = res.ok ? res.result : { state: "offline", logins: [], inlineMenu: true };
    if (!info.inlineMenu || (info.state === "cross-site" && kind !== "new-password")) return detach();
    entries = buildEntries();
    getUi();
    place();
    const useful = entries.some((e) => e.type === "login" || e.type === "generate" || e.type === "show");
    if (useful && !target.value) openMenu();
  }

  async function choose(entry) {
    const target = field;
    closeMenu();
    if (entry.type === "show") {
      send({ type: "show" });
      return;
    }
    if (entry.type === "generate") {
      const res = await send({ type: "generate" });
      if (!res.ok) return;
      target?.focus();
      fillGenerated(res.result.password);
      const copied = await copyText(res.result.password);
      toast(t(copied ? "generatedFilled" : "generatedFilledNoCopy"));
      return;
    }
    if (entry.type === "login") {
      const res = await send({ type: "fillFromMenu", id: entry.id });
      if (!res.ok) {
        toast(errorText(res.error));
        return;
      }
      const r = fillLogin(res.result, target);
      if (res.result.totp && !r.otpFilled && info?.autoCopyTotp && (await copyText(res.result.totp))) toast(t("totpCopied"));
    }
  }

  function onFocusIn(e) {
    if (!e.isTrusted || filling) return;
    const target = e.composedPath()[0];
    if (ui && e.composedPath().includes(ui.host)) return;
    if (target === field) return;
    const k = fieldKind(target);
    if (k) void attach(target, k);
    else detach();
  }

  function onFocusOut() {
    setTimeout(() => {
      if (field && deepActive() !== field) detach();
    }, 150);
  }

  function onKeyDown(e) {
    if (!e.isTrusted) return;
    userActed = true;
    const target = e.composedPath()[0];
    if (target === field && field) {
      if (e.key === "ArrowDown" && !menuOpen && entries.length) {
        e.preventDefault();
        openMenu();
        moveHighlight(1);
        return;
      }
      if (menuOpen) {
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          e.preventDefault();
          moveHighlight(e.key === "ArrowDown" ? 1 : -1);
          return;
        }
        if (e.key === "Enter") {
          const index = highlighted();
          if (index >= 0) {
            e.preventDefault();
            e.stopPropagation();
            void choose(entries[index]);
            return;
          }
          closeMenu(); // not for us: the form is sent as without Keyra
        }
        if (e.key === "Escape") {
          e.preventDefault();
          closeMenu();
          return;
        }
      }
      if (e.key.length === 1) closeMenu(); // typing by hand
    }
    if (e.key === "Enter" && target instanceof HTMLInputElement && (isPassword(target) || isUserish(target))) captureFrom(target);
  }

  // -------------------------------------------------------------------------
  // Capturing sign-ins

  /**
   * The user pressed a key or button on this page. Scripts often send the form for them, with
   * requestSubmit() (whose event is trusted) or button.click() (whose event is not). Without
   * this, a page could have anything offered for saving by itself.
   */
  let userActed = false;

  function captureFrom(origin) {
    const form = origin instanceof HTMLFormElement ? origin : formOf(origin);
    const scope = form || document;
    const pws = allFields(scope).filter((x) => isPassword(x) && x.value);
    if (!pws.length) {
      // Username-first step: remember the username for the password page.
      const user = allFields(scope).find((x) => isUserish(x) && x.value && strongUserHint(x));
      if (user) send({ type: "rememberUsername", username: user.value.trim() });
      return;
    }
    const values = pws.map((p) => p.value);
    const password = values[values.length - 1];
    // [new, confirm] → no current; [current, new(, confirm)] → the first differing value.
    const currentPassword = values.slice(0, -1).find((v) => v !== password) || "";
    const userField = usernameFor(pws[0], false);
    send({ type: "capture", username: userField?.value.trim() || "", password, currentPassword });
  }

  function onClick(e) {
    if (!e.isTrusted && !userActed) return;
    const target = e.composedPath()[0];
    if (!(target instanceof Element) || (ui && e.composedPath().includes(ui.host))) return;
    const btn = target.closest('button, input[type="submit"], input[type="button"], input[type="image"], [role="button"], a');
    if (!btn) return;
    const label = `${btn.textContent || ""} ${btn.getAttribute("value") || ""} ${btn.getAttribute("aria-label") || ""} ${btn.getAttribute("id") || ""}`.slice(0, 160);
    if (btn.getAttribute("type") === "submit" || (btn.tagName === "BUTTON" && !btn.getAttribute("type") && formOf(btn)) || SUBMIT_TEXT.test(label)) captureFrom(btn);
  }

  // -------------------------------------------------------------------------
  // Save / update bar (top frame)

  const shownPending = new Set();
  /** Anything else means the login is gone: it expired, was answered, or a newer one replaced it. */
  const DONE = { saved: "barSaved", updated: "barUpdated", exists: "barExists" };

  function showBar(p) {
    if (!isTop || shownPending.has(p.at)) return;
    shownPending.add(p.at);
    const { layer } = getUi();
    layer.querySelector(".bar")?.remove();

    const bar = el("div", "bar");
    bar.setAttribute("role", "dialog");
    const top = el("div", "top");
    const mark = el("span", "mark", LOGO);
    const txt = el("div", "txt");
    const t1 = el("div", "t1");
    t1.textContent = t(p.kind === "update" ? "barUpdateTitle" : "barSaveTitle");
    const t2 = el("div", "t2");
    t2.textContent = `${p.username || t("noUsername")} · ${p.kind === "update" ? p.name : p.host}`;
    const note = el("div", "note");
    note.textContent = t("barLocked");
    note.style.display = p.locked ? "block" : "none";
    txt.append(t1, t2, note);
    const x = el("button", "x", ICONS.close);
    x.type = "button";
    x.title = t("barNotNow");
    top.append(mark, txt, x);

    const btns = el("div", "btns");
    const never = el("button", "btn ghost");
    never.textContent = t("barNever");
    const later = el("button", "btn");
    later.textContent = t("barNotNow");
    const open = el("button", "btn");
    open.textContent = t("unlockKeyra");
    open.style.display = p.locked ? "" : "none";
    const save = el("button", "btn primary");
    save.textContent = t(p.kind === "update" ? "barUpdate" : "barSave");
    // The main buttons stay together when they don't fit next to "never".
    const main = el("div", "main");
    main.append(later, open, save);
    btns.append(never, main);
    bar.append(top, btns);
    layer.append(bar);

    const close = () => bar.remove();
    const act = async (action) => {
      for (const b of [never, later, save, open]) b.disabled = true;
      const res = await send({ type: "pendingAction", action, at: p.at });
      const gone = res.ok && res.result.done === "gone";
      if (action === "dismiss" || (action === "never" && !gone)) return close();
      if (!res.ok) {
        for (const b of [never, later, save, open]) b.disabled = false;
        note.textContent = res.error === "locked" ? t("barLocked") : errorText(res.error);
        note.style.display = "block";
        open.style.display = res.error === "locked" ? "" : "none";
        return;
      }
      const text = DONE[res.result.done];
      const done = el("div", text ? "done" : "done none", `<span class="ok">${text ? ICONS.check : ICONS.info}</span>`);
      done.append(document.createTextNode(t(text ?? "barGone")));
      bar.replaceChildren(done);
      setTimeout(close, text ? 1800 : 4000);
    };
    onUserClick(x, () => act("dismiss"));
    onUserClick(later, () => act("dismiss"));
    onUserClick(never, () => act("never"));
    onUserClick(save, () => act("save"));
    onUserClick(open, () => send({ type: "show" }));
  }

  // -------------------------------------------------------------------------
  // Messages from the background

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    switch (msg.type) {
      case "fill-login":
        sendResponse(fillLogin(msg.login));
        break;
      case "fill-card":
        sendResponse({ filled: fillCard(msg.card) });
        break;
      case "fill-identity":
        sendResponse({ filled: fillIdentity(msg.identity) });
        break;
      case "fill-generated":
        sendResponse({ filled: fillGenerated(msg.password) });
        break;
      case "show-pending":
        showBar(msg.pending);
        sendResponse({});
        break;
      case "toast":
        if (isTop) toast(msg.text);
        sendResponse({});
        break;
      case "copy":
        copyText(msg.text).then((ok) => msg.toast && toast(ok ? msg.toast : t("generatedFilledNoCopy")));
        sendResponse({});
        break;
      default:
        return false;
    }
    return false;
  });

  document.addEventListener("focusin", onFocusIn, true);
  document.addEventListener("focusout", onFocusOut, true);
  document.addEventListener("keydown", onKeyDown, true);
  document.addEventListener("click", onClick, true);
  document.addEventListener("submit", (e) => e.isTrusted && userActed && captureFrom(e.target), true);
  document.addEventListener("pointerdown", (e) => e.isTrusted && (userActed = true), true);
  window.addEventListener("scroll", queuePlace, { capture: true, passive: true });
  window.addEventListener("resize", queuePlace, { passive: true });

  // A field may already be focused (autofocus) before this script ran.
  const initial = deepActive();
  if (initial instanceof HTMLInputElement) onFocusIn({ isTrusted: true, composedPath: () => [initial] });

  if (isTop) {
    send({ type: "getPending" }).then((res) => res.ok && res.result && showBar(res.result));
  }
})();
