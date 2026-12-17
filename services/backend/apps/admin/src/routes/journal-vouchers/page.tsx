import { DocumentText } from "@medusajs/icons";
import {
  Button,
  Checkbox,
  Container,
  Heading,
  Input,
  StatusBadge,
  Table,
  Text,
  Textarea,
} from "@medusajs/ui";
import type { RouteConfig } from "@mercurjs/dashboard-sdk";
import { SingleColumnPage } from "@mercurjs/dashboard-shared";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ConfirmModal,
  DetailGrid,
  DetailItem,
  FieldBlock,
  Notice,
  StatCard,
  StatRow,
  StatusPill,
  formatDateTime,
} from "../../components/erp-ui";
import { erpDownload, erpFetch, inr, todayIso } from "../../lib/erp-finance";

type VoucherKind = "journal" | "credit_note" | "debit_note";

type VoucherLine = {
  account?: string;
  party?: string;
  debit?: number | string;
  credit?: number | string;
  description?: string;
};

type VoucherHistoryEntry = {
  action: string;
  at: string;
  actor?: string | null;
  note?: string | null;
};

type Voucher = {
  id: string;
  seq: number;
  number: string;
  kind: VoucherKind;
  status: string;
  postingReference: string;
  payload: {
    kind?: string;
    posting?: {
      company?: string;
      journal?: string;
      date?: string;
      description?: string;
      reference?: string;
      lines?: VoucherLine[];
    };
  };
  summary: Record<string, unknown>;
  requestedBy: string;
  requestedAt: string | null;
  decidedBy: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  postedAt: string | null;
  outboxReference: string | null;
  moveId: number | null;
  moveNumber: string | null;
  lastError: string | null;
  history: VoucherHistoryEntry[];
  attachmentCount: number;
  createdAt: string | null;
  updatedAt: string | null;
};

type Attachment = {
  id: string;
  voucherId: string;
  filename: string;
  contentType: string;
  sizeBytes: number;
  sha256: string;
  uploadedBy: string | null;
  createdAt: string | null;
};

type VoucherList = { items: Voucher[]; count: number };
type VoucherDetail = { voucher: Voucher; attachments: Attachment[] };

type VoucherSubmitResponse = {
  voucher: Voucher;
  duplicate?: boolean;
};

type VoucherActionResponse = {
  voucher: Voucher;
  posted?: boolean;
  error?: string;
  entry?: { status?: string; lastError?: string | null; moveNumber?: string | null };
};

type JournalLineForm = {
  account: string;
  party: string;
  debit: string;
  credit: string;
  description: string;
};

export const config: RouteConfig = {
  label: "Journal vouchers",
  icon: DocumentText,
  rank: 23,
  nested: "/payouts",
};

const ACCEPTED_TYPES =
  "application/pdf,image/png,image/jpeg,text/csv,text/plain,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

function rupeesToMinor(value: string): number | null {
  const trimmed = value.trim();
  if (!trimmed) return 0;
  const number = Number(trimmed);
  if (!Number.isFinite(number) || number < 0) return null;
  const minor = Math.round(number * 100);
  if (Math.abs(number * 100 - minor) > 1e-6) return null;
  return minor;
}

function kindLabel(kind: VoucherKind): string {
  if (kind === "credit_note") return "Credit note";
  if (kind === "debit_note") return "Debit note";
  return "Journal";
}

function summaryTitle(voucher: Voucher): string {
  const summary = voucher.summary;
  if (voucher.kind === "journal") {
    return String(summary.description ?? voucher.payload.posting?.description ?? "");
  }
  const party = String(summary.party ?? "");
  const reason = String(summary.reason ?? "");
  return [party, reason].filter(Boolean).join(" · ");
}

function summaryAmountMinor(voucher: Voucher): number {
  const summary = voucher.summary;
  if (voucher.kind === "journal") return Number(summary.totalDebitMinor ?? 0);
  return Number(summary.amountMinor ?? 0);
}

function SummaryBadges({ voucher }: { voucher: Voucher }) {
  const summary = voucher.summary;
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
      <StatusBadge color="grey">{kindLabel(voucher.kind)}</StatusBadge>
      {voucher.kind === "journal" ? (
        <>
          <StatusBadge color="blue">{String(summary.company ?? "")}</StatusBadge>
          <StatusBadge color="grey">{String(summary.journal ?? "")}</StatusBadge>
          <StatusBadge color="green">{inr(Number(summary.totalDebitMinor ?? 0))}</StatusBadge>
        </>
      ) : (
        <>
          <StatusBadge color="purple">{String(summary.type ?? "").toUpperCase()}</StatusBadge>
          <StatusBadge color="blue">{String(summary.company ?? "")}</StatusBadge>
          <StatusBadge color="green">{inr(Number(summary.amountMinor ?? 0))}</StatusBadge>
        </>
      )}
    </div>
  );
}

