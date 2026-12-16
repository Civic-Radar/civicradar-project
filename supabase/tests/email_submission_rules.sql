-- SRS-407.5, 405.2, 405.4, 405.5. Run with psql -v ON_ERROR_STOP=1.
begin;
do $$
declare
  resident uuid := gen_random_uuid();
  town integer;
  meeting bigint;
  item bigint;
  alert bigint;
  digest bigint;
  claim bigint;
begin
  insert into auth.users(id, email) values (resident, 'submission@example.invalid');
  insert into user_accounts(user_id, email) values (resident, 'submission@example.invalid');
  insert into towns(name, source_account_id, meeting_time_zone)
    values ('Submission Town', 'test-submission', 'America/New_York') returning town_id into town;
  insert into meetings(town_id, source_meeting_id, title, source_start_time, start_at, first_retrieved_at)
    values (town, 'test-submission', 'Meeting', '2027-01-01T12:00:00', now() + interval '1 day', now())
    returning meeting_id into meeting;
  insert into email_preferences(user_id, upcoming_delivery, materials_delivery, records_delivery, delivery_state, paused_until)
    values (resident, 'Both', 'Both', 'Both', 'Paused', now() + interval '1 hour');

  for i in 1..3 loop
    insert into meeting_updates(meeting_id, update_type) values (meeting, 'Location changed') returning update_id into item;
    insert into user_alerts(user_id, meeting_id, update_id) values (resident, meeting, item);
  end loop;
  update email_preferences set delivery_state = 'Off', paused_until = null where user_id = resident;
  insert into user_alerts(user_id, meeting_id) values (resident, meeting);
  update email_preferences set delivery_state = 'Active' where user_id = resident;
  assert (select count(*) from user_alerts where user_id = resident) = 4, 'in-app alerts must remain';
  for alert in select alert_id from user_alerts where user_id = resident loop
    assert claim_email_submission(resident, alert, null) is null, 'no backlog after resume';
  end loop;

  -- A pause that has already ended must not suppress the next update.
  update email_preferences set delivery_state = 'Paused', paused_until = now() where user_id = resident;
  insert into meeting_updates(meeting_id, update_type) values (meeting, 'New meeting') returning update_id into item;
  insert into user_alerts(user_id, meeting_id, update_id) values (resident, meeting, item) returning alert_id into alert;
  assert claim_email_submission(gen_random_uuid(), alert, null) is null, 'wrong resident';
  claim := claim_email_submission(resident, alert, null);
  assert claim is not null, 'new alert after pause';
  assert claim_email_submission(resident, alert, null) is null, 'already in progress';
  update email_submissions set status = 'Accepted', responded_at = now() where submission_id = claim;
  assert claim_email_submission(resident, alert, null) is null, 'already accepted';

  insert into weekly_digests(user_id, period_start, scheduled_for)
    values (resident, now() - interval '7 days', now()) returning digest_id into digest;
  assert claim_email_submission(gen_random_uuid(), null, digest) is null, 'wrong digest owner';
  claim := claim_email_submission(resident, null, digest);
  assert claim is not null;
  update email_submissions set status = 'Rejected', responded_at = now() where submission_id = claim;
  claim := claim_email_submission(resident, null, digest);
  assert claim is not null, 'explicit rejection does not prevent a later attempt';
  -- A lost result write leaves Submitted behind. Another job should recover it
  -- without touching a fresh reservation or making the stale digest retryable.
  assert claim_email_submission(resident, null, digest) is null;
  assert (select status = 'Submitted' from email_submissions where submission_id = claim), 'fresh claim';
  update email_submissions set submitted_at = now() - interval '6 minutes' where submission_id = claim;
  assert claim_email_submission(resident, alert, null) is null;
  assert (select status = 'Unresolved' and responded_at is null
          from email_submissions where submission_id = claim), 'stale claim was not recovered';
  assert claim_email_submission(resident, null, digest) is null, 'no automatic resend';
  assert not has_function_privilege('authenticated','claim_email_submission(uuid,bigint,bigint)','execute');
end $$;
rollback;
