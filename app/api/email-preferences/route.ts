import { recordActivity } from '../../../lib/activity';
import {
  choicesFromRow,
  parseDeliveryChoices,
  rowFromChoices,
  type DeliveryRow,
} from '../../../lib/emailPreferences';
import { ensureUserAccount, getAuthenticatedUser, getToken, type SupabaseClient } from '../../../lib/residentAuth';

// SRS-406.1: load and save the resident's delivery choice for each email type.
// lib/emailPreferences.ts decides what a valid choice is and what a resident
// with no saved preferences sees; this route only reads and writes the row.
export const dynamic = 'force-dynamic';

const LOAD_ERROR = 'Your email preferences could not be loaded. Please try again.';
const SAVE_ERROR = 'Your email preferences could not be saved. Please try again.';
const COLUMNS = 'upcoming_delivery, materials_delivery, records_delivery';

// The resident's saved row, null when they have none yet, or undefined on a database error.
async function getDeliveryRow(supabase: SupabaseClient, userId: string): Promise<DeliveryRow | null | undefined> {
  const { data, error } = await supabase.from('email_preferences').select(COLUMNS).eq('user_id', userId);
  if (error) return undefined;
  return ((data ?? []) as DeliveryRow[])[0] ?? null;
}

export async function GET(request: Request) {
  const token = getToken(request);
  if (!token) return Response.json({ error: 'Unauthorized' }, { status: 401 });

  const { user, supabase, configError } = await getAuthenticatedUser(token);
  if (configError) return Response.json({ error: 'Supabase credentials are not configured.' }, { status: 500 });
  if (!user) return Response.json({ error: 'Invalid or expired token.' }, { status: 401 });

  const row = await getDeliveryRow(supabase!, user.id);
  if (row === undefined) return Response.json({ error: LOAD_ERROR }, { status: 500 });

  // Opening the page saves nothing: a resident with no row sees the defaults.
  return Response.json({ choices: choicesFromRow(row) }, { status: 200 });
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

  // email_preferences references user_accounts, which registration doesn't create.
  if (!(await ensureUserAccount(supabase!, user))) return Response.json({ error: SAVE_ERROR }, { status: 500 });

  // Only the three choices are written. A first save creates the row (delivery
  // state and digest time zone take their table defaults); a later save leaves
  // those two columns as they are.
  const { error: saveError } = await supabase!
    .from('email_preferences')
    .upsert({ user_id: user.id, ...rowFromChoices(choices) }, { onConflict: 'user_id' });
  if (saveError) return Response.json({ error: SAVE_ERROR }, { status: 500 });

  // SRS-105.1: saving email preferences is a settings change in the activity history.
  await recordActivity(supabase!, user.id, 'Settings change');

  const row = await getDeliveryRow(supabase!, user.id);
  if (!row) return Response.json({ error: SAVE_ERROR }, { status: 500 });

  return Response.json({ choices: choicesFromRow(row) }, { status: 200 });
}
