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
export function categoryReferenceTree(rows: CategoryTreeRow[]) {
  return rows
    .filter((row) => !row.parent_category_id)
    .sort((left, right) => (left.rank ?? 0) - (right.rank ?? 0))
    .map((root) => ({
      ...root,
      parent_category_id: null,
      category_children: rows
        .filter((child) => child.parent_category_id === root.id)
        .sort((left, right) => (left.rank ?? 0) - (right.rank ?? 0))
        .map((child) => ({ ...child, parent_category_id: root.id })),
    }));
}
