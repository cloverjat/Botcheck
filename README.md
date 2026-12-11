# Bot Check

Paste a link to a short-form video, get a **0–100 bot-risk score** with a plain-English reason for each signal.
Built for clippers, brands and campaign managers checking clips before paying for views.

> This is an estimate from public signals, not proof of botting. Platforms and campaign sites use their own models.

**Status: Phase 4 — YouTube Shorts, TikTok, Instagram Reels and X, with the LLM comment-quality check and "Connect YouTube" for verified creator analytics.**

## How it works

1. A pasted link is detected and normalised (`src/lib/platforms/detect.ts`): tracking params are stripped, and `youtu.be/ID`, `/watch?v=`, `/shorts/` and `m.` hosts all map to one canonical URL. TikTok, Instagram (`/p/` = `/reel/`) and X links are already parsed for later phases.
2. The platform adapter fetches stats. Each fetch is saved as a **snapshot**.
   - **YouTube** (`src/lib/platforms/youtube.ts`, official Data API): views, likes, comments, publish time, channel subscribers, channel creation date, and the creator's last ~20 uploads for their usual views and like rate.
   - **TikTok** (`src/lib/platforms/tiktok.ts`, via Apify): views, likes, comments, shares, saves, post time, author followers, and the creator's last ~20 videos. `vm.tiktok.com` short links are expanded first, so they share history with the full link. TikTok doesn't publish account creation dates, so the account signal uses followers only.
   - **Instagram Reels** (`src/lib/platforms/instagram.ts`, via Apify): plays (falling back to the older view count), likes (null when hidden), comments, post time, followers, and the creator's recent Reels from their profile. `/p/`, `/reel/`, `/reels/` and `/tv/` links all map to one canonical URL, and `instagram.com/share/…` links are expanded first. Photos and carousels have no public view count, so they get a friendly "paste a Reel" message. Instagram doesn't expose shares, saves or account age.
   - **X** (`src/lib/platforms/x.ts`, via Apify's Tweet Scraper V2): views, likes, replies, retweets + quotes (as shares), bookmarks (as saves), post time, followers, account creation date, the creator's ~20 latest posts, and replies from the conversation. This is much cheaper than X's official pay-per-use API (about $0.40 per 1,000 tweets vs $0.005 per post read). Posts from before X counted views (late 2022) get a friendly "no view count" message.
3. **Comment quality** (`src/lib/commentQuality.ts`): after the first score is shown, the server reads up to 100 comments and asks Claude to label each one *real*, *generic* or *suspicious*. 60%+ real → risk 0, 30% or less → risk 1, otherwise 0.4. This runs in the background, and the page says "Reading the comments now" until it's done. Comments are re-read only when the count has grown 1.5× and the last read is 24h+ old.
4. The post is scored right away from whatever signals have data (`src/lib/scoring/`), and the score is stored with a confidence level.
5. A scheduled function re-fetches tracked links **every 3 hours for 3 days, then daily up to 30 days** (`src/lib/tracking.ts`). Each run adds a snapshot and rescores, which enables the *spike shape* and *views dropped* signals and the views-over-time chart.
6. Pasting a link we already track shows its saved history. If it was fetched in the last 30 minutes, nothing is re-fetched.

## Scoring

Each signal returns a risk from 0 to 1 and has a weight. **Score = weighted average × 100, using only signals with data.**
Bands: 0–24 Looks real · 25–49 Some flags · 50–74 Likely botted · 75+ Very likely botted.
Confidence: High with 7+ signals, Medium with 4–6, Low with fewer.

Every threshold, weight and engagement benchmark is in **`src/lib/config.ts`**.

| # | Signal | Weight | YouTube | TikTok | Instagram | X |
|---|---|---|---|---|---|---|
| 1 | Engagement vs views | 3 | ✅ | ✅ | ✅ (needs public likes) | ✅ |
| 2 | Comments per 1K views | 2 | ✅ | ✅ | ✅ | ✅ replies |
| 3 | Shares + saves | 2 | – not exposed | ✅ | – not exposed | ✅ reposts + quotes, bookmarks |
| 4 | Spike shape | 1.5 | ✅ once tracked 24h+ | ✅ once tracked 24h+ | ✅ once tracked 24h+ | ✅ once tracked 24h+ |
| 5 | Views dropped later | 2.5 | ✅ from the 2nd snapshot | ✅ from the 2nd snapshot | ✅ from the 2nd snapshot | ✅ from the 2nd snapshot |
| 6 | Vs the creator's usual posts | 2 | ✅ last ~20 uploads | ✅ last ~20 videos | ✅ Reels among the latest ~12 posts | ✅ last ~20 posts |
| 7 | Audience country | 2 | ✅ Connect YouTube, or by hand | by hand | by hand | by hand |
| 8 | Watch time | 2 | ✅ Connect YouTube, or by hand | by hand | by hand | by hand |
| 9 | Feed traffic | 1.5 | ✅ Connect YouTube, or by hand | by hand | by hand | by hand |
| 10 | Comment quality (Claude) | 1.5 | ✅ (5+ comments) | ✅ (5+ comments) | ✅ (5+ comments) | ✅ (5+ replies) |
| 11 | Account | 1.5 | ✅ age + followers | ✅ followers only | ✅ followers only | ✅ age + followers |

A brand-new check starts at **Medium** confidence (5–6 signals). TikTok and X reach **High** (7+) after their first re-check about 3 hours later. YouTube and Instagram get there once the post is 24h+ old and has been re-checked. Adding analytics raises confidence on any platform, and a YouTube creator connecting their account takes it to 10 signals.

### Connect YouTube (verified creator analytics)

On a YouTube result page, the creator can click **Connect YouTube** and sign in with Google (`src/lib/connect/youtube.ts`, `src/app/api/connect/youtube/*`):

1. We check that the signed-in account owns the channel that posted the video (brand accounts included). Anyone else gets "doesn't own the channel".
2. We read three YouTube Analytics reports for that one video: **average % viewed**, **views by country** (share from `TARGET_COUNTRIES`, default US, GB, CA, AU, IE, NZ), and **views by traffic source** (share from the Shorts feed).
3. We **revoke the token immediately**. No tokens are stored, only the numbers and a country/traffic breakdown.
4. The numbers fill signals 7–9, marked **Verified**, and lock the public "Add analytics" form for that post.

The OAuth `state` is HMAC-signed and bound to an httpOnly cookie on the creator's browser, and it expires after 15 minutes. YouTube Analytics can lag 2–3 days for new videos; in that case the creator is told to try again later.

**Why only YouTube?** It's the one platform where this is free and open to any creator. Instagram's equivalent (Graph API insights) needs a Meta app review and a Business/Creator account. TikTok's needs their Business API. X has no per-post audience analytics in its API. The adapter design leaves room to add them.

The "Add analytics" thresholds (7–9) are our own defaults, since the brief left them open: **target-country share** (≤20% → risk 1, ≥60% → 0), **average % watched** (≤15% → 1, ≥50% → 0) and **feed traffic share** (≤15% → 1, ≥50% → 0).

## Setup

### Accounts you need

1. **Google Cloud** (free): create a project, enable **YouTube Data API v3**, then create an **API key** under *APIs & Services → Credentials*. Restrict the key to the YouTube Data API. The default quota is 10,000 units/day; one check costs about 4 units.
2. **Supabase** (free tier is fine): create a project.
3. **A host for the Next.js app**: Vercel (Hobby is free) or Netlify. See *Deploy* below.
4. **Apify** (for TikTok, Instagram and X): create an account and copy your API token. It's pay-per-use: the scraper actors charge per result, so expect a fraction of a cent to a few cents per check (one post, the creator's recent posts, and up to 100 comments). Check the actors' current pricing on Apify.
5. **Google OAuth** (for Connect YouTube, optional), in the same Google Cloud project as the API key:
   - Enable the **YouTube Analytics API**.
   - Set up the **OAuth consent screen** with the scopes `yt-analytics.readonly` and `youtube.readonly`.
   - Create an **OAuth client ID** of type *Web application*, with the redirect URI `https://<your-domain>/api/connect/youtube/callback`.
   - Until Google verifies the app, only accounts added as test users (up to 100) can connect. Submit the app for verification before opening it to everyone.
