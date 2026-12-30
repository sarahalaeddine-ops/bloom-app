// Celebrations (lib/delight.js): on by default, can be turned off, and a hard day gets a hug.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { delightOn, setDelight, checkinKind, celebrate, KINDS } from "../lib/delight.js";

beforeEach(function () { localStorage.clear(); });

test("celebrations are on until she turns them off", function () {
  assert.equal(delightOn(), true);
  setDelight(false);
  assert.equal(delightOn(), false);
  setDelight(true);
  assert.equal(delightOn(), true);
});

test("a hard or low day gets a hug, never confetti", function () {
  assert.equal(checkinKind(0), "hug");
  assert.equal(checkinKind(1), "hug");
  assert.equal(checkinKind(2), "checkin");
  assert.equal(checkinKind(4), "checkin");
  assert.equal(checkinKind(null), "checkin");
  assert.ok(KINDS.indexOf("hug") !== -1);
});

test("celebrate is safe without a browser window", function () {
  assert.doesNotThrow(function () { celebrate("dose"); celebrate("not-a-kind"); });
});
