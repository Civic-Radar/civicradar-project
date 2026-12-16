-- =============================================================================
-- Test: default digest time zone (SRS-408.8)
-- Reviewed by: EG (Erick Gonzalez)
--
-- How to run: in the Supabase SQL editor, run the whole file. No account is
-- needed. A new resident's email preferences are created the way the Preferences
-- page creates them, with only the three delivery choices, and the row is read
-- back.
--
-- Result: the script always ends with an error, which makes Postgres undo every
-- row it inserted.
--   "ALL CHECKS PASSED ..." means new email preferences start in America/New_York.
--   "CHECK FAILED: ..."     names the case that went wrong.
-- Afterwards, this returns 0:
--   select count(*) from auth.users where email like 'test-digest-tz-%@example.invalid';
-- =============================================================================
DO $$
DECLARE
  ana UUID := gen_random_uuid();  -- new resident, no time zone chosen
  ben UUID := gen_random_uuid();  -- new resident who chose Chicago on the first save
  zone TEXT;
  state TEXT;
BEGIN
  INSERT INTO auth.users (id, email) VALUES
    (ana, 'test-digest-tz-ana@example.invalid'), (ben, 'test-digest-tz-ben@example.invalid');
  INSERT INTO user_accounts (user_id, email) VALUES
    (ana, 'test-digest-tz-ana@example.invalid'), (ben, 'test-digest-tz-ben@example.invalid');

  -- 1. Created with only the three choices, the way the route's first save does.
  INSERT INTO email_preferences (user_id, upcoming_delivery, materials_delivery, records_delivery)
    VALUES (ana, 'Individual', 'Weekly digest', 'Both')
    ON CONFLICT (user_id) DO UPDATE SET upcoming_delivery = excluded.upcoming_delivery;
  SELECT digest_time_zone, delivery_state INTO zone, state FROM email_preferences WHERE user_id = ana;
  IF zone IS DISTINCT FROM 'America/New_York' THEN
    RAISE EXCEPTION 'CHECK FAILED: New email preferences start in America/New_York (got %)', zone;
  END IF;

  -- 2. Delivery starts Active, so the first digest is scheduled.
  IF state IS DISTINCT FROM 'Active' THEN
    RAISE EXCEPTION 'CHECK FAILED: New email preferences start Active (got %)', state;
  END IF;

  -- 3. A later save of the choices alone keeps the default time zone.
  INSERT INTO email_preferences (user_id, upcoming_delivery, materials_delivery, records_delivery)
    VALUES (ana, 'Both', 'Both', 'Both')
    ON CONFLICT (user_id) DO UPDATE SET upcoming_delivery = excluded.upcoming_delivery,
      materials_delivery = excluded.materials_delivery, records_delivery = excluded.records_delivery;
  SELECT digest_time_zone INTO zone FROM email_preferences WHERE user_id = ana;
  IF zone IS DISTINCT FROM 'America/New_York' THEN
    RAISE EXCEPTION 'CHECK FAILED: Saving the choices again keeps America/New_York (got %)', zone;
  END IF;

  -- 4. The default is only a starting point: a zone chosen on the first save is kept.
  INSERT INTO email_preferences (user_id, upcoming_delivery, materials_delivery, records_delivery, digest_time_zone)
    VALUES (ben, 'Both', 'Both', 'Both', 'America/Chicago');
  SELECT digest_time_zone INTO zone FROM email_preferences WHERE user_id = ben;
  IF zone IS DISTINCT FROM 'America/Chicago' THEN
    RAISE EXCEPTION 'CHECK FAILED: A zone chosen on the first save replaces the default (got %)', zone;
  END IF;

  RAISE EXCEPTION 'ALL CHECKS PASSED (4 checks). This error rolls back the test data.';
END;
$$;