export default function JournalVouchersPage() {
  const queryClient = useQueryClient();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [kindFilter, setKindFilter] = useState<string>("all");
  const [mode, setMode] = useState<"inbox" | "submit">("inbox");

  // Submit form state
  const [formKind, setFormKind] = useState<VoucherKind>("journal");
  const [company, setCompany] = useState("BazarBee India");
  const [journal, setJournal] = useState("MISC");
  const [date, setDate] = useState(todayIso());
  const [description, setDescription] = useState("");
  const [lines, setLines] = useState<JournalLineForm[]>([
    { account: "", party: "", debit: "", credit: "", description: "" },
    { account: "", party: "", debit: "", credit: "", description: "" },
  ]);
  // Note state
  const [noteRole, setNoteRole] = useState<"supplier" | "customer">("supplier");
  const [segment, setSegment] = useState<"b2c" | "b2b">("b2c");
  const [party, setParty] = useState("SUP-001");
  const [reason, setReason] = useState("");
  const [taxable, setTaxable] = useState("");
  const [gst, setGst] = useState("0");
  const [interState, setInterState] = useState(false);
  const [placeOfSupply, setPlaceOfSupply] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [formMessage, setFormMessage] = useState<{ tone: "error" | "success" | "info"; text: string } | null>(
    null,
  );

  // Detail/action state
  const [actionError, setActionError] = useState("");
  const [actionMessage, setActionMessage] = useState("");
  const [decisionNote, setDecisionNote] = useState("");
  const [rejectReason, setRejectReason] = useState("");
  const [confirmAction, setConfirmAction] = useState<"approve" | "reject" | "retry" | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [uploadBusy, setUploadBusy] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const list = useQuery({
    queryKey: ["buildkart", "vouchers", "list"],
    queryFn: () => erpFetch<VoucherList>("/admin/buildkart/finance/vouchers?limit=200"),
    refetchInterval: 30_000,
  });

  const detail = useQuery({
    queryKey: ["buildkart", "vouchers", "detail", selectedId],
    queryFn: () =>
      erpFetch<VoucherDetail>(
        `/admin/buildkart/finance/vouchers/${encodeURIComponent(String(selectedId))}`,
      ),
    enabled: Boolean(selectedId),
  });

  const vouchers = useMemo(() => list.data?.items ?? [], [list.data]);
  const counts = useMemo(() => {
    const result: Record<string, number> = {
      all: vouchers.length,
      pending_approval: 0,
      posted: 0,
      rejected: 0,
      failed: 0,
    };
    for (const voucher of vouchers) {
      result[voucher.status] = (result[voucher.status] ?? 0) + 1;
    }
    return result;
  }, [vouchers]);

  const filtered = useMemo(() => {
    return vouchers.filter((voucher) => {
      if (statusFilter !== "all" && voucher.status !== statusFilter) return false;
      if (kindFilter !== "all" && voucher.kind !== kindFilter) return false;
      return true;
    });
  }, [vouchers, statusFilter, kindFilter]);

  useEffect(() => {
    if (!selectedId && filtered.length > 0) {
      const first = filtered[0];
      setSelectedId(first.id);
    }
  }, [filtered, selectedId]);

  const selected = detail.data?.voucher ?? null;
  const attachments = detail.data?.attachments ?? [];

  const refreshAll = async () => {
    await queryClient.invalidateQueries({ queryKey: ["buildkart", "vouchers"] });
  };

  // Journal line balance preview
  const journalTotals = useMemo(() => {
    let debit = 0;
    let credit = 0;
    for (const line of lines) {
      debit += rupeesToMinor(line.debit) ?? 0;
      credit += rupeesToMinor(line.credit) ?? 0;
    }
    return { debit, credit, balanced: debit > 0 && debit === credit };
  }, [lines]);

  const updateLine = (index: number, patch: Partial<JournalLineForm>) => {
    setLines((current) => current.map((line, i) => (i === index ? { ...line, ...patch } : line)));
  };

  const submitVoucher = async () => {
    setFormMessage(null);
    setSubmitting(true);
    try {
      let body: Record<string, unknown>;
      if (formKind === "journal") {
        if (!description.trim()) {
          setFormMessage({ tone: "error", text: "Description is required." });
          return;
        }
        if (!journal.trim()) {
          setFormMessage({ tone: "error", text: "Journal code is required (for example MISC)." });
          return;
        }
        if (lines.length < 2) {
          setFormMessage({ tone: "error", text: "At least two journal lines are required." });
          return;
        }
        if (!journalTotals.balanced) {
          setFormMessage({
            tone: "error",
            text: `Entry must balance: debit ${inr(journalTotals.debit)} vs credit ${inr(journalTotals.credit)}.`,
          });
          return;
        }
        const payloadLines = lines.map((line, index) => {
          const debitMinor = rupeesToMinor(line.debit);
          const creditMinor = rupeesToMinor(line.credit);
          if (debitMinor === null || creditMinor === null) {
            throw new Error(`Line ${index + 1}: enter debit/credit in rupees with at most 2 decimals.`);
          }
          if ((debitMinor > 0) === (creditMinor > 0)) {
            throw new Error(`Line ${index + 1}: enter exactly one of debit or credit.`);
          }
          if (!line.account.trim()) throw new Error(`Line ${index + 1}: account code is required.`);
          return {
            account: line.account.trim(),
            ...(line.party.trim() ? { party: line.party.trim() } : {}),
            ...(debitMinor > 0 ? { debit_minor: debitMinor } : { credit_minor: creditMinor }),
            ...(line.description.trim() ? { description: line.description.trim() } : {}),
          };
        });
        body = {
          kind: "journal",
          company: company.trim(),
          journal: journal.trim(),
          date,
          description: description.trim(),
          lines: payloadLines,
        };
      } else {
        const taxableMinor = rupeesToMinor(taxable);
        const gstMinor = rupeesToMinor(gst || "0");
        if (taxableMinor === null || taxableMinor <= 0) {
          setFormMessage({ tone: "error", text: "Enter a positive taxable amount in rupees (2 decimals)." });
          return;
        }
        if (gstMinor === null) {
          setFormMessage({ tone: "error", text: "Enter a valid GST amount in rupees (0 or more)." });
          return;
        }
        if (!reason.trim()) {
          setFormMessage({ tone: "error", text: "Reason is required." });
          return;
        }
        body = {
          kind: formKind,
          party: party.trim(),
          party_role: noteRole,
          ...(noteRole === "customer" ? { segment } : {}),
          company: company.trim(),
          journal: "ADJ",
          date,
          reason: reason.trim(),
          taxable_minor: taxableMinor,
          gst_minor: gstMinor,
          inter_state: interState,
          ...(placeOfSupply.trim() ? { place_of_supply: placeOfSupply.trim() } : {}),
        };
      }
      const created = await erpFetch<VoucherSubmitResponse>("/admin/buildkart/finance/vouchers", {
        method: "POST",
        body: JSON.stringify(body),
      });
      setFormMessage({
        tone: "success",
        text: created.duplicate
          ? `Voucher ${created.voucher.number} already exists for this posting reference (${created.voucher.postingReference}); status ${created.voucher.status}.`
          : `Voucher ${created.voucher.number} submitted for approval (status ${created.voucher.status}, ref ${created.voucher.postingReference}).`,
      });
      setSelectedId(created.voucher.id);
      setMode("inbox");
      setStatusFilter("all");
      setKindFilter("all");
      await refreshAll();
    } catch (error) {
      setFormMessage({ tone: "error", text: (error as Error).message });
    } finally {
      setSubmitting(false);
    }
  };

  const runDecision = async () => {
    if (!selected || !confirmAction) return;
    setActionBusy(true);
    setActionError("");
    setActionMessage("");
    try {
      let response: VoucherActionResponse;
      if (confirmAction === "approve") {
        response = await erpFetch<VoucherActionResponse>(
          `/admin/buildkart/finance/vouchers/${selected.id}/approve`,
          { method: "POST", body: JSON.stringify({ note: decisionNote.trim() || undefined }) },
        );
        if (response.posted) {
          setActionMessage(
            `Approved and posted to Tryton move ${response.voucher.moveNumber ?? response.voucher.moveId}.`,
          );
        } else {
          setActionError(
            response.error ??
              "Voucher approved but posting did not complete; check the outbox monitor and retry.",
          );
        }
        setDecisionNote("");
      } else if (confirmAction === "reject") {
        response = await erpFetch<VoucherActionResponse>(
          `/admin/buildkart/finance/vouchers/${selected.id}/reject`,
          { method: "POST", body: JSON.stringify({ reason: rejectReason.trim() }) },
        );
        setActionMessage(`Voucher rejected: ${response.voucher.decisionNote ?? rejectReason.trim()}`);
        setRejectReason("");
      } else {
        response = await erpFetch<VoucherActionResponse>(
          `/admin/buildkart/finance/vouchers/${selected.id}/retry`,
          { method: "POST", body: JSON.stringify({}) },
        );
        if (response.posted) {
          setActionMessage(
            `Retry posted to Tryton move ${response.voucher.moveNumber ?? response.voucher.moveId}.`,
          );
        } else {
          setActionError(response.error ?? "Retry did not post the voucher yet.");
        }
      }
      await refreshAll();
    } catch (error) {
      setActionError((error as Error).message);
    } finally {
      setActionBusy(false);
      setConfirmAction(null);
    }
  };

  const uploadAttachment = async (file: File) => {
    if (!selected) return;
    setUploadBusy(true);
    setActionError("");
    setActionMessage("");
    try {
      if (file.size > 2 * 1024 * 1024) {
        throw new Error(`File is ${file.size} bytes; maximum is 2 MB.`);
      }
      const dataBase64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const result = String(reader.result ?? "");
          const comma = result.indexOf(",");
          resolve(comma >= 0 ? result.slice(comma + 1) : result);
        };
        reader.onerror = () => reject(new Error("Could not read the file."));
        reader.readAsDataURL(file);
      });
      await erpFetch(
        `/admin/buildkart/finance/vouchers/${selected.id}/attachments`,
        {
          method: "POST",
          body: JSON.stringify({
            filename: file.name,
            content_type: file.type || "application/octet-stream",
            data_base64: dataBase64,
          }),
        },
      );
      setActionMessage(`Attached ${file.name}.`);
      await refreshAll();
    } catch (error) {
      setActionError((error as Error).message);
    } finally {
      setUploadBusy(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const removeAttachment = async (attachment: Attachment) => {
    if (!selected) return;
    setActionError("");
    try {
      await erpFetch(
        `/admin/buildkart/finance/vouchers/${selected.id}/attachments/${attachment.id}`,
        { method: "DELETE" },
      );
      setActionMessage(`Removed ${attachment.filename}.`);
      await refreshAll();
    } catch (error) {
      setActionError((error as Error).message);
    }
  };

  const downloadAttachment = async (attachment: Attachment) => {
    if (!selected) return;
    setActionError("");
    try {
      await erpDownload(
        `/admin/buildkart/finance/vouchers/${selected.id}/attachments/${attachment.id}`,
        attachment.filename,
      );
    } catch (error) {
      setActionError((error as Error).message);
    }
  };

  const postingLines = selected?.payload.posting?.lines ?? [];

  return (
    <SingleColumnPage>
      <Container className="divide-y p-0">
        <div className="flex flex-col gap-3 px-6 py-5 md:flex-row md:items-start md:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Heading level="h1">Journal vouchers</Heading>
              <StatusBadge color="blue">Maker-checker</StatusBadge>
              <StatusBadge color="orange">{counts.pending_approval ?? 0} awaiting approval</StatusBadge>
            </div>
            <Text size="small" className="mt-1 text-ui-fg-subtle">
              Submit journal entries, credit notes and debit notes with supporting documents.
              Nothing reaches Tryton GL until a different finance operator approves the voucher.
            </Text>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="small"
              variant={mode === "inbox" ? "primary" : "secondary"}
              onClick={() => setMode("inbox")}
            >
              Approvals &amp; list
            </Button>
            <Button
              size="small"
              variant={mode === "submit" ? "primary" : "secondary"}
              onClick={() => setMode("submit")}
            >
              New voucher
            </Button>
            <Button
              size="small"
              variant="secondary"
              onClick={() => queryClient.invalidateQueries({ queryKey: ["buildkart", "vouchers"] })}
            >
              Refresh
            </Button>
          </div>
        </div>

        <StatRow>
          <StatCard label="Pending approval" value={counts.pending_approval ?? 0} tone="warning" />
          <StatCard label="Posted" value={counts.posted ?? 0} tone="success" />
          <StatCard label="Rejected" value={counts.rejected ?? 0} />
          <StatCard label="Failed posting" value={counts.failed ?? 0} tone="danger" />
          <StatCard label="Total vouchers" value={counts.all ?? 0} />
        </StatRow>

        {mode !== "submit" && formMessage ? (
          <Notice tone={formMessage.tone} onDismiss={() => setFormMessage(null)}>
            {formMessage.text}
          </Notice>
        ) : null}

        {mode === "submit" ? (
          <div style={{ padding: "16px 24px", display: "flex", flexDirection: "column", gap: 14 }}>
            <Text size="small" weight="plus">
              New voucher request
            </Text>
            {formMessage ? (
              <Notice tone={formMessage.tone} onDismiss={() => setFormMessage(null)}>
                {formMessage.text}
              </Notice>
            ) : null}
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
              {(
                [
                  ["journal", "Journal entry"],
                  ["credit_note", "Credit note"],
                  ["debit_note", "Debit note"],
                ] as Array<[VoucherKind, string]>
              ).map(([value, label]) => (
                <Button
                  key={value}
                  size="small"
                  variant={formKind === value ? "primary" : "secondary"}
                  onClick={() => {
                    setFormKind(value);
                    if (value !== "journal" && company === "BazarBee India") {
                      setCompany("BazarBee Trading");
                    }
                    if (value === "journal" && company === "BazarBee Trading") {
                      setCompany("BazarBee India");
                    }
                  }}
                >
                  {label}
                </Button>
              ))}
            </div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "flex-end" }}>
              <FieldBlock label="Company" width={180}>
                <Input value={company} onChange={(event) => setCompany(event.target.value)} />
              </FieldBlock>
              <FieldBlock label="Date" width={140}>
                <Input value={date} onChange={(event) => setDate(event.target.value)} placeholder="YYYY-MM-DD" />
              </FieldBlock>
              {formKind === "journal" ? (
                <FieldBlock label="Journal code" width={130}>
                  <Input value={journal} onChange={(event) => setJournal(event.target.value)} />
                </FieldBlock>
              ) : (
                <FieldBlock label="Party code" width={130}>
                  <Input value={party} onChange={(event) => setParty(event.target.value)} />
                </FieldBlock>
              )}
            </div>

            {formKind === "journal" ? (
              <>
                <FieldBlock label="Description">
                  <Input
                    value={description}
                    onChange={(event) => setDescription(event.target.value)}
                    placeholder="e.g. Office rent December 2026"
                  />
                </FieldBlock>
                <div className="overflow-x-auto">
                  <Table>
                    <Table.Header>
                      <Table.Row>
                        <Table.HeaderCell>Account</Table.HeaderCell>
                        <Table.HeaderCell>Party (optional)</Table.HeaderCell>
                        <Table.HeaderCell>Debit (INR)</Table.HeaderCell>
                        <Table.HeaderCell>Credit (INR)</Table.HeaderCell>
                        <Table.HeaderCell>Line description</Table.HeaderCell>
                        <Table.HeaderCell />
                      </Table.Row>
                    </Table.Header>
                    <Table.Body>
                      {lines.map((line, index) => (
                        <Table.Row key={index}>
                          <Table.Cell>
                            <Input
                              value={line.account}
                              onChange={(event) => updateLine(index, { account: event.target.value })}
                              placeholder="5040"
                            />
                          </Table.Cell>
                          <Table.Cell>
                            <Input
                              value={line.party}
                              onChange={(event) => updateLine(index, { party: event.target.value })}
                              placeholder="SUP-001"
                            />
                          </Table.Cell>
                          <Table.Cell>
                            <Input
                              value={line.debit}
                              onChange={(event) => updateLine(index, { debit: event.target.value })}
                              placeholder="0.00"
                            />
                          </Table.Cell>
                          <Table.Cell>
                            <Input
                              value={line.credit}
                              onChange={(event) => updateLine(index, { credit: event.target.value })}
                              placeholder="0.00"
                            />
                          </Table.Cell>
                          <Table.Cell>
                            <Input
                              value={line.description}
                              onChange={(event) => updateLine(index, { description: event.target.value })}
                              placeholder="Optional"
                            />
                          </Table.Cell>
                          <Table.Cell>
                            <Button
                              size="small"
                              variant="transparent"
                              disabled={lines.length <= 2}
                              onClick={() =>
                                setLines((current) => current.filter((_, i) => i !== index))
                              }
                            >
                              Remove
                            </Button>
                          </Table.Cell>
                        </Table.Row>
                      ))}
                    </Table.Body>
                  </Table>
                </div>
                <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 12 }}>
                  <Button
                    size="small"
                    variant="secondary"
                    onClick={() =>
                      setLines((current) => [
                        ...current,
                        { account: "", party: "", debit: "", credit: "", description: "" },
                      ])
                    }
                  >
                    Add line
                  </Button>
                  <StatusBadge color={journalTotals.balanced ? "green" : "orange"}>
                    Debit {inr(journalTotals.debit)} · Credit {inr(journalTotals.credit)}
                  </StatusBadge>
                  <Text size="small" className="text-ui-fg-subtle">
                    {journalTotals.balanced ? "Balanced" : "Not balanced (debits must equal credits)"}
                  </Text>
                </div>
              </>
            ) : (
              <>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                  {(
                    [
                      ["supplier", "Supplier"],
                      ["customer", "Customer"],
                    ] as Array<["supplier" | "customer", string]>
                  ).map(([value, label]) => (
                    <Button
                      key={value}
                      size="small"
                      variant={noteRole === value ? "primary" : "secondary"}
                      onClick={() => {
                        setNoteRole(value);
                        if (value === "supplier") setParty("SUP-001");
                      }}
                    >
                      {label}
                    </Button>
                  ))}
                  {noteRole === "customer" ? (
                    <>
                      {(
                        [
                          ["b2c", "B2C"],
                          ["b2b", "B2B"],
                        ] as Array<["b2c" | "b2b", string]>
                      ).map(([value, label]) => (
                        <Button
                          key={value}
                          size="small"
                          variant={segment === value ? "primary" : "secondary"}
                          onClick={() => setSegment(value)}
                        >
                          {label}
                        </Button>
                      ))}
                    </>
                  ) : null}
                </div>
                <FieldBlock label="Reason">
                  <Input
                    value={reason}
                    onChange={(event) => setReason(event.target.value)}
                    placeholder="e.g. Purchase return - damaged batch"
                  />
                </FieldBlock>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "flex-end" }}>
                  <FieldBlock label="Taxable amount (INR)" width={160}>
                    <Input
                      value={taxable}
                      onChange={(event) => setTaxable(event.target.value)}
                      placeholder="0.00"
                    />
                  </FieldBlock>
                  <FieldBlock label="GST amount (INR)" width={160}>
                    <Input value={gst} onChange={(event) => setGst(event.target.value)} placeholder="0.00" />
                  </FieldBlock>
                  <FieldBlock label="Place of supply (optional)" width={160}>
                    <Input
                      value={placeOfSupply}
                      onChange={(event) => setPlaceOfSupply(event.target.value)}
                      placeholder="08"
                    />
                  </FieldBlock>
                  <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13 }}>
                    <Checkbox
                      checked={interState}
                      onCheckedChange={(checked) => setInterState(checked === true)}
                    />
                    Inter-state (IGST)
                  </label>
                </div>
                <Text size="xsmall" className="text-ui-fg-subtle">
                  Posting reference is derived from the note type, date, party and reason; the note is
                  posted only after approval.
                </Text>
              </>
            )}

            <div style={{ display: "flex", gap: 8 }}>
              <Button size="small" variant="primary" onClick={submitVoucher} disabled={submitting}>
                {submitting ? "Submitting..." : "Submit for approval"}
              </Button>
              <Button
                size="small"
                variant="secondary"
                onClick={() => {
                  setFormMessage(null);
                  setMode("inbox");
                }}
              >
                Cancel
              </Button>
            </div>
          </div>
        ) : (
          <>
            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                gap: 12,
                alignItems: "center",
                padding: "12px 24px",
              }}
            >
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                {(
                  [
                    ["all", `All (${counts.all ?? 0})`],
                    ["pending_approval", `Pending (${counts.pending_approval ?? 0})`],
                    ["posted", `Posted (${counts.posted ?? 0})`],
                    ["rejected", `Rejected (${counts.rejected ?? 0})`],
                    ["failed", `Failed (${counts.failed ?? 0})`],
                  ] as Array<[string, string]>
                ).map(([value, label]) => (
                  <Button
                    key={value}
                    size="small"
                    variant={statusFilter === value ? "primary" : "secondary"}
                    onClick={() => setStatusFilter(value)}
                  >
                    {label}
                  </Button>
                ))}
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                {(
                  [
                    ["all", "All kinds"],
                    ["journal", "Journal"],
                    ["credit_note", "Credit note"],
                    ["debit_note", "Debit note"],
                  ] as Array<[string, string]>
                ).map(([value, label]) => (
                  <Button
                    key={value}
                    size="small"
                    variant={kindFilter === value ? "primary" : "secondary"}
                    onClick={() => setKindFilter(value)}
                  >
                    {label}
                  </Button>
                ))}
              </div>
            </div>

            {list.isPending ? (
              <Text size="small" className="px-6 py-8 text-ui-fg-subtle">
                Loading vouchers...
              </Text>
            ) : list.isError ? (
              <div className="flex items-center gap-3 px-6 py-6">
                <Text size="small" className="text-ui-fg-error">
                  {(list.error as Error).message}
                </Text>
                <Button size="small" variant="secondary" onClick={() => list.refetch()}>
                  Retry
                </Button>
              </div>
            ) : filtered.length === 0 ? (
              <div className="px-6 py-8">
                <Text size="small" className="text-ui-fg-subtle">
                  No vouchers match the filters. Submit a journal entry or note to start an approval.
                </Text>
                <Button
                  size="small"
                  variant="secondary"
                  className="mt-3"
                  onClick={() => setMode("submit")}
                >
                  New voucher
                </Button>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <Table.Header>
                    <Table.Row>
                      <Table.HeaderCell>Voucher</Table.HeaderCell>
                      <Table.HeaderCell>Summary</Table.HeaderCell>
                      <Table.HeaderCell>Status</Table.HeaderCell>
                      <Table.HeaderCell>Maker</Table.HeaderCell>
                      <Table.HeaderCell>Checker</Table.HeaderCell>
                      <Table.HeaderCell className="text-right">Attachments</Table.HeaderCell>
                      <Table.HeaderCell>Tryton move</Table.HeaderCell>
                      <Table.HeaderCell>Created</Table.HeaderCell>
                    </Table.Row>
                  </Table.Header>
                  <Table.Body>
                    {filtered.map((voucher) => (
                      <Table.Row
                        key={voucher.id}
                        style={{
                          cursor: "pointer",
                          background: voucher.id === selectedId ? "#f8fafc" : undefined,
                        }}
                        onClick={() => {
                          setSelectedId(voucher.id);
                          setActionError("");
                          setActionMessage("");
                        }}
                      >
                        <Table.Cell>
                          <Text weight="plus">{voucher.number}</Text>
                          <Text size="xsmall" className="text-ui-fg-subtle">
                            {voucher.postingReference}
                          </Text>
                        </Table.Cell>
                        <Table.Cell>
                          <div>{summaryTitle(voucher) || "-"}</div>
                          <div style={{ marginTop: 2 }}>
                            <Text size="xsmall" className="text-ui-fg-subtle">
                              {kindLabel(voucher.kind)} · {inr(summaryAmountMinor(voucher))}
                            </Text>
                          </div>
                        </Table.Cell>
                        <Table.Cell>
                          <StatusPill status={voucher.status} />
                        </Table.Cell>
                        <Table.Cell>{voucher.requestedBy}</Table.Cell>
                        <Table.Cell>{voucher.decidedBy ?? "-"}</Table.Cell>
                        <Table.Cell className="text-right">{voucher.attachmentCount}</Table.Cell>
                        <Table.Cell>{voucher.moveNumber ?? "-"}</Table.Cell>
                        <Table.Cell>{formatDateTime(voucher.createdAt)}</Table.Cell>
                      </Table.Row>
                    ))}
                  </Table.Body>
                </Table>
              </div>
            )}

            {selectedId ? (
              <div style={{ borderTop: "1px solid #e5e7eb" }}>
                {detail.isPending ? (
                  <Text size="small" className="px-6 py-6 text-ui-fg-subtle">
                    Loading voucher...
                  </Text>
                ) : detail.isError ? (
                  <Notice tone="error">{(detail.error as Error).message}</Notice>
                ) : selected ? (
                  <>
                    <div
                      style={{
                        display: "flex",
                        flexWrap: "wrap",
                        gap: 10,
                        alignItems: "center",
                        justifyContent: "space-between",
                        padding: "14px 24px 6px",
                      }}
                    >
                      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
                        <Text size="large" weight="plus">
                          {selected.number}
                        </Text>
                        <StatusPill status={selected.status} />
                        <SummaryBadges voucher={selected} />
                      </div>
                      <Button
                        size="small"
                        variant="transparent"
                        onClick={() => {
                          setSelectedId(null);
                          setActionError("");
                          setActionMessage("");
                        }}
                      >
                        Close detail
                      </Button>
                    </div>
                    {actionMessage ? (
                      <Notice tone="success" onDismiss={() => setActionMessage("")}>
                        {actionMessage}
                      </Notice>
                    ) : null}
                    {actionError ? (
                      <Notice tone="error" onDismiss={() => setActionError("")}>
                        {actionError}
                      </Notice>
                    ) : null}
                    {selected.lastError && selected.status === "failed" ? (
                      <Notice tone="warning">Last posting error: {selected.lastError}</Notice>
                    ) : null}
                    <DetailGrid>
                      <DetailItem label="Posting reference">{selected.postingReference}</DetailItem>
                      <DetailItem label="Company / Journal / Date">
                        {String(selected.payload.posting?.company ?? "")} ·{" "}
                        {String(selected.payload.posting?.journal ?? "")} ·{" "}
                        {String(selected.payload.posting?.date ?? "")}
                      </DetailItem>
                      <DetailItem label="Maker">{selected.requestedBy}</DetailItem>
                      <DetailItem label="Submitted at">{formatDateTime(selected.requestedAt)}</DetailItem>
                      <DetailItem label="Checker">{selected.decidedBy ?? "Awaiting review"}</DetailItem>
                      <DetailItem label="Decided at">{formatDateTime(selected.decidedAt)}</DetailItem>
                      <DetailItem label="Decision note">{selected.decisionNote ?? "-"}</DetailItem>
                      <DetailItem label="Tryton move">
                        {selected.moveNumber ?? "-"}
                        {selected.moveId ? ` (id ${selected.moveId})` : ""}
                      </DetailItem>
                      <DetailItem label="Posted at">{formatDateTime(selected.postedAt)}</DetailItem>
                      <DetailItem label="Outbox reference">{selected.outboxReference ?? "-"}</DetailItem>
                    </DetailGrid>

                    {postingLines.length > 0 ? (
                      <div className="overflow-x-auto" style={{ padding: "0 0 8px" }}>
                        <Table>
                          <Table.Header>
                            <Table.Row>
                              <Table.HeaderCell>Account</Table.HeaderCell>
                              <Table.HeaderCell>Party</Table.HeaderCell>
                              <Table.HeaderCell>Description</Table.HeaderCell>
                              <Table.HeaderCell className="text-right">Debit</Table.HeaderCell>
                              <Table.HeaderCell className="text-right">Credit</Table.HeaderCell>
                            </Table.Row>
                          </Table.Header>
                          <Table.Body>
                            {postingLines.map((line, index) => (
                              <Table.Row key={index}>
                                <Table.Cell>
                                  <code>{line.account}</code>
                                </Table.Cell>
                                <Table.Cell>{line.party ?? "-"}</Table.Cell>
                                <Table.Cell>{line.description ?? "-"}</Table.Cell>
                                <Table.Cell className="text-right">
                                  {Number(line.debit ?? 0) > 0 ? inr(Number(line.debit)) : "-"}
                                </Table.Cell>
                                <Table.Cell className="text-right">
                                  {Number(line.credit ?? 0) > 0 ? inr(Number(line.credit)) : "-"}
                                </Table.Cell>
                              </Table.Row>
                            ))}
                          </Table.Body>
                        </Table>
                      </div>
                    ) : null}

                    {/* Attachments */}
                    <div style={{ padding: "12px 24px" }}>
                      <Text size="small" weight="plus" className="mb-2">
                        Supporting documents ({attachments.length})
                      </Text>
                      {attachments.length === 0 ? (
                        <Text size="small" className="text-ui-fg-subtle">
                          No attachments yet.
                        </Text>
                      ) : (
                        <Table>
                          <Table.Header>
                            <Table.Row>
                              <Table.HeaderCell>File</Table.HeaderCell>
                              <Table.HeaderCell>Type</Table.HeaderCell>
                              <Table.HeaderCell className="text-right">Size</Table.HeaderCell>
                              <Table.HeaderCell>Uploaded by</Table.HeaderCell>
                              <Table.HeaderCell>Uploaded at</Table.HeaderCell>
                              <Table.HeaderCell />
                            </Table.Row>
                          </Table.Header>
                          <Table.Body>
                            {attachments.map((attachment) => (
                              <Table.Row key={attachment.id}>
                                <Table.Cell>
                                  <Text weight="plus">{attachment.filename}</Text>
                                  <Text size="xsmall" className="text-ui-fg-subtle">
                                    sha256 {attachment.sha256.slice(0, 16)}...
                                  </Text>
                                </Table.Cell>
                                <Table.Cell>{attachment.contentType}</Table.Cell>
                                <Table.Cell className="text-right">{attachment.sizeBytes} B</Table.Cell>
                                <Table.Cell>{attachment.uploadedBy ?? "-"}</Table.Cell>
                                <Table.Cell>{formatDateTime(attachment.createdAt)}</Table.Cell>
                                <Table.Cell>
                                  <div style={{ display: "flex", gap: 6, justifyContent: "flex-end" }}>
                                    <Button
                                      size="small"
                                      variant="secondary"
                                      onClick={() => downloadAttachment(attachment)}
                                    >
                                      Download
                                    </Button>
                                    {selected.status === "pending_approval" ? (
                                      <Button
                                        size="small"
                                        variant="transparent"
                                        onClick={() => removeAttachment(attachment)}
                                      >
                                        Remove
                                      </Button>
                                    ) : null}
                                  </div>
                                </Table.Cell>
                              </Table.Row>
                            ))}
                          </Table.Body>
                        </Table>
                      )}
                      {selected.status === "pending_approval" ? (
                        <div style={{ marginTop: 10, display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center" }}>
                          <input
                            ref={fileInputRef}
                            type="file"
                            accept={ACCEPTED_TYPES}
                            disabled={uploadBusy}
                            onChange={(event) => {
                              const file = event.target.files?.[0];
                              if (file) void uploadAttachment(file);
                            }}
                          />
                          <Text size="xsmall" className="text-ui-fg-subtle">
                            PDF, PNG, JPEG, CSV, TXT or XLSX · max 2 MB · base64 upload
                          </Text>
                        </div>
                      ) : (
                        <Text size="xsmall" className="mt-2 text-ui-fg-subtle">
                          Attachments are locked once the voucher is no longer pending approval.
                        </Text>
                      )}
                    </div>

                    {/* Decision area */}
                    {selected.status === "pending_approval" ? (
                      <div
                        style={{
                          padding: "12px 24px 20px",
                          display: "flex",
                          flexDirection: "column",
                          gap: 10,
                        }}
                      >
                        <Text size="small" weight="plus">
                          Approval decision
                        </Text>
                        <Text size="xsmall" className="text-ui-fg-subtle">
                          Four-eyes rule: the approving or rejecting operator must be a different
                          person from the maker ({selected.requestedBy}). Approving queues the posting
                          in the Tryton outbox and posts it immediately.
                        </Text>
                        <FieldBlock label="Approval note (optional)">
                          <Textarea
                            rows={2}
                            value={decisionNote}
                            onChange={(event) => setDecisionNote(event.target.value)}
                            placeholder="e.g. Verified supporting invoice"
                          />
                        </FieldBlock>
                        <FieldBlock label="Rejection reason (required to reject)">
                          <Textarea
                            rows={2}
                            value={rejectReason}
                            onChange={(event) => setRejectReason(event.target.value)}
                            placeholder="Explain what the maker must fix"
                          />
                        </FieldBlock>
                        <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                          <Button
                            size="small"
                            variant="primary"
                            disabled={actionBusy}
                            onClick={() => setConfirmAction("approve")}
                          >
                            Approve &amp; post
                          </Button>
                          <Button
                            size="small"
                            variant="danger"
                            disabled={actionBusy || !rejectReason.trim()}
                            onClick={() => setConfirmAction("reject")}
                          >
                            Reject
                          </Button>
                        </div>
                      </div>
                    ) : null}
                    {selected.status === "failed" ? (
                      <div style={{ padding: "12px 24px 20px", display: "flex", gap: 8, alignItems: "center" }}>
                        <Button
                          size="small"
                          variant="primary"
                          disabled={actionBusy}
                          onClick={() => setConfirmAction("retry")}
                        >
                          Retry posting
                        </Button>
                        <Text size="xsmall" className="text-ui-fg-subtle">
                          Retries the outbox post with the same posting reference (idempotent).
                        </Text>
                      </div>
                    ) : null}

                    {/* History */}
                    <div style={{ padding: "12px 24px 20px", borderTop: "1px solid #e5e7eb" }}>
                      <Text size="small" weight="plus" className="mb-2">
                        Workflow history
                      </Text>
                      {selected.history.length === 0 ? (
                        <Text size="small" className="text-ui-fg-subtle">
                          No history entries.
                        </Text>
                      ) : (
                        <ul style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 13 }}>
                          {selected.history.map((entry, index) => (
                            <li key={index} style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                              <StatusBadge color="grey">{entry.action.replace(/_/g, " ")}</StatusBadge>
                              <span>{formatDateTime(entry.at)}</span>
                              <span>by {entry.actor ?? "-"}</span>
                              {entry.note ? <span>· {entry.note}</span> : null}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </>
                ) : null}
              </div>
            ) : null}
          </>
        )}
      </Container>

      <ConfirmModal
        open={confirmAction !== null}
        title={
          confirmAction === "approve"
            ? `Approve ${selected?.number ?? "voucher"} and post to Tryton?`
            : confirmAction === "reject"
              ? `Reject ${selected?.number ?? "voucher"}?`
              : `Retry posting ${selected?.number ?? "voucher"}?`
        }
        confirmLabel={
          confirmAction === "approve"
            ? "Approve & post"
            : confirmAction === "reject"
              ? "Reject voucher"
              : "Retry posting"
        }
        danger={confirmAction === "reject"}
        busy={actionBusy}
        onCancel={() => setConfirmAction(null)}
        onConfirm={() => void runDecision()}
      >
        {selected && confirmAction === "approve" ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <div>
              This creates a posted Tryton GL move for <strong>{String(selected.payload.posting?.company ?? "")}</strong>{" "}
              ({String(selected.payload.posting?.journal ?? "")}, {String(selected.payload.posting?.date ?? "")}).
            </div>
            <div>
              Amount: <strong>{inr(summaryAmountMinor(selected))}</strong> · accounts:{" "}
              {postingLines.map((line) => line.account).filter(Boolean).join(", ")}
            </div>
            <div>
              Maker: <strong>{selected.requestedBy}</strong> — you must be signed in as a different
              finance operator or the API will refuse with 403.
            </div>
            <div>Supporting documents: {attachments.length}. History will record your identity.</div>
          </div>
        ) : selected && confirmAction === "reject" ? (
          <div>
            Reject <strong>{selected.number}</strong>? Reason:{" "}
            <strong>{rejectReason.trim() || "(missing)"}</strong>. Nothing will be posted to Tryton.
          </div>
        ) : selected ? (
          <div>
            Retry posting <strong>{selected.number}</strong> for reference{" "}
            <code>{selected.postingReference}</code>? The outbox will reuse the same reference.
          </div>
        ) : null}
      </ConfirmModal>
    </SingleColumnPage>
  );
}
