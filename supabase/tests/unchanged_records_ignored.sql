-- =============================================================================
-- Test: unchanged records ignored (SRS-405.3, Task 405.3-1)
-- Reviewed by: EG (Erick Gonzalez)
--
-- How to run: in the Supabase SQL editor, run the whole file. No account is
-- needed. Meetings and agenda items are saved again the way retrieval saves
-- them (lib/retrieval/saveMeetings.ts and saveAgendaItems.ts upsert every
-- listed row), then each check ends and runs process_successful_check, as
-- lib/retrieval/runTownRetrieval.ts does.
--
-- Result: the script always ends with an error, which makes Postgres undo every
-- row it inserted.
--   "ALL CHECKS PASSED ..." means unchanged values created no update record.
--   "CHECK FAILED: ..."     names the case that went wrong.
-- Afterwards, these both return 0:
--   select count(*) from towns where source_account_id like 'test-same-%';
--   select count(*) from auth.users where email like 'test-same-%@example.invalid';
-- =============================================================================
DO $$
DECLARE
  test_town INTEGER;
  m BIGINT;        -- has every monitored value
  m_empty BIGINT;  -- has no start time, location, or online link
  c BIGINT;
  alice UUID := gen_random_uuid();  -- follows both meetings directly
  n INTEGER;
