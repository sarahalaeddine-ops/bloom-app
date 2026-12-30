"use client";
import { useEffect, useState } from "react";
import { useT } from "../../lib/i18n";
import { onCelebrate, reducedMotion } from "../../lib/delight";
import { PetalBurst, BloomFlower } from "./Graphics";

// The celebrations (lib/delight.js): a petal burst for small wins, a blooming flower with falling
// petals for big ones, and a soft hug for hard days. Shown over the app for a moment; taps pass
// through, so she can carry on straight away.
var COLORS = ["#9B6DC5", "#E07A8A", "#C49A3C", "#4ABFB0", "#F2B8C6"];
var MS = { dose: 1100, scan: 1100, allDone: 2600, checkin: 2300, plan: 2300, hug: 2800 };

export default function Celebration() {
  var { t } = useT();
  var [c, setC] = useState(null); // { kind, id }

  useEffect(function () {
    var timer = null;
    var off = onCelebrate(function (d) {
      clearTimeout(timer);
      setC({ kind: d.kind, id: Date.now() });
      timer = setTimeout(function () { setC(null); }, MS[d.kind] || 1500);
    });
    return function () { off(); clearTimeout(timer); };
  }, []);

  if (!c) return null;
  var still = reducedMotion();

  if (c.kind === "dose" || c.kind === "scan") {
    return still ? null : <PetalBurst key={c.id} show={true} />;
  }

  if (c.kind === "hug") {
    return (
      <div key={c.id} className="fixed inset-0 z-[90] flex items-center justify-center pointer-events-none" role="status">
        <div className="hug-glow absolute w-72 h-72 rounded-full" aria-hidden="true" />
        <div className="hug-in relative bg-white/95 rounded-3xl px-6 py-5 text-center shadow-xl max-w-[300px] mx-4">
          <div className={"text-4xl mb-2 " + (still ? "" : "heartbeat")} aria-hidden="true">💜</div>
          <p className="text-bloom-text font-bold">{t("del.hug")}</p>
          <p className="text-bloom-muted text-sm mt-1">{t("del.hugSub")}</p>
        </div>
      </div>
    );
  }

  return (
    <div key={c.id} className="fixed inset-0 z-[90] flex items-center justify-center overflow-hidden pointer-events-none" role="status">
      {!still && Array.from({ length: 22 }, function (_, i) {
        return (
          <span key={i} className="petal-fall absolute top-0 w-3 h-4 rounded-full" aria-hidden="true"
            style={{ left: ((i * 37) % 100) + "%", backgroundColor: COLORS[i % COLORS.length], animationDelay: (i % 7) * 90 + "ms", "--sway": (i % 2 ? 1 : -1) * (20 + (i % 5) * 8) + "px", "--spin": (i * 61) % 360 + "deg" }} />
        );
      })}
      <div className="bloom-pop relative bg-white/95 rounded-3xl px-6 py-5 text-center shadow-xl max-w-[300px] mx-4">
        <div className="flex justify-center mb-1"><BloomFlower size={76} animate={!still} /></div>
        <p className="text-bloom-text font-bold">{t("del." + c.kind)}</p>
        <p className="text-bloom-muted text-sm mt-1">{t("del." + c.kind + "Sub")}</p>
      </div>
    </div>
  );
}

