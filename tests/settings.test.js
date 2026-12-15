import test from "node:test";
import assert from "node:assert/strict";
import { installChrome } from "./chrome-mock.js";
import { getSettings, setSettings } from "../src/lib/settings.js";

test("auto-lock: 5, 10, 30, 60 or 0 minutes, anything else is 10", async () => {
  installChrome();
  assert.equal((await getSettings()).autoLockMinutes, 10);
  for (const minutes of [5, 10, 30, 60, 0]) {
    assert.equal((await setSettings({ autoLockMinutes: minutes })).autoLockMinutes, minutes);
    assert.equal((await getSettings()).autoLockMinutes, minutes);
  }
  for (const bad of [7, "5", -1, null, 1e9]) {
    await setSettings({ autoLockMinutes: bad });
    assert.equal((await getSettings()).autoLockMinutes, 10);
  }
});
