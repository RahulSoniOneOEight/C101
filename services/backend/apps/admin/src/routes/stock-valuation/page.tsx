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
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  DetailGrid,
  DetailItem,
  FieldBlock,
  Notice,
  StatCard,
  StatRow,
  qty,
} from "../../components/erp-ui";
import { erpDownload, erpFetch, inr } from "../../lib/erp-finance";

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

const now = new Date();
const defaultAsOf = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0))
  .toISOString()
  .slice(0, 10);

export default function StockValuationPage() {
  const queryClient = useQueryClient();
  const [company, setCompany] = useState("BazarBee Trading");
  const [asOf, setAsOf] = useState(defaultAsOf);
  const [exporting, setExporting] = useState<"xlsx" | "pdf" | null>(null);
  const [exportError, setExportError] = useState("");
  const [search, setSearch] = useState("");
  const [stockFilter, setStockFilter] = useState<"all" | "in_stock" | "zero" | "negative">("all");
  const [sortBy, setSortBy] = useState<"sku" | "value_desc" | "qty_desc">("sku");
  const [selectedProductId, setSelectedProductId] = useState<number | null>(null);

  const report = useQuery({
    queryKey: ["buildkart", "stock-valuation", company, asOf],
    queryFn: () => {
      const query = new URLSearchParams({ company, as_of: asOf });
      return erpFetch<Report>(`/admin/buildkart/finance/reports/stock-valuation?${query}`);
    },
    refetchInterval: 60_000,
  });
  const data = report.data;

  const download = async (format: "xlsx" | "pdf") => {
    setExporting(format);
    setExportError("");
    try {
      const query = new URLSearchParams({ company, as_of: asOf, format });
      await erpDownload(
        `/admin/buildkart/finance/reports/stock-valuation/export?${query}`,
        `stock-valuation-${asOf}.${format}`,
      );
    } catch (error) {
      setExportError((error as Error).message);
    } finally {
      setExporting(null);
    }
  };

  const products = useMemo(() => data?.products ?? [], [data]);
  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    const list = products.filter((product) => {
      if (term && !`${product.sku} ${product.name}`.toLowerCase().includes(term)) return false;
      if (stockFilter === "in_stock" && product.quantity <= 0) return false;
      if (stockFilter === "zero" && product.quantity !== 0) return false;
      if (stockFilter === "negative" && product.quantity >= 0) return false;
      return true;
    });
    if (sortBy === "value_desc") return list.slice().sort((a, b) => b.valueMinor - a.valueMinor);
    if (sortBy === "qty_desc") return list.slice().sort((a, b) => b.quantity - a.quantity);
    return list.slice().sort((a, b) => a.sku.localeCompare(b.sku));
  }, [products, search, stockFilter, sortBy]);

  const filteredTotals = useMemo(
    () => ({
      quantity: filtered.reduce((sum, product) => sum + product.quantity, 0),
      valueMinor: filtered.reduce((sum, product) => sum + product.valueMinor, 0),
    }),
    [filtered],
  );

  const selected = useMemo(
    () => products.find((product) => product.productId === selectedProductId) ?? null,
    [products, selectedProductId],
  );

  return (
    <SingleColumnPage>
      <Container className="divide-y p-0">
        <div className="flex flex-col gap-3 px-6 py-5 md:flex-row md:items-start md:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Heading level="h1">Stock valuation</Heading>
              <StatusBadge color="blue">Valued from posted inventory GL</StatusBadge>
              {data ? (
                <StatusBadge color={data.tied ? "green" : "red"}>
                  {data.tied ? "tied to GL" : "GL difference"}
                </StatusBadge>
              ) : null}
            </div>
            <Text size="small" className="mt-1 text-ui-fg-subtle">
              On-hand quantity by product and location, valued at the posted inventory ledger for
              the chosen company and date. Unallocated GL and the move-cost diagnostic are shown
              separately so any valuation gap is explicit.
            </Text>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <FieldBlock label="Company">
              <Input
                className="w-44"
                value={company}
                onChange={(event) => setCompany(event.target.value)}
                list="stock-valuation-companies"
              />
            </FieldBlock>
            <datalist id="stock-valuation-companies">
              <option value="BazarBee Trading" />
              <option value="BazarBee India" />
            </datalist>
            <FieldBlock label="As of">
              <Input className="w-32" value={asOf} onChange={(event) => setAsOf(event.target.value)} />
            </FieldBlock>
            <Button
              size="small"
              variant="secondary"
              onClick={() =>
                queryClient.invalidateQueries({ queryKey: ["buildkart", "stock-valuation"] })
              }
            >
              Refresh
            </Button>
            <Button
              size="small"
              variant="secondary"
              disabled={exporting !== null}
              onClick={() => download("xlsx")}
            >
              {exporting === "xlsx" ? "Exporting..." : "Export XLSX"}
            </Button>
            <Button
              size="small"
              variant="secondary"
              disabled={exporting !== null}
              onClick={() => download("pdf")}
            >
              {exporting === "pdf" ? "Exporting..." : "Export PDF"}
            </Button>
          </div>
        </div>

        {exportError ? (
          <Notice tone="error" onDismiss={() => setExportError("")}>
            {exportError}
          </Notice>
        ) : null}

        {data ? (
          <>
            <StatRow>
              <StatCard label="Stock value" value={inr(data.totalValueMinor)} />
              <StatCard label="Inventory GL (1100)" value={inr(data.glInventoryMinor)} />
              <StatCard
                label="Difference"
                value={inr(data.differenceMinor)}
                tone={data.differenceMinor === 0 ? "success" : "danger"}
              />
              <StatCard label="Unallocated GL" value={inr(data.unallocatedGlMinor)} />
              <StatCard
                label="Move-cost diagnostic"
                value={inr(data.costLayerDifferenceMinor)}
                hint={`cost layers ${inr(data.costLayerValueMinor)}`}
              />
              <StatCard label="Total quantity" value={qty(data.totalQuantity)} />
            </StatRow>
            {!data.tied || data.unallocatedGlMinor !== 0 ? (
              <Notice tone="warning">
                Valuation is not fully tied: difference {inr(data.differenceMinor)}, unallocated GL{" "}
                {inr(data.unallocatedGlMinor)}, move-cost diagnostic {inr(data.costLayerDifferenceMinor)}.
                Review stock postings or opening balances before using this figure for closing.
              </Notice>
            ) : null}
          </>
        ) : null}

        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: 10,
            alignItems: "center",
            padding: "12px 24px",
          }}
        >
          <Input
            className="w-56"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Filter by SKU or product"
          />
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
            {(
              [
                ["all", "All stock"],
                ["in_stock", "In stock (> 0)"],
                ["zero", "Zero"],
                ["negative", "Negative"],
              ] as Array<[typeof stockFilter, string]>
            ).map(([value, label]) => (
              <Button
                key={value}
                size="small"
                variant={stockFilter === value ? "primary" : "secondary"}
                onClick={() => setStockFilter(value)}
              >
                {label}
              </Button>
            ))}
          </div>
          <FieldBlock label="Sort by">
            <select
              value={sortBy}
              onChange={(event) => setSortBy(event.target.value as typeof sortBy)}
              style={{
                height: 32,
                border: "1px solid #d1d5db",
                borderRadius: 6,
                padding: "0 8px",
                background: "transparent",
                fontSize: 13,
              }}
            >
              <option value="sku">SKU (A-Z)</option>
              <option value="value_desc">Value (high to low)</option>
              <option value="qty_desc">Quantity (high to low)</option>
            </select>
          </FieldBlock>
          <Text size="xsmall" className="text-ui-fg-subtle">
            {filtered.length} of {products.length} product(s)
          </Text>
        </div>

        {report.isPending ? (
          <Text size="small" className="px-6 py-8 text-ui-fg-subtle">
            Loading stock valuation...
          </Text>
        ) : report.isError ? (
          <div className="flex items-center gap-3 px-6 py-6">
            <Text size="small" className="text-ui-fg-error">
              {(report.error as Error).message}
            </Text>
            <Button size="small" variant="secondary" onClick={() => report.refetch()}>
              Retry
            </Button>
          </div>
        ) : products.length === 0 ? (
          <div className="px-6 py-8">
            <Text size="small" className="text-ui-fg-subtle">
              No posted inventory moves for {company} as of {asOf}, so there is no stock to value yet.
            </Text>
            <Text size="xsmall" className="mt-1 text-ui-fg-subtle">
              Receive a purchase order (Goods receipts) to bring stock in, or post a stock adjustment
              from Inventory requests once opening stock counts are approved by the business.
            </Text>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 10, marginTop: 10 }}>
              <Link to="/goods-receipts" className="text-ui-fg-interactive" style={{ fontSize: 13 }}>
                Open Goods receipts
              </Link>
              <Link to="/inventory-requests" className="text-ui-fg-interactive" style={{ fontSize: 13 }}>
                Open Inventory requests
              </Link>
              <Link to="/journal-vouchers" className="text-ui-fg-interactive" style={{ fontSize: 13 }}>
                Open Journal vouchers
              </Link>
            </div>
          </div>
        ) : filtered.length === 0 ? (
          <div className="px-6 py-8">
            <Text size="small" className="text-ui-fg-subtle">
              No products match the current filter.
            </Text>
            <Button
              size="small"
              variant="secondary"
              className="mt-2"
              onClick={() => {
                setSearch("");
                setStockFilter("all");
              }}
            >
              Clear filters
            </Button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <Table.Header>
                <Table.Row>
                  <Table.HeaderCell>SKU</Table.HeaderCell>
                  <Table.HeaderCell>Product</Table.HeaderCell>
                  <Table.HeaderCell className="text-right">Quantity</Table.HeaderCell>
                  <Table.HeaderCell className="text-right">Value</Table.HeaderCell>
                  <Table.HeaderCell className="text-right">Average cost</Table.HeaderCell>
                  <Table.HeaderCell>Locations</Table.HeaderCell>
                  <Table.HeaderCell>Flags</Table.HeaderCell>
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {filtered.map((product) => (
                  <Table.Row
                    key={product.productId}
                    style={{
                      cursor: "pointer",
                      background: product.productId === selectedProductId ? "#f8fafc" : undefined,
                    }}
                    onClick={() =>
                      setSelectedProductId(
                        product.productId === selectedProductId ? null : product.productId,
                      )
                    }
                  >
                    <Table.Cell>
                      <Text weight="plus">
                        <code>{product.sku}</code>
                      </Text>
                    </Table.Cell>
                    <Table.Cell>{product.name}</Table.Cell>
                    <Table.Cell className="text-right">{qty(product.quantity)}</Table.Cell>
                    <Table.Cell className="text-right">{inr(product.valueMinor)}</Table.Cell>
                    <Table.Cell className="text-right">
                      {product.averageCostMinor == null ? "-" : inr(product.averageCostMinor)}
                    </Table.Cell>
                    <Table.Cell>
                      {product.locations
                        .map((location) => `${location.locationName} (${qty(location.quantity)})`)
                        .join(", ") || "-"}
                    </Table.Cell>
                    <Table.Cell>
                      <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
                        {product.quantity < 0 ? <StatusBadge color="red">negative stock</StatusBadge> : null}
                        {product.quantity === 0 ? <StatusBadge color="grey">zero stock</StatusBadge> : null}
                        {product.quantity > 0 && product.valueMinor === 0 ? (
                          <StatusBadge color="orange">no value</StatusBadge>
                        ) : null}
                      </div>
                    </Table.Cell>
                  </Table.Row>
                ))}
                <Table.Row>
                  <Table.Cell>
                    <Text weight="plus">Total ({filtered.length} product(s))</Text>
                  </Table.Cell>
                  <Table.Cell />
                  <Table.Cell className="text-right">
                    <Text weight="plus">{qty(filteredTotals.quantity)}</Text>
                  </Table.Cell>
                  <Table.Cell className="text-right">
                    <Text weight="plus">{inr(filteredTotals.valueMinor)}</Text>
                  </Table.Cell>
                  <Table.Cell />
                  <Table.Cell />
                  <Table.Cell />
                </Table.Row>
              </Table.Body>
            </Table>
          </div>
        )}

        {selected ? (
          <div style={{ borderTop: "1px solid #e5e7eb", paddingBottom: 8 }}>
            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                gap: 8,
                alignItems: "center",
                padding: "12px 24px 4px",
              }}
            >
              <Text size="large" weight="plus">
                {selected.sku}
              </Text>
              <Text size="small">{selected.name}</Text>
              <StatusBadge color="grey">product id {selected.productId}</StatusBadge>
              <Button size="small" variant="transparent" onClick={() => setSelectedProductId(null)}>
                Close detail
              </Button>
            </div>
            <DetailGrid>
              <DetailItem label="Quantity">{qty(selected.quantity)}</DetailItem>
              <DetailItem label="Value">{inr(selected.valueMinor)}</DetailItem>
              <DetailItem label="Average cost">
                {selected.averageCostMinor == null ? "-" : inr(selected.averageCostMinor)}
              </DetailItem>
              <DetailItem label="Valuation date / company">
                {data?.asOf ?? asOf} · {data?.companyName ?? company}
              </DetailItem>
            </DetailGrid>
            <div className="overflow-x-auto">
              <Table>
                <Table.Header>
                  <Table.Row>
                    <Table.HeaderCell>Location</Table.HeaderCell>
                    <Table.HeaderCell className="text-right">Quantity</Table.HeaderCell>
                    <Table.HeaderCell className="text-right">Value</Table.HeaderCell>
                  </Table.Row>
                </Table.Header>
                <Table.Body>
                  {selected.locations.map((location) => (
                    <Table.Row key={location.locationId}>
                      <Table.Cell>
                        {location.locationId} · {location.locationName}
                      </Table.Cell>
                      <Table.Cell className="text-right">{qty(location.quantity)}</Table.Cell>
                      <Table.Cell className="text-right">{inr(location.valueMinor)}</Table.Cell>
                    </Table.Row>
                  ))}
                </Table.Body>
              </Table>
            </div>
            <div style={{ padding: "10px 24px 0", display: "flex", flexWrap: "wrap", gap: 10 }}>
              <Link to="/inventory-batches" className="text-ui-fg-interactive" style={{ fontSize: 13 }}>
                Batches &amp; barcode for this SKU
              </Link>
              <Link to="/finance-reports" className="text-ui-fg-interactive" style={{ fontSize: 13 }}>
                Open financial reports (inventory GL 1100)
              </Link>
              <Link to="/inventory-requests" className="text-ui-fg-interactive" style={{ fontSize: 13 }}>
                Post stock adjustment
              </Link>
            </div>
          </div>
        ) : null}
      </Container>
    </SingleColumnPage>
  );
}
