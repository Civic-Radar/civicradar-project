// Topic colors (team add-on, YA): each topic gets its own color wherever its
// tag appears (dashboard cards, meeting details, profile, preferences), so a
// resident can spot "Housing" or "School Budget" at a glance. The colors live
// in app/globals.css as .topic-<tone>, with dark-mode versions; every pair
// passes WCAG AA for small text.

export const TOPIC_TONES = ['rust', 'blue', 'ochre', 'moss', 'teal', 'rose', 'violet', 'slate'] as const;
export type TopicTone = (typeof TOPIC_TONES)[number];

/** The catalog's topics, one color each. */
const KNOWN: Record<string, TopicTone> = {
  housing: 'rust',
  'transportation & parking': 'blue',
  'zoning & land use': 'ochre',
  environment: 'moss',
  'parks & recreation': 'teal',
  'public safety': 'rose',
  'school budget': 'violet',
  'taxes & municipal budget': 'slate',
};

/** A topic's color: fixed for the catalog's topics; any other topic always gets the same one from its name. */
export function topicTone(name: string): TopicTone {
  const key = name.trim().toLowerCase();
  const known = KNOWN[key];
  if (known) return known;
  let hash = 0;
  for (let i = 0; i < key.length; i += 1) hash = (hash * 31 + key.charCodeAt(i)) >>> 0;
  return TOPIC_TONES[hash % TOPIC_TONES.length];
}

/** Background and text classes for a topic's tag. */
export function topicClass(name: string): string {
  return `topic-${topicTone(name)}`;
}

/** Just the color, for a small dot beside a topic's name. */
export function topicDotClass(name: string): string {
  return `topic-dot-${topicTone(name)}`;
}
