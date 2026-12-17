export type CategoryTreeRow = {
  id: string;
  name: string;
  handle: string | null;
  parent_category_id: string | null;
  rank: number | null;
};

/**
 * Preserve the existing root-category response and include direct children
 * for the admin's explicit parent picker and duplicate warning.
 */
function compareSiblings(left: CategoryTreeRow, right: CategoryTreeRow): number {
  const rank = (left.rank ?? 0) - (right.rank ?? 0);
  if (rank !== 0) return rank;
  // Deterministic tie-break for equal or missing ranks.
  const name = left.name.localeCompare(right.name, undefined, { sensitivity: "base" });
  if (name !== 0) return name;
  return left.id.localeCompare(right.id);
}

export function categoryReferenceTree(rows: CategoryTreeRow[]) {
  return rows
    .filter((row) => !row.parent_category_id)
    .sort(compareSiblings)
    .map((root) => ({
      ...root,
      parent_category_id: null,
      category_children: rows
        .filter((child) => child.parent_category_id === root.id)
        .sort(compareSiblings)
        .map((child) => ({ ...child, parent_category_id: root.id })),
    }));
}
