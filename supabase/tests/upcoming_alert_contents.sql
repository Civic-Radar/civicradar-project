-- =============================================================================
-- Test: upcoming-meeting alert contents (SRS-402.2, Task 402.2-2)
-- Reviewed by: EG (Erick Gonzalez)
--
-- How to run: in the Supabase SQL editor, run the whole file. No account is
-- needed. A resident follows a Salem City Council meeting that has every
-- listed detail published, add_upcoming_alerts creates the upcoming-meeting
-- alert, and list_user_alerts returns it the way GET /api/alerts does.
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
  council_body INTEGER;
  m BIGINT;
  m_unmatched BIGINT;
  starts TIMESTAMPTZ := date_trunc('day', now()) + interval '3 days 19 hours';
  dana UUID := gen_random_uuid();
  r RECORD;
BEGIN
  INSERT INTO towns (name, source_account_id, meeting_time_zone)
    VALUES ('Test Contents Salem', 'test-contents-salem', 'America/New_York') RETURNING town_id INTO test_town;
  INSERT INTO governing_bodies (town_id, name) VALUES (test_town, 'City Council') RETURNING body_id INTO council_body;
  INSERT INTO auth.users (id, email) VALUES (dana, 'test-contents-dana@example.invalid');
  INSERT INTO user_accounts (user_id, email) VALUES (dana, 'test-contents-dana@example.invalid');

  -- A City Council meeting with every listed detail published, matched to the
  -- catalog body.
  INSERT INTO meetings (town_id, body_id, source_body_name, source_meeting_id, title, source_start_time, start_at,
                        location, online_link, source_url)
    VALUES (test_town, council_body, 'City Council (Regular)', 'test-contents-1', 'City Council Regular Meeting',
            to_char(starts, 'YYYY-MM-DD"T"HH24:MI:SS'), starts, 'City Hall, 93 Washington St, Salem',
            'https://us02web.zoom.us/j/81234567890', 'https://salemma.portal.civicclerk.com/event/1201/overview')
    RETURNING meeting_id INTO m;
  -- A second meeting whose body name matched no catalog body.
  INSERT INTO meetings (town_id, source_body_name, source_meeting_id, title, source_start_time, start_at)
    VALUES (test_town, 'Harbor Plan Committee', 'test-contents-2', 'Harbor Plan Committee Meeting',
            to_char(starts, 'YYYY-MM-DD"T"HH24:MI:SS'), starts)
    RETURNING meeting_id INTO m_unmatched;

  INSERT INTO user_followed_meetings (user_id, meeting_id) VALUES (dana, m), (dana, m_unmatched);
  PERFORM add_upcoming_alerts(ARRAY[m, m_unmatched]);

  -- 1. The alert carries the title, town, start time, and time zone.
  SELECT * INTO r FROM list_user_alerts(dana) WHERE meeting_id = m;
  IF r.alert_id IS NULL OR r.update_type IS NOT NULL THEN
    RAISE EXCEPTION 'CHECK FAILED: The meeting has one upcoming-meeting alert';
  END IF;
  IF r.meeting_title <> 'City Council Regular Meeting' OR r.town <> 'Test Contents Salem'
     OR r.start_at <> starts OR r.meeting_time_zone <> 'America/New_York' THEN
    RAISE EXCEPTION 'CHECK FAILED: The alert has the title, town, start time, and time zone (got %, %, %, %)',
      r.meeting_title, r.town, r.start_at, r.meeting_time_zone;
  END IF;

  -- 2. The governing body is the catalog body's name.
  IF r.governing_body IS DISTINCT FROM 'City Council' THEN
    RAISE EXCEPTION 'CHECK FAILED: The governing body is the catalog name City Council (got %)', r.governing_body;
  END IF;

  -- 3. The location, online link, and official source link come with it. The
  --    meeting id is there for the meeting details link (/meetings/<id>).
  IF r.location IS DISTINCT FROM 'City Hall, 93 Washington St, Salem'
     OR r.online_link IS DISTINCT FROM 'https://us02web.zoom.us/j/81234567890'
     OR r.source_url IS DISTINCT FROM 'https://salemma.portal.civicclerk.com/event/1201/overview'
     OR r.meeting_id <> m THEN
    RAISE EXCEPTION 'CHECK FAILED: The alert has the location, online link, source link, and meeting id (got %, %, %, %)',
      r.location, r.online_link, r.source_url, r.meeting_id;
  END IF;

  -- 4. With no matching catalog body, the governing body is the name the source sent.
  SELECT * INTO r FROM list_user_alerts(dana) WHERE meeting_id = m_unmatched;
  IF r.governing_body IS DISTINCT FROM 'Harbor Plan Committee' THEN
    RAISE EXCEPTION 'CHECK FAILED: An unmatched body uses the source''s name (got %)', r.governing_body;
  END IF;

  -- 5. Details the source left out come back empty, for the page to leave out.
  IF r.location IS NOT NULL OR r.online_link IS NOT NULL OR r.source_url IS NOT NULL THEN
    RAISE EXCEPTION 'CHECK FAILED: Missing details come back NULL (got %, %, %)', r.location, r.online_link, r.source_url;
  END IF;

  -- 6. The alert says whether the meeting is canceled now: not yet, then yes
  --    once the source cancels it, so the page can stop offering the online link.
  SELECT * INTO r FROM list_user_alerts(dana) WHERE meeting_id = m;
  IF r.is_canceled IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'CHECK FAILED: A meeting that is on says it is not canceled (got %)', r.is_canceled;
  END IF;
  UPDATE meetings SET is_canceled = true WHERE meeting_id = m;
  SELECT * INTO r FROM list_user_alerts(dana) WHERE meeting_id = m;
  IF r.is_canceled IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'CHECK FAILED: A meeting canceled after its alert says it is canceled (got %)', r.is_canceled;
  END IF;

  RAISE EXCEPTION 'ALL CHECKS PASSED (6 checks). This error rolls back the test data.';
END;
$$;
