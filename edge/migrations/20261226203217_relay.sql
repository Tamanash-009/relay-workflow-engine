-- Run as a migration administrator on a fresh Supabase project.

create schema if not exists extensions;
create extension if not exists vector with schema extensions;
create schema relay;
revoke all on schema relay from public;
create role relay_web login noinherit nobypassrls;
create role relay_worker login noinherit nobypassrls;
grant usage on schema relay to relay_web, relay_worker;
grant usage on schema extensions to relay_worker;

create table relay.organizations (
 id uuid primary key default gen_random_uuid(),
 name text not null check(char_length(name) between 1 and 80)
);
create table relay.members (
 org uuid references relay.organizations on delete cascade,
 uid uuid references auth.users on delete cascade,
 role text not null check(role in ('owner','reviewer','editor','viewer')),
 primary key(org,uid)
);
create index members_user on relay.members(uid,org);
create table relay.runs(
 id uuid primary key default gen_random_uuid(),
 org uuid not null references relay.organizations,
 created_by uuid not null,
 created_at timestamptz not null default now(),
 title text not null check(char_length(title) between 1 and 80),
 client text not null check(char_length(client) between 1 and 70),
 recipient text not null check(char_length(recipient) between 3 and 254 and recipient !~ '[[:cntrl:]]'),
 brief text not null check(char_length(brief) between 20 and 6000),
 stage text not null default 'intake' check(stage in ('intake','campaign','draft','approval','dispatch')),
 status text not null default 'queued' check(status in ('queued','running','backoff','review','completed','declined','failed','uncertain')),
 version integer not null default 0,
 analysis jsonb, campaign jsonb, draft jsonb,
 approved_by uuid, approved_payload jsonb, approved_at timestamptz,
 provider_id text, first_dispatch timestamptz,
 attempt integer not null default 0, retry_count integer not null default 0,
 due_at timestamptz not null default now(),
 lease uuid, lease_until timestamptz, error text,
 unique(org,id),
 check ((status='running')=(lease is not null and lease_until is not null)),
 check ((stage='approval')=(status in ('review','declined'))),
 check (stage<>'dispatch' or (approved_by is not null and approved_payload is not null and approved_at is not null and draft is not null)),
 check (status<>'completed' or (stage='dispatch' and provider_id is not null))
);
create index queue_order on relay.runs(due_at,created_at) where status in ('queued','backoff','running');
create index history on relay.runs(org,created_at desc);
create table relay.events(
 seq bigint generated always as identity primary key,
 org uuid not null, run_id uuid not null, stage text not null, actor uuid,
 at timestamptz not null default clock_timestamp(), message text not null,
 foreign key(org,run_id) references relay.runs(org,id)
);
create index event_run on relay.events(org,run_id,seq desc);
create table relay.memory(
 org uuid not null, run_id uuid not null, client text not null, recipient text not null,
 context text not null, embedding extensions.vector(768) not null,
 primary key(org,run_id), foreign key(org,run_id) references relay.runs(org,id)
);
create index memory_scope on relay.memory(org,client,recipient);

-- Only verified server code sets transaction-local identity. No roles are granted to PostgREST.
create function relay.actor() returns uuid language sql stable set search_path='' as
 $$ select nullif(current_setting('relay.uid',true),'')::uuid $$;
create function relay.access(tenant uuid) returns text language sql stable security invoker
 set search_path='' as $$ select role from relay.members where org=tenant and uid=relay.actor() $$;
alter table relay.organizations enable row level security;
alter table relay.members enable row level security;
alter table relay.runs enable row level security;
alter table relay.events enable row level security;
alter table relay.memory enable row level security;
create policy memberships on relay.members for select to relay_web using (uid=relay.actor());
create policy orgs on relay.organizations for select to relay_web using (relay.access(id) is not null);
create policy visible on relay.runs for select to relay_web using (relay.access(org) is not null);
create policy logs on relay.events for select to relay_web using (relay.access(org) is not null);
create policy create_run on relay.runs for insert to relay_web with check
 (relay.access(org) in ('owner','editor') and created_by=relay.actor());
create policy change_run on relay.runs for update to relay_web using
 (relay.access(org) in ('owner','editor','reviewer') and status in ('review','failed'))
 with check (relay.access(org) in ('owner','editor','reviewer'));
grant select on relay.organizations,relay.members,relay.runs,relay.events to relay_web;
grant insert (org,created_by,title,client,recipient,brief) on relay.runs to relay_web;
grant update (draft,status) on relay.runs to relay_web;

-- RLS and the column grants limit which records can be touched. This invoker trigger
-- also compares the old and new images, so a client cannot edit and approve in one write.
create function relay.guard() returns trigger language plpgsql set search_path='' as $$
declare r text; sender text;
begin
 if current_user='relay_web' then
  r:=relay.access(old.org);
  if old.status='review' and new.status='review' and r in ('owner','editor','reviewer') then
   if new.draft is null or jsonb_typeof(new.draft)<>'object' then raise exception 'Invalid draft'; end if;
  elsif old.status='review' and new.status in ('queued','declined') and r in ('owner','reviewer') and new.draft is not distinct from old.draft then
   if new.status='queued' then
    sender:=nullif(current_setting('relay.sender',true),'');
    if sender is null then raise exception 'No sender configured'; end if;
    new.stage:='dispatch';
    new.approved_payload:=jsonb_build_object('from',sender,'to',old.recipient,'subject',old.draft->>'subject','body',old.draft->>'body');
    new.approved_at:=clock_timestamp();
    new.approved_by:=relay.actor();
    new.due_at:=now();
   end if;
  elsif old.status='failed' and new.status='queued' and new.draft is not distinct from old.draft
     and ((old.stage='dispatch' and r in ('owner','reviewer')) or (old.stage<>'dispatch' and r in ('owner','editor'))) then
    if old.retry_count >= 5 then raise exception 'Retry limit'; end if;
    new.retry_count:=old.retry_count+1;
    new.due_at:=now(); new.attempt:=0; new.error:=null;
  else raise exception 'Transition denied'; end if;
 end if;
 new.version:=old.version+1;
 return new;
