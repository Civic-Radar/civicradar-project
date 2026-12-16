-- SRS-408.5, SRS-408.6, SRS-408.12. Local PostgreSQL, psql -v ON_ERROR_STOP=1,
-- after schema.sql. Prints only BEGIN, CREATE FUNCTION, DO and ROLLBACK when
-- every assert holds.
begin;

-- One finished check of a town, ending at p_ended, with one collection that
-- either failed or completed.
create function pg_temp.add_check(p_town int, p_ended timestamptz, p_failed boolean) returns bigint
language sql as $$
  with c as (
    insert into source_checks(town_id, started_at, ended_at, changes_found)
    values (p_town, p_ended - interval '10 minutes', p_ended, not p_failed) returning check_id
  ), cc as (
    insert into source_check_collections(check_id, collection, result)
    select check_id, 'Meetings', case when p_failed then 'Failed' else 'Complete' end from c
  )
  select check_id from c;
$$;

do $$
declare
  resident uuid := gen_random_uuid();
  stranger uuid := gen_random_uuid();
  a int;  -- followed, checked successfully this week
  b int;  -- followed, the town whose check fails
  c int;  -- followed, last checked before this week
  d int;  -- not followed, but one of its meetings is
  e int;  -- only the stranger follows it
  meeting bigint;
  period_start timestamptz := '2026-12-13T23:00:00Z';  -- the previous Sunday 6:00 PM in New York
  scheduled timestamptz := '2026-12-20T23:00:00Z';     -- this digest, Sunday 6:00 PM in New York
begin
  insert into auth.users(id,email) values (resident,'checks@example.invalid'), (stranger,'checks-stranger@example.invalid');
  insert into user_accounts(user_id,email) values (resident,'checks@example.invalid'), (stranger,'checks-stranger@example.invalid');
  insert into towns(name,source_account_id,meeting_time_zone) values ('Check Town A','check-a','America/New_York') returning town_id into a;
  insert into towns(name,source_account_id,meeting_time_zone) values ('Check Town B','check-b','America/New_York') returning town_id into b;
  insert into towns(name,source_account_id,meeting_time_zone) values ('Check Town C','check-c','America/New_York') returning town_id into c;
  insert into towns(name,source_account_id,meeting_time_zone) values ('Check Town D','check-d','America/New_York') returning town_id into d;
  insert into towns(name,source_account_id,meeting_time_zone) values ('Check Town E','check-e','America/New_York') returning town_id into e;
  insert into user_followed_towns(user_id,town_id) values (resident,a), (resident,b), (stranger,e);

  -- A: failed last week and after this Sunday's 6:00 PM, succeeded this week.
  perform pg_temp.add_check(a, period_start - interval '1 day', true);
  perform pg_temp.add_check(a, '2026-12-15T15:00:00Z', false);
  perform pg_temp.add_check(a, scheduled + interval '1 hour', true);
  -- B: succeeded Monday, then its latest check this week (Wednesday) failed.
  perform pg_temp.add_check(b, '2026-12-14T15:00:00Z', false);
  perform pg_temp.add_check(b, '2026-12-16T15:00:00Z', true);

  -- SRS-408.6 and SRS-408.12, the acceptance criteria: B's check failed this
  -- week, so the digest is incomplete and names B (and only B).
  assert array(select town from digest_unsuccessful_check_towns(resident, period_start, scheduled)) = array['Check Town B'],
    'a followed town whose latest check this week failed is named';

  -- A check still running does not hide the failure.
  insert into source_checks(town_id, started_at) values (b, '2026-12-17T15:00:00Z');
  assert array(select town from digest_unsuccessful_check_towns(resident, period_start, scheduled)) = array['Check Town B'],
    'a running check does not hide a failed one';

  -- The latest check counts: a later successful check this week covers
  -- Wednesday's failure, so every required check succeeded (SRS-408.5).
  perform pg_temp.add_check(b, '2026-12-18T15:00:00Z', false);
  assert (select count(*) from digest_unsuccessful_check_towns(resident, period_start, scheduled)) = 0,
    'a later successful check covers an earlier failed one';

  -- The period ends at Sunday 6:00 PM: a check failing after it belongs to next week.
  perform pg_temp.add_check(b, scheduled + interval '30 minutes', true);
  assert (select count(*) from digest_unsuccessful_check_towns(resident, period_start, scheduled)) = 0,
    'a check that finished after Sunday 6:00 PM does not change this week';

  -- A followed town with no check this week is named: nothing shows it was checked.
  insert into user_followed_towns(user_id,town_id) values (resident,c);
  perform pg_temp.add_check(c, period_start - interval '1 hour', false);
  assert array(select town from digest_unsuccessful_check_towns(resident, period_start, scheduled)) = array['Check Town C'],
    'a followed town with no check this week is named';

  -- The town of a meeting followed directly is a required check too, and the
  -- towns come A to Z.
  insert into meetings(town_id,source_meeting_id,title,source_start_time,start_at,first_retrieved_at)
    values (d,'check-d1','Select Board','2026-12-22T19:00:00','2026-12-23T00:00:00Z',now()) returning meeting_id into meeting;
  insert into user_followed_meetings(user_id,meeting_id) values (resident,meeting);
  perform pg_temp.add_check(d, '2026-12-16T15:00:00Z', true);
  assert array(select town from digest_unsuccessful_check_towns(resident, period_start, scheduled)) = array['Check Town C','Check Town D'],
    'the town of a directly followed meeting is named, A to Z';

  -- Another resident's town is not named, but it is for that resident.
  perform pg_temp.add_check(e, '2026-12-16T15:00:00Z', true);
  assert not exists (select 1 from digest_unsuccessful_check_towns(resident, period_start, scheduled) where town = 'Check Town E'),
    'only the resident''s own required checks';
  assert array(select town from digest_unsuccessful_check_towns(stranger, period_start, scheduled)) = array['Check Town E'],
    'the stranger''s failed town is named in their own digest';
end;
$$;
rollback;