6. **Anthropic** (for comment quality): create an API key in the Claude Console. Each read sends up to 100 short comments to `claude-opus-5-5` at low effort, which costs roughly a few cents. The model is set in `COMMENT_QUALITY` in `src/lib/config.ts`.

### Environment variables

| Name | Required | Where to get it |
|---|---|---|
| `YOUTUBE_API_KEY` | yes | Google Cloud → Credentials |
| `SUPABASE_URL` | yes | Supabase → Project Settings → API → Project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | yes | Supabase → Project Settings → API → `service_role` (or the newer secret key). **Server only.** |
| `CRON_SECRET` | yes | Any long random string (`openssl rand -hex 32`). Authenticates the scheduled refresh and the background function. |
| `RATE_LIMIT_SALT` | optional | Random string used when hashing IPs |
| `APIFY_TOKEN` | for TikTok, Instagram and X | apify.com → Settings → API & Integrations |
| `ANTHROPIC_API_KEY` | for comment quality | console.anthropic.com → API keys |
| `APIFY_TIKTOK_ACTOR` | optional | Defaults to `clockworks~tiktok-scraper` |
| `APIFY_TIKTOK_COMMENTS_ACTOR` | optional | Defaults to `clockworks~tiktok-comments-scraper` |
| `APIFY_INSTAGRAM_ACTOR` | optional | Defaults to `apify~instagram-scraper` |
| `APIFY_INSTAGRAM_PROFILE_ACTOR` | optional | Defaults to `apify~instagram-profile-scraper` |
| `APIFY_INSTAGRAM_COMMENTS_ACTOR` | optional | Defaults to `apify~instagram-comment-scraper` |
| `APIFY_X_ACTOR` | optional | Defaults to `apidojo~tweet-scraper` |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | for Connect YouTube | Google Cloud → Credentials → OAuth client ID (Web application) |
| `OAUTH_STATE_SECRET` | for Connect YouTube | Any long random string (`openssl rand -hex 32`) |
| `PUBLIC_SITE_URL` | optional | Your site's URL, if a proxy changes the host seen by the app |
| `TARGET_COUNTRIES` | optional | Comma-separated ISO codes counted as "target" (default `US,GB,CA,AU,IE,NZ`) |

