begin;
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;
revoke all on net.http_request_queue, net._http_response from public,anon,authenticated,relay_web,relay_worker;
grant relay_web, relay_worker to postgres with inherit false, set true;

-- Platform identity is keyed on the issuer-specific subject, never on the display email.
create table relay.site_profiles(
 id uuid primary key default gen_random_uuid(),
 subject text not null unique check(length(subject) between 1 and 256),
 email text not null check(length(email) between 3 and 254),
 joined timestamptz not null default now()
);
alter table relay.site_profiles enable row level security;
create policy internal_only on relay.site_profiles as restrictive for all to public using(false) with check(false);
create table relay.principals(
 id uuid primary key,
 native_id uuid references auth.users on delete cascade,
 site_id uuid references relay.site_profiles on delete cascade,
 check(num_nonnulls(native_id,site_id)=1 and id=coalesce(native_id,site_id))
);
create unique index principals_native on relay.principals(native_id) where native_id is not null;
create unique index principals_site on relay.principals(site_id) where site_id is not null;
alter table relay.principals enable row level security;
create policy internal_only on relay.principals as restrictive for all to public using(false) with check(false);
insert into relay.principals(id,native_id) select distinct uid,uid from relay.members;
alter table relay.members drop constraint members_uid_fkey;
alter table relay.members add constraint members_principal_fkey foreign key(uid) references relay.principals(id) on delete cascade;
create function relay.register_member() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if exists(select from relay.site_profiles where id=new.uid) then
   insert into relay.principals(id,site_id) values(new.uid,new.uid) on conflict do nothing;
 else
   insert into relay.principals(id,native_id) values(new.uid,new.uid) on conflict do nothing;
 end if;
 return new;
end $$;
create trigger register_member before insert on relay.members for each row execute function relay.register_member();
create view relay.known_users with (security_invoker=true) as
 select id, lower(email)::text as email,email_confirmed_at as verified_at from auth.users
 union all select id,email,joined from relay.site_profiles;
revoke all on relay.site_profiles, relay.principals, relay.known_users from public,relay_web,relay_worker;
create or replace function relay.create_workspace(label text,allowed_owner text) returns uuid
language plpgsql security definer set search_path='' as $$
declare who uuid:=relay.actor(); tenant uuid;
begin
 if who is null or not exists(select 1 from relay.known_users where id=who and verified_at is not null
   and lower(email)=lower(allowed_owner)) then raise exception 'Verified owner required'; end if;
 perform pg_advisory_xact_lock(hashtext(who::text));
 if exists(select 1 from relay.members m join relay.organizations o on o.id=m.org
    where m.uid=who and m.role='owner' and lower(o.name)=lower(trim(label))) then raise exception 'Duplicate name'; end if;
 insert into relay.organizations(name) values(trim(label)) returning id into tenant;
 insert into relay.members(org,uid,role) values(tenant,who,'owner');
 insert into relay.access_log(org,actor,action,address,role) values(tenant,who,'created',lower(allowed_owner),'owner');
 return tenant;
end $$;
create or replace function relay.open_workspace(label text) returns uuid
 language plpgsql security definer set search_path='' as $$
declare who uuid:=relay.actor(); addr text;
begin
 select lower(email) into addr from relay.known_users where id=who and verified_at is not null;
 if addr is null then raise exception 'Verified email required'; end if;
 perform pg_advisory_xact_lock(hashtext(who::text));
 if (select count(*) from relay.members where uid=who and role='owner') >= 10 then
   raise exception 'Workspace limit';
 end if;
 return relay.create_workspace(label,addr);
end $$;
create or replace function relay.roster(t uuid) returns table(address text,role text,pending boolean)
language plpgsql stable security definer set search_path='' as $$
begin
 if relay.access(t) is distinct from 'owner' then raise exception 'Owner required'; end if;
 return query select lower(u.email)::text,m.role,false from relay.members m join relay.known_users u on m.uid=u.id where m.org=t
 union all select i.address,i.role,true from relay.invitations i where i.org=t and valid_until>now();
end $$;
create or replace function relay.manage_access(t uuid,addr text,new_role text) returns void
language plpgsql security definer set search_path='' as $$
declare target uuid; who uuid:=relay.actor();
begin
 if relay.access(t) is distinct from 'owner' then raise exception 'Owner required'; end if;
 addr:=lower(trim(addr));
 if new_role is not null and new_role not in ('editor','reviewer','viewer') then raise exception 'Invalid role'; end if;
 perform pg_advisory_xact_lock(hashtext(addr));
 select m.uid into target from relay.members m join relay.known_users u on m.uid=u.id where m.org=t and lower(u.email)=addr;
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
create or replace function relay.set_connection(t uuid,s text,expected uuid,p text,rev uuid,box text,addr text,m text,emb text)
 returns void language plpgsql security definer set search_path='' as $$
declare who uuid:=relay.actor(); operator_email text; prior uuid;
begin
 if relay.access(t) is distinct from 'owner' or s is null or s not in ('ai','mail') then raise exception 'Owner required'; end if;
 select lower(email) into operator_email from relay.known_users where id=who and verified_at is not null;
 if operator_email is null then raise exception 'Verify email first'; end if;
 perform pg_advisory_xact_lock(hashtext(t::text || s));
 select revision into prior from relay.connections where org=t and slot=s;
 if prior is distinct from expected then raise exception 'Concurrent update'; end if;
 if p is null then
   if prior is null then raise exception 'Not connected'; end if;
   delete from relay.connections where org=t and slot=s;
 else
   if rev is not distinct from prior then raise exception 'New revision required'; end if;
   insert into relay.connections(org,slot,provider,revision,ciphertext,sender,model,embedding,changed_by)
   values(t,s,p,rev,box,addr,m,emb,who) on conflict(org,slot) do update
    set provider=p, revision=rev, ciphertext=box, sender=addr, model=m, embedding=emb,
        changed_by=who,changed_at=clock_timestamp();
 end if;
 insert into relay.access_log(org,actor,action,address)
 values(t,who,case when p is null then 'disconnected '||s else 'authorized '||p end,operator_email);
end $$;

revoke execute on function relay.register_member() from public;
do $$
begin
 perform vault.create_secret(encode(extensions.gen_random_bytes(32),'hex'),'relay_master_v1');
 perform vault.create_secret(encode(extensions.gen_random_bytes(32),'hex'),'relay_tick_v1');
end $$;
commit;
