-- =============================================================================
-- SRS-108.2, KJ, Shared follows applied
-- Owner: KJ (Kailun Ju). The four functions are Erick's (EG); only the tables
-- they read follows from change.
--
-- Run in the Supabase SQL Editor BEFORE merging the SRS-108.2 pull request.
-- Safe to run again. Expected result: "Success. No rows returned."
-- Then run supabase/tests/shared_follows_applied.sql to check it.
--
-- Adds effective_followed_towns and effective_followed_topics (a user's own
-- follows plus the ones shared by their organization) and makes the dashboard
-- matching, the data-freshness notice and the alerts read follows from them,
-- so an organization's shared towns and topics count as followed for every
-- member. The function bodies are the same as in schema.sql.
-- =============================================================================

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
create or replace view public.effective_followed_towns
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
create or replace view public.effective_followed_topics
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
create or replace function public.match_meetings_for_user (p_user_id UUID) RETURNS SETOF meetings LANGUAGE sql STABLE SECURITY INVOKER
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
create or replace function public.match_meetings_with_reasons (p_user_id UUID) RETURNS SETOF JSONB LANGUAGE sql STABLE SECURITY INVOKER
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
create or replace function public.unsuccessful_check_towns (p_user_id UUID) RETURNS SETOF JSONB LANGUAGE sql STABLE SECURITY INVOKER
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
create or replace function public.relevant_residents (p_meeting_ids BIGINT[]) RETURNS table (user_id UUID, meeting_id BIGINT) LANGUAGE sql STABLE SECURITY INVOKER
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