end $$;
create trigger guard_update before update on relay.runs for each row execute function relay.guard();

-- Append-only history is committed in the same transaction as the state change.
create function relay.audit() returns trigger language plpgsql security definer set search_path='' as $$
declare msg text; s text; actor_id uuid;
begin
 s:=new.stage;
 if tg_op='INSERT' then msg:='Run created'; actor_id:=new.created_by;
 elsif new.status='running' then
   if old.status='running' then msg:='Expired lease recovered'; else return new; end if;
 elsif old.status='review' then
   actor_id:=relay.actor(); s:='approval';
   msg:=case new.status when 'queued' then 'Email approved' when 'declined' then 'Email rejected' else 'Draft edited' end;
 elsif old.status='failed' then msg:='Retry requested'; actor_id:=relay.actor();
 elsif new.status in ('failed','backoff','uncertain') then
   msg:=case new.status when 'backoff' then 'Retry scheduled' when 'uncertain' then 'Delivery needs verification' else 'Step failed' end;
 elsif new.status='completed' then msg:='Email accepted by provider';
 else
   s:=old.stage;
   msg:=case old.stage when 'intake' then 'Brief analyzed' when 'campaign' then 'Campaign generated' else 'Email drafted' end;
 end if;
 insert into relay.events(org,run_id,stage,actor,message) values(new.org,new.id,s,actor_id,msg);
 if new.status='review' and old.status='running' then
  insert into relay.events(org,run_id,stage,message) values(new.org,new.id,'approval','Approval requested');
 end if;
 return new;
end $$;
create trigger log_event after insert or update on relay.runs for each row execute function relay.audit();

-- Sole cross-workspace queue operation. Returns opaque identifiers for one job only.
create function relay.claim() returns table(tenant uuid,job uuid,token uuid)
 language sql security definer set search_path='' as $$
 with candidate as (
  select id from relay.runs where
   (status in ('queued','backoff') and due_at<=clock_timestamp())
   or (status='running' and lease_until<=clock_timestamp())
  order by due_at, created_at for update skip locked limit 1
 )
 update relay.runs r set status='running',attempt=attempt+1,lease=gen_random_uuid(),
 lease_until=clock_timestamp()+interval '90 seconds',error=null,
 first_dispatch=case when stage='dispatch' then coalesce(first_dispatch,clock_timestamp()) else null end
 from candidate c where c.id=r.id returning r.org,r.id,r.lease
$$;
create function relay.scoped(tenant uuid,job uuid) returns boolean language sql stable set search_path='' as $$
 select tenant::text=current_setting('relay.org',true) and job::text=current_setting('relay.job',true)
$$;
-- Validate against the statement snapshot, including while the final UPDATE clears its lease.
create function relay.holds_lease(tenant uuid,job uuid) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select from relay.runs where org=tenant and id=job
 and lease::text=current_setting('relay.lease',true) and lease_until>clock_timestamp())
$$;
create policy claimed on relay.runs for select to relay_worker using
 (relay.scoped(org,id) and relay.holds_lease(org,id));
create policy finish on relay.runs for update to relay_worker using
 (relay.scoped(org,id) and lease::text=current_setting('relay.lease',true) and lease_until>clock_timestamp())
 with check (relay.scoped(org,id) and lease is null and lease_until is null);
create policy read_context on relay.memory for select to relay_worker using
 (exists (select 1 from relay.runs r where r.org=memory.org and r.client=memory.client and r.recipient=memory.recipient));
create policy remember on relay.memory for insert to relay_worker with check
 (exists (select 1 from relay.runs r where r.org=memory.org and r.id=memory.run_id and r.client=memory.client and r.recipient=memory.recipient));
grant select on relay.runs,relay.memory to relay_worker;
grant insert on relay.memory to relay_worker;
grant update(stage,status,attempt,due_at,lease,lease_until,analysis,campaign,draft,provider_id,error)
 on relay.runs to relay_worker;

create function relay.start_run(t uuid,u uuid,c text,n text,e text,b text)
 returns table(id uuid) language sql security invoker set search_path='' as $$
 insert into relay.runs(org,created_by,client,title,recipient,brief) values(t,u,c,n,e,b) returning id
$$;
revoke execute on all functions in schema relay from public;
grant execute on function relay.start_run(uuid,uuid,text,text,text,text) to relay_web;
grant execute on function relay.access(uuid),relay.actor() to relay_web;
grant execute on function relay.holds_lease(uuid,uuid),relay.claim(),relay.scoped(uuid,uuid) to relay_worker;
