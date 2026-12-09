-- =============================================================================
-- Row Level Security for meeting_updates (RLS card, YA)
--
-- One row is one change Civic Radar detected on a meeting (a new start time, a
-- cancellation, a published document, ...). It is written only by the source
-- check (process_successful_check, run by the server's retrieval job with the
-- service role key) and read on a meeting's update history page (SRS-503.1,
-- 503.2, 503.4), which is for signed-in residents.
--
-- Owner column: none. An update belongs to its meeting (meeting_id), not to a
-- resident, so no row is anyone's own. The rules are about who is signed in and
-- which operations are allowed at all.
--
-- Rules:
--   select  any signed-in resident reads every row (the history is public
--           meeting information, shown to signed-in residents per SRS-503)
--   insert  nobody: only the server's source check records updates
--   update  nobody: a recorded update is history and is never edited
--   delete  nobody: history is never removed by a resident
--   anon    nothing: a visitor who is not signed in gets no policy
--
-- The server (API routes and the retrieval job) uses the service role key,
-- which skips RLS, so recording and showing updates keeps working. These
-- policies protect the table from anyone calling the database directly with
-- the public anon key.
--
-- How to run: in the Supabase SQL Editor, run the whole file. It is safe to
-- run again. The last query lists the policies; expect one row (SELECT, to
-- authenticated) with rls_enabled true.
-- Tests: npm run test:security -- meeting_updates
--        (__tests__/security/meeting_updates.rls.test.ts)
-- =============================================================================

-- 1. RLS on. It already is in schema.sql; repeating it keeps this script
--    complete on its own.
alter table public.meeting_updates enable row level security;

-- Re-run safety: remove an old version of this policy if it exists.
drop policy if exists "Signed-in residents read meeting updates" on public.meeting_updates;

-- 2. SELECT: every row, for signed-in residents only.
create policy "Signed-in residents read meeting updates"
  on public.meeting_updates
  for select
  to authenticated
  using ( true );

-- 3. INSERT: intentionally NO policy. Only the server's source check records updates.
-- 4. UPDATE: intentionally NO policy. A recorded update is never edited.
-- 5. DELETE: intentionally NO policy. History is never removed.
-- 6. anon (not signed in): intentionally NO policy, so they see nothing.

-- 7. Check: RLS is on and the one policy exists.
select
  c.relname as table_name,
  c.relrowsecurity as rls_enabled,
  p.policyname,
  p.cmd,
  p.roles
from pg_class c
left join pg_policies p on p.schemaname = 'public' and p.tablename = c.relname
where c.relnamespace = 'public'::regnamespace
  and c.relname = 'meeting_updates';
