// The real content.js on a stand-in page (fake-page.js): what a page's scripts can and can't
// make it do, and what the save bar says.
import { test } from "node:test";
import assert from "node:assert/strict";
import { openPage } from "./fake-page.js";

const SCRIPTED = { isTrusted: false };
const logins = [{ id: "a", name: "Shop", username: "ann" }, { id: "b", name: "Shop", username: "bob" }];
const secrets = { a: { username: "ann", password: "ann-pw", totp: "" }, b: { username: "bob", password: "bob-pw", totp: "" } };

/** `state` is what the background says about the vault, `done` what it says to the save bar. */
async function open({ state = "unlocked", done = "saved", pending = null } = {}) {
  const page = await openPage((msg) => ({
    pageInfo: { inlineMenu: true, autoCopyTotp: false, state, logins: state === "unlocked" ? logins : [] },
    fillFromMenu: secrets[msg.id],
    generate: { password: "made-up" },
    getPending: pending,
    pendingAction: { done },
  })[msg.type] ?? {});
  return page;
}

/** Focuses the field as a script can: the menu opens, nothing else happens. */
async function withMenu(options) {
  const page = await open(options);
  page.password.focus();
  await page.settled();
  assert.ok(page.menuOpen());
  return page;
}
const acted = (page) => page.sent.filter((m) => !["pageInfo", "getPending"].includes(m.type));
const move = (page, i, x, y = 5, init) => page.fire(page.ui(".item")[i], "pointermove", { screenX: x, screenY: y, ...init });

test("a page's script can open the menu, but not fill, generate or open Keyra", async () => {
  for (const state of ["unlocked", "locked"]) {
    const page = await withMenu({ state });
    for (const key of ["Enter", "ArrowDown", "ArrowUp", "Enter"]) page.key(page.password, key, SCRIPTED);
    for (const node of [...page.ui(".item"), ...page.ui(".icon")]) page.fire(node, "click", SCRIPTED);
    move(page, 0, 1, 5, SCRIPTED);
    move(page, 0, 2, 5, SCRIPTED);
    page.key(page.password, "Enter", SCRIPTED);
    await page.settled();
    assert.deepEqual([acted(page), page.password.value], [[], ""], state);
    assert.equal(page.highlighted(), -1);
  }
});

test("Enter without a highlight is the page's: nothing is filled or held back", async () => {
  const page = await withMenu();
  const e = page.key(page.password, "Enter");
  await page.settled();
  assert.deepEqual([e.defaultPrevented, e.stopped, page.count("fillFromMenu")], [false, false, 0]);
});

test("arrow keys and Enter fill the highlighted login", async () => {
  for (const [keys, pw] of [[["ArrowDown"], "ann-pw"], [["ArrowDown", "ArrowDown"], "bob-pw"], [["ArrowUp"], "bob-pw"], [["ArrowDown", "ArrowDown", "ArrowDown"], "ann-pw"]]) {
    const page = await withMenu();
    for (const key of keys) assert.ok(page.key(page.password, key).defaultPrevented);
    const e = page.key(page.password, "Enter");
    await page.settled();
    assert.deepEqual([e.defaultPrevented, e.stopped, page.password.value], [true, true, pw], keys.join());
  }
});

test("a pointer highlights an entry only by moving over it", async () => {
  const page = await withMenu();
  move(page, 1, 100); // also what a browser sends when the menu appears under a resting pointer
  move(page, 1, 100);
  assert.equal(page.highlighted(), -1);
  move(page, 1, 101);
  assert.equal(page.highlighted(), 1);
  page.key(page.password, "Enter");
  await page.settled();
  assert.equal(page.password.value, "bob-pw");
});

test("a highlight made with the pointer ends when it leaves", async () => {
  const page = await withMenu();
  move(page, 0, 1);
  move(page, 0, 2);
  assert.equal(page.highlighted(), 0);
  page.fire(page.ui(".menu")[0], "pointerleave");
  assert.equal(page.highlighted(), -1);
});

