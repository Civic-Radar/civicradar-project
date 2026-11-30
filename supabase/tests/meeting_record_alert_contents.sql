-- =============================================================================
-- Test: meeting record alert contents (SRS-403.2, Task 403.2-2)
-- Reviewed by: EG (Erick Gonzalez)
--
-- How to run: in the Supabase SQL editor, run the whole file. No account is
-- needed. A minutes PDF is saved for a meeting that already happened while its
-- summary is still Pending, the check ends and runs process_successful_check,
-- and list_user_alerts returns what the Alerts page shows. lib/alerts.ts turns
-- the town's CivicClerk account and the file id into the PDF link and is
-- unit-tested in __tests__/lib/alerts.test.ts.
--
-- Result: the script always ends with an error, which makes Postgres undo every
-- row it inserted.
--   "ALL CHECKS PASSED ..." means the alert carries every listed detail.
--   "CHECK FAILED: ..."     names the detail that went wrong.
-- Afterwards, these both return 0:
--   select count(*) from towns where source_account_id like 'test-contents-%';
--   select count(*) from auth.users where email like 'test-contents-%@example.invalid';
-- =============================================================================
DO $$
DECLARE
  test_town INTEGER;
  m BIGINT;
  c BIGINT;
  alice UUID := gen_random_uuid();  -- follows the meeting directly
  a RECORD;
  n INTEGER;
BEGIN
  INSERT INTO towns (name, source_account_id, meeting_time_zone)
    VALUES ('Test Contents Town', 'test-contents-town', 'America/New_York') RETURNING town_id INTO test_town;
  INSERT INTO auth.users (id, email) VALUES (alice, 'test-contents-alice@example.invalid');
  INSERT INTO user_accounts (user_id, email) VALUES (alice, 'test-contents-alice@example.invalid');

  -- A Salem-style City Council meeting on Tuesday, October 6, 7:00 PM Eastern.
  INSERT INTO meetings (town_id, source_meeting_id, title, source_start_time, start_at, first_retrieved_at)
    VALUES (test_town, 'test-contents-1', 'Test Contents City Council', '2026-10-06T19:00:00', '2026-10-06 23:00+00',
            '2026-10-01 10:00+00') RETURNING meeting_id INTO m;
  INSERT INTO user_followed_meetings (user_id, meeting_id) VALUES (alice, m);
  INSERT INTO source_checks (town_id, started_at, ended_at, changes_found)
    VALUES (test_town, '2026-10-01 09:59+00', '2026-10-01 10:05+00', true) RETURNING check_id INTO c;
  PERFORM process_successful_check(c);

  -- The minutes PDF arrives; retrieval saves it with summary status Pending
  -- (the default until summarizing finishes).
  INSERT INTO documents (meeting_id, town_id, source_file_id, title, document_type, source_url, storage_path,
                         mime_type, file_size_bytes, file_sha256)
    VALUES (m, test_town, 'test-contents-file-77', 'City Council Minutes October 6', 'Minutes',
            'https://example.org/test-contents/event', 'test-contents/minutes.pdf', 'application/pdf', 1, repeat('a', 64));
  INSERT INTO source_checks (town_id, started_at, ended_at, changes_found)
    VALUES (test_town, '2026-10-20 09:59+00', '2026-10-20 10:05+00', true) RETURNING check_id INTO c;
  PERFORM process_successful_check(c);

  SELECT count(*) INTO n FROM list_user_alerts(alice) WHERE meeting_id = m;
  IF n <> 1 THEN
    RAISE EXCEPTION 'CHECK FAILED: Alice has one alert for the minutes (got %)', n;
  END IF;
  SELECT * INTO a FROM list_user_alerts(alice) WHERE meeting_id = m;

  -- 1. Meeting title and meeting details link (the page builds the link from meeting_id).
  IF a.meeting_title IS DISTINCT FROM 'Test Contents City Council' OR a.meeting_id IS DISTINCT FROM m THEN
    RAISE EXCEPTION 'CHECK FAILED: The alert names the meeting and its id (got %, %)', a.meeting_title, a.meeting_id;
  END IF;

  -- 2. Meeting date: the start time and the town's time zone.
  IF a.start_at IS DISTINCT FROM '2026-10-06 23:00+00'::timestamptz OR a.meeting_time_zone IS DISTINCT FROM 'America/New_York' THEN
    RAISE EXCEPTION 'CHECK FAILED: The alert has the meeting''s start and time zone (got %, %)', a.start_at, a.meeting_time_zone;
  END IF;

  -- 3. Material title and material type Minutes.
  IF a.new_value IS DISTINCT FROM 'City Council Minutes October 6' OR a.material_type IS DISTINCT FROM 'Minutes' THEN
    RAISE EXCEPTION 'CHECK FAILED: The alert has the material title and type Minutes (got %, %)', a.new_value, a.material_type;
  END IF;

  -- 4. Summary status Pending (the acceptance criterion's case).
  IF a.summary_status IS DISTINCT FROM 'Pending' THEN
    RAISE EXCEPTION 'CHECK FAILED: The alert has summary status Pending (got %)', a.summary_status;
  END IF;

  -- 5. What the official PDF link is built from: the town's CivicClerk account and the file id.
  IF a.source_account_id IS DISTINCT FROM 'test-contents-town' OR a.source_file_id IS DISTINCT FROM 'test-contents-file-77' THEN
    RAISE EXCEPTION 'CHECK FAILED: The alert has the CivicClerk account and file id for the PDF link (got %, %)',
      a.source_account_id, a.source_file_id;
  END IF;

  -- 6. The summary status is read live: once summarizing finishes, the same alert shows Complete.
  UPDATE documents SET summary_status = 'Complete', summary_text = 'Summary', summary_generated_at = now()
    WHERE town_id = test_town AND source_file_id = 'test-contents-file-77';
  IF (SELECT summary_status FROM list_user_alerts(alice) WHERE meeting_id = m) IS DISTINCT FROM 'Complete' THEN
    RAISE EXCEPTION 'CHECK FAILED: The alert shows the document''s current summary status';
  END IF;

  RAISE EXCEPTION 'ALL CHECKS PASSED (6 checks). This error rolls back the test data.';
END;
$$;
