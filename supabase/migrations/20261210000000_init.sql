-- Bot Check: posts, snapshots, scores and rate limiting.
-- All access goes through the server with the service-role key; RLS is on with
-- no policies, so the public anon key can read or write nothing.

create extension if not exists pgcrypto;

create table public.posts (
  id                 uuid primary key default gen_random_uuid(),
  platform           text not null check (platform in ('youtube','tiktok','instagram','x')),
  external_id        text not null,
  canonical_url      text not null unique,
  title              text,
  thumbnail_url      text,
  author_id          text,
  author_name        text,
  author_handle      text,
  author_followers   bigint,
  author_created_at  timestamptz,
  published_at       timestamptz,
  baseline           jsonb,          -- { avgViews, avgLikeRate, sampleSize }
  analytics          jsonb,          -- manually entered: { targetCountryPct, avgPctViewed, feedTrafficPct }
  comment_quality    text check (comment_quality in ('mostly_real','mixed','mostly_generic')),
  status             text not null default 'ok' check (status in ('ok','unavailable','error')),
  last_error         text,
  is_public          boolean not null default true,
  created_at         timestamptz not null default now(),
  last_fetched_at    timestamptz,
  next_check_at      timestamptz,
  tracking_until     timestamptz,
  latest_views       bigint,
  latest_score       smallint,
  latest_band        text,
  latest_confidence  text,
  unique (platform, external_id)
);

create index posts_due_idx on public.posts (next_check_at) where status = 'ok';
create index posts_recent_idx on public.posts (last_fetched_at desc) where is_public;

create table public.snapshots (
  id          bigint generated always as identity primary key,
  post_id     uuid not null references public.posts(id) on delete cascade,
  fetched_at  timestamptz not null default now(),
  views       bigint not null,
  likes       bigint,
  comments    bigint,
  shares      bigint,
  saves       bigint,
  followers   bigint
);

create index snapshots_post_idx on public.snapshots (post_id, fetched_at);

create table public.scores (
  id            bigint generated always as identity primary key,
  post_id       uuid not null references public.posts(id) on delete cascade,
  computed_at   timestamptz not null default now(),
  score         smallint,
  band          text not null,
  confidence    text not null,
  signals_used  smallint not null,
  signals       jsonb not null,
  trigger       text not null default 'check'   -- check | cron | analytics
);

create index scores_post_idx on public.scores (post_id, computed_at desc);

create table public.rate_limits (
  key           text primary key,
  window_start  timestamptz not null,
  count         integer not null
);

-- Atomically count one hit for `p_key`. Returns true if the hit is allowed.
create or replace function public.hit_rate_limit(p_key text, p_limit integer, p_window_seconds integer)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer;
begin
  insert into rate_limits as r (key, window_start, count)
  values (p_key, now(), 1)
  on conflict (key) do update
    set count = case when r.window_start < now() - make_interval(secs => p_window_seconds) then 1 else r.count + 1 end,
        window_start = case when r.window_start < now() - make_interval(secs => p_window_seconds) then now() else r.window_start end
  returning count into v_count;
  return v_count <= p_limit;
end;
$$;

alter table public.posts       enable row level security;
alter table public.snapshots   enable row level security;
alter table public.scores      enable row level security;
alter table public.rate_limits enable row level security;

revoke all on function public.hit_rate_limit(text, integer, integer) from public, anon, authenticated;
grant execute on function public.hit_rate_limit(text, integer, integer) to service_role;
