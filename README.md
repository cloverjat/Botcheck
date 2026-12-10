# Bot Check

Paste a link to a short-form video, get a **0–100 bot-risk score** with a plain-English reason for each signal.
Built for clippers, brands and campaign managers checking clips before paying for views.

> This is an estimate from public signals, not proof of botting. Platforms and campaign sites use their own models.

**Status: Phase 3, YouTube Shorts + TikTok + Instagram Reels, with the LLM comment-quality check.** X (phase 4) plugs into the same adapter interface.

## How it works

1. A pasted link is detected and normalised (`src/lib/platforms/detect.ts`): tracking params are stripped, and `youtu.be/ID`, `/watch?v=`, `/shorts/` and `m.` hosts all map to one canonical URL. TikTok, Instagram (`/p/` = `/reel/`) and X links are already parsed for later phases.
2. The platform adapter fetches stats. Each fetch is saved as a **snapshot**.
   - **YouTube** (`src/lib/platforms/youtube.ts`, official Data API): views, likes, comments, publish time, channel subscribers, channel creation date, and the creator's last ~20 uploads for their usual views and like rate.
   - **TikTok** (`src/lib/platforms/tiktok.ts`, via Apify): views, likes, comments, shares, saves, post time, author followers, and the creator's last ~20 videos. `vm.tiktok.com` short links are expanded first, so they share history with the full link. TikTok doesn't publish account creation dates, so the account signal uses followers only.
   - **Instagram Reels** (`src/lib/platforms/instagram.ts`, via Apify): plays (falling back to the older view count), likes (null when hidden), comments, post time, followers, and the creator's recent Reels from their profile. `/p/`, `/reel/`, `/reels/` and `/tv/` links all map to one canonical URL, and `instagram.com/share/…` links are expanded first. Photos and carousels have no public view count, so they get a friendly "paste a Reel" message. Instagram doesn't expose shares, saves or account age.
3. **Comment quality** (`src/lib/commentQuality.ts`): after the first score is shown, the server reads up to 100 comments and asks Claude to label each one *real*, *generic* or *suspicious*. 60%+ real → risk 0, 30% or less → risk 1, otherwise 0.4. This runs in the background, and the page says "Reading the comments now" until it's done. Comments are re-read only when the count has grown 1.5× and the last read is 24h+ old.
4. The post is scored right away from whatever signals have data (`src/lib/scoring/`), and the score is stored with a confidence level.
5. A cron job re-fetches tracked links **every 3 hours for 3 days, then daily up to 30 days** (`src/lib/tracking.ts`). Each run adds a snapshot and rescores, which enables the *spike shape* and *views dropped* signals and the views-over-time chart.
6. Pasting a link we already track shows its saved history. If it was fetched in the last 30 minutes, nothing is re-fetched.

## Scoring

Each signal returns a risk from 0 to 1 and has a weight. **Score = weighted average × 100, using only signals with data.**
Bands: 0–24 Looks real · 25–49 Some flags · 50–74 Likely botted · 75+ Very likely botted.
Confidence: High with 7+ signals, Medium with 4–6, Low with fewer.

Every threshold, weight and engagement benchmark is in **`src/lib/config.ts`**.

| # | Signal | Weight | YouTube | TikTok | Instagram |
|---|---|---|---|---|---|
| 1 | Engagement vs views | 3 | ✅ | ✅ | ✅ (needs public likes) |
| 2 | Comments per 1K views | 2 | ✅ | ✅ | ✅ |
| 3 | Shares + saves | 2 | – not exposed | ✅ | – not exposed |
| 4 | Spike shape | 1.5 | ✅ once tracked 24h+ | ✅ once tracked 24h+ | ✅ once tracked 24h+ |
| 5 | Views dropped later | 2.5 | ✅ from the 2nd snapshot | ✅ from the 2nd snapshot | ✅ from the 2nd snapshot |
| 6 | Vs the creator's usual posts | 2 | ✅ last ~20 uploads | ✅ last ~20 videos | ✅ Reels among the latest ~12 posts |
| 7 | Audience country | 2 | via "Add analytics" | via "Add analytics" | via "Add analytics" |
| 8 | Watch time | 2 | via "Add analytics" | via "Add analytics" | via "Add analytics" |
| 9 | Feed traffic | 1.5 | via "Add analytics" | via "Add analytics" | via "Add analytics" |
| 10 | Comment quality (Claude) | 1.5 | ✅ (5+ comments) | ✅ (5+ comments) | ✅ (5+ comments) |
| 11 | Account | 1.5 | ✅ age + followers | ✅ followers only | ✅ followers only |

A brand-new check starts at **Medium** confidence (5–6 signals). TikTok reaches **High** (7+) after its first re-check about 3 hours later. YouTube and Instagram get there once the post is 24h+ old and has been re-checked. Adding analytics raises confidence on any platform.

The "Add analytics" thresholds (7–9) are our own defaults, since the brief left them open: **target-country share** (≤20% → risk 1, ≥60% → 0), **average % watched** (≤15% → 1, ≥50% → 0) and **feed traffic share** (≤15% → 1, ≥50% → 0).

## Setup

### Accounts you need

