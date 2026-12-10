"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

interface Props {
  id: string;
  initial: { targetCountryPct?: number | null; avgPctViewed?: number | null; feedTrafficPct?: number | null } | null;
}

const FIELDS = [
  { key: "targetCountryPct", label: "Views from target countries (%)", hint: "e.g. US/UK/CA share for an English campaign" },
  { key: "avgPctViewed", label: "Average % of video watched", hint: "From the creator's analytics" },
  { key: "feedTrafficPct", label: "Views from the feed (%)", hint: "For You / Shorts feed / Reels tab" },
] as const;

export function AnalyticsPanel({ id, initial }: Props) {
  const router = useRouter();
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(FIELDS.map((f) => [f.key, initial?.[f.key] == null ? "" : String(initial[f.key])])),
  );
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    const res = await fetch(`/api/check/${id}/analytics`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(values) });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) return setMsg({ ok: false, text: data.error ?? "Couldn't save." });
    setMsg({ ok: true, text: "Saved. Score updated." });
    router.refresh();
  }

  return (
    <form onSubmit={submit} className="stack">
      <p className="muted small" style={{ margin: 0 }}>
        If the creator shares their analytics screenshot, enter the numbers here. Leave a field blank if you don&apos;t have it.
      </p>
      <div className="form-grid">
        {FIELDS.map((f) => (
          <label key={f.key}>
            {f.label}
            <input
              type="number" min={0} max={100} step="0.1" inputMode="decimal" placeholder={f.hint}
              value={values[f.key]} onChange={(e) => setValues((v) => ({ ...v, [f.key]: e.target.value }))}
            />
          </label>
        ))}
      </div>
      <div className="row">
        <button type="submit" disabled={busy}>{busy ? "Saving…" : "Update score"}</button>
        {msg && <span className={msg.ok ? "small tone-good" : "error"}>{msg.text}</span>}
      </div>
    </form>
  );
}
