begin;
-- pg_net queues may have broad read permissions. Keep persistent authority out of those queues.
create table relay.tick_tickets(
 digest text primary key,
 expires timestamptz not null
);
alter table relay.tick_tickets enable row level security;
create policy internal_only on relay.tick_tickets as restrictive for all to public using(false) with check(false);
revoke all on table relay.tick_tickets from public, anon, authenticated, relay_web, relay_worker;
create or replace function relay.schedule_tick() returns bigint language plpgsql security invoker set search_path='' as $$
declare ticket text:=encode(extensions.gen_random_bytes(32),'hex');
begin
 delete from relay.tick_tickets where expires<=now();
 insert into relay.tick_tickets values(encode(extensions.digest(ticket,'sha256'),'hex'),clock_timestamp()+interval '45 seconds');
 return net.http_post(url:='https://gkxtyfldnbofdceqzkls.supabase.co/functions/v1/relay-api/tick',
   headers:=jsonb_build_object('Content-Type','application/json','X-Relay-Token',ticket),
   body:='{}'::jsonb,timeout_milliseconds:=65000);
end $$;
revoke execute on function relay.schedule_tick() from public,anon,authenticated,relay_web,relay_worker;
commit;
