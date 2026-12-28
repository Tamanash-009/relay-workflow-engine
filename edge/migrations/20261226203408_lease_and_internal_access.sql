-- The lease token is transaction-local. Read it once per statement. Expiry stays a wall-clock check.
alter policy finish on relay.runs using (
 relay.scoped(org,id) and lease::text=(select current_setting('relay.lease',true))
 and lease_until>clock_timestamp()
) with check (relay.scoped(org,id) and lease is null and lease_until is null);

-- Internal records are only accessible via narrow, owner-executed functions.
-- Restrictive policies prevent future permissive grants from exposing the underlying rows.
create policy internal_only on relay.invitations as restrictive for all to public using (false) with check (false);
create policy internal_only on relay.rate_limits as restrictive for all to public using (false) with check (false);
create policy internal_only on relay.worker_status as restrictive for all to public using (false) with check (false);
