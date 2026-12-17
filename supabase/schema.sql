-- =============================================================================
-- Civic Radar - Supabase schema
-- CSC 351 - Team Civic Radar (KJ, MS, AO, EG, YA)
--   Part 1  myapp_profile      - the profile table the profile page already uses
--   Part 2  Civic Radar schema - the 31 tables from the system requirements,
--                                plus a seed row for Salem, the pilot town
--   Part 3  Row Level Security - deny-by-default on every Civic Radar table
--   Part 4  avatars bucket     - private storage bucket for profile pictures
--
-- Part 2 is generated from database/schema.sql (the portable PostgreSQL script,
-- which is the source of truth). Only twelve things differ, and each is marked
-- "Supabase:" inline:
--
--   1. is_valid_time_zone() is created as public.is_valid_time_zone() with a
--      pinned search_path, because Supabase's database linter flags functions
--      with a mutable search_path.
--   2. user_accounts.user_id is a foreign key to auth.users (id) ON DELETE
--      CASCADE instead of defaulting to gen_random_uuid(). On Supabase the
--      account row and the auth user are the same person, so the id has to come
--      from Supabase Auth.
--   3. Row Level Security is enabled on every table (Part 3).
--   4. public.replace_followed_towns() replaces a user's followed towns in one
--      transaction, so the API route can save them in a single call. Only the
--      service role may run it.
--   5. public.replace_meeting_topics() replaces a meeting's topic tags and marks
--      the meeting Classified in one transaction, unless the meeting's agenda
--      changed after it was tagged. Only the service role may run it.
--   6. public.match_meetings_for_user() returns the meetings in a user's
--      followed towns that have one of the user's followed topic tags, plus
--      the meetings the user follows directly (SRS-401.1, SRS-401.2). Only the
--      service role may run it.
--   7. public.match_meetings_with_reasons() returns those same meetings with
--      why each one matched: its town, the followed topic tags with their
--      agenda text, and whether the user follows it directly (SRS-401.5),
--      plus the town's time zone for the dashboard (SRS-501.1). Only the
--      service role may run it.
--   8. public.create_meeting_baseline(), fired by the meetings_first_baseline
--      trigger, saves a new meeting's values as its first comparison baseline
--      in the same transaction as the insert (SRS-404.7).
--   9. public.process_successful_check() runs at the end of a successful
--      check of a town: it records one update per changed schedule detail
--      against each meeting's baseline (SRS-404.6), with one in-app change
--      alert for each resident the meeting is relevant to (SRS-402.3), then
--      saves the town's latest meeting and document values as the baseline
--      (SRS-404.5). It also records each new document, agenda item, and recording on a meeting an
--      earlier successful check already covered, with one in-app alert for each
--      resident the meeting is relevant to (SRS-404.3); a meeting's first
--      retrieval records nothing (SRS-404.10). A check that is not successful
--      changes nothing (SRS-404.9). Only the service role may run it.
--  10. public.mark_meeting_unavailable() marks a meeting with no agenda text
--      Unavailable and removes its topic tags in one transaction, unless the
--      meeting's agenda changed after it was read (SRS-401.10). Only the
--      service role may run it.
--  11. public.unsuccessful_check_towns() lists the towns of the user's
--      required checks (each followed town and the town of each directly
--      followed meeting) whose most recent finished check was not successful,
--      or that have no finished check, so the matching result can be marked
--      Incomplete (SRS-401.11, #510). Only the service role may run it.
--  12. public.mark_meeting_for_tagging(), fired by the
--      agenda_items_mark_for_tagging trigger, sets a meeting back to Pending
--      when the agenda text topic tagging reads changes, so the next scheduled
--      check tags it again (SRS-401.4, Task 401.4-7).
--  13. public.list_user_alerts() returns a resident's in-app alerts, newest
--      first, with the meeting and what changed (SRS-404.3). Only the service
--      role may run it.
--  14. public.relevant_residents() returns the residents each given meeting
--      is relevant to (Definition 6), the one rule every alert uses, and
--      public.add_upcoming_alerts() gives each of them one upcoming-meeting
--      alert for a future meeting (SRS-402.1). process_successful_check and
--      replace_meeting_topics call them. Only the service role may run them.
-- =============================================================================
-- =============================================================================
-- PART 1. Profile table (used by app/api/profile)
-- =============================================================================
create table if not exists myapp_profile (
  id uuid primary key references auth.users (id) on delete cascade,
  username text not null,
  biography text not null default '',
  avatar_url text
);

-- If myapp_profile already exists from an earlier version, add the avatar_url column:
alter table myapp_profile
add column if not exists avatar_url text;

-- =============================================================================
-- PART 2. Civic Radar schema
-- Generated from database/schema.sql. See the notes at the top of this file for
-- the five Supabase-specific differences.
--
-- Conventions used throughout:
--   * snake_case names; surrogate keys are <table_singular>_id.
--   * All timestamps are TIMESTAMPTZ (stored in UTC, converted for display
--     using a town's meeting time zone or a resident's digest time zone).
--   * For data retrieved from CivicClerk, NULL means "Not provided by the
--     source" (SRS-220.4, SRS-402.6, SRS-502.3). For extracted officials,
--     NULL means "Not found" (SRS-308.1).
--   * Catalog entries (towns, topics, governing bodies) are never deleted;
--     removed_at hides them from selection lists (SRS-104.4) without
--     destroying meetings, follows, or history that reference them.
-- =============================================================================
-- -----------------------------------------------------------------------------
-- Drop existing objects (reverse dependency order)
-- -----------------------------------------------------------------------------
drop table if exists official_votes CASCADE;

drop table if exists official_sources CASCADE;

drop table if exists extracted_officials CASCADE;

drop table if exists officials CASCADE;

drop table if exists extractions CASCADE;

drop table if exists email_submissions CASCADE;

drop table if exists weekly_digests CASCADE;

drop table if exists email_preferences CASCADE;

drop table if exists user_alerts CASCADE;

drop table if exists meeting_updates CASCADE;

drop table if exists user_followed_meetings CASCADE;

drop table if exists meeting_topics CASCADE;

drop table if exists meeting_recordings CASCADE;

drop table if exists agenda_items CASCADE;

drop table if exists summary_attempts CASCADE;

drop table if exists documents CASCADE;

drop table if exists meeting_baselines CASCADE;

drop table if exists meetings CASCADE;

drop table if exists source_check_collections CASCADE;

drop table if exists source_checks CASCADE;

drop table if exists organization_followed_topics CASCADE;

drop table if exists organization_followed_towns CASCADE;

drop table if exists user_followed_topics CASCADE;

drop table if exists user_followed_towns CASCADE;

drop table if exists governing_bodies CASCADE;

drop table if exists towns CASCADE;

drop table if exists topics CASCADE;

drop table if exists organization_members CASCADE;

drop table if exists organizations CASCADE;

drop table if exists account_activity CASCADE;

drop table if exists user_accounts CASCADE;

drop function IF exists public.is_valid_time_zone (TEXT) CASCADE;

drop function IF exists public.replace_followed_towns (UUID, INTEGER[]) CASCADE;

drop function IF exists public.replace_meeting_topics (BIGINT, JSONB, JSONB) CASCADE;

drop function IF exists public.mark_meeting_unavailable (BIGINT, JSONB) CASCADE;

drop function IF exists public.match_meetings_with_reasons (UUID) CASCADE;

drop function IF exists public.unsuccessful_check_towns (UUID) CASCADE;

drop function IF exists public.create_meeting_baseline () CASCADE;

drop function IF exists public.record_meeting_changes () CASCADE;

drop function IF exists public.process_successful_check (BIGINT) CASCADE;

drop function IF exists public.mark_meeting_for_tagging () CASCADE;

drop function IF exists public.list_user_alerts (UUID) CASCADE;

drop function IF exists public.add_upcoming_alerts (BIGINT[]) CASCADE;

drop function IF exists public.relevant_residents (BIGINT[]) CASCADE;

-- -----------------------------------------------------------------------------
-- Helper function
-- -----------------------------------------------------------------------------
-- Function: is_valid_time_zone
-- Supports: SRS-104.6, SRS-408.7
-- Purpose: Returns TRUE only for a named IANA time zone (e.g. America/New_York)
--          so CHECK constraints can reject invalid town and digest time zones.
create function public.is_valid_time_zone (tz TEXT) RETURNS BOOLEAN LANGUAGE sql STABLE
set
  search_path = pg_catalog,
  public -- Supabase: pin the search path (linter 0011)
  as $$
    SELECT EXISTS (SELECT 1 FROM pg_catalog.pg_timezone_names WHERE name = tz);
$$;

-- =============================================================================
-- 1. General User Needs — accounts, organizations, catalog, follows
-- =============================================================================
-- Table: user_accounts
-- Reviewed by: KJ (Kailun Ju)
-- Supports: SRS-105.4, SRS-106.1, SRS-106.2, SRS-106.3, SRS-106.4, SRS-107.1, SRS-107.3, SRS-107.4, SRS-217.4, SRS-406.2, SRS-408.1
-- Purpose: Stores each signed-in user's account, role, suspension status, and first-time setup progress.
create table user_accounts (
  -- Supabase: the account row and the auth user are the same person, so there
  -- is no gen_random_uuid() default. The id must come from auth.users, and
  -- deleting the auth user deletes this row with it.
  user_id UUID primary key references auth.users (id) on delete CASCADE,
  email VARCHAR(254) not null, -- address for individual emails and digests
  account_role VARCHAR(30) not null default 'User' check (account_role in ('User', 'System administrator')),
  account_status VARCHAR(20) not null default 'Active' check (account_status in ('Active', 'Suspended')),
  setup_status VARCHAR(20) not null default 'Not started' check (
    setup_status in ('Not started', 'Skipped', 'Completed')
  )
);

-- Table: account_activity
-- Reviewed by: KJ (Kailun Ju)
-- Supports: SRS-105.1, SRS-105.2, SRS-105.3, SRS-105.4
-- Purpose: Stores one record per sign-in, settings change, or permission change on a user account.
create table account_activity (
  activity_id BIGINT generated by default as identity primary key,
  user_id UUID not null references user_accounts (user_id) on delete CASCADE,
  activity_type VARCHAR(20) not null check (
    activity_type in ('Sign-in', 'Settings change', 'Permission change')
  ),
  occurred_at TIMESTAMPTZ not null default now()
);

-- Table: organizations
-- Reviewed by: KJ (Kailun Ju)
-- Supports: SRS-103.1, SRS-106.1, SRS-106.2, SRS-106.3, SRS-106.4, SRS-108.1
-- Purpose: Stores each journalist or community organization account and its suspension status.
create table organizations (
  organization_id INTEGER generated by default as identity primary key,
  name VARCHAR(150) not null unique,
  account_status VARCHAR(20) not null default 'Active' check (account_status in ('Active', 'Suspended'))
);

-- Table: organization_members
-- Reviewed by: KJ (Kailun Ju)
-- Supports: SRS-103.1, SRS-103.2, SRS-103.3, SRS-103.4, SRS-108.2, SRS-108.4
-- Purpose: Stores which users belong to which organization and each member's permission level.
create table organization_members (
  organization_id INTEGER not null references organizations (organization_id) on delete CASCADE,
  user_id UUID not null references user_accounts (user_id) on delete CASCADE,
  -- Administrator holds both the member-management permission (SRS-103.3)
  -- and the settings permission (SRS-103.4); Member holds neither.
  permission_level VARCHAR(20) not null default 'Member' check (permission_level in ('Member', 'Administrator')),
  primary key (organization_id, user_id),
  unique (user_id) -- a user belongs to at most one organization ("my organization", UR-108)
);

-- Table: topics
-- Reviewed by: KJ (Kailun Ju)
-- Supports: SRS-101.1, SRS-101.6, SRS-104.2, SRS-104.3, SRS-104.4, SRS-104.5, SRS-401.4
-- Purpose: Stores the platform catalog of local-issue topics that users follow and meetings are tagged with.
create table topics (
  topic_id INTEGER generated by default as identity primary key,
  name VARCHAR(100) not null check (btrim(name) <> ''),
  description VARCHAR(200), -- shown under the name in the topic selection section (SRS-101.6); NULL = name only
  removed_at TIMESTAMPTZ -- NULL = shown in selection lists
);

-- Table: towns
-- Reviewed by: KJ (Kailun Ju)
-- Supports: SRS-104.2, SRS-104.3, SRS-104.4, SRS-104.5, SRS-104.6, SRS-208.1, SRS-212.1, SRS-212.2, SRS-220.6, SRS-220.9, SRS-220.10, SRS-401.7, SRS-502.6, SRS-502.7, SRS-502.8, SRS-505.2, SRS-505.3
-- Purpose: Stores each supported town, its CivicClerk source account, meeting time zone, and which optional source features are verified.
create table towns (
  town_id INTEGER generated by default as identity primary key,
  name VARCHAR(100) not null check (btrim(name) <> ''),
  source_account_id VARCHAR(100) not null unique check (btrim(source_account_id) <> ''), -- e.g. 'salemma'
  meeting_time_zone VARCHAR(64) not null check (is_valid_time_zone (meeting_time_zone)),
  provides_agenda_items BOOLEAN not null default false, -- verified per SRS-220.9
  provides_recordings BOOLEAN not null default false, -- verified per SRS-220.10
  publishes_vote_records BOOLEAN not null default false, -- SRS-505.2 / SRS-505.3
  removed_at TIMESTAMPTZ -- NULL = shown in selection lists
);

-- Table: governing_bodies
-- Reviewed by: KJ (Kailun Ju)
-- Supports: SRS-104.2, SRS-104.3, SRS-104.4, SRS-104.5, SRS-202.4, SRS-214.3, SRS-220.3, SRS-311.2, SRS-402.2, SRS-502.2
-- Purpose: Stores the catalog of councils, boards, and committees that publish meetings in each town.
create table governing_bodies (
  body_id INTEGER generated by default as identity primary key,
  town_id INTEGER not null references towns (town_id),
  name VARCHAR(150) not null check (btrim(name) <> ''),
  removed_at TIMESTAMPTZ, -- NULL = shown in selection lists
  unique (body_id, town_id) -- target of meetings' composite FK (body must belong to the meeting's town)
);

