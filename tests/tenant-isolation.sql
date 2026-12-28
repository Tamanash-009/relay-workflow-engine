-- Transactional smoke test; no data persists and no external provider is called.
begin;
insert into relay.site_profiles(id,subject,email) values
 ('11111111-1111-4111-8111-111111111111','relay-smoke-owner','owner@example.test'),
 ('22222222-2222-4222-8222-222222222222','relay-smoke-reviewer','reviewer@example.test'),
 ('33333333-3333-4333-8333-333333333333','relay-smoke-outsider','outsider@example.test');
set local role relay_web;
select set_config('relay.uid','11111111-1111-4111-8111-111111111111',true);
select set_config('relay.smoke_org',relay.open_workspace('Relay transaction smoke test')::text,true);
select relay.set_connection(current_setting('relay.smoke_org')::uuid,'ai',null,'gemini',gen_random_uuid(),repeat('x',80),null,'gemini-test','embedding-test');
select * from relay.start_run(current_setting('relay.smoke_org')::uuid,'11111111-1111-4111-8111-111111111111','Fixture','Smoke test','recipient@example.test','A synthetic campaign brief used exclusively for database validation.',gen_random_uuid());
do $$ begin
 if (select count(*) from relay.runs where org=current_setting('relay.smoke_org')::uuid)<>1 then raise exception 'Owner run missing'; end if;
 if has_table_privilege(current_user,'relay.connections','SELECT') then raise exception 'Credential table exposed'; end if;
end $$;
select relay.manage_access(current_setting('relay.smoke_org')::uuid,'reviewer@example.test','reviewer');
select set_config('relay.uid','33333333-3333-4333-8333-333333333333',true);
do $$ begin
 if exists(select from relay.runs where org=current_setting('relay.smoke_org')::uuid) then raise exception 'Cross tenant data exposed'; end if;
 if exists(select from relay.organizations where id=current_setting('relay.smoke_org')::uuid) then raise exception 'Cross tenant organization exposed'; end if;
end $$;
select set_config('relay.uid','22222222-2222-4222-8222-222222222222',true);
select relay.accept_access();
do $$ begin
 if (select count(*) from relay.members where org=current_setting('relay.smoke_org')::uuid and uid=relay.actor() and role='reviewer')<>1 then raise exception 'Invitation failed'; end if;
 if (select count(*) from relay.runs where org=current_setting('relay.smoke_org')::uuid)<>1 then raise exception 'Reviewer run missing'; end if;
end $$;
reset role;
set local role relay_worker;
-- A retryable provider failure must checkpoint with its lease and emit history.
select set_config('relay.org',tenant::text,true),set_config('relay.job',job::text,true),set_config('relay.lease',token::text,true) from relay.claim();
do $$ begin
 if current_setting('relay.org',true) is distinct from current_setting('relay.smoke_org',true) then raise exception 'Fixture claim missing'; end if;
 if not exists(select from relay.runs where id=current_setting('relay.job')::uuid and status='running' and attempt=1) then raise exception 'Claim not visible'; end if;
 if relay.leased_connection(current_setting('relay.org')::uuid,current_setting('relay.job')::uuid,gen_random_uuid()) is not null then raise exception 'Unleased credential exposed'; end if;
 if relay.leased_connection(current_setting('relay.org')::uuid,current_setting('relay.job')::uuid,current_setting('relay.lease')::uuid) is null then raise exception 'Leased credential unavailable'; end if;
 update relay.runs set status='backoff',error='Synthetic provider timeout',due_at=clock_timestamp()+interval '10 seconds',lease=null,lease_until=null where id=current_setting('relay.job')::uuid;
 if not found then raise exception 'Checkpoint failed'; end if;
end $$;
reset role;
set local role relay_web;
select set_config('relay.uid','11111111-1111-4111-8111-111111111111',true);
do $$ begin
 if not exists(select from relay.runs where id=current_setting('relay.job')::uuid and status='backoff' and due_at>clock_timestamp()) then raise exception 'Backoff missing'; end if;
 if not exists(select from relay.events where run_id=current_setting('relay.job')::uuid and message='Retry scheduled') then raise exception 'Retry event missing'; end if;
end $$;
reset role;
rollback;
