#!/bin/bash
# =============================================================================
# Test: two overlapping checks of one town alert each change once (SRS-404.6,
#       bug #806)
# Reviewed by: EG (Erick Gonzalez)
#
# A single SQL file has one connection, so this one uses two. Session A runs
# process_successful_check and holds its transaction open. Session B runs it for
# the same town while A is still open.
#
# How to run: only against a throwaway local database that has
# supabase/schema.sql applied, because this test commits rows.
#   PGHOST=localhost PGPORT=55432 PGUSER=postgres \
#     bash supabase/tests/overlapping_checks.sh civicradar_test
#
# Result: "ALL CHECKS PASSED ..." or "CHECK FAILED: ..." (exit code 1).
# =============================================================================
set -u

if [ "${PGHOST:-}" != "localhost" ]; then
  echo "CHECK FAILED: set PGHOST=localhost; this test only runs on a local database"
  exit 1
fi

db="${1:-civicradar_test}"
run="overlap-$$-$RANDOM"
query() { psql -X -q -A -t -v ON_ERROR_STOP=1 -d "$db" "$@"; }

# A meeting an earlier successful check covered, followed by one resident, then
# one new agenda item and two more finished checks of its town.
ids=$(query <<SQL
DO \$\$
DECLARE t INTEGER; m BIGINT; c BIGINT; u UUID := gen_random_uuid();
BEGIN
  INSERT INTO towns (name, source_account_id, meeting_time_zone)
    VALUES ('$run', '$run', 'America/New_York') RETURNING town_id INTO t;
  INSERT INTO auth.users (id, email) VALUES (u, '$run@example.invalid');
  INSERT INTO user_accounts (user_id, email) VALUES (u, '$run@example.invalid');
  INSERT INTO meetings (town_id, source_meeting_id, title, first_retrieved_at)
    VALUES (t, '$run', 'Overlap Council', '2026-11-01 10:00+00') RETURNING meeting_id INTO m;
  INSERT INTO user_followed_meetings (user_id, meeting_id) VALUES (u, m);
  INSERT INTO source_checks (town_id, started_at, ended_at, changes_found)
    VALUES (t, '2026-11-01 09:59+00', '2026-11-01 10:05+00', true) RETURNING check_id INTO c;
  PERFORM process_successful_check(c);
  INSERT INTO agenda_items (meeting_id, source_item_id, sort_order, title)
    VALUES (m, '$run-item', 1, 'New item');
  INSERT INTO source_checks (town_id, started_at, ended_at, changes_found)
    VALUES (t, '2026-11-08 09:59+00', '2026-11-08 10:05+00', true),
           (t, '2026-11-08 10:00+00', '2026-11-08 10:06+00', true);
END \$\$;
SELECT m.meeting_id || ' ' || max(c.check_id) - 1 || ' ' || max(c.check_id)
FROM meetings m JOIN source_checks c ON c.town_id = m.town_id
WHERE m.source_meeting_id = '$run'
GROUP BY m.meeting_id;
SQL
) || { echo "CHECK FAILED: the test data could not be saved"; exit 1; }
read -r meeting check_a check_b <<<"$ids"

# A processes its check, then stays open for 3 seconds before committing.
PGAPPNAME="$run-a" query -c "begin" -c "select process_successful_check($check_a)" \
  -c "select pg_sleep(3)" -c "commit" >/dev/null &
a_pid=$!

# B starts only once A is confirmed to be past the function and still open.
query >/dev/null <<SQL
DO \$\$
BEGIN
  FOR i IN 1..200 LOOP
    PERFORM pg_stat_clear_snapshot();
    IF EXISTS (SELECT 1 FROM pg_stat_activity
               WHERE application_name = '$run-a' AND query LIKE '%pg_sleep%') THEN
      RETURN;
    END IF;
    PERFORM pg_sleep(0.05);
  END LOOP;
  RAISE EXCEPTION 'session A never reached its open transaction';
END \$\$;
SQL
[ $? -eq 0 ] || { echo "CHECK FAILED: the two checks did not overlap"; wait; exit 1; }

query -c "select process_successful_check($check_b)" >/dev/null || { echo "CHECK FAILED: session B failed"; wait; exit 1; }
wait "$a_pid" || { echo "CHECK FAILED: session A failed"; exit 1; }

updates=$(query -c "select count(*) from meeting_updates where meeting_id = $meeting")
alerts=$(query -c "select count(*) from user_alerts where meeting_id = $meeting")

if [ "$updates" != "1" ] || [ "$alerts" != "1" ]; then
  echo "CHECK FAILED: one new agenda item gets one update and one alert (got $updates updates, $alerts alerts)"
  exit 1
fi
echo "ALL CHECKS PASSED (1 check): two overlapping checks recorded the new agenda item once and alerted once."
