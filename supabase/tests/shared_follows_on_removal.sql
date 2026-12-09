-- =============================================================================
-- Test: shared follows stop when a member is removed (SRS-108.4, Task 108.4-2)
-- Reviewed by: KJ (Kailun Ju)
--
-- How to run: in the Supabase SQL editor, after supabase/shared_follows_applied.sql
-- (SRS-108.2) has been run, run this whole file. No account is needed. A member
-- follows Parking personally and Salem through the organization, then is removed
-- the way DELETE /api/organization/members/[userId] does it.
--
-- Result: the script always ends with an error, which makes Postgres undo every
-- row it inserted.
--   "ALL CHECKS PASSED ..." means only the shared follows stopped.
--   "CHECK FAILED: ..."     names the case that went wrong.
-- Afterwards, these all return 0:
--   select count(*) from towns where source_account_id like 'test-removal-%';
--   select count(*) from organizations where name = 'Test Removal News';
--   select count(*) from auth.users where email like 'test-removal-%@example.invalid';
-- =============================================================================
DO $$
DECLARE
  org INTEGER;
  member UUID := gen_random_uuid();
  stays UUID := gen_random_uuid();
  salem INTEGER;
  parking INTEGER;
  m_salem_parking BIGINT;
  n INTEGER;
BEGIN
  INSERT INTO auth.users (id, email) VALUES
    (member, 'test-removal-member@example.invalid'), (stays, 'test-removal-stays@example.invalid');
  INSERT INTO user_accounts (user_id, email) VALUES
    (member, 'test-removal-member@example.invalid'), (stays, 'test-removal-stays@example.invalid');
  INSERT INTO towns (name, source_account_id, meeting_time_zone)
    VALUES ('Test Removal Salem', 'test-removal-salem', 'America/New_York') RETURNING town_id INTO salem;
  INSERT INTO topics (name) VALUES ('Test Removal Parking') RETURNING topic_id INTO parking;
  INSERT INTO meetings (town_id, source_meeting_id, title, source_start_time)
    VALUES (salem, 'test-removal-1', 'Test Removal Salem Traffic', '12/10/2026 7:00 PM') RETURNING meeting_id INTO m_salem_parking;
  INSERT INTO meeting_topics (meeting_id, topic_id, evidence_text)
    VALUES (m_salem_parking, parking, 'Parking rules on Derby St.');

  -- The organization shares Salem; the member follows Parking personally.
  INSERT INTO organizations (name) VALUES ('Test Removal News') RETURNING organization_id INTO org;
  INSERT INTO organization_members (organization_id, user_id, permission_level) VALUES
    (org, member, 'Member'), (org, stays, 'Member');
  INSERT INTO organization_followed_towns (organization_id, town_id) VALUES (org, salem);
  INSERT INTO user_followed_topics (user_id, topic_id) VALUES (member, parking), (stays, parking);

  -- 1. Before removal: Salem through the organization, Parking personally, so the
  --    Salem meeting tagged Parking is relevant.
  IF NOT EXISTS (SELECT 1 FROM effective_followed_towns WHERE user_id = member AND town_id = salem)
     OR NOT EXISTS (SELECT 1 FROM match_meetings_for_user(member) WHERE meeting_id = m_salem_parking) THEN
    RAISE EXCEPTION 'CHECK FAILED: Before removal the member follows Salem through the organization';
  END IF;

  -- Remove the member, as DELETE /api/organization/members/[userId] does.
  DELETE FROM organization_members WHERE organization_id = org AND user_id = member;

  -- 2. Acceptance criterion: the member no longer follows Salem through the organization...
  IF EXISTS (SELECT 1 FROM effective_followed_towns WHERE user_id = member AND town_id = salem) THEN
    RAISE EXCEPTION 'CHECK FAILED: After removal the member no longer follows Salem through the organization';
  END IF;

  -- 3. ...and still follows Parking.
  IF NOT EXISTS (SELECT 1 FROM effective_followed_topics WHERE user_id = member AND topic_id = parking)
     OR NOT EXISTS (SELECT 1 FROM user_followed_topics WHERE user_id = member AND topic_id = parking) THEN
    RAISE EXCEPTION 'CHECK FAILED: After removal the member still follows Parking';
  END IF;

  -- 4. The dashboard and alerts stop using Salem for the removed member.
  SELECT count(*) INTO n FROM match_meetings_for_user(member) WHERE meeting_id = m_salem_parking;
  IF n <> 0 OR EXISTS (SELECT 1 FROM relevant_residents(ARRAY[m_salem_parking]) rr WHERE rr.user_id = member) THEN
    RAISE EXCEPTION 'CHECK FAILED: The Salem meeting is no longer relevant to the removed member';
  END IF;

  -- 5. The member who stays still gets it, and the organization still shares Salem.
  IF NOT EXISTS (SELECT 1 FROM match_meetings_for_user(stays) WHERE meeting_id = m_salem_parking)
     OR NOT EXISTS (SELECT 1 FROM organization_followed_towns WHERE organization_id = org AND town_id = salem) THEN
    RAISE EXCEPTION 'CHECK FAILED: The shared follow still applies to the members who stay';
  END IF;

  RAISE EXCEPTION 'ALL CHECKS PASSED (5 checks). This error rolls back the test data.';
END;
$$;
