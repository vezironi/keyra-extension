<div align="center">

<img src="icons/icon-128.png" width="96" height="96" alt="Keyra logo">

# Keyra for your browser

**Autofill, login saving and a password generator for the [Keyra](https://github.com/vezironi/keyra-app) password vault.**
<br>
Sign in with a Keyra account to sync your vault end-to-end encrypted, or connect to the Keyra app on your computer.

![Manifest V3](https://img.shields.io/badge/Manifest-V3-111?style=flat-square)
![Chrome](https://img.shields.io/badge/Chrome-supported-111?style=flat-square&logo=googlechrome&logoColor=white)
![Edge](https://img.shields.io/badge/Edge-supported-111?style=flat-square&logo=microsoftedge&logoColor=white)
![Firefox](https://img.shields.io/badge/Firefox-121%2B-111?style=flat-square&logo=firefoxbrowser&logoColor=white)
![Version](https://img.shields.io/badge/version-0.2.0-111?style=flat-square)
![No build step](https://img.shields.io/badge/build-none-111?style=flat-square)

[![Chrome Web Store](https://img.shields.io/badge/Chrome%20Web%20Store-install-111?style=flat-square&logo=googlechrome&logoColor=white)](https://chromewebstore.google.com/detail/keyra/gjffghmmielhahajjgildpkpdpeikiha)

<img src="docs/screenshots/keyra-screenshot-1.png" alt="The Keyra popup listing the vault over a sign-in page" width="820">

</div>

---

## Features

<table>
<tr>
<td width="50%" valign="top">

### Sign in without typing
Click into a login field and pick an account. Keyra fills the username, the password and the 2FA code.

- Works on two-step sign-in pages
- Click an account, or highlight it with <kbd>↑</kbd> <kbd>↓</kbd> or the mouse and press <kbd>Enter</kbd>
- With nothing highlighted, <kbd>Enter</kbd> belongs to the page
- Only suggests logins for the site you're on

</td>
<td width="50%" valign="top">

<img src="docs/screenshots/keyra-screenshot-2.png" alt="In-field autofill menu">

</td>
</tr>
<tr>
<td width="50%" valign="top">

<img src="docs/screenshots/keyra-screenshot-3.png" alt="Password generator">

</td>
<td width="50%" valign="top">

### Strong passwords, made for you
Generate a unique password right in the sign-up form or from the popup.

- Fills both the password and confirm fields
- Passwords (8–64 characters) or PINs (4–12 digits)
- Unbiased `crypto.getRandomValues` generation with a strength meter

</td>
</tr>
<tr>
<td width="50%" valign="top">

### Sign in once, Keyra remembers
When you sign in or sign up, Keyra offers to save the login. Change a password and it offers to update it.

- Works on single-page apps too
- Turn it off for any site with **Never for this site**
- The prompt on the page never contains your password

</td>
<td width="50%" valign="top">

<img src="docs/screenshots/keyra-screenshot-4.png" alt="Save login prompt">

</td>
</tr>
</table>

**And more:** works with or without the desktop app · offline access to a signed-in vault · search logins, cards and identities from the toolbar · copy usernames, passwords and TOTP codes · fill payment and address forms · a toolbar badge with the number of saved logins for the current site · right-click menu · English and Turkish UI.

## Two ways to use it

You choose one when you open the extension for the first time. Only one is active at a time.

| | Keyra account | Keyra app |
|---|---|---|
| **Where the vault comes from** | The extension syncs it with the Keyra server, encrypted | The extension asks the app on the same computer |
| **Desktop app needed** | No | Yes, running and unlocked |
| **Without internet** | Works; changes are sent when you're back online | Works, as long as the app is running |
| **Network** | `https://api.keyra.live` or your own Keyra server | `127.0.0.1` only |
| **Locks** | After 5, 10, 30 or 60 minutes without activity, or when the browser closes | When the app locks |

Browsers already paired with the app keep working as they did. Account mode needs version 0.2.0 or later.

## Private by design

<img src="docs/screenshots/keyra-screenshot-5.png" alt="Choosing between a Keyra account and the Keyra app" width="820">

| | |
|---|---|
| 🔐 **Encrypted before it leaves** | With an account, your vault is encrypted and decrypted in your browser. The server never gets your master password, and the vault key only in wrapped form that it can't open. |
| 🤝 **Paired with your approval** | To use the app, you confirm a matching code in it before the extension gets access. |
| 🫥 **Hidden from web pages** | The in-page UI lives in a closed shadow DOM that sites can't read. A page only gets the login you choose to fill there: clicks and key presses made up by the page's scripts are ignored. |
| 🔒 **Locked means locked** | While the vault is locked, the extension can't read what's in it. |

### What stays on this device

**With an account**

| Where | What | Until |
|---|---|---|
| Extension storage on disk | Email, server address, encryption parameters, the vault key wrapped with a key made from your master password, the session id, and the refresh token encrypted with the vault key | You sign out |
| IndexedDB on disk | Your items and unsent changes as ciphertext. Readable next to them: id, type, revision, sequence number, key id (always empty for now), whether the item was deleted, and, from the ciphertext's length, its approximate size. Also the sync position, and the result, time and session id of the last sync | You sign out |
| Browser memory (`storage.session`) | The vault key and the access token | The vault locks or the browser closes |
| Browser memory | While a two-step code is awaited, the key that unwraps the vault key | The code is accepted or cancelled, at most 5 minutes |

The master password itself is never stored. How well the encrypted copies hold up, here and on the server, depends on how strong it is.

**With the app** the extension stores its pairing (a name, the date, an id and an access token) and no copy of the vault.

**In both modes** your settings, including the sites where saving is turned off, are stored on disk. Browser memory also holds, readable for the extension and also while the vault is locked:

- the last 20 generated passwords, until you clear the list, sign out of the account or close the browser;
- after you sign in to a site, the login being offered for saving, and on multi-step pages the username, until you answer, close the tab, sign out of the account or close the browser.

Signing out removes the account's data from the extension's storage. The browser may keep remnants of deleted data in its own files for a while; of the vault that is ciphertext, but your email address can be readable there.

### What the Keyra server can and can't see

This applies to account mode only.

| The server can't see | The server does see |
|---|---|
| Your master password and vault key | Your email address, language and when the account was created |
| Names, usernames, passwords, site addresses, notes, cards and everything else inside your records | For each record (item, folder, collection, subscription or preferences): its id, type, revision, size, when it changed and whether it was deleted. For each attachment: its id, size and when it was added |
| Which sites you visit: the extension doesn't send them | For each signed-in device: its name (such as "Keyra extension · Chrome · Windows"), when it signed in and was last used, and its last IP address |
| | A login key made from your master password, of which it keeps a hash; the vault key wrapped twice, for the master password and for the recovery code; a hash of the recovery key; the two-step verification secret, if you use it |

The extension reads and writes only items. It downloads the other records as ciphertext along with them and discards them; folders, collections, subscriptions, preferences and attachments are written by the Keyra app.

The extension contacts the server when you sign in or out and, while unlocked, after unlocking and saving, about every 5 minutes, and when you open the popup. See the [protocol](https://github.com/vezironi/keyra-server/blob/main/protocol/PROTOCOL.md) for the details.

**Who else is involved.** The hosted service at `api.keyra.live` relies on outside providers for hosting, the database, rate limiting and email. They process the data in the table above for the service, possibly outside your country, Türkiye and the European Economic Area. The email provider gets your address and the message itself: verification codes and notices, such as the name of a device that just signed in. Which providers these are can change; the service's privacy policy is the place for the current list. It is not published yet, there is only a [draft](https://github.com/vezironi/keyra-server/blob/main/legal/PRIVACY.en.md).

**How long.** In the server's code, a regular cleanup removes a device's session, with its IP address, after 30 days without use, expired email codes, request counters (by IP address or email) after a day, and the marks of deleted records after 90 days. Your account data and vault stay until you delete the account in the app. Providers' own logs and backups are not covered by that.

If you run your own server, you choose the providers.

### Known limits

- Creating an account, recovering it, deleting it, managing two-step verification, editing or deleting items, and attachments are only possible in the Keyra app.
- Signing out while the vault is locked removes the data here but doesn't end the session on the server: the token for that is encrypted with the vault key. Unlock first, or remove the device in the app.
- While the vault is unlocked, its key is in the browser's memory. Software that controls your computer or browser could read it.
- The server can't reset a forgotten master password. The recovery kit in the app is the only way back.

## Keyboard shortcuts

| Action | Windows / Linux | macOS |
|---|---|---|
| Open Keyra | <kbd>Ctrl</kbd> <kbd>Shift</kbd> <kbd>Y</kbd> | <kbd>⌘</kbd> <kbd>Shift</kbd> <kbd>Y</kbd> |
| Fill the login for this site | <kbd>Ctrl</kbd> <kbd>Shift</kbd> <kbd>L</kbd> | <kbd>⌘</kbd> <kbd>Shift</kbd> <kbd>L</kbd> |
| Generate and fill a password | <kbd>Ctrl</kbd> <kbd>Shift</kbd> <kbd>9</kbd> | <kbd>⌘</kbd> <kbd>Shift</kbd> <kbd>9</kbd> |

You can change them at `chrome://extensions/shortcuts` (or `about:addons` → ⚙ → *Manage Extension Shortcuts* in Firefox).

## Getting started

> [!NOTE]
> You need a Keyra account or the [Keyra desktop app](https://github.com/vezironi/keyra-app) running on the same computer. Accounts are created in the app.

### 1. Install the extension

**Chrome, Edge, Brave, Opera, Vivaldi** — install the published build from the [Chrome Web Store](https://chromewebstore.google.com/detail/keyra/gjffghmmielhahajjgildpkpdpeikiha).

To run the extension from source instead, there is no build step: the repo is the extension.

```bash
git clone https://github.com/vezironi/keyra-extension.git
```

**Chrome, Edge, Brave, Opera, Vivaldi (from source)**
1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and pick the `keyra-extension` folder.

**Firefox (121+)** — not published to Add-ons yet; load it from source. Version 0.2.0 has not been tried in Firefox yet.
1. Open `about:debugging#/runtime/this-firefox`.
2. Click **Load Temporary Add-on…** and pick `manifest.json`.

### 2. Sign in or connect

Click the Keyra icon in the toolbar and choose one.

**With your Keyra account**
1. Choose **Sign in with your Keyra account**.
2. Enter your email and master password, and the 6-digit code if you use two-step verification.

Your own Keyra server goes under **Advanced**. Its address must start with `https://`; `http://` is accepted only for `localhost` and `127.0.0.1`.

**With the Keyra app**
1. Open Keyra and unlock it.
2. Allow the extension in **Settings → Browser**.
3. Choose **Connect to the app on this computer**, press **Connect to Keyra** and approve the matching code in the app.

> [!TIP]
> Opened Keyra with **Try with a test account**? Use **Connect in test mode** in the popup to pair with the sample vault without the approval step. The **Connection test** in settings checks every step end to end.

## How it works

```
                              ┌─ app mode ──────▶  Keyra app on this computer
┌───────────────────────┐     │                    127.0.0.1:47390/v1, HTTP + token
│    Keyra extension    │     │                    answers one request at a time
│                       │ ────┤
│  popup · background   │     │
│  content script       │     └─ account mode ──▶  Keyra server
└───────────────────────┘                          HTTPS, ciphertext only for vault items
                                                   encrypted copy in IndexedDB
```

`source.js` sends every vault request to the app or to the account. Both answer in the same shape, so filling and saving don't know the difference.

- **App mode:** the app holds the vault and refuses vault requests while it's locked.
- **Account mode:** keys are derived with Argon2id and HKDF-SHA256, records are encrypted with XChaCha20-Poly1305. The code comes from the [noble](https://paulmillr.com/noble/) libraries, copied into `src/vendor`. Sign-in stops if the server asks for weak key derivation settings. When the same password was changed on two devices, the later one wins and the other goes into the password history.

The extension makes no other network requests and contains no analytics.

### Project layout

```
keyra-extension/
├── manifest.json          # MV3 manifest (Chromium + Firefox)
├── _locales/              # en, tr
├── docs/                  # screenshots, store listing, design notes
├── icons/
├── src/
│   ├── background.js      # service worker: messages, commands, context menu, badge, save flow
│   ├── content.js         # in-field menu, autofill, save prompt (closed shadow DOM)
│   ├── lib/
│   │   ├── source.js      # routes vault requests to the app or the account
│   │   ├── keyra.js       # client for the app's local bridge + pairing
│   │   ├── account/       # account mode
│   │   │   ├── session.js # sign-in, unlock, auto-lock, sign-out, when to sync
│   │   │   ├── api.js     # HTTP client for the Keyra server
│   │   │   ├── crypto.js  # key derivation and encryption
│   │   │   ├── store.js   # encrypted records in IndexedDB
│   │   │   ├── sync.js    # pull, push, conflicts
│   │   │   ├── merge.js   # conflict rule
│   │   │   └── requests.js# answers vault requests like the app does
│   │   ├── totp.js        # verification codes
│   │   ├── generator.js   # password / PIN generator and strength estimate
│   │   ├── domain.js      # site matching (base domains, multi-part TLDs)
│   │   ├── recent.js      # notices a sign-in reported twice, for 10 seconds
│   │   └── settings.js    # user settings with defaults
│   ├── popup/             # This site · Vault · Generator tabs, account screens, settings
│   └── vendor/            # unmodified crypto libraries with their licenses
└── tests/                 # not part of the store package
```

`generator.js`, `domain.js`, `totp.js` and `merge.js` follow the same rules as their counterparts in `keyra-app/src/lib`, so the app and the extension agree on strength scores, which logins belong to a site, and how conflicts end.

## Development

There is no build step. The tests need a recent Node (last run with Node 26):

```bash
npm install
npm test
```

`tests/e2e.test.js` is skipped by default. It checks account mode against the real [keyra-server](https://github.com/vezironi/keyra-server) code running on your computer: sign-in, sync between two devices, conflicts, two-step verification, ended sessions and sign-out. It accepts only a loopback address, and the top of the file explains how to start a throwaway server:

```bash
KEYRA_E2E_SERVER=http://127.0.0.1:18787 KEYRA_E2E_MAILBOX=<data folder>/mail.jsonl node --test tests/e2e.test.js
```

## Permissions

| Permission | Why |
|---|---|
| `storage` | Settings, the pairing with the app, and the signed-in account with its encrypted data |
| `unlimitedStorage` | Keep the browser from deleting the encrypted vault copy, and changes not sent yet, when disk space runs low |
| `alarms` | Lock the vault on time, sync about every 5 minutes while unlocked, drop an unfinished two-step sign-in |
| `tabs`, `webNavigation` | Know which site and frames to fill |
| `contextMenus` | Right-click **Fill login** / **Generate password** |
| `clipboardWrite` | Copy passwords and verification codes |
| `favicon` | Show the site icons the browser already has in the popup |
| `http://127.0.0.1:47390/*` | Talk to the Keyra app (app mode) |
| `http://*/*`, `https://*/*` | Show the in-field menu, fill and offer to save on websites; reach the Keyra server or your own (account mode) |

## Packaging for the stores

Both stores want `manifest.json` at the **root** of the zip, so never compress the `keyra-extension` folder itself — that buries the manifest one level down and the upload is rejected with *manifest.json is not found*. `git archive` gets the layout right and drops `docs/`, `tests/`, `README.md` and the npm files via `export-ignore`:

```bash
git archive --format=zip -o ../keyra-extension.zip HEAD
```

Avoid PowerShell's `Compress-Archive`: on Windows PowerShell 5.1 it writes subfolder entries as `src\popup.js` with backslashes, which browsers cannot read.

Check the package against Mozilla's validator before uploading, and pin the major version — older linters report the data collection property as *reserved* and miss what AMO now enforces:

```bash
npx addons-linter@10 keyra-extension.zip
```

Expect **0 errors and 10 warnings**, all of them safe:

| Warning | Why it is expected |
|---|---|
| `MANIFEST_PERMISSIONS` (`favicon`) | Chrome-only permission; Firefox ignores it |
| `BACKGROUND_SERVICE_WORKER_IGNORED` | Chrome's entry point; Firefox uses `background.scripts` |
| `KEY_FIREFOX_UNSUPPORTED_BY_MIN_VERSION` | `data_collection_permissions` needs Firefox 140, and `strict_min_version` stays at 121 so older Firefox is still supported |
| `KEY_FIREFOX_ANDROID_UNSUPPORTED_BY_MIN_VERSION` | Same key on Android, which needs 142 |
| `UNSAFE_VAR_ASSIGNMENT` (×6) | Every `innerHTML` value is our own static markup, mostly SVG icons; vault and page data always go through `textContent` |

## Data collection declaration

AMO requires `browser_specific_settings.gecko.data_collection_permissions` for new submissions. Mozilla counts data that leaves the extension, so both the app and the server are covered:

| Declared | App mode: to the app on this computer | Account mode: to the Keyra server |
|---|---|---|
| `authenticationInfo` | Usernames and passwords you enter on sites, to check, save or update them | The login key made from your master password, two-step codes, and saved logins as ciphertext |
| `browsingActivity` | The address of the page you're on, to find its logins | Not sent |
| `financialAndPaymentInfo` | Filled into the page you choose | Filled into the page you choose |
| `personallyIdentifyingInfo` | Identity details filled into the page you choose | The same, and your email address |

The extension sends data only to the app or to the Keyra server you signed in to, never to advertisers or analytics services. The hosted server's providers process data on its behalf, see [What the Keyra server can and can't see](#what-the-keyra-server-can-and-cant-see). [docs/store-listing.md](docs/store-listing.md) has the store texts and the answers to the stores' data questions.

## Related

- [**keyra-app**](https://github.com/vezironi/keyra-app): the desktop vault
- [**keyra-server**](https://github.com/vezironi/keyra-server): the sync server, also for running your own
- [**keyra-web**](https://github.com/vezironi/keyra-web): the website

<div align="center">
<br>
<sub>Made with care for people who'd rather keep their passwords to themselves.</sub>
</div>
