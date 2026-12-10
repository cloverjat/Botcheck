-- Phase 2: store the LLM comment-quality result and when it was computed.
alter table public.posts
  add column if not exists comment_quality_detail   jsonb,        -- { real, generic, suspicious, sample }
  add column if not exists comment_quality_at       timestamptz,
  add column if not exists comment_quality_comments bigint;       -- post's comment count when classified
