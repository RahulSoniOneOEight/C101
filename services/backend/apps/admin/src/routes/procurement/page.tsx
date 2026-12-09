import { ArchiveBox, CheckCircle, CreditCard, DocumentText } from "@medusajs/icons";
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
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

declare const __BACKEND_URL__: string;

type PurchaseLine = {
  id: number;
  sku: string;
  productName: string;
  quantity: string;
  unit: string;
  unitPrice: string;
  amount: string;
};

type PurchaseInvoice = {
  id: number;
  number: string | null;
  state: string;
  invoiceDate: string;
  amountToPay: string;
  totalAmount: string;
};

type Purchase = {
  id: number;
  number: string | null;
  reference: string | null;
  partyName: string;
  state: string;
  shipmentState: string;
  invoiceState: string;
  purchaseDate: string;
  totalAmount: string;
  lines: PurchaseLine[];
  moves: Array<{ id: number; state: string; quantity: string }>;
  invoices: PurchaseInvoice[];
};

export const config: RouteConfig = {
  label: "Procurement",
  icon: ArchiveBox,
  rank: 11,
  nested: "/inventory",
};

const backend = __BACKEND_URL__.replace(/\/$/, "");

async function fetchPurchases(): Promise<Purchase[]> {
  const response = await fetch(
    `${backend}/admin/buildkart/procurement/purchases?limit=100`,
    { credentials: "include" },
  );
  if (!response.ok) {
    throw new Error(`Purchases failed (${response.status}).`);
  }
  const body = (await response.json()) as { purchases?: Purchase[] };
  return body.purchases ?? [];
}

