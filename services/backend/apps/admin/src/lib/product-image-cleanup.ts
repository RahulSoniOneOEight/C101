/**
 * Cleanup rules for local images uploaded by the CSV pages.
 *
 * Kept free of `__BACKEND_URL__` and browser APIs so the decision can be unit
 * tested directly. The pages own the uploads and the discard calls; this module
 * only decides which uploaded ids are safe to delete.
 */

export interface RowImageResult {
  row: number;
  status: string;
  /** True when the row failed after media may already have been written to the product. */
  media_committed?: boolean;
}

/**
 * Uploaded ids that no successful row references.
 *
 * A selected local image can be shared by several CSV rows, and one upload is
 * reused across them. Cleanup therefore has to look at the rows that actually
 * committed, by CSV row number, not at failed row SKUs or file names: a row
 * that failed must never delete an upload another (successful) row still uses.
 */
export function uploadsToDiscard(input: {
  uploadsByKey: Map<string, { id: string }>;
  keysByRow: Map<number, Set<string>>;
  results: RowImageResult[];
  successStatuses: readonly string[];
}): string[] {
  const success = new Set(input.successStatuses);
  const usedKeys = new Set<string>();
  for (const row of input.results) {
    if (!success.has(row.status) && row.media_committed !== true) continue;
    for (const key of input.keysByRow.get(row.row) ?? []) usedKeys.add(key);
  }
  const ids: string[] = [];
  for (const [key, uploaded] of input.uploadsByKey) {
    if (!usedKeys.has(key)) ids.push(uploaded.id);
  }
  return ids;
}
