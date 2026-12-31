// Delight: the small celebrations and motion that make Bloom feel alive (components/ui/Celebration.jsx).
//
//   celebrate(kind)  dose     a dose logged as taken: a small petal burst
//                    allDone  every dose of the day taken: the flower blooms, petals fall
//                    checkin  a check-in saved on an okay or good day
//                    hug      a check-in saved on a hard or low day: a soft hug, never confetti
//                    plan     a scan added medicines or appointments to her plan
//                    scan     scan results saved
// Every kind also gives a short buzz where the phone supports it (Android).
//
// She can turn celebrations off (Profile, store key "delight"); "Reduce motion" on her phone turns
// the movement off too, and only the message stays.
import { store } from "./store";

export var KINDS = ["dose", "allDone", "checkin", "hug", "plan", "scan"];
var BUZZ = { dose: 18, allDone: [20, 60, 30], checkin: 22, hug: [12, 80, 12], plan: [18, 50, 18], scan: 18 };

export function delightOn() {
  var v = store.get("delight", null);
  return v !== false;
}

export function setDelight(on) {
  store.set("delight", !!on);
}

export function reducedMotion() {
  try { return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches; } catch { return false; }
}

export function celebrate(kind, detail) {
  if (typeof window === "undefined" || typeof window.dispatchEvent !== "function" || typeof CustomEvent !== "function") return;
  if (KINDS.indexOf(kind) === -1 || !delightOn()) return;
  if (!reducedMotion()) {
    try { if (navigator.vibrate) navigator.vibrate(BUZZ[kind]); } catch {}
  }
  window.dispatchEvent(new CustomEvent("bloom:celebrate", { detail: { kind: kind, ...(detail || {}) } }));
}

export function onCelebrate(fn) {
  if (typeof window === "undefined" || typeof window.addEventListener !== "function") return function () {};
  function h(e) { fn(e.detail); }
  window.addEventListener("bloom:celebrate", h);
  return function () { window.removeEventListener("bloom:celebrate", h); };
}

// A check-in on a hard (0) or low (1) day gets a hug instead of a party.
export function checkinKind(mood) {
  return typeof mood === "number" && mood <= 1 ? "hug" : "checkin";
}
