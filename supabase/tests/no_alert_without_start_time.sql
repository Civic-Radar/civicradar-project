-- =============================================================================
-- Test: no upcoming-meeting alert without a start time (SRS-402.4, Task 402.4-1)
-- Reviewed by: EG (Erick Gonzalez)
--
-- How to run: in the Supabase SQL editor, run the whole file. No account is
-- needed. Meetings relevant to two residents are evaluated every way an
-- upcoming-meeting alert can be created: a successful check, tagging the
-- meeting, and add_upcoming_alerts on its own. Each meeting with no local
-- start time has a twin that is the same except for having one, so the twin's
-- alert shows the missing start time is the only thing that stops it.
--
-- Result: the script always ends with an error, which makes Postgres undo every
-- row it inserted.
--   "ALL CHECKS PASSED ..." means no meeting without a start time got an alert.
--   "CHECK FAILED: ..."     names the case that went wrong.
-- Afterwards, these both return 0:
--   select count(*) from towns where source_account_id like 'test-notime-%';
--   select count(*) from auth.users where email like 'test-notime-%@example.invalid';
-- =============================================================================
DO $$
DECLARE
  test_town INTEGER;
  housing INTEGER;
  untimed BIGINT;      -- relevant, the source gave no start time
  unparsed BIGINT;     -- relevant, the source sent "TBD", which can't be read as a time
  timed BIGINT;        -- the twin: relevant, starts in three days
  untimed_tag BIGINT;  -- no start time, tagged only after the check
  timed_tag BIGINT;    -- its twin: starts in three days, tagged only after the check
  c BIGINT;
  ana UUID := gen_random_uuid();  -- follows the meetings directly
  ben UUID := gen_random_uuid();  -- follows the town and Housing
  n INTEGER;
