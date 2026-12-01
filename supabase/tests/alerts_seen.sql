-- =============================================================================
-- Test: mark alerts as seen (SRS-405.6, #828)
-- Reviewed by: EG (Erick Gonzalez)
--
-- How to run: in the Supabase SQL editor, run the whole file. No account is
-- needed. Two residents each get an alert about the same meeting, then one of
-- them marks alerts as seen the way POST /api/alerts/seen does.
--
-- Result: the script always ends with an error, which makes Postgres undo every
-- row it inserted.
--   "ALL CHECKS PASSED ..." means only the resident's own alerts were marked.
--   "CHECK FAILED: ..."     names the case that went wrong.
-- Afterwards, these both return 0:
--   select count(*) from towns where source_account_id like 'test-seen-%';
--   select count(*) from auth.users where email like 'test-seen-%@example.invalid';
-- =============================================================================
DO $$
DECLARE
  test_town INTEGER;
  m BIGINT;
  ana UUID := gen_random_uuid();
  ben UUID := gen_random_uuid();
  ana_alert BIGINT;
  ben_alert BIGINT;
  n INTEGER;
BEGIN
  INSERT INTO towns (name, source_account_id, meeting_time_zone)
    VALUES ('Test Seen Town', 'test-seen-town', 'America/New_York') RETURNING town_id INTO test_town;
  INSERT INTO auth.users (id, email) VALUES
    (ana, 'test-seen-ana@example.invalid'), (ben, 'test-seen-ben@example.invalid');
  INSERT INTO user_accounts (user_id, email) VALUES
    (ana, 'test-seen-ana@example.invalid'), (ben, 'test-seen-ben@example.invalid');
  INSERT INTO meetings (town_id, source_meeting_id, title, source_start_time, start_at, location, first_retrieved_at)
    VALUES (test_town, 'test-seen-1', 'Test Seen Council', '2026-12-01T19:00:00', '2026-12-02 00:00+00', 'Town Hall',
            '2026-11-01 10:00+00') RETURNING meeting_id INTO m;

  -- Each resident gets an upcoming-meeting alert, the kind with no update.
  INSERT INTO user_alerts (user_id, meeting_id) VALUES (ana, m) RETURNING alert_id INTO ana_alert;
  INSERT INTO user_alerts (user_id, meeting_id) VALUES (ben, m) RETURNING alert_id INTO ben_alert;

  -- 1. A new alert is listed as not seen yet.
  IF (SELECT read_at FROM list_user_alerts(ana) WHERE alert_id = ana_alert) IS NOT NULL THEN
    RAISE EXCEPTION 'CHECK FAILED: A new alert is listed with no read_at';
  END IF;

  -- 2. Ana marks her alert and Ben's. Only hers is marked.
  n := mark_alerts_seen(ana, ARRAY[ana_alert, ben_alert]);
  IF n <> 1 THEN
    RAISE EXCEPTION 'CHECK FAILED: Only the resident''s own alert is marked (got %)', n;
  END IF;
  IF (SELECT read_at FROM user_alerts WHERE alert_id = ben_alert) IS NOT NULL THEN
    RAISE EXCEPTION 'CHECK FAILED: Another resident''s alert stays unseen';
  END IF;

  -- 3. The list now shows Ana's alert as seen.
  IF (SELECT read_at FROM list_user_alerts(ana) WHERE alert_id = ana_alert) IS NULL THEN
    RAISE EXCEPTION 'CHECK FAILED: A marked alert is listed with its read_at';
  END IF;

  -- 4. Marking it again changes nothing.
  n := mark_alerts_seen(ana, ARRAY[ana_alert]);
  IF n <> 0 THEN
    RAISE EXCEPTION 'CHECK FAILED: Marking a seen alert again marks nothing (got %)', n;
  END IF;

  RAISE EXCEPTION 'ALL CHECKS PASSED (4 checks). This error rolls back the test data.';
END;
$$;
