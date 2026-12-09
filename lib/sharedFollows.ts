import type { SupabaseClient } from './residentAuth';

// SRS-103.4, KJ, Shared settings restriction
// SRS-108.1, KJ, Shared follows setup
// An organization's shared settings are the towns and topics it shares with all of
// its members (organization_followed_towns, organization_followed_topics, UR-108).

export type CatalogItem = { id: number; name: string };
export type SharedChoice = CatalogItem & { shared: boolean };
export type SharedFollows = { towns: SharedChoice[]; topics: SharedChoice[] };

export const SHARED_LOAD_ERROR = 'The shared towns and topics could not be loaded. Please try again.';
export const SHARED_SAVE_ERROR = 'The shared towns and topics could not be saved. Please try again.';
export const SHARED_UNAVAILABLE_ERROR = 'One or more selected towns or topics are not available.';

// Towns and topics still shown in selection lists: towns by name, topics in catalog order.
async function getCatalog(supabase: SupabaseClient): Promise<{ towns: CatalogItem[]; topics: CatalogItem[] } | null> {
  const [towns, topics] = await Promise.all([
    supabase.from('towns').select('town_id, name').is('removed_at', null).order('name'),
    supabase.from('topics').select('topic_id, name').is('removed_at', null).order('topic_id'),
  ]);
  if (towns.error || topics.error) return null;
  return {
    towns: ((towns.data ?? []) as { town_id: number; name: string }[]).map((town) => ({ id: town.town_id, name: town.name })),
    topics: ((topics.data ?? []) as { topic_id: number; name: string }[]).map((topic) => ({ id: topic.topic_id, name: topic.name })),
  };
}

async function getSharedIds(supabase: SupabaseClient, organizationId: number) {
  const [towns, topics] = await Promise.all([
    supabase.from('organization_followed_towns').select('town_id').eq('organization_id', organizationId),
    supabase.from('organization_followed_topics').select('topic_id').eq('organization_id', organizationId),
  ]);
  if (towns.error || topics.error) return null;
  return {
    towns: new Set(((towns.data ?? []) as { town_id: number }[]).map((row) => row.town_id)),
    topics: new Set(((topics.data ?? []) as { topic_id: number }[]).map((row) => row.topic_id)),
  };
}

// Every town and topic in the catalog, each marked shared or not for this organization;
// null when they could not be read.
export async function getSharedFollows(supabase: SupabaseClient, organizationId: number): Promise<SharedFollows | null> {
  const [catalog, shared] = await Promise.all([getCatalog(supabase), getSharedIds(supabase, organizationId)]);
  if (!catalog || !shared) return null;
  return {
    towns: catalog.towns.map((town) => ({ ...town, shared: shared.towns.has(town.id) })),
    topics: catalog.topics.map((topic) => ({ ...topic, shared: shared.topics.has(topic.id) })),
  };
}

// A list of positive whole numbers without repeats, or null when it is not one.
export function parseIds(value: unknown): number[] | null {
  if (!Array.isArray(value) || !value.every((id) => Number.isInteger(id) && id > 0)) return null;
  return [...new Set(value as number[])];
}

// SRS-108.1: replaces the organization's shared towns and topics with exactly these ones.
// Returns 'saved', 'unavailable' when an id is not in the catalog, or 'error'.
export async function saveSharedFollows(
  supabase: SupabaseClient,
  organizationId: number,
  townIds: number[],
  topicIds: number[],
): Promise<'saved' | 'unavailable' | 'error'> {
  const catalog = await getCatalog(supabase);
  if (!catalog) return 'error';
  const townCatalog = new Set(catalog.towns.map((town) => town.id));
  const topicCatalog = new Set(catalog.topics.map((topic) => topic.id));
  if (!townIds.every((id) => townCatalog.has(id)) || !topicIds.every((id) => topicCatalog.has(id))) return 'unavailable';

  const lists = [
    { table: 'organization_followed_towns', column: 'town_id', ids: townIds },
    { table: 'organization_followed_topics', column: 'topic_id', ids: topicIds },
  ];
  for (const { table, column, ids } of lists) {
    // Add the selected ones, then remove the ones that were deselected.
    if (ids.length > 0) {
      const { error } = await supabase
        .from(table)
        .upsert(
          ids.map((id) => ({ organization_id: organizationId, [column]: id })),
          { onConflict: `organization_id,${column}`, ignoreDuplicates: true },
        );
      if (error) return 'error';
    }
    let remove = supabase.from(table).delete().eq('organization_id', organizationId);
    if (ids.length > 0) remove = remove.not(column, 'in', `(${ids.join(',')})`);
    const { error } = await remove;
    if (error) return 'error';
  }
  return 'saved';
}
