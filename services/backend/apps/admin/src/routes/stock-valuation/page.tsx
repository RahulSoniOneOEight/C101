import { ChartBar } from "@medusajs/icons";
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

declare const __BACKEND_URL__: string;

type Product = {
  productId: number;
  sku: string;
  name: string;
  quantity: number;
  valueMinor: number;
  averageCostMinor: number | null;
  locations: Array<{
    locationId: number;
    locationName: string;
    quantity: number;
    valueMinor: number;
  }>;
};

type Report = {
  companyName: string;
  asOf: string;
  products: Product[];
  totalQuantity: number;
  totalValueMinor: number;
  glInventoryMinor: number;
  unallocatedGlMinor: number;
  differenceMinor: number;
  tied: boolean;
  costLayerValueMinor: number;
  costLayerDifferenceMinor: number;
};

export const config: RouteConfig = {
  label: "Stock valuation",
  icon: ChartBar,
  rank: 16,
  nested: "/payouts",
};

const backend = __BACKEND_URL__.replace(/\/$/, "");
const now = new Date();
const defaultAsOf = new Date(
  Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0),
)
  .toISOString()
  .slice(0, 10);

async function fetchReport(company: string, asOf: string): Promise<Report> {
  const query = new URLSearchParams({ company, as_of: asOf });
  const response = await fetch(
    `${backend}/admin/buildkart/finance/reports/stock-valuation?${query}`,
    { credentials: "include" },
  );
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { message?: string };
    throw new Error(body.message ?? `Stock valuation failed (${response.status}).`);
  }
  return (await response.json()) as Report;
}

const money = (minor: number) =>
  `₹${(minor / 100).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

export default function StockValuationPage() {
  const queryClient = useQueryClient();
  const [company, setCompany] = useState("BazarBee Trading");
  const [asOf, setAsOf] = useState(defaultAsOf);
  const [exporting, setExporting] = useState<"xlsx" | "pdf" | null>(null);
  const [exportError, setExportError] = useState("");
  const report = useQuery({
    queryKey: ["buildkart", "stock-valuation", company, asOf],
    queryFn: () => fetchReport(company, asOf),
    refetchInterval: 60_000,
  });
  const data = report.data;

  const download = async (format: "xlsx" | "pdf") => {
    setExporting(format);
    setExportError("");
    try {
      const query = new URLSearchParams({ company, as_of: asOf, format });
      const response = await fetch(
        `${backend}/admin/buildkart/finance/reports/stock-valuation/export?${query}`,
        { credentials: "include" },
      );
      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as {
          message?: string;
        };
        throw new Error(body.message ?? `Export failed (${response.status}).`);
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `stock-valuation-${asOf}.${format}`;
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      setExportError((error as Error).message);
    } finally {
      setExporting(null);
    }
  };

  return (
    <SingleColumnPage>
      <Container className="divide-y p-0">
        <div className="flex flex-col gap-3 px-6 py-5 md:flex-row md:items-start md:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Heading level="h1">Stock valuation</Heading>
              <StatusBadge color="blue">Tryton GL</StatusBadge>
              {data ? (
                <StatusBadge color={data.tied ? "green" : "red"}>
                  {data.tied ? "tied to GL" : "GL difference"}
                </StatusBadge>
              ) : null}
            </div>
            <Text size="small" className="mt-1 text-ui-fg-subtle">
              On-hand quantity by product and location, valued at the posted
              inventory GL. Unallocated GL and the move-cost diagnostic are shown
              separately.
            </Text>
          </div>
          <div className="flex items-end gap-2">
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
                As of
              </Text>
              <Input
                className="w-32"
                value={asOf}
                onChange={(event) => setAsOf(event.target.value)}
              />
            </div>
            <Button
              size="small"
              variant="secondary"
              onClick={() =>
                queryClient.invalidateQueries({
                  queryKey: ["buildkart", "stock-valuation"],
                })
              }
            >
              Refresh
            </Button>
            <Button
              size="small"
              variant="secondary"
              isLoading={exporting === "xlsx"}
              onClick={() => download("xlsx")}
            >
              XLSX
            </Button>
            <Button
              size="small"
              variant="secondary"
              isLoading={exporting === "pdf"}
              onClick={() => download("pdf")}
            >
              PDF
            </Button>
          </div>
        </div>

        {exportError ? (
          <Text size="small" className="px-6 py-3 text-ui-fg-error">
            {exportError}
          </Text>
        ) : null}

        {data ? (
          <div className="flex flex-wrap gap-3 px-6 py-4">
            {[
              ["Stock value", data.totalValueMinor],
              ["GL 1100", data.glInventoryMinor],
              ["Difference", data.differenceMinor],
              ["Unallocated GL", data.unallocatedGlMinor],
              ["Move-cost diagnostic", data.costLayerDifferenceMinor],
            ].map(([label, value]) => (
              <div
                key={String(label)}
                style={{
                  minWidth: 160,
                  flex: "1 1 160px",
                  border: "1px solid #e5e7eb",
                  borderRadius: 8,
                  padding: "10px 12px",
                  background: "#ffffff",
                }}
              >
                <Text size="xsmall" className="text-ui-fg-subtle">
                  {label}
                </Text>
                <Text size="large" weight="plus">
                  {money(Number(value))}
                </Text>
              </div>
            ))}
          </div>
        ) : null}

        {report.isPending ? (
          <Text size="small" className="px-6 py-8 text-ui-fg-subtle">
            Loading stock valuation…
          </Text>
        ) : report.isError ? (
          <Text size="small" className="px-6 py-8 text-ui-fg-error">
            {(report.error as Error).message}
          </Text>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <Table.Header>
                <Table.Row>
                  <Table.HeaderCell>SKU</Table.HeaderCell>
                  <Table.HeaderCell>Product</Table.HeaderCell>
                  <Table.HeaderCell>Quantity</Table.HeaderCell>
                  <Table.HeaderCell>Value</Table.HeaderCell>
                  <Table.HeaderCell>Average cost</Table.HeaderCell>
                  <Table.HeaderCell>Locations</Table.HeaderCell>
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {data?.products.map((product) => (
                  <Table.Row key={product.productId}>
                    <Table.Cell>{product.sku}</Table.Cell>
                    <Table.Cell>{product.name}</Table.Cell>
                    <Table.Cell>{product.quantity}</Table.Cell>
                    <Table.Cell>{money(product.valueMinor)}</Table.Cell>
                    <Table.Cell>
                      {product.averageCostMinor == null
                        ? "—"
                        : money(product.averageCostMinor)}
                    </Table.Cell>
                    <Table.Cell>
                      {product.locations
                        .map(
                          (location) =>
                            `${location.locationName} (${location.quantity})`,
                        )
                        .join(", ") || "—"}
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
