// The count line above the Documents list.
//
// SRS-219.1: "N documents" for what the list shows.
// SRS-219.2: while a title search is active, "Showing M of N documents", where
// M is the number of entries listed and N is the document count for the current
// scope (Towns I follow or All towns), before the search and the type filter.
export function documentCountText(listed: number, inScope: number, searchActive: boolean): string {
  if (searchActive) return `Showing ${listed} of ${inScope} ${inScope === 1 ? 'document' : 'documents'}`;
  return `${listed} ${listed === 1 ? 'document' : 'documents'}`;
}
