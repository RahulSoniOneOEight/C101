import { CreditCard } from "@medusajs/icons";
import {
  Button,
  Container,
  Heading,
  Input,
  StatusBadge,
  Table,
  Text,
} from "@medusajs/ui";
import type { RouteConfig } from "@mercurjs/dashboard-sdk";
import { SingleColumnPage } from "@mercurjs/dashboard-shared";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { erpFetch, inr, todayIso } from "../../lib/erp-finance";

type NoteListItem = {
  id: number;
  reference: string;
  status: string;
  attempts: number;
  lastError: string | null;
  moveId: number | null;
  moveNumber: string | null;
  note_type: "credit" | "debit";
  updatedAt: string | null;
};

type NoteList = { items: NoteListItem[]; count: number };

type NoteResult = {
  note: {
    type: "credit" | "debit";
    party: string;
    amountMinor: number;
    reference: string;
    interState: boolean;
    taxSplit: { cgstMinor: number; sgstMinor: number; igstMinor: number };
  };
  entry: NoteListItem;
  posted: boolean;
  duplicate?: boolean;
};

export const config: RouteConfig = {
  label: "Credit / debit notes",
  icon: CreditCard,
  rank: 20,
  nested: "/payouts",
};

function statusColor(status: string): "green" | "red" | "blue" | "orange" | "grey" {
  if (status === "posted") return "green";
  if (status === "failed") return "red";
  if (status === "pending" || status === "posting") return "orange";
  return "grey";
}

function rupeesToMinor(value: string): number | null {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) return null;
  return Math.round(number * 100);
}

