-- =============================================================================
-- Test: change alert contents (SRS-402.7, Task 402.7-2)
-- Reviewed by: EG (Erick Gonzalez)
--
-- How to run: in the Supabase SQL editor, run the whole file. No account is
-- needed. A meeting is changed the way retrieval changes it, each check ends
-- and runs process_successful_check, then the resident's alerts are read with
-- list_user_alerts, as GET /api/alerts does.
--
-- Result: the script always ends with an error, which makes Postgres undo every
-- row it inserted.
--   "ALL CHECKS PASSED ..." means change alerts carry both values.
--   "CHECK FAILED: ..."     names the case that went wrong.
-- Afterwards, these both return 0:
--   select count(*) from towns where source_account_id like 'test-contents-%';
--   select count(*) from auth.users where email like 'test-contents-%@example.invalid';
-- =============================================================================
DO $$
DECLARE
  test_town INTEGER;
  m BIGINT;
  c BIGINT;
  alice UUID := gen_random_uuid();
  r RECORD;
BEGIN
  INSERT INTO towns (name, source_account_id, meeting_time_zone)
    VALUES ('Test Contents Town', 'test-contents-town', 'America/New_York') RETURNING town_id INTO test_town;
  INSERT INTO auth.users (id, email) VALUES (alice, 'test-contents-alice@example.invalid');
  INSERT INTO user_accounts (user_id, email) VALUES (alice, 'test-contents-alice@example.invalid');

  -- The meeting is first set for Tuesday, December 1, 7:00 PM Eastern.
  INSERT INTO meetings (town_id, source_meeting_id, title, source_start_time, start_at, location, first_retrieved_at)
    VALUES (test_town, 'test-contents-1', 'Test Contents Council', '2026-12-01T19:00:00', '2026-12-02 00:00+00',
            'Town Hall', '2026-11-01 10:00+00') RETURNING meeting_id INTO m;
  INSERT INTO user_followed_meetings (user_id, meeting_id) VALUES (alice, m);
  INSERT INTO source_checks (town_id, started_at, ended_at, changes_found)
    VALUES (test_town, '2026-11-01 09:59+00', '2026-11-01 10:05+00', true) RETURNING check_id INTO c;
  PERFORM process_successful_check(c);

  -- It moves to Thursday, December 3, and loses its location.
  UPDATE meetings SET source_start_time = '2026-12-03T19:00:00', start_at = '2026-12-04 00:00+00', location = NULL
    WHERE meeting_id = m;
  INSERT INTO source_checks (town_id, started_at, ended_at, changes_found)
    VALUES (test_town, '2026-11-08 09:59+00', '2026-11-08 10:05+00', true) RETURNING check_id INTO c;
  PERFORM process_successful_check(c);

  -- 1. The change alert holds Tuesday as the previous value and Thursday as the
  -- new value (the acceptance criterion).
  SELECT * INTO r FROM list_user_alerts(alice) WHERE update_type = 'Start time changed';
  IF r.previous_value IS DISTINCT FROM '2026-12-02T00:00:00Z' OR r.new_value IS DISTINCT FROM '2026-12-04T00:00:00Z' THEN
    RAISE EXCEPTION 'CHECK FAILED: The change alert shows Tuesday then Thursday (got % then %)', r.previous_value, r.new_value;
  END IF;

  -- 2. A detail that was removed keeps its previous value, with no new value.
  SELECT * INTO r FROM list_user_alerts(alice) WHERE update_type = 'Location changed';
  IF r.previous_value IS DISTINCT FROM 'Town Hall' OR r.new_value IS NOT NULL THEN
    RAISE EXCEPTION 'CHECK FAILED: A removed location keeps its previous value (got % then %)', r.previous_value, r.new_value;
  END IF;

  RAISE EXCEPTION 'ALL CHECKS PASSED (2 checks). This error rolls back the test data.';
END;
$$;
