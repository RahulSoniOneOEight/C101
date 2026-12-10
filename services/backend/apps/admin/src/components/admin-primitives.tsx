import {
  Button,
  Copy,
  Heading,
  Input,
  Skeleton,
  StatusBadge,
  Table,
  Text,
} from "@medusajs/ui";
import type { ReactNode } from "react";

export function PageHeader({
  title,
  description,
  count,
  badge,
  actions,
}: {
  title: string;
  description?: ReactNode;
  count?: number | string;
  badge?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3 px-6 py-5 md:flex-row md:items-start md:justify-between">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <Heading level="h1">{title}</Heading>
          {badge}
        </div>
        {description ? (
          <Text size="small" className="mt-1 text-ui-fg-subtle">
            {description}
          </Text>
        ) : null}
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        {count !== undefined ? (
          <StatusBadge color="grey">{count}</StatusBadge>
        ) : null}
        {actions}
      </div>
    </div>
  );
}

export function TestDataBanner({
  visible,
  children,
}: {
  visible: boolean;
  children?: ReactNode;
}) {
  if (!visible) return null;
  return (
    <div
      role="status"
      className="flex flex-col gap-2 border-b border-ui-border-base bg-ui-bg-subtle px-6 py-3 sm:flex-row sm:items-start"
    >
      <StatusBadge color="orange">Demo data</StatusBadge>
      <Text size="small" className="text-ui-fg-subtle">
        {children ??
          "Shipments, returns and money movement on this page are simulated. No carrier, stock or payment is moved."}
      </Text>
    </div>
  );
}

export function TableSkeleton({
  rows = 8,
  columns,
}: {
  rows?: number;
  columns: number;
}) {
  return (
    <Table.Body>
      {Array.from({ length: rows }).map((_, rowIndex) => (
        <Table.Row key={rowIndex}>
          {Array.from({ length: columns }).map((__, columnIndex) => (
            <Table.Cell key={columnIndex}>
              <Skeleton className="h-4 w-full max-w-[220px]" />
            </Table.Cell>
          ))}
        </Table.Row>
      ))}
    </Table.Body>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-2 px-6 py-16 text-center">
      <Text size="small" weight="plus">
        {title}
      </Text>
      <Text size="small" className="max-w-md text-ui-fg-subtle">
        {description}
      </Text>
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}

export function ErrorState({
  message,
  correlationId,
  onRetry,
}: {
  message: string;
  correlationId?: string | null;
  onRetry?: () => void;
}) {
  return (
    <div className="flex flex-col items-center gap-2 px-6 py-16 text-center">
      <Text size="small" weight="plus" className="text-ui-fg-error">
        {message}
      </Text>
      {correlationId ? (
        <Text size="xsmall" className="text-ui-fg-subtle">
          Reference: {correlationId}
        </Text>
      ) : null}
      {onRetry ? (
        <Button size="small" variant="secondary" onClick={onRetry}>
          Retry
        </Button>
      ) : null}
    </div>
  );
}

export function SearchField({
  value,
  onChange,
  placeholder,
  label,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  label: string;
}) {
  return (
    <Input
      type="search"
      value={value}
      onChange={(event) => onChange(event.target.value)}
      placeholder={placeholder}
      aria-label={label}
      className="w-full sm:max-w-xs"
    />
  );
}

export function Pagination({
  page,
  pageSize,
  total,
  onPrevious,
  onNext,
}: {
  page: number;
  pageSize: number;
  total: number;
  onPrevious: () => void;
  onNext: () => void;
}) {
  const first = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const last = Math.min(page * pageSize, total);
  const canGoBack = page > 1;
  const canGoForward = last < total;
  return (
    <div className="flex flex-col gap-2 border-t border-ui-border-base px-6 py-3 sm:flex-row sm:items-center sm:justify-between">
      <Text size="small" className="text-ui-fg-subtle">
        {total === 0 ? "No rows" : `Showing ${first}–${last} of ${total}`}
      </Text>
      <div className="flex gap-2">
        <Button
          size="small"
          variant="secondary"
          onClick={onPrevious}
          disabled={!canGoBack}
        >
          Previous
        </Button>
        <Button
          size="small"
          variant="secondary"
          onClick={onNext}
          disabled={!canGoForward}
        >
          Next
        </Button>
      </div>
    </div>
  );
}

export function CopyableId({
  value,
  label,
}: {
  value: string;
  label: string;
}) {
  return (
    <span className="inline-flex max-w-full items-center gap-1">
      <code
        className="truncate rounded bg-ui-bg-subtle px-1.5 py-0.5 font-mono text-[11px] text-ui-fg-subtle"
        title={value}
      >
        {value}
      </code>
      <Copy
        content={value}
        variant="mini"
        aria-label={`Copy ${label}`}
        title={`Copy ${label}`}
      />
    </span>
  );
}
