"use client";

import { useEffect, useMemo, useRef, useState } from "react";

interface Point { t: string; views: number }

const PAD = { l: 52, r: 12, t: 12, b: 28 };

function compact(n: number) {
  return new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(n);
}
function when(iso: string) {
  return new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric" });
}

function niceMax(v: number) {
  if (v <= 0) return 10;
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  const m = v / p;
  const step = [1, 1.25, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((s) => m <= s) ?? 10;
  return step * p;
}

export function ViewsChart({ points }: { points: Point[] }) {
  const ref = useRef<SVGSVGElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  // Draw at the container's real width so text stays readable on phones.
  const [W, setW] = useState(640);
  const H = W < 480 ? 200 : 240;
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(240, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const geo = useMemo(() => {
    const ts = points.map((p) => Date.parse(p.t));
    const t0 = Math.min(...ts);
    const t1 = Math.max(...ts);
    const yMax = niceMax(Math.max(...points.map((p) => p.views)));
    const x = (t: number) => PAD.l + (t1 === t0 ? 0.5 : (t - t0) / (t1 - t0)) * (W - PAD.l - PAD.r);
    const y = (v: number) => PAD.t + (1 - v / yMax) * (H - PAD.t - PAD.b);
    const xy = points.map((p, i) => ({ x: x(ts[i]), y: y(p.views) }));
    const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => f * yMax);
    return { xy, y, ticks, t0, t1 };
  }, [points, W, H]);

  if (points.length < 2) {
    return <p className="muted small">The chart appears after the next check. We re-check every 3 hours for the first 3 days, then daily for 30 days.</p>;
  }

  function onMove(e: React.PointerEvent<SVGSVGElement>) {
    const svg = ref.current;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    const sx = ((e.clientX - rect.left) / rect.width) * W;
    let best = 0;
    geo.xy.forEach((p, i) => { if (Math.abs(p.x - sx) < Math.abs(geo.xy[best].x - sx)) best = i; });
    setHover(best);
  }

  const d = geo.xy.map((p, i) => `${i ? "L" : "M"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
  const h = hover != null ? geo.xy[hover] : null;

  return (
    <div className="chart" ref={box}>
      <svg ref={ref} width={W} height={H} viewBox={`0 0 ${W} ${H}`} onPointerMove={onMove} onPointerLeave={() => setHover(null)} role="img" aria-label="Views over time">
        {geo.ticks.map((v) => (
          <g key={v}>
            <line x1={PAD.l} x2={W - PAD.r} y1={geo.y(v)} y2={geo.y(v)} stroke="var(--grid)" strokeWidth="1" />
            <text x={PAD.l - 8} y={geo.y(v)} textAnchor="end" dominantBaseline="central" fontSize="11" fill="var(--text-2)">{compact(v)}</text>
          </g>
        ))}
        <text x={PAD.l} y={H - 6} fontSize="11" fill="var(--text-2)">{when(points[0].t)}</text>
        <text x={W - PAD.r} y={H - 6} textAnchor="end" fontSize="11" fill="var(--text-2)">{when(points[points.length - 1].t)}</text>
        <path d={d} fill="none" stroke="var(--series-1)" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
        {h && (
          <>
            <line x1={h.x} x2={h.x} y1={PAD.t} y2={H - PAD.b} stroke="var(--text-2)" strokeWidth="1" strokeDasharray="3 3" />
            <circle cx={h.x} cy={h.y} r="5" fill="var(--series-1)" stroke="var(--surface)" strokeWidth="2" />
          </>
        )}
        <rect x={PAD.l} y={PAD.t} width={W - PAD.l - PAD.r} height={H - PAD.t - PAD.b} fill="transparent" />
      </svg>
      {h && hover != null && (
        <div className="tip" style={{ left: `${(h.x / W) * 100}%`, top: `${(h.y / H) * 100}%` }}>
          <b>{points[hover].views.toLocaleString()}</b> views · {when(points[hover].t)}
        </div>
      )}
      <details className="small" style={{ marginTop: 8 }}>
        <summary>Show as table</summary>
        <table className="data">
          <thead><tr><th>Checked</th><th>Views</th></tr></thead>
          <tbody>
            {points.map((p) => (
              <tr key={p.t}><td>{when(p.t)}</td><td>{p.views.toLocaleString()}</td></tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}
