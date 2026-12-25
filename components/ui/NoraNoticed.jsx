"use client";
import { useT } from "../../lib/i18n";
import { findPatterns } from "../../lib/patterns";

// "Nora noticed" on Home (lib/patterns.js): patterns in her check-ins, from fixed rules on her
// device. The weight warning tells her to call her clinic now; the others suggest what to do next.
var STYLE = {
  urgent: { box: "bg-red-50 border-red-200", title: "text-red-700" },
  mention: { box: "bg-amber-50 border-amber-200", title: "text-amber-800" },
  support: { box: "bg-purple-50 border-purple-200", title: "text-bloom-accent" },
};

export default function NoraNoticed({ checkins, goTab, openMore }) {
  var { t } = useT();
  var notices = findPatterns(checkins, new Date());
  if (!notices.length) return null;
  return (
    <div className="mb-3">
      {notices.map(function (n) {
        var s = STYLE[n.kind];
        var body = n.rule === "weight" ? t("pat.weight", { kg: n.kg })
          : n.rule === "symptom" ? t("pat.symptom", { s: t("sym." + n.symptom) })
            : t("pat." + n.rule);
        return (
          <section key={n.rule} role={n.kind === "urgent" ? "alert" : "status"} className={"rounded-2xl p-4 border mb-2 " + s.box}>
            <p className={"text-xs uppercase tracking-wider font-semibold mb-1 " + s.title}>✦ {t(n.kind === "urgent" ? "pat.urgentTitle" : "pat.title")}</p>
            <p className="text-bloom-text text-sm leading-relaxed">{body}</p>
            {n.kind === "support" && (
              <div className="flex gap-2 mt-3">
                <button onClick={function () { goTab("nora"); }} className="flex-1 py-2 rounded-xl bg-white border border-purple-200 text-bloom-accent text-xs font-semibold">{t("nb.ask")}</button>
                <button onClick={function () { openMore("coaching"); }} className="flex-1 py-2 rounded-xl bg-white border border-purple-200 text-bloom-accent text-xs font-semibold">{t("pat.coach")}</button>
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}
