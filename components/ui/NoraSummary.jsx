"use client";
import { useState } from "react";
import { RefreshCw } from "lucide-react";
import { useT } from "../../lib/i18n";
import { cachedSummary, loadSummary } from "../../lib/ai-client";
import ListenButton from "./ListenButton";
import BloomLoader, { Shimmer } from "./BloomLoader";

// "Nora's cycle summary" in the Cycle Report (lib/ai-tasks.js "summary"): her cycle so far in plain
// words, from her own logs, with questions for her doctor. She asks for it (it isn't written on every
// visit); kept for the day, and printed with the report.
export default function NoraSummary({ user }) {
  var { t, lang } = useT();
  var [summary, setSummary] = useState(function () { return cachedSummary(lang); });
  var [loading, setLoading] = useState(false);
  var [reason, setReason] = useState(null);
  var shown = summary || cachedSummary(lang);

  async function load(force) {
    setLoading(true);
    setReason(null);
    var out = await loadSummary(user, lang, force);
    setLoading(false);
    if (out.summary) setSummary(out.summary);
    else setReason(out.reason === "consent" ? "consent" : out.error === "busy" ? "busy" : "unavailable");
  }

  return (
    <section aria-labelledby="ns-title" className="bg-white rounded-2xl p-4 border border-purple-200 mb-3">
      <div className="flex items-center justify-between mb-2">
        <h2 id="ns-title" className="text-bloom-accent text-xs uppercase tracking-wider font-semibold">✦ {t("sum.title")}</h2>
        {shown && (
          <button onClick={function () { load(true); }} disabled={loading} aria-label={t("sum.again")} className="no-print w-9 h-9 -m-2 flex items-center justify-center text-bloom-dim disabled:opacity-40">
            <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
          </button>
        )}
      </div>
      {!shown && (
        <div className="no-print">
          <p className="text-bloom-muted text-xs leading-relaxed mb-3">{t("sum.intro")}</p>
          <button onClick={function () { load(false); }} disabled={loading} className="w-full py-2.5 rounded-xl bg-bloom-accent text-white text-sm font-semibold disabled:opacity-60">
            {loading ? t("sum.writing") : t("sum.cta")}
          </button>
          {loading && <div className="mt-3 flex gap-3 items-start"><BloomLoader size={30} /><div className="flex-1"><Shimmer lines={3} /></div></div>}
          {reason === "consent" && <p className="text-bloom-muted text-xs mt-2">{t("ai.needsConsent")}</p>}
          {reason === "busy" && <p className="text-bloom-muted text-xs mt-2">{t("ai.busy")}</p>}
          {reason === "unavailable" && <p className="text-bloom-muted text-xs mt-2">{t("ai.unavailable")}</p>}
        </div>
      )}
      {shown && (
        <div aria-live="polite">
          {shown.overview && <p className="text-bloom-text text-sm leading-relaxed mb-2"><bdi>{shown.overview}</bdi></p>}
          {shown.points.length > 0 && (
            <ul className="space-y-1.5 mb-3">
              {shown.points.map(function (l, i) { return <li key={i} className="text-bloom-text text-sm leading-relaxed flex gap-2"><span className="text-bloom-accent" aria-hidden="true">•</span><bdi>{l}</bdi></li>; })}
            </ul>
          )}
          {shown.questions.length > 0 && (
            <div className="bg-bloom-surface rounded-xl px-3 py-2 mb-3">
              <p className="text-bloom-text text-xs font-semibold mb-1">{t("sum.questions")}</p>
              {shown.questions.map(function (q, i) { return <p key={i} className="text-bloom-muted text-xs leading-relaxed"><bdi>{q}</bdi></p>; })}
            </div>
          )}
          <div className="no-print"><ListenButton text={[shown.overview].concat(shown.points).filter(Boolean).join(". ")} className="mb-2" /></div>
          <p className="text-bloom-dim text-[11px]">{t("ai.notMedical")}</p>
        </div>
      )}
    </section>
  );
}
