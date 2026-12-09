-- =============================================================================
-- SRS-101.6, KJ, Topic description display
-- Owner: KJ (Kailun Ju).
--
-- Run in the Supabase SQL Editor BEFORE merging the SRS-101.6 pull request.
-- The followed topics route reads this column, so the new code needs it to exist.
-- Safe to run again. Expected result: "Success. No rows returned."
--
-- Adds a short description to each topic and fills it in for the eight starter
-- topics (seed_topics.sql). A topic without a description shows only its name.
-- =============================================================================

alter table public.topics
  add column if not exists description varchar(200);

comment on column public.topics.description is
  'Short description shown under the topic name in the topic selection section (SRS-101.6). NULL = name only.';

update public.topics as t
set description = d.description
from (
  values
    ('Housing', 'Affordable housing, rentals, and new residential development'),
    ('Transportation & Parking', 'Roads, traffic, public transit, bike lanes, and parking rules'),
    ('School Budget', 'School funding, staffing, and the school district''s yearly budget'),
    ('Zoning & Land Use', 'Zoning changes, building permits, and how land in town may be used'),
    ('Public Safety', 'Police, fire, emergency services, and public health and safety'),
    ('Parks & Recreation', 'Parks, playgrounds, sports fields, and recreation programs'),
    ('Taxes & Municipal Budget', 'Property taxes, town spending, and the yearly municipal budget'),
    ('Environment', 'Climate, conservation, open space, water, and recycling')
) as d (name, description)
where lower(t.name) = lower(d.name)
  and t.description is null;
