-- =============================================================================
-- Test: a town's first recording read sends no alerts (SRS-220.10, SRS-404.10)
--
-- How to run: in the Supabase SQL editor, run the whole file. No account is
-- needed. Rows are saved the way retrieval saves them: each check records its
-- collection results, ends, then runs process_successful_check, as
-- lib/retrieval/runTownRetrieval.ts does.
--
-- Result: the script always ends with an error, which makes Postgres undo every
-- row it inserted.
--   "ALL CHECKS PASSED ..." means the first read stayed quiet and later
--                           recordings were announced.
--   "CHECK FAILED: ..."     names the case that went wrong.
-- Afterwards, these both return 0:
--   select count(*) from towns where source_account_id like 'test-firstrec-%';
--   select count(*) from auth.users where email like 'test-firstrec-%@example.invalid';
-- =============================================================================
DO $$
DECLARE
  test_town INTEGER;
  m BIGINT;
  c BIGINT;
  rec_later BIGINT;
  alice UUID := gen_random_uuid();  -- follows the meeting directly
  n INTEGER;
BEGIN
  INSERT INTO towns (name, source_account_id, meeting_time_zone)
    VALUES ('Test FirstRec Town', 'test-firstrec-town', 'America/New_York') RETURNING town_id INTO test_town;
  INSERT INTO auth.users (id, email) VALUES (alice, 'test-firstrec-alice@example.invalid');
  INSERT INTO user_accounts (user_id, email) VALUES (alice, 'test-firstrec-alice@example.invalid');

  -- Checks 1 and 2: recordings are not turned on for the town yet.
  INSERT INTO meetings (town_id, source_meeting_id, title, first_retrieved_at)
    VALUES (test_town, 'test-firstrec-1', 'Test FirstRec Council', '2026-11-01 10:00+00') RETURNING meeting_id INTO m;
  INSERT INTO user_followed_meetings (user_id, meeting_id) VALUES (alice, m);

  INSERT INTO source_checks (town_id, started_at, ended_at, changes_found)
    VALUES (test_town, '2026-11-01 09:59+00', '2026-11-01 10:05+00', true) RETURNING check_id INTO c;
  INSERT INTO source_check_collections (check_id, collection, result) VALUES (c, 'Meetings', 'Complete'), (c, 'Recordings', 'Unsupported');
  PERFORM process_successful_check(c);

  INSERT INTO source_checks (town_id, started_at, ended_at, changes_found)
    VALUES (test_town, '2026-11-08 09:59+00', '2026-11-08 10:05+00', false) RETURNING check_id INTO c;
  INSERT INTO source_check_collections (check_id, collection, result) VALUES (c, 'Meetings', 'Complete'), (c, 'Recordings', 'Unsupported');
  PERFORM process_successful_check(c);

  -- A failed check read recordings but failed elsewhere: it is not a recording baseline.
  INSERT INTO source_checks (town_id, started_at, ended_at, changes_found)
    VALUES (test_town, '2026-11-12 09:59+00', '2026-11-12 10:05+00', false) RETURNING check_id INTO c;
  INSERT INTO source_check_collections (check_id, collection, result) VALUES (c, 'Meetings', 'Failed'), (c, 'Recordings', 'Complete');

  -- Check 3: recordings are turned on, and the first read finds two existing recordings.
  INSERT INTO meeting_recordings (meeting_id, recording_url)
    VALUES (m, 'https://example.org/test-firstrec-old-1'), (m, 'https://example.org/test-firstrec-old-2');
  INSERT INTO source_checks (town_id, started_at, ended_at, changes_found)
    VALUES (test_town, '2026-11-15 09:59+00', '2026-11-15 10:05+00', true) RETURNING check_id INTO c;
  INSERT INTO source_check_collections (check_id, collection, result) VALUES (c, 'Meetings', 'Complete'), (c, 'Recordings', 'Complete');
  PERFORM process_successful_check(c);

  -- 1. The first read records no update and sends no alert.
  IF EXISTS (SELECT 1 FROM meeting_updates WHERE meeting_id = m AND update_type = 'Recording published')
     OR EXISTS (SELECT 1 FROM user_alerts WHERE user_id = alice AND meeting_id = m AND update_id IS NOT NULL) THEN
    RAISE EXCEPTION 'CHECK FAILED: A town''s first recording read is quiet (got % updates, % alerts)',
      (SELECT count(*) FROM meeting_updates WHERE meeting_id = m), (SELECT count(*) FROM user_alerts WHERE user_id = alice AND update_id IS NOT NULL);
  END IF;

  -- 2. The recordings from the first read join the baseline.
  IF (SELECT count(*) FROM meeting_recordings WHERE meeting_id = m AND baselined_at IS NOT NULL) <> 2 THEN
    RAISE EXCEPTION 'CHECK FAILED: The first read''s recordings join the baseline';
  END IF;

  -- Check 4: a new recording is published after the first read.
  INSERT INTO meeting_recordings (meeting_id, recording_url)
    VALUES (m, 'https://example.org/test-firstrec-new') RETURNING recording_id INTO rec_later;
  INSERT INTO source_checks (town_id, started_at, ended_at, changes_found)
    VALUES (test_town, '2026-11-22 09:59+00', '2026-11-22 10:05+00', true) RETURNING check_id INTO c;
  INSERT INTO source_check_collections (check_id, collection, result) VALUES (c, 'Meetings', 'Complete'), (c, 'Recordings', 'Complete');
  PERFORM process_successful_check(c);

  -- 3. A recording published after the first read gets one update and one alert.
  SELECT count(*) INTO n FROM meeting_updates
    WHERE meeting_id = m AND update_type = 'Recording published' AND recording_id = rec_later;
  IF n <> 1 OR (SELECT count(*) FROM meeting_updates WHERE meeting_id = m AND update_type = 'Recording published') <> 1 THEN
    RAISE EXCEPTION 'CHECK FAILED: Only the later recording is announced (got % for it, % in all)',
      n, (SELECT count(*) FROM meeting_updates WHERE meeting_id = m AND update_type = 'Recording published');
  END IF;
  IF (SELECT count(*) FROM user_alerts ua JOIN meeting_updates mu ON mu.update_id = ua.update_id
      WHERE ua.user_id = alice AND mu.recording_id = rec_later) <> 1 THEN
    RAISE EXCEPTION 'CHECK FAILED: Alice gets one alert for the later recording';
  END IF;

  RAISE EXCEPTION 'ALL CHECKS PASSED (3 checks). This error rolls back the test data.';
END;
$$;
