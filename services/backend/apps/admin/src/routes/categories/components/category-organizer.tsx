import { Button, Select, Text, toast } from "@medusajs/ui";
import { ArrowDownMini, ArrowUpMini } from "@medusajs/icons";
import { RouteFocusModal } from "@mercurjs/dashboard-shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  buildCategoryReorderMoves,
  categoryTreeKey,
  fetchCategoryTree,
  invalidateCategoryQueries,
  reorderCategoriesRequest,
  ROOT_PARENT,
  type AdminCategoryNode,
} from "../../../lib/categories";

type DraftTree = AdminCategoryNode[];

function cloneTree(tree: AdminCategoryNode[]): DraftTree {
  return tree.map((root) => ({
    ...root,
    parent_category_id: root.parent_category_id ?? null,
    category_children: (root.category_children ?? []).map((child) => ({
      ...child,
      parent_category_id: root.id,
      category_children: [],
    })),
  }));
}

/** Renumbers ranks from array order so the staged tree is always save-ready. */
function normalizeTree(tree: DraftTree): DraftTree {
  return tree.map((root, rootIndex) => ({
    ...root,
    rank: rootIndex,
    parent_category_id: null,
    category_children: (root.category_children ?? []).map((child, childIndex) => ({
      ...child,
      parent_category_id: root.id,
      rank: childIndex,
      category_children: [],
    })),
  }));
}

/**
 * Accessible, two-level ranking editor. Replaces the native drag-and-drop organizer:
 * - roots can be reordered and leaf roots can become subcategories (and back);
 * - subcategories can be reordered inside their parent or moved to another top-level category;
 * - a parent with subcategories cannot be nested, so a third level cannot be created here;
 * - every change is staged locally and saved in one atomic batch request with Undo/Retry.
 */
