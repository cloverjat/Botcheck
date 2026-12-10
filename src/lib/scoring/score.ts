import { BANDS, CONFIDENCE } from "@/lib/config";
import { ALL_SIGNALS } from "./signals";
import type { Confidence, ScoreResult, ScoringInput } from "./types";

export function bandFor(score: number) {
  return BANDS.find((b) => score >= b.min) ?? BANDS[BANDS.length - 1];
}

export function confidenceFor(signalsUsed: number): Confidence {
  if (signalsUsed >= CONFIDENCE.highAtLeast) return "High";
  if (signalsUsed >= CONFIDENCE.mediumAtLeast) return "Medium";
  return "Low";
}

/** Score = weighted average of risk × 100, over the signals that have data. */
export function scorePost(input: ScoringInput): ScoreResult {
  const signals = ALL_SIGNALS.map((fn) => fn(input));
  const used = signals.filter((s) => s.risk != null);
  const totalWeight = used.reduce((a, s) => a + s.weight, 0);
  const score = totalWeight > 0 ? Math.round((used.reduce((a, s) => a + s.weight * s.risk!, 0) / totalWeight) * 100) : null;

  const sorted = [...signals].sort((a, b) => {
    if (a.risk == null && b.risk == null) return 0;
    if (a.risk == null) return 1;
    if (b.risk == null) return -1;
    return b.risk - a.risk || b.weight - a.weight;
  });

  const band = score == null ? null : bandFor(score);
  return {
    score,
    band: band?.label ?? "Not enough data",
    tone: band?.tone ?? "unknown",
    confidence: confidenceFor(used.length),
    signalsUsed: used.length,
    signals: sorted,
  };
}
