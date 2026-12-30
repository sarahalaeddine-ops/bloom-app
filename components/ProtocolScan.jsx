"use client";
import { useRef, useState } from "react";
import { Camera } from "lucide-react";
import BloomLoader from "./ui/BloomLoader";
import { Sheet, Label } from "./ui/Common";
import { useT } from "../lib/i18n";
import { prepareFile, runAi } from "../lib/ai-client";
import { addPlan, removePlan, findMedNamed, planChange, saveMed, getAppts, fmtClock, toDate } from "../lib/schedule";
import { syncNative } from "../lib/reminders";
import { apptLabel } from "./ScheduleForms";
import { celebrate } from "../lib/delight";

// "Scan my protocol": she photographs (or picks a PDF of) her clinic's treatment plan, Nora reads the
// medicines and dated appointments (lib/ai-tasks.js "protocol"), and everything complete is added
// straight to Medications and Appointments, where she can edit or delete any line. What Nora found
// without a time waits here for her to type it in; an appointment of the same kind on the same day is
// not added twice. A medicine she already has is updated instead (a dose change her clinic sent:
// a screenshot of their message works too), and listed with the old and new dose.
// "Undo this scan" removes exactly what it added. The photo itself is not kept by Bloom.
var inputCls = "w-full bg-bloom-surface border border-bloom-border rounded-xl px-3 py-2 text-bloom-text text-sm outline-none focus:border-bloom-accent";

function medPlan(m) {
  return { name: m.name, dose: m.dose, type: m.type, times: m.times, start: m.start, end: m.end, days: m.days, notes: m.notes };
}

