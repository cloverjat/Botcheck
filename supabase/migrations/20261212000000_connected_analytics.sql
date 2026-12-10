-- Phase 4: analytics pulled from a creator's connected account (YouTube Analytics).
-- Verified analytics can't be overwritten by the public "Add analytics" form.
alter table public.posts
  add column if not exists analytics_source       text not null default 'manual' check (analytics_source in ('manual','youtube')),
  add column if not exists analytics_verified_at  timestamptz,
  add column if not exists analytics_detail       jsonb;   -- { countries: [{code, views}], traffic: [{type, views}] }
