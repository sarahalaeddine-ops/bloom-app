// "Nora noticed" (lib/patterns.js): fixed rules over her own check-ins, on her device.
import { test } from "node:test";
import assert from "node:assert/strict";
import { findPatterns } from "../lib/patterns.js";

var NOW = new Date("2026-12-25T20:00:00");
function at(daysAgo, hour) { var d = new Date(NOW); d.setDate(d.getDate() - daysAgo); d.setHours(hour || 20, 0, 0, 0); return d.toISOString(); }

test("weight up 2 kg or more within about a day is urgent, and comes first", function () {
  var out = findPatterns([
    { date: at(0, 19), weight: 64.6, symptoms: ["Bloating"], anxiety: 2, mood: 2 },
    { date: at(1, 8), weight: 62.4, symptoms: ["Bloating"], anxiety: 2, mood: 2 },
    { date: at(2), weight: 62.3, symptoms: ["Bloating"], anxiety: 2, mood: 2 },
  ], NOW);
  assert.deepEqual(out[0], { kind: "urgent", rule: "weight", kg: 2.2 });
  assert.deepEqual(out[1], { kind: "mention", rule: "symptom", symptom: "Bloating" });
});

test("a slow gain over several days, or an old one, is not urgent", function () {
  assert.deepEqual(findPatterns([{ date: at(0), weight: 64.5 }, { date: at(3), weight: 62 }], NOW), []);
  assert.deepEqual(findPatterns([{ date: at(5), weight: 65 }, { date: at(5, 8), weight: 62 }], NOW), [], "more than 3 days ago");
});

test("the same symptom on 3 days in a row is worth mentioning; Feeling fine never is", function () {
  var days = [0, 1, 2].map(function (n) { return { date: at(n), symptoms: ["Feeling fine", "Headache"] }; });
  assert.deepEqual(findPatterns(days, NOW), [{ kind: "mention", rule: "symptom", symptom: "Headache" }]);
  var fine = [0, 1, 2].map(function (n) { return { date: at(n), symptoms: ["Feeling fine"] }; });
  assert.deepEqual(findPatterns(fine, NOW), []);
  var gap = [0, 1, 4].map(function (n) { return { date: at(n), symptoms: ["Headache"] }; });
  assert.deepEqual(findPatterns(gap, NOW).length, 1, "3 days within 5");
  var twoSameDay = [{ date: at(0, 9), symptoms: ["Headache"] }, { date: at(0, 20), symptoms: ["Headache"] }, { date: at(1), symptoms: ["Headache"] }];
  assert.deepEqual(findPatterns(twoSameDay, NOW), [], "two check-ins on one day count once");
});

test("high anxiety or hard days 3 check-ins running offers support; stale check-ins don't", function () {
  var anxious = [0, 1, 2].map(function (n) { return { date: at(n), anxiety: 4, mood: 2 }; });
  assert.deepEqual(findPatterns(anxious, NOW), [{ kind: "support", rule: "anxiety" }]);
  var low = [0, 1, 2].map(function (n) { return { date: at(n), anxiety: 2, mood: 1 }; });
  assert.deepEqual(findPatterns(low, NOW), [{ kind: "support", rule: "mood" }]);
  var old = [4, 5, 6].map(function (n) { return { date: at(n), anxiety: 5 }; });
  assert.deepEqual(findPatterns(old, NOW), []);
  assert.deepEqual(findPatterns(null, NOW), []);
  assert.deepEqual(findPatterns([{ date: "nope", weight: 90 }, {}], NOW), []);
});