export default function ProtocolScan({ user, onClose, onSaved }) {
  var { t, lang, locale } = useT();
  var fileRef = useRef(null);
  var [reading, setReading] = useState(false);
  var [problem, setProblem] = useState(null); // { code, note }
  var [done, setDone] = useState(null); // { meds, appts, updated: [{ before, after }], waiting: [{ what, item, time }], skipped: [names], note }
  var [undone, setUndone] = useState(false);

  async function readFile(e) {
    var file = e.target.files && e.target.files[0];
    e.target.value = "";
    if (!file) return;
    setProblem(null);
    var prepared = await prepareFile(file);
    if (prepared.error) { setProblem({ code: prepared.error === "size" ? "size" : "type" }); return; }
    setReading(true);
    var out = await runAi("protocol", user, lang, { file: prepared });
    setReading(false);
    if (!out.protocol) { setProblem({ code: out.reason === "consent" ? "consent" : out.error === "busy" ? "busy" : "unavailable" }); return; }
    var p = out.protocol;
    if (!p.readable) { setProblem({ code: "unreadable", note: p.note }); return; }

    var skipped = [];
    var waiting = [];
    var meds = [];
    var changes = [];
    p.meds.forEach(function (m) {
      var have = findMedNamed(m.name);
      if (have) {
        var next = planChange(have, m);
        if (next && !changes.some(function (c) { return c.before.id === have.id; })) changes.push({ before: have, after: next });
        else skipped.push(m.name);
        return;
      }
      if (meds.some(function (x) { return x.name.toLowerCase() === m.name.toLowerCase(); })) { skipped.push(m.name); return; }
      if (m.times.length) meds.push(medPlan(m));
      else waiting.push({ what: "med", item: medPlan(m), time: "" });
    });
    var appts = [];
    var have = getAppts();
    p.appts.forEach(function (a) {
      if (have.some(function (x) { return x.kind === a.kind && x.date === a.date && x.kind !== "other"; })) { skipped.push(apptLabel(a, t) + " · " + dayLabel(a.date)); return; }
      var appt = { kind: a.kind, title: a.title, date: a.date, time: a.time, clinic: "", notes: "" };
      if (a.time) appts.push(appt);
      else waiting.push({ what: "appt", item: appt, time: "" });
    });
    var r = addPlan(meds, appts);
    if (r.error) { setProblem({ code: r.error === "limit" ? "limit" : "unavailable" }); return; }
    var updated = [];
    changes.forEach(function (c) {
      var u = saveMed(c.after);
      if (u.med) updated.push({ before: c.before, after: u.med });
    });
    syncNative();
    setDone({ meds: r.meds, appts: r.appts, updated: updated, waiting: waiting, skipped: skipped, note: p.note });
    if (r.meds.length || r.appts.length || updated.length) celebrate("plan");
  }

  function setWaitTime(i, v) {
    setDone(function (d) { var w = d.waiting.slice(); w[i] = { ...w[i], time: v, bad: false }; return { ...d, waiting: w }; });
  }

  function addWaiting(i) {
    var w = done.waiting[i];
    if (!w.time) { setDone(function (d) { var l = d.waiting.slice(); l[i] = { ...l[i], bad: true }; return { ...d, waiting: l }; }); return; }
    var r = w.what === "med" ? addPlan([{ ...w.item, times: [w.time] }], []) : addPlan([], [{ ...w.item, time: w.time }]);
    if (r.error) { setDone(function (d) { var l = d.waiting.slice(); l[i] = { ...l[i], bad: true }; return { ...d, waiting: l }; }); return; }
    syncNative();
    setDone(function (d) {
      return { ...d, meds: d.meds.concat(r.meds), appts: d.appts.concat(r.appts), waiting: d.waiting.filter(function (_, k) { return k !== i; }) };
    });
  }

  function undo() {
    removePlan(done.meds.map(function (m) { return m.id; }), done.appts.map(function (a) { return a.id; }));
    done.updated.forEach(function (u) { saveMed(u.before); });
    syncNative();
    setUndone(true);
  }

  function finish() {
    onSaved(done && !undone ? { meds: done.meds.length, appts: done.appts.length, updated: done.updated.length } : null);
  }

  function dayLabel(date) {
    var d = toDate(date, "12:00");
    return d ? d.toLocaleDateString(locale, { weekday: "short", day: "numeric", month: "short" }) : "";
  }

  return (
    <Sheet onClose={done ? finish : onClose}>
      <h2 className="text-lg font-bold text-bloom-text mb-1">{t("ps.title")}</h2>

      {!done && (
        <div>
          <p className="text-bloom-muted text-xs mb-4">{t("ps.sub")}</p>
          <div className="rounded-xl border border-purple-200 p-3 mb-4" style={{ background: "#F8F3FC" }}>
            <input ref={fileRef} type="file" accept="image/*,application/pdf" onChange={readFile} className="hidden" aria-hidden="true" tabIndex={-1} />
            <button type="button" onClick={function () { if (fileRef.current) fileRef.current.click(); }} disabled={reading}
              className="w-full py-3 rounded-xl bg-bloom-accent text-white text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-60">
              {reading ? <BloomLoader size={22} /> : <Camera size={16} />} {reading ? t("ps.reading") : t("ps.cta")}
            </button>
            <p className="text-bloom-dim text-[11px] mt-2 leading-relaxed">{t("ps.privacy")}</p>
            {problem && (
              <p className="text-bloom-muted text-xs mt-2" role="status">
                {t("ps.err." + problem.code)}{problem.note ? " " : ""}{problem.note ? <bdi>{problem.note}</bdi> : null}
              </p>
            )}
          </div>
          <button type="button" onClick={onClose} className="w-full py-3 rounded-xl bg-bloom-surface text-bloom-muted text-sm font-semibold">{t("common.cancel")}</button>
        </div>
      )}

      {done && undone && (
        <div>
          <p className="text-bloom-muted text-sm my-4" role="status">{t("ps.undone")}</p>
          <button type="button" onClick={finish} className="w-full py-3 rounded-xl bg-bloom-accent text-white text-sm font-semibold">{t("ps.done")}</button>
        </div>
      )}

      {done && !undone && (
        <div>
          <div className="bg-teal-50 border border-teal-200 rounded-2xl p-3 my-3" role="status">
            {(done.meds.length > 0 || done.appts.length > 0 || done.updated.length === 0) && <p className="font-bold text-bloom-teal text-sm">✦ {t("ps.added", { m: done.meds.length, a: done.appts.length })}</p>}
            {done.updated.length > 0 && <p className="font-bold text-bloom-teal text-sm">✦ {t("ps.updatedN", { n: done.updated.length })}</p>}
            <p className="text-bloom-muted text-xs mt-1">{t("ps.check")}</p>
            {done.note && <p className="text-bloom-muted text-[11px] mt-1"><bdi>{done.note}</bdi></p>}
          </div>

          {done.meds.length > 0 && <Label className="mb-2">{t("sec.medications")}</Label>}
          {done.meds.map(function (m) {
            return (
              <div key={m.id} className="bg-white rounded-xl px-3 py-2.5 border border-bloom-border mb-1.5 flex items-center gap-2">
                <span className="w-2 h-2 rounded-full flex-shrink-0" style={{ backgroundColor: m.color }} />
                <p className="text-bloom-text text-sm font-semibold flex-1 min-w-0 truncate"><bdi>{m.name}</bdi> <span className="font-normal text-bloom-muted"><bdi>{m.dose}</bdi></span></p>
                <span className="text-bloom-dim text-xs flex-shrink-0"><bdi>{m.times.map(function (x) { return fmtClock(x, locale); }).join(", ")}</bdi></span>
              </div>
            );
          })}

          {done.updated.length > 0 && <Label className="mb-2 mt-3">{t("ps.updated")}</Label>}
          {done.updated.map(function (u) {
            var b = u.before;
            var a = u.after;
            var was = [b.dose, b.times.map(function (x) { return fmtClock(x, locale); }).join(", ")].filter(Boolean).join(" · ");
            var now = [a.dose, a.times.map(function (x) { return fmtClock(x, locale); }).join(", ")].filter(Boolean).join(" · ");
            return (
              <div key={a.id} className="bg-white rounded-xl px-3 py-2.5 border border-teal-200 mb-1.5">
                <p className="text-bloom-text text-sm font-semibold"><bdi>{a.name}</bdi></p>
                <p className="text-bloom-muted text-xs mt-0.5"><bdi>{t("ps.change", { was: was || "—", now: now || "—" })}</bdi></p>
              </div>
            );
          })}

          {done.appts.length > 0 && <Label className="mb-2 mt-3">{t("sec.appointments")}</Label>}
          {done.appts.map(function (a) {
            return (
              <div key={a.id} className="bg-white rounded-xl px-3 py-2.5 border border-bloom-border mb-1.5 flex items-center gap-2">
                <p className="text-bloom-text text-sm font-semibold flex-1 min-w-0 truncate">{apptLabel(a, t)}</p>
                <span className="text-bloom-dim text-xs flex-shrink-0"><bdi>{dayLabel(a.date)} · {fmtClock(a.time, locale)}</bdi></span>
              </div>
            );
          })}

          {done.waiting.length > 0 && (
            <div className="rounded-2xl border border-amber-200 bg-amber-50 p-3 mt-3">
              <p className="text-bloom-text text-xs font-semibold mb-2">{t("ps.waiting")}</p>
              {done.waiting.map(function (w, i) {
                var label = w.what === "med" ? w.item.name + (w.item.dose ? " " + w.item.dose : "") : apptLabel(w.item, t) + " · " + dayLabel(w.item.date);
                return (
                  <div key={w.what + i} className="mb-2 last:mb-0">
                    <p className="text-bloom-text text-xs font-semibold mb-1"><bdi>{label}</bdi></p>
                    <div className="flex gap-2">
                      <input type="time" dir="ltr" value={w.time} aria-label={t("ps.timeFor", { x: label })} onChange={function (e) { setWaitTime(i, e.target.value); }} className={inputCls} />
                      <button type="button" onClick={function () { addWaiting(i); }} className="px-4 rounded-xl bg-bloom-accent text-white text-xs font-semibold flex-shrink-0">{t("ps.addOne")}</button>
                    </div>
                    {w.bad && <p className="text-red-500 text-[11px] mt-1" role="alert">{t("ps.needTime")}</p>}
                  </div>
                );
              })}
            </div>
          )}

          {done.skipped.length > 0 && <p className="text-bloom-dim text-[11px] mt-3"><bdi>{t("ps.skipped", { x: done.skipped.join(", ") })}</bdi></p>}
          <p className="text-bloom-dim text-[11px] my-3">{t("ps.clinic")}</p>
          <button type="button" onClick={finish} className="w-full py-3 rounded-xl bg-bloom-accent text-white text-sm font-semibold mb-2">{t("ps.done")}</button>
          {(done.meds.length > 0 || done.appts.length > 0 || done.updated.length > 0) && (
            <button type="button" onClick={undo} className="w-full py-2.5 text-bloom-rose text-sm font-semibold">{t("ps.undo")}</button>
          )}
        </div>
      )}
    </Sheet>
  );
}

// The way in, on Medications and Appointments: a card that opens the scan.
export function ScanPlanCard({ onOpen }) {
  var { t } = useT();
  return (
    <button type="button" onClick={onOpen} className="w-full text-start rounded-2xl p-4 mb-3 border border-purple-200 flex items-center gap-3" style={{ background: "#F8F3FC" }}>
      <span className="w-10 h-10 rounded-xl bg-bloom-accent text-white flex items-center justify-center flex-shrink-0" aria-hidden="true"><Camera size={18} /></span>
      <span className="flex-1 min-w-0">
        <span className="block text-bloom-text text-sm font-bold">{t("ps.open")}</span>
        <span className="block text-bloom-muted text-xs leading-relaxed mt-0.5">{t("ps.openSub")}</span>
      </span>
    </button>
  );
}
