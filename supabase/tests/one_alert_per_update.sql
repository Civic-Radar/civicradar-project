-- =============================================================================
-- Test: one in-app alert per update (SRS-405.1, Task 405.1-1)
-- Reviewed by: EG (Erick Gonzalez)
--
-- How to run: in the Supabase SQL editor, run the whole file. No account is
-- needed. A meeting gets a new agenda item and a new start time the way
-- retrieval saves them, then each check ends and runs process_successful_check,
-- as lib/retrieval/runTownRetrieval.ts does.
--
-- Result: the script always ends with an error, which makes Postgres undo every
-- row it inserted.
--   "ALL CHECKS PASSED ..." means each resident got one alert per update.
--   "CHECK FAILED: ..."     names the case that went wrong.
-- Afterwards, these both return 0:
--   select count(*) from towns where source_account_id like 'test-once-%';
--   select count(*) from auth.users where email like 'test-once-%@example.invalid';
-- =============================================================================
DO $$
DECLARE
  test_town INTEGER;
  housing INTEGER;
  parks INTEGER;
  m BIGINT;
  c BIGINT;
  item_new BIGINT;
  erin UUID := gen_random_uuid();   -- follows the meeting directly AND the town, Housing, and Parks
  alice UUID := gen_random_uuid();  -- follows the meeting directly
  bob UUID := gen_random_uuid();    -- follows the town and Housing
  n INTEGER;
  total INTEGER;
  refused BOOLEAN := false;
  r RECORD;
