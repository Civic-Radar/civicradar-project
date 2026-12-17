-- =============================================================================
-- Test: organization shared follows count as followed (SRS-108.2, Task 108.2-3)
-- Reviewed by: KJ (Kailun Ju)
--
-- How to run: in the Supabase SQL editor, run supabase/shared_follows_applied.sql
-- first, then run this whole file. No account is needed. An organization shares
-- a town and a topic; a member who follows nothing personally is checked against
-- the same functions the dashboard, the data-freshness notice and the alerts use.
--
-- Result: the script always ends with an error, which makes Postgres undo every
-- row it inserted.
--   "ALL CHECKS PASSED ..." means shared follows counted as followed every time.
--   "CHECK FAILED: ..."     names the case that went wrong.
-- Afterwards, these all return 0:
--   select count(*) from towns where source_account_id like 'test-shared-%';
--   select count(*) from organizations where name = 'Test Shared News';
--   select count(*) from auth.users where email like 'test-shared-%@example.invalid';
-- =============================================================================
DO $$
DECLARE
  org INTEGER;
  member UUID := gen_random_uuid();
  outsider UUID := gen_random_uuid();
  salem INTEGER; peabody INTEGER; old_town INTEGER;
  housing INTEGER; parking INTEGER;
  m_salem_housing BIGINT;   -- shared town, shared topic: relevant
  m_salem_parking BIGINT;   -- shared town, topic nobody follows: not relevant
  m_peabody_housing BIGINT; -- town not shared, shared topic: relevant only once Peabody is followed
  m_old_housing BIGINT;     -- shared town that was removed: never relevant
  test_towns INTEGER[];
  matched BIGINT[];
  reasons JSONB;
  n INTEGER;
