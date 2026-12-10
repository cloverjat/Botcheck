# Bot Check

Paste a link to a short-form video, get a **0–100 bot-risk score** with a plain-English reason for each signal.
Built for clippers, brands and campaign managers checking clips before paying for views.

> This is an estimate from public signals, not proof of botting. Platforms and campaign sites use their own models.

**Status: Phase 1, YouTube Shorts end to end.** TikTok (phase 2), Instagram Reels (phase 3) and X (phase 4) plug into the same adapter interface.

## How it works

1. A pasted link is detected and normalised (`src/lib/platforms/detect.ts`): tracking params are stripped, and `youtu.be/ID`, `/watch?v=`, `/shorts/` and `m.` hosts all map to one canonical URL. TikTok, Instagram (`/p/` = `/reel/`) and X links are already parsed for later phases.
2. The platform adapter fetches stats (`src/lib/platforms/youtube.ts`): views, likes, comments, publish time, channel subscribers, channel creation date, and the creator's last ~20 uploads for their usual views and like rate. Each fetch is saved as a **snapshot**.
3. The post is scored right away from whatever signals have data (`src/lib/scoring/`), and the score is stored with a confidence level.
4. A cron job re-fetches tracked links **every 3 hours for 3 days, then daily up to 30 days** (`src/lib/tracking.ts`). Each run adds a snapshot and rescores, which enables the *spike shape* and *views dropped* signals and the views-over-time chart.
5. Pasting a link we already track shows its saved history. If it was fetched in the last 30 minutes, nothing is re-fetched.

## Scoring

Each signal returns a risk from 0 to 1 and has a weight. **Score = weighted average × 100, using only signals with data.**
Bands: 0–24 Looks real · 25–49 Some flags · 50–74 Likely botted · 75+ Very likely botted.
Confidence: High with 7+ signals, Medium with 4–6, Low with fewer.

Every threshold, weight and engagement benchmark is in **`src/lib/config.ts`**.

| # | Signal | Weight | YouTube (phase 1) |
|---|---|---|---|
| 1 | Engagement vs views | 3 | ✅ |
| 2 | Comments per 1K views | 2 | ✅ |
| 3 | Shares + saves | 2 | – YouTube doesn't expose these |
| 4 | Spike shape | 1.5 | ✅ once tracked 24h+ |
| 5 | Views dropped later | 2.5 | ✅ from the 2nd snapshot |
| 6 | Vs the creator's usual posts | 2 | ✅ |
| 7 | Audience country | 2 | via "Add analytics" |
| 8 | Watch time | 2 | via "Add analytics" |
| 9 | Feed traffic | 1.5 | via "Add analytics" |
| 10 | Comment quality (LLM) | 1.5 | phase 2 |
| 11 | Account | 1.5 | ✅ |

A YouTube check therefore usually lands at **Medium** confidence, and reaches High once someone adds analytics.

The "Add analytics" thresholds (7–9) are our own defaults, since the brief left them open: **target-country share** (≤20% → risk 1, ≥60% → 0), **average % watched** (≤15% → 1, ≥50% → 0) and **feed traffic share** (≤15% → 1, ≥50% → 0).

## Setup

### Accounts you need

1. **Google Cloud** (free): create a project, enable **YouTube Data API v3**, then create an **API key** under *APIs & Services → Credentials*. Restrict the key to the YouTube Data API. The default quota is 10,000 units/day; one check costs about 4 units.
2. **Supabase** (free tier is fine): create a project.
3. **Vercel**: import this GitHub repo.

### Environment variables

| Name | Required | Where to get it |
|---|---|---|
| `YOUTUBE_API_KEY` | yes | Google Cloud → Credentials |
| `SUPABASE_URL` | yes | Supabase → Project Settings → API → Project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | yes | Supabase → Project Settings → API → `service_role` (or the newer secret key). **Server only.** |
| `CRON_SECRET` | yes | Any long random string (`openssl rand -hex 32`). Vercel Cron sends it automatically. |
| `RATE_LIMIT_SALT` | optional | Random string used when hashing IPs |
| `APIFY_TOKEN` | phase 2–3 | apify.com → Settings → Integrations |
| `ANTHROPIC_API_KEY` | phase 2 | console.anthropic.com |

None of these use the `NEXT_PUBLIC_` prefix, so none are sent to the browser. All database access happens on the server with the service-role key. Row-level security is on with no policies, so the public anon key can read or write nothing.

### Database

Run the migration in `supabase/migrations/` using **either**:

- the Supabase CLI: `supabase link --project-ref <ref>` then `supabase db push`, **or**
- the Supabase dashboard: open the SQL editor, paste `supabase/migrations/20261210000000_init.sql` and run it.

Tables: `posts` (one row per link, with latest score and tracking schedule), `snapshots` (numbers at each fetch), `scores` (score history with every signal's reason) and `rate_limits` (hashed IP counters, plus the `hit_rate_limit()` function).

### Run locally

```bash
npm install
cp .env.example .env.local   # fill in the values
npm run dev                  # http://localhost:3000
npm test                     # scoring, link parsing, tracking, YouTube adapter
```

To trigger the tracker by hand: `curl -H "Authorization: Bearer $CRON_SECRET" http://localhost:3000/api/cron/refresh`

### Deploy on Vercel

1. Import the repo in Vercel and add the env vars above (Production + Preview).
2. Deploy. `vercel.json` registers the cron `0 */3 * * *` → `/api/cron/refresh`.
3. **Cron and Vercel plans:** the Hobby (free) plan only allows cron jobs that run **once a day**, so the 3-hourly schedule needs **Pro**. On Hobby, either change the schedule in `vercel.json` to daily, which loses the 3-hour early tracking, or point a free external scheduler (e.g. cron-job.org, or Supabase `pg_cron` + `pg_net`) at `https://<your-app>/api/cron/refresh` every 3 hours with the `Authorization: Bearer <CRON_SECRET>` header. The route only refreshes posts that are due, so calling it more often than needed is safe.

## Limits and safety

- **Rate limit:** 10 fresh checks per IP per hour (`RATE_LIMIT` in config). Cached repeats and history views don't count.
- **Cache:** the same link is never re-fetched more than once every 30 minutes.
- **Errors:** deleted or private posts, unsupported platforms, quota exhaustion and provider errors each show a friendly message. If a tracked post disappears, its history stays visible and tracking stops.
- **Known limitation:** "Add analytics" is open to anyone who has the link (rate-limited to 30 saves/hour per IP). Each saved score is tagged `trigger = 'analytics'` in the `scores` table. Lock this down when accounts or OAuth arrive in phase 4.

## Project layout

```
src/lib/config.ts              all weights, thresholds, benchmarks, schedules
src/lib/scoring/               pure scoring: one function per signal + scorePost()
src/lib/platforms/             PlatformAdapter interface, link detection, YouTube adapter
src/lib/checks.ts              orchestration: check, refresh, rescore, analytics
src/lib/tracking.ts            re-check schedule + 30-min cache
src/app/                       pages (/, /check/[id]) and API routes
supabase/migrations/           SQL schema
tests/                         vitest (incl. the botted ≥90 / real <10 reference examples)
```

### Adding a platform

Implement `PlatformAdapter` (`src/lib/platforms/types.ts`): return a `PostStats` with `null` for anything the provider doesn't expose. Then register it in `src/lib/platforms/index.ts`. Scoring never sees provider-specific data.