async function createPurchase(input: {
  supplier_code: string;
  sku: string;
  quantity: number;
  unit_price: string;
  reference?: string;
}): Promise<Purchase> {
  const response = await fetch(`${backend}/admin/buildkart/procurement/purchases`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  const body = (await response.json().catch(() => ({}))) as {
    purchase?: Purchase;
    message?: string;
    error?: string;
  };
  if (!response.ok || !body.purchase) {
    throw new Error(body.message ?? body.error ?? `Create failed (${response.status}).`);
  }
  return body.purchase;
}

async function purchaseAction(
  id: number,
  action: "receive" | "bill",
): Promise<Purchase> {
  const response = await fetch(
    `${backend}/admin/buildkart/procurement/purchases/${id}/${action}`,
    {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    },
  );
  const body = (await response.json().catch(() => ({}))) as {
    purchase?: Purchase;
    message?: string;
    error?: string;
  };
  if (!response.ok || !body.purchase) {
    throw new Error(body.message ?? body.error ?? `Action failed (${response.status}).`);
  }
  return body.purchase;
}

async function payPurchaseBill(id: number): Promise<{
  invoiceId: number;
  invoiceNumber: string | null;
  amountMinor: number;
  paymentMoveId: number | null;
  paymentNumber: string | null;
  invoiceState: string;
  amountToPay: string;
  reconciled: boolean;
}> {
  const response = await fetch(
    `${backend}/admin/buildkart/procurement/purchases/${id}/pay`,
    {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    },
  );
  const body = (await response.json().catch(() => ({}))) as {
    payment?: {
      invoiceId: number;
      invoiceNumber: string | null;
      amountMinor: number;
      paymentMoveId: number | null;
      paymentNumber: string | null;
      invoiceState: string;
      amountToPay: string;
      reconciled: boolean;
    };
    message?: string;
    error?: string;
  };
  if (!response.ok || !body.payment) {
    throw new Error(body.message ?? body.error ?? `Payment failed (${response.status}).`);
  }
  return body.payment;
}

const statusColor = (value: string) =>
  value === "done" || value === "received" || value === "paid"
    ? "green"
    : value === "cancelled" || value === "exception"
      ? "red"
      : "orange";

const money = (value: string) => `₹${Number(value || 0).toFixed(2)}`;

export default function ProcurementPage() {
  const queryClient = useQueryClient();
  const purchases = useQuery({
    queryKey: ["buildkart", "procurement-purchases"],
    queryFn: fetchPurchases,
    refetchInterval: 20_000,
  });
  const [supplierCode, setSupplierCode] = useState("SUP-QC");
  const [sku, setSku] = useState("QC-TRADING-AVG");
  const [quantity, setQuantity] = useState("5");
  const [unitPrice, setUnitPrice] = useState("10");
  const [reference, setReference] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  const create = useMutation({
    mutationFn: createPurchase,
    onSuccess: async (purchase) => {
      setError("");
      setNotice(
        `${purchase.number ?? `#${purchase.id}`} created — ${purchase.state}, ${purchase.shipmentState}`,
      );
      setReference("");
      await queryClient.invalidateQueries({
        queryKey: ["buildkart", "procurement-purchases"],
      });
    },
    onError: (mutationError) => {
      setNotice("");
      setError((mutationError as Error).message);
    },
  });

  const runAction = async (id: number, action: "receive" | "bill") => {
    setBusy(`${id}:${action}`);
    setError("");
    setNotice("");
    try {
      const purchase = await purchaseAction(id, action);
      setNotice(
        action === "receive"
          ? `${purchase.number ?? `#${purchase.id}`} receipt: ${purchase.shipmentState}`
          : `${purchase.number ?? `#${purchase.id}`} bill: ${purchase.invoiceState}`,
      );
      await queryClient.invalidateQueries({
        queryKey: ["buildkart", "procurement-purchases"],
      });
    } catch (actionError) {
      setError((actionError as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const runPay = async (id: number) => {
    setBusy(`${id}:pay`);
    setError("");
    setNotice("");
    try {
      const payment = await payPurchaseBill(id);
      setNotice(
        `${payment.invoiceNumber ?? `bill #${payment.invoiceId}`} paid: ${payment.invoiceState}, balance ${payment.amountToPay}`,
      );
      await queryClient.invalidateQueries({
        queryKey: ["buildkart", "procurement-purchases"],
      });
    } catch (actionError) {
      setError((actionError as Error).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <SingleColumnPage>
      <Container className="divide-y p-0">
        <div className="flex flex-col gap-3 px-6 py-5 md:flex-row md:items-start md:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Heading level="h1">Procurement</Heading>
              <StatusBadge color="blue">Tryton</StatusBadge>
            </div>
            <Text size="small" className="mt-1 text-ui-fg-subtle">
              Create and receive purchase orders in BazarBee Trading. Receipts post
              Tryton stock moves; supplier bills are posted by finance.
            </Text>
          </div>
          <StatusBadge color="grey">
            {purchases.data?.length ?? 0} purchase orders
          </StatusBadge>
        </div>

        <div className="grid gap-3 px-6 py-5 md:grid-cols-6">
          <Input
            placeholder="Supplier code"
            value={supplierCode}
            onChange={(event) => setSupplierCode(event.target.value)}
          />
          <Input
            placeholder="SKU"
            value={sku}
            onChange={(event) => setSku(event.target.value)}
          />
          <Input
            placeholder="Quantity"
            type="number"
            min={1}
            value={quantity}
            onChange={(event) => setQuantity(event.target.value)}
          />
          <Input
            placeholder="Unit price"
            value={unitPrice}
            onChange={(event) => setUnitPrice(event.target.value)}
          />
          <Input
            placeholder="Reference (optional)"
            value={reference}
            onChange={(event) => setReference(event.target.value)}
          />
          <Button
            size="small"
            isLoading={create.isPending}
            onClick={() =>
              create.mutate({
                supplier_code: supplierCode.trim(),
                sku: sku.trim(),
                quantity: Number(quantity),
                unit_price: unitPrice.trim(),
                ...(reference.trim() ? { reference: reference.trim() } : {}),
              })
            }
          >
            Create purchase order
          </Button>
        </div>

        {error ? (
          <Text size="small" className="px-6 py-3 text-ui-fg-error">
            {error}
          </Text>
        ) : null}
        {notice ? (
          <Text size="small" className="px-6 py-3 text-ui-fg-subtle">
            {notice}
          </Text>
        ) : null}

        {purchases.isPending ? (
          <Text size="small" className="px-6 py-8 text-ui-fg-subtle">
            Loading purchase orders…
          </Text>
        ) : purchases.isError ? (
          <Text size="small" className="px-6 py-8 text-ui-fg-error">
            Could not load purchase orders.
          </Text>
        ) : (purchases.data?.length ?? 0) === 0 ? (
          <Text size="small" className="px-6 py-8 text-ui-fg-subtle">
            No purchase orders yet.
          </Text>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <Table.Header>
                <Table.Row>
                  <Table.HeaderCell>Purchase</Table.HeaderCell>
                  <Table.HeaderCell>Supplier</Table.HeaderCell>
                  <Table.HeaderCell>Item</Table.HeaderCell>
                  <Table.HeaderCell>Total</Table.HeaderCell>
                  <Table.HeaderCell>Status</Table.HeaderCell>
                  <Table.HeaderCell>Actions</Table.HeaderCell>
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {purchases.data?.map((purchase) => {
                  const line = purchase.lines[0];
                  const draftBill = purchase.invoices.some(
                    (invoice) => invoice.state === "draft",
                  );
                  const canReceive =
                    purchase.shipmentState !== "received" &&
                    purchase.moves.some(
                      (move) => move.state !== "done" && move.state !== "cancelled",
                    );
                  const canPay = purchase.invoices.some(
                    (invoice) => invoice.state === "posted" && Number(invoice.amountToPay) > 0,
                  );
                  return (
                    <Table.Row key={purchase.id}>
                      <Table.Cell>
                        <Text size="small" weight="plus">
                          {purchase.number ?? `#${purchase.id}`}
                        </Text>
                        <Text size="xsmall" className="text-ui-fg-subtle">
                          {purchase.purchaseDate || "—"}
                          {purchase.reference ? ` · ${purchase.reference}` : ""}
                        </Text>
                      </Table.Cell>
                      <Table.Cell>
                        <Text size="small">{purchase.partyName || "—"}</Text>
                      </Table.Cell>
                      <Table.Cell>
                        <Text size="small">{line?.sku ?? "—"}</Text>
                        <Text size="xsmall" className="text-ui-fg-subtle">
                          {line ? `${line.quantity} ${line.unit} @ ${line.unitPrice}` : ""}
                        </Text>
                      </Table.Cell>
                      <Table.Cell>
                        <Text size="small">{money(purchase.totalAmount)}</Text>
                      </Table.Cell>
                      <Table.Cell>
                        <div className="flex flex-col gap-1">
                          <StatusBadge color={statusColor(purchase.state)}>
                            {purchase.state}
                          </StatusBadge>
                          <Text size="xsmall" className="text-ui-fg-subtle">
                            receipt {purchase.shipmentState} · bill {purchase.invoiceState}
                          </Text>
                        </div>
                      </Table.Cell>
                      <Table.Cell>
                        <div className="flex min-w-[210px] flex-wrap gap-2">
                          <Button
                            size="small"
                            variant="secondary"
                            disabled={!canReceive}
                            isLoading={busy === `${purchase.id}:receive`}
                            onClick={() => runAction(purchase.id, "receive")}
                          >
                            <CheckCircle /> Receive
                          </Button>
                          <Button
                            size="small"
                            variant="secondary"
                            disabled={!draftBill}
                            isLoading={busy === `${purchase.id}:bill`}
                            onClick={() => runAction(purchase.id, "bill")}
                          >
                            <DocumentText /> Post bill
                          </Button>
                          <Button
                            size="small"
                            variant="secondary"
                            disabled={!canPay}
                            isLoading={busy === `${purchase.id}:pay`}
                            onClick={() => runPay(purchase.id)}
                          >
                            <CreditCard /> Pay bill
                          </Button>
                        </div>
                      </Table.Cell>
                    </Table.Row>
                  );
                })}
              </Table.Body>
            </Table>
          </div>
        )}
      </Container>
    </SingleColumnPage>
  );
}
