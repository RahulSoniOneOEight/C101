import { Button, StatusBadge, Text } from "@medusajs/ui";
import type { ReactNode } from "react";

export type BadgeTone = "green" | "red" | "blue" | "orange" | "purple" | "grey";

export function StatCard({
  label,
  value,
  hint,
  tone,
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  tone?: "default" | "danger" | "success" | "warning";
}) {
  const color =
    tone === "danger"
      ? "#b91c1c"
      : tone === "success"
        ? "#15803d"
        : tone === "warning"
          ? "#b45309"
          : undefined;
  return (
    <div
      style={{
        minWidth: 140,
        flex: "1 1 140px",
        border: "1px solid #e5e7eb",
        borderRadius: 8,
        padding: "10px 12px",
      }}
    >
      <Text size="xsmall" className="text-ui-fg-subtle">
        {label}
      </Text>
      <div style={{ color, fontWeight: 600, fontSize: 18, lineHeight: "26px" }}>{value}</div>
      {hint ? (
        <Text size="xsmall" className="text-ui-fg-subtle">
          {hint}
        </Text>
      ) : null}
    </div>
  );
}

export function StatRow({ children }: { children: ReactNode }) {
  return (
    <div
      style={{
        display: "flex",
        flexWrap: "wrap",
        gap: 12,
        padding: "16px 24px",
      }}
    >
      {children}
    </div>
  );
}

export function Notice({
  tone = "info",
  children,
  onDismiss,
}: {
  tone?: "info" | "error" | "success" | "warning";
  children: ReactNode;
  onDismiss?: () => void;
}) {
  const styles: Record<string, { background: string; border: string; color: string }> = {
    info: { background: "#eff6ff", border: "#bfdbfe", color: "#1e3a8a" },
    success: { background: "#f0fdf4", border: "#bbf7d0", color: "#166534" },
    error: { background: "#fef2f2", border: "#fecaca", color: "#991b1b" },
    warning: { background: "#fffbeb", border: "#fde68a", color: "#92400e" },
  };
  const style = styles[tone];
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      style={{
        margin: "12px 24px",
        padding: "10px 12px",
        borderRadius: 8,
        border: `1px solid ${style.border}`,
        background: style.background,
        color: style.color,
        fontSize: 13,
        display: "flex",
        gap: 12,
        alignItems: "flex-start",
        justifyContent: "space-between",
      }}
    >
      <div style={{ whiteSpace: "pre-wrap", wordBreak: "break-word" }}>{children}</div>
      {onDismiss ? (
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss message"
          style={{ background: "transparent", border: "none", cursor: "pointer", color: "inherit" }}
        >
          ×
        </button>
      ) : null}
    </div>
  );
}

export function PermissionNotice({
  show,
  permissions,
}: {
  show: boolean;
  permissions: string[];
}) {
  if (!show) return null;
  return (
    <Notice tone="warning">
      Your account lacks {permissions.join(", ")} permission — the matching action buttons on
      this screen are disabled. Ask an administrator for the required BuildKart role if you need
      to perform these actions.
    </Notice>
  );
}

export function ConfirmModal({
  open,
  title,
  children,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  busy = false,
  danger = false,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  children?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  busy?: boolean;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  if (!open) return null;
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 50,
        background: "rgba(15, 23, 42, 0.45)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 16,
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget && !busy) onCancel();
      }}
    >
      <div
        style={{
          maxWidth: 560,
          width: "100%",
          background: "var(--ui-bg-base, #ffffff)",
          borderRadius: 12,
          border: "1px solid #e5e7eb",
          boxShadow: "0 20px 45px rgba(15, 23, 42, 0.25)",
          padding: 20,
          display: "flex",
          flexDirection: "column",
          gap: 12,
          maxHeight: "85vh",
          overflowY: "auto",
        }}
      >
        <Text size="large" weight="plus">
          {title}
        </Text>
        {children ? <div style={{ fontSize: 13 }}>{children}</div> : null}
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 4 }}>
          <Button size="small" variant="secondary" onClick={onCancel} disabled={busy}>
            {cancelLabel}
          </Button>
          <Button
            size="small"
            variant={danger ? "danger" : "primary"}
            onClick={onConfirm}
            disabled={busy}
          >
            {busy ? "Working..." : confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}

export function Pill({
  children,
  tone = "grey",
}: {
  children: ReactNode;
  tone?: BadgeTone;
}) {
  return <StatusBadge color={tone}>{children}</StatusBadge>;
}

const STATUS_TONES: Record<string, BadgeTone> = {
  // generic
  active: "green",
  ok: "green",
  paid: "green",
  posted: "green",
  received: "green",
  executed: "green",
  matched: "green",
  closed: "green",
  awarded: "green",
  approved: "green",
  done: "green",
  // in-progress
  pending: "orange",
  pending_approval: "orange",
  scheduled: "orange",
  open: "blue",
  quoted: "blue",
  in_transit: "blue",
  partial: "orange",
  expiring_soon: "orange",
  low: "orange",
  due: "orange",
  not_billed: "grey",
  // negative
  failed: "red",
  rejected: "red",
  expired: "red",
  overdue: "red",
  mismatch: "red",
  cancelled: "grey",
  draft: "grey",
  not_due: "grey",
  no_expiry: "grey",
  critical: "red",
  out: "red",
  disabled: "grey",
};

export function statusTone(status: string | null | undefined): BadgeTone {
  if (!status) return "grey";
  return STATUS_TONES[status.toLowerCase()] ?? "grey";
}

export function StatusPill({ status }: { status: string | null | undefined }) {
  const label = (status ?? "-").replace(/_/g, " ");
  return <StatusBadge color={statusTone(status)}>{label}</StatusBadge>;
}

export function FieldBlock({
  label,
  children,
  width,
}: {
  label: string;
  children: ReactNode;
  width?: number | string;
}) {
  return (
    <div style={{ width }}>
      <Text size="xsmall" className="mb-1 text-ui-fg-subtle">
        {label}
      </Text>
      {children}
    </div>
  );
}

export function DetailGrid({ children }: { children: ReactNode }) {
  return (
    <div
      style={{
        display: "grid",
        gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))",
        gap: "8px 16px",
        padding: "12px 24px",
      }}
    >
      {children}
    </div>
  );
}

export function DetailItem({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <div>
      <Text size="xsmall" className="text-ui-fg-subtle">
        {label}
      </Text>
      <div style={{ fontSize: 13, wordBreak: "break-word" }}>{children}</div>
    </div>
  );
}

export function bps(value: number | null | undefined): string {
  if (value === null || value === undefined) return "-";
  return `${(value / 100).toFixed(1)}%`;
}

export function qty(value: number | null | undefined): string {
  if (value === null || value === undefined) return "-";
  return Number(value).toLocaleString("en-IN", { maximumFractionDigits: 3 });
}

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return "-";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("en-IN", {
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}