export default function CreditDebitNotesPage() {
  const queryClient = useQueryClient();
  const [noteType, setNoteType] = useState<"credit" | "debit">("credit");
  const [role, setRole] = useState<"supplier" | "customer">("supplier");
  const [segment, setSegment] = useState<"b2c" | "b2b">("b2c");
  const [party, setParty] = useState("SUP-001");
  const [company, setCompany] = useState("BazarBee Trading");
  const [date, setDate] = useState(todayIso());
  const [reason, setReason] = useState("");
  const [taxable, setTaxable] = useState("");
  const [gst, setGst] = useState("0");
  const [interState, setInterState] = useState(false);
  const [placeOfSupply, setPlaceOfSupply] = useState("");
  const [reference, setReference] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState("");
  const [result, setResult] = useState<NoteResult | null>(null);

  const list = useQuery({
    queryKey: ["buildkart", "credit-debit-notes"],
    queryFn: () =>
      erpFetch<NoteList>("/admin/buildkart/finance/credit-debit-notes?type=all&limit=50"),
  });

  const submit = async () => {
    setFormError("");
    setResult(null);
    const taxableMinor = rupeesToMinor(taxable);
    const gstMinor = rupeesToMinor(gst || "0");
    if (taxableMinor === null || taxableMinor <= 0) {
      setFormError("Enter a positive taxable amount in rupees.");
      return;
    }
    if (gstMinor === null) {
      setFormError("Enter a valid GST amount in rupees (0 or more).");
      return;
    }
    setSubmitting(true);
    try {
      const body: Record<string, unknown> = {
        note_type: noteType,
        party: party.trim(),
        party_role: role,
        company: company.trim(),
        journal: "ADJ",
        date,
        reason: reason.trim(),
        taxable_minor: taxableMinor,
        gst_minor: gstMinor,
        inter_state: interState,
      };
      if (role === "customer") body.segment = segment;
      if (placeOfSupply.trim()) body.place_of_supply = placeOfSupply.trim();
      if (reference.trim()) body.reference = reference.trim();
      const created = await erpFetch<NoteResult>(
        "/admin/buildkart/finance/credit-debit-notes",
        { method: "POST", body: JSON.stringify(body) },
      );
      setResult(created);
      setReason("");
      setTaxable("");
      setGst("0");
      await queryClient.invalidateQueries({ queryKey: ["buildkart", "credit-debit-notes"] });
    } catch (error) {
      setFormError((error as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <SingleColumnPage>
      <Container className="divide-y p-0">
        <div className="flex flex-col gap-3 px-6 py-5 md:flex-row md:items-start md:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Heading level="h1">Credit / debit notes</Heading>
              <StatusBadge color="blue">Tryton outbox</StatusBadge>
            </div>
            <Text size="small" className="mt-1 text-ui-fg-subtle">
              Create a balanced GST credit or debit note (supplier or customer) posted
              idempotently to Tryton, and track recent notes in the posting outbox.
            </Text>
          </div>
          <Button
            size="small"
            variant="secondary"
            onClick={() =>
              queryClient.invalidateQueries({ queryKey: ["buildkart", "credit-debit-notes"] })
            }
          >
            Refresh list
          </Button>
        </div>

        <div style={{ padding: "16px 24px" }}>
          <Text size="small" weight="plus" className="mb-3">
            New note
          </Text>
          <div className="flex flex-wrap items-end gap-3">
            <div className="flex items-end gap-1">
              {(
                [
                  ["credit", "Credit note"],
                  ["debit", "Debit note"],
                ] as Array<[typeof noteType, string]>
              ).map(([value, label]) => (
                <Button
                  key={value}
                  size="small"
                  variant={noteType === value ? "primary" : "secondary"}
                  onClick={() => setNoteType(value)}
                >
                  {label}
                </Button>
              ))}
            </div>
            <div className="flex items-end gap-1">
              {(
                [
                  ["supplier", "Supplier"],
                  ["customer", "Customer"],
                ] as Array<[typeof role, string]>
              ).map(([value, label]) => (
                <Button
                  key={value}
                  size="small"
                  variant={role === value ? "primary" : "secondary"}
                  onClick={() => {
                    setRole(value);
                    if (value === "supplier") setParty("SUP-001");
                  }}
                >
                  {label}
                </Button>
              ))}
            </div>
            {role === "customer" ? (
              <div className="flex items-end gap-1">
                {(
                  [
                    ["b2c", "B2C"],
                    ["b2b", "B2B"],
                  ] as Array<[typeof segment, string]>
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
              </div>
            ) : null}
          </div>

          <div className="mt-3 flex flex-wrap items-end gap-3">
            <div>
              <Text size="xsmall" className="mb-1 text-ui-fg-subtle">
                Party code
              </Text>
              <Input
                className="w-32"
                value={party}
                onChange={(event) => setParty(event.target.value)}
              />
            </div>
            <div>
              <Text size="xsmall" className="mb-1 text-ui-fg-subtle">
                Company
              </Text>
              <Input
                className="w-44"
                value={company}
                onChange={(event) => setCompany(event.target.value)}
              />
            </div>
            <div>
              <Text size="xsmall" className="mb-1 text-ui-fg-subtle">
                Date
              </Text>
              <Input
                className="w-32"
                value={date}
                onChange={(event) => setDate(event.target.value)}
              />
            </div>
            <div>
              <Text size="xsmall" className="mb-1 text-ui-fg-subtle">
                Taxable (INR)
              </Text>
              <Input
                className="w-28"
                value={taxable}
                placeholder="100.00"
                onChange={(event) => setTaxable(event.target.value)}
              />
            </div>
            <div>
              <Text size="xsmall" className="mb-1 text-ui-fg-subtle">
                GST (INR)
              </Text>
              <Input
                className="w-24"
                value={gst}
                onChange={(event) => setGst(event.target.value)}
              />
            </div>
            <div>
              <Text size="xsmall" className="mb-1 text-ui-fg-subtle">
                Place of supply (optional)
              </Text>
              <Input
                className="w-36"
                value={placeOfSupply}
                placeholder="e.g. 29 / Karnataka"
                onChange={(event) => setPlaceOfSupply(event.target.value)}
              />
            </div>
            <div className="flex items-end gap-1">
              <Button
                size="small"
                variant={!interState ? "primary" : "secondary"}
                onClick={() => setInterState(false)}
              >
                Intra (CGST+SGST)
              </Button>
              <Button
                size="small"
                variant={interState ? "primary" : "secondary"}
                onClick={() => setInterState(true)}
              >
                Inter (IGST)
              </Button>
            </div>
          </div>

          <div className="mt-3 flex flex-wrap items-end gap-3">
            <div style={{ flex: "1 1 320px", minWidth: 260 }}>
              <Text size="xsmall" className="mb-1 text-ui-fg-subtle">
                Reason
              </Text>
              <Input
                value={reason}
                placeholder="Damaged goods returned to vendor"
                onChange={(event) => setReason(event.target.value)}
              />
            </div>
            <div>
              <Text size="xsmall" className="mb-1 text-ui-fg-subtle">
                Reference (optional)
              </Text>
              <Input
                className="w-56"
                value={reference}
                placeholder="auto CN:/DN: reference"
                onChange={(event) => setReference(event.target.value)}
              />
            </div>
            <Button size="small" isLoading={submitting} onClick={() => submit()}>
              Post {noteType} note
            </Button>
          </div>

          {formError ? (
            <Text size="small" className="mt-3 text-ui-fg-error">
              {formError}
            </Text>
          ) : null}
          {result ? (
            <div className="mt-3">
              <StatusBadge color={result.posted ? "green" : "red"}>
                {result.duplicate
                  ? "already existed"
                  : result.posted
                    ? "posted"
                    : "queued (not posted)"}
              </StatusBadge>
              <Text size="small" className="mt-1">
                {result.note.reference} · {inr(result.note.amountMinor)} · move{" "}
                {result.entry.moveNumber ?? "-"} · tax CGST {inr(result.note.taxSplit.cgstMinor)} /
                SGST {inr(result.note.taxSplit.sgstMinor)} / IGST{" "}
                {inr(result.note.taxSplit.igstMinor)}
              </Text>
            </div>
          ) : null}
        </div>

        <div className="px-6 py-4">
          <Text size="small" weight="plus">
            Recent credit / debit notes
          </Text>
        </div>
        {list.isPending ? (
          <Text size="small" className="px-6 py-6 text-ui-fg-subtle">
            Loading notes...
          </Text>
        ) : list.isError ? (
          <div className="flex items-center gap-3 px-6 py-4">
            <Text size="small" className="text-ui-fg-error">
              {(list.error as Error).message}
            </Text>
            <Button size="small" variant="secondary" onClick={() => list.refetch()}>
              Retry
            </Button>
          </div>
        ) : (list.data?.items.length ?? 0) === 0 ? (
          <Text size="small" className="px-6 py-6 text-ui-fg-subtle">
            No credit or debit notes posted yet.
          </Text>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <Table.Header>
                <Table.Row>
                  <Table.HeaderCell>Type</Table.HeaderCell>
                  <Table.HeaderCell>Reference</Table.HeaderCell>
                  <Table.HeaderCell>Status</Table.HeaderCell>
                  <Table.HeaderCell>Move</Table.HeaderCell>
                  <Table.HeaderCell>Attempts</Table.HeaderCell>
                  <Table.HeaderCell>Last error</Table.HeaderCell>
                  <Table.HeaderCell>Updated</Table.HeaderCell>
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {list.data?.items.map((item) => (
                  <Table.Row key={item.id}>
                    <Table.Cell>
                      <StatusBadge color={item.note_type === "credit" ? "orange" : "blue"}>
                        {item.note_type}
                      </StatusBadge>
                    </Table.Cell>
                    <Table.Cell>{item.reference}</Table.Cell>
                    <Table.Cell>
                      <StatusBadge color={statusColor(item.status)}>{item.status}</StatusBadge>
                    </Table.Cell>
                    <Table.Cell>{item.moveNumber ?? "-"}</Table.Cell>
                    <Table.Cell>{item.attempts}</Table.Cell>
                    <Table.Cell>{item.lastError ?? "-"}</Table.Cell>
                    <Table.Cell>
                      <Text size="xsmall" className="text-ui-fg-subtle">
                        {item.updatedAt ?? "-"}
                      </Text>
                    </Table.Cell>
                  </Table.Row>
                ))}
              </Table.Body>
            </Table>
          </div>
        )}
      </Container>
    </SingleColumnPage>
  );
}
