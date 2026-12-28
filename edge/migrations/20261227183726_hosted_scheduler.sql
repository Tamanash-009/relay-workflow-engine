begin;
-- The scheduler has a dedicated, invocation-only credential. It cannot submit user requests.
create function relay.schedule_tick() returns bigint language sql security invoker set search_path='' as $$
 select net.http_post(
  url:='https://gkxtyfldnbofdceqzkls.supabase.co/functions/v1/relay-api/tick',
  headers:=jsonb_build_object('Content-Type','application/json','X-Relay-Token',
   (select decrypted_secret from vault.decrypted_secrets where name='relay_tick_v1')),
  body:='{}'::jsonb,timeout_milliseconds:=65000
 )
$$;
revoke execute on function relay.schedule_tick() from public,relay_web,relay_worker;
select cron.schedule('relay-worker','* * * * *','select relay.schedule_tick()');
commit;
