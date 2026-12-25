"use client";
import { useEffect, useState } from "react";
import { Volume2, Square } from "lucide-react";
import { useT } from "../../lib/i18n";

// "Listen": reads Nora's words aloud with the phone's or computer's own voice (Web Speech API),
// in her language. Only voices that run on the device are used (localService), so the words are not
// sent anywhere. Hidden when the device has no such voice for her language (for example most Android
// web views).
var speaking = null; // the text currently being read, across buttons

function voiceFor(lang) {
  if (typeof window === "undefined" || !window.speechSynthesis) return null;
  var voices = window.speechSynthesis.getVoices() || [];
  var mine = voices.filter(function (v) { return v.localService && String(v.lang || "").toLowerCase().indexOf(lang) === 0; });
  var pref = { en: ["en-gb", "en-"], ar: ["ar-ae", "ar-sa", "ar-"], fr: ["fr-fr", "fr-"] }[lang] || [lang];
  for (var i = 0; i < pref.length; i++) {
    var hit = mine.find(function (v) { return String(v.lang).toLowerCase().indexOf(pref[i]) === 0; });
    if (hit) return hit;
  }
  return mine[0] || null;
}

export default function ListenButton({ text, className }) {
  var { t, lang } = useT();
  var [voice, setVoice] = useState(null);
  var [on, setOn] = useState(false);

  useEffect(function () {
    if (typeof window === "undefined" || !window.speechSynthesis) return undefined;
    function pick() { setVoice(voiceFor(lang)); }
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the device's voices, read once and when they load
    pick();
    window.speechSynthesis.addEventListener("voiceschanged", pick);
    return function () {
      window.speechSynthesis.removeEventListener("voiceschanged", pick);
      if (speaking === text) { window.speechSynthesis.cancel(); speaking = null; }
    };
  }, [lang, text]);

  if (!voice || !text) return null;

  function toggle() {
    var synth = window.speechSynthesis;
    synth.cancel();
    if (on) { setOn(false); speaking = null; return; }
    var u = new SpeechSynthesisUtterance(text);
    u.voice = voice;
    u.lang = voice.lang;
    u.rate = 0.95;
    u.onend = u.onerror = function () { setOn(false); if (speaking === text) speaking = null; };
    speaking = text;
    setOn(true);
    synth.speak(u);
  }

  return (
    <button type="button" onClick={toggle} aria-pressed={on} aria-label={on ? t("listen.stop") : t("listen.start")}
      className={"inline-flex items-center gap-1.5 text-bloom-accent text-xs font-semibold " + (className || "")}>
      {on ? <Square size={12} /> : <Volume2 size={14} />} {on ? t("listen.stop") : t("listen.start")}
    </button>
  );
}
