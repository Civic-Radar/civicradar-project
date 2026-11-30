-- =============================================================================
-- Test: schedule change alert (SRS-402.3, Task 402.3-2)
-- Reviewed by: EG (Erick Gonzalez)
--
-- How to run: in the Supabase SQL editor, run the whole file. No account is
-- needed. A meeting is changed the way retrieval changes it, then each check
-- ends and runs process_successful_check, as lib/retrieval/runTownRetrieval.ts
-- does.
--
-- Result: the script always ends with an error, which makes Postgres undo every
-- row it inserted.
--   "ALL CHECKS PASSED ..." means the change alerts behaved in every case.
--   "CHECK FAILED: ..."     names the case that went wrong.
-- Afterwards, these both return 0:
--   select count(*) from towns where source_account_id like 'test-change-%';
--   select count(*) from auth.users where email like 'test-change-%@example.invalid';
-- =============================================================================
DO $$
DECLARE
  test_town INTEGER;
  other_town INTEGER;
  housing INTEGER;
  parks INTEGER;
  m BIGINT;
  c BIGINT;
  alice UUID := gen_random_uuid();  -- follows the meeting directly
  bob UUID := gen_random_uuid();    -- follows the town and Housing (the meeting's tag)
  carol UUID := gen_random_uuid();  -- follows the town and Parks (not the meeting's tag)
  dave UUID := gen_random_uuid();   -- follows Housing but another town
  erin UUID := gen_random_uuid();   -- follows the meeting directly AND the town and Housing
  n INTEGER;
  r RECORD;
BEGIN
  INSERT INTO towns (name, source_account_id, meeting_time_zone)
    VALUES ('Test Change Town', 'test-change-town', 'America/New_York') RETURNING town_id INTO test_town;
  INSERT INTO towns (name, source_account_id, meeting_time_zone)
    VALUES ('Test Change Other', 'test-change-other', 'America/New_York') RETURNING town_id INTO other_town;
  INSERT INTO topics (name) VALUES ('Test Change Housing') RETURNING topic_id INTO housing;
  INSERT INTO topics (name) VALUES ('Test Change Parks') RETURNING topic_id INTO parks;

  INSERT INTO auth.users (id, email) VALUES
    (alice, 'test-change-alice@example.invalid'), (bob, 'test-change-bob@example.invalid'),
    (carol, 'test-change-carol@example.invalid'), (dave, 'test-change-dave@example.invalid'),
    (erin, 'test-change-erin@example.invalid');
  INSERT INTO user_accounts (user_id, email) VALUES
    (alice, 'test-change-alice@example.invalid'), (bob, 'test-change-bob@example.invalid'),
    (carol, 'test-change-carol@example.invalid'), (dave, 'test-change-dave@example.invalid'),
    (erin, 'test-change-erin@example.invalid');

  -- The meeting is first set for Tuesday, December 1, 7:00 PM Eastern.
  INSERT INTO meetings (town_id, source_meeting_id, title, source_start_time, start_at, location, first_retrieved_at)
    VALUES (test_town, 'test-change-1', 'Test Change Council', '2026-12-01T19:00:00', '2026-12-02 00:00+00', 'Town Hall',
            '2026-11-01 10:00+00') RETURNING meeting_id INTO m;
  INSERT INTO meeting_topics (meeting_id, topic_id, evidence_text) VALUES (m, housing, 'Housing plan');
  INSERT INTO user_followed_meetings (user_id, meeting_id) VALUES (alice, m), (erin, m);
  INSERT INTO user_followed_towns (user_id, town_id) VALUES (bob, test_town), (carol, test_town), (erin, test_town), (dave, other_town);
  INSERT INTO user_followed_topics (user_id, topic_id) VALUES (bob, housing), (carol, parks), (dave, housing), (erin, housing);

  INSERT INTO source_checks (town_id, started_at, ended_at, changes_found)
    VALUES (test_town, '2026-11-01 09:59+00', '2026-11-01 10:05+00', true) RETURNING check_id INTO c;
  PERFORM process_successful_check(c);

  -- 1. The first retrieval has nothing to compare against, so no alert.
  IF EXISTS (SELECT 1 FROM user_alerts WHERE meeting_id = m AND update_id IS NOT NULL) THEN
    RAISE EXCEPTION 'CHECK FAILED: The first retrieval creates no change alert';
  END IF;

  -- The meeting moves to Thursday, December 3, 7:00 PM Eastern.
  UPDATE meetings SET source_start_time = '2026-12-03T19:00:00', start_at = '2026-12-04 00:00+00' WHERE meeting_id = m;
  INSERT INTO source_checks (town_id, started_at, ended_at, changes_found)
    VALUES (test_town, '2026-11-08 09:59+00', '2026-11-08 10:05+00', true) RETURNING check_id INTO c;
  PERFORM process_successful_check(c);

  -- 2. Each relevant resident gets exactly one change alert (the acceptance
  -- criterion): Alice (follows the meeting), Bob (town + Housing), Erin (both
  -- ways, still once).
  FOR r IN SELECT u.who, u.id FROM (VALUES ('Alice', alice), ('Bob', bob), ('Erin', erin)) AS u(who, id) LOOP
    SELECT count(*) INTO n
    FROM user_alerts ua JOIN meeting_updates mu ON mu.update_id = ua.update_id
    WHERE ua.user_id = r.id AND ua.meeting_id = m AND mu.update_type = 'Start time changed';
    IF n <> 1 THEN
      RAISE EXCEPTION 'CHECK FAILED: % gets one change alert for the move to Thursday (got %)', r.who, n;
    END IF;
  END LOOP;

  -- 3. Carol (a topic the meeting doesn't have) and Dave (another town) get nothing.
  IF EXISTS (SELECT 1 FROM user_alerts WHERE user_id IN (carol, dave)) THEN
    RAISE EXCEPTION 'CHECK FAILED: Carol and Dave get no change alerts';
  END IF;

  -- 4. The next check with nothing changed adds nothing.
  INSERT INTO source_checks (town_id, started_at, ended_at, changes_found)
    VALUES (test_town, '2026-11-15 09:59+00', '2026-11-15 10:05+00', false) RETURNING check_id INTO c;
  PERFORM process_successful_check(c);
  SELECT count(*) INTO n FROM user_alerts WHERE meeting_id = m AND update_id IS NOT NULL;
  IF n <> 3 THEN
    RAISE EXCEPTION 'CHECK FAILED: A check with nothing changed adds no alert (got % alerts in all)', n;
  END IF;

  -- 5. A location change, an online link change, and a cancellation each alert
  -- the same three residents.
  UPDATE meetings SET location = 'Library', online_link = 'https://example.org/test-change-join', is_canceled = true
    WHERE meeting_id = m;
  INSERT INTO source_checks (town_id, started_at, ended_at, changes_found)
    VALUES (test_town, '2026-11-22 09:59+00', '2026-11-22 10:05+00', true) RETURNING check_id INTO c;
  PERFORM process_successful_check(c);
  FOR r IN SELECT u.kind FROM (VALUES ('Location changed'), ('Online link changed'), ('Cancellation changed')) AS u(kind) LOOP
    SELECT count(*) INTO n
    FROM user_alerts ua JOIN meeting_updates mu ON mu.update_id = ua.update_id
    WHERE ua.meeting_id = m AND mu.update_type = r.kind AND ua.user_id IN (alice, bob, erin);
    IF n <> 3 THEN
      RAISE EXCEPTION 'CHECK FAILED: "%" alerts the three relevant residents once each (got %)', r.kind, n;
    END IF;
  END LOOP;

  -- 6. A failed check creates no change alert; the next successful one does.
  UPDATE meetings SET location = 'Senior Center' WHERE meeting_id = m;
  INSERT INTO source_checks (town_id, started_at, ended_at, changes_found)
    VALUES (test_town, '2026-11-23 09:59+00', '2026-11-23 10:05+00', false) RETURNING check_id INTO c;
  INSERT INTO source_check_collections (check_id, collection, result) VALUES (c, 'Meetings', 'Failed');
  PERFORM process_successful_check(c);
  SELECT count(*) INTO n FROM user_alerts WHERE meeting_id = m AND update_id IS NOT NULL;
  IF n <> 12 THEN
    RAISE EXCEPTION 'CHECK FAILED: A failed check creates no change alert (got % alerts in all)', n;
  END IF;
  INSERT INTO source_checks (town_id, started_at, ended_at, changes_found)
    VALUES (test_town, '2026-11-24 09:59+00', '2026-11-24 10:05+00', true) RETURNING check_id INTO c;
  PERFORM process_successful_check(c);
  SELECT count(*) INTO n FROM user_alerts WHERE meeting_id = m AND update_id IS NOT NULL;
  IF n <> 15 THEN
    RAISE EXCEPTION 'CHECK FAILED: The next successful check alerts the change (got % alerts in all)', n;
  END IF;

  RAISE EXCEPTION 'ALL CHECKS PASSED (6 checks). This error rolls back the test data.';
END;
$$;
