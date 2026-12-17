import { Container, Heading, Text, Button } from "@medusajs/ui";
import { defineWidgetConfig } from "@mercurjs/dashboard-sdk";
import { useQuery } from "@tanstack/react-query";
import { categoryAuditKey, fetchCategoryAudit, type CategoryAuditItem } from "../lib/categories";

type CategoryContext = {
  id?: string;
  name?: string;
};

const ACTION_LABEL: Record<CategoryAuditItem["action"], string> = {
  created: "Created",
  updated: "Edited",
  deleted: "Deleted",
  reordered: "Moved",
  bulk_updated: "Bulk update",
};

function formatWhen(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString(undefined, {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/**
 * Recent changes for one category. Rows are append-only audit entries written by the
 * category write middleware and the atomic reorder endpoint.
 */
function CategoryAuditHistory({ data }: { data?: CategoryContext }) {
  const id = data?.id ?? "";
  const audit = useQuery({
    queryKey: categoryAuditKey(id),
    queryFn: () => fetchCategoryAudit(id, 12),
    enabled: Boolean(id),
    staleTime: 0,
  });
  const items = audit.data?.items ?? [];

  return (
    <Container className="divide-y p-0" data-testid="category-audit-history">
      <div className="flex items-center justify-between px-6 py-4">
        <div>
          <Heading level="h2">Recent changes</Heading>
          <Text size="small" className="mt-1 text-ui-fg-subtle">
            Who changed this category and what changed.
          </Text>
        </div>
      </div>
      <div className="px-6 py-4">
        {audit.isPending ? (
          <div className="flex flex-col gap-2" role="status" aria-live="polite">
            <Text size="small" className="text-ui-fg-subtle">Loading history…</Text>
            <div className="h-4 w-3/4 animate-pulse rounded bg-ui-bg-subtle" />
            <div className="h-4 w-1/2 animate-pulse rounded bg-ui-bg-subtle" />
          </div>
        ) : audit.isError ? (
          <div className="flex flex-col items-start gap-2" role="alert">
            <Text size="small" className="text-ui-fg-error">
              Change history could not be loaded.
            </Text>
            <Button size="small" variant="secondary" onClick={() => void audit.refetch()}>
              Retry
            </Button>
          </div>
        ) : items.length === 0 ? (
          <Text size="small" className="text-ui-fg-subtle">
            No changes recorded yet. New edits, moves and bulk updates will appear here.
          </Text>
        ) : (
          <ol className="flex flex-col gap-3">
            {items.map((item) => (
              <li key={String(item.id)} className="flex flex-col gap-1" data-testid="category-audit-item">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-full bg-ui-bg-subtle px-2 py-0.5 text-xs font-medium text-ui-fg-subtle">
                    {ACTION_LABEL[item.action] ?? item.action}
                  </span>
                  <Text size="xsmall" className="text-ui-fg-subtle">{formatWhen(item.at)}</Text>
                </div>
                <Text size="small">{item.summary}</Text>
                <Text size="xsmall" className="text-ui-fg-subtle">
                  {item.actor_email ?? item.actor_id ?? "System"}
                </Text>
              </li>
            ))}
          </ol>
        )}
      </div>
    </Container>
  );
}

export const config = defineWidgetConfig({ zone: "categories.detail.side.after" });

export default CategoryAuditHistory;
