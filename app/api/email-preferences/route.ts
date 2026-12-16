import { recordActivity } from '../../../lib/activity';
import {
  choicesFromRow,
  deliveryStateFromRow,
  invalidTimeZoneMessage,
  nextDigestAt,
  parseDeliveryChoices,
  readTimeZone,
  rowFromChoices,
  timeZoneFromRow,
  type DeliveryRow,
} from '../../../lib/emailPreferences';
import { ensureUserAccount, getAuthenticatedUser, getToken, type SupabaseClient } from '../../../lib/residentAuth';

// SRS-406.1: load and save the resident's delivery choice for each email type.
// SRS-408.7: load and save the resident's digest time zone.
// SRS-408.8: a resident starts in America/New_York, and every answer says when
// the next digest goes out (Sunday 6:00 PM in the digest time zone).
// SRS-408.9: every answer also says whether email is Active, Paused, or Off.
// lib/emailPreferences.ts decides what a valid choice is and what a resident
// with no saved preferences sees; this route only reads and writes the row.
export const dynamic = 'force-dynamic';

const LOAD_ERROR = 'Your email preferences could not be loaded. Please try again.';
const SAVE_ERROR = 'Your email preferences could not be saved. Please try again.';
const COLUMNS = 'upcoming_delivery, materials_delivery, records_delivery, digest_time_zone, delivery_state';

type PreferencesRow = DeliveryRow & { digest_time_zone: string; delivery_state: string };

// What the Preferences page gets back from both GET and PUT.
function view(row: PreferencesRow | null) {
  const timeZone = timeZoneFromRow(row);
  return {
    choices: choicesFromRow(row),
    timeZone,
    nextDigestAt: nextDigestAt(timeZone, new Date()).toISOString(),
    deliveryState: deliveryStateFromRow(row),
  };
}

// The resident's saved row, null when they have none yet, or undefined on a database error.
async function getPreferencesRow(supabase: SupabaseClient, userId: string): Promise<PreferencesRow | null | undefined> {
  const { data, error } = await supabase.from('email_preferences').select(COLUMNS).eq('user_id', userId);
  if (error) return undefined;
  return ((data ?? []) as PreferencesRow[])[0] ?? null;
}

export async function GET(request: Request) {
  const token = getToken(request);
  if (!token) return Response.json({ error: 'Unauthorized' }, { status: 401 });

  const { user, supabase, configError } = await getAuthenticatedUser(token);
  if (configError) return Response.json({ error: 'Supabase credentials are not configured.' }, { status: 500 });
  if (!user) return Response.json({ error: 'Invalid or expired token.' }, { status: 401 });

  const row = await getPreferencesRow(supabase!, user.id);
  if (row === undefined) return Response.json({ error: LOAD_ERROR }, { status: 500 });

  // Opening the page saves nothing: a resident with no row sees the defaults.
  return Response.json(view(row), { status: 200 });
}

export async function PUT(request: Request) {
  const token = getToken(request);
  if (!token) return Response.json({ error: 'Unauthorized' }, { status: 401 });

  const { user, supabase, configError } = await getAuthenticatedUser(token);
  if (configError) return Response.json({ error: 'Supabase credentials are not configured.' }, { status: 500 });
  if (!user) return Response.json({ error: 'Invalid or expired token.' }, { status: 401 });

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    body = null;
  }

  const choices = parseDeliveryChoices(body);
  if (!choices) {
    return Response.json(
      { error: 'Choose Individual, Weekly digest, or Both for upcoming, materials, and records.' },
      { status: 400 },
    );
  }

  // SRS-408.7: an unknown time zone saves nothing, so the saved one is kept.
  const timeZone = readTimeZone(body);
  if (!timeZone.ok) return Response.json({ error: invalidTimeZoneMessage(timeZone.entered) }, { status: 400 });

  // email_preferences references user_accounts, which registration doesn't create.
  if (!(await ensureUserAccount(supabase!, user))) return Response.json({ error: SAVE_ERROR }, { status: 500 });

  // Only the three choices, and the time zone when one was sent, are written. A
  // first save creates the row (the delivery state, and the time zone when none
  // was sent, take their table defaults); a later save leaves the rest as it is.
  const { error: saveError } = await supabase!.from('email_preferences').upsert(
    {
      user_id: user.id,
      ...rowFromChoices(choices),
      ...(timeZone.change ? { digest_time_zone: timeZone.change } : {}),
    },
    { onConflict: 'user_id' },
  );
  if (saveError) return Response.json({ error: SAVE_ERROR }, { status: 500 });

  // SRS-105.1: saving email preferences is a settings change in the activity history.
  await recordActivity(supabase!, user.id, 'Settings change');

  const row = await getPreferencesRow(supabase!, user.id);
  if (!row) return Response.json({ error: SAVE_ERROR }, { status: 500 });

  return Response.json(view(row), { status: 200 });
}