-- Table: user_followed_towns
-- Reviewed by: EG (Erick Gonzalez)
-- Supports: SRS-102.1, SRS-102.2, SRS-102.3, SRS-106.4, SRS-107.2, SRS-108.4, SRS-201.1, SRS-201.3, SRS-401.1, SRS-401.2, SRS-401.6, SRS-401.7, SRS-401.8
-- Purpose: Stores the towns each user personally follows.
create table user_followed_towns (
  user_id UUID not null references user_accounts (user_id) on delete CASCADE,
  town_id INTEGER not null references towns (town_id),
  primary key (user_id, town_id)
);

-- Function: replace_followed_towns
-- Reviewed by: EG (Erick Gonzalez)
-- Supports: SRS-401.6
-- Purpose: Replaces a user's followed towns with the given list in one
--          transaction. Locking the user's account row first makes overlapping
--          saves run one after the other, so the result is always one complete
--          list. An empty list removes every followed town.
-- Supabase: not in database/schema.sql; called by PUT /api/followed-towns.
create function public.replace_followed_towns (p_user_id UUID, p_town_ids INTEGER[]) RETURNS void LANGUAGE plpgsql SECURITY INVOKER
set
  search_path = pg_catalog,
  public -- Supabase: pin the search path (linter 0011)
  as $$
BEGIN
  PERFORM 1 FROM user_accounts WHERE user_id = p_user_id FOR UPDATE;

  DELETE FROM user_followed_towns
  WHERE user_id = p_user_id AND town_id <> ALL (p_town_ids);

  INSERT INTO user_followed_towns (user_id, town_id)
  SELECT p_user_id, town_id FROM unnest(p_town_ids) AS town_id
  ON CONFLICT DO NOTHING;
END;
$$;

-- Supabase: only the API routes (service role) may run it, never the anon key.
revoke all on function public.replace_followed_towns (UUID, INTEGER[]) from public, anon, authenticated;

grant execute on function public.replace_followed_towns (UUID, INTEGER[]) to service_role;

-- Table: user_followed_topics
-- Reviewed by: KJ (Kailun Ju)
-- Supports: SRS-101.2, SRS-101.3, SRS-101.4, SRS-106.4, SRS-107.4, SRS-108.4, SRS-401.1, SRS-401.2, SRS-401.8
-- Purpose: Stores the topics each user personally follows.
create table user_followed_topics (
  user_id UUID not null references user_accounts (user_id) on delete CASCADE,
  topic_id INTEGER not null references topics (topic_id),
  primary key (user_id, topic_id)
);

-- Table: organization_followed_towns
-- Reviewed by: KJ (Kailun Ju)
-- Supports: SRS-103.4, SRS-108.1, SRS-108.2, SRS-108.3, SRS-108.4
-- Purpose: Stores the towns an organization shares as followed towns with all of its members.
create table organization_followed_towns (
  organization_id INTEGER not null references organizations (organization_id) on delete CASCADE,
  town_id INTEGER not null references towns (town_id),
  primary key (organization_id, town_id)
);

-- Table: organization_followed_topics
-- Reviewed by: KJ (Kailun Ju)
-- Supports: SRS-103.4, SRS-108.1, SRS-108.2, SRS-108.3, SRS-108.4
-- Purpose: Stores the topics an organization shares as followed topics with all of its members.
create table organization_followed_topics (
  organization_id INTEGER not null references organizations (organization_id) on delete CASCADE,
  topic_id INTEGER not null references topics (topic_id),
  primary key (organization_id, topic_id)
);

-- =============================================================================
-- 2. Document Retrieval, Storage & AI Summarization
-- =============================================================================
-- Table: source_checks
-- Reviewed by: MS (Marcos Salazar)
-- Supports: SRS-102.1, SRS-102.2, SRS-102.3, SRS-208.1, SRS-222.1, SRS-401.3, SRS-401.11, SRS-404.5, SRS-404.9, SRS-408.5, SRS-408.6, SRS-408.12, SRS-501.4, SRS-NFR-9, SRS-NFR-15
-- Purpose: Stores each scheduled CivicClerk check of a town, when it ended, and whether it found new or changed records.
create table source_checks (
  check_id BIGINT generated by default as identity primary key,
  town_id INTEGER not null references towns (town_id),
  started_at TIMESTAMPTZ not null default now(),
  ended_at TIMESTAMPTZ, -- NULL while the check is running
  changes_found BOOLEAN, -- NULL while running; FALSE when any collection Failed;
  -- only meaningful for a successful check (SRS-102.3)
  check (
    ended_at is null
    or ended_at >= started_at
  ),
  check ((ended_at is null) = (changes_found is null))
  -- A check is "successful" (Definition 10) when it has ended and none of
  -- its source_check_collections rows is 'Failed'.
  -- A check still running when the town's next scheduled check starts is
  -- ended by the scheduler, with its unfinished collections recorded as
  -- 'Failed', so it counts as not successful (SRS-102.2).
);

-- Table: source_check_collections
-- Reviewed by: MS (Marcos Salazar)
-- Supports: SRS-102.2, SRS-220.1, SRS-222.2, SRS-222.3
-- Purpose: Stores the result (Complete, Failed, or Unsupported) of each collection read during a source check.
create table source_check_collections (
  check_id BIGINT not null references source_checks (check_id) on delete CASCADE,
  collection VARCHAR(20) not null check (
    collection in (
      'Meetings',
      'Documents',
      'Agenda items',
      'Recordings'
    )
  ),
  result VARCHAR(20) not null check (result in ('Complete', 'Failed', 'Unsupported')),
  primary key (check_id, collection)
);

