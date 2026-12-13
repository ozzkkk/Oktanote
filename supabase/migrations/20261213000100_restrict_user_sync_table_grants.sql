-- Restrict Oktanote sync tables to the CRUD operations protected by RLS.
-- Supabase default privileges had also granted TRUNCATE, REFERENCES, TRIGGER and
-- MAINTAIN to authenticated. Those privileges are unnecessary for the client;
-- TRUNCATE bypasses row-level security.
begin;

revoke all on table public.user_records, public.user_photos
  from anon, authenticated, public;

grant select, insert, update, delete
  on table public.user_records, public.user_photos
  to authenticated;

commit;
