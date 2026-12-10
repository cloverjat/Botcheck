export function ScoreRing({ score, tone }: { score: number | null; tone: string }) {
  const r = 52;
  const c = 2 * Math.PI * r;
  const pct = score == null ? 0 : Math.max(0, Math.min(100, score)) / 100;
  return (
    <svg width="132" height="132" viewBox="0 0 132 132" role="img" aria-label={score == null ? "No score yet" : `Bot-risk score ${score} out of 100`}>
      <circle cx="66" cy="66" r={r} fill="none" stroke="var(--surface-2)" strokeWidth="12" />
      <circle
        cx="66" cy="66" r={r} fill="none" stroke={`var(--${tone})`} strokeWidth="12" strokeLinecap="round"
        strokeDasharray={`${c * pct} ${c}`} transform="rotate(-90 66 66)"
      />
      <text x="66" y="66" textAnchor="middle" dominantBaseline="central" fontSize="36" fontWeight="700" fill="var(--text)">
        {score ?? "–"}
      </text>
      <text x="66" y="94" textAnchor="middle" fontSize="11" fill="var(--text-2)">/ 100</text>
    </svg>
  );
}
