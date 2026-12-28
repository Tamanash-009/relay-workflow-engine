-- Both native and platform sign-ins must be able to claim invitations.
create or replace function relay.accept_access() returns void
language plpgsql security definer set search_path='' as $$
declare who uuid:=relay.actor(); addr text; row_data record;
begin
 select lower(email) into addr from relay.known_users where id=who and verified_at is not null;
 if addr is null then raise exception 'Verified address required'; end if;
 perform pg_advisory_xact_lock(hashtext(addr));
 for row_data in delete from relay.invitations where address=addr and valid_until>now() returning org,role loop
  insert into relay.members(org,uid,role) values(row_data.org,who,row_data.role) on conflict do nothing;
  insert into relay.access_log(org,actor,action,address,role) values(row_data.org,who,'joined',addr,row_data.role);
 end loop;
end $$;
revoke execute on function relay.accept_access() from public,anon,authenticated,relay_worker;
grant execute on function relay.accept_access() to relay_web;
