import { DocumentText } from "@medusajs/icons";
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
import {
  currentPeriod,
  erpDownload,
  erpFetch,
  inr,
} from "../../lib/erp-finance";

type TaxSplit = {
  taxableMinor: number;
  cgstMinor: number;
  sgstMinor: number;
  igstMinor: number;
  cessMinor: number;
  taxMinor: number;
  grossMinor: number;
};

type Line = TaxSplit & {
  sku: string;
  title: string;
  hsn: string;
  uom: string;
  quantity: number;
  ratePercent: number;
  interState: boolean;
};

type Doc = TaxSplit & {
  orderRef: string;
  invoiceDate: string;
  supplyType: "B2B" | "B2C";
  gstin: string | null;
  buyerName: string | null;
  placeOfSupplyCode: string;
  placeOfSupply: string;
  interState: boolean;
  lines: Line[];
};

type HsnRow = TaxSplit & {
  hsn: string;
  uom: string;
  ratePercent: number;
  quantity: number;
  lineCount: number;
};

type RateRow = TaxSplit & { ratePercent: number; lineCount: number };

type Warning = { code: string; message: string };

type GstReport = {
  period: string;
  generatedAt: string;
  sellerState: { code: string; name: string };
  totals: TaxSplit & {
    documentCount: number;
    lineCount: number;
    b2bCount: number;
    b2cCount: number;
    intraStateCount: number;
    interStateCount: number;
  };
  documents: Doc[];
  hsnSummary: HsnRow[];
  taxSummary: { section: string; byRate: RateRow[]; totals: TaxSplit };
  warnings: Warning[];
  source?: string;
};

export const config: RouteConfig = {
  label: "GST returns",
  icon: DocumentText,
  rank: 17,
  nested: "/payouts",
};

type Tab = "register" | "hsn" | "tax";
type ExportFormat = "xlsx" | "csv" | "hsn-csv" | "tax-csv";

const KPI_KEYS: Array<[string, (r: GstReport) => number]> = [
  ["Taxable value", (r) => r.totals.taxableMinor],
  ["CGST", (r) => r.totals.cgstMinor],
  ["SGST", (r) => r.totals.sgstMinor],
  ["IGST", (r) => r.totals.igstMinor],
  ["Total tax", (r) => r.totals.taxMinor],
  ["Invoice value", (r) => r.totals.grossMinor],
];