BEGIN
  INSERT INTO towns (name, source_account_id, meeting_time_zone)
    VALUES ('Test No Time Town', 'test-notime-town', 'America/New_York') RETURNING town_id INTO test_town;
  INSERT INTO topics (name) VALUES ('Test No Time Housing') RETURNING topic_id INTO housing;
  INSERT INTO auth.users (id, email) VALUES
    (ana, 'test-notime-ana@example.invalid'), (ben, 'test-notime-ben@example.invalid');
  INSERT INTO user_accounts (user_id, email) VALUES
    (ana, 'test-notime-ana@example.invalid'), (ben, 'test-notime-ben@example.invalid');

  INSERT INTO meetings (town_id, source_meeting_id, title, source_start_time, start_at)
    VALUES (test_town, 'test-notime-1', 'Test Untimed Council', NULL, NULL) RETURNING meeting_id INTO untimed;
  INSERT INTO meetings (town_id, source_meeting_id, title, source_start_time, start_at)
    VALUES (test_town, 'test-notime-2', 'Test TBD Council', 'TBD', NULL) RETURNING meeting_id INTO unparsed;
  INSERT INTO meetings (town_id, source_meeting_id, title, source_start_time, start_at)
    VALUES (test_town, 'test-notime-3', 'Test Timed Council', 'in three days', now() + interval '3 days')
    RETURNING meeting_id INTO timed;
  INSERT INTO meetings (town_id, source_meeting_id, title, source_start_time, start_at)
    VALUES (test_town, 'test-notime-4', 'Test Untimed Board', NULL, NULL) RETURNING meeting_id INTO untimed_tag;
  INSERT INTO meetings (town_id, source_meeting_id, title, source_start_time, start_at)
    VALUES (test_town, 'test-notime-5', 'Test Timed Board', 'in three days', now() + interval '3 days')
    RETURNING meeting_id INTO timed_tag;
  INSERT INTO meeting_topics (meeting_id, topic_id, evidence_text)
    SELECT m, housing, 'Housing plan' FROM unnest(ARRAY[untimed, unparsed, timed]) AS m;

  INSERT INTO user_followed_meetings (user_id, meeting_id) VALUES (ana, untimed), (ana, unparsed), (ana, timed);
  INSERT INTO user_followed_towns (user_id, town_id) VALUES (ben, test_town);
  INSERT INTO user_followed_topics (user_id, topic_id) VALUES (ben, housing);

  -- A successful check evaluates the town's meetings.
  INSERT INTO source_checks (town_id, started_at, ended_at, changes_found)
    VALUES (test_town, now() - interval '1 minute', now(), true) RETURNING check_id INTO c;
  PERFORM process_successful_check(c);

  -- 1. The meeting with no start time gets no upcoming-meeting alert, for the
  --    resident who follows it directly or the one who matches it by town and
  --    topic (the acceptance criterion).
  SELECT count(*) INTO n FROM user_alerts WHERE meeting_id = untimed;
  IF n <> 0 THEN
    RAISE EXCEPTION 'CHECK FAILED: A meeting with no start time gets no alert after a check (got %)', n;
  END IF;

  -- 2. Neither does a meeting whose start time the source sent but no one can
  --    read ("TBD"): it has no local start time either.
  SELECT count(*) INTO n FROM user_alerts WHERE meeting_id = unparsed;
  IF n <> 0 THEN
    RAISE EXCEPTION 'CHECK FAILED: A meeting whose start time can''t be read gets no alert (got %)', n;
  END IF;

  -- 3. Its twin with a start time gets one alert for each resident, so the
  --    missing start time is the only thing that held the others back.
  SELECT count(*) INTO n FROM user_alerts WHERE meeting_id = timed AND update_id IS NULL AND user_id IN (ana, ben);
  IF n <> 2 THEN
    RAISE EXCEPTION 'CHECK FAILED: The twin with a start time gets an alert for Ana and Ben (got %)', n;
  END IF;

  -- 4. Tagging a meeting with no start time after the check gives Ben (town and
  --    Housing) no alert; tagging its timed twin gives him one right away.
  IF NOT replace_meeting_topics(untimed_tag, jsonb_build_array(jsonb_build_object('topic_id', housing, 'evidence_text', 'Housing plan')), '[]'::jsonb)
     OR NOT replace_meeting_topics(timed_tag, jsonb_build_array(jsonb_build_object('topic_id', housing, 'evidence_text', 'Housing plan')), '[]'::jsonb) THEN
    RAISE EXCEPTION 'CHECK FAILED: replace_meeting_topics saved the tags';
  END IF;
  IF EXISTS (SELECT 1 FROM user_alerts WHERE meeting_id = untimed_tag) THEN
    RAISE EXCEPTION 'CHECK FAILED: Tagging a meeting with no start time gives no alert';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM user_alerts WHERE meeting_id = timed_tag AND user_id = ben AND update_id IS NULL) THEN
    RAISE EXCEPTION 'CHECK FAILED: Tagging its timed twin gives Ben an alert';
  END IF;

  -- 5. Asking add_upcoming_alerts for the untimed meetings directly, and
  --    running another check, still adds nothing.
  PERFORM add_upcoming_alerts(ARRAY[untimed, unparsed, untimed_tag]);
  INSERT INTO source_checks (town_id, started_at, ended_at, changes_found)
    VALUES (test_town, now(), now(), false) RETURNING check_id INTO c;
  PERFORM process_successful_check(c);
  SELECT count(*) INTO n FROM user_alerts WHERE meeting_id IN (untimed, unparsed, untimed_tag);
  IF n <> 0 THEN
    RAISE EXCEPTION 'CHECK FAILED: Evaluating alerts again adds none for meetings with no start time (got %)', n;
  END IF;

  -- 6. The Alerts page's list has none of them either.
  SELECT count(*) INTO n FROM list_user_alerts(ana) WHERE meeting_id IN (untimed, unparsed);
  IF n <> 0 THEN
    RAISE EXCEPTION 'CHECK FAILED: Ana''s alert list has no alert for a meeting with no start time (got %)', n;
  END IF;

  RAISE EXCEPTION 'ALL CHECKS PASSED (6 checks). This error rolls back the test data.';
END;
$$;
