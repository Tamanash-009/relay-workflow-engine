-- An owner grants access to an email. Only its verified Auth user can redeem it.
create table relay.invitations(
 org uuid not null references relay.organizations on delete cascade,
 address text not null check(address=lower(address) and length(address)<=254),
 role text not null check(role in ('editor','reviewer','viewer')),
 valid_until timestamptz not null,
 primary key(org,address)
);
create index invitations_lookup on relay.invitations(address,valid_until);
create table relay.rate_limits(
 bucket text primary key, expires timestamptz not null, hits integer not null
);
create index limits_expiry on relay.rate_limits(expires);
create table relay.access_log(
 seq bigint generated always as identity primary key,
 at timestamptz not null default clock_timestamp(),
 org uuid not null references relay.organizations,
 actor uuid not null,
 action text not null,
 address text not null, role text
);
create index access_history on relay.access_log(org,seq desc);
create index author_usage on relay.runs(created_by, created_at desc);
alter table relay.invitations enable row level security;
alter table relay.rate_limits enable row level security;
alter table relay.access_log enable row level security;
create policy audit_owners on relay.access_log for select to relay_web using(relay.access(org)='owner');
grant select on relay.access_log to relay_web;

create function relay.throttle(k text,max_hits int,seconds int) returns boolean
language plpgsql security definer set search_path='' as $$
declare n integer;
begin
 if length(k)>128 or max_hits not between 1 and 500 or seconds not between 1 and 3600 then raise exception 'Invalid limit'; end if;
 delete from relay.rate_limits where bucket in (select bucket from relay.rate_limits where expires<now() limit 32);
 insert into relay.rate_limits as l values(k,now()+make_interval(secs=>seconds),1)
 on conflict(bucket) do update set hits=case when l.expires<=now() then 1 else l.hits+1 end,
 expires=case when l.expires<=now() then excluded.expires else l.expires end
 returning hits into n;
 return n<=max_hits;
end $$;
create function relay.eligible(addr text) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from relay.invitations where address=lower(addr) and valid_until>now())
 or exists(select 1 from relay.members m join auth.users u on u.id=m.uid where lower(u.email)=lower(addr))
$$;
create function relay.create_workspace(label text,allowed_owner text) returns uuid
language plpgsql security definer set search_path='' as $$
declare who uuid:=relay.actor(); tenant uuid;
begin
 if who is null or not exists(select 1 from auth.users where id=who and email_confirmed_at is not null
   and lower(email)=lower(allowed_owner)) then raise exception 'Verified owner required'; end if;
 perform pg_advisory_xact_lock(hashtext(who::text));
 if exists(select 1 from relay.members m join relay.organizations o on o.id=m.org
    where m.uid=who and m.role='owner' and lower(o.name)=lower(trim(label))) then raise exception 'Duplicate name'; end if;
 insert into relay.organizations(name) values(trim(label)) returning id into tenant;
 insert into relay.members(org,uid,role) values(tenant,who,'owner');
 insert into relay.access_log(org,actor,action,address,role) values(tenant,who,'created',lower(allowed_owner),'owner');
 return tenant;
end $$;
create function relay.accept_access() returns void
language plpgsql security definer set search_path='' as $$
declare who uuid:=relay.actor(); addr text; row_data record;
begin
 select lower(email) into addr from auth.users where id=who and email_confirmed_at is not null;
 if addr is null then raise exception 'Verified address required'; end if;
 perform pg_advisory_xact_lock(hashtext(addr));
 for row_data in delete from relay.invitations where address=addr and valid_until>now() returning org,role loop
  insert into relay.members(org,uid,role) values(row_data.org,who,row_data.role) on conflict do nothing;
  insert into relay.access_log(org,actor,action,address,role) values(row_data.org,who,'joined',addr,row_data.role);
 end loop;
end $$;
create function relay.roster(t uuid) returns table(address text,role text,pending boolean)
language plpgsql stable security definer set search_path='' as $$
begin
 if relay.access(t) is distinct from 'owner' then raise exception 'Owner required'; end if;
 return query select lower(u.email)::text,m.role,false from relay.members m join auth.users u on m.uid=u.id where m.org=t
 union all select i.address,i.role,true from relay.invitations i where i.org=t and valid_until>now();
end $$;
create function relay.manage_access(t uuid,addr text,new_role text) returns void
language plpgsql security definer set search_path='' as $$
declare target uuid; who uuid:=relay.actor();
begin
 if relay.access(t) is distinct from 'owner' then raise exception 'Owner required'; end if;
 addr:=lower(trim(addr));
 if new_role is not null and new_role not in ('editor','reviewer','viewer') then raise exception 'Invalid role'; end if;
 perform pg_advisory_xact_lock(hashtext(addr));
 select m.uid into target from relay.members m join auth.users u on m.uid=u.id where m.org=t and lower(u.email)=addr;
 if target is not null and exists(select 1 from relay.members where org=t and uid=target and role='owner') then raise exception 'Cannot change owner'; end if;
 delete from relay.invitations where org=t and address=addr;
 if new_role is null then
  delete from relay.members where org=t and uid=target;
 elsif target is not null then
  update relay.members set role=new_role where org=t and uid=target;
 else
  insert into relay.invitations values(t,addr,new_role,now()+interval '7 days');
 end if;
 insert into relay.access_log(org,actor,action,address,role) values(t,who,case when new_role is null then 'removed' else 'granted' end,addr,new_role);
end $$;

-- A worker heartbeat makes a stopped scheduler visible to the web process.
create table relay.worker_status(singleton boolean primary key check(singleton),seen_at timestamptz not null);
alter table relay.worker_status enable row level security;
create function relay.heartbeat() returns void language sql security definer set search_path='' as $$
 insert into relay.worker_status values(true,clock_timestamp()) on conflict(singleton) do update set seen_at=excluded.seen_at
$$;
create function relay.worker_online() returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from relay.worker_status where seen_at>now()-interval '3 minutes')
$$;
revoke execute on all functions in schema relay from public;
grant execute on function relay.throttle(text,int,int),relay.eligible(text),relay.create_workspace(text,text),
 relay.accept_access(),relay.roster(uuid),relay.manage_access(uuid,text,text),relay.worker_online() to relay_web;
grant execute on function relay.heartbeat() to relay_worker;
-- Retries of the same browser submission reuse the original run.
alter table relay.runs add column request_key uuid;
create unique index once_per_submission on relay.runs(org,created_by,request_key) where request_key is not null;
grant insert(request_key) on relay.runs to relay_web;
drop function relay.start_run(uuid,uuid,text,text,text,text);
create function relay.start_run(t uuid,u uuid,c text,n text,e text,b text,k uuid)
returns table(id uuid) language sql security invoker set search_path='' as $$
 insert into relay.runs(org,created_by,client,title,recipient,brief,request_key) values(t,u,c,n,e,b,k) returning id
$$;
revoke execute on function relay.start_run(uuid,uuid,text,text,text,text,uuid) from public;
grant execute on function relay.start_run(uuid,uuid,text,text,text,text,uuid) to relay_web;
