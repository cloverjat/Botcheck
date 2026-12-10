import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AnalyticsPanel } from "@/components/AnalyticsPanel";
import { CopyReport } from "@/components/CopyReport";
import { ScoreRing } from "@/components/ScoreRing";
import { ViewsChart } from "@/components/ViewsChart";
import { getCheck } from "@/lib/checks";
import { isConfigured as llmConfigured } from "@/lib/commentQuality";
import { CONNECT_ERROR_MESSAGES, isConfigured as youtubeConnectConfigured, type ConnectError } from "@/lib/connect/youtube";
import { BANDS, COMMENT_QUALITY, DISCLAIMER, PLATFORM_LABELS } from "@/lib/config";
import { fmtNum } from "@/lib/format";
import { buildReport } from "@/lib/report";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }>; searchParams?: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { id } = await params;
  const check = await getCheck(id).catch(() => null);
  if (!check) return { title: "Check not found — Bot Check" };
  const s = check.score;
  return {
    title: `${s?.score ?? "–"}/100 ${s?.band ?? ""} — Bot Check`,
    description: `Bot-risk check for ${check.post.title ?? check.post.canonical_url}`,
  };
}

function timeAgo(iso: string | null) {
  if (!iso) return "never";
  const mins = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const h = Math.round(mins / 60);
  if (h < 48) return `${h}h ago`;
  return `${Math.round(h / 24)} days ago`;
}

export default async function CheckPage({ params, searchParams }: Params) {
  const { id } = await params;
  const sp = (await searchParams) ?? {};
  const check = await getCheck(id);
  if (!check) notFound();
  const { post, snapshots, score } = check;
  const latest = snapshots[snapshots.length - 1];
  const tone = BANDS.find((b) => b.label === score?.band)?.tone ?? "unknown";
  const signals = score?.signals ?? [];
  const withData = signals.filter((s) => s.risk != null);
  const withoutData = signals.filter((s) => s.risk == null);
  const readingComments =
    post.status === "ok" && !post.comment_quality_at && llmConfigured() && (latest?.comments ?? 0) >= COMMENT_QUALITY.minComments;

  const connectError = typeof sp.connect_error === "string" ? (sp.connect_error as ConnectError["code"]) : null;
  const notice = sp.connected
    ? { ok: true, text: "Imported from YouTube Analytics. Score updated." }
    : connectError
      ? { ok: false, text: CONNECT_ERROR_MESSAGES[connectError] ?? CONNECT_ERROR_MESSAGES.google }
      : null;
  const verified =
    post.analytics_source !== "manual" && post.analytics_verified_at
      ? {
          source: post.analytics_source === "youtube" ? "YouTube Analytics" : post.analytics_source,
          at: post.analytics_verified_at,
          topCountries: (post.analytics_detail?.countries ?? []).slice(0, 3).map((c) => c.code),
        }
      : null;
  const connectHref = post.platform === "youtube" && youtubeConnectConfigured() ? `/api/connect/youtube/start?check=${post.id}` : null;

  const report = buildReport({
    platform: post.platform,
    url: post.canonical_url,
    title: post.title,
    author: post.author_name,
    views: latest?.views ?? post.latest_views,
    score: score?.score ?? null,
    band: score?.band ?? "Not enough data",
    confidence: score?.confidence ?? "Low",
    signals,
  });

  return (
    <div className="stack">
      <section className="card stack">
        <div className="post-meta">
          {post.thumbnail_url && <img src={post.thumbnail_url} alt="" />}
          <div style={{ minWidth: 0 }}>
            <div style={{ fontWeight: 600 }}>{post.title ?? "Untitled post"}</div>
            <div className="muted small">
              {PLATFORM_LABELS[post.platform]}
              {post.author_name ? ` · ${post.author_name}` : ""} ·{" "}
              <a href={post.canonical_url} target="_blank" rel="noopener noreferrer">open post</a>
            </div>
          </div>
        </div>

        <div className="hero">
          <ScoreRing score={score?.score ?? null} tone={tone} />
          <div>
            <div className={`verdict tone-${tone}`}>{score?.band ?? "Not enough data"}</div>
            <div className="muted">
              {score?.confidence ?? "Low"} confidence · {score?.signals_used ?? 0} of 11 signals had data
            </div>
            <div className="muted small">Last checked {timeAgo(post.last_fetched_at)}</div>
          </div>
        </div>

        {post.status === "unavailable" && (
          <p className="note">This post is no longer public (deleted or made private), so we&apos;ve stopped tracking it. Showing the last data we saw.</p>
        )}

        <div className="stats">
          <div className="stat"><b>{fmtNum(latest?.views)}</b><span>views</span></div>
          <div className="stat"><b>{fmtNum(latest?.likes)}</b><span>likes</span></div>
          <div className="stat"><b>{fmtNum(latest?.comments)}</b><span>comments</span></div>
          {latest?.shares != null && <div className="stat"><b>{fmtNum(latest.shares)}</b><span>shares</span></div>}
          {latest?.saves != null && <div className="stat"><b>{fmtNum(latest.saves)}</b><span>saves</span></div>}
          <div className="stat"><b>{fmtNum(latest?.followers ?? post.author_followers)}</b><span>followers</span></div>
        </div>

        <div className="row">
          <CopyReport text={report} />
        </div>
        <p className="note" style={{ margin: 0 }}>{DISCLAIMER}</p>
      </section>

      <section className="card">
        <h2>Signals</h2>
        {readingComments && (
          <p className="note" style={{ marginTop: 0 }}>
            Reading the comments now. Refresh in a minute to add the comment-quality signal.
          </p>
        )}
        <ul className="signals">
          {withData.map((s) => {
            const pct = Math.round((s.risk ?? 0) * 100);
            const t = pct >= 75 ? "critical" : pct >= 50 ? "serious" : pct >= 25 ? "warning" : "good";
            return (
              <li key={s.id}>
                <div className="signal-head">
                  <span className="name">{s.label}</span>
                  <span className="small muted">risk {pct}% · weight {s.weight}</span>
                </div>
                <div className="meter" aria-hidden><i style={{ width: `${Math.max(pct, 2)}%`, background: `var(--${t})` }} /></div>
                <div className="small">{s.reason}</div>
              </li>
            );
          })}
        </ul>
        {withoutData.length > 0 && (
          <details className="small" style={{ marginTop: 12 }}>
            <summary>{withoutData.length} signals without data</summary>
            <ul className="signals" style={{ marginTop: 8 }}>
              {withoutData.map((s) => (
                <li key={s.id} className="nodata">
                  <b>{s.label}</b>: {s.reason}
                </li>
              ))}
            </ul>
          </details>
        )}
      </section>

      <section className="card">
        <h2>Views over time</h2>
        <ViewsChart points={snapshots.map((s) => ({ t: s.fetched_at, views: s.views }))} />
      </section>

      <section className="card">
        <h2>{verified ? "Creator analytics" : "Add analytics"}</h2>
        <AnalyticsPanel id={post.id} initial={post.analytics} verified={verified} connectHref={connectHref} notice={notice} />
      </section>
    </div>
  );
}
