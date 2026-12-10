import { Copy, StatusBadge, Text } from "@medusajs/ui";
import type { ReactNode } from "react";

export function CopyableId({
  value,
  label,
  display,
}: {
  value: string;
  label: string;
  display?: string;
}) {
  return (
    <span className="inline-flex max-w-full items-center gap-1">
      <code
        className="truncate rounded bg-ui-bg-subtle px-1.5 py-0.5 font-mono text-[11px] text-ui-fg-subtle"
        title={value}
      >
        {display ?? value}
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

export function DemoDataBanner({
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
          "Shipment and return data in this seller view is simulated. No carrier, stock or payment is moved."}
      </Text>
    </div>
  );
}

export function SellerEmptyState({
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

export function SellerErrorState({
  message,
  onRetry,
}: {
  message: string;
  onRetry?: () => void;
}) {
  return (
    <div className="flex flex-col items-center gap-2 px-6 py-16 text-center">
      <Text size="small" weight="plus" className="text-ui-fg-error">
        {message}
      </Text>
      {onRetry ? (
        <button
          type="button"
          className="rounded-md border border-ui-border-base px-3 py-1 text-sm"
          onClick={onRetry}
        >
          Retry
        </button>
      ) : null}
    </div>
  );
}
