import {
  Button,
  Checkbox,
  Container,
  Heading,
  Input,
  Select,
  Text,
  toast,
} from "@medusajs/ui";
import {
  ChevronDownMini,
  ChevronRightMini,
  MagnifyingGlass,
  PencilSquare,
  Trash,
} from "@medusajs/icons";
import { usePermissions } from "@mercurjs/dashboard-shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  adminTreeNodes,
  categoryTreeKey,
  fetchCategoryTree,
  invalidateCategoryQueries,
  updateCategoryRequest,
  type AdminCategoryNode,
} from "../../lib/categories";
import { CategoryDeleteDialog } from "./components/category-delete-dialog";

export const handle = { permissions: "product_category:read" };

const PAGE_SIZE = 20;
type StatusFilter = "all" | "active" | "inactive";
type VisibilityFilter = "all" | "public" | "internal";
type KindFilter = "all" | "roots" | "subcategories";

type Row = {
  node: AdminCategoryNode;
  parent: AdminCategoryNode | null;
  depth: 0 | 1;
  showParentLabel: boolean;
};

function matchesFilters(
  node: AdminCategoryNode,
  query: string,
  status: StatusFilter,
  visibility: VisibilityFilter,
): boolean {
  const text = query.trim().toLocaleLowerCase();
  if (text && !`${node.name} ${node.handle}`.toLocaleLowerCase().includes(text)) return false;
  if (status === "active" && !node.is_active) return false;
  if (status === "inactive" && node.is_active) return false;
  if (visibility === "public" && node.is_internal) return false;
  if (visibility === "internal" && !node.is_internal) return false;
  return true;
}

/**
 * Catalogue -> Categories list.
 *
 * Replaces the native table so every action matches the operator's permissions, filters
 * cover status/visibility/level, bulk actions exist for leaves, the empty state points to
 * Create, and deletes use an impact-aware dialog instead of the generic prompt.
 */