None of these use the `NEXT_PUBLIC_` prefix, so none are sent to the browser. All database access happens on the server with the service-role key. Row-level security is on with no policies, so the public anon key can read or write nothing.

### Database

Run the migrations in `supabase/migrations/`, in filename order, using **either**:

- the Supabase CLI: `supabase link --project-ref <ref>` then `supabase db push`, **or**
- the Supabase dashboard: open the SQL editor, then paste and run each file in order (`20261210000000_init.sql`, `20261211000000_comment_quality.sql`, `20261212000000_connected_analytics.sql`, then `20261213000000_scheduler.sql`).

Tables: `posts` (one row per link, with latest score and tracking schedule), `snapshots` (numbers at each fetch), `scores` (score history with every signal's reason) and `rate_limits` (hashed IP counters, plus the `hit_rate_limit()` function).

### Run locally

```bash
npm install
cp .env.example .env.local   # fill in the values
npm run dev                  # http://localhost:3000
npm test                     # scoring, link parsing, tracking, YouTube adapter
```

To see which posts are due: `curl -H "Authorization: Bearer $CRON_SECRET" http://localhost:3000/api/cron/refresh`. To refresh one: `curl -X POST -H "Authorization: Bearer $CRON_SECRET" -d '{"id":"<post id>","task":"stats"}' http://localhost:3000/api/cron/refresh` (`"task":"comments"` reads comments).

### Re-check scheduler (any host)

`20261213000000_scheduler.sql` adds a `pg_cron` job, `botcheck-refresh`, that runs at minute 17 of every hour. It sends one request per due post (up to 40) to `/api/cron/refresh` with `{"id": ..., "task": "all"}` through `pg_net`. Both are free on Supabase. Posts only come due on the tracking schedule, so running hourly just keeps the lag short. After deploying, store the site URL and your `CRON_SECRET` in Supabase Vault (SQL editor):

```sql
select vault.create_secret('https://<your-site>', 'botcheck_site_url');
select vault.create_secret('<same value as CRON_SECRET>', 'botcheck_cron_secret');
-- check: select public.dispatch_due_refreshes();  -- returns how many posts it sent
```

Until both secrets exist the job does nothing. To change one, use `vault.update_secret`.

### Deploy on Vercel

1. Import the repo in Vercel (framework: Next.js, no build settings needed) and add the env vars above.
2. Deploy, then set the two Vault secrets above. Vercel Hobby only allows daily crons, which is why the scheduler lives in Supabase.

### Deploy on Netlify

1. In Netlify, choose **Add new project → Import an existing project → GitHub**, pick this repo and branch `main`. Netlify detects Next.js and uses `netlify.toml` (build `npm run build`, publish `.next`). Its Next.js adapter is added automatically; don't pin it.
2. Under **Project configuration → Environment variables**, add the variables above. Give the secrets the **Functions** scope (and **Builds**, which Next.js server code also needs), and mark keys as secret. Changing a variable needs a redeploy to take effect.
3. Deploy. If you use Connect YouTube, add `https://<your-site>.netlify.app/api/connect/youtube/callback` to the OAuth client's redirect URIs.

**How tracking runs on Netlify** (all free-plan features). If you deploy on Netlify, the Supabase job is optional. Both can run, because a post that isn't due is skipped.

- `netlify/functions/refresh-scheduled.mts` runs every 3 hours (`0 */3 * * *`, UTC). Scheduled functions may only run for 30 seconds, so it just starts the background function.
- `netlify/functions/refresh-background.mts` is a background function, which may run for up to 15 minutes. It lists due posts from `/api/cron/refresh` and refreshes up to 200 of them, 4 at a time, calling the app once per step (stats, then comments). It stops starting new ones after 12 minutes. Leftovers stay due for the next run.
- After a new check, `/api/check` hands comment reading to the same background function, so the first score isn't held up.
- Synchronous functions (pages and API routes) are capped at 60 seconds. Apify runs are given 25 seconds for the post and 12 for the creator's recent posts so a check fits. If the creator lookup times out, that one signal just has no data.
- Scheduled functions only run on the **published production deploy**. To run one by hand, use **Functions → refresh-scheduled → Run now** in the Netlify UI.
- The rate limiter reads Netlify's `x-nf-client-connection-ip` header, which callers can't spoof.

## Limits and safety

- **Rate limit:** 10 fresh checks per IP per hour (`RATE_LIMIT` in config). Cached repeats and history views don't count.
- **Cache:** the same link is never re-fetched more than once every 30 minutes.
- **Comment text** is sent to the Claude API for labelling. The prompt tells the model to treat comments as data, and its output is limited to a fixed JSON schema of labels, so a comment can at most mislabel itself. Refusals are retried on a fallback model server-side (`fallbacks: "default"`). If that also declines, the signal just has no data.
- **Errors:** deleted or private posts, unsupported platforms, quota exhaustion and provider errors each show a friendly message. If a tracked post disappears, its history stays visible and tracking stops.
- **Hand-entered analytics** are open to anyone who has the link (rate-limited to 30 saves/hour per IP). Each saved score is tagged `trigger = 'analytics'` in the `scores` table. Once a creator connects YouTube, the verified numbers replace them and the form is locked for that post.

## Project layout

```
src/lib/config.ts              all weights, thresholds, benchmarks, schedules
src/lib/scoring/               pure scoring: one function per signal + scorePost()
src/lib/platforms/             PlatformAdapter interface, link detection, YouTube/TikTok/Instagram/X adapters, Apify client
src/lib/connect/               Connect YouTube: signed OAuth state, Google token exchange, Analytics reports
src/lib/commentQuality.ts      Claude comment labelling
src/lib/checks.ts              orchestration: check, refresh, rescore, analytics
src/lib/tracking.ts            re-check schedule + 30-min cache
src/app/                       pages (/, /check/[id]) and API routes
supabase/migrations/           SQL schema
netlify/functions/             scheduled + background functions that drive tracking
tests/                         vitest (incl. the botted ≥90 / real <10 reference examples)
```

### Adding a platform

Implement `PlatformAdapter` (`src/lib/platforms/types.ts`): return a `PostStats` with `null` for anything the provider doesn't expose. Then register it in `src/lib/platforms/index.ts`. Scoring never sees provider-specific data.