BEGIN
  INSERT INTO towns (name, source_account_id, meeting_time_zone)
    VALUES ('Test Once Town', 'test-once-town', 'America/New_York') RETURNING town_id INTO test_town;
  INSERT INTO topics (name) VALUES ('Test Once Housing') RETURNING topic_id INTO housing;
  INSERT INTO topics (name) VALUES ('Test Once Parks') RETURNING topic_id INTO parks;

  INSERT INTO auth.users (id, email) VALUES
    (erin, 'test-once-erin@example.invalid'), (alice, 'test-once-alice@example.invalid'),
    (bob, 'test-once-bob@example.invalid');
  INSERT INTO user_accounts (user_id, email) VALUES
    (erin, 'test-once-erin@example.invalid'), (alice, 'test-once-alice@example.invalid'),
    (bob, 'test-once-bob@example.invalid');

  -- The meeting is set for Tuesday, December 1, 7:00 PM Eastern and is tagged
  -- with both topics, so Erin matches it three ways: directly, through Housing,
  -- and through Parks.
  INSERT INTO meetings (town_id, source_meeting_id, title, source_start_time, start_at, location, first_retrieved_at)
    VALUES (test_town, 'test-once-1', 'Test Once Council', '2026-12-01T19:00:00', '2026-12-02 00:00+00', 'Town Hall',
            '2026-11-01 10:00+00') RETURNING meeting_id INTO m;
  INSERT INTO meeting_topics (meeting_id, topic_id, evidence_text) VALUES (m, housing, 'Housing plan'), (m, parks, 'Park budget');
  INSERT INTO user_followed_meetings (user_id, meeting_id) VALUES (erin, m), (alice, m);
  INSERT INTO user_followed_towns (user_id, town_id) VALUES (erin, test_town), (bob, test_town);
  INSERT INTO user_followed_topics (user_id, topic_id) VALUES (erin, housing), (erin, parks), (bob, housing);

  INSERT INTO source_checks (town_id, started_at, ended_at, changes_found)
    VALUES (test_town, '2026-11-01 09:59+00', '2026-11-01 10:05+00', true) RETURNING check_id INTO c;
  PERFORM process_successful_check(c);

  -- 1. The first retrieval sets the baseline and alerts no one.
  IF EXISTS (SELECT 1 FROM user_alerts WHERE meeting_id = m AND update_id IS NOT NULL) THEN
    RAISE EXCEPTION 'CHECK FAILED: The first retrieval creates no alert';
  END IF;

  -- The next check finds a new agenda item and the meeting moved to Thursday,
  -- December 3: two updates.
  INSERT INTO agenda_items (meeting_id, source_item_id, sort_order, title)
    VALUES (m, 'test-once-item', 0, 'Housing and parks plan') RETURNING agenda_item_id INTO item_new;
  UPDATE meetings SET source_start_time = '2026-12-03T19:00:00', start_at = '2026-12-04 00:00+00' WHERE meeting_id = m;
  INSERT INTO source_checks (town_id, started_at, ended_at, changes_found)
    VALUES (test_town, '2026-11-08 09:59+00', '2026-11-08 10:05+00', true) RETURNING check_id INTO c;
  PERFORM process_successful_check(c);

  IF (SELECT count(*) FROM meeting_updates WHERE meeting_id = m) <> 2 THEN
    RAISE EXCEPTION 'CHECK FAILED: The check records two updates, the agenda item and the start time (got %)',
      (SELECT count(*) FROM meeting_updates WHERE meeting_id = m);
  END IF;

  -- 2. Erin qualifies three ways but has exactly one alert for each update
  -- (the acceptance criterion).
  FOR r IN SELECT mu.update_id, mu.update_type FROM meeting_updates mu WHERE mu.meeting_id = m LOOP
    SELECT count(*) INTO n FROM user_alerts WHERE user_id = erin AND update_id = r.update_id;
    IF n <> 1 THEN
      RAISE EXCEPTION 'CHECK FAILED: Erin, who follows the meeting and matches it by town and topic, has one "%" alert (got %)',
        r.update_type, n;
    END IF;
  END LOOP;

  -- 3. Alice (directly only) and Bob (town and Housing only) also get one alert
  -- per update, so keeping Erin to one doesn't drop anyone else.
  FOR r IN
    SELECT u.who, u.id, mu.update_id, mu.update_type
    FROM (VALUES ('Alice', alice), ('Bob', bob)) AS u(who, id)
    CROSS JOIN meeting_updates mu
    WHERE mu.meeting_id = m
  LOOP
    SELECT count(*) INTO n FROM user_alerts WHERE user_id = r.id AND update_id = r.update_id;
    IF n <> 1 THEN
      RAISE EXCEPTION 'CHECK FAILED: % has one "%" alert (got %)', r.who, r.update_type, n;
    END IF;
  END LOOP;
  SELECT count(*) INTO total FROM user_alerts WHERE meeting_id = m AND update_id IS NOT NULL;
  IF total <> 6 THEN
    RAISE EXCEPTION 'CHECK FAILED: Three residents and two updates give six alerts in all (got %)', total;
  END IF;

  -- 4. Running the same check again adds no second alert.
  PERFORM process_successful_check(c);
  IF (SELECT count(*) FROM user_alerts WHERE meeting_id = m AND update_id IS NOT NULL) <> total THEN
    RAISE EXCEPTION 'CHECK FAILED: Running the same check again adds no alert (got % alerts in all)',
      (SELECT count(*) FROM user_alerts WHERE meeting_id = m AND update_id IS NOT NULL);
  END IF;

  -- 5. The database itself refuses a second alert for the same resident and
  -- update, whatever code tries to add it.
  BEGIN
    INSERT INTO user_alerts (user_id, meeting_id, update_id)
      SELECT erin, m, update_id FROM meeting_updates WHERE meeting_id = m AND agenda_item_id = item_new;
  EXCEPTION WHEN unique_violation THEN
    refused := true;
  END;
  IF NOT refused THEN
    RAISE EXCEPTION 'CHECK FAILED: A second alert for the same resident and update is refused';
  END IF;

  RAISE EXCEPTION 'ALL CHECKS PASSED (5 checks). This error rolls back the test data.';
END;
$$;
