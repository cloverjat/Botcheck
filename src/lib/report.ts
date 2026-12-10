import { DISCLAIMER, PLATFORM_LABELS, type Platform } from "@/lib/config";
import { fmtNum } from "@/lib/format";
import type { SignalResult } from "@/lib/scoring/types";

export function buildReport(args: {
  platform: Platform;
  url: string;
  title: string | null;
  author: string | null;
  views: number | null;
  score: number | null;
  band: string;
  confidence: string;
  signals: SignalResult[];
}): string {
  const lines = [
    `Bot Check: ${args.score ?? "–"}/100 — ${args.band} (${args.confidence} confidence)`,
    `${PLATFORM_LABELS[args.platform]}: ${args.title ?? args.url}${args.author ? ` by ${args.author}` : ""}`,
    `${args.url}`,
    `Views: ${fmtNum(args.views)}`,
    "",
    "Signals:",
    ...args.signals.filter((s) => s.risk != null).map((s) => `• ${s.label} — risk ${Math.round(s.risk! * 100)}%: ${s.reason}`),
    "",
    DISCLAIMER,
  ];
  return lines.join("\n");
}
