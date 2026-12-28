-- Verified signups may own an independent workspace. Membership in other orgs stays invitation-only.
create function relay.open_workspace(label text) returns uuid
 language plpgsql security definer set search_path='' as $$
declare who uuid:=relay.actor(); addr text;
begin
 select lower(email) into addr from auth.users where id=who and email_confirmed_at is not null;
 if addr is null then raise exception 'Verified email required'; end if;
 perform pg_advisory_xact_lock(hashtext(who::text));
 if (select count(*) from relay.members where uid=who and role='owner') >= 10 then
   raise exception 'Workspace limit';
 end if;
 return relay.create_workspace(label,addr);
end $$;
revoke execute on function relay.create_workspace(text,text),relay.eligible(text) from relay_web;

create table relay.connections (
 org uuid not null references relay.organizations on delete cascade,
 slot text not null check(slot in ('ai','mail')),
 provider text not null,
 revision uuid not null unique,
 ciphertext text not null check (length(ciphertext) between 48 and 16000),
 sender text, model text, embedding text,
 changed_by uuid not null,
 changed_at timestamptz not null default clock_timestamp(),
 primary key(org,slot),
 check ((slot='ai' and provider='gemini' and model is not null and embedding is not null and sender is null)
   or (slot='mail' and provider in ('gmail','resend') and sender is not null and model is null and embedding is null))
);
alter table relay.connections enable row level security;
create policy internal_only on relay.connections as restrictive for all to public using(false) with check(false);
revoke all on relay.connections from public,relay_web,relay_worker;

create function relay.connection_status(t uuid) returns jsonb
 language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_object_agg(slot,jsonb_build_object(
    'provider',provider,'revision',revision,'sender',sender,'model',model,'embedding',embedding,'changedAt',changed_at
  )), '{}'::jsonb) from relay.connections where org=t and relay.access(t) is not null
$$;

create function relay.set_connection(t uuid,s text,expected uuid,p text,rev uuid,box text,addr text,m text,emb text)
 returns void language plpgsql security definer set search_path='' as $$
declare who uuid:=relay.actor(); operator_email text; prior uuid;
begin
 if relay.access(t) is distinct from 'owner' or s is null or s not in ('ai','mail') then raise exception 'Owner required'; end if;
 select lower(email) into operator_email from auth.users where id=who and email_confirmed_at is not null;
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

alter table relay.runs add column ai_revision uuid, add column mail_revision uuid, add column embedding_model text;
alter table relay.memory add column embedding_model text;
-- Runs are bound to a specific approval and connection. An owner changing a key cannot redirect mail.
create function relay.bind_connection() returns trigger language plpgsql security definer set search_path='' as $$
declare c relay.connections%rowtype;
begin
 if tg_op='INSERT' or (old.status='failed' and new.status='queued' and new.stage<>'dispatch') then
   select * into c from relay.connections where org=new.org and slot='ai' for share;
   if not found then raise exception 'Connect Gemini'; end if;
   new.ai_revision:=c.revision;
   if new.stage='intake' then new.embedding_model:=c.embedding; end if;
 elsif new.stage='dispatch' and new.status='queued' and old.status in ('review','failed') then
   select * into c from relay.connections where org=new.org and slot='mail' for share;
   if not found or c.sender is distinct from (new.approved_payload->>'from') then raise exception 'Check sender'; end if;
   if old.status='review' then
     if c.revision::text is distinct from current_setting('relay.approval_connection',true) then raise exception 'Review connection'; end if;
     new.mail_revision:=c.revision;
   elsif c.revision is distinct from old.mail_revision then raise exception 'Review connection'; end if;
 end if;
 return new;
end $$;
-- PostgreSQL orders before triggers by name. The state transition guard runs first.
create trigger verify_connections before insert or update on relay.runs
 for each row execute function relay.bind_connection();
create function relay.memory_model() returns trigger language plpgsql security invoker set search_path='' as $$
begin
 select embedding_model into new.embedding_model from relay.runs where org=new.org and id=new.run_id;
 if new.embedding_model is null then raise exception 'No embedding model'; end if;
 return new;
end $$;
create trigger memory_model before insert on relay.memory for each row execute function relay.memory_model();

-- Only the current lease can fetch the one credential its stage requires.
create function relay.leased_connection(t uuid,j uuid,k uuid) returns jsonb
 language sql stable security definer set search_path='' as $$
 select jsonb_build_object('provider',c.provider,'revision',c.revision,'ciphertext',c.ciphertext)
 from relay.runs r join relay.connections c on c.org=r.org and
   c.slot=case when r.stage='dispatch' then 'mail' else 'ai' end and
   c.revision=case when r.stage='dispatch' then r.mail_revision else r.ai_revision end
 where r.org=t and r.id=j and r.lease=k and r.status='running' and r.lease_until>clock_timestamp()
   and r.stage in ('intake','campaign','draft','dispatch')
   and (r.stage<>'dispatch' or (r.approved_by is not null and r.approved_payload->>'from'=c.sender))
$$;
revoke execute on all functions in schema relay from public;
grant execute on function relay.open_workspace(text), relay.connection_status(uuid),
  relay.set_connection(uuid,text,uuid,text,uuid,text,text,text,text) to relay_web;
grant execute on function relay.leased_connection(uuid,uuid,uuid) to relay_worker;
-- Gmail has no idempotency header. Reserve exactly one send attempt before leaving Postgres.
create table relay.gmail_attempts(
 org uuid not null, run_id uuid not null, attempted_at timestamptz not null default clock_timestamp(),
 primary key(org,run_id), foreign key(org,run_id) references relay.runs(org,id)
);
alter table relay.gmail_attempts enable row level security;
create policy internal_only on relay.gmail_attempts as restrictive for all to public using(false) with check(false);
create function relay.reserve_gmail(t uuid,j uuid,k uuid) returns boolean
 language plpgsql security definer set search_path='' as $$
begin
 perform 1 from relay.runs r join relay.connections c on r.org=c.org and c.revision=r.mail_revision
 where r.org=t and r.id=j and r.lease=k and r.status='running' and r.stage='dispatch'
   and r.lease_until>clock_timestamp()+interval '15 seconds' and c.provider='gmail'
   and r.approved_by is not null and r.approved_payload->>'from'=c.sender for share;
 if not found then return false; end if;
 insert into relay.gmail_attempts(org,run_id) values(t,j) on conflict do nothing;
 return found;
end $$;
revoke execute on function relay.reserve_gmail(uuid,uuid,uuid) from public;
grant execute on function relay.reserve_gmail(uuid,uuid,uuid) to relay_worker;
