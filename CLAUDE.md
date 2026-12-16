# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

Civic Radar: residents follow towns and topics; the app retrieves local-government meetings and documents from CivicClerk, summarizes the documents with Claude, tags meetings by topic, and matches them to each user. Next.js 14 App Router + Supabase + Tailwind, deployed on Render. Salem, MA is the only town and CivicClerk the only source. `README.md` has the full feature/SRS status tables.

## Commands

```bash
npm install
npm run dev                                   # http://localhost:3000
npm run build                                 # also the only type-check (no lint or tsc script)
npm test                                      # vitest, Node env, __tests__/**/*.test.ts
npm test -- __tests__/api/auth.test.ts        # one test file
npx vitest run -t "name fragment"             # tests by name
npm run test:security                         # RLS attack tests against the REAL Supabase project (needs .env.local); excluded from `npm test`
./check.sh                                    # test + build + `tsc --noEmit` error count, then deletes tsconfig.tsbuildinfo
```

CI (`.github/workflows/ci.yml`, Node 22) runs `npm ci`, `npm test`, `npm run build` with placeholder Supabase env. A second workflow, `scheduled-check.yml`, calls `POST /api/retrieval/scheduled` every 3 hours, because the Render site sleeps when idle and cannot run its own cron.

SQL tests in `supabase/tests/` are run by hand in the Supabase SQL Editor (each file's header says how); they are not part of `npm test`.

## Architecture

### Request and auth model (differs from a typical Supabase app)

- The browser stores the Supabase access token and sends it as `Authorization: Bearer <token>` to `app/api/**` route handlers. There are no cookies or server-side sessions. Tokens are not refreshed; `lib/session.ts` detects expiry (about an hour) so the UI can sign the user out.
- Routes authenticate with `getToken` + `getAuthenticatedUser` from `lib/residentAuth.ts`, then query with the **service-role** client from `getSupabaseClient()` (`lib/supabase.ts`, new client per call, `cache: 'no-store'`).
- **Every Civic Radar table has RLS enabled with no policies.** The anon key therefore sees empty results (not errors). Authorization is enforced in route code, not by the database: check ownership/role explicitly in each route. `getSupabaseClient()` silently falls back to the anon key, so routes that need data check `SUPABASE_SERVICE_ROLE_KEY` themselves.
- `middleware.ts` runs on `/api/*` only and rejects suspended accounts (403) before any route runs; the auth endpoints and `/api/account-status` are exempt.
- Machine-to-machine routes use shared-secret headers instead of user tokens: `x-retrieval-schedule-secret` (`/api/retrieval/scheduled`), `x-summary-process-secret` (`/api/summaries/process`), `x-topic-tagging-secret` (`/api/topic-tagging`). Each returns 500 when its secret env var is unset.
- Roles live in `user_accounts.account_role`; "System administrator" gates `/admin/*` and the retrieval routes, and there is no UI to assign it.
- Stored PDFs and avatars are never exposed as Supabase URLs: routes issue signed, expiring ticket links on our own domain (`lib/linkTicket.ts`, `lib/pdfLinkTicket.ts`, `lib/avatarLink.ts`, key `PDF_LINK_SECRET`) that a proxy route resolves.

### Data pipeline (spans `lib/sources`, `lib/retrieval`, `lib/summaries`, `lib/topicTagger.ts`)

1. `runTownRetrieval` (`lib/retrieval/`) reads a town's meetings via a source client (`lib/sources/civicclerk.ts`), upserts `meetings`, optionally `agenda_items` (only if `towns.provides_agenda_items`), downloads new files into the private `documents` Storage bucket, and inserts `documents` rows (summary status Pending) plus a `source_checks` row per run. It takes the source's fetch/download functions as arguments, so another source means a new client returning the neutral types in `lib/sources/types.ts`.
2. Summaries (`lib/summaries/`): up to 5 jobs start after a run; the rest wait for `POST /api/summaries/process` or the in-process scheduler. `instrumentation.ts` starts that scheduler (`startSummaryScheduler`, gated by `SUMMARY_AUTORUN_MINUTES`) in the Node runtime only, never during `next build`; this is why `next.config.js` enables `experimental.instrumentationHook`. Failed attempts are closed, not retried.
3. Topic tagging is separate from retrieval and is not called automatically (`lib/topicTagger.ts`, `/api/topic-tagging`).
4. Matching runs inside Postgres: `GET /api/matching-meetings` calls the `match_meetings_with_reasons` function defined in `supabase/schema.sql`. Meeting change detection (baselines, updates, alerts) is also implemented as triggers/functions in SQL, so behavior changes there need SQL edits plus a matching `supabase/tests/*.sql`.
5. Officials extraction (`lib/extraction/`) calls Claude separately from summaries and has its own per-user daily limit and stale-run cleanup.

### Database

`supabase/schema.sql` is the source of truth and is **destructive when re-run** (drops and recreates all Civic Radar tables; `auth.users` and Storage are untouched). Incremental changes are separate files in `supabase/` (`rls_*.sql`, `meeting_discussion.sql`, etc.) applied by hand in the SQL Editor; there is no migration tool. Supabase returns at most 1,000 rows per request without warning, so list reads must use `lib/pagedRead.ts` (`readAllRows`, `IDS_PER_READ` for `in` filters).

### Frontend

`app/(app)/` holds signed-in pages sharing the sidebar layout; `app/admin/` holds admin pages; the token exists only in the browser, so a page is often a thin server shell that renders a `'use client'` component (e.g. `DashboardMeetings`) which fetches the API routes. Theme tokens are in `app/globals.css`.

## Tests

- Vitest, `globals: true`, `esbuild.jsx: 'automatic'`. Only `*.test.ts` files are picked up (not `.tsx`).
- Tests import route handlers or `lib/` modules directly and call them with `new Request(...)`, mocking `lib/supabase` (and the Claude SDK) with `vi.mock`. Fixtures for CivicClerk responses are in `__tests__/fixtures/`.
- `__tests__/security/` hits the live database; never move those into the default run.
- Many tests assert wording from specific SRS items, so changing user-facing strings (error messages, labels) often breaks tests.

## Environment

Copy `.env.example` to `.env.local`. Supabase needs `SUPABASE_URL` (or `NEXT_PUBLIC_SUPABASE_URL`) and `SUPABASE_SERVICE_ROLE_KEY`. Three Claude keys are read in different places, and the README's env table is out of date about them:

- Summaries: `SUMMARY_API_KEY` + `SUMMARY_MODEL` (no default; both required)
- Officials extraction: `ANTHROPIC_API_KEY` (model via optional `ANTHROPIC_MODEL`)
- Assistant and letter drafting: `ASSISTANT_API_KEY` (optional `ASSISTANT_MODEL`)

Also `PDF_LINK_SECRET` (stored PDFs and avatars won't display without it) and the secrets listed above. `.env.example` is the authoritative list; `.env.local` and `.claude/test-account.local.env` hold real credentials and must not be committed or echoed.

## Conventions

- Work traces to SRS items (`docs/requirements/`). Code comments cite them, e.g. `// SRS-208.3`; keep that when editing.
- Branches `srs-<number>-<slug>`; commits are one per task, titled with the task title; PR titles look like `SRS-205.1, MS, Summary positioned above PDF`.
- Imports between `app/` and `lib/` use relative paths (no path alias is configured).
