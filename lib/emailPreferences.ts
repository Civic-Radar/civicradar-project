// SRS-406.1, EG, Email choice per type
// The resident's delivery choice for each of the three email types. Pure: the
// route reads and writes email_preferences, and this file decides what a choice
// is, what a request may contain, and what a resident with no saved row sees.

export const DELIVERY_CHOICES = ['Individual', 'Weekly digest', 'Both'] as const;
export type DeliveryChoice = (typeof DELIVERY_CHOICES)[number];

// The three email types, in the order the Preferences page lists them, with the
// email_preferences column that stores each one's choice.
export const EMAIL_TYPES = [
  { key: 'upcoming', column: 'upcoming_delivery', label: 'Upcoming meetings and schedule changes' },
  { key: 'materials', column: 'materials_delivery', label: 'New agenda items and other meeting materials' },
  { key: 'records', column: 'records_delivery', label: 'Available minutes and recordings' },
] as const;

export type EmailTypeKey = (typeof EMAIL_TYPES)[number]['key'];
export type DeliveryChoices = Record<EmailTypeKey, DeliveryChoice>;

// The email_preferences columns this SRS reads and writes.
export type DeliveryRow = {
  upcoming_delivery: string;
  materials_delivery: string;
  records_delivery: string;
};

// Decided by EG on 2026-12-15: a resident starts with one quiet Sunday digest
// and no individual emails until they choose otherwise.
export const DEFAULT_DELIVERY: DeliveryChoice = 'Weekly digest';

export function isDeliveryChoice(value: unknown): value is DeliveryChoice {
  return typeof value === 'string' && (DELIVERY_CHOICES as readonly string[]).includes(value);
}

/**
 * What the Preferences page shows: the saved choices, or the default for a
 * resident who has not saved any yet. A stored value that isn't a known choice
 * (the table's check constraint should prevent it) also shows the default.
 */
export function choicesFromRow(row: DeliveryRow | null): DeliveryChoices {
  const choices = {} as DeliveryChoices;
  for (const type of EMAIL_TYPES) {
    const stored = row?.[type.column];
    choices[type.key] = isDeliveryChoice(stored) ? stored : DEFAULT_DELIVERY;
  }
  return choices;
}

/**
 * Reads a save request, { upcoming, materials, records }, each Individual,
 * Weekly digest, or Both. All three are required, so a save never leaves one
 * type unset. Returns null for anything else.
 */
export function parseDeliveryChoices(body: unknown): DeliveryChoices | null {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return null;
  const choices = {} as DeliveryChoices;
  for (const type of EMAIL_TYPES) {
    const value = (body as Record<string, unknown>)[type.key];
    if (!isDeliveryChoice(value)) return null;
    choices[type.key] = value;
  }
  return choices;
}

/** The columns to save for these choices. */
export function rowFromChoices(choices: DeliveryChoices): DeliveryRow {
  return {
    upcoming_delivery: choices.upcoming,
    materials_delivery: choices.materials,
    records_delivery: choices.records,
  };
}
