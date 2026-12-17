/**
 * Back-compat re-export for the quick-create form helpers. The rules now live in the
 * shared API/admin module so create, edit, organizer and the server validator cannot drift.
 */
export {
  categoryConflict,
  categoryHandle,
  flattenCategories,
  nextCategoryRank,
  type CategoryNode,
} from "../../../../../packages/api/src/lib/category-admin";