BEGIN
  INSERT INTO towns (name, source_account_id, meeting_time_zone)
    VALUES ('Test Same Town', 'test-same-town', 'America/New_York') RETURNING town_id INTO test_town;
  INSERT INTO auth.users (id, email) VALUES (alice, 'test-same-alice@example.invalid');
  INSERT INTO user_accounts (user_id, email) VALUES (alice, 'test-same-alice@example.invalid');

  -- The first check saves a meeting set for Tuesday, December 1, 7:00 PM
  -- Eastern at Town Hall with an online link, a meeting the source gave no
  -- start time, location, or link, an agenda item, and a document.
  INSERT INTO meetings (town_id, source_meeting_id, title, source_start_time, start_at, location, online_link,
                        source_url, first_retrieved_at)
    VALUES (test_town, 'test-same-1', 'Test Same Council', '2026-12-01T19:00:00', '2026-12-02 00:00+00', 'Town Hall',
            'https://example.org/test-same-join', 'https://example.org/test-same/event/1?ts=100', '2026-11-01 10:00+00')
    RETURNING meeting_id INTO m;
  INSERT INTO meetings (town_id, source_meeting_id, title, source_url, first_retrieved_at)
    VALUES (test_town, 'test-same-2', 'Test Same Board', 'https://example.org/test-same/event/2?ts=100', '2026-11-01 10:00+00')
    RETURNING meeting_id INTO m_empty;
  INSERT INTO agenda_items (meeting_id, source_item_id, sort_order, title, item_text)
    VALUES (m, 'test-same-item', 0, 'Budget review', 'Review the budget');
  INSERT INTO documents (meeting_id, town_id, source_file_id, title, document_type, source_url, storage_path,
                         mime_type, file_size_bytes, file_sha256, retrieved_at)
    VALUES (m, test_town, 'test-same-file', 'Council Agenda', 'Agenda', 'https://example.org/test-same/file/1?token=abc',
            'test-same/file-1.pdf', 'application/pdf', 1, repeat('a', 64), '2026-11-01 10:01+00');
  INSERT INTO user_followed_meetings (user_id, meeting_id) VALUES (alice, m), (alice, m_empty);

  INSERT INTO source_checks (town_id, started_at, ended_at, changes_found)
    VALUES (test_town, '2026-11-01 09:59+00', '2026-11-01 10:05+00', true) RETURNING check_id INTO c;
  PERFORM process_successful_check(c);

  -- 1. The first check sets the baseline and records nothing.
  IF EXISTS (SELECT 1 FROM meeting_updates WHERE meeting_id IN (m, m_empty)) THEN
    RAISE EXCEPTION 'CHECK FAILED: The first check records no update';
  END IF;

  -- A week later the source returns the same values. Retrieval saves both
  -- meetings and the agenda item again; only the retrieval time and the
  -- link parameters are new.
  INSERT INTO meetings (town_id, source_meeting_id, title, source_start_time, start_at, location, online_link, source_url)
    VALUES (test_town, 'test-same-1', 'Test Same Council', '2026-12-01T19:00:00', '2026-12-02 00:00+00', 'Town Hall',
            'https://example.org/test-same-join', 'https://example.org/test-same/event/1?ts=200'),
           (test_town, 'test-same-2', 'Test Same Board', NULL, NULL, NULL, NULL,
            'https://example.org/test-same/event/2?ts=200')
    ON CONFLICT (town_id, source_meeting_id) DO UPDATE
      SET title = EXCLUDED.title, source_start_time = EXCLUDED.source_start_time, start_at = EXCLUDED.start_at,
          location = EXCLUDED.location, online_link = EXCLUDED.online_link, source_url = EXCLUDED.source_url,
          unlisted_at = NULL;
  INSERT INTO agenda_items (meeting_id, source_item_id, sort_order, title, item_text)
    VALUES (m, 'test-same-item', 0, 'Budget review', 'Review the budget')
    ON CONFLICT (meeting_id, source_item_id) DO UPDATE
      SET sort_order = EXCLUDED.sort_order, title = EXCLUDED.title, item_text = EXCLUDED.item_text;
  -- Retrieval skips a file it already has (lib/retrieval/retrieveDocuments.ts),
  -- so its row never changes. This goes further and gives the saved row a new
  -- download-link parameter and retrieval time.
  UPDATE documents SET source_url = 'https://example.org/test-same/file/1?token=xyz', retrieved_at = '2026-11-08 10:01+00'
    WHERE town_id = test_town AND source_file_id = 'test-same-file';

  INSERT INTO source_checks (town_id, started_at, ended_at, changes_found)
    VALUES (test_town, '2026-11-08 09:59+00', '2026-11-08 10:05+00', false) RETURNING check_id INTO c;
  PERFORM process_successful_check(c);

  -- 2. The meeting with every value set gets no update record (the acceptance
  -- criterion).
  SELECT count(*) INTO n FROM meeting_updates WHERE meeting_id = m;
  IF n <> 0 THEN
    RAISE EXCEPTION 'CHECK FAILED: Same values with a new retrieval time and link parameters create no update record (got %: %)',
      n, (SELECT string_agg(update_type, ', ') FROM meeting_updates WHERE meeting_id = m);
  END IF;

  -- 3. Empty stays empty: a start time, location, and online link that were
  -- missing before and are still missing are not a change.
  SELECT count(*) INTO n FROM meeting_updates WHERE meeting_id = m_empty;
  IF n <> 0 THEN
    RAISE EXCEPTION 'CHECK FAILED: Values missing both times create no update record (got %: %)',
      n, (SELECT string_agg(update_type, ', ') FROM meeting_updates WHERE meeting_id = m_empty);
  END IF;

  -- 4. With no update record there is nothing to alert.
  IF EXISTS (SELECT 1 FROM user_alerts WHERE user_id = alice AND update_id IS NOT NULL) THEN
    RAISE EXCEPTION 'CHECK FAILED: An unchanged check creates no alert';
  END IF;

  -- 5. A real change is still caught: the next check finds the meeting moved to
  -- the Library, and that one value gets one update record.
  UPDATE meetings SET location = 'Library' WHERE meeting_id = m;
  INSERT INTO source_checks (town_id, started_at, ended_at, changes_found)
    VALUES (test_town, '2026-11-15 09:59+00', '2026-11-15 10:05+00', true) RETURNING check_id INTO c;
  PERFORM process_successful_check(c);
  SELECT count(*) INTO n FROM meeting_updates
    WHERE meeting_id = m AND update_type = 'Location changed' AND previous_value = 'Town Hall' AND new_value = 'Library';
  IF n <> 1 OR (SELECT count(*) FROM meeting_updates WHERE meeting_id IN (m, m_empty)) <> 1 THEN
    RAISE EXCEPTION 'CHECK FAILED: A real location change still gets exactly one update record (got % matching, % in all)',
      n, (SELECT count(*) FROM meeting_updates WHERE meeting_id IN (m, m_empty));
  END IF;

  -- 6. The saved baseline moved to the Library, so the next check returning the
  -- Library again records nothing new.
  INSERT INTO source_checks (town_id, started_at, ended_at, changes_found)
    VALUES (test_town, '2026-11-22 09:59+00', '2026-11-22 10:05+00', false) RETURNING check_id INTO c;
  PERFORM process_successful_check(c);
  IF (SELECT count(*) FROM meeting_updates WHERE meeting_id IN (m, m_empty)) <> 1 THEN
    RAISE EXCEPTION 'CHECK FAILED: After a change, the same values again create no update record (got % in all)',
      (SELECT count(*) FROM meeting_updates WHERE meeting_id IN (m, m_empty));
  END IF;

  RAISE EXCEPTION 'ALL CHECKS PASSED (6 checks). This error rolls back the test data.';
END;
$$;
