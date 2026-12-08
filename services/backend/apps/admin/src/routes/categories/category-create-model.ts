export type CategoryNode = {
  id: string;
  name: string;
  handle: string | null;
  rank?: number | null;
  parent_category_id?: string | null;
  category_children?: CategoryNode[] | null;
};

export function categoryHandle(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, "and")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

export function flattenCategories(roots: CategoryNode[]): CategoryNode[] {
  return roots.flatMap((root) => [
    root,
    ...(root.category_children ?? []).flatMap((child) => [
      child,
      ...(child.category_children ?? []),
    ]),
  ]);
}

/** Parent category is chosen explicitly; rank is only an ordering concern. */
export function nextCategoryRank(siblings: CategoryNode[]): number {
  return Math.max(-1, ...siblings.map((category) => category.rank ?? -1)) + 1;
}

export function categoryConflict(
  roots: CategoryNode[],
  parentId: string | null,
  name: string,
  handle: string,
): CategoryNode | null {
  const normalizedName = name.trim().toLocaleLowerCase();
  return (
    flattenCategories(roots).find(
      (category) =>
        (category.parent_category_id ?? null) === parentId &&
        category.name.trim().toLocaleLowerCase() === normalizedName,
    ) ??
    flattenCategories(roots).find(
      (category) => category.handle?.toLocaleLowerCase() === handle.toLocaleLowerCase(),
    ) ??
    null
  );
}
