// "Nora noticed" on Home: patterns in her own check-ins, worked out on her device with fixed rules
// (no AI, works offline), so a safety sign never depends on a model answering.
//
//   urgent   weight up 2 kg or more within about a day: an OHSS warning sign, call the clinic now.
//   mention  the same symptom on 3 check-in days in a row (within 5 days): worth telling the clinic.
//   support  anxiety 4-5, or mood hard/low, on her last 3 check-ins: an offer of support.
//
// Pure: takes her check-ins (any order) and "now", returns at most two notices, most serious first:
// [{ kind: "urgent" | "mention" | "support", rule, symptom?, kg? }].
var DAY = 86400000;

function time(c) {
  var t = new Date(c && c.date).getTime();
  return Number.isFinite(t) ? t : null;
}

function dayKey(t) {
  var d = new Date(t);
  return d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate();
}

export function findPatterns(checkins, now) {
  var nowT = (now || new Date()).getTime();
  var list = (Array.isArray(checkins) ? checkins : [])
    .filter(function (c) { var t = time(c); return t !== null && t <= nowT + DAY && t >= nowT - 7 * DAY; })
    .slice().sort(function (a, b) { return time(b) - time(a); });
  var out = [];

  // Weight: the newest weight against any weight logged up to 36 hours before it, in the last 3 days.
  var weighed = list.filter(function (c) { return typeof c.weight === "number" && c.weight > 0; });
  if (weighed.length >= 2 && nowT - time(weighed[0]) <= 3 * DAY) {
    var latest = weighed[0];
    var gain = 0;
    weighed.slice(1).forEach(function (c) {
      var gap = time(latest) - time(c);
      if (gap > 0 && gap <= 1.5 * DAY) gain = Math.max(gain, latest.weight - c.weight);
    });
    if (gain >= 2) out.push({ kind: "urgent", rule: "weight", kg: Math.round(gain * 10) / 10 });
  }

  // One check-in per day (her latest that day), newest first.
  var days = [];
  list.forEach(function (c) {
    var k = dayKey(time(c));
    if (!days.length || days[days.length - 1].key !== k) days.push({ key: k, t: time(c), c: c });
  });
  var last3 = days.slice(0, 3);
  var recent = last3.length === 3 && last3[0].t - last3[2].t <= 5 * DAY && nowT - last3[0].t <= 2 * DAY;

  if (recent) {
    var first = (last3[0].c.symptoms || []).filter(function (s) { return s !== "Feeling fine"; });
    var repeated = first.filter(function (s) { return last3.every(function (d) { return (d.c.symptoms || []).indexOf(s) !== -1; }); });
    if (repeated.length) out.push({ kind: "mention", rule: "symptom", symptom: repeated[0] });

    var anxious = last3.every(function (d) { return typeof d.c.anxiety === "number" && d.c.anxiety >= 4; });
    var low = last3.every(function (d) { return typeof d.c.mood === "number" && d.c.mood <= 1; });
    if (anxious || low) out.push({ kind: "support", rule: anxious ? "anxiety" : "mood" });
  }

  return out.slice(0, 2);
}
