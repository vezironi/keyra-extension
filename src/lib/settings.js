import { defaultGenerator } from "./generator.js";

export const defaultSettings = {
  /** Show the Keyra menu under login fields. */
  inlineMenu: true,
  /** Offer to save or update logins after signing in. */
  savePrompt: true,
  /** Copy the TOTP code after filling a login that has one. */
  autoCopyTotp: true,
  /** Hosts where saving is never offered. */
  never: [],
  generator: defaultGenerator,
  /** Minutes without activity until the account vault locks; 0: when the browser closes. */
  autoLockMinutes: 10,
};

export const AUTO_LOCK_MINUTES = [5, 10, 30, 60, 0];

export async function getSettings() {
  const { settings } = await chrome.storage.local.get("settings");
  const merged = { ...defaultSettings, ...settings, generator: { ...defaultGenerator, ...settings?.generator } };
  if (!AUTO_LOCK_MINUTES.includes(merged.autoLockMinutes)) merged.autoLockMinutes = defaultSettings.autoLockMinutes;
  return merged;
}

export async function setSettings(patch) {
  const next = { ...(await getSettings()), ...patch };
  await chrome.storage.local.set({ settings: next });
  return next;
}
