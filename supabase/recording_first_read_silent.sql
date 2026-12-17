-- SRS-220.10, SRS-404.10: a town's first recording read sends no alerts.
--
-- Run once in the Supabase SQL Editor. It replaces process_successful_check with
-- the version in schema.sql; nothing else changes, and no data is touched.
--
-- Before: when recordings were turned on for a town, the first successful check
-- announced every recording it saved as "Recording published", one alert per
-- recording for each resident it was relevant to (about 750 for Brookline).
-- After: recordings are announced only once an earlier successful check of the
-- town read them (a 'Recordings' result of 'Complete'), so the first read just
-- becomes the town's baseline, like a meeting's first retrieval.
--
-- Safe to run again. The live app keeps working while and after it runs.

create or replace function public.process_successful_check (p_check_id BIGINT) RETURNS void LANGUAGE plpgsql SECURITY INVOKER
set
  search_path = pg_catalog,
  public -- Supabase: pin the search path (linter 0011)
  as $$
DECLARE
  v_town_id INTEGER;
  m RECORD;
  v_update_id BIGINT;
  v_schedule_updates BIGINT[] := '{}'; -- updates to alert as changes (SRS-402.3)
  v_recordings_read_before BOOLEAN;
BEGIN
  SELECT c.town_id INTO v_town_id
  FROM source_checks c
  WHERE c.check_id = p_check_id
    AND c.ended_at IS NOT NULL
    AND NOT EXISTS (
      SELECT 1 FROM source_check_collections cc
      WHERE cc.check_id = c.check_id AND cc.result = 'Failed'
    );

  IF NOT FOUND THEN
    RETURN;
  END IF;

  -- One run per town at a time (bug #806). A second run waits here until the
  -- first commits or rolls back; each later statement then sees what the first
  -- one saved, so nothing is announced twice. Released when the transaction
  -- ends.
  PERFORM pg_advisory_xact_lock(hashtext('process_successful_check'), v_town_id);

  -- Whether an earlier successful check of the town read its recordings. Until
  -- one has, the recordings saved now are the town's baseline and stay quiet.
  v_recordings_read_before := EXISTS (
    SELECT 1
    FROM source_checks c
    JOIN source_check_collections rc ON rc.check_id = c.check_id
    WHERE c.town_id = v_town_id
      AND c.check_id <> p_check_id
      AND c.ended_at IS NOT NULL
      AND rc.collection = 'Recordings'
      AND rc.result = 'Complete'
      AND NOT EXISTS (
        SELECT 1 FROM source_check_collections cc
        WHERE cc.check_id = c.check_id AND cc.result = 'Failed'
      )
  );

  INSERT INTO meeting_baselines (meeting_id, start_at, location, online_link, is_canceled)
  SELECT meeting_id, start_at, location, online_link, is_canceled
  FROM meetings
  WHERE town_id = v_town_id
  ON CONFLICT (meeting_id) DO NOTHING;

  FOR m IN
    SELECT mt.meeting_id, mt.start_at, mt.location, mt.online_link, mt.is_canceled,
           b.start_at AS base_start_at, b.location AS base_location,
           b.online_link AS base_online_link, b.is_canceled AS base_is_canceled
    FROM meetings mt
    JOIN meeting_baselines b ON b.meeting_id = mt.meeting_id
    WHERE mt.town_id = v_town_id
      AND (mt.start_at, mt.location, mt.online_link, mt.is_canceled)
          IS DISTINCT FROM (b.start_at, b.location, b.online_link, b.is_canceled)
    ORDER BY mt.meeting_id
    -- Lock each baseline so two runs for the same town can't both record the change.
    FOR UPDATE OF b
  LOOP
    IF m.start_at IS DISTINCT FROM m.base_start_at THEN
      INSERT INTO meeting_updates (meeting_id, update_type, previous_value, new_value)
      VALUES (
        m.meeting_id,
        'Start time changed',
        to_char(m.base_start_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
        to_char(m.start_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
      )
      RETURNING update_id INTO v_update_id;
      v_schedule_updates := v_schedule_updates || v_update_id;
    END IF;

    IF m.location IS DISTINCT FROM m.base_location THEN
      INSERT INTO meeting_updates (meeting_id, update_type, previous_value, new_value)
      VALUES (m.meeting_id, 'Location changed', m.base_location, m.location)
      RETURNING update_id INTO v_update_id;
      v_schedule_updates := v_schedule_updates || v_update_id;
    END IF;

    IF m.online_link IS DISTINCT FROM m.base_online_link THEN
      INSERT INTO meeting_updates (meeting_id, update_type, previous_value, new_value)
      VALUES (m.meeting_id, 'Online link changed', m.base_online_link, m.online_link)
      RETURNING update_id INTO v_update_id;
      v_schedule_updates := v_schedule_updates || v_update_id;
    END IF;

    IF m.is_canceled IS DISTINCT FROM m.base_is_canceled THEN
      INSERT INTO meeting_updates (meeting_id, update_type, previous_value, new_value)
      VALUES (m.meeting_id, 'Cancellation changed', m.base_is_canceled::text, m.is_canceled::text)
      RETURNING update_id INTO v_update_id;
      v_schedule_updates := v_schedule_updates || v_update_id;
    END IF;

    UPDATE meeting_baselines
    SET start_at = m.start_at,
        location = m.location,
        online_link = m.online_link,
        is_canceled = m.is_canceled,
        baselined_at = now()
    WHERE meeting_id = m.meeting_id;
  END LOOP;

  -- Alerts. Schedule changes (SRS-402.3) were collected above; they need a
  -- saved baseline, so a first retrieval has none. New material (SRS-404.3) is
  -- recorded only on meetings an earlier successful check covered, so a
  -- meeting's first retrieval stays quiet (SRS-404.10). The unique indexes on meeting_updates keep a document or recording from being
  -- announced twice, and user_alerts' unique (user_id, update_id) keeps each
  -- resident to one alert per update.
  WITH checked_before AS (
    SELECT mt.meeting_id
    FROM meetings mt
    WHERE mt.town_id = v_town_id
      AND EXISTS (
        SELECT 1
        FROM source_checks c
        WHERE c.town_id = v_town_id
          AND c.check_id <> p_check_id
          AND c.ended_at IS NOT NULL
          AND c.ended_at >= mt.first_retrieved_at
          AND NOT EXISTS (
            SELECT 1 FROM source_check_collections cc
            WHERE cc.check_id = c.check_id AND cc.result = 'Failed'
          )
      )
  ),
  new_updates AS (
    INSERT INTO meeting_updates (meeting_id, update_type, new_value, document_id, agenda_item_id, recording_id)
    SELECT d.meeting_id, 'Document published', d.title, d.document_id, NULL::BIGINT, NULL::BIGINT
    FROM documents d
    JOIN checked_before cb ON cb.meeting_id = d.meeting_id
    WHERE d.town_id = v_town_id AND d.baselined_at IS NULL
    UNION ALL
    SELECT a.meeting_id, 'Agenda item added', a.title, NULL, a.agenda_item_id, NULL
    FROM agenda_items a
    JOIN checked_before cb ON cb.meeting_id = a.meeting_id
    WHERE a.baselined_at IS NULL AND a.removed_at IS NULL
    UNION ALL
    SELECT r.meeting_id, 'Recording published', r.recording_url, NULL, NULL, r.recording_id
    FROM meeting_recordings r
    JOIN checked_before cb ON cb.meeting_id = r.meeting_id
    WHERE r.baselined_at IS NULL AND v_recordings_read_before
    ON CONFLICT DO NOTHING
    RETURNING update_id, meeting_id
  ),
  alertable AS (
    SELECT update_id, meeting_id FROM new_updates
    UNION ALL
    SELECT su.update_id, su.meeting_id
    FROM meeting_updates su
    WHERE su.update_id = ANY (v_schedule_updates)
  )
  INSERT INTO user_alerts (user_id, meeting_id, update_id)
  SELECT rr.user_id, nu.meeting_id, nu.update_id
  FROM alertable nu
  JOIN relevant_residents(ARRAY(SELECT meeting_id FROM alertable)) rr ON rr.meeting_id = nu.meeting_id
  ON CONFLICT DO NOTHING;

  -- Upcoming-meeting alerts (SRS-402.1), after the change alerts above so a
  -- meeting that just got one isn't announced twice. A new follow is picked
  -- up here at the town's next check.
  PERFORM add_upcoming_alerts(ARRAY(SELECT meeting_id FROM meetings WHERE town_id = v_town_id));

  -- Material saved during an unsuccessful check stays NULL until a later
  -- successful check includes it.
  UPDATE documents
  SET baselined_at = now()
  WHERE town_id = v_town_id AND baselined_at IS NULL;

  UPDATE agenda_items a
  SET baselined_at = now()
  FROM meetings mt
  WHERE mt.meeting_id = a.meeting_id AND mt.town_id = v_town_id AND a.baselined_at IS NULL;

  UPDATE meeting_recordings r
  SET baselined_at = now()
  FROM meetings mt
  WHERE mt.meeting_id = r.meeting_id AND mt.town_id = v_town_id AND r.baselined_at IS NULL;
END;
$$;

-- Supabase: only retrieval (service role) may run it, never the anon key.
revoke all on function public.process_successful_check (BIGINT) from public, anon, authenticated;

grant execute on function public.process_successful_check (BIGINT) to service_role;