1. **Google Cloud** (free): create a project, enable **YouTube Data API v3**, then create an **API key** under *APIs & Services → Credentials*. Restrict the key to the YouTube Data API. The default quota is 10,000 units/day; one check costs about 4 units.
2. **Supabase** (free tier is fine): create a project.
3. **Vercel**: import this GitHub repo.
4. **Apify** (for TikTok and Instagram): create an account and copy your API token. It's pay-per-use: the scraper actors charge per result, so expect a fraction of a cent to a few cents per check (one post, the creator's recent posts, and up to 100 comments). Check the actors' current pricing on Apify.
5. **Anthropic** (for comment quality): create an API key in the Claude Console. Each read sends up to 100 short comments to `claude-opus-5-5` at low effort, which costs roughly a few cents. The model is set in `COMMENT_QUALITY` in `src/lib/config.ts`.

### Environment variables

| Name | Required | Where to get it |
|---|---|---|
| `YOUTUBE_API_KEY` | yes | Google Cloud → Credentials |
| `SUPABASE_URL` | yes | Supabase → Project Settings → API → Project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | yes | Supabase → Project Settings → API → `service_role` (or the newer secret key). **Server only.** |
| `CRON_SECRET` | yes | Any long random string (`openssl rand -hex 32`). Vercel Cron sends it automatically. |
| `RATE_LIMIT_SALT` | optional | Random string used when hashing IPs |
| `APIFY_TOKEN` | for TikTok + Instagram | apify.com → Settings → API & Integrations |
| `ANTHROPIC_API_KEY` | for comment quality | console.anthropic.com → API keys |
| `APIFY_TIKTOK_ACTOR` | optional | Defaults to `clockworks~tiktok-scraper` |
| `APIFY_TIKTOK_COMMENTS_ACTOR` | optional | Defaults to `clockworks~tiktok-comments-scraper` |
| `APIFY_INSTAGRAM_ACTOR` | optional | Defaults to `apify~instagram-scraper` |
| `APIFY_INSTAGRAM_PROFILE_ACTOR` | optional | Defaults to `apify~instagram-profile-scraper` |
| `APIFY_INSTAGRAM_COMMENTS_ACTOR` | optional | Defaults to `apify~instagram-comment-scraper` |

None of these use the `NEXT_PUBLIC_` prefix, so none are sent to the browser. All database access happens on the server with the service-role key. Row-level security is on with no policies, so the public anon key can read or write nothing.

### Database

Run the migrations in `supabase/migrations/`, in filename order, using **either**:

- the Supabase CLI: `supabase link --project-ref <ref>` then `supabase db push`, **or**
- the Supabase dashboard: open the SQL editor, then paste and run each file in order (`20261210000000_init.sql`, then `20261211000000_comment_quality.sql`).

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
3. **Cron and Vercel plans:** the Hobby (free) plan only allows cron jobs that run **once a day**, so the 3-hourly schedule needs **Pro**. On Hobby, either change the schedule in `vercel.json` to daily, which loses the 3-hour early tracking, or point a free external scheduler (e.g. cron-job.org, or Supabase `pg_cron` + `pg_net`) at `https://<your-app>/api/cron/refresh` every 3 hours with the `Authorization: Bearer <CRON_SECRET>` header. The route only refreshes posts that are due, so calling it more often than needed is safe. Each run refreshes up to 40 due posts, 4 at a time, and stops starting new ones after ~200 seconds. Leftovers stay due for the next run. The check route uses `maxDuration = 120` and the cron uses `300`, so make sure your Vercel plan allows those function durations.

## Limits and safety

- **Rate limit:** 10 fresh checks per IP per hour (`RATE_LIMIT` in config). Cached repeats and history views don't count.
- **Cache:** the same link is never re-fetched more than once every 30 minutes.
- **Comment text** is sent to the Claude API for labelling. The prompt tells the model to treat comments as data, and its output is limited to a fixed JSON schema of labels, so a comment can at most mislabel itself. Refusals are retried on a fallback model server-side (`fallbacks: "default"`). If that also declines, the signal just has no data.
- **Errors:** deleted or private posts, unsupported platforms, quota exhaustion and provider errors each show a friendly message. If a tracked post disappears, its history stays visible and tracking stops.
- **Known limitation:** "Add analytics" is open to anyone who has the link (rate-limited to 30 saves/hour per IP). Each saved score is tagged `trigger = 'analytics'` in the `scores` table. Lock this down when accounts or OAuth arrive in phase 4.

## Project layout

```
src/lib/config.ts              all weights, thresholds, benchmarks, schedules
src/lib/scoring/               pure scoring: one function per signal + scorePost()
src/lib/platforms/             PlatformAdapter interface, link detection, YouTube/TikTok/Instagram adapters, Apify client
src/lib/commentQuality.ts      Claude comment labelling
src/lib/checks.ts              orchestration: check, refresh, rescore, analytics
src/lib/tracking.ts            re-check schedule + 30-min cache
src/app/                       pages (/, /check/[id]) and API routes
supabase/migrations/           SQL schema
tests/                         vitest (incl. the botted ≥90 / real <10 reference examples)
```

### Adding a platform

Implement `PlatformAdapter` (`src/lib/platforms/types.ts`): return a `PostStats` with `null` for anything the provider doesn't expose. Then register it in `src/lib/platforms/index.ts`. Scoring never sees provider-specific data.