-- Table: meetings
-- Reviewed by: MS (Marcos Salazar)
-- Supports: SRS-202.2, SRS-202.3, SRS-209.1, SRS-209.3, SRS-220.2, SRS-220.3, SRS-220.4, SRS-220.5, SRS-220.6, SRS-220.8, SRS-221.1, SRS-221.2, SRS-221.3, SRS-401.10, SRS-402.1, SRS-402.2, SRS-402.4, SRS-402.6, SRS-404.7, SRS-404.10, SRS-408.3, SRS-408.10, SRS-501.2, SRS-502.2, SRS-502.3, SRS-502.9, SRS-506.2, SRS-508.3, SRS-NFR-15
-- Purpose: Stores the latest retrieved details of each meeting published by a supported town's source.
create table meetings (
  meeting_id BIGINT generated by default as identity primary key,
  town_id INTEGER not null references towns (town_id),
  body_id INTEGER, -- NULL = no matching catalog body (see source_body_name)
  source_body_id VARCHAR(100), -- CivicClerk event category id as sent; used to match the catalog body (SRS-220.3)
  source_body_name VARCHAR(150), -- body name exactly as sent; NULL = not provided (SRS-220.3, SRS-220.4)
  source_meeting_id VARCHAR(100) not null, -- CivicClerk event id
  title VARCHAR(500),
  source_start_time VARCHAR(64), -- start time exactly as the source sent it (SRS-220.5)
  start_at TIMESTAMPTZ, -- parsed using the town's meeting_time_zone (SRS-220.6)
  location VARCHAR(500),
  online_link VARCHAR(2048) check (online_link ~* '^https?://'),
  source_url VARCHAR(2048) check (source_url ~* '^https?://'), -- "Open on CivicClerk"
  is_canceled BOOLEAN not null default false, -- only set when the source says so (SRS-221.2)
  unlisted_at TIMESTAMPTZ, -- set when a successful check no longer lists the meeting; cleared when listed again (defect #498)
  topic_classification VARCHAR(20) not null default 'Pending' check (
    topic_classification in ('Pending', 'Classified', 'Unavailable')
  ),
  first_retrieved_at TIMESTAMPTZ not null default now(),
  unique (town_id, source_meeting_id), -- meeting identity (SRS-220.2)
  unique (meeting_id, town_id), -- target of documents' composite FK
  foreign KEY (body_id, town_id) references governing_bodies (body_id, town_id),
  check (
    start_at is null
    or source_start_time is not null
  ) -- a parsed start time needs a source start time (SRS-220.5, SRS-220.6)
  -- Meetings are never deleted (SRS-221.2, SRS-221.3). documents, agenda_items,
  -- and meeting_recordings reference meetings with plain foreign keys so an
  -- accidental delete fails instead of removing published material.
);

-- Table: meeting_baselines
-- Reviewed by: EG (Erick Gonzalez)
-- Supports: SRS-402.3, SRS-402.7, SRS-404.5, SRS-404.7, SRS-404.9, SRS-405.3
-- Purpose: Stores each meeting's monitored values as of its town's last successful check, used to detect changes.
create table meeting_baselines (
  meeting_id BIGINT primary key references meetings (meeting_id) on delete CASCADE,
  start_at TIMESTAMPTZ,
  location VARCHAR(500),
  online_link VARCHAR(2048),
  is_canceled BOOLEAN not null,
  baselined_at TIMESTAMPTZ not null default now()
);

-- Function: create_meeting_baseline (trigger)
-- Reviewed by: EG (Erick Gonzalez)
-- Supports: SRS-404.7
-- Purpose: Creates a meeting's first comparison baseline from its values when
--          the meeting is first saved. It runs in the same transaction as the
--          insert, so a meeting is never saved without a baseline. It never
--          overwrites an existing baseline; process_successful_check advances
--          it after each successful check (SRS-404.5).
-- Supabase: not in database/schema.sql; fired by the meetings_first_baseline trigger.
create function public.create_meeting_baseline () RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER
set
  search_path = pg_catalog,
  public -- Supabase: pin the search path (linter 0011)
  as $$
BEGIN
  INSERT INTO meeting_baselines (meeting_id, start_at, location, online_link, is_canceled)
  VALUES (NEW.meeting_id, NEW.start_at, NEW.location, NEW.online_link, NEW.is_canceled)
  ON CONFLICT (meeting_id) DO NOTHING;
  RETURN NULL;
END;
$$;

-- Fires only for new meeting rows: retrieval's upsert of an existing meeting
-- is an update, which process_successful_check compares at the end of the
-- next successful check.
create trigger meetings_first_baseline
after insert on meetings for each row
execute function public.create_meeting_baseline ();

-- Table: documents
-- Reviewed by: MS (Marcos Salazar)
-- Supports: SRS-201.1, SRS-201.2, SRS-202.1, SRS-202.5, SRS-203.2, SRS-203.3, SRS-204.2, SRS-204.3, SRS-204.5, SRS-206.1, SRS-206.2, SRS-207.2, SRS-207.4, SRS-208.2, SRS-208.3, SRS-208.4, SRS-209.2, SRS-210.1, SRS-210.2, SRS-210.3, SRS-211.1, SRS-212.1, SRS-213.2, SRS-214.2, SRS-214.3, SRS-215.1, SRS-215.2, SRS-216.2, SRS-217.1, SRS-217.2, SRS-217.3, SRS-218.2, SRS-219.1, SRS-220.7, SRS-301.5, SRS-307.2, SRS-403.2, SRS-404.3, SRS-404.10, SRS-502.4, SRS-502.5, SRS-NFR-7, SRS-NFR-8, SRS-NFR-13
-- Purpose: Stores each retrieved agenda, packet, minutes, or other file, its stored copy, and its AI summary.
create table documents (
  document_id BIGINT generated by default as identity primary key,
  meeting_id BIGINT not null,
  town_id INTEGER not null, -- needed for UNIQUE (town_id, source_file_id) (SRS-208.3);
  -- kept equal to the meeting's town by the composite FK below
  source_file_id VARCHAR(100) not null, -- CivicClerk file id
  title VARCHAR(500) not null, -- CivicClerk always supplies a file name (SRS-202.1, SRS-216.2)
  document_type VARCHAR(10) not null check (
    document_type in ('Agenda', 'Minutes', 'Packet', 'Other')
  ),
  source_url VARCHAR(2048) not null check (source_url ~* '^https?://'), -- "Open on CivicClerk"
  storage_path VARCHAR(1024) not null unique, -- stored copy served when CivicClerk is down; one file per document
  mime_type VARCHAR(100) not null, -- 'application/pdf' required for extraction
  file_size_bytes BIGINT not null check (file_size_bytes >= 0),
  file_sha256 CHAR(64) not null check (file_sha256 ~ '^[0-9a-f]{64}$'), -- byte-identical download/source link
  retrieved_at TIMESTAMPTZ not null default now(),
  baselined_at TIMESTAMPTZ, -- NULL until included in a successful check's baseline
  -- summary_status is stored rather than derived from summary_attempts so the
  -- progress counts (SRS-217.1 to SRS-217.3, SRS-NFR-13) are one indexed lookup.
  -- The summarization job updates it and summary_attempts in one transaction.
  summary_status VARCHAR(10) not null default 'Pending' check (
    summary_status in ('Pending', 'Complete', 'Failed')
  ),
  summary_text TEXT,
  summary_generated_at TIMESTAMPTZ,
  unique (town_id, source_file_id), -- no duplicate entries (SRS-208.3)
  unique (document_id, meeting_id), -- target of meeting_updates' composite FK
  foreign KEY (meeting_id, town_id) references meetings (meeting_id, town_id),
  check (
    (summary_status = 'Complete') = (summary_text is not null)
  ),
  check (
    (summary_text is null) = (summary_generated_at is null)
  ),
  check (
    summary_generated_at is null
    or summary_generated_at >= retrieved_at
  ), -- summary follows retrieval (SRS-204.1)
  check (
    summary_text is null
    or array_length(
      regexp_split_to_array(btrim(summary_text), '\s+'),
      1
    ) <= 150
  ) -- SRS-NFR-7
);

-- Table: summary_attempts
-- Reviewed by: MS (Marcos Salazar)
-- Supports: SRS-204.1, SRS-204.5, SRS-210.1, SRS-210.4, SRS-210.5, SRS-217.5, SRS-217.6, SRS-NFR-8
-- Purpose: Stores each attempt to generate a document's AI summary, and why a failed one failed, so three consecutive failures can be detected and explained.
create table summary_attempts (
  attempt_id BIGINT generated by default as identity primary key,
  document_id BIGINT not null references documents (document_id) on delete CASCADE,
  -- At most 3 attempts per document (SRS-210.1). Backstop for the limit in
  -- finish_summary_attempt.
  attempt_number SMALLINT not null check (attempt_number between 1 and 3),
  started_at TIMESTAMPTZ not null default now(),
  ended_at TIMESTAMPTZ,
  -- Set each time a job claims the attempt, null until then. A stale attempt
  -- with claimed_at set was claimed by a job that did not finish, so it times
  -- out as Failed (SRS-210.1, SRS-NFR-8). One still null was never run.
  claimed_at TIMESTAMPTZ,
  outcome VARCHAR(12) not null default 'In progress' check (outcome in ('In progress', 'Succeeded', 'Failed')),
  -- Why a Failed attempt failed (SRS-210.4); null for every other outcome and
  -- for attempts closed before reasons were recorded (SRS-217.6).
  failure_reason VARCHAR(24) check (failure_reason in (
      'File too large',
      'File missing',
      'Not a PDF',
      'File unreadable',
      'Out of AI credits',
      'AI rate limit',
      'AI service error',
      'Summary too long',
      'Summary cut off',
      'Summary refused',
      'Empty summary',
      'Timed out'
  )),
  unique (document_id, attempt_number),
  check (failure_reason is null or outcome = 'Failed'),
  check ((outcome = 'In progress') = (ended_at is null)),
  check (
    ended_at is null
    or ended_at >= started_at
  )
);

-- At most one running attempt per document, so two jobs never work on the
-- same document at once (SRS-210.1).
create unique index summary_attempts_one_in_progress_idx on summary_attempts (document_id)
where
  outcome = 'In progress';

-- Function: finish_summary_attempt
-- Reviewed by: MS (Marcos Salazar)
-- Supports: SRS-204.1, SRS-210.1, SRS-210.4, SRS-NFR-7
-- Purpose: Closes an In progress summary attempt in one transaction.
--          A Failed attempt also stores p_failure_reason (SRS-210.4).
--          Succeeded also stores the summary on the document and sets it
--          Complete. Failed closes the attempt and counts the consecutive
--          Failed attempts (those after the latest Succeeded one). Below 3
--          it records the next attempt as In progress and returns 'retry'.
--          At 3 (or when attempt 3 is already used) it records no further
--          attempt, sets the document Failed and returns 'failed'.
--          Changes nothing unless the attempt is still
--          In progress and its document is still Pending, and returns why:
--          'closed', 'retry', 'failed', 'attempt_not_found',
--          'attempt_not_in_progress' or 'document_not_pending'. ended_at and summary_generated_at use
--          greatest() so clock skew cannot break the table checks.
-- Supabase: not in database/schema.sql; called by lib/summaries/attempts.ts
--           through supabase.rpc. Run this block alone in the SQL Editor.
create or replace function public.finish_summary_attempt (
  p_attempt_id BIGINT,
  p_outcome TEXT,
  p_summary_text TEXT,
  p_failure_reason TEXT DEFAULT NULL
) RETURNS TEXT LANGUAGE plpgsql SECURITY INVOKER
set
  search_path = pg_catalog,
  public -- Supabase: pin the search path (linter 0011)
  as $$
DECLARE
  v_document_id BIGINT;
  v_attempt_outcome TEXT;
  v_started_at TIMESTAMPTZ;
  v_summary_status TEXT;
  v_retrieved_at TIMESTAMPTZ;
  v_failures INTEGER;
  v_next_number INTEGER;
BEGIN
  IF p_outcome = 'Succeeded' AND p_failure_reason IS NOT NULL THEN
    RAISE EXCEPTION 'finish_summary_attempt: a succeeded attempt takes no failure reason' USING ERRCODE = '22023';
  END IF;

  IF p_outcome = 'Succeeded' THEN
    IF p_summary_text IS NULL OR p_summary_text !~ '\S' THEN
      RAISE EXCEPTION 'finish_summary_attempt: summary text is empty' USING ERRCODE = '22023';
    END IF;
    -- Same rule as the documents check (SRS-NFR-7).
    IF array_length(regexp_split_to_array(btrim(p_summary_text), '\s+'), 1) > 150 THEN
      RAISE EXCEPTION 'finish_summary_attempt: summary text is over 150 words' USING ERRCODE = '22023';
    END IF;
  ELSIF p_outcome = 'Failed' THEN
    IF p_summary_text IS NOT NULL THEN
      RAISE EXCEPTION 'finish_summary_attempt: a failed attempt takes no summary text' USING ERRCODE = '22023';
    END IF;
  ELSE
    RAISE EXCEPTION 'finish_summary_attempt: outcome must be Succeeded or Failed' USING ERRCODE = '22023';
  END IF;

  -- Lock the attempt, then its document, so overlapping calls run one after
  -- the other and the later one sees the attempt already closed.
  SELECT document_id, outcome, started_at
    INTO v_document_id, v_attempt_outcome, v_started_at
    FROM summary_attempts
   WHERE attempt_id = p_attempt_id
     FOR UPDATE;

  IF NOT FOUND THEN
    RETURN 'attempt_not_found';
  END IF;
  IF v_attempt_outcome IS DISTINCT FROM 'In progress' THEN
    RETURN 'attempt_not_in_progress';
  END IF;

  SELECT summary_status, retrieved_at
    INTO v_summary_status, v_retrieved_at
    FROM documents
   WHERE document_id = v_document_id
     FOR UPDATE;

  IF v_summary_status IS DISTINCT FROM 'Pending' THEN
    RETURN 'document_not_pending';
  END IF;

  -- failure_reason is null for Succeeded; the column check limits it to the
  -- SRS-210.4 reasons.
  UPDATE summary_attempts
     SET outcome = p_outcome,
         ended_at = greatest(now(), v_started_at),
         failure_reason = p_failure_reason
   WHERE attempt_id = p_attempt_id;

  IF p_outcome = 'Succeeded' THEN
    UPDATE documents
       SET summary_text = p_summary_text,
           summary_generated_at = greatest(now(), v_retrieved_at),
           summary_status = 'Complete'
     WHERE document_id = v_document_id;
    RETURN 'closed';
  END IF;

  -- Consecutive failures, including the attempt just closed (SRS-210.1).
  SELECT count(*)
    INTO v_failures
    FROM summary_attempts
   WHERE document_id = v_document_id
     AND outcome = 'Failed'
     AND attempt_number > coalesce(
           (SELECT max(attempt_number)
              FROM summary_attempts
             WHERE document_id = v_document_id
               AND outcome = 'Succeeded'),
           0);

  SELECT max(attempt_number) + 1
    INTO v_next_number
    FROM summary_attempts
   WHERE document_id = v_document_id;

  -- Never a fourth attempt: the attempt_number check is only the backstop.
  IF v_failures < 3 AND v_next_number <= 3 THEN
    INSERT INTO summary_attempts (document_id, attempt_number)
    VALUES (v_document_id, v_next_number);
    RETURN 'retry';
  END IF;

  -- No attempt is left: the summary has failed (SRS-210.1). summary_text stays null.
  UPDATE documents
     SET summary_status = 'Failed'
   WHERE document_id = v_document_id;

  RETURN 'failed';
END;
$$;

-- Supabase: only the API routes (service role) may run it, never the anon key.
revoke all on function public.finish_summary_attempt (BIGINT, TEXT, TEXT, TEXT) from public, anon, authenticated;

grant execute on function public.finish_summary_attempt (BIGINT, TEXT, TEXT, TEXT) to service_role;

-- Table: agenda_items
-- Reviewed by: MS (Marcos Salazar)
-- Supports: SRS-220.9, SRS-401.4, SRS-404.3, SRS-404.6, SRS-502.6, SRS-505.2, SRS-506.2, SRS-508.3
-- Purpose: Stores each agenda item the source lists for a meeting, for towns whose source provides agenda items.
create table agenda_items (
  agenda_item_id BIGINT generated by default as identity primary key,
  meeting_id BIGINT not null references meetings (meeting_id),
  source_item_id VARCHAR(100) not null,
  sort_order INTEGER not null check (sort_order >= 0), -- position in the source's agenda
  title VARCHAR(1000) not null,
  item_text TEXT, -- agenda text used for topic tagging
  baselined_at TIMESTAMPTZ, -- NULL until included in a successful check's baseline
  removed_at TIMESTAMPTZ, -- set when a successful check no longer lists it
  unique (meeting_id, source_item_id),
  unique (agenda_item_id, meeting_id) -- target of meeting_updates' composite FK
);

-- Function: mark_meeting_for_tagging (trigger)
-- Reviewed by: EG (Erick Gonzalez)
-- Supports: SRS-401.4 (Task 401.4-7), SRS-401.10
-- Purpose: Sets a meeting's topic_classification back to Pending when the
--          agenda that topic tagging reads changes: an agenda item is added or
--          deleted, or its item_text, sort_order or removed_at changes. Saving
--          an item with the same values, as every retrieval does, changes
--          nothing, so only new or changed agenda text is tagged again.
--          lib/tagPendingMeetings.ts tags Pending meetings after each
--          scheduled check. Tags are never removed here; tagging replaces them.
-- Supabase: not in database/schema.sql; fired by the agenda_items_mark_for_tagging trigger.
create function public.mark_meeting_for_tagging () RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER
set
  search_path = pg_catalog,
  public -- Supabase: pin the search path (linter 0011)
  as $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.meeting_id = OLD.meeting_id
       AND NEW.item_text IS NOT DISTINCT FROM OLD.item_text
       AND NEW.sort_order IS NOT DISTINCT FROM OLD.sort_order
       AND NEW.removed_at IS NOT DISTINCT FROM OLD.removed_at THEN
      RETURN NULL;
    END IF;
    UPDATE meetings SET topic_classification = 'Pending'
    WHERE meeting_id IN (NEW.meeting_id, OLD.meeting_id) AND topic_classification <> 'Pending';
  ELSIF TG_OP = 'INSERT' THEN
    UPDATE meetings SET topic_classification = 'Pending'
    WHERE meeting_id = NEW.meeting_id AND topic_classification <> 'Pending';
  ELSE
    UPDATE meetings SET topic_classification = 'Pending'
    WHERE meeting_id = OLD.meeting_id AND topic_classification <> 'Pending';
  END IF;
  RETURN NULL;
END;
$$;

create trigger agenda_items_mark_for_tagging
after insert or update or delete on agenda_items for each row
execute function public.mark_meeting_for_tagging ();

-- Table: meeting_recordings
-- Reviewed by: MS (Marcos Salazar)
-- Supports: SRS-220.3, SRS-220.10, SRS-403.1, SRS-404.3, SRS-502.7
-- Purpose: Stores each recording link published for a meeting, for towns whose source provides recordings.
create table meeting_recordings (
  recording_id BIGINT generated by default as identity primary key,
  meeting_id BIGINT not null references meetings (meeting_id),
  recording_url VARCHAR(2048) not null check (recording_url ~* '^https?://'),
  baselined_at TIMESTAMPTZ, -- NULL until included in a successful check's baseline
  unique (meeting_id, recording_url),
  unique (recording_id, meeting_id) -- target of meeting_updates' composite FK
);

-- =============================================================================
-- 3. Interest Matching, Alerts & Digest
-- =============================================================================
-- Table: meeting_topics
-- Reviewed by: EG (Erick Gonzalez)
-- Supports: SRS-401.1, SRS-401.4, SRS-401.5, SRS-408.11
-- Purpose: Stores each topic tag assigned to a meeting and the agenda text that produced it.
create table meeting_topics (
  meeting_id BIGINT not null references meetings (meeting_id) on delete CASCADE,
  topic_id INTEGER not null references topics (topic_id),
  evidence_text TEXT not null check (btrim(evidence_text) <> ''), -- shown as the matching reason
  primary key (meeting_id, topic_id)
);

-- Function: replace_meeting_topics
-- Reviewed by: EG (Erick Gonzalez)
-- Supports: SRS-401.4, SRS-402.1
-- Purpose: Replaces a meeting's topic tags with the given list and marks the
--          meeting Classified, in one transaction. p_tags is a JSON array of
--          {"topic_id", "evidence_text"}; an empty array removes every tag
--          (agenda text that matches no topic). p_agenda is the JSON array of
--          {"agenda_item_id", "item_text"} the tags were computed from, in
--          sort_order, agenda_item_id order. Locking the meeting row first makes
--          overlapping runs check one at a time; a run whose agenda is no longer
--          the meeting's current agenda saves nothing and returns false, so tags
--          from older text never replace tags from newer text. Once the tags
--          are saved, residents the meeting just became relevant to get their
--          upcoming-meeting alert (add_upcoming_alerts, SRS-402.1).
-- Supabase: not in database/schema.sql; called by lib/meetingTagging.ts.
create function public.replace_meeting_topics (p_meeting_id BIGINT, p_tags JSONB, p_agenda JSONB) RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER
set
  search_path = pg_catalog,
  public -- Supabase: pin the search path (linter 0011)
  as $$
BEGIN
  IF p_tags IS NULL OR jsonb_typeof(p_tags) <> 'array' THEN
    RAISE EXCEPTION 'p_tags must be a JSON array';
  END IF;

  PERFORM 1 FROM meetings WHERE meeting_id = p_meeting_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Meeting % not found', p_meeting_id;
  END IF;

  IF (
    SELECT coalesce(
      jsonb_agg(jsonb_build_object('agenda_item_id', agenda_item_id, 'item_text', item_text) ORDER BY sort_order, agenda_item_id),
      '[]'::jsonb
    )
    FROM agenda_items
    WHERE meeting_id = p_meeting_id AND removed_at IS NULL
  ) IS DISTINCT FROM p_agenda THEN
    RETURN false;
  END IF;

  DELETE FROM meeting_topics WHERE meeting_id = p_meeting_id;

  INSERT INTO meeting_topics (meeting_id, topic_id, evidence_text)
  SELECT p_meeting_id, (tag ->> 'topic_id')::INTEGER, tag ->> 'evidence_text'
  FROM jsonb_array_elements(p_tags) AS tag;

  UPDATE meetings SET topic_classification = 'Classified' WHERE meeting_id = p_meeting_id;

  -- A new tag can make a future meeting relevant to town and topic followers
  -- now, so they get the upcoming-meeting alert without waiting for the next
  -- check (SRS-402.1).
  PERFORM add_upcoming_alerts(ARRAY[p_meeting_id]);
  RETURN true;
END;
$$;

-- Supabase: only the API routes (service role) may run it, never the anon key.
revoke all on function public.replace_meeting_topics (BIGINT, JSONB, JSONB) from public, anon, authenticated;

grant execute on function public.replace_meeting_topics (BIGINT, JSONB, JSONB) to service_role;

-- Function: mark_meeting_unavailable
-- Reviewed by: EG (Erick Gonzalez)
-- Supports: SRS-401.10
-- Purpose: Marks a meeting with no agenda text to classify as Unavailable and
--          removes its topic tags, in one transaction, so the meeting no longer
--          matches on agenda text that is gone. p_agenda is the JSON array of
--          {"agenda_item_id", "item_text"} that was read, in sort_order,
--          agenda_item_id order. Locking the meeting row first makes overlapping
--          runs check one at a time; a run whose agenda is no longer the
--          meeting's current agenda saves nothing and returns false, so a late
--          run never removes tags from newer text. replace_meeting_topics marks
--          the meeting Classified once agenda text is available.
-- Supabase: not in database/schema.sql; called by lib/meetingTagging.ts.
create function public.mark_meeting_unavailable (p_meeting_id BIGINT, p_agenda JSONB) RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER
set
  search_path = pg_catalog,
  public -- Supabase: pin the search path (linter 0011)
  as $$
BEGIN
  PERFORM 1 FROM meetings WHERE meeting_id = p_meeting_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Meeting % not found', p_meeting_id;
  END IF;

  IF (
    SELECT coalesce(
      jsonb_agg(jsonb_build_object('agenda_item_id', agenda_item_id, 'item_text', item_text) ORDER BY sort_order, agenda_item_id),
      '[]'::jsonb
    )
    FROM agenda_items
    WHERE meeting_id = p_meeting_id AND removed_at IS NULL
  ) IS DISTINCT FROM p_agenda THEN
    RETURN false;
  END IF;

  DELETE FROM meeting_topics WHERE meeting_id = p_meeting_id;

  UPDATE meetings SET topic_classification = 'Unavailable' WHERE meeting_id = p_meeting_id;
  RETURN true;
END;
$$;

-- Supabase: only the API routes (service role) may run it, never the anon key.
revoke all on function public.mark_meeting_unavailable (BIGINT, JSONB) from public, anon, authenticated;

grant execute on function public.mark_meeting_unavailable (BIGINT, JSONB) to service_role;

-- Table: user_followed_meetings
-- Reviewed by: EG (Erick Gonzalez)
-- Supports: SRS-401.2, SRS-404.1, SRS-404.2, SRS-405.1, SRS-408.1, SRS-501.1
-- Purpose: Stores the individual meetings each resident follows directly.
create table user_followed_meetings (
  user_id UUID not null references user_accounts (user_id) on delete CASCADE,
  meeting_id BIGINT not null references meetings (meeting_id),
  primary key (user_id, meeting_id)
);

-- View: effective_followed_towns
-- Reviewed by: KJ (Kailun Ju)
-- Supports: SRS-108.2, SRS-108.4
-- Purpose: Every town a user follows: the towns they follow themselves
--          (user_followed_towns) and the towns shared by the organization they
--          are a member of (organization_followed_towns, UR-108), once each.
--          Membership is read on every query, so a member removed from the
--          organization stops following its shared towns at once, and their
--          own follows stay (SRS-108.4). The matching and alert functions read
--          follows from here, so shared towns count as followed everywhere.
-- Supabase: security_invoker, so it never reads more than its caller may.
create view public.effective_followed_towns
with
  (security_invoker = true) as
select
  uft.user_id,
  uft.town_id
from
  user_followed_towns uft
union
select
  om.user_id,
  oft.town_id
from
  organization_members om
  join organization_followed_towns oft on oft.organization_id = om.organization_id;

-- Supabase: only the API routes (service role) may read it, never the anon key.
revoke all on public.effective_followed_towns from public, anon, authenticated;

grant select on public.effective_followed_towns to service_role;

-- View: effective_followed_topics
-- Reviewed by: KJ (Kailun Ju)
-- Supports: SRS-108.2, SRS-108.4
-- Purpose: Every topic a user follows, personally or through their
--          organization, once each; the same rule as effective_followed_towns.
create view public.effective_followed_topics
with
  (security_invoker = true) as
select
  uftp.user_id,
  uftp.topic_id
from
  user_followed_topics uftp
union
select
  om.user_id,
  oftp.topic_id
from
  organization_members om
  join organization_followed_topics oftp on oftp.organization_id = om.organization_id;

-- Supabase: only the API routes (service role) may read it, never the anon key.
revoke all on public.effective_followed_topics from public, anon, authenticated;

grant select on public.effective_followed_topics to service_role;

-- Function: match_meetings_for_user
-- Reviewed by: EG (Erick Gonzalez)
-- Supports: SRS-401.1, SRS-401.2, SRS-108.2
-- Purpose: Returns the meetings relevant to a user: meetings in the user's
--          followed towns that have at least one of the user's followed topic
--          tags, or meetings the user follows directly. Every check is an
--          EXISTS on meetings alone, so a meeting that qualifies more than one
--          way is returned once. Removed towns and topics never match through
--          town and topic, even if a follow row still exists; a directly
--          followed meeting is returned even if its town was removed. Follows
--          are read on every call, so the latest saved choices always apply.
--          Followed towns and topics include the ones shared by the user's
--          organization (effective_followed_towns and _topics, SRS-108.2).
-- Supabase: not in database/schema.sql; called by the matching API route.
-- Defined after user_followed_meetings because a SQL function's body is
-- checked against existing tables when it is created.
create function public.match_meetings_for_user (p_user_id UUID) RETURNS SETOF meetings LANGUAGE sql STABLE SECURITY INVOKER
set
  search_path = pg_catalog,
  public -- Supabase: pin the search path (linter 0011)
  as $$
  SELECT m.*
  FROM meetings m
  WHERE (
    EXISTS (
      SELECT 1
      FROM effective_followed_towns uft
      JOIN towns t
        ON t.town_id = uft.town_id AND t.removed_at IS NULL
      WHERE uft.user_id = p_user_id AND uft.town_id = m.town_id
    )
    AND EXISTS (
      SELECT 1
      FROM meeting_topics mt
      JOIN effective_followed_topics uftp
        ON uftp.topic_id = mt.topic_id AND uftp.user_id = p_user_id
      JOIN topics tp
        ON tp.topic_id = mt.topic_id AND tp.removed_at IS NULL
      WHERE mt.meeting_id = m.meeting_id
    )
  )
  OR EXISTS (
    SELECT 1
    FROM user_followed_meetings ufm
    WHERE ufm.user_id = p_user_id AND ufm.meeting_id = m.meeting_id
  )
  ORDER BY m.start_at;
$$;

-- Supabase: only the API routes (service role) may run it, never the anon key.
revoke all on function public.match_meetings_for_user (UUID) from public, anon, authenticated;

grant execute on function public.match_meetings_for_user (UUID) to service_role;

-- Function: match_meetings_with_reasons
-- Reviewed by: EG (Erick Gonzalez)
-- Supports: SRS-401.5, SRS-501.1, SRS-108.2
-- Purpose: Returns the same meetings as match_meetings_for_user, each as a
--          JSON object holding the meeting's columns, meeting_time_zone (its
--          town's, for local start times on the dashboard), and why it matched:
--          town (the meeting's town name), matched_topics (the user's followed,
--          non-removed topic tags on the meeting, each with the agenda text that
--          produced it, sorted by topic name) and followed_directly. Tags are
--          listed only when the meeting is in a followed, non-removed town, so a
--          meeting returned only because it is followed directly has an empty
--          list. Which meetings match is decided only by match_meetings_for_user.
-- Supabase: not in database/schema.sql; called by the matching API route.
create function public.match_meetings_with_reasons (p_user_id UUID) RETURNS SETOF JSONB LANGUAGE sql STABLE SECURITY INVOKER
set
  search_path = pg_catalog,
  public -- Supabase: pin the search path (linter 0011)
  as $$
  SELECT to_jsonb(m) || jsonb_build_object(
    'town', t.name,
    'meeting_time_zone', t.meeting_time_zone,
    'matched_topics', CASE
      WHEN t.removed_at IS NULL AND EXISTS (
        SELECT 1
        FROM effective_followed_towns uft
        WHERE uft.user_id = p_user_id AND uft.town_id = m.town_id
      )
      THEN COALESCE((
        SELECT jsonb_agg(
          jsonb_build_object('topic', tp.name, 'evidence_text', mt.evidence_text)
          ORDER BY tp.name
        )
        FROM meeting_topics mt
        JOIN effective_followed_topics uftp
          ON uftp.topic_id = mt.topic_id AND uftp.user_id = p_user_id
        JOIN topics tp
          ON tp.topic_id = mt.topic_id AND tp.removed_at IS NULL
        WHERE mt.meeting_id = m.meeting_id
      ), '[]'::jsonb)
      ELSE '[]'::jsonb
    END,
    'followed_directly', EXISTS (
      SELECT 1
      FROM user_followed_meetings ufm
      WHERE ufm.user_id = p_user_id AND ufm.meeting_id = m.meeting_id
    )
  )
  FROM public.match_meetings_for_user(p_user_id) m
  JOIN towns t ON t.town_id = m.town_id
  ORDER BY m.start_at;
$$;

-- Supabase: only the API routes (service role) may run it, never the anon key.
revoke all on function public.match_meetings_with_reasons (UUID) from public, anon, authenticated;

grant execute on function public.match_meetings_with_reasons (UUID) to service_role;

-- Function: unsuccessful_check_towns
-- Reviewed by: EG (Erick Gonzalez)
-- Supports: SRS-401.11, SRS-401.3, SRS-501.4, SRS-108.2
-- Purpose: Returns the towns of the user's required checks (Definition 15)
--          whose most recent finished check was not successful, each as a
--          JSON object holding town_id and name, sorted by name, each town
--          once. Those towns are each followed, non-removed town and the
--          non-removed town of each meeting the user follows directly (#510):
--          a failed check there means that meeting may be out of date even
--          when the town itself is not followed. The most recent finished check is
--          the ended one that started last; a check still running is not
--          counted until it ends. A check is successful when it has ended and
--          none of its source_check_collections rows is 'Failed' (Definition
--          10). A town with no finished check is returned too, because there
--          is no successful check to show for it. An empty result means every
--          required check was successful.
-- Supabase: not in database/schema.sql; called by the matching API route.
create function public.unsuccessful_check_towns (p_user_id UUID) RETURNS SETOF JSONB LANGUAGE sql STABLE SECURITY INVOKER
set
  search_path = pg_catalog,
  public -- Supabase: pin the search path (linter 0011)
  as $$
  SELECT jsonb_build_object('town_id', t.town_id, 'name', t.name)
  FROM towns t
  LEFT JOIN LATERAL (
    SELECT sc.check_id
    FROM source_checks sc
    WHERE sc.town_id = t.town_id AND sc.ended_at IS NOT NULL
    ORDER BY sc.started_at DESC, sc.check_id DESC
    LIMIT 1
  ) latest ON true
  WHERE t.removed_at IS NULL
    AND (
      EXISTS (
        SELECT 1
        FROM effective_followed_towns uft
        WHERE uft.user_id = p_user_id AND uft.town_id = t.town_id
      )
      OR EXISTS (
        SELECT 1
        FROM user_followed_meetings ufm
        JOIN meetings m ON m.meeting_id = ufm.meeting_id
        WHERE ufm.user_id = p_user_id AND m.town_id = t.town_id
      )
    )
    AND (
      latest.check_id IS NULL
      OR EXISTS (
        SELECT 1
        FROM source_check_collections cc
        WHERE cc.check_id = latest.check_id AND cc.result = 'Failed'
      )
    )
  ORDER BY t.name, t.town_id;
$$;

-- Supabase: only the API routes (service role) may run it, never the anon key.
revoke all on function public.unsuccessful_check_towns (UUID) from public, anon, authenticated;

grant execute on function public.unsuccessful_check_towns (UUID) to service_role;

-- Table: meeting_updates
-- Reviewed by: EG (Erick Gonzalez)
-- Supports: SRS-402.3, SRS-402.7, SRS-403.1, SRS-403.2, SRS-404.3, SRS-404.6, SRS-405.1, SRS-405.3, SRS-406.2, SRS-406.3, SRS-408.2, SRS-408.4, SRS-503.2, SRS-503.4
-- Purpose: Stores one record per new meeting or monitored change, shared by every resident it is relevant to.
create table meeting_updates (
  update_id BIGINT generated by default as identity primary key,
  meeting_id BIGINT not null references meetings (meeting_id),
  -- Email type (Definition 11) is derived from update_type:
  --   New meeting / Start time / Location / Online link / Cancellation -> Upcoming meetings and schedule changes
  --   Agenda item added/removed, Document published (non-Minutes)      -> Agenda items and other meeting materials
  --   Document published (Minutes), Recording published                -> Available minutes and recordings
  update_type VARCHAR(30) not null check (
    update_type in (
      'New meeting',
      'Start time changed',
      'Location changed',
      'Online link changed',
      'Cancellation changed',
      'Agenda item added',
      'Agenda item removed',
      'Document published',
      'Recording published'
    )
  ),
  detected_at TIMESTAMPTZ not null default now(),
  previous_value TEXT, -- NULL for additions
  new_value TEXT, -- NULL for removals
  document_id BIGINT, -- changed item, when it is a document
  agenda_item_id BIGINT, -- changed item, when it is an agenda item
  recording_id BIGINT, -- changed item, when it is a recording
  unique (update_id, meeting_id), -- target of user_alerts' composite FK
  -- The changed item must belong to the same meeting as the update.
  foreign KEY (document_id, meeting_id) references documents (document_id, meeting_id),
  foreign KEY (agenda_item_id, meeting_id) references agenda_items (agenda_item_id, meeting_id),
  foreign KEY (recording_id, meeting_id) references meeting_recordings (recording_id, meeting_id),
  -- Exactly the item column that matches the update type is filled in.
  check (
    (update_type = 'Document published') = (document_id is not null)
  ),
  check (
    (
      update_type in ('Agenda item added', 'Agenda item removed')
    ) = (agenda_item_id is not null)
  ),
  check (
    (update_type = 'Recording published') = (recording_id is not null)
  )
);

-- Function: process_successful_check
-- Reviewed by: EG (Erick Gonzalez)
-- Supports: SRS-402.1, SRS-402.3, SRS-404.3, SRS-404.5, SRS-404.6, SRS-404.9, SRS-404.10
-- Purpose: Runs once at the end of a successful check of a town. For each of
--          the town's meetings it records one meeting_updates row for each
--          schedule detail (start time, location, online link, cancellation)
--          that differs from the meeting's comparison baseline (SRS-404.6),
--          then saves the meeting's current values as its baseline
--          (SRS-404.5). It then marks the town's documents, agenda items, and
--          recordings that are not yet in a baseline as baselined. It all runs
--          in one transaction, so a record is never saved without its baseline
--          moving, and running it again finds nothing new. A check that has
--          not ended, or has a Failed collection, is not successful
--          (Definition 10) and changes nothing, so the previous baseline is
--          kept (SRS-404.9). A meeting with no baseline gets one and records
--          nothing, because there is no previous value to compare against.
--          Start times are stored as UTC ISO 8601 text and cancellation as
--          true/false.
--          Change alerts (SRS-402.3): each of those schedule updates gets one
--          user_alerts row for every resident the meeting is relevant to
--          (relevant_residents).
--          New material (SRS-404.3): each document, agenda item, and recording
--          not yet in a baseline gets one update ('Document published',
--          'Agenda item added', 'Recording published', with its title or link
--          as new_value), and each update gets one user_alerts row for every
--          resident the meeting is relevant to (Definition 6: a followed,
--          non-removed town plus a followed, non-removed topic tag, or a
--          meeting followed directly). This only happens for a meeting an
--          earlier successful check of the town already covered, meaning one
--          that ended after the meeting was first retrieved. Material found in
--          a meeting's first retrieval just joins the baseline (SRS-404.10).
--          Agenda items already removed at the source are not announced.
--          Recordings are announced only once an earlier successful check of
--          the town read them: the first read is the town's recording baseline,
--          so turning recordings on for a town announces none of the recordings
--          it already had (SRS-220.10, SRS-404.10).
--          Upcoming meetings (SRS-402.1): add_upcoming_alerts runs for every
--          meeting of the town, so a meeting that became relevant since the
--          last check (a new meeting, or a new follow) gets its alert now.
--          Two runs for the same town never overlap: the second waits for the
--          first to finish, so each change is recorded and alerted once even if
--          two checks end at the same time (bug #806). Other towns don't wait.
-- Supabase: not in database/schema.sql; runTownRetrieval calls it after a fully
--           successful run. Only the service role may run it.
create function public.process_successful_check (p_check_id BIGINT) RETURNS void LANGUAGE plpgsql SECURITY INVOKER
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

-- Table: user_alerts
-- Reviewed by: EG (Erick Gonzalez)
-- Supports: SRS-402.1, SRS-402.3, SRS-403.1, SRS-404.2, SRS-404.3, SRS-405.1, SRS-405.6, SRS-406.2, SRS-407.4, SRS-407.5, SRS-501.6, SRS-502.1, SRS-503.1
-- Purpose: Stores each in-app alert delivered to a resident about a meeting,
--          and when the resident marked it as seen (read_at).
create table user_alerts (
  alert_id BIGINT generated by default as identity primary key,
  user_id UUID not null references user_accounts (user_id) on delete CASCADE,
  meeting_id BIGINT not null references meetings (meeting_id),
  update_id BIGINT, -- NULL = upcoming-meeting alert (SRS-402.1)
  created_at TIMESTAMPTZ not null default now(),
  read_at TIMESTAMPTZ, -- NULL = not seen yet (SRS-405.6)
  foreign KEY (update_id, meeting_id) references meeting_updates (update_id, meeting_id),
  unique (user_id, update_id) -- one in-app alert per resident per update (SRS-405.1)
);

-- Function: relevant_residents
-- Reviewed by: EG (Erick Gonzalez)
-- Supports: SRS-402.1, SRS-402.3, SRS-403.1, SRS-404.3, SRS-108.2
-- Purpose: Returns each resident one of the given meetings is relevant to,
--          once per resident and meeting (Definition 6): the resident follows
--          the meeting directly, or follows its town (not removed) and one of
--          its topic tags (topic not removed). Every alert uses this one rule.
--          Towns and topics shared by the resident's organization count as
--          followed (effective_followed_towns and _topics, SRS-108.2).
-- Supabase: not in database/schema.sql; called by process_successful_check
--           and add_upcoming_alerts. Only the service role may run it.
create function public.relevant_residents (p_meeting_ids BIGINT[]) RETURNS table (user_id UUID, meeting_id BIGINT) LANGUAGE sql STABLE SECURITY INVOKER
set
  search_path = pg_catalog,
  public -- Supabase: pin the search path (linter 0011)
  as $$
  SELECT ufm.user_id, ufm.meeting_id
  FROM user_followed_meetings ufm
  WHERE ufm.meeting_id = ANY (p_meeting_ids)
  UNION
  SELECT uft.user_id, m.meeting_id
  FROM meetings m
  JOIN effective_followed_towns uft ON uft.town_id = m.town_id
  JOIN towns t ON t.town_id = uft.town_id AND t.removed_at IS NULL
  WHERE m.meeting_id = ANY (p_meeting_ids)
    AND EXISTS (
      SELECT 1
      FROM meeting_topics mtp
      JOIN effective_followed_topics uftp
        ON uftp.topic_id = mtp.topic_id AND uftp.user_id = uft.user_id
      JOIN topics tp ON tp.topic_id = mtp.topic_id AND tp.removed_at IS NULL
      WHERE mtp.meeting_id = m.meeting_id
    );
$$;

-- Supabase: only the service role may run it, never the anon key.
revoke all on function public.relevant_residents (BIGINT[]) from public, anon, authenticated;

grant execute on function public.relevant_residents (BIGINT[]) to service_role;

-- Function: add_upcoming_alerts
-- Reviewed by: EG (Erick Gonzalez)
-- Supports: SRS-402.1, SRS-402.4
-- Purpose: Gives each resident one upcoming-meeting alert (a user_alerts row
--          with no update) for each of the given meetings that is upcoming
--          (a start time in the future, not canceled, still listed by the
--          source) and relevant to them. user_alerts_upcoming_uq keeps it to
--          one per resident per meeting, so calling it again adds nothing; the
--          first call that finds the meeting relevant is the one that counts.
--          A meeting with no start time is never upcoming (SRS-402.4). A
--          resident who already has a schedule-change alert for the meeting
--          is skipped: it was already relevant to them, so a meeting that is
--          un-canceled or moved into the future shows one alert, not two.
-- Supabase: not in database/schema.sql; called by process_successful_check
--           and replace_meeting_topics. Only the service role may run it.
create function public.add_upcoming_alerts (p_meeting_ids BIGINT[]) RETURNS void LANGUAGE sql VOLATILE SECURITY INVOKER
set
  search_path = pg_catalog,
  public -- Supabase: pin the search path (linter 0011)
  as $$
  INSERT INTO user_alerts (user_id, meeting_id)
  SELECT rr.user_id, rr.meeting_id
  FROM relevant_residents(ARRAY(
    SELECT mt.meeting_id
    FROM meetings mt
    WHERE mt.meeting_id = ANY (p_meeting_ids)
      AND mt.start_at > now() AND NOT mt.is_canceled AND mt.unlisted_at IS NULL
  )) rr
  WHERE NOT EXISTS (
    SELECT 1
    FROM user_alerts ua
    JOIN meeting_updates mu ON mu.update_id = ua.update_id
    WHERE ua.user_id = rr.user_id AND ua.meeting_id = rr.meeting_id
      AND mu.update_type IN ('Start time changed', 'Location changed', 'Online link changed', 'Cancellation changed')
  )
  ON CONFLICT DO NOTHING;
$$;

-- Supabase: only the service role may run it, never the anon key.
revoke all on function public.add_upcoming_alerts (BIGINT[]) from public, anon, authenticated;

grant execute on function public.add_upcoming_alerts (BIGINT[]) to service_role;

-- Function: list_user_alerts
-- Reviewed by: EG (Erick Gonzalez)
-- Supports: SRS-402.1, SRS-402.2, SRS-402.7, SRS-403.1, SRS-403.2, SRS-404.3, SRS-405.6
-- Purpose: Returns a resident's in-app alerts for meeting updates, newest
--          first: what changed (update_type, previous_value, and new_value, e.g.
--          the old and new start time, or the new document's title), the kind
--          of material for a new document or recording (material_type: the
--          document type, or 'Recording'), the document's summary status and
--          the town's CivicClerk account and file id that lib/alerts.ts builds
--          the official PDF link from (SRS-403.2), when it was found, and the meeting with its town
--          and town time zone so the page can show local times. An
--          upcoming-meeting alert (SRS-402.1) has no update, so its
--          update_type and the update's values are NULL and detected_at is
--          when the alert was created. read_at is when the resident marked the
--          alert as seen, NULL while it is new (SRS-405.6). Unseen alerts come
--          first, then seen ones, each newest first, up to 100 in all.
--          Each alert also carries the meeting's governing body (the catalog
--          name, or the name the source sent when no catalog body matched),
--          location, online link, and official source link, which an
--          upcoming-meeting alert shows (SRS-402.2), and whether the meeting
--          is canceled now, so the page doesn't offer to join a canceled one.
-- Supabase: not in database/schema.sql; called by GET /api/alerts. Only the
--           service role may run it.
create function public.list_user_alerts (p_user_id UUID) RETURNS table (
  alert_id BIGINT,
  created_at TIMESTAMPTZ,
  update_type VARCHAR(30),
  previous_value TEXT,
  new_value TEXT,
  material_type VARCHAR(10),
  summary_status VARCHAR(10),
  source_account_id VARCHAR(100),
  source_file_id VARCHAR(100),
  detected_at TIMESTAMPTZ,
  meeting_id BIGINT,
  meeting_title VARCHAR(500),
  start_at TIMESTAMPTZ,
  town VARCHAR,
  meeting_time_zone VARCHAR,
  read_at TIMESTAMPTZ,
  governing_body VARCHAR,
  location VARCHAR(500),
  online_link VARCHAR(2048),
  source_url VARCHAR(2048),
  is_canceled BOOLEAN
) LANGUAGE sql STABLE SECURITY INVOKER
set
  search_path = pg_catalog,
  public -- Supabase: pin the search path (linter 0011)
  as $$
  SELECT ua.alert_id, ua.created_at, mu.update_type, mu.previous_value, mu.new_value,
         CASE WHEN mu.recording_id IS NOT NULL THEN 'Recording' ELSE d.document_type END,
         d.summary_status, t.source_account_id, d.source_file_id,
         COALESCE(mu.detected_at, ua.created_at), m.meeting_id, m.title, m.start_at, t.name, t.meeting_time_zone,
         ua.read_at, COALESCE(gb.name, m.source_body_name), m.location, m.online_link, m.source_url,
         m.is_canceled
  FROM user_alerts ua
  LEFT JOIN meeting_updates mu ON mu.update_id = ua.update_id AND mu.meeting_id = ua.meeting_id
  LEFT JOIN documents d ON d.document_id = mu.document_id
  JOIN meetings m ON m.meeting_id = ua.meeting_id
  JOIN towns t ON t.town_id = m.town_id
  LEFT JOIN governing_bodies gb ON gb.body_id = m.body_id
  WHERE ua.user_id = p_user_id
  ORDER BY (ua.read_at IS NOT NULL), ua.created_at DESC, ua.alert_id DESC -- unseen first, so seen alerts never push them past the limit
  LIMIT 100;
$$;

-- Supabase: only the API routes (service role) may run it, never the anon key.
revoke all on function public.list_user_alerts (UUID) from public, anon, authenticated;

grant execute on function public.list_user_alerts (UUID) to service_role;

-- Function: mark_alerts_seen
-- Reviewed by: EG (Erick Gonzalez)
-- Supports: SRS-405.6
-- Purpose: Marks the given alerts as seen for one resident and returns how
--          many were newly marked. Alerts that belong to someone else, or were
--          already seen, are left alone, so a repeated request changes nothing.
-- Supabase: not in database/schema.sql; called by POST /api/alerts/seen. Only
--           the service role may run it.
create function public.mark_alerts_seen (p_user_id UUID, p_alert_ids BIGINT[]) RETURNS INTEGER LANGUAGE sql VOLATILE SECURITY INVOKER
set
  search_path = pg_catalog,
  public -- Supabase: pin the search path (linter 0011)
  as $$
  WITH marked AS (
    UPDATE user_alerts
    SET read_at = now()
    WHERE user_id = p_user_id AND alert_id = ANY (p_alert_ids) AND read_at IS NULL
    RETURNING 1
  )
  SELECT count(*)::INTEGER FROM marked;
$$;

-- Supabase: only the API routes (service role) may run it, never the anon key.
revoke all on function public.mark_alerts_seen (UUID, BIGINT[]) from public, anon, authenticated;

grant execute on function public.mark_alerts_seen (UUID, BIGINT[]) to service_role;

-- Table: email_preferences
-- Reviewed by: EG (Erick Gonzalez)
-- Supports: SRS-406.1, SRS-406.2, SRS-406.3, SRS-407.1, SRS-407.2, SRS-407.3, SRS-407.5, SRS-408.1, SRS-408.7, SRS-408.8, SRS-408.9
-- Purpose: Stores each resident's delivery choice per email type, pause/off state, and digest time zone.
create table email_preferences (
  user_id UUID primary key references user_accounts (user_id) on delete CASCADE,
  upcoming_delivery VARCHAR(15) not null -- Upcoming meetings and schedule changes
  check (
    upcoming_delivery in ('Individual', 'Weekly digest', 'Both')
  ),
  materials_delivery VARCHAR(15) not null -- Agenda items and other meeting materials
  check (
    materials_delivery in ('Individual', 'Weekly digest', 'Both')
  ),
  records_delivery VARCHAR(15) not null -- Available minutes and recordings
  check (
    records_delivery in ('Individual', 'Weekly digest', 'Both')
  ),
  delivery_state VARCHAR(10) not null default 'Active' check (delivery_state in ('Active', 'Paused', 'Off')),
  paused_until TIMESTAMPTZ,
  digest_time_zone VARCHAR(64) not null default 'America/New_York' check (is_valid_time_zone (digest_time_zone)),
  check (
    (delivery_state = 'Paused') = (paused_until is not null)
  )
);

-- Table: weekly_digests
-- Reviewed by: EG (Erick Gonzalez)
-- Supports: SRS-408.1, SRS-408.2, SRS-408.10, SRS-NFR-3
-- Purpose: Stores each resident's weekly digest occurrence and the reporting period it covers.
create table weekly_digests (
  digest_id BIGINT generated by default as identity primary key,
  user_id UUID not null references user_accounts (user_id) on delete CASCADE,
  period_start TIMESTAMPTZ not null, -- previous scheduled digest (inclusive)
  scheduled_for TIMESTAMPTZ not null, -- Sunday 6:00 PM in digest_time_zone (exclusive end)
  unique (user_id, scheduled_for), -- one digest per resident per week
  check (period_start < scheduled_for)
);

-- Table: email_submissions
-- Reviewed by: EG (Erick Gonzalez)
-- Supports: SRS-405.2, SRS-405.4, SRS-405.5, SRS-406.2, SRS-407.1, SRS-407.2, SRS-407.5, SRS-408.1, SRS-NFR-2, SRS-NFR-3
-- Purpose: Stores each email handed to the email service, for an individual alert or a weekly digest, and the service's response.
create table email_submissions (
  submission_id BIGINT generated by default as identity primary key,
  alert_id BIGINT references user_alerts (alert_id) on delete CASCADE,
  digest_id BIGINT references weekly_digests (digest_id) on delete CASCADE,
  status VARCHAR(12) not null default 'Submitted' check (
    status in ('Submitted', 'Accepted', 'Rejected', 'Unresolved')
  ),
  submitted_at TIMESTAMPTZ not null default now(),
  responded_at TIMESTAMPTZ, -- when the service accepted or rejected it
  check (num_nonnulls (alert_id, digest_id) = 1), -- an email is for an alert or a digest, not both
  check (
    (status in ('Accepted', 'Rejected')) = (responded_at is not null)
  )
);

-- =============================================================================
-- 4. Officials & Contact Extractions
-- =============================================================================
-- Table: extractions
-- Reviewed by: AO (Aderly Ortiz)
-- Supports: SRS-301.4, SRS-302.3, SRS-303.1, SRS-303.2, SRS-303.3, SRS-303.4, SRS-304.1, SRS-304.2, SRS-304.3, SRS-305.4, SRS-306.1, SRS-306.2, SRS-306.3, SRS-307.1, SRS-307.2, SRS-307.3, SRS-307.6, SRS-310.2
-- Purpose: Stores each user's request to extract officials from a document, its status, and its failure cause.
create table extractions (
  extraction_id BIGINT generated by default as identity primary key,
  user_id UUID not null references user_accounts (user_id) on delete CASCADE,
  document_id BIGINT references documents (document_id) on delete set null, -- NULL = source no longer available (SRS-303.3)
  source_document_title VARCHAR(500) not null, -- kept so SRS-303.1 still works after the document is gone
  status VARCHAR(12) not null default 'Queued' check (
    status in ('Queued', 'Processing', 'Completed', 'Failed')
  ),
  failure_cause VARCHAR(20) check (
    failure_cause in (
      'Unreadable file',
      'File too large',
      'Missing source file',
      'Other'
    )
  ),
  requested_at TIMESTAMPTZ not null default now(),
  completed_at TIMESTAMPTZ, -- "date and time the extraction was performed"
  check ((status = 'Failed') = (failure_cause is not null)),
  check (
    (status in ('Completed', 'Failed')) = (completed_at is not null)
  ),
  check (
    completed_at is null
    or completed_at >= requested_at
  )
);

-- Table: officials
-- Reviewed by: AO (Aderly Ortiz)
-- Supports: SRS-311.1, SRS-311.2, SRS-504.1, SRS-504.2, SRS-505.1, SRS-505.2, SRS-505.3, SRS-506.2, SRS-508.2
-- Purpose: Stores the shared, de-duplicated list of officials with their most recently found title, role, and contact details.
create table officials (
  official_id BIGINT generated by default as identity primary key,
  body_id INTEGER not null references governing_bodies (body_id), -- body of the source document's meeting
  full_name VARCHAR(150) not null check (btrim(full_name) <> ''),
  title VARCHAR(150), -- NULL = unavailable
  role VARCHAR(150),
  email VARCHAR(254),
  phone VARCHAR(30),
  details_document_id BIGINT not null references documents (document_id) -- document that supplied the current details
);

-- Table: official_sources
-- Reviewed by: AO (Aderly Ortiz)
-- Supports: SRS-311.1, SRS-311.2
-- Purpose: Stores every source document each shared official was found in.
create table official_sources (
  official_id BIGINT not null references officials (official_id) on delete CASCADE,
  document_id BIGINT not null references documents (document_id),
  primary key (official_id, document_id)
);

-- Table: extracted_officials
-- Reviewed by: AO (Aderly Ortiz)
-- Supports: SRS-302.1, SRS-302.2, SRS-302.4, SRS-304.2, SRS-305.4, SRS-308.1, SRS-308.2, SRS-309.1, SRS-309.3, SRS-309.4, SRS-309.5, SRS-310.2
-- Purpose: Stores each official found by one user's extraction, exactly as extracted, private to that user.
create table extracted_officials (
  extracted_official_id BIGINT generated by default as identity primary key,
  extraction_id BIGINT not null references extractions (extraction_id) on delete CASCADE,
  full_name VARCHAR(150) not null check (btrim(full_name) <> ''),
  title VARCHAR(150), -- NULL = "Not found"
  role VARCHAR(150),
  email VARCHAR(254),
  phone VARCHAR(30)
);

-- =============================================================================
-- 5. Website & User Experience
-- =============================================================================
-- Table: official_votes
-- Reviewed by: YA (Yolanda Ampomah)
-- Supports: SRS-505.2, SRS-505.3
-- Purpose: Stores each official's recorded vote on an agenda item, for towns whose source publishes vote records.
create table official_votes (
  vote_id BIGINT generated by default as identity primary key,
  official_id BIGINT not null references officials (official_id) on delete CASCADE,
  agenda_item_id BIGINT not null references agenda_items (agenda_item_id),
  vote_value VARCHAR(10) not null check (
    vote_value in ('Yes', 'No', 'Abstain', 'Absent', 'Recused')
  ),
  unique (official_id, agenda_item_id)
);

-- =============================================================================
-- Indexes and partial unique constraints
-- =============================================================================
-- Case-insensitive uniqueness for sign-in email.
create unique INDEX user_accounts_email_uq on user_accounts (lower(email));

-- Catalog names are unique among entries still shown in selection lists (SRS-104.2, SRS-104.4).
create unique INDEX topics_active_name_uq on topics (lower(name))
where
  removed_at is null;

create unique INDEX towns_active_name_uq on towns (lower(name))
where
  removed_at is null;

create unique INDEX governing_bodies_active_name_uq on governing_bodies (town_id, lower(name))
where
  removed_at is null;

-- A merged official appears once per governing body (SRS-311.2).
create unique INDEX officials_name_body_uq on officials (body_id, lower(full_name));

-- A document or recording is announced only once (SRS-403.1).
create unique INDEX meeting_updates_document_published_uq on meeting_updates (document_id)
where
  update_type = 'Document published';

create unique INDEX meeting_updates_recording_published_uq on meeting_updates (recording_id)
where
  update_type = 'Recording published';

-- One upcoming-meeting alert per resident per meeting (SRS-402.1).
create unique INDEX user_alerts_upcoming_uq on user_alerts (user_id, meeting_id)
where
  update_id is null;

-- No second email once one is accepted, pending, or unresolved (SRS-405.2, SRS-405.5).
create unique INDEX email_submissions_alert_uq on email_submissions (alert_id)
where
  alert_id is not null
  and status <> 'Rejected';

create unique INDEX email_submissions_digest_uq on email_submissions (digest_id)
where
  digest_id is not null
  and status <> 'Rejected';

-- SRS-407.5. Older alerts have no delivery history. Leave them in-app only.
alter table public.user_alerts add column if not exists individual_email_suppressed boolean not null default true;

create or replace function public.capture_alert_suppression() returns trigger
language plpgsql security invoker set search_path = pg_catalog, public as $$
begin
  new.individual_email_suppressed := exists (
    select 1 from public.email_preferences
    where user_id = new.user_id and (
      delivery_state = 'Off' or (delivery_state = 'Paused' and paused_until > new.created_at)
    )
  );
  return new;
end;
$$;

create or replace trigger capture_alert_suppression before insert on public.user_alerts
for each row execute function public.capture_alert_suppression();

-- SRS-405.4. Only in-flight submissions need to be checked for lost writes.
create index if not exists email_submissions_pending_idx on public.email_submissions(submitted_at)
where status = 'Submitted';

-- SRS-405.2, 405.5. The partial unique indexes arbitrate concurrent jobs.
-- A null result means the caller has no submission to send.
create or replace function public.claim_email_submission(p_user_id uuid, p_alert_id bigint, p_digest_id bigint)
returns bigint language sql volatile security invoker set search_path = pg_catalog, public as $$
  -- The provider timeout is 10 seconds. Allow five minutes for a slow result
  -- write. Recover across all residents even if this job targets another email.
  update public.email_submissions set status = 'Unresolved'
  where status = 'Submitted' and submitted_at <= now() - interval '5 minutes';

  insert into public.email_submissions (alert_id, digest_id)
  select p_alert_id, p_digest_id
  where num_nonnulls(p_alert_id, p_digest_id) = 1 and (
    exists (select 1 from public.user_alerts
            where alert_id = p_alert_id and user_id = p_user_id and not individual_email_suppressed)
    or exists (select 1 from public.weekly_digests
               where digest_id = p_digest_id and user_id = p_user_id)
  )
  on conflict do nothing
  returning submission_id;
$$;

revoke all on function public.claim_email_submission(uuid,bigint,bigint) from public, anon, authenticated;
grant execute on function public.claim_email_submission(uuid,bigint,bigint) to service_role;

-- SRS-406.2. A pending type on the alert itself keeps the work in the same
-- transaction as the in-app alert. Null means no individual email is due.
alter table public.user_alerts add column if not exists pending_email_type text
  check (pending_email_type in ('upcoming', 'materials', 'records'));
create index if not exists user_alerts_pending_email_idx on public.user_alerts(alert_id)
  where pending_email_type is not null;

-- PostgreSQL runs BEFORE INSERT triggers in name order. The existing
-- capture_alert_suppression trigger records the pause/off state first.
create or replace function public.queue_individual_email() returns trigger
language plpgsql security invoker set search_path = pg_catalog, public as $$
declare
  category text := 'upcoming';
begin
  new.pending_email_type := null;
  if new.individual_email_suppressed then return new; end if;

  if new.update_id is not null then
    select case
      when mu.update_type = 'Recording published' or d.document_type = 'Minutes' then 'records'
      when mu.update_type in ('Agenda item added', 'Agenda item removed', 'Document published') then 'materials'
      else 'upcoming'
    end into category
    from public.meeting_updates mu
    left join public.documents d on d.document_id = mu.document_id
    where mu.update_id = new.update_id;
  end if;

  if exists (
    select 1 from public.email_preferences p where p.user_id = new.user_id
      and (case category when 'records' then p.records_delivery
                         when 'materials' then p.materials_delivery
                         else p.upcoming_delivery end) in ('Individual', 'Both')
  ) then
    new.pending_email_type := category;
  end if;
  return new;
end;
$$;

create or replace trigger queue_individual_email before insert on public.user_alerts
for each row execute function public.queue_individual_email();

-- Resend limits apply across the sending account. Keep the deadline across
-- restarts, alongside the rejected attempt that supplied it.
alter table public.email_submissions add column if not exists retry_after timestamptz;
create index if not exists email_submissions_retry_idx on public.email_submissions(retry_after)
  where retry_after is not null;

-- Use the pending index, independent of the Alerts page's 100-row display limit.
create or replace function public.pending_individual_emails()
returns table (alert_id bigint, user_id uuid, email_type text, meeting_id bigint,
  meeting_title text, town text, start_at timestamptz, meeting_time_zone text,
  update_type text, previous_value text, new_value text, material_type text)
language sql stable security invoker set search_path = pg_catalog, public as $$
  select a.alert_id, a.user_id, a.pending_email_type, m.meeting_id,
         m.title, t.name, m.start_at, t.meeting_time_zone,
         u.update_type, u.previous_value, u.new_value,
         case when u.recording_id is not null then 'Recording' else d.document_type end
  from public.user_alerts a
  join public.meetings m on m.meeting_id = a.meeting_id
  join public.towns t on t.town_id = m.town_id
  left join public.meeting_updates u on u.update_id = a.update_id
  left join public.documents d on d.document_id = u.document_id
  where a.pending_email_type is not null
    and not exists (select 1 from public.email_submissions where retry_after > now())
  order by a.alert_id
  limit 100;
$$;

revoke all on function public.pending_individual_emails() from public, anon, authenticated;
grant execute on function public.pending_individual_emails() to service_role;

-- SRS-408.1. Set when the digest job is finished with a week's digest: sent,
-- skipped by the resident's settings or address, or rejected for good. Null
-- keeps it open, so a rate-limited or interrupted digest is tried again.
alter table public.weekly_digests add column if not exists handled_at timestamptz;

-- SRS-408.1, SRS-408.2, SRS-408.4, SRS-408.11. The resident's meeting updates
-- first detected in [p_from, p_to), with what a digest item shows and the
-- resident's followed topics the meeting is tagged with, A to Z.
create or replace function public.digest_updates(p_user_id uuid, p_from timestamptz, p_to timestamptz)
returns table (alert_id bigint, created_at timestamptz, update_type text, previous_value text,
  new_value text, material_type text, summary_status text, summary_text text,
  source_account_id text, source_file_id text, detected_at timestamptz, meeting_id bigint,
  meeting_title text, start_at timestamptz, town text, meeting_time_zone text,
  document_id bigint, recording_url text, topics text[])
language sql stable security invoker set search_path = pg_catalog, public as $$
  select a.alert_id, a.created_at, u.update_type, u.previous_value, u.new_value,
         case when u.recording_id is not null then 'Recording' else d.document_type end,
         d.summary_status, d.summary_text, t.source_account_id, d.source_file_id,
         u.detected_at, m.meeting_id, m.title, m.start_at, t.name, t.meeting_time_zone,
         d.document_id, r.recording_url,
         array(select tp.name::text
               from public.meeting_topics mt
               join public.effective_followed_topics ft on ft.topic_id = mt.topic_id and ft.user_id = p_user_id
               join public.topics tp on tp.topic_id = mt.topic_id and tp.removed_at is null
               where mt.meeting_id = m.meeting_id
               order by tp.name)
  from public.user_alerts a
  join public.meeting_updates u on u.update_id = a.update_id and u.meeting_id = a.meeting_id
  join public.meetings m on m.meeting_id = a.meeting_id
  join public.towns t on t.town_id = m.town_id
  left join public.documents d on d.document_id = u.document_id
  left join public.meeting_recordings r on r.recording_id = u.recording_id
  where a.user_id = p_user_id and u.detected_at >= p_from and u.detected_at < p_to
  order by a.alert_id;
$$;

revoke all on function public.digest_updates(uuid, timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.digest_updates(uuid, timestamptz, timestamptz) to service_role;

-- SRS-408.1, SRS-408.10. The listed meetings starting in [p_from, p_to) that
-- are relevant to the resident by the one rule every alert uses
-- (relevant_residents), across all the towns they follow. buildDigest leaves
-- out the canceled ones.
create or replace function public.digest_meetings(p_user_id uuid, p_from timestamptz, p_to timestamptz)
returns table (meeting_id bigint, meeting_title text, town text, start_at timestamptz,
  meeting_time_zone text, is_canceled boolean, location text)
language sql stable security invoker set search_path = pg_catalog, public as $$
  select m.meeting_id, m.title, t.name, m.start_at, t.meeting_time_zone, m.is_canceled, m.location
  from public.relevant_residents(array(
         select w.meeting_id from public.meetings w
         where w.start_at >= p_from and w.start_at < p_to and w.unlisted_at is null)) rr
  join public.meetings m on m.meeting_id = rr.meeting_id
  join public.towns t on t.town_id = m.town_id
  where rr.user_id = p_user_id
  order by m.start_at, m.meeting_id;
$$;

revoke all on function public.digest_meetings(uuid, timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.digest_meetings(uuid, timestamptz, timestamptz) to service_role;

-- SRS-408.5, SRS-408.6, SRS-408.12. The towns of the resident's required
-- checks (Definition 15: each followed town and the town of each meeting
-- followed directly) whose most recent check that finished in the digest
-- period [p_from, p_to) was not successful, or that had no check finish in it,
-- A to Z. Same towns and success rule as unsuccessful_check_towns
-- (SRS-401.11); only the checks are limited to the period, so a week's list
-- never changes after its Sunday 6:00 PM. A later successful check covers an
-- earlier failed one. An empty result means every required check succeeded.
create or replace function public.digest_unsuccessful_check_towns(p_user_id uuid, p_from timestamptz, p_to timestamptz)
returns table (town_id integer, town text)
language sql stable security invoker set search_path = pg_catalog, public as $$
  select t.town_id, t.name::text
  from public.towns t
  left join lateral (
    select sc.check_id
    from public.source_checks sc
    where sc.town_id = t.town_id and sc.ended_at >= p_from and sc.ended_at < p_to
    order by sc.started_at desc, sc.check_id desc
    limit 1
  ) latest on true
  where t.removed_at is null
    and (exists (select 1 from public.effective_followed_towns ft where ft.user_id = p_user_id and ft.town_id = t.town_id)
      or exists (select 1 from public.user_followed_meetings fm join public.meetings m on m.meeting_id = fm.meeting_id
                 where fm.user_id = p_user_id and m.town_id = t.town_id))
    and (latest.check_id is null
      or exists (select 1 from public.source_check_collections cc where cc.check_id = latest.check_id and cc.result = 'Failed'))
  order by t.name, t.town_id;
$$;

revoke all on function public.digest_unsuccessful_check_towns(uuid, timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.digest_unsuccessful_check_towns(uuid, timestamptz, timestamptz) to service_role;

-- No duplicate in-flight extraction of the same document by the same user (SRS-306.3).
create unique INDEX extractions_in_flight_uq on extractions (user_id, document_id)
where
  status in ('Queued', 'Processing');

-- Lookup indexes for the pilot-scale response-time targets (SRS-NFR-4, NFR-5, NFR-12).
create index account_activity_user_time_idx on account_activity (user_id, occurred_at desc);

create index source_checks_town_time_idx on source_checks (town_id, ended_at desc);

create index meetings_town_start_idx on meetings (town_id, start_at);

create index documents_meeting_idx on documents (meeting_id);

create index documents_summary_status_idx on documents (summary_status);

create index meeting_topics_topic_idx on meeting_topics (topic_id);

create index meeting_updates_meeting_time_idx on meeting_updates (meeting_id, detected_at);

create index user_alerts_user_time_idx on user_alerts (user_id, created_at desc);

create index extractions_user_idx on extractions (user_id);

-- =============================================================================
-- Seed data
-- =============================================================================
-- Salem, MA is the verified pilot town (SRS-401.6, SRS-401.7). The optional
-- source features keep their FALSE defaults until they are verified (SRS-220.9,
-- SRS-220.10, SRS-505.2). Look Salem up by source_account_id, not by town_id.
insert into
  towns (name, source_account_id, meeting_time_zone)
values
  ('Salem', 'salemma', 'America/New_York')
on conflict (source_account_id) do nothing;

-- =============================================================================
-- PART 3. Row Level Security
--
-- Every table in the public schema is reachable through the Supabase REST API
-- with the anon key, which ships in the browser. Without RLS, anyone holding
-- that key could read and write followed towns, email preferences, alerts, and
-- extracted contact details. Enabling RLS with no policies closes that door:
-- the anon and authenticated roles get nothing.
--
-- The API routes in app/api sign in with SUPABASE_SERVICE_ROLE_KEY, which
-- bypasses RLS, so they keep working. If you only set SUPABASE_ANON_KEY in
-- .env.local, queries against these tables come back empty -- that is RLS doing
-- its job, not a bug. Add a policy per table as each feature is built, e.g.
--
--   CREATE POLICY user_followed_towns_own ON user_followed_towns
--     FOR ALL TO authenticated
--     USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
-- =============================================================================
-- myapp_profile (MS): no policies. app/api/profile reads and writes it with the
-- service role key; anon and authenticated get nothing.
alter table myapp_profile ENABLE row LEVEL SECURITY;

alter table user_accounts ENABLE row LEVEL SECURITY;

alter table account_activity ENABLE row LEVEL SECURITY;

alter table organizations ENABLE row LEVEL SECURITY;

alter table organization_members ENABLE row LEVEL SECURITY;

alter table topics ENABLE row LEVEL SECURITY;

alter table towns ENABLE row LEVEL SECURITY;

alter table governing_bodies ENABLE row LEVEL SECURITY;

alter table user_followed_towns ENABLE row LEVEL SECURITY;

alter table user_followed_topics ENABLE row LEVEL SECURITY;

-- user_followed_topics (KJ): a signed-in resident may read, add and remove only
-- their own follows (SRS-101.4, SRS-101.5). No update policy: a follow is never
-- edited. No anon policy: visitors see nothing. The API routes use the service
-- role key. Same policies as supabase/rls-user-followed-topics.sql.
drop policy if exists "Residents can read their own followed topics" on user_followed_topics;

drop policy if exists "Residents can follow topics for themselves" on user_followed_topics;

drop policy if exists "Residents can unfollow their own topics" on user_followed_topics;

create policy "Residents can read their own followed topics" on user_followed_topics for
select
  to authenticated using (auth.uid () = user_id);

create policy "Residents can follow topics for themselves" on user_followed_topics for insert to authenticated
with
  check (auth.uid () = user_id);

create policy "Residents can unfollow their own topics" on user_followed_topics for delete to authenticated using (auth.uid () = user_id);

alter table organization_followed_towns ENABLE row LEVEL SECURITY;

alter table organization_followed_topics ENABLE row LEVEL SECURITY;

alter table source_checks ENABLE row LEVEL SECURITY;

alter table source_check_collections ENABLE row LEVEL SECURITY;

alter table meetings ENABLE row LEVEL SECURITY;

alter table meeting_baselines ENABLE row LEVEL SECURITY;

alter table documents ENABLE row LEVEL SECURITY;

-- documents (MS): any signed-in user may read every document (SRS-213.2).
-- No insert, update or delete policy: retrieval and the summary job write
-- with the service role key. No anon policy: visitors see nothing.
-- Same policy as supabase/rls_documents.sql.
drop policy if exists "Signed-in users can read documents" on documents;

create policy "Signed-in users can read documents" on documents for
select
  to authenticated using (true);

alter table summary_attempts ENABLE row LEVEL SECURITY;

alter table agenda_items ENABLE row LEVEL SECURITY;

alter table meeting_recordings ENABLE row LEVEL SECURITY;

alter table meeting_topics ENABLE row LEVEL SECURITY;

alter table user_followed_meetings ENABLE row LEVEL SECURITY;

alter table meeting_updates ENABLE row LEVEL SECURITY;

alter table user_alerts ENABLE row LEVEL SECURITY;

alter table email_preferences ENABLE row LEVEL SECURITY;

alter table weekly_digests ENABLE row LEVEL SECURITY;

alter table email_submissions ENABLE row LEVEL SECURITY;

alter table extractions ENABLE row LEVEL SECURITY;

alter table officials ENABLE row LEVEL SECURITY;

alter table official_sources ENABLE row LEVEL SECURITY;

alter table extracted_officials ENABLE row LEVEL SECURITY;

alter table official_votes ENABLE row LEVEL SECURITY;

-- =============================================================================
-- PART 4. Avatar storage bucket
-- Private bucket used by app/api/profile/avatar (card #756). Only the server
-- reads it, with the service role key, and the browser gets a link on our own
-- domain. Equivalent to Storage -> New bucket -> name "avatars", with "Public
-- bucket" left unchecked. supabase/avatars_private.sql switches an existing
-- public bucket to private.
-- =============================================================================
insert into
  storage.buckets (id, name, public)
values
  ('avatars', 'avatars', false)
on conflict (id) do update
set
  public = false;