BEGIN
  INSERT INTO auth.users (id, email) VALUES
    (member, 'test-shared-member@example.invalid'), (outsider, 'test-shared-outsider@example.invalid');
  INSERT INTO user_accounts (user_id, email) VALUES
    (member, 'test-shared-member@example.invalid'), (outsider, 'test-shared-outsider@example.invalid');

  INSERT INTO towns (name, source_account_id, meeting_time_zone)
    VALUES ('Test Shared Salem', 'test-shared-salem', 'America/New_York') RETURNING town_id INTO salem;
  INSERT INTO towns (name, source_account_id, meeting_time_zone)
    VALUES ('Test Shared Peabody', 'test-shared-peabody', 'America/New_York') RETURNING town_id INTO peabody;
  INSERT INTO towns (name, source_account_id, meeting_time_zone)
    VALUES ('Test Shared Old Town', 'test-shared-old', 'America/New_York') RETURNING town_id INTO old_town;
  test_towns := ARRAY[salem, peabody, old_town];
  INSERT INTO topics (name) VALUES ('Test Shared Housing') RETURNING topic_id INTO housing;
  INSERT INTO topics (name) VALUES ('Test Shared Parking') RETURNING topic_id INTO parking;

  INSERT INTO meetings (town_id, source_meeting_id, title, source_start_time)
    VALUES (salem, 'test-shared-1', 'Test Shared Salem Council', '12/10/2026 7:00 PM') RETURNING meeting_id INTO m_salem_housing;
  INSERT INTO meetings (town_id, source_meeting_id, title, source_start_time)
    VALUES (salem, 'test-shared-2', 'Test Shared Salem Traffic', '12/11/2026 7:00 PM') RETURNING meeting_id INTO m_salem_parking;
  INSERT INTO meetings (town_id, source_meeting_id, title, source_start_time)
    VALUES (peabody, 'test-shared-3', 'Test Shared Peabody Council', '12/12/2026 7:00 PM') RETURNING meeting_id INTO m_peabody_housing;
  INSERT INTO meetings (town_id, source_meeting_id, title, source_start_time)
    VALUES (old_town, 'test-shared-4', 'Test Shared Old Town Council', '12/13/2026 7:00 PM') RETURNING meeting_id INTO m_old_housing;
  INSERT INTO meeting_topics (meeting_id, topic_id, evidence_text) VALUES
    (m_salem_housing, housing, 'Affordable housing at 10 Main St.'),
    (m_salem_parking, parking, 'Parking rules on Derby St.'),
    (m_peabody_housing, housing, 'New apartments on Lowell St.'),
    (m_old_housing, housing, 'Housing plan.');

  -- The organization shares Salem, the removed Old Town, and Housing. The member
  -- follows nothing personally; the outsider is in no organization.
  INSERT INTO organizations (name) VALUES ('Test Shared News') RETURNING organization_id INTO org;
  INSERT INTO organization_members (organization_id, user_id, permission_level) VALUES (org, member, 'Member');
  INSERT INTO organization_followed_towns (organization_id, town_id) VALUES (org, salem), (org, old_town);
  INSERT INTO organization_followed_topics (organization_id, topic_id) VALUES (org, housing);
  UPDATE towns SET removed_at = now() WHERE town_id = old_town;

  -- 1. Acceptance criterion: the organization shares Salem and Housing and the
  --    member follows nothing personally; Salem meetings tagged Housing are relevant.
  SELECT array_agg(meeting_id ORDER BY meeting_id) INTO matched
    FROM match_meetings_for_user(member) WHERE town_id = ANY (test_towns);
  IF matched IS DISTINCT FROM ARRAY[m_salem_housing] THEN
    RAISE EXCEPTION 'CHECK FAILED: A member who follows nothing gets the Salem meeting tagged Housing through the organization, and only that one (got %)', matched;
  END IF;

  -- 2. The dashboard shows why: the town and the Housing tag with its agenda text.
  SELECT r INTO reasons FROM match_meetings_with_reasons(member) r
    WHERE (r ->> 'meeting_id')::BIGINT = m_salem_housing;
  IF reasons IS NULL
     OR reasons ->> 'town' <> 'Test Shared Salem'
     OR reasons -> 'matched_topics' <> jsonb_build_array(jsonb_build_object('topic', 'Test Shared Housing', 'evidence_text', 'Affordable housing at 10 Main St.')) THEN
    RAISE EXCEPTION 'CHECK FAILED: The dashboard reason lists the shared town and the shared Housing tag (got %)', reasons;
  END IF;

  -- 3. Someone outside the organization gets none of them.
  SELECT count(*) INTO n FROM match_meetings_for_user(outsider) WHERE town_id = ANY (test_towns);
  IF n <> 0 THEN
    RAISE EXCEPTION 'CHECK FAILED: A user outside the organization gets no shared-follow meetings (got %)', n;
  END IF;

  -- 4. Alerts use the same rule: the member is a resident the meeting is relevant to.
  SELECT count(*) INTO n FROM relevant_residents(ARRAY[m_salem_housing, m_salem_parking, m_peabody_housing, m_old_housing]) rr
    WHERE rr.user_id = member;
  IF n <> 1 OR NOT EXISTS (SELECT 1 FROM relevant_residents(ARRAY[m_salem_housing]) rr WHERE rr.user_id = member) THEN
    RAISE EXCEPTION 'CHECK FAILED: Alerts reach the member for the Salem meeting tagged Housing only (got %)', n;
  END IF;
  IF EXISTS (SELECT 1 FROM relevant_residents(ARRAY[m_salem_housing]) rr WHERE rr.user_id = outsider) THEN
    RAISE EXCEPTION 'CHECK FAILED: Alerts do not reach a user outside the organization';
  END IF;

  -- 5. The data-freshness notice checks the shared town too: Salem has no
  --    finished check yet, so it is listed; the removed Old Town is not.
  IF NOT EXISTS (SELECT 1 FROM unsuccessful_check_towns(member) u WHERE (u ->> 'town_id')::INTEGER = salem)
     OR EXISTS (SELECT 1 FROM unsuccessful_check_towns(member) u WHERE (u ->> 'town_id')::INTEGER = old_town) THEN
    RAISE EXCEPTION 'CHECK FAILED: The shared, non-removed town is one of the member''s required checks';
  END IF;

  -- 6. Personal and shared follows combine: following Peabody personally with the
  --    shared Housing topic makes the Peabody meeting tagged Housing relevant too.
  INSERT INTO user_followed_towns (user_id, town_id) VALUES (member, peabody);
  SELECT array_agg(meeting_id ORDER BY meeting_id) INTO matched
    FROM match_meetings_for_user(member) WHERE town_id = ANY (test_towns);
  IF matched IS DISTINCT FROM ARRAY[m_salem_housing, m_peabody_housing] THEN
    RAISE EXCEPTION 'CHECK FAILED: A personal town and a shared topic together make a meeting relevant (got %)', matched;
  END IF;

  -- 7. A follow both personal and shared is listed once.
  INSERT INTO user_followed_towns (user_id, town_id) VALUES (member, salem);
  SELECT count(*) INTO n FROM match_meetings_for_user(member) WHERE meeting_id = m_salem_housing;
  IF n <> 1 THEN
    RAISE EXCEPTION 'CHECK FAILED: A meeting followed personally and through the organization is returned once (got %)', n;
  END IF;

  RAISE EXCEPTION 'ALL CHECKS PASSED (7 checks). This error rolls back the test data.';
END;
$$;
