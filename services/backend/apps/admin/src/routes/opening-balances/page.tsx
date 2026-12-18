import { ChartBar } from "@medusajs/icons";
import {
  Button,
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
import { useState } from "react";
import { Link } from "react-router-dom";
import {
  ConfirmModal,
  FieldBlock,
  Notice,
  PermissionNotice,
  StatCard,
  StatRow,
  qty,
} from "../../components/erp-ui";
import { erpFetch, inr, todayIso } from "../../lib/erp-finance";
import { useErpPermissions } from "../../lib/erp-permissions";

type OpeningStockRow = {
  rowNumber: number;
  sku: string;
  countedQty: number;
  companyName: string;
  locationId: number | null;
  sellerId: string | null;
};

type OpeningStockPreview = {
  rows: OpeningStockRow[];
  errors: string[];
  totals: { rowCount: number; totalQuantity: number; byCompany: Record<string, number> };
};

type OpeningTbLine = {
  rowNumber: number;
  account: string;
  party: string | null;
  description: string | null;
  debitMinor: number;
  creditMinor: number;
};

type OpeningTbPreview = {
  lines: OpeningTbLine[];
  errors: string[];
  totals: {
    lineCount: number;
    debitMinor: number;
    creditMinor: number;
    differenceMinor: number;
    balanced: boolean;
  };
};

type TbPreviewResponse = {
  preview: OpeningTbPreview;
  journal: Record<string, unknown> | null;
  journal_errors: string[];
};

type StockSubmitResult = {
  row: OpeningStockRow;
  ok: boolean;
  message: string;
  requestId?: string;
  onHandBefore?: number;
  delta?: number;
  status?: string;
};

export const config: RouteConfig = {
  label: "Opening balances",
  icon: ChartBar,
  rank: 26,
  nested: "/payouts",
};

const STOCK_TEMPLATE =
  "sku,counted_qty,company_name,location_id,seller_id\nEPCOS-2-5-MFD,,BazarBee Trading,1,\n";

const TB_TEMPLATE =
  "account,description,party,debit,credit\n1000,Opening cash,,,\n2000,Opening payables,,,\n3000,Opening capital,,,\n";

export default function OpeningBalancesPage() {
  const { can, cannot } = useErpPermissions();
  const canStock = can("inventory-adjustment.submit");
  const canTb = can("finance.configure");
  const stockDenied = cannot("inventory-adjustment.submit");
  const tbDenied = cannot("finance.configure");
  const [tab, setTab] = useState<"stock" | "tb">("stock");

  // Opening stock state
  const [stockCsv, setStockCsv] = useState("");
  const [stockCompany, setStockCompany] = useState("BazarBee Trading");
  const [stockReason, setStockReason] = useState("Opening stock");
  const [stockPreview, setStockPreview] = useState<OpeningStockPreview | null>(null);
  const [stockPreviewError, setStockPreviewError] = useState("");
  const [stockBusy, setStockBusy] = useState(false);
  const [confirmStock, setConfirmStock] = useState(false);
  const [stockSubmitBusy, setStockSubmitBusy] = useState(false);
  const [stockResults, setStockResults] = useState<StockSubmitResult[]>([]);
  const [stockNotice, setStockNotice] = useState<{ tone: "error" | "success"; text: string } | null>(
    null,
  );

  // Opening trial balance state
  const [tbCsv, setTbCsv] = useState("");
  const [tbCompany, setTbCompany] = useState("BazarBee India");
  const [tbJournal, setTbJournal] = useState("MISC");
  const [tbDate, setTbDate] = useState(todayIso());
  const [tbDescription, setTbDescription] = useState("");
  const [tbPreview, setTbPreview] = useState<TbPreviewResponse | null>(null);
  const [tbPreviewError, setTbPreviewError] = useState("");
  const [tbBusy, setTbBusy] = useState(false);
  const [confirmTb, setConfirmTb] = useState(false);
  const [tbSubmitBusy, setTbSubmitBusy] = useState(false);
  const [tbResult, setTbResult] = useState<{
    voucher: { number: string; status: string; postingReference: string };
    duplicate?: boolean;
  } | null>(null);
  const [tbNotice, setTbNotice] = useState<{ tone: "error" | "success"; text: string } | null>(null);

  const readUploadedFile = async (
    file: File | undefined,
    setter: (value: string) => void,
    clearPreview: () => void,
  ) => {
    if (!file) return;
    const text = await file.text();
    setter(text);
    clearPreview();
  };

  const downloadTemplate = (filename: string, content: string) => {
    const url = URL.createObjectURL(new Blob([content], { type: "text/csv;charset=utf-8" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const previewStock = async () => {
    setStockPreviewError("");
    setStockNotice(null);
    if (!stockCsv.trim()) {
      setStockPreviewError("Paste or upload an opening stock CSV first.");
      return;
    }
    setStockBusy(true);
    try {
      const response = await erpFetch<{ preview: OpeningStockPreview }>(
        "/admin/buildkart/inventory/opening-stock/preview",
        {
          method: "POST",
          body: JSON.stringify({
            content: stockCsv,
            default_company_name: stockCompany.trim() || "BazarBee Trading",
          }),
        },
      );
      setStockPreview(response.preview);
      setStockResults([]);
    } catch (error) {
      setStockPreview(null);
      setStockPreviewError((error as Error).message);
    } finally {
      setStockBusy(false);
    }
  };

  const submitStock = async () => {
    setConfirmStock(false);
    if (!stockPreview || stockPreview.errors.length > 0 || stockPreview.rows.length === 0) return;
    setStockSubmitBusy(true);
    setStockNotice(null);
    const results: StockSubmitResult[] = [];
    const reason = stockReason.trim() || "Opening stock";
    for (const row of stockPreview.rows) {
      try {
        const body: Record<string, unknown> = {
          sku: row.sku,
          counted_quantity: row.countedQty,
          reason,
          company_name: row.companyName,
        };
        if (row.locationId) body.location_id = row.locationId;
        if (row.sellerId) body.seller_id = row.sellerId;
        const response = await erpFetch<{
          request?: {
            id: string;
            status: string;
            on_hand_before: number | null;
            quantity_delta: number;
          };
        }>("/admin/buildkart/inventory/counts", {
          method: "POST",
          body: JSON.stringify(body),
        });
        const request = response.request;
        results.push({
          row,
          ok: true,
          message: request
            ? `Request ${request.id.slice(0, 8)} created (${request.status})`
            : "Request created",
          requestId: request?.id,
          onHandBefore: request?.on_hand_before ?? undefined,
          delta: request?.quantity_delta,
          status: request?.status,
        });
      } catch (error) {
        results.push({ row, ok: false, message: (error as Error).message });
      }
    }
    setStockResults(results);
    const okCount = results.filter((item) => item.ok).length;
    const failed = results.length - okCount;
    setStockNotice({
      tone: failed > 0 ? "error" : "success",
      text:
        failed > 0
          ? `Created ${okCount} of ${results.length} stock count request(s); ${failed} failed — see results below.`
          : `Created ${okCount} pending stock count request(s). A different ERP operator must approve and post each request on Inventory requests before stock and valuation change in Tryton.`,
    });
    setStockPreview(null);
    setStockSubmitBusy(false);
  };

  const previewTb = async () => {
    setTbPreviewError("");
    setTbNotice(null);
    setTbResult(null);
    if (!tbCsv.trim()) {
      setTbPreviewError("Paste or upload an opening trial balance CSV first.");
      return;
    }
    setTbBusy(true);
    try {
      const response = await erpFetch<TbPreviewResponse>(
        "/admin/buildkart/finance/opening-balances/preview",
        {
          method: "POST",
          body: JSON.stringify({
            content: tbCsv,
            company: tbCompany.trim() || "BazarBee India",
            journal: tbJournal.trim() || "MISC",
            date: tbDate,
            description: tbDescription.trim(),
          }),
        },
      );
      setTbPreview(response);
    } catch (error) {
      setTbPreview(null);
      setTbPreviewError((error as Error).message);
    } finally {
      setTbBusy(false);
    }
  };

  const submitTb = async () => {
    setConfirmTb(false);
    if (!tbPreview?.journal) return;
    setTbSubmitBusy(true);
    setTbNotice(null);
    try {
      const response = await erpFetch<{
        voucher: { number: string; status: string; postingReference: string };
        duplicate?: boolean;
      }>("/admin/buildkart/finance/vouchers", {
        method: "POST",
        body: JSON.stringify(tbPreview.journal),
      });
      setTbResult(response);
      setTbNotice({
        tone: "success",
        text: response.duplicate
          ? `Voucher ${response.voucher.number} already exists for this posting reference (${response.voucher.postingReference}); status ${response.voucher.status}.`
          : `Opening voucher ${response.voucher.number} submitted for approval (status ${response.voucher.status}, ref ${response.voucher.postingReference}). A different finance operator must approve it on Journal vouchers before it posts to the ledger.`,
      });
      setTbPreview(null);
    } catch (error) {
      setTbNotice({ tone: "error", text: (error as Error).message });
    } finally {
      setTbSubmitBusy(false);
    }
  };

  const stockPreviewErrors = stockPreview?.errors ?? [];
  const stockReady =
    Boolean(stockPreview) &&
    stockPreviewErrors.length === 0 &&
    (stockPreview?.rows.length ?? 0) > 0;

  const tbErrors = tbPreview ? [...tbPreview.preview.errors, ...tbPreview.journal_errors] : [];
  const tbReady =
    Boolean(tbPreview) &&
    tbErrors.length === 0 &&
    Boolean(tbPreview?.journal) &&
    Boolean(tbPreview?.preview.totals.balanced);

  return (
    <SingleColumnPage>
      <Container className="divide-y p-0">
        <div className="flex flex-col gap-3 px-6 py-5 md:flex-row md:items-start md:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Heading level="h1">Opening balances</Heading>
              <StatusBadge color="blue">Phase 0.2 opening stock</StatusBadge>
              <StatusBadge color="purple">Phase 0.5 opening trial balance</StatusBadge>
            </div>
            <Text size="small" className="mt-1 text-ui-fg-subtle">
              Validate business-supplied opening stock quantities and opening trial balance CSVs
              before anything touches the ledger. Commits go through the existing workflows:
              stock count requests (approve → post) and journal vouchers (maker-checker).
            </Text>
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
            <Link to="/inventory-requests" className="text-ui-fg-interactive" style={{ fontSize: 13, alignSelf: "center" }}>
              Inventory requests
            </Link>
            <Link to="/journal-vouchers" className="text-ui-fg-interactive" style={{ fontSize: 13, alignSelf: "center" }}>
              Journal vouchers
            </Link>
            <Link to="/stock-valuation" className="text-ui-fg-interactive" style={{ fontSize: 13, alignSelf: "center" }}>
              Stock valuation
            </Link>
          </div>
        </div>

        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, padding: "12px 24px" }}>
          <Button
            size="small"
            variant={tab === "stock" ? "primary" : "secondary"}
            onClick={() => setTab("stock")}
          >
            Opening stock (0.2)
          </Button>
          <Button size="small" variant={tab === "tb" ? "primary" : "secondary"} onClick={() => setTab("tb")}>
            Opening trial balance (0.5)
          </Button>
        </div>

        {/* ---------------- Opening stock tab ---------------- */}
        {tab === "stock" ? (
          <>
            <PermissionNotice show={stockDenied} permissions={["inventory-adjustment.submit"]} />
            <div style={{ padding: "12px 24px", display: "flex", flexDirection: "column", gap: 10 }}>
              <Text size="small" weight="plus">
                Opening stock CSV → stock count requests
              </Text>
              <Text size="xsmall" className="text-ui-fg-subtle">
                Columns: sku, counted_qty (integer), company_name (optional, defaults below),
                location_id (optional, defaults to the company stock location), seller_id
                (optional). Preview validates the CSV without writing anything. Submitting creates
                one pending stock count request per row via the Inventory requests workflow; each
                request snapshots current Tryton on-hand and delta, then a different ERP operator
                approves and posts it (Tryton stock move + valuation). Commit is never automatic.
              </Text>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "flex-end" }}>
                <FieldBlock label="Default company" width={190}>
                  <Input
                    value={stockCompany}
                    onChange={(event) => setStockCompany(event.target.value)}
                    list="opening-stock-companies"
                  />
                </FieldBlock>
                <datalist id="opening-stock-companies">
                  <option value="BazarBee Trading" />
                  <option value="BazarBee India" />
                </datalist>
                <FieldBlock label="Reason recorded on every request" width={230}>
                  <Input value={stockReason} onChange={(event) => setStockReason(event.target.value)} />
                </FieldBlock>
                <FieldBlock label="Upload CSV" width={250}>
                  <input
                    type="file"
                    accept=".csv,.txt"
                    onChange={(event) => {
                      void readUploadedFile(event.target.files?.[0], setStockCsv, () => {
                        setStockPreview(null);
                        setStockPreviewError("");
                      });
                    }}
                    style={{ fontSize: 13 }}
                  />
                </FieldBlock>
                <Button size="small" variant="secondary" onClick={() => { setStockCsv(STOCK_TEMPLATE); setStockPreview(null); }}>
                  Fill template
                </Button>
                <Button size="small" variant="secondary" onClick={() => downloadTemplate("opening-stock-template.csv", STOCK_TEMPLATE)}>
                  Download template
                </Button>
              </div>
              <FieldBlock label="Opening stock CSV">
                <Textarea
                  rows={6}
                  value={stockCsv}
                  onChange={(event) => {
                    setStockCsv(event.target.value);
                    setStockPreview(null);
                  }}
                  placeholder={STOCK_TEMPLATE}
                  style={{ fontFamily: "monospace", fontSize: 12 }}
                />
              </FieldBlock>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
                <Button size="small" variant="secondary" onClick={() => void previewStock()} disabled={stockBusy}>
                  {stockBusy ? "Validating..." : "Preview & validate"}
                </Button>
                <Button
                  size="small"
                  variant="primary"
                  disabled={!stockReady || !canStock || stockSubmitBusy}
                  onClick={() => setConfirmStock(true)}
                >
                  {stockSubmitBusy ? "Submitting..." : "Submit stock count requests"}
                </Button>
                {stockPreview && !stockReady ? (
                  <Text size="xsmall" className="text-ui-fg-error">
                    Fix validation errors before submitting.
                  </Text>
                ) : null}
              </div>
              {stockPreviewError ? (
                <Notice tone="error" onDismiss={() => setStockPreviewError("")}>
                  {stockPreviewError}
                </Notice>
              ) : null}
              {stockNotice ? (
                <Notice tone={stockNotice.tone} onDismiss={() => setStockNotice(null)}>
                  {stockNotice.text}
                </Notice>
              ) : null}
            </div>

            {stockPreview ? (
              <div style={{ padding: "0 24px 8px", display: "flex", flexDirection: "column", gap: 10 }}>
                <StatRow>
                  <StatCard label="Valid SKU rows" value={stockPreview.totals.rowCount} tone="success" />
                  <StatCard label="Total quantity" value={qty(stockPreview.totals.totalQuantity)} />
                  {Object.entries(stockPreview.totals.byCompany).map(([company, quantity]) => (
                    <StatCard key={company} label={company} value={qty(quantity)} />
                  ))}
                  <StatCard
                    label="Validation errors"
                    value={stockPreview.errors.length}
                    tone={stockPreview.errors.length > 0 ? "danger" : "success"}
                  />
                </StatRow>
                {stockPreview.errors.length > 0 ? (
                  <Notice tone="error">
                    {stockPreview.errors.length} validation error(s):{"\n"}
                    {stockPreview.errors.slice(0, 12).join("\n")}
                    {stockPreview.errors.length > 12
                      ? `\n...and ${stockPreview.errors.length - 12} more`
                      : ""}
                  </Notice>
                ) : null}
                {stockPreview.rows.length > 0 ? (
                  <div className="overflow-x-auto">
                    <Table>
                      <Table.Header>
                        <Table.Row>
                          <Table.HeaderCell>Row</Table.HeaderCell>
                          <Table.HeaderCell>SKU</Table.HeaderCell>
                          <Table.HeaderCell className="text-right">Counted qty</Table.HeaderCell>
                          <Table.HeaderCell>Company</Table.HeaderCell>
                          <Table.HeaderCell>Location</Table.HeaderCell>
                          <Table.HeaderCell>Seller</Table.HeaderCell>
                        </Table.Row>
                      </Table.Header>
                      <Table.Body>
                        {stockPreview.rows.map((row) => (
                          <Table.Row key={`${row.rowNumber}-${row.sku}`}>
                            <Table.Cell>{row.rowNumber}</Table.Cell>
                            <Table.Cell>
                              <code>{row.sku}</code>
                            </Table.Cell>
                            <Table.Cell className="text-right">{qty(row.countedQty)}</Table.Cell>
                            <Table.Cell>{row.companyName}</Table.Cell>
                            <Table.Cell>{row.locationId ?? "default"}</Table.Cell>
                            <Table.Cell>{row.sellerId ?? "-"}</Table.Cell>
                          </Table.Row>
                        ))}
                      </Table.Body>
                    </Table>
                  </div>
                ) : null}
              </div>
            ) : null}

            {stockResults.length > 0 ? (
              <div style={{ padding: "12px 24px 20px", display: "flex", flexDirection: "column", gap: 8 }}>
                <Text size="small" weight="plus">
                  Submission results ({stockResults.filter((item) => item.ok).length} created /{" "}
                  {stockResults.filter((item) => !item.ok).length} failed)
                </Text>
                <div className="overflow-x-auto">
                  <Table>
                    <Table.Header>
                      <Table.Row>
                        <Table.HeaderCell>SKU</Table.HeaderCell>
                        <Table.HeaderCell className="text-right">Counted</Table.HeaderCell>
                        <Table.HeaderCell className="text-right">On hand before</Table.HeaderCell>
                        <Table.HeaderCell className="text-right">Delta</Table.HeaderCell>
                        <Table.HeaderCell>Request status</Table.HeaderCell>
                        <Table.HeaderCell>Result</Table.HeaderCell>
                      </Table.Row>
                    </Table.Header>
                    <Table.Body>
                      {stockResults.map((item, index) => (
                        <Table.Row key={`${item.row.sku}-${index}`}>
                          <Table.Cell>
                            <code>{item.row.sku}</code>
                          </Table.Cell>
                          <Table.Cell className="text-right">{qty(item.row.countedQty)}</Table.Cell>
                          <Table.Cell className="text-right">
                            {item.onHandBefore !== undefined ? qty(item.onHandBefore) : "-"}
                          </Table.Cell>
                          <Table.Cell className="text-right">
                            {item.delta !== undefined
                              ? `${item.delta > 0 ? "+" : ""}${qty(item.delta)}`
                              : "-"}
                          </Table.Cell>
                          <Table.Cell>{item.status ?? "-"}</Table.Cell>
                          <Table.Cell>
                            <Text size="xsmall" className={item.ok ? undefined : "text-ui-fg-error"}>
                              {item.message}
                            </Text>
                          </Table.Cell>
                        </Table.Row>
                      ))}
                    </Table.Body>
                  </Table>
                </div>
                <div>
                  <Link to="/inventory-requests" className="text-ui-fg-interactive" style={{ fontSize: 13 }}>
                    Open Inventory requests to approve &amp; post
                  </Link>
                </div>
              </div>
            ) : null}
          </>
        ) : null}

        {/* ---------------- Opening trial balance tab ---------------- */}
        {tab === "tb" ? (
          <>
            <PermissionNotice show={tbDenied} permissions={["finance.configure"]} />
            <div style={{ padding: "12px 24px", display: "flex", flexDirection: "column", gap: 10 }}>
              <Text size="small" weight="plus">
                Opening trial balance CSV → journal voucher request
              </Text>
              <Text size="xsmall" className="text-ui-fg-subtle">
                Columns: account (code), description (optional), party (optional party code),
                debit (rupees), credit (rupees). Every row needs exactly one non-zero debit or
                credit; totals must balance. Preview validates accounts, amounts and balance, then
                builds the journal payload. Submitting creates one pending journal voucher request
                (maker-checker) — a different finance operator must approve it on Journal vouchers
                to post the opening entry. Nothing posts from this screen.
              </Text>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "flex-end" }}>
                <FieldBlock label="Company" width={180}>
                  <Input
                    value={tbCompany}
                    onChange={(event) => setTbCompany(event.target.value)}
                    list="opening-tb-companies"
                  />
                </FieldBlock>
                <datalist id="opening-tb-companies">
                  <option value="BazarBee India" />
                  <option value="BazarBee Trading" />
                </datalist>
                <FieldBlock label="Journal code" width={120}>
                  <Input value={tbJournal} onChange={(event) => setTbJournal(event.target.value)} />
                </FieldBlock>
                <FieldBlock label="Opening date" width={130}>
                  <Input value={tbDate} onChange={(event) => setTbDate(event.target.value)} placeholder="YYYY-MM-DD" />
                </FieldBlock>
                <FieldBlock label="Description (optional)" width={240}>
                  <Input
                    value={tbDescription}
                    onChange={(event) => setTbDescription(event.target.value)}
                    placeholder={`Opening balances as of ${tbDate}`}
                  />
                </FieldBlock>
                <FieldBlock label="Upload CSV" width={220}>
                  <input
                    type="file"
                    accept=".csv,.txt"
                    onChange={(event) => {
                      void readUploadedFile(event.target.files?.[0], setTbCsv, () => {
                        setTbPreview(null);
                        setTbPreviewError("");
                      });
                    }}
                    style={{ fontSize: 13 }}
                  />
                </FieldBlock>
                <Button size="small" variant="secondary" onClick={() => { setTbCsv(TB_TEMPLATE); setTbPreview(null); }}>
                  Fill template
                </Button>
                <Button size="small" variant="secondary" onClick={() => downloadTemplate("opening-trial-balance-template.csv", TB_TEMPLATE)}>
                  Download template
                </Button>
              </div>
              <FieldBlock label="Opening trial balance CSV">
                <Textarea
                  rows={7}
                  value={tbCsv}
                  onChange={(event) => {
                    setTbCsv(event.target.value);
                    setTbPreview(null);
                  }}
                  placeholder={TB_TEMPLATE}
                  style={{ fontFamily: "monospace", fontSize: 12 }}
                />
              </FieldBlock>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
                <Button size="small" variant="secondary" onClick={() => void previewTb()} disabled={tbBusy}>
                  {tbBusy ? "Validating..." : "Preview & validate"}
                </Button>
                <Button
                  size="small"
                  variant="primary"
                  disabled={!tbReady || !canTb || tbSubmitBusy}
                  onClick={() => setConfirmTb(true)}
                >
                  {tbSubmitBusy ? "Submitting..." : "Submit opening voucher for approval"}
                </Button>
                {tbPreview && !tbReady ? (
                  <Text size="xsmall" className="text-ui-fg-error">
                    Fix errors and ensure debits equal credits before submitting.
                  </Text>
                ) : null}
              </div>
              {tbPreviewError ? (
                <Notice tone="error" onDismiss={() => setTbPreviewError("")}>
                  {tbPreviewError}
                </Notice>
              ) : null}
              {tbNotice ? (
                <Notice tone={tbNotice.tone} onDismiss={() => setTbNotice(null)}>
                  {tbNotice.text}
                </Notice>
              ) : null}
              {tbResult ? (
                <div>
                  <Link to="/journal-vouchers" className="text-ui-fg-interactive" style={{ fontSize: 13 }}>
                    Open Journal vouchers to review {tbResult.voucher.number} (approve with a different operator)
                  </Link>
                </div>
              ) : null}
            </div>

            {tbPreview ? (
              <div style={{ padding: "0 24px 8px", display: "flex", flexDirection: "column", gap: 10 }}>
                <StatRow>
                  <StatCard label="Valid lines" value={tbPreview.preview.totals.lineCount} />
                  <StatCard label="Total debit" value={inr(tbPreview.preview.totals.debitMinor)} />
                  <StatCard label="Total credit" value={inr(tbPreview.preview.totals.creditMinor)} />
                  <StatCard
                    label="Difference"
                    value={inr(tbPreview.preview.totals.differenceMinor)}
                    tone={tbPreview.preview.totals.differenceMinor === 0 ? "success" : "danger"}
                  />
                  <StatCard
                    label="Balanced"
                    value={tbPreview.preview.totals.balanced ? "Yes" : "No"}
                    tone={tbPreview.preview.totals.balanced ? "success" : "danger"}
                  />
                  <StatCard
                    label="Voucher payload"
                    value={tbPreview.journal ? "Built" : "Not ready"}
                    tone={tbPreview.journal ? "success" : "warning"}
                  />
                </StatRow>
                {tbErrors.length > 0 ? (
                  <Notice tone="error">
                    {tbErrors.length} validation error(s):{"\n"}
                    {tbErrors.slice(0, 12).join("\n")}
                    {tbErrors.length > 12 ? `\n...and ${tbErrors.length - 12} more` : ""}
                  </Notice>
                ) : null}
                {!tbPreview.preview.totals.balanced && tbErrors.length === 0 ? (
                  <Notice tone="warning">
                    Opening trial balance is not balanced: debit {inr(tbPreview.preview.totals.debitMinor)}{" "}
                    vs credit {inr(tbPreview.preview.totals.creditMinor)}. Adjust the CSV so both
                    sides match before submitting.
                  </Notice>
                ) : null}
                {tbPreview.preview.lines.length > 0 ? (
                  <div className="overflow-x-auto">
                    <Table>
                      <Table.Header>
                        <Table.Row>
                          <Table.HeaderCell>Row</Table.HeaderCell>
                          <Table.HeaderCell>Account</Table.HeaderCell>
                          <Table.HeaderCell>Description</Table.HeaderCell>
                          <Table.HeaderCell>Party</Table.HeaderCell>
                          <Table.HeaderCell className="text-right">Debit</Table.HeaderCell>
                          <Table.HeaderCell className="text-right">Credit</Table.HeaderCell>
                        </Table.Row>
                      </Table.Header>
                      <Table.Body>
                        {tbPreview.preview.lines.map((line, index) => (
                          <Table.Row key={`${line.rowNumber}-${line.account}-${index}`}>
                            <Table.Cell>{line.rowNumber}</Table.Cell>
                            <Table.Cell>
                              <code>{line.account}</code>
                            </Table.Cell>
                            <Table.Cell>{line.description ?? "-"}</Table.Cell>
                            <Table.Cell>{line.party ?? "-"}</Table.Cell>
                            <Table.Cell className="text-right">
                              {line.debitMinor > 0 ? inr(line.debitMinor) : "-"}
                            </Table.Cell>
                            <Table.Cell className="text-right">
                              {line.creditMinor > 0 ? inr(line.creditMinor) : "-"}
                            </Table.Cell>
                          </Table.Row>
                        ))}
                      </Table.Body>
                    </Table>
                  </div>
                ) : null}
              </div>
            ) : null}
          </>
        ) : null}
      </Container>

      <ConfirmModal
        open={confirmStock}
        title={`Create ${stockPreview?.rows.length ?? 0} pending stock count request(s)?`}
        confirmLabel="Create requests"
        busy={stockSubmitBusy}
        onCancel={() => setConfirmStock(false)}
        onConfirm={() => void submitStock()}
      >
        {stockPreview ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <div>
              {stockPreview.rows.length} SKU row(s), total quantity{" "}
              <strong>{qty(stockPreview.totals.totalQuantity)}</strong>, reason "
              {stockReason.trim() || "Opening stock"}".
            </div>
            <div>
              This creates pending stock count requests only. Stock and valuation do not change
              until a different ERP operator approves and posts each request on Inventory requests.
            </div>
            <div>
              Companies:{" "}
              {Object.entries(stockPreview.totals.byCompany)
                .map(([company, quantity]) => `${company} (${qty(quantity)})`)
                .join(", ")}
              .
            </div>
          </div>
        ) : null}
      </ConfirmModal>

      <ConfirmModal
        open={confirmTb}
        title="Submit opening trial balance voucher for approval?"
        confirmLabel="Submit for approval"
        busy={tbSubmitBusy}
        onCancel={() => setConfirmTb(false)}
        onConfirm={() => void submitTb()}
      >
        {tbPreview ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <div>
              Company <strong>{tbCompany.trim() || "BazarBee India"}</strong>, journal{" "}
              <strong>{tbJournal.trim() || "MISC"}</strong>, date {tbDate}, {tbPreview.preview.lines.length}{" "}
              line(s), total debit {inr(tbPreview.preview.totals.debitMinor)} = credit{" "}
              {inr(tbPreview.preview.totals.creditMinor)}.
            </div>
            <div>
              A pending journal voucher request is created (maker-checker). A different finance
              operator must approve it on Journal vouchers for the ledger to post; this screen writes
              no ledger entries itself.
            </div>
          </div>
        ) : null}
      </ConfirmModal>
    </SingleColumnPage>
  );
}