export default function GstReturnsPage() {
  const queryClient = useQueryClient();
  const [period, setPeriod] = useState(currentPeriod());
  const [sellerState, setSellerState] = useState("08");
  const [tab, setTab] = useState<Tab>("register");
  const [exporting, setExporting] = useState<ExportFormat | null>(null);
  const [exportError, setExportError] = useState("");

  const report = useQuery({
    queryKey: ["buildkart", "gst-returns", period, sellerState],
    queryFn: () => {
      const query = new URLSearchParams({ period });
      if (sellerState.trim()) query.set("seller_state", sellerState.trim());
      return erpFetch<GstReport>(`/admin/buildkart/finance/gst/returns?${query}`);
    },
  });
  const data = report.data;

  const download = async (format: ExportFormat) => {
    setExporting(format);
    setExportError("");
    try {
      const query = new URLSearchParams({ period, format });
      if (sellerState.trim()) query.set("seller_state", sellerState.trim());
      await erpDownload(
        `/admin/buildkart/finance/gst/returns/export?${query}`,
        `gst-returns-${period}.${format === "xlsx" ? "xlsx" : "csv"}`,
      );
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
              <Heading level="h1">GST returns</Heading>
              {data ? (
                <StatusBadge color="blue">
                  {data.sellerState.code} {data.sellerState.name}
                </StatusBadge>
              ) : null}
              {data ? (
                <StatusBadge color="grey">{data.period}</StatusBadge>
              ) : null}
            </div>
            <Text size="small" className="mt-1 text-ui-fg-subtle">
              GSTR-1 outward supplies register, HSN summary and GSTR-3B working from
              the sales register. Exports download XLSX or CSV for filing.
            </Text>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <div>
              <Text size="xsmall" className="mb-1 text-ui-fg-subtle">
                Period
              </Text>
              <Input
                className="w-28"
                value={period}
                onChange={(event) => setPeriod(event.target.value)}
              />
            </div>
            <div>
              <Text size="xsmall" className="mb-1 text-ui-fg-subtle">
                Seller state
              </Text>
              <Input
                className="w-32"
                value={sellerState}
                onChange={(event) => setSellerState(event.target.value)}
              />
            </div>
            <Button
              size="small"
              variant="secondary"
              onClick={() =>
                queryClient.invalidateQueries({ queryKey: ["buildkart", "gst-returns"] })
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
              isLoading={exporting === "csv"}
              onClick={() => download("csv")}
            >
              CSV register
            </Button>
            <Button
              size="small"
              variant="secondary"
              isLoading={exporting === "hsn-csv"}
              onClick={() => download("hsn-csv")}
            >
              HSN CSV
            </Button>
            <Button
              size="small"
              variant="secondary"
              isLoading={exporting === "tax-csv"}
              onClick={() => download("tax-csv")}
            >
              3B CSV
            </Button>
          </div>
        </div>

        {exportError ? (
          <Text size="small" className="px-6 py-3 text-ui-fg-error">
            {exportError}
          </Text>
        ) : null}

        {report.isPending ? (
          <Text size="small" className="px-6 py-8 text-ui-fg-subtle">
            Loading GST returns...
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
        ) : !data || data.totals.documentCount === 0 ? (
          <div className="px-6 py-8">
            <Text size="small" className="text-ui-fg-subtle">
              No outward supplies found for {period}
              {data ? ` (seller ${data.sellerState.code} ${data.sellerState.name})` : ""}.
            </Text>
            <Text size="xsmall" className="mt-1 text-ui-fg-subtle">
              Adjust the period or seller state above, or check completed orders in the sales
              register.
            </Text>
          </div>
        ) : (
          <>
            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                gap: 12,
                padding: "16px 24px",
              }}
            >
              <div
                style={{
                  minWidth: 120,
                  flex: "1 1 120px",
                  border: "1px solid #e5e7eb",
                  borderRadius: 8,
                  padding: "10px 12px",
                }}
              >
                <Text size="xsmall" className="text-ui-fg-subtle">
                  Invoices / lines
                </Text>
                <Text size="large" weight="plus">
                  {data.totals.documentCount} / {data.totals.lineCount}
                </Text>
                <Text size="xsmall" className="text-ui-fg-subtle">
                  {data.totals.b2bCount} B2B, {data.totals.b2cCount} B2C
                </Text>
              </div>
              {KPI_KEYS.map(([label, pick]) => (
                <div
                  key={label}
                  style={{
                    minWidth: 130,
                    flex: "1 1 130px",
                    border: "1px solid #e5e7eb",
                    borderRadius: 8,
                    padding: "10px 12px",
                  }}
                >
                  <Text size="xsmall" className="text-ui-fg-subtle">
                    {label}
                  </Text>
                  <Text size="large" weight="plus">
                    {inr(pick(data))}
                  </Text>
                </div>
              ))}
              <div
                style={{
                  minWidth: 130,
                  flex: "1 1 130px",
                  border: "1px solid #e5e7eb",
                  borderRadius: 8,
                  padding: "10px 12px",
                }}
              >
                <Text size="xsmall" className="text-ui-fg-subtle">
                  Intra / inter
                </Text>
                <Text size="large" weight="plus">
                  {data.totals.intraStateCount} / {data.totals.interStateCount}
                </Text>
              </div>
            </div>

            {data.warnings.length ? (
              <div className="px-6 py-4">
                <Text size="small" weight="plus" className="mb-2">
                  Data warnings ({data.warnings.length})
                </Text>
                <ul className="list-inside list-disc space-y-1">
                  {data.warnings.slice(0, 6).map((warning, index) => (
                    <li key={`${warning.code}-${index}`}>
                      <Text size="xsmall" className="inline text-ui-fg-subtle">
                        [{warning.code}] {warning.message}
                      </Text>
                    </li>
                  ))}
                </ul>
                {data.warnings.length > 6 ? (
                  <Text size="xsmall" className="mt-1 text-ui-fg-subtle">
                    +{data.warnings.length - 6} more warnings (see register rows marked
                    UNSPECIFIED).
                  </Text>
                ) : null}
              </div>
            ) : null}

            <div className="flex flex-wrap items-center gap-2 px-6 py-3">
              {(
                [
                  ["register", "Outward supplies register"],
                  ["hsn", "HSN summary"],
                  ["tax", "GSTR-3B working"],
                ] as Array<[Tab, string]>
              ).map(([key, label]) => (
                <Button
                  key={key}
                  size="small"
                  variant={tab === key ? "primary" : "secondary"}
                  onClick={() => setTab(key)}
                >
                  {label}
                </Button>
              ))}
            </div>

            {tab === "register" ? (
              <div className="overflow-x-auto">
                <Table>
                  <Table.Header>
                    <Table.Row>
                      <Table.HeaderCell>Invoice</Table.HeaderCell>
                      <Table.HeaderCell>Date</Table.HeaderCell>
                      <Table.HeaderCell>Type</Table.HeaderCell>
                      <Table.HeaderCell>Buyer / GSTIN</Table.HeaderCell>
                      <Table.HeaderCell>POS</Table.HeaderCell>
                      <Table.HeaderCell>SKU / HSN</Table.HeaderCell>
                      <Table.HeaderCell>Qty</Table.HeaderCell>
                      <Table.HeaderCell>Rate</Table.HeaderCell>
                      <Table.HeaderCell className="text-right">Taxable</Table.HeaderCell>
                      <Table.HeaderCell className="text-right">CGST</Table.HeaderCell>
                      <Table.HeaderCell className="text-right">SGST</Table.HeaderCell>
                      <Table.HeaderCell className="text-right">IGST</Table.HeaderCell>
                      <Table.HeaderCell className="text-right">Invoice value</Table.HeaderCell>
                    </Table.Row>
                  </Table.Header>
                  <Table.Body>
                    {data.documents.flatMap((doc) =>
                      doc.lines.map((line, index) => (
                        <Table.Row key={`${doc.orderRef}-${line.sku}-${index}`}>
                          <Table.Cell>{doc.orderRef}</Table.Cell>
                          <Table.Cell>{doc.invoiceDate}</Table.Cell>
                          <Table.Cell>
                            <StatusBadge color={doc.supplyType === "B2B" ? "blue" : "grey"}>
                              {doc.supplyType}
                            </StatusBadge>
                          </Table.Cell>
                          <Table.Cell>
                            <div>{doc.buyerName ?? "Consumer"}</div>
                            <Text size="xsmall" className="text-ui-fg-subtle">
                              {doc.gstin ?? "Unregistered"}
                            </Text>
                          </Table.Cell>
                          <Table.Cell>
                            {doc.placeOfSupplyCode} {doc.interState ? "(IGST)" : "(CGST+SGST)"}
                          </Table.Cell>
                          <Table.Cell>
                            <div>{line.sku}</div>
                            <Text size="xsmall" className="text-ui-fg-subtle">
                              HSN {line.hsn} · {line.uom}
                            </Text>
                          </Table.Cell>
                          <Table.Cell>{line.quantity}</Table.Cell>
                          <Table.Cell>{line.ratePercent}%</Table.Cell>
                          <Table.Cell className="text-right">{inr(line.taxableMinor)}</Table.Cell>
                          <Table.Cell className="text-right">{inr(line.cgstMinor)}</Table.Cell>
                          <Table.Cell className="text-right">{inr(line.sgstMinor)}</Table.Cell>
                          <Table.Cell className="text-right">{inr(line.igstMinor)}</Table.Cell>
                          <Table.Cell className="text-right">{inr(doc.grossMinor)}</Table.Cell>
                        </Table.Row>
                      )),
                    )}
                  </Table.Body>
                </Table>
              </div>
            ) : null}

            {tab === "hsn" ? (
              <div className="overflow-x-auto">
                <Table>
                  <Table.Header>
                    <Table.Row>
                      <Table.HeaderCell>HSN / SAC</Table.HeaderCell>
                      <Table.HeaderCell>UOM</Table.HeaderCell>
                      <Table.HeaderCell>Rate</Table.HeaderCell>
                      <Table.HeaderCell className="text-right">Quantity</Table.HeaderCell>
                      <Table.HeaderCell className="text-right">Lines</Table.HeaderCell>
                      <Table.HeaderCell className="text-right">Taxable</Table.HeaderCell>
                      <Table.HeaderCell className="text-right">CGST</Table.HeaderCell>
                      <Table.HeaderCell className="text-right">SGST</Table.HeaderCell>
                      <Table.HeaderCell className="text-right">IGST</Table.HeaderCell>
                      <Table.HeaderCell className="text-right">Total tax</Table.HeaderCell>
                      <Table.HeaderCell className="text-right">Gross</Table.HeaderCell>
                    </Table.Row>
                  </Table.Header>
                  <Table.Body>
                    {data.hsnSummary.map((row) => (
                      <Table.Row key={`${row.hsn}-${row.uom}-${row.ratePercent}`}>
                        <Table.Cell>{row.hsn}</Table.Cell>
                        <Table.Cell>{row.uom}</Table.Cell>
                        <Table.Cell>{row.ratePercent}%</Table.Cell>
                        <Table.Cell className="text-right">{row.quantity}</Table.Cell>
                        <Table.Cell className="text-right">{row.lineCount}</Table.Cell>
                        <Table.Cell className="text-right">{inr(row.taxableMinor)}</Table.Cell>
                        <Table.Cell className="text-right">{inr(row.cgstMinor)}</Table.Cell>
                        <Table.Cell className="text-right">{inr(row.sgstMinor)}</Table.Cell>
                        <Table.Cell className="text-right">{inr(row.igstMinor)}</Table.Cell>
                        <Table.Cell className="text-right">{inr(row.taxMinor)}</Table.Cell>
                        <Table.Cell className="text-right">{inr(row.grossMinor)}</Table.Cell>
                      </Table.Row>
                    ))}
                  </Table.Body>
                </Table>
              </div>
            ) : null}

            {tab === "tax" ? (
              <div className="overflow-x-auto">
                <div className="px-6 py-3">
                  <Text size="xsmall" className="text-ui-fg-subtle">
                    {data.taxSummary.section}
                  </Text>
                </div>
                <Table>
                  <Table.Header>
                    <Table.Row>
                      <Table.HeaderCell>Rate</Table.HeaderCell>
                      <Table.HeaderCell className="text-right">Lines</Table.HeaderCell>
                      <Table.HeaderCell className="text-right">Taxable</Table.HeaderCell>
                      <Table.HeaderCell className="text-right">CGST</Table.HeaderCell>
                      <Table.HeaderCell className="text-right">SGST</Table.HeaderCell>
                      <Table.HeaderCell className="text-right">IGST</Table.HeaderCell>
                      <Table.HeaderCell className="text-right">Total tax</Table.HeaderCell>
                      <Table.HeaderCell className="text-right">Gross</Table.HeaderCell>
                    </Table.Row>
                  </Table.Header>
                  <Table.Body>
                    {data.taxSummary.byRate.map((row) => (
                      <Table.Row key={row.ratePercent}>
                        <Table.Cell>{row.ratePercent}%</Table.Cell>
                        <Table.Cell className="text-right">{row.lineCount}</Table.Cell>
                        <Table.Cell className="text-right">{inr(row.taxableMinor)}</Table.Cell>
                        <Table.Cell className="text-right">{inr(row.cgstMinor)}</Table.Cell>
                        <Table.Cell className="text-right">{inr(row.sgstMinor)}</Table.Cell>
                        <Table.Cell className="text-right">{inr(row.igstMinor)}</Table.Cell>
                        <Table.Cell className="text-right">{inr(row.taxMinor)}</Table.Cell>
                        <Table.Cell className="text-right">{inr(row.grossMinor)}</Table.Cell>
                      </Table.Row>
                    ))}
                    <Table.Row>
                      <Table.Cell>
                        <Text weight="plus">Total</Text>
                      </Table.Cell>
                      <Table.Cell className="text-right">
                        <Text weight="plus">{data.totals.lineCount}</Text>
                      </Table.Cell>
                      <Table.Cell className="text-right">
                        <Text weight="plus">{inr(data.taxSummary.totals.taxableMinor)}</Text>
                      </Table.Cell>
                      <Table.Cell className="text-right">
                        <Text weight="plus">{inr(data.taxSummary.totals.cgstMinor)}</Text>
                      </Table.Cell>
                      <Table.Cell className="text-right">
                        <Text weight="plus">{inr(data.taxSummary.totals.sgstMinor)}</Text>
                      </Table.Cell>
                      <Table.Cell className="text-right">
                        <Text weight="plus">{inr(data.taxSummary.totals.igstMinor)}</Text>
                      </Table.Cell>
                      <Table.Cell className="text-right">
                        <Text weight="plus">{inr(data.taxSummary.totals.taxMinor)}</Text>
                      </Table.Cell>
                      <Table.Cell className="text-right">
                        <Text weight="plus">{inr(data.taxSummary.totals.grossMinor)}</Text>
                      </Table.Cell>
                    </Table.Row>
                  </Table.Body>
                </Table>
              </div>
            ) : null}
          </>
        )}
      </Container>
    </SingleColumnPage>
  );
}
