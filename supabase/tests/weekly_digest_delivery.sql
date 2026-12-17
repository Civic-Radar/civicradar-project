-- SRS-408.1. Local PostgreSQL, psql -v ON_ERROR_STOP=1, after schema.sql.
-- Prints only BEGIN, DO and ROLLBACK when every assert holds.
begin;
do $$
declare
  resident uuid := gen_random_uuid();
  stranger uuid := gen_random_uuid();
  salem int;
  beverly int;
  housing int;
  parks int;
  followed bigint;   -- Salem meeting the resident follows directly
  tagged bigint;     -- Beverly meeting tagged with a followed topic in a followed town
  untagged bigint;   -- Beverly meeting with no followed topic
  gone bigint;       -- Beverly meeting no longer listed by the source
  later bigint;      -- after the next digest
  doc bigint;
  item bigint;
  period_start timestamptz := '2026-12-13T23:00:00Z';
  scheduled timestamptz := '2026-12-20T23:00:00Z';
  next_digest timestamptz := '2026-12-27T23:00:00Z';
begin
  insert into auth.users(id,email) values (resident,'digest@example.invalid'), (stranger,'stranger@example.invalid');
  insert into user_accounts(user_id,email) values (resident,'digest@example.invalid'), (stranger,'stranger@example.invalid');
  insert into towns(name,source_account_id,meeting_time_zone) values ('Digest Town A','digest-a','America/New_York') returning town_id into salem;
  insert into towns(name,source_account_id,meeting_time_zone) values ('Digest Town B','digest-b','America/New_York') returning town_id into beverly;
  insert into topics(name) values ('Housing') returning topic_id into housing;
  insert into topics(name) values ('Parks') returning topic_id into parks;

  insert into meetings(town_id,source_meeting_id,title,source_start_time,start_at,first_retrieved_at,location)
    values (salem,'d1','City Council','2026-12-22T19:00:00','2026-12-23T00:00:00Z',now(),'City Hall') returning meeting_id into followed;
  insert into meetings(town_id,source_meeting_id,title,source_start_time,start_at,first_retrieved_at)
    values (beverly,'d2','Planning Board','2026-12-21T19:00:00','2026-12-22T00:00:00Z',now()) returning meeting_id into tagged;
  insert into meetings(town_id,source_meeting_id,title,source_start_time,start_at,first_retrieved_at)
    values (beverly,'d3','Library Trustees','2026-12-22T19:00:00','2026-12-23T00:00:00Z',now()) returning meeting_id into untagged;
  insert into meetings(town_id,source_meeting_id,title,source_start_time,start_at,first_retrieved_at,unlisted_at)
    values (beverly,'d4','Old Listing','2026-12-22T19:00:00','2026-12-23T00:00:00Z',now(),now()) returning meeting_id into gone;
  insert into meetings(town_id,source_meeting_id,title,source_start_time,start_at,first_retrieved_at)
    values (beverly,'d5','Next Year','2027-01-04T19:00:00','2027-01-05T00:00:00Z',now()) returning meeting_id into later;
  insert into meeting_topics(meeting_id,topic_id,evidence_text) values
    (tagged,housing,'Housing plan'), (tagged,parks,'Park budget'), (gone,housing,'x'), (later,housing,'x');

  insert into user_followed_meetings(user_id,meeting_id) values (resident,followed);
  insert into user_followed_towns(user_id,town_id) values (resident,beverly);
  insert into user_followed_topics(user_id,topic_id) values (resident,housing);
  insert into user_followed_topics(user_id,topic_id) values (stranger,parks); -- someone else's topic

  -- Upcoming meetings: both towns in one list, only the relevant and listed
  -- ones, starting before the next digest, nearest first.
  assert (select array_agg(m.meeting_title order by m.start_at) from digest_meetings(resident, scheduled, next_digest) m)
    = array['Planning Board','City Council'], 'two towns, relevant and listed only';
  assert (select count(*) from digest_meetings(stranger, scheduled, next_digest)) = 0, 'nothing for a resident who follows nothing';

  -- Updates: an agenda in Beverly this week, a time change in Salem this week,
  -- and an older Salem update from before the period.
  insert into documents(meeting_id,town_id,source_file_id,title,document_type,source_url,storage_path,mime_type,file_size_bytes,file_sha256,summary_status,summary_text,summary_generated_at)
    values (tagged,beverly,'agenda','Agenda','Agenda','https://example.invalid','agenda','application/pdf',10,repeat('c',64),'Complete','Zoning items.',now())
    returning document_id into doc;
  insert into meeting_updates(meeting_id,update_type,document_id,detected_at)
    values (tagged,'Document published',doc,'2026-12-15T14:00:00Z') returning update_id into item;
  insert into user_alerts(user_id,meeting_id,update_id) values (resident,tagged,item);
  insert into meeting_updates(meeting_id,update_type,previous_value,new_value,detected_at)
    values (followed,'Start time changed','6:00 PM','7:00 PM',scheduled - interval '1 second') returning update_id into item;
  insert into user_alerts(user_id,meeting_id,update_id) values (resident,followed,item);
  insert into meeting_updates(meeting_id,update_type,new_value,detected_at)
    values (followed,'Location changed','Annex',period_start - interval '1 second') returning update_id into item;
  insert into user_alerts(user_id,meeting_id,update_id) values (resident,followed,item);
  insert into meeting_updates(meeting_id,update_type,new_value,detected_at)
    values (followed,'Location changed','Room 2',scheduled) returning update_id into item; -- next week's
  insert into user_alerts(user_id,meeting_id,update_id) values (resident,followed,item);
  insert into user_alerts(user_id,meeting_id) values (resident,followed) on conflict do nothing; -- upcoming alert: no update

  assert (select array_agg(u.update_type order by u.detected_at) from digest_updates(resident, period_start, scheduled) u)
    = array['Document published','Start time changed'], 'this period only, both towns, no upcoming-meeting alert';
  assert (select u.topics from digest_updates(resident, period_start, scheduled) u where u.meeting_id = tagged)
    = array['Housing'], 'only the topics the resident follows';
  assert (select u.topics from digest_updates(resident, period_start, scheduled) u where u.meeting_id = followed)
    = '{}'::text[], 'a followed meeting with no followed topic';
  assert (select (u.document_id, u.summary_text, u.material_type) from digest_updates(resident, period_start, scheduled) u where u.meeting_id = tagged)
    = (doc, 'Zoning items.'::text, 'Agenda'::text), 'the document and its summary';
  assert (select count(*) from digest_updates(stranger, period_start, scheduled)) = 0, 'only the resident''s own alerts';

  -- One digest per resident per week; the week stays open until handled.
  insert into weekly_digests(user_id,period_start,scheduled_for) values (resident,period_start,scheduled);
  insert into weekly_digests(user_id,period_start,scheduled_for) values (resident,period_start,scheduled) on conflict do nothing;
  assert (select count(*) from weekly_digests where user_id = resident) = 1, 'one digest per week';
  assert (select handled_at is null from weekly_digests where user_id = resident), 'open until handled';
end;
$$;
rollback;
