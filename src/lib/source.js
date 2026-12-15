// Where vault requests go: the desktop app's local bridge or the signed-in account. Both
// answer in the same shape.
import { accountCall, getAccount, withState } from "./account/session.js";
import { KeyraError, call as appCall } from "./keyra.js";

/** "account" | "app" | null. Browsers paired before there were modes are in "app" mode. */
export async function getMode() {
  const { mode, pairing } = await chrome.storage.local.get(["mode", "pairing"]);
  return mode ?? (pairing ? "app" : null);
}

/**
 * Null goes back to the choice. While an account is stored only signing out leaves account
 * mode: "account_exists".
 */
export async function setMode(mode) {
  if (mode !== "account" && mode !== "app" && mode !== null) throw new KeyraError("bad_request");
  await withState(async () => {
    if (mode !== "account" && (await getAccount())) throw new KeyraError("account_exists");
    if (mode) await chrome.storage.local.set({ mode });
    else await chrome.storage.local.remove("mode");
  });
}

export async function call(type, params = {}, timeoutMs) {
  return (await getMode()) === "account" ? accountCall(type, params) : appCall(type, params, timeoutMs);
}
