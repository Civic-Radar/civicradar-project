-- =============================================================================
-- Row Level Security for extractions (RLS card #841, AO)
--
-- One row is one contact extraction. The owner column is user_id, the
-- signed-in user's id, so each policy compares it with auth.uid().
--
-- Rules:
--   select  a signed-in user reads only their own extractions
--   insert  nobody: a direct insert would skip the PDF check and the daily
--           limit (SRS-301.5, SRS-301.7), or fake a Completed result
--   update  nobody: a direct update could fake a status or rerun an extraction
--   delete  a signed-in user deletes only their own extractions
--   anon    nothing: a visitor who is not signed in gets no policy
--
-- The API routes use the service role key, which skips RLS, so they keep
-- working and still do their own user_id checks. These policies protect the
-- table from anyone calling the database directly with the public anon key.
--
-- How to run: in the Supabase SQL Editor, run the whole file. It is safe to
-- run again. The last query lists the policies; expect two rows (DELETE and
-- SELECT) with rls_enabled true.
-- Tests: __tests__/security/extractions.rls.test.ts
-- =============================================================================

-- 1. RLS on. It already is in schema.sql; repeating it keeps this script
--    complete on its own.
alter table public.extractions enable row level security;

-- Re-run safety: remove old versions of these policies if they exist.
drop policy if exists "Users read their own extractions" on public.extractions;
drop policy if exists "Users delete only their own extractions" on public.extractions;

-- 2. SELECT: other users' rows look like they do not exist.
create policy "Users read their own extractions"
  on public.extractions
  for select
  to authenticated
  using ( auth.uid() = user_id );

-- 3. DELETE: limited to the user's own rows.
create policy "Users delete only their own extractions"
  on public.extractions
  for delete
  to authenticated
  using ( auth.uid() = user_id );

-- 4. INSERT and UPDATE: intentionally NO policy, so only the server writes.
-- 5. anon (not signed in): intentionally NO policy, so they see nothing.

-- Check: RLS is on and the two policies exist.
select c.relname as table_name,
       c.relrowsecurity as rls_enabled,
       p.policyname,
       p.cmd,
       p.roles,
       p.qual as using_rule,
       p.with_check
from pg_class c
join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
left join pg_policies p on p.schemaname = 'public' and p.tablename = c.relname
where c.relname = 'extractions'
order by p.cmd;