export function CategoryOrganizer({ focusId, backTo }: { focusId?: string; backTo: string }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const tree = useQuery({ queryKey: categoryTreeKey, queryFn: fetchCategoryTree });
  const baseline = useMemo(() => normalizeTree(cloneTree(tree.data?.categories ?? [])), [tree.data]);
  const [draft, setDraft] = useState<DraftTree | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const announcerTimer = useRef<number | null>(null);

  // A fresh server snapshot replaces any local draft (e.g. after refetch/save).
  useEffect(() => {
    setDraft(null);
    setFailure(null);
  }, [tree.dataUpdatedAt]);

  useEffect(
    () => () => {
      if (announcerTimer.current !== null) window.clearTimeout(announcerTimer.current);
    },
    [],
  );

  const working = draft ?? baseline;
  const moves = useMemo(() => (draft ? buildCategoryReorderMoves(baseline, working) : []), [draft, baseline, working]);
  const dirty = moves.length > 0;

  const announce = (message: string) => {
    setAnnouncement(message);
    if (announcerTimer.current !== null) window.clearTimeout(announcerTimer.current);
  };

  const updateDraft = (next: DraftTree) => {
    setFailure(null);
    setDraft(normalizeTree(next));
  };

  const moveRoot = (rootId: string, direction: -1 | 1) => {
    const index = working.findIndex((root) => root.id === rootId);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= working.length) return;
    const next = working.map((root) => ({ ...root, category_children: [...(root.category_children ?? [])] }));
    const [item] = next.splice(index, 1);
    next.splice(target, 0, item);
    updateDraft(next);
    announce(`Moved ${item.name} to position ${target + 1} of ${next.length}.`);
  };

  const moveChild = (rootId: string, childId: string, direction: -1 | 1) => {
    const next = working.map((root) => ({ ...root, category_children: [...(root.category_children ?? [])] }));
    const root = next.find((item) => item.id === rootId);
    if (!root) return;
    const siblings = root.category_children;
    const index = siblings.findIndex((child) => child.id === childId);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= siblings.length) return;
    const [item] = siblings.splice(index, 1);
    siblings.splice(target, 0, item);
    updateDraft(next);
    announce(`Moved ${item.name} to position ${target + 1} of ${siblings.length} under ${root.name}.`);
  };

  const changeParent = (nodeId: string, targetParentId: string | null) => {
    const next = working.map((root) => ({ ...root, category_children: [...(root.category_children ?? [])] }));
    let moving: AdminCategoryNode | null = null;
    const rootIndex = next.findIndex((root) => root.id === nodeId);
    if (rootIndex >= 0) {
      if ((next[rootIndex].category_children ?? []).length > 0) return;
      if (targetParentId === nodeId) return;
      [moving] = next.splice(rootIndex, 1);
    } else {
      for (const root of next) {
        const index = root.category_children.findIndex((child) => child.id === nodeId);
        if (index >= 0) {
          [moving] = root.category_children.splice(index, 1);
          break;
        }
      }
    }
    if (!moving) return;
    if (targetParentId === null) {
      next.push({ ...moving, parent_category_id: null, category_children: [] });
      updateDraft(next);
      announce(`Moved ${moving.name} to top level at position ${next.length}.`);
      return;
    }
    const target = next.find((root) => root.id === targetParentId);
    if (!target || target.id === moving.id) return;
    target.category_children.push({ ...moving, parent_category_id: target.id, category_children: [] });
    updateDraft(next);
    announce(`Moved ${moving.name} under ${target.name} at position ${target.category_children.length}.`);
  };

  const undo = () => {
    setDraft(null);
    setFailure(null);
    setConfirmDiscard(false);
    announce("All unsaved changes were undone.");
  };

  const save = useMutation({
    mutationFn: () => reorderCategoriesRequest(moves),
    onSuccess: async (result) => {
      await invalidateCategoryQueries(queryClient);
      toast.success(`Ranking saved (${result.updated} categor${result.updated === 1 ? "y" : "ies"} updated)`);
      setDraft(null);
      setFailure(null);
      navigate(backTo);
    },
    onError: (error) => {
      const message = error instanceof Error ? error.message : "The ranking could not be saved.";
      setFailure(message);
      toast.error(message);
    },
  });

  const close = () => {
    if (dirty) {
      setConfirmDiscard(true);
      return;
    }
    navigate(backTo);
  };

  const totalCount = working.reduce((count, root) => count + 1 + (root.category_children?.length ?? 0), 0);

  return (
    <div className="cat-org" data-testid="category-organizer">
      <div className="cat-org-header">
        <div>
          <RouteFocusModal.Title>Edit ranking &amp; hierarchy</RouteFocusModal.Title>
          <Text size="small" className="text-ui-fg-subtle">
            Categories have two levels. Changes stay local until you save them together.
          </Text>
        </div>
        <div className="cat-org-header-actions">
          <Button size="small" variant="secondary" onClick={close} data-testid="organizer-close">
            Close
          </Button>
        </div>
      </div>
      <div className="cat-org-body">
        <div className="cat-org-inner">
          <p className="cat-sr-only" role="status" aria-live="polite" data-testid="organizer-announcer">
            {announcement}
          </p>
          {tree.isPending ? (
            <Text role="status" size="small">Loading categories…</Text>
          ) : tree.isError ? (
            <div className="cat-org-error" role="alert">
              <Text size="small">Could not load the category tree. Retry before reordering.</Text>
              <div style={{ marginTop: 10 }}>
                <Button size="small" variant="secondary" onClick={() => void tree.refetch()} data-testid="organizer-retry">
                  Retry
                </Button>
              </div>
            </div>
          ) : working.length === 0 ? (
            <div className="cat-org-help">
              <Text size="small" className="text-ui-fg-subtle">No categories to organize yet.</Text>
            </div>
          ) : (
            <>
              <div className="cat-org-help">
                Use the arrow buttons to change position. Use <strong>Parent category</strong> to move a leaf category under another top-level category or back to the top level. A category with subcategories cannot be nested. Keyboard: Tab to a button or selector and press Enter / Space.
              </div>
              {failure ? (
                <div className="cat-org-error" role="alert" data-testid="organizer-error">
                  Nothing was saved — {failure} Your changes are still here; press Save changes to retry or Undo changes to discard them.
                </div>
              ) : null}
              <ul className="cat-org-list" aria-label="Top-level categories">
                {working.map((root, rootIndex) => {
                  const children = root.category_children ?? [];
                  const rootHasFocus = focusId === root.id;
                  const rootLocked = children.length > 0;
                  const otherRoots = working.filter((item) => item.id !== root.id);
                  return (
                    <li
                      key={root.id}
                      className={`cat-org-group${rootHasFocus ? " is-focus" : ""}`}
                      data-testid={`organizer-root-${root.id}`}
                    >
                      <div className="cat-org-root-row">
                        <span className="cat-org-index" aria-hidden="true">{rootIndex + 1}</span>
                        <div className="cat-org-main">
                          <span className="cat-org-name" title={root.name} data-testid={`organizer-name-${root.id}`}>{root.name}</span>
                          <span className={`cat-badge ${root.is_active ? "is-green" : "is-red"}`}>
                            {root.is_active ? "Active" : "Inactive"}
                          </span>
                          <span className={`cat-badge ${root.is_internal ? "is-orange" : "is-green"}`}>
                            {root.is_internal ? "Internal" : "Public"}
                          </span>
                          {children.length > 0 ? (
                            <span className="cat-org-count">
                              {children.length} subcategor{children.length === 1 ? "y" : "ies"}
                            </span>
                          ) : null}
                        </div>
                        <div className="cat-org-controls">
                          <Button
                            size="small"
                            variant="transparent"
                            aria-label={`Move ${root.name} up`}
                            disabled={rootIndex === 0 || save.isPending}
                            onClick={() => moveRoot(root.id, -1)}
                            data-testid={`organizer-up-${root.id}`}
                          >
                            <ArrowUpMini />
                          </Button>
                          <Button
                            size="small"
                            variant="transparent"
                            aria-label={`Move ${root.name} down`}
                            disabled={rootIndex === working.length - 1 || save.isPending}
                            onClick={() => moveRoot(root.id, 1)}
                            data-testid={`organizer-down-${root.id}`}
                          >
                            <ArrowDownMini />
                          </Button>
                        </div>
                        {rootLocked ? (
                          <span className="cat-org-locked" data-testid={`organizer-locked-${root.id}`}>
                            Has subcategories — stays top-level
                          </span>
                        ) : (
                          <Select
                            value={ROOT_PARENT}
                            onValueChange={(value) => {
                              if (value !== ROOT_PARENT) changeParent(root.id, value);
                            }}
                            disabled={save.isPending}
                          >
                            <Select.Trigger
                              className="cat-org-select"
                              aria-label={`Parent category for ${root.name}`}
                              data-testid={`organizer-parent-${root.id}`}
                            >
                              <Select.Value placeholder="Top level" />
                            </Select.Trigger>
                            <Select.Content>
                              <Select.Item value={ROOT_PARENT}>Top level (current)</Select.Item>
                              {otherRoots.map((item) => (
                                <Select.Item key={item.id} value={item.id}>
                                  Move under {item.name}
                                </Select.Item>
                              ))}
                            </Select.Content>
                          </Select>
                        )}
                      </div>
                      {children.length > 0 ? (
                        <ul className="cat-org-children" aria-label={`Subcategories of ${root.name}`}>
                          {children.map((child, childIndex) => {
                            const childFocus = focusId === child.id;
                            return (
                              <li
                                key={child.id}
                                className={`cat-org-child-row${childFocus ? " is-focus" : ""}`}
                                data-testid={`organizer-row-${child.id}`}
                              >
                                <span className="cat-org-main">
                                  <span className="cat-org-child-dot" aria-hidden="true" />
                                  <span className="cat-org-name" title={child.name} data-testid={`organizer-name-${child.id}`}>{child.name}</span>
                                  <span className={`cat-badge ${child.is_active ? "is-green" : "is-red"}`}>
                                    {child.is_active ? "Active" : "Inactive"}
                                  </span>
                                  <span className={`cat-badge ${child.is_internal ? "is-orange" : "is-green"}`}>
                                    {child.is_internal ? "Internal" : "Public"}
                                  </span>
                                </span>
                                <span className="cat-org-controls">
                                  <Button
                                    size="small"
                                    variant="transparent"
                                    aria-label={`Move ${child.name} up`}
                                    disabled={childIndex === 0 || save.isPending}
                                    onClick={() => moveChild(root.id, child.id, -1)}
                                    data-testid={`organizer-up-${child.id}`}
                                  >
                                    <ArrowUpMini />
                                  </Button>
                                  <Button
                                    size="small"
                                    variant="transparent"
                                    aria-label={`Move ${child.name} down`}
                                    disabled={childIndex === children.length - 1 || save.isPending}
                                    onClick={() => moveChild(root.id, child.id, 1)}
                                    data-testid={`organizer-down-${child.id}`}
                                  >
                                    <ArrowDownMini />
                                  </Button>
                                </span>
                                <Select
                                  value={root.id}
                                  onValueChange={(value) => changeParent(child.id, value === ROOT_PARENT ? null : value)}
                                  disabled={save.isPending}
                                >
                                  <Select.Trigger
                                    className="cat-org-select"
                                    aria-label={`Parent category for ${child.name}`}
                                    data-testid={`organizer-parent-${child.id}`}
                                  >
                                    <Select.Value />
                                  </Select.Trigger>
                                  <Select.Content>
                                    <Select.Item value={ROOT_PARENT}>Top level (make a category)</Select.Item>
                                    {working.map((item) => (
                                      <Select.Item key={item.id} value={item.id}>
                                        {item.name}
                                      </Select.Item>
                                    ))}
                                  </Select.Content>
                                </Select>
                              </li>
                            );
                          })}
                        </ul>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </div>
      </div>
      <div className="cat-org-footer">
        <div className="cat-org-status">
          <span data-testid="organizer-change-count" aria-live="polite">
            {dirty ? `${moves.length} unsaved change${moves.length === 1 ? "" : "s"}` : `No changes yet · ${totalCount} categories`}
          </span>
          {confirmDiscard ? (
            <span className="cat-org-discard" role="alert" data-testid="organizer-discard-prompt">
              Discard {moves.length} unsaved change{moves.length === 1 ? "" : "s"}?{" "}
              <button type="button" onClick={() => setConfirmDiscard(false)} data-testid="organizer-keep-editing">
                Keep editing
              </button>{" "}
              /{" "}
              <button type="button" onClick={() => navigate(backTo)} data-testid="organizer-confirm-discard">
                Discard &amp; close
              </button>
            </span>
          ) : null}
        </div>
        <div className="cat-org-footer-actions">
          <Button
            type="button"
            size="small"
            variant="secondary"
            onClick={undo}
            disabled={!dirty || save.isPending}
            data-testid="organizer-undo"
          >
            Undo changes
          </Button>
          <Button
            type="button"
            size="small"
            variant="secondary"
            onClick={close}
            disabled={save.isPending}
            data-testid="organizer-cancel"
          >
            Cancel
          </Button>
          <Button
            type="button"
            size="small"
            onClick={() => {
              if (dirty && !save.isPending) save.mutate();
            }}
            disabled={!dirty || save.isPending || tree.isError}
            data-testid="organizer-save"
          >
            {save.isPending ? "Saving…" : "Save changes"}
          </Button>
        </div>
      </div>
    </div>
  );
}
