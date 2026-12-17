// Bug 1109: Supabase returns at most 1,000 rows for one request and says nothing when it stops early,
// so a list read with a single request is cut off once it grows past that. These helpers read the whole
// result instead. They change nothing about what a read returns, only that all of it is returned.

// The rows asked for in one block. It equals Supabase's default limit of 1,000 rows per request, so a
// block that comes back with fewer rows is the last one. The project's "Max rows" setting must not be
// lowered below this, or a list would be cut off again.
export const BLOCK_ROWS = 1000;

// How many ids go into one `in` filter. The filter travels in the request address, so a list that
// grows with the data would eventually be refused by the database gateway.
export const IDS_PER_READ = 200;

type ReadResult<T> = PromiseLike<{ data: T[] | null; error: { message: string } | null }>;

/**
 * Reads a query in blocks of BLOCK_ROWS rows until a block comes back short. `readBlock` builds the whole query again for
 * the given row range, and the query must have a total order (a unique column last) so a row can
 * never fall between two blocks or appear in both. The first failed block ends the read with its error.
 */
export async function readAllRows<T>(
  readBlock: (from: number, to: number) => ReadResult<T>,
): Promise<{ data: T[]; error: { message: string } | null }> {
  const rows: T[] = [];
  for (;;) {
    const { data, error } = await readBlock(rows.length, rows.length + BLOCK_ROWS - 1);
    if (error) return { data: [], error };
    if (!data || data.length === 0) return { data: rows, error: null };
    rows.push(...data);
    if (data.length < BLOCK_ROWS) return { data: rows, error: null };
  }
}

/** The ids split into groups of at most `size`, in order. */
export function inGroups<T>(ids: readonly T[], size: number = IDS_PER_READ): T[][] {
  const groups: T[][] = [];
  for (let start = 0; start < ids.length; start += size) groups.push(ids.slice(start, start + size));
  return groups;
}

/**
 * Reads every row whose column matches one of the ids: one paged read per group of ids, joined in
 * the order of the groups. Use it when the rows are sorted afterwards, or looked up by key.
 */
export async function readAllByIds<T, I>(
  ids: readonly I[],
  readBlock: (group: I[], from: number, to: number) => ReadResult<T>,
): Promise<{ data: T[]; error: { message: string } | null }> {
  const rows: T[] = [];
  for (const group of inGroups(ids)) {
    const { data, error } = await readAllRows<T>((from, to) => readBlock(group, from, to));
    if (error) return { data: [], error };
    rows.push(...data);
  }
  return { data: rows, error: null };
}
