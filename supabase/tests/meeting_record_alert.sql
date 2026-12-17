-- =============================================================================
-- Test: meeting record alert (SRS-403.1, Task 403.1-2)
-- Reviewed by: EG (Erick Gonzalez)
--
-- How to run: in the Supabase SQL editor, run the whole file. No account is
-- needed. Minutes and a recording are saved the way retrieval saves them for a
-- meeting that already happened, then each check ends and runs
-- process_successful_check, as lib/retrieval/runTownRetrieval.ts does. The
-- Alerts page reads the result through list_user_alerts, and lib/alerts.ts
-- names a minutes or recording alert found after the start "Minutes available"
-- or "Recording available".
--
-- Result: the script always ends with an error, which makes Postgres undo every
-- row it inserted.
--   "ALL CHECKS PASSED ..." means the meeting-record alerts behaved in every case.
--   "CHECK FAILED: ..."     names the case that went wrong.
-- Afterwards, these both return 0:
--   select count(*) from towns where source_account_id like 'test-record-%';
--   select count(*) from auth.users where email like 'test-record-%@example.invalid';
-- =============================================================================
DO $$
DECLARE
  test_town INTEGER;
  housing INTEGER;
  parks INTEGER;
  m BIGINT;
  c BIGINT;
  minutes_doc BIGINT;
  alice UUID := gen_random_uuid();  -- follows the meeting directly
  bob UUID := gen_random_uuid();    -- follows the town and Housing (the meeting's tag)
  carol UUID := gen_random_uuid();  -- follows the town and Parks (not the meeting's tag)
  n INTEGER;
  a RECORD;
  r RECORD;
BEGIN
  INSERT INTO towns (name, source_account_id, meeting_time_zone)
    VALUES ('Test Record Town', 'test-record-town', 'America/New_York') RETURNING town_id INTO test_town;
  INSERT INTO topics (name) VALUES ('Test Record Housing') RETURNING topic_id INTO housing;
  INSERT INTO topics (name) VALUES ('Test Record Parks') RETURNING topic_id INTO parks;

  INSERT INTO auth.users (id, email) VALUES
    (alice, 'test-record-alice@example.invalid'), (bob, 'test-record-bob@example.invalid'),
    (carol, 'test-record-carol@example.invalid');
  INSERT INTO user_accounts (user_id, email) VALUES
    (alice, 'test-record-alice@example.invalid'), (bob, 'test-record-bob@example.invalid'),
    (carol, 'test-record-carol@example.invalid');

  -- A meeting on Tuesday, October 6, 7:00 PM Eastern, first retrieved the week
  -- before with its agenda.
  INSERT INTO meetings (town_id, source_meeting_id, title, source_start_time, start_at, first_retrieved_at)
    VALUES (test_town, 'test-record-1', 'Test Record Council', '2026-10-06T19:00:00', '2026-10-06 23:00+00',
            '2026-10-01 10:00+00') RETURNING meeting_id INTO m;
  INSERT INTO meeting_topics (meeting_id, topic_id, evidence_text) VALUES (m, housing, 'Housing plan');
  INSERT INTO documents (meeting_id, town_id, source_file_id, title, document_type, source_url, storage_path,
                         mime_type, file_size_bytes, file_sha256)
    VALUES (m, test_town, 'test-record-agenda', 'Council Agenda', 'Agenda', 'https://example.org/test-record-agenda',
            'test-record/agenda.pdf', 'application/pdf', 1, repeat('a', 64));
  INSERT INTO user_followed_meetings (user_id, meeting_id) VALUES (alice, m);
  INSERT INTO user_followed_towns (user_id, town_id) VALUES (bob, test_town), (carol, test_town);
  INSERT INTO user_followed_topics (user_id, topic_id) VALUES (bob, housing), (carol, parks);

  INSERT INTO source_checks (town_id, started_at, ended_at, changes_found)
    VALUES (test_town, '2026-10-01 09:59+00', '2026-10-01 10:05+00', true) RETURNING check_id INTO c;
  -- The town's recordings were read in this first check (SRS-220.10): later
  -- recordings are announced, but none existed yet.
  INSERT INTO source_check_collections (check_id, collection, result) VALUES (c, 'Recordings', 'Complete');
  PERFORM process_successful_check(c);

  -- The check after the meeting finds no minutes yet.
  INSERT INTO source_checks (town_id, started_at, ended_at, changes_found)
    VALUES (test_town, '2026-10-08 09:59+00', '2026-10-08 10:05+00', false) RETURNING check_id INTO c;
  PERFORM process_successful_check(c);

  -- 1. No alerts so far: the agenda came with the first retrieval and no
  -- minutes have been published.
  IF EXISTS (SELECT 1 FROM user_alerts WHERE meeting_id = m) THEN
    RAISE EXCEPTION 'CHECK FAILED: No alert before the minutes are published';
  END IF;

  -- The next check finds the minutes.
  INSERT INTO documents (meeting_id, town_id, source_file_id, title, document_type, source_url, storage_path,
                         mime_type, file_size_bytes, file_sha256)
    VALUES (m, test_town, 'test-record-minutes', 'Council Minutes October 6', 'Minutes',
            'https://example.org/test-record-minutes', 'test-record/minutes.pdf', 'application/pdf', 1, repeat('b', 64))
    RETURNING document_id INTO minutes_doc;
  INSERT INTO source_checks (town_id, started_at, ended_at, changes_found)
    VALUES (test_town, '2026-10-20 09:59+00', '2026-10-20 10:05+00', true) RETURNING check_id INTO c;
  PERFORM process_successful_check(c);

  -- 2. Alice (follows the meeting) and Bob (town and Housing) each get one alert
  -- for the minutes (the first acceptance criterion).
  FOR r IN SELECT u.who, u.id FROM (VALUES ('Alice', alice), ('Bob', bob)) AS u(who, id) LOOP
    SELECT count(*) INTO n
    FROM user_alerts ua JOIN meeting_updates mu ON mu.update_id = ua.update_id
    WHERE ua.user_id = r.id AND ua.meeting_id = m AND mu.document_id = minutes_doc;
    IF n <> 1 THEN
      RAISE EXCEPTION 'CHECK FAILED: % gets one alert for the new minutes (got %)', r.who, n;
    END IF;
  END LOOP;

  -- 3. Carol follows the town but not the meeting's topic, so she gets nothing.
  IF EXISTS (SELECT 1 FROM user_alerts WHERE user_id = carol) THEN
    RAISE EXCEPTION 'CHECK FAILED: Carol, who the meeting is not relevant to, gets no alert';
  END IF;

  -- 4. The alert the Alerts page reads identifies the minutes: material type
  -- Minutes and the file's title. Whether it was found after the start is
  -- decided in lib/alerts.ts (meetingRecordHeadline) and unit-tested there,
  -- because detected_at here is the real clock, not the check dates above.
  SELECT * INTO a FROM list_user_alerts(alice) WHERE meeting_id = m;
  IF a.material_type IS DISTINCT FROM 'Minutes' OR a.new_value IS DISTINCT FROM 'Council Minutes October 6' THEN
    RAISE EXCEPTION 'CHECK FAILED: The alert identifies the new minutes (got type %, title %)',
      a.material_type, a.new_value;
  END IF;

  -- 5. A later check that finds the same minutes file adds no alert (the second
  -- acceptance criterion). Retrieval skips a file it already has, so nothing
  -- new is saved.
  INSERT INTO source_checks (town_id, started_at, ended_at, changes_found)
    VALUES (test_town, '2026-10-27 09:59+00', '2026-10-27 10:05+00', false) RETURNING check_id INTO c;
  PERFORM process_successful_check(c);
  SELECT count(*) INTO n FROM user_alerts WHERE meeting_id = m;
  IF n <> 2 THEN
    RAISE EXCEPTION 'CHECK FAILED: The same minutes file found again adds no alert (got % alerts in all)', n;
  END IF;

  -- 6. A recording found later is a meeting record too, and the list names it
  -- as one; a packet keeps its own document type.
  INSERT INTO meeting_recordings (meeting_id, recording_url) VALUES (m, 'https://example.org/test-record-video');
  INSERT INTO documents (meeting_id, town_id, source_file_id, title, document_type, source_url, storage_path,
                         mime_type, file_size_bytes, file_sha256)
    VALUES (m, test_town, 'test-record-packet', 'Late Packet', 'Packet', 'https://example.org/test-record-packet',
            'test-record/packet.pdf', 'application/pdf', 1, repeat('c', 64));
  INSERT INTO source_checks (town_id, started_at, ended_at, changes_found)
    VALUES (test_town, '2026-11-03 09:59+00', '2026-11-03 10:05+00', true) RETURNING check_id INTO c;
  PERFORM process_successful_check(c);
  SELECT count(*) INTO n FROM list_user_alerts(alice)
    WHERE meeting_id = m AND (
      (update_type = 'Recording published' AND material_type = 'Recording' AND new_value = 'https://example.org/test-record-video')
      OR (update_type = 'Document published' AND material_type = 'Packet' AND new_value = 'Late Packet'));
  IF n <> 2 THEN
    RAISE EXCEPTION 'CHECK FAILED: The recording is named Recording and the packet keeps type Packet (got % matching)', n;
  END IF;

  RAISE EXCEPTION 'ALL CHECKS PASSED (6 checks). This error rolls back the test data.';
END;
$$;
