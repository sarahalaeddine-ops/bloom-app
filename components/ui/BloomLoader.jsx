"use client";
// Bloom's loader: six petals opening one after another around a golden centre, instead of a spinner.
// With "Reduce motion" on, the petals stay still.
var COLORS = ["#9B6DC5", "#E07A8A", "#C49A3C", "#4ABFB0", "#9B6DC5", "#E07A8A"];

export default function BloomLoader({ size = 40, label, className = "" }) {
  return (
    <span className={"inline-flex items-center gap-2 " + className} role="status">
      <svg width={size} height={size} viewBox="0 0 100 100" aria-hidden="true">
        {COLORS.map(function (c, i) {
          return (
            <ellipse key={i} cx="50" cy="28" rx="13" ry="22" fill={c} opacity="0.85" className="loader-petal"
              style={{ transform: "rotate(" + i * 60 + "deg)", transformOrigin: "50px 50px", animationDelay: i * 0.15 + "s" }} />
          );
        })}
        <circle cx="50" cy="50" r="10" fill="#C49A3C" className="loader-core" />
      </svg>
      {label && <span className="text-bloom-muted text-xs">{label}</span>}
    </span>
  );
}

// Grey shimmering lines while a card waits for its words.
export function Shimmer({ lines = 3 }) {
  return (
    <span className="block space-y-2" aria-hidden="true">
      {Array.from({ length: lines }, function (_, i) {
        return <span key={i} className="shimmer block h-3 rounded-full" style={{ width: [92, 78, 64, 85][i % 4] + "%" }} />;
      })}
    </span>
  );
}
