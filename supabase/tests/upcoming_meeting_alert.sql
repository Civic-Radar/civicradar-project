-- =============================================================================
-- Test: upcoming meeting alert (SRS-402.1, Task 402.1-2)
-- Reviewed by: EG (Erick Gonzalez)
--
-- How to run: in the Supabase SQL editor, run the whole file. No account is
-- needed. Meetings are saved the way retrieval saves them, then each check ends
-- and runs process_successful_check, as lib/retrieval/runTownRetrieval.ts does.
-- Start times are set from the real clock (now() plus or minus days), because
-- "upcoming" means the start time has not passed yet.
--
-- Result: the script always ends with an error, which makes Postgres undo every
-- row it inserted.
--   "ALL CHECKS PASSED ..." means the upcoming-meeting alerts behaved in every case.
--   "CHECK FAILED: ..."     names the case that went wrong.
-- Afterwards, these both return 0:
--   select count(*) from towns where source_account_id like 'test-upcoming-%';
--   select count(*) from auth.users where email like 'test-upcoming-%@example.invalid';
-- =============================================================================
DO $$
DECLARE
  test_town INTEGER;
  housing INTEGER;
  parks INTEGER;
  thursday BIGINT;   -- relevant, starts in three days
  past BIGINT;       -- relevant, already started
  no_time BIGINT;    -- relevant, no start time
  canceled BIGINT;   -- relevant, starts in three days but canceled
  untagged BIGINT;   -- starts in three days, tagged only after the check
  c BIGINT;
  alice UUID := gen_random_uuid();  -- follows the Thursday meeting directly
  bob UUID := gen_random_uuid();    -- follows the town and Housing (the meetings' tag)
  carol UUID := gen_random_uuid();  -- follows the town and Parks (not the meetings' tag)
  dave UUID := gen_random_uuid();   -- follows the town and Housing only after the first check
  r RECORD;
  a RECORD;
  n INTEGER;
BEGIN
  INSERT INTO towns (name, source_account_id, meeting_time_zone)
    VALUES ('Test Upcoming Town', 'test-upcoming-town', 'America/New_York') RETURNING town_id INTO test_town;
  INSERT INTO topics (name) VALUES ('Test Upcoming Housing') RETURNING topic_id INTO housing;
  INSERT INTO topics (name) VALUES ('Test Upcoming Parks') RETURNING topic_id INTO parks;

  INSERT INTO auth.users (id, email) VALUES
    (alice, 'test-upcoming-alice@example.invalid'), (bob, 'test-upcoming-bob@example.invalid'),
    (carol, 'test-upcoming-carol@example.invalid'), (dave, 'test-upcoming-dave@example.invalid');
  INSERT INTO user_accounts (user_id, email) VALUES
    (alice, 'test-upcoming-alice@example.invalid'), (bob, 'test-upcoming-bob@example.invalid'),
    (carol, 'test-upcoming-carol@example.invalid'), (dave, 'test-upcoming-dave@example.invalid');

  INSERT INTO meetings (town_id, source_meeting_id, title, source_start_time, start_at)
    VALUES (test_town, 'test-upcoming-1', 'Test Upcoming Council', 'in three days', now() + interval '3 days')
    RETURNING meeting_id INTO thursday;
  INSERT INTO meetings (town_id, source_meeting_id, title, source_start_time, start_at)
    VALUES (test_town, 'test-upcoming-2', 'Test Past Council', 'yesterday', now() - interval '1 day')
    RETURNING meeting_id INTO past;
  INSERT INTO meetings (town_id, source_meeting_id, title, source_start_time, start_at)
    VALUES (test_town, 'test-upcoming-3', 'Test No Time Council', NULL, NULL)
    RETURNING meeting_id INTO no_time;
  INSERT INTO meetings (town_id, source_meeting_id, title, source_start_time, start_at, is_canceled)
    VALUES (test_town, 'test-upcoming-4', 'Test Canceled Council', 'in three days', now() + interval '3 days', true)
    RETURNING meeting_id INTO canceled;
  INSERT INTO meetings (town_id, source_meeting_id, title, source_start_time, start_at)
    VALUES (test_town, 'test-upcoming-5', 'Test Untagged Council', 'in three days', now() + interval '3 days')
    RETURNING meeting_id INTO untagged;
  INSERT INTO meeting_topics (meeting_id, topic_id, evidence_text)
    SELECT m, housing, 'Housing plan' FROM unnest(ARRAY[thursday, past, no_time, canceled]) AS m;

  INSERT INTO user_followed_meetings (user_id, meeting_id)
    VALUES (alice, thursday), (alice, past), (alice, no_time), (alice, canceled);
  INSERT INTO user_followed_towns (user_id, town_id) VALUES (bob, test_town), (carol, test_town);
  INSERT INTO user_followed_topics (user_id, topic_id) VALUES (bob, housing), (carol, parks);

  -- Monday: the check that first finds the meetings.
  INSERT INTO source_checks (town_id, started_at, ended_at, changes_found)
    VALUES (test_town, now() - interval '1 minute', now(), true) RETURNING check_id INTO c;
  PERFORM process_successful_check(c);

  -- 1. Alice (follows the meeting) and Bob (town and Housing) each get one
  -- upcoming-meeting alert for the Thursday meeting (the first acceptance criterion).
  FOR r IN SELECT u.who, u.id FROM (VALUES ('Alice', alice), ('Bob', bob)) AS u(who, id) LOOP
    SELECT count(*) INTO n FROM user_alerts
    WHERE user_id = r.id AND meeting_id = thursday AND update_id IS NULL;
    IF n <> 1 THEN
      RAISE EXCEPTION 'CHECK FAILED: % gets one upcoming-meeting alert for the Thursday meeting (got %)', r.who, n;
    END IF;
  END LOOP;

  -- 2. Carol follows the town but not the meetings' topic, so she gets nothing.
  IF EXISTS (SELECT 1 FROM user_alerts WHERE user_id = carol) THEN
    RAISE EXCEPTION 'CHECK FAILED: Carol, who the meetings are not relevant to, gets no alert';
  END IF;

  -- 3. No upcoming-meeting alert for a meeting that already started (the second
  -- acceptance criterion), has no start time (SRS-402.4), or is canceled.
  SELECT count(*) INTO n FROM user_alerts WHERE meeting_id IN (past, no_time, canceled);
  IF n <> 0 THEN
    RAISE EXCEPTION 'CHECK FAILED: No alert for a past, untimed, or canceled meeting (got %)', n;
  END IF;

  -- 4. The Alerts page reads it as an alert with no update for the Thursday meeting.
  SELECT * INTO a FROM list_user_alerts(alice) WHERE meeting_id = thursday;
  IF NOT FOUND OR a.update_type IS NOT NULL OR a.meeting_title IS DISTINCT FROM 'Test Upcoming Council'
     OR a.detected_at IS NULL THEN
    RAISE EXCEPTION 'CHECK FAILED: list_user_alerts returns the upcoming-meeting alert (got %)', a;
  END IF;

  -- Dave follows the town and Housing after that check; Alice unfollows the
  -- meeting and follows it again.
  INSERT INTO user_followed_towns (user_id, town_id) VALUES (dave, test_town);
  INSERT INTO user_followed_topics (user_id, topic_id) VALUES (dave, housing);
  DELETE FROM user_followed_meetings WHERE user_id = alice AND meeting_id = thursday;
  INSERT INTO user_followed_meetings (user_id, meeting_id) VALUES (alice, thursday);

  INSERT INTO source_checks (town_id, started_at, ended_at, changes_found)
    VALUES (test_town, now(), now(), false) RETURNING check_id INTO c;
  PERFORM process_successful_check(c);

  -- 5. The meeting first became relevant to Dave now, so he gets one alert too.
  SELECT count(*) INTO n FROM user_alerts WHERE user_id = dave AND meeting_id = thursday AND update_id IS NULL;
  IF n <> 1 THEN
    RAISE EXCEPTION 'CHECK FAILED: Dave, who followed after the first check, gets one alert (got %)', n;
  END IF;

  -- 6. Alice and Bob still have exactly one each: the later check, and Alice
  -- following again, add nothing.
  SELECT count(*) INTO n FROM user_alerts WHERE user_id IN (alice, bob) AND meeting_id = thursday;
  IF n <> 2 THEN
    RAISE EXCEPTION 'CHECK FAILED: A later check adds no second upcoming alert (got % for Alice and Bob)', n;
  END IF;

  -- 7. Topic tagging tags the untagged meeting Housing after the checks: Bob
  -- and Dave (town and Housing) get their upcoming alert right away, without
  -- waiting for the next check.
  IF NOT replace_meeting_topics(untagged, jsonb_build_array(jsonb_build_object('topic_id', housing, 'evidence_text', 'Housing plan')), '[]'::jsonb) THEN
    RAISE EXCEPTION 'CHECK FAILED: replace_meeting_topics saved the tag';
  END IF;
  SELECT count(*) INTO n FROM user_alerts WHERE meeting_id = untagged AND update_id IS NULL AND user_id IN (bob, dave);
  IF n <> 2 OR EXISTS (SELECT 1 FROM user_alerts WHERE meeting_id = untagged AND user_id IN (alice, carol)) THEN
    RAISE EXCEPTION 'CHECK FAILED: Tagging gives Bob and Dave an upcoming alert and no one else (got % for Bob and Dave)', n;
  END IF;

  -- The canceled meeting is un-canceled; the next check finds the change.
  UPDATE meetings SET is_canceled = false WHERE meeting_id = canceled;
  INSERT INTO source_checks (town_id, started_at, ended_at, changes_found)
    VALUES (test_town, now(), now(), true) RETURNING check_id INTO c;
  PERFORM process_successful_check(c);

  -- 8. Alice, Bob, and Dave each get the cancellation change alert and no
  -- upcoming alert: the meeting was already relevant to them, so one card.
  SELECT count(*) INTO n FROM user_alerts WHERE meeting_id = canceled AND update_id IS NOT NULL;
  IF n <> 3 THEN
    RAISE EXCEPTION 'CHECK FAILED: The un-canceled meeting gets three change alerts (got %)', n;
  END IF;
  IF EXISTS (SELECT 1 FROM user_alerts WHERE meeting_id = canceled AND update_id IS NULL) THEN
    RAISE EXCEPTION 'CHECK FAILED: The un-canceled meeting gets no upcoming alert on top of its change alert';
  END IF;

  -- 9. A later check still adds none.
  INSERT INTO source_checks (town_id, started_at, ended_at, changes_found)
    VALUES (test_town, now(), now(), false) RETURNING check_id INTO c;
  PERFORM process_successful_check(c);
  IF EXISTS (SELECT 1 FROM user_alerts WHERE meeting_id = canceled AND update_id IS NULL) THEN
    RAISE EXCEPTION 'CHECK FAILED: A later check adds no upcoming alert for the un-canceled meeting';
  END IF;

  RAISE EXCEPTION 'ALL CHECKS PASSED (9 checks). This error rolls back the test data.';
END;
$$;
