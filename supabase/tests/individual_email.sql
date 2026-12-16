-- SRS-406.2. Local PostgreSQL, psql -v ON_ERROR_STOP=1.
begin;
do $$
declare
  resident uuid := gen_random_uuid();
  town int;
  meeting bigint;
  doc bigint;
  recording bigint;
  item bigint;
  choice text;
  expected int := 0;
begin
  insert into auth.users(id,email) values (resident,'individual@example.invalid');
  insert into user_accounts(user_id,email) values (resident,'individual@example.invalid');
  insert into towns(name,source_account_id,meeting_time_zone)
    values ('Test Town','individual-test','America/New_York') returning town_id into town;
  insert into meetings(town_id,source_meeting_id,title,source_start_time,start_at,first_retrieved_at)
    values (town,'test','Council','2026-12-01T10:00:00',now()-interval '1 day',now()) returning meeting_id into meeting;

  -- No saved choices defaults to weekly delivery.
  insert into user_alerts(user_id,meeting_id) values (resident,meeting);
  insert into email_preferences(user_id,upcoming_delivery,materials_delivery,records_delivery)
    values (resident,'Individual','Weekly digest','Weekly digest');
  foreach choice in array array['Weekly digest','Both','Individual'] loop
    update email_preferences set records_delivery=choice where user_id=resident;
    insert into documents(meeting_id,town_id,source_file_id,title,document_type,source_url,storage_path,mime_type,file_size_bytes,file_sha256)
      values (meeting,town,choice,'Council minutes','Minutes','https://example.invalid',choice,'application/pdf',10,repeat('a',64))
      returning document_id into doc;
    insert into meeting_updates(meeting_id,update_type,new_value,document_id)
      values (meeting,'Document published','Council minutes',doc) returning update_id into item;
    insert into user_alerts(user_id,meeting_id,update_id) values (resident,meeting,item) on conflict do nothing;
    insert into user_alerts(user_id,meeting_id,update_id) values (resident,meeting,item) on conflict do nothing;
    if choice <> 'Weekly digest' then expected := expected + 1; end if;
    assert (select count(*) from pending_individual_emails() where user_id=resident) = expected, choice;
  end loop;
  assert (select count(*) from pending_individual_emails() where user_id=resident and email_type='records') = 2;
  update email_preferences set delivery_state='Off' where user_id=resident;
  insert into meeting_updates(meeting_id,update_type) values(meeting,'Location changed') returning update_id into item;
  insert into user_alerts(user_id,meeting_id,update_id) values (resident,meeting,item);
  update email_preferences set delivery_state='Active' where user_id=resident;
  assert (select count(*) from pending_individual_emails() where user_id=resident) = 2, 'no backlog';
  assert (select count(*) from user_alerts where user_id=resident) = 5, 'keep all in-app alerts';
  -- Active again. An agenda attachment, a recording and a time change
  -- have independent delivery choices.
  update email_preferences set materials_delivery='Both' where user_id=resident;
  insert into documents(meeting_id,town_id,source_file_id,title,document_type,source_url,storage_path,mime_type,file_size_bytes,file_sha256)
    values (meeting,town,'agenda','Agenda','Agenda','https://example.invalid','agenda','application/pdf',10,repeat('b',64))
    returning document_id into doc;
  insert into meeting_updates(meeting_id,update_type,document_id)
    values (meeting,'Document published',doc) returning update_id into item;
  insert into user_alerts(user_id,meeting_id,update_id) values (resident,meeting,item);
  insert into meeting_recordings(meeting_id,recording_url)
    values (meeting,'https://example.invalid/video') returning recording_id into recording;
  insert into meeting_updates(meeting_id,update_type,recording_id)
    values (meeting,'Recording published',recording) returning update_id into item;
  insert into user_alerts(user_id,meeting_id,update_id) values (resident,meeting,item);
  insert into meeting_updates(meeting_id,update_type)
    values (meeting,'Start time changed') returning update_id into item;
  insert into user_alerts(user_id,meeting_id,update_id) values (resident,meeting,item);
  assert (select count(*) from pending_individual_emails() where user_id=resident and email_type='materials') = 1, 'agenda';
  assert (select count(*) from pending_individual_emails() where user_id=resident and email_type='records') = 3, 'recording';
  assert (select count(*) from pending_individual_emails() where user_id=resident and email_type='upcoming') = 1, 'time change';
  -- A provider-wide rate limit pauses the batch without consuming any alert.
  insert into email_submissions(alert_id, status, responded_at, retry_after)
    select alert_id, 'Rejected', now(), now() + interval '90 seconds'
    from pending_individual_emails() where user_id=resident limit 1;
  assert not exists (select from pending_individual_emails()), 'wait for Retry-After';
  update email_submissions set retry_after = now() where alert_id in
    (select alert_id from user_alerts where user_id=resident);
  assert (select count(*) from pending_individual_emails() where user_id=resident) = 5, 'resume pending work';
  assert not has_function_privilege('authenticated','pending_individual_emails()','execute');
end $$;
rollback;