export default function CategoriesListPage() {
  const queryClient = useQueryClient();
  const { hasPermission } = usePermissions();
  const canCreate = hasPermission("product_category:create");
  const canUpdate = hasPermission("product_category:update");
  const canDelete = hasPermission("product_category:delete");
  const canSelect = canUpdate || canDelete;

  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [visibilityFilter, setVisibilityFilter] = useState<VisibilityFilter>("all");
  const [kindFilter, setKindFilter] = useState<KindFilter>("all");
  const [page, setPage] = useState(0);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteTargets, setDeleteTargets] = useState<AdminCategoryNode[]>([]);
  const [bulkBusy, setBulkBusy] = useState(false);

  const tree = useQuery({ queryKey: categoryTreeKey, queryFn: fetchCategoryTree });
  const roots = useMemo(() => tree.data?.categories ?? [], [tree.data]);
  const allNodes = useMemo(() => adminTreeNodes(roots), [roots]);
  const filtersActive =
    query.trim().length > 0 || statusFilter !== "all" || visibilityFilter !== "all" || kindFilter !== "all";
  const hasAnyCategories = allNodes.length > 0;

  const groups = useMemo(() => {
    const result: Array<{ root: AdminCategoryNode; rootMatches: boolean; children: AdminCategoryNode[] }> = [];
    for (const root of roots) {
      if (kindFilter === "subcategories") {
        // Only subcategory rows are eligible in this mode.
      }
      const rootMatches =
        kindFilter !== "subcategories" && matchesFilters(root, query, statusFilter, visibilityFilter);
      const children =
        kindFilter === "roots"
          ? []
          : (root.category_children ?? []).filter((child) =>
              matchesFilters(child, query, statusFilter, visibilityFilter),
            );
      if (rootMatches || children.length > 0) result.push({ root, rootMatches, children });
    }
    return result;
  }, [roots, query, statusFilter, visibilityFilter, kindFilter]);

  const pageCount = Math.max(1, Math.ceil(groups.length / PAGE_SIZE));
  const safePage = Math.min(page, pageCount - 1);
  const pagedGroups = groups.slice(safePage * PAGE_SIZE, safePage * PAGE_SIZE + PAGE_SIZE);

  const rows: Row[] = useMemo(() => {
    const out: Row[] = [];
    for (const group of pagedGroups) {
      const isCollapsed = collapsed.has(group.root.id);
      if (group.rootMatches) {
        out.push({ node: group.root, parent: null, depth: 0, showParentLabel: false });
      }
      if (!isCollapsed && group.children.length > 0) {
        for (const child of group.children) {
          out.push({
            node: child,
            parent: group.root,
            depth: 1,
            showParentLabel: !group.rootMatches,
          });
        }
      }
    }
    return out;
  }, [pagedGroups, collapsed]);

  const visibleIds = rows.map((row) => row.node.id);
  const allVisibleSelected = visibleIds.length > 0 && visibleIds.every((id) => selected.has(id));
  const selectedNodes = allNodes.filter((node) => selected.has(node.id));

  const toggleSelected = (id: string, checked: boolean) => {
    setSelected((current) => {
      const next = new Set(current);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  const toggleAllVisible = (checked: boolean) => {
    setSelected((current) => {
      const next = new Set(current);
      for (const id of visibleIds) {
        if (checked) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  };

  const openDelete = (targets: AdminCategoryNode[]) => {
    setDeleteTargets(targets);
    setDeleteOpen(true);
  };

  const bulkPatch = useMutation({
    mutationFn: async ({ ids, patch }: { ids: string[]; patch: Record<string, unknown> }) => {
      const results = await Promise.allSettled(ids.map((id) => updateCategoryRequest(id, patch)));
      return {
        okIds: ids.filter((_, index) => results[index].status === "fulfilled"),
        failures: results
          .map((result, index) => ({ result, id: ids[index] }))
          .filter(({ result }) => result.status === "rejected")
          .map(({ result, id }) => {
            const reason = (result as PromiseRejectedResult).reason;
            return `${allNodes.find((node) => node.id === id)?.name ?? id}: ${
              reason instanceof Error ? reason.message : "failed"
            }`;
          }),
      };
    },
    onSuccess: async ({ okIds, failures }) => {
      await invalidateCategoryQueries(queryClient);
      if (okIds.length) toast.success(`${okIds.length} categor${okIds.length === 1 ? "y" : "ies"} updated`);
      if (failures.length) toast.error(`${failures.length} failed — ${failures.slice(0, 2).join(" · ")}`);
      setSelected(new Set());
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "Bulk update failed"),
    onSettled: () => setBulkBusy(false),
  });

  const runBulk = (patch: Record<string, unknown>) => {
    if (selected.size === 0 || bulkBusy) return;
    setBulkBusy(true);
    bulkPatch.mutate({ ids: [...selected], patch });
  };

  const clearFilters = () => {
    setQuery("");
    setStatusFilter("all");
    setVisibilityFilter("all");
    setKindFilter("all");
    setPage(0);
  };

  return (
    <Container className="divide-y p-0" data-testid="categories-list-page">
      <div className="cat-page-header">
        <div>
          <Heading>Categories</Heading>
          <Text className="text-ui-fg-subtle" size="small">
            Organize products into categories, and manage those categories&apos; ranking and hierarchy.
          </Text>
        </div>
        <div className="cat-page-header-actions">
          {canUpdate && groups.length > 0 ? (
            <Button size="small" variant="secondary" asChild data-testid="categories-edit-ranking">
              <Link to="/categories/organize">Edit ranking</Link>
            </Button>
          ) : null}
          {canCreate ? (
            <Button size="small" variant="secondary" asChild data-testid="categories-create">
              <Link to="/categories/create">Create</Link>
            </Button>
          ) : null}
        </div>
      </div>

      <div className="cat-filter-grid">
        <div className="cat-search-wrap">
          <MagnifyingGlass className="cat-search-icon" />
          <Input
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setPage(0);
            }}
            placeholder="Search categories…"
            aria-label="Search categories"
            className="cat-search-input"
            data-testid="categories-search"
          />
        </div>
        <Select
          value={statusFilter}
          onValueChange={(value) => {
            setStatusFilter(value === "active" || value === "inactive" ? value : "all");
            setPage(0);
          }}
        >
          <Select.Trigger className="cat-filter-select" aria-label="Filter by status" data-testid="categories-filter-status">
            <Select.Value />
          </Select.Trigger>
          <Select.Content>
            <Select.Item value="all">All statuses</Select.Item>
            <Select.Item value="active">Active</Select.Item>
            <Select.Item value="inactive">Inactive</Select.Item>
          </Select.Content>
        </Select>
        <Select
          value={visibilityFilter}
          onValueChange={(value) => {
            setVisibilityFilter(value === "public" || value === "internal" ? value : "all");
            setPage(0);
          }}
        >
          <Select.Trigger className="cat-filter-select" aria-label="Filter by visibility" data-testid="categories-filter-visibility">
            <Select.Value />
          </Select.Trigger>
          <Select.Content>
            <Select.Item value="all">All visibility</Select.Item>
            <Select.Item value="public">Public</Select.Item>
            <Select.Item value="internal">Internal</Select.Item>
          </Select.Content>
        </Select>
        <Select
          value={kindFilter}
          onValueChange={(value) => {
            setKindFilter(value === "roots" || value === "subcategories" ? value : "all");
            setPage(0);
          }}
        >
          <Select.Trigger className="cat-filter-select" aria-label="Filter by level" data-testid="categories-filter-kind">
            <Select.Value />
          </Select.Trigger>
          <Select.Content>
            <Select.Item value="all">All levels</Select.Item>
            <Select.Item value="roots">Top-level only</Select.Item>
            <Select.Item value="subcategories">Subcategories only</Select.Item>
          </Select.Content>
        </Select>
      </div>

      {canSelect && selected.size > 0 ? (
        <div
          className="cat-bulk-bar"
          role="region"
          aria-label="Bulk actions"
          data-testid="categories-bulk-bar"
        >
          <Text size="small" weight="plus">
            {selected.size} selected
          </Text>
          {canUpdate ? (
            <>
              <Button size="small" variant="secondary" disabled={bulkBusy} onClick={() => runBulk({ is_active: true })} data-testid="bulk-activate">
                Activate
              </Button>
              <Button size="small" variant="secondary" disabled={bulkBusy} onClick={() => runBulk({ is_active: false })} data-testid="bulk-deactivate">
                Deactivate
              </Button>
              <Button size="small" variant="secondary" disabled={bulkBusy} onClick={() => runBulk({ is_internal: false })} data-testid="bulk-public">
                Make public
              </Button>
              <Button size="small" variant="secondary" disabled={bulkBusy} onClick={() => runBulk({ is_internal: true })} data-testid="bulk-internal">
                Make internal
              </Button>
            </>
          ) : null}
          {canDelete ? (
            <Button
              size="small"
              variant="danger"
              disabled={bulkBusy}
              onClick={() => openDelete(selectedNodes)}
              data-testid="bulk-delete"
            >
              Delete selected
            </Button>
          ) : null}
          <Button size="small" variant="transparent" disabled={bulkBusy} onClick={() => setSelected(new Set())} data-testid="bulk-clear">
            Clear selection
          </Button>
        </div>
      ) : null}

      {tree.isPending ? (
        <div className="flex flex-col gap-2 px-4 py-8 sm:px-6" role="status" aria-live="polite">
          <Text size="small" className="text-ui-fg-subtle">Loading categories…</Text>
          {Array.from({ length: 5 }).map((_, index) => (
            <div key={index} className="h-9 w-full animate-pulse rounded-md bg-ui-bg-subtle" />
          ))}
        </div>
      ) : tree.isError ? (
        <div className="flex flex-col items-start gap-3 px-4 py-10 sm:px-6" role="alert">
          <Heading level="h2">Categories could not be loaded</Heading>
          <Text size="small" className="text-ui-fg-subtle">
            {tree.error instanceof Error ? tree.error.message : "The category tree request failed."}
          </Text>
          <Button size="small" variant="secondary" onClick={() => void tree.refetch()} data-testid="categories-retry">
            Retry
          </Button>
        </div>
      ) : !hasAnyCategories ? (
        <div className="cat-empty" data-testid="categories-empty">
          <Heading level="h2">No categories yet</Heading>
          <Text size="small" className="max-w-md text-ui-fg-subtle">
            Create a top-level category to start building the catalogue tree. Subcategories can be added from a top-level category afterwards.
          </Text>
          {canCreate ? (
            <Button size="small" asChild>
              <Link to="/categories/create" data-testid="categories-empty-create">Create your first category</Link>
            </Button>
          ) : null}
        </div>
      ) : groups.length === 0 ? (
        <div className="cat-empty" data-testid="categories-no-matches">
          <Heading level="h2">No categories match these filters</Heading>
          <Text size="small" className="text-ui-fg-subtle">
            Try a different search or clear the filters.
          </Text>
          <Button size="small" variant="secondary" onClick={clearFilters} data-testid="categories-clear-filters">
            Clear filters
          </Button>
        </div>
      ) : (
        <div className="cat-table-wrap">
          <table className="cat-table">
            <thead>
              <tr>
                {canSelect ? (
                  <th className="cat-col-check">
                    <Checkbox
                      checked={allVisibleSelected ? true : visibleIds.some((id) => selected.has(id)) ? "indeterminate" : false}
                      onCheckedChange={(checked) => toggleAllVisible(checked === true)}
                      aria-label="Select all visible categories"
                      data-testid="categories-select-all"
                    />
                  </th>
                ) : null}
                <th>Name</th>
                <th>Handle</th>
                <th>Status</th>
                <th>Visibility</th>
                <th className="cat-col-actions">Actions</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ node, parent, depth, showParentLabel }) => {
                const hasChildren = (node.category_children?.length ?? 0) > 0 && depth === 0;
                const isCollapsed = collapsed.has(node.id);
                return (
                  <tr key={node.id} data-testid={`category-row-${node.id}`}>
                    {canSelect ? (
                      <td className="cat-col-check">
                        <Checkbox
                          checked={selected.has(node.id)}
                          onCheckedChange={(checked) => toggleSelected(node.id, checked === true)}
                          aria-label={`Select ${node.name}`}
                          data-testid={`category-select-${node.id}`}
                        />
                      </td>
                    ) : null}
                    <td>
                      <div className={depth === 1 ? "cat-name-cell is-child" : "cat-name-cell"}>
                        {depth === 0 && hasChildren ? (
                          <button
                            type="button"
                            className="cat-collapse-btn"
                            onClick={() =>
                              setCollapsed((current) => {
                                const next = new Set(current);
                                if (next.has(node.id)) next.delete(node.id);
                                else next.add(node.id);
                                return next;
                              })
                            }
                            aria-label={isCollapsed ? `Expand ${node.name} subcategories` : `Collapse ${node.name} subcategories`}
                            aria-expanded={!isCollapsed}
                            data-testid={`category-toggle-${node.id}`}
                          >
                            {isCollapsed ? <ChevronRightMini /> : <ChevronDownMini />}
                          </button>
                        ) : depth === 1 ? (
                          <span className="cat-child-dot" aria-hidden="true" />
                        ) : null}
                        <div className="cat-name-copy">
                          <Link
                            to={`/categories/${encodeURIComponent(node.id)}`}
                            className="cat-name-link"
                            title={node.name}
                          >
                            {node.name}
                          </Link>
                          {showParentLabel && parent ? (
                            <span className="cat-parent-label">in {parent.name}</span>
                          ) : null}
                        </div>
                      </div>
                    </td>
                    <td className="cat-handle">/{node.handle}</td>
                    <td>
                      <span className={`cat-badge ${node.is_active ? "is-green" : "is-red"}`}>
                        {node.is_active ? "Active" : "Inactive"}
                      </span>
                    </td>
                    <td>
                      <span className={`cat-badge ${node.is_internal ? "is-orange" : "is-green"}`}>
                        {node.is_internal ? "Internal" : "Public"}
                      </span>
                    </td>
                    <td className="cat-col-actions">
                      <div className="cat-row-actions">
                        {canUpdate ? (
                          <Button
                            size="small"
                            variant="transparent"
                            asChild
                            aria-label={`Edit ${node.name}`}
                            data-testid={`category-edit-${node.id}`}
                          >
                            <Link to={`/categories/${encodeURIComponent(node.id)}/edit`} aria-label={`Edit ${node.name}`} title="Edit">
                              <PencilSquare />
                            </Link>
                          </Button>
                        ) : null}
                        {canDelete ? (
                          <Button
                            size="small"
                            variant="transparent"
                            aria-label={`Delete ${node.name}`}
                            title="Delete"
                            onClick={() => openDelete([node])}
                            data-testid={`category-delete-${node.id}`}
                          >
                            <Trash />
                          </Button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {hasAnyCategories && groups.length > 0 ? (
        <div className="cat-page-footer">
          <Text size="small" className="text-ui-fg-subtle" data-testid="categories-count">
            {filtersActive ? `${groups.length} of ${roots.length} top-level categories` : `${roots.length} top-level · ${allNodes.length - roots.length} subcategories`}
            {safePage > 0 || pageCount > 1 ? ` · page ${safePage + 1} of ${pageCount}` : ""}
          </Text>
          {pageCount > 1 ? (
            <div className="cat-page-footer-actions">
              <Button
                size="small"
                variant="secondary"
                disabled={safePage === 0}
                onClick={() => setPage(Math.max(0, safePage - 1))}
                data-testid="categories-prev"
              >
                Previous
              </Button>
              <Button
                size="small"
                variant="secondary"
                disabled={safePage >= pageCount - 1}
                onClick={() => setPage(Math.min(pageCount - 1, safePage + 1))}
                data-testid="categories-next"
              >
                Next
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}

      <CategoryDeleteDialog
        open={deleteOpen}
        targets={deleteTargets}
        onClose={() => setDeleteOpen(false)}
        onCompleted={(deletedIds) => {
          setSelected((current) => {
            const next = new Set(current);
            for (const id of deletedIds) next.delete(id);
            return next;
          });
          setDeleteTargets([]);
        }}
      />
    </Container>
  );
}
