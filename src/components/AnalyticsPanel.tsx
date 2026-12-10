"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

interface Props {
  id: string;
  initial: { targetCountryPct?: number | null; avgPctViewed?: number | null; feedTrafficPct?: number | null } | null;
  /** Set when the numbers came from the creator's connected account; the form is then locked. */
  verified?: { source: string; at: string; topCountries: string[] } | null;
  /** Link that starts "Connect YouTube" for this check, when available. */
  connectHref?: string | null;
  notice?: { ok: boolean; text: string } | null;
}

const FIELDS = [
  { key: "targetCountryPct", label: "Views from target countries (%)", hint: "e.g. US/UK/CA share for an English campaign" },
  { key: "avgPctViewed", label: "Average % of video watched", hint: "From the creator's analytics" },
  { key: "feedTrafficPct", label: "Views from the feed (%)", hint: "For You / Shorts feed / Reels tab" },
] as const;

export function AnalyticsPanel({ id, initial, verified, connectHref, notice }: Props) {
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

  const banner = notice && <p className={notice.ok ? "note tone-good" : "error"} style={{ margin: 0 }} role="status">{notice.text}</p>;

  if (verified) {
    const row = (label: string, v: number | null | undefined) => (
      <div className="stat"><b>{v == null ? "–" : `${v}%`}</b><span>{label}</span></div>
    );
    return (
      <div className="stack">
        {banner}
        <p className="small" style={{ margin: 0 }}>
          <span className="pill tone-good">Verified</span>{" "}
          Pulled from the creator&apos;s {verified.source} on {new Date(verified.at).toLocaleDateString()}.
          {verified.topCountries.length > 0 && <span className="muted"> Top countries: {verified.topCountries.join(", ")}.</span>}
        </p>
        <div className="stats">
          {row("views from target countries", initial?.targetCountryPct)}
          {row("of the video watched", initial?.avgPctViewed)}
          {row("views from the feed", initial?.feedTrafficPct)}
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="stack">
      {banner}
      {connectHref && (
        <div className="row" style={{ paddingBottom: 12, borderBottom: "1px solid var(--border)" }}>
          <a className="btn" href={connectHref} style={{ textDecoration: "none" }}>Connect YouTube</a>
          <span className="small muted" style={{ flex: "1 1 220px" }}>Creator? Sign in to import verified watch time, countries and traffic sources. We read this video&apos;s numbers once and keep no access.</span>
        </div>
      )}
      <p className="muted small" style={{ margin: 0 }}>
        {connectHref ? "Or, if the creator shares an analytics screenshot, " : "If the creator shares their analytics screenshot, "}
        enter the numbers here. Leave a field blank if you don&apos;t have it.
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
