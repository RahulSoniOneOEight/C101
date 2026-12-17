import { Button, StatusBadge, Table, Text } from "@medusajs/ui";
import { Link } from "react-router-dom";

export type CodCollectionRow = {
  id: string;
  order_group_id: string;
  status: "pending" | "collected" | "short" | "refused";
  expected_minor: number;
  collected_minor: number;
  currency: string;
  proof_ref: string | null;
  collected_at?: string | null;
  created_at: string;
};

export type CodGroupInfo = {
  display: string;
  orderIds: string;
  customer: string;
  sellerIds: string[];
  sellerNames: string[];
  created_at: string;
  total_minor: number;
};

const money = (minor: number, currency = "INR") =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency,
    maximumFractionDigits: 2,
  }).format((Number(minor) || 0) / 100);

const ageInDays = (value: string) => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "-";
  return `${Math.max(0, Math.floor((Date.now() - date.getTime()) / 86_400_000))}d`;
};

const statusTone = (status: CodCollectionRow["status"]) => {
  if (status === "collected") return "green" as const;
  if (status === "pending") return "orange" as const;
  return "red" as const;
};

/**
 * COD collections table with sticky header, horizontal scroll wrapper and per-row
 * cash entry / printable receipt actions.
 */
export function CollectionsTable({
  collections,
  groups,
  sellerName,
  onOpenCash,
  onReceipt,
  canRecordCash = true,
}: {
  collections: CodCollectionRow[];
  groups: Record<string, CodGroupInfo>;
  sellerName: (sellerId: string) => string;
  onOpenCash: (collection: CodCollectionRow) => void;
  onReceipt: (collection: CodCollectionRow) => void;
  canRecordCash?: boolean;
}) {
  return (
    <div className="cod-collections-scroll" style={{ overflowX: "auto" }}>
      <style>{`
        .cod-collections-scroll table thead th {
          position: sticky;
          top: 0;
          z-index: 2;
          background: var(--ui-bg-base, #ffffff);
        }
      `}</style>
      <Table>
        <Table.Header>
          <Table.Row>
            <Table.HeaderCell>Order</Table.HeaderCell>
            <Table.HeaderCell>Seller</Table.HeaderCell>
            <Table.HeaderCell>Status</Table.HeaderCell>
            <Table.HeaderCell className="text-right">Expected</Table.HeaderCell>
            <Table.HeaderCell className="text-right">Collected</Table.HeaderCell>
            <Table.HeaderCell>Age</Table.HeaderCell>
            <Table.HeaderCell>Proof</Table.HeaderCell>
            <Table.HeaderCell />
          </Table.Row>
        </Table.Header>
        <Table.Body>
          {collections.map((collection) => {
            const group = groups[collection.order_group_id];
            return (
              <Table.Row key={collection.id}>
                <Table.Cell>
                  <Link
                    className="text-sm font-medium text-ui-fg-interactive hover:underline"
                    to={`/orders?search=${encodeURIComponent(
                      group?.orderIds?.split(",")[0]?.trim().replace("#", "") ||
                        collection.order_group_id,
                    )}`}
                  >
                    {group?.display ?? collection.order_group_id}
                  </Link>
                  <Text size="xsmall" className="text-ui-fg-subtle">
                    {group?.orderIds ?? collection.order_group_id} · {group?.customer ?? "-"}
                  </Text>
                </Table.Cell>
                <Table.Cell>
                  <Text size="small">
                    {(group?.sellerIds ?? []).map(sellerName).join(", ") || "-"}
                  </Text>
                </Table.Cell>
                <Table.Cell>
                  <StatusBadge color={statusTone(collection.status)}>{collection.status}</StatusBadge>
                </Table.Cell>
                <Table.Cell className="text-right">
                  {money(collection.expected_minor, collection.currency)}
                </Table.Cell>
                <Table.Cell className="text-right">
                  {money(collection.collected_minor, collection.currency)}
                </Table.Cell>
                <Table.Cell>{ageInDays(group?.created_at ?? collection.created_at)}</Table.Cell>
                <Table.Cell>{collection.proof_ref ?? "-"}</Table.Cell>
                <Table.Cell className="text-right">
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 6, justifyContent: "flex-end" }}>
                    <Button
                      size="small"
                      variant="secondary"
                      disabled={collection.status === "refused" || !canRecordCash}
                      onClick={() => onOpenCash(collection)}
                    >
                      {collection.status === "pending" ? "Record cash" : "Correct"}
                    </Button>
                    {collection.status !== "pending" && collection.status !== "refused" ? (
                      <Button size="small" variant="secondary" onClick={() => onReceipt(collection)}>
                        Receipt
                      </Button>
                    ) : null}
                  </div>
                </Table.Cell>
              </Table.Row>
            );
          })}
          {collections.length === 0 ? (
            <Table.Row>
              <Table.Cell>
                <Text size="small" className="text-ui-fg-subtle">
                  No COD collections match this filter.
                </Text>
              </Table.Cell>
            </Table.Row>
          ) : null}
        </Table.Body>
      </Table>
    </div>
  );
}
