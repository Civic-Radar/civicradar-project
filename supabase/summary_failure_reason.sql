-- =============================================================================
-- SRS-210.4: a failure reason on each failed summary attempt
-- Owner: MS (Marcos Salazar).
--
-- Run in the Supabase SQL Editor BEFORE merging the SRS-210.4 pull request.
-- The new code passes p_failure_reason to finish_summary_attempt and the
-- failure reasons route reads the column, so both must exist first.
-- The code already deployed keeps working: it calls the function with three
-- arguments, and p_failure_reason defaults to null.
-- Safe to run again. Expected result: "Success. No rows returned."
-- =============================================================================

alter table public.summary_attempts
  add column if not exists failure_reason VARCHAR(24);

alter table public.summary_attempts
  drop constraint if exists summary_attempts_failure_reason_check;
alter table public.summary_attempts
  add constraint summary_attempts_failure_reason_check check (failure_reason in (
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
  ));

alter table public.summary_attempts
  drop constraint if exists summary_attempts_failure_reason_outcome_check;
alter table public.summary_attempts
  add constraint summary_attempts_failure_reason_outcome_check check (failure_reason is null or outcome = 'Failed');

comment on column public.summary_attempts.failure_reason is
  'Why a Failed attempt failed (SRS-210.4); null otherwise and for attempts closed before reasons were recorded.';

-- Replaces the three-argument function: two versions would make every call
-- ambiguous to the API.
drop function if exists public.finish_summary_attempt (BIGINT, TEXT, TEXT);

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

-- Check (run separately): expect one row, failure_reason | character varying | YES
--   select column_name, data_type, is_nullable
--   from information_schema.columns
--   where table_schema = 'public' and table_name = 'summary_attempts' and column_name = 'failure_reason';
-- Check (run separately): expect one row, finish_summary_attempt | p_attempt_id bigint, p_outcome text, p_summary_text text, p_failure_reason text DEFAULT NULL::text
--   select proname, pg_get_function_arguments(oid) from pg_proc where proname = 'finish_summary_attempt';
