-- Re-check scheduler that runs inside Supabase, so tracking works on any host (Vercel Hobby only
-- allows daily crons). Every hour, pg_cron asks the app to refresh each due post: one HTTP request
-- per post via pg_net, so no single request runs long. Posts are only due on the tracking schedule
-- (every 3h for 3 days, then daily), so running hourly just means less lag.
--
-- Needs two Vault secrets (set them after deploying; see README):
--   select vault.create_secret('https://<your-site>', 'botcheck_site_url');
--   select vault.create_secret('<CRON_SECRET>', 'botcheck_cron_secret');

create extension if not exists pg_cron;
create extension if not exists pg_net;

create or replace function public.dispatch_due_refreshes(p_limit int default 40)
returns int
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_url text;
  v_secret text;
  v_count int := 0;
  r record;
begin
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'botcheck_site_url';
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'botcheck_cron_secret';
  if v_url is null or v_secret is null then
    raise notice 'botcheck scheduler: vault secrets botcheck_site_url / botcheck_cron_secret are not set';
    return 0;
  end if;
  for r in
    select id from public.posts
    where status = 'ok' and next_check_at <= now()
    order by next_check_at
    limit p_limit
  loop
    perform net.http_post(
      url := rtrim(v_url, '/') || '/api/cron/refresh',
      body := jsonb_build_object('id', r.id, 'task', 'all'),
      headers := jsonb_build_object('content-type', 'application/json', 'authorization', 'Bearer ' || v_secret),
      timeout_milliseconds := 300000
    );
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

revoke all on function public.dispatch_due_refreshes(int) from public, anon, authenticated;

select cron.schedule('botcheck-refresh', '17 * * * *', $$select public.dispatch_due_refreshes()$$);
