import { Button, Heading, toast } from "@medusajs/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import {
  deleteCategoryRequest,
  fetchCategoryProductCount,
  invalidateCategoryQueries,
  type AdminCategoryNode,
} from "../../../lib/categories";

type DeleteTarget = Pick<AdminCategoryNode, "id" | "name" | "category_children">;

/**
 * Impact-aware delete confirmation. Parents with subcategories cannot be deleted until
 * their children are moved or removed; the copy explains what happens to products and
 * media and avoids the generic “cannot be undone” wording of the native prompt.
 */
export function CategoryDeleteDialog({
  open,
  targets,
  onClose,
  onCompleted,
}: {
  open: boolean;
  targets: DeleteTarget[];
  onClose: () => void;
  onCompleted: (deletedIds: string[]) => void;
}) {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const blocked = targets.filter((target) => (target.category_children?.length ?? 0) > 0);
  const deletable = targets.filter((target) => (target.category_children?.length ?? 0) === 0);
  const idsKey = targets.map((target) => target.id).join(",");

  useEffect(() => {
    if (open) {
      setBusy(false);
      setError(null);
    }
  }, [open, idsKey]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, busy, onClose]);

  const impact = useQuery({
    queryKey: ["buildkart", "categories", "delete-impact", idsKey],
    enabled: open && deletable.length > 0 && blocked.length === 0,
    queryFn: async () => {
      const counts = await Promise.all(
        deletable.map(async (target) => ({
          id: target.id,
          count: await fetchCategoryProductCount(target.id),
        })),
      );
      return counts;
    },
    staleTime: 0,
  });

  if (!open || targets.length === 0) return null;

  const counts = impact.data ?? [];
  const knownCounts = counts.filter((entry) => typeof entry.count === "number");
  const totalProducts = knownCounts.reduce((sum, entry) => sum + (entry.count ?? 0), 0);
  const countUnknown = counts.some((entry) => entry.count === null);
  const single = targets.length === 1 ? targets[0] : null;

  const confirm = async () => {
    if (busy || blocked.length > 0 || deletable.length === 0) return;
    setBusy(true);
    setError(null);
    const results = await Promise.allSettled(
      deletable.map((target) => deleteCategoryRequest(target.id)),
    );
    const deletedIds = deletable
      .filter((_, index) => results[index].status === "fulfilled")
      .map((target) => target.id);
    const failures = results
      .map((result, index) => ({ result, target: deletable[index] }))
      .filter(({ result }) => result.status === "rejected")
      .map(({ result, target }) => {
        const reason = (result as PromiseRejectedResult).reason;
        return `${target.name}: ${reason instanceof Error ? reason.message : "could not be deleted"}`;
      });
    if (deletedIds.length) {
      await invalidateCategoryQueries(queryClient);
      toast.success(
        deletedIds.length === 1
          ? "Category deleted"
          : `${deletedIds.length} categories deleted`,
      );
      onCompleted(deletedIds);
    }
    if (failures.length) {
      setBusy(false);
      setError(
        `${deletedIds.length ? `${deletedIds.length} deleted, ` : ""}${failures.length} failed — ${failures.join(" · ")}`,
      );
      return;
    }
    setBusy(false);
    onClose();
  };

  return (
    <div
      className="cat-dialog-overlay"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget && !busy) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="category-delete-title"
        aria-describedby="category-delete-description"
        className="cat-dialog"
        data-testid="category-delete-dialog"
      >
        <Heading id="category-delete-title" level="h2">
          {single ? `Delete “${single.name}”?` : `Delete ${targets.length} categories?`}
        </Heading>
        <div id="category-delete-description" className="cat-dialog-body">
          {blocked.length > 0 ? (
            <div className="cat-dialog-blocked" role="alert" data-testid="category-delete-blocked">
              {blocked
                .map(
                  (target) =>
                    `“${target.name}” has ${target.category_children?.length ?? 0} subcategor${
                      (target.category_children?.length ?? 0) === 1 ? "y" : "ies"
                    }.`,
                )
                .join(" ")}{" "}
              Move or delete the subcategories first — categories have two levels.
            </div>
          ) : (
            <>
              <p>
                {single
                  ? `“${single.name}” will be removed from the catalogue tree.`
                  : `${targets.length} categories will be removed from the catalogue tree.`}
              </p>
              <ul className="cat-dialog-list">
                <li>
                  {countUnknown && knownCounts.length === 0
                    ? "Products in this category stay in the catalogue and lose this category link."
                    : single
                      ? `${totalProducts} product${totalProducts === 1 ? "" : "s"} in this category stay in the catalogue and lose this category link${countUnknown ? " (count may be incomplete)" : ""}.`
                      : `Products in these categories stay in the catalogue and lose these category links${countUnknown ? " (product count unavailable for some)" : ""}.`}
                </li>
                <li>Category images and icon are removed with the category.</li>
                <li>Deletion is a soft delete in Medusa, but there is no restore action in the console.</li>
              </ul>
            </>
          )}
          {error ? (
            <p role="alert" className="cat-dialog-error" data-testid="category-delete-error">
              {error}
            </p>
          ) : null}
        </div>
        <div className="cat-dialog-actions">
          <Button
            type="button"
            variant="secondary"
            onClick={onClose}
            disabled={busy}
            data-testid="category-delete-cancel"
          >
            Cancel
          </Button>
          <Button
            type="button"
            variant="danger"
            onClick={() => void confirm()}
            disabled={busy || blocked.length > 0 || deletable.length === 0}
            data-testid="category-delete-confirm"
          >
            {busy
              ? "Deleting…"
              : single
                ? "Delete category"
                : `Delete ${targets.length} categories`}
          </Button>
        </div>
      </div>
    </div>
  );
}
