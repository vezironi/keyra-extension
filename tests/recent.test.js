// What the background remembers for a moment to notice a sign-in reported twice.
import { test } from "node:test";
import assert from "node:assert/strict";
import { recent } from "../src/lib/recent.js";

test("an entry is dropped when its time ends, not only ignored", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const seen = recent(10_000);
  assert.equal(seen.add("a"), true);
  t.mock.timers.tick(6000);
  assert.equal(seen.add("a"), false); // does not make it last longer
  assert.equal(seen.add("b"), true);
  t.mock.timers.tick(4000);
  assert.equal(seen.size, 1);
  assert.equal(seen.add("a"), true);
  t.mock.timers.tick(10_000);
  assert.equal(seen.size, 0);
});

test("clearing drops everything, and an old timer leaves a later entry alone", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const seen = recent(10_000);
  seen.add("a");
  t.mock.timers.tick(9000);
  seen.clear();
  assert.equal(seen.size, 0);
  assert.equal(seen.add("a"), true);
  t.mock.timers.tick(1000);
  assert.equal(seen.add("a"), false);
});