test("a highlight does not survive the menu closing, another field or the menu moving", async () => {
  const cases = {
    "closed and opened": async (page) => {
      page.key(page.password, "Escape");
      page.fire(page.ui(".icon")[0], "click");
    },
    "another field": async (page) => page.user.focus(),
    "field moved": async (page) => {
      page.password.box = { ...page.password.box, top: 300 };
      page.fire(page.window, "scroll", SCRIPTED);
    },
    "our element moved by the page": async (page) => { page.ui(".menu")[0].style.top = "400px"; },
    "our element hidden by the page": async (page) => { page.document.querySelector("keyra-ui").style.display = "none"; },
  };
  for (const [name, change] of Object.entries(cases)) {
    for (const how of ["key", "pointer"]) {
      const page = await withMenu();
      if (how === "key") page.key(page.password, "ArrowDown");
      else for (const x of [1, 2]) move(page, 0, x);
      assert.equal(page.highlighted(), 0);
      await change(page);
      await page.settled();
      const target = page.document.activeElement;
      const e = page.key(target, "Enter");
      await page.settled();
      assert.deepEqual([e.defaultPrevented, page.count("fillFromMenu")], [false, 0], `${name}, ${how}`);
    }
  }
});

test("a field is never offered the entries of the one before it", async () => {
  const page = await withMenu();
  page.key(page.password, "ArrowDown");
  page.user.focus();
  page.key(page.user, "ArrowDown"); // the answer for this field is still on its way
  page.key(page.user, "Enter");
  await page.settled();
  assert.equal(page.count("fillFromMenu"), 0);
});

test("a click by the user fills; so does the menu opened with an arrow key", async () => {
  let page = await withMenu();
  page.fire(page.ui(".item")[1], "click");
  await page.settled();
  assert.equal(page.password.value, "bob-pw");

  page = await withMenu();
  page.key(page.password, "Escape");
  page.key(page.password, "ArrowDown");
  assert.ok(page.menuOpen());
  page.key(page.password, "Enter");
  await page.settled();
  assert.equal(page.password.value, "ann-pw");
});

const typed = { type: "capture", username: "eve", password: "typed-pw", currentPassword: "" };
const CAPTURES = {
  "requestSubmit()": (page) => page.fire(page.form, "submit"),
  "button.click()": (page) => page.fire(page.button, "click", SCRIPTED),
  "Enter in the field": (page) => page.key(page.password, "Enter"),
  "a click on the button": (page) => page.fire(page.button, "click"),
};

test("sign-ins are captured after the user did something", async () => {
  for (const [name, submit] of Object.entries(CAPTURES)) {
    const page = await open();
    page.user.value = "eve";
    page.password.value = "typed-pw";
    page.fire(page.password, "pointerdown");
    submit(page);
    assert.deepEqual(acted(page), [typed], name);
  }
});

test("a page alone cannot have logins or usernames captured", async () => {
  for (const pw of ["typed-pw", ""]) {
    const page = await open();
    page.user.value = "eve";
    page.password.value = pw;
    for (const type of ["keydown", "pointerdown", "click", "submit"]) page.fire(page.form, type, SCRIPTED);
    page.key(page.password, "Enter", SCRIPTED);
    CAPTURES["requestSubmit()"](page);
    CAPTURES["button.click()"](page);
    assert.deepEqual(acted(page), []);
    page.fire(page.password, "pointerdown");
    page.fire(page.form, "submit", SCRIPTED);
    assert.deepEqual(acted(page), []);
  }
});

const pending = { kind: "save", locked: false, name: "Shop", username: "eve", host: "shop.test", at: 42 };

test("the save bar says what happened, and for which login", async () => {
  for (const [done, text, ok] of [["saved", "barSaved", true], ["updated", "barUpdated", true], ["exists", "barExists", true], ["gone", "barGone", false]]) {
    const page = await open({ done, pending });
    page.fire(page.ui(".primary")[0], "click");
    await page.settled();
    assert.deepEqual(acted(page), [{ type: "pendingAction", action: "save", at: 42 }]);
    assert.equal(page.ui(".bar")[0].textContent, text);
    assert.equal(page.ui(".done")[0].classList.contains("none"), !ok, done);
  }
});

test("dismissing and never name the login too; never admits it when nothing happened", async () => {
  for (const [selector, action, done, bars] of [[".x", "dismiss", "dismiss", 0], [".x", "dismiss", "gone", 0], [".ghost", "never", "never", 0], [".ghost", "never", "gone", 1]]) {
    const page = await open({ done, pending });
    page.fire(page.ui(selector)[0], "click");
    await page.settled();
    assert.deepEqual(acted(page), [{ type: "pendingAction", action, at: 42 }]);
    assert.equal(page.ui(".bar").length, bars, `${action} ${done}`);
  }
});

test("the save bar ignores scripted clicks", async () => {
  const page = await open({ pending: { ...pending, locked: true } });
  for (const b of [...page.ui(".btn"), ...page.ui(".x")]) page.fire(b, "click", SCRIPTED);
  await page.settled();
  assert.deepEqual(acted(page), []);
});
