import Link from "next/link";
import { CheckForm } from "@/components/CheckForm";
import { recentChecks } from "@/lib/checks";
import { BANDS, DISCLAIMER, PLATFORM_LABELS } from "@/lib/config";
import { fmtNum } from "@/lib/format";
import type { PostRow } from "@/lib/db";

export const dynamic = "force-dynamic";

function toneFor(band: string | null) {
  return BANDS.find((b) => b.label === band)?.tone ?? "unknown";
}

export default async function Home() {
  let recent: PostRow[] = [];
  try {
    recent = await recentChecks(8);
  } catch (e) {
    console.error("recent checks unavailable", (e as Error).message);
  }

  return (
    <div className="stack">
      <section>
        <h1>Are those views real?</h1>
        <p className="muted" style={{ marginTop: 0 }}>
          Paste a link to a short-form video. You get a 0–100 bot-risk score and a plain-English reason for every signal.
        </p>
      </section>
      <section className="card stack">
        <CheckForm />
        <p className="small muted" style={{ margin: 0 }}>
          YouTube Shorts and TikTok today. Instagram Reels and X are coming next.
        </p>
        <p className="note" style={{ margin: 0 }}>{DISCLAIMER}</p>
      </section>
      {recent.length > 0 && (
        <section className="card">
          <h2>Recent checks</h2>
          <ul className="recent">
            {recent.map((p) => (
              <li key={p.id}>
                <Link href={`/check/${p.id}`}>
                  <span className={`pill tone-${toneFor(p.latest_band)}`}>{p.latest_score ?? "–"}</span>
                  <span className="t">
                    {p.title ?? p.canonical_url}
                    <span className="muted small"> · {PLATFORM_LABELS[p.platform]} · {fmtNum(p.latest_views)} views</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
