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
} from "@medusajs/ui";
import type { RouteConfig } from "@mercurjs/dashboard-sdk";
import { SingleColumnPage } from "@mercurjs/dashboard-shared";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  ConfirmModal,
  DetailGrid,
  DetailItem,
  FieldBlock,
  Notice,
  StatCard,
  StatRow,
  StatusPill,
} from "../../components/erp-ui";
import { erpFetch, inr } from "../../lib/erp-finance";

type StatementLine = {
  id: number;
  number: string | null;
  date: string;
  amount: string;
  description: string;
  partyName: string;
  accountCode: string;
  matched: boolean;
  relatedTo: string | null;
};

type Statement = {
  id: number;
  name: string;
  state: string;
  date: string;
  totalAmount: string;
  lineCount: number;
  matchedCount: number;
  lines: StatementLine[];
};

type MatchResult = {
  statementId: number;
  statementName: string;
  matched: Array<{
    lineId: number;
    lineNumber: string | null;
    amount: string;
    invoiceNumber: string;
    reason: string;
  }>;
  unmatched: Array<{
    lineId: number;
    lineNumber: string | null;
    amount: string;
    reason: string;
    candidateInvoiceIds: number[];
  }>;
  alreadyMatchedLineIds: number[];
};

type ImportedStatement = {
  statementId: number;
  name: string;
  state: string;
  lineCount: number;
  totalAmount: string;
};

type PreviewRow = {
  rowNumber: number;
  date: string;
  description: string;
  amountMinor: number;
  balanceMinor: number | null;
};

type Preview = {
  format: "csv" | "mt940";
  headers: string[];
  delimiter: string;
  mapping: {
    date: number;
    description: number;
    debit: number;
    credit: number;
    amount: number;
    balance: number;
    party: number;
    account: number;
    reference: number;
  };
  rows: PreviewRow[];
  errors: string[];
  totalMinor: number;
  debitMinor: number;
  creditMinor: number;
  openingBalanceMinor: number | null;
  closingBalanceMinor: number | null;
  balanceMismatch: string | null;
  mt940Transactions: number | null;
};

export const config: RouteConfig = {
  label: "Bank statements",
  icon: DocumentText,
  rank: 12,
  nested: "/payouts",
};

const MONTHS: Record<string, number> = {
  JAN: 1,
  FEB: 2,
  MAR: 3,
  APR: 4,
  MAY: 5,
  JUN: 6,
  JUL: 7,
  AUG: 8,
  SEP: 9,
  OCT: 10,
  NOV: 11,
  DEC: 12,
};

function parsePreviewDate(value: string): string {
  const text = String(value ?? "").trim();
  if (!text) return "";
  let year: number;
  let month: number;
  let day: number;
  let match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (match) {
    year = Number(match[1]);
    month = Number(match[2]);
    day = Number(match[3]);
  } else {
    match = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/.exec(text);
    if (match) {
      day = Number(match[1]);
      month = Number(match[2]);
      year = Number(match[3]);
    } else {
      match = /^(\d{1,2})\s+([A-Za-z]{3,})\s+(\d{2,4})$/.exec(text);
      if (!match) return "";
      day = Number(match[1]);
      month = MONTHS[match[2].slice(0, 3).toUpperCase()] ?? 0;
      year = Number(match[3]);
    }
  }
  if (year < 100) year += year >= 70 ? 1900 : 2000;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    return "";
  }
  return date.toISOString().slice(0, 10);
}

function parsePreviewAmount(value: string): number | null {
  let text = String(value ?? "").trim();
  if (!text) return null;
  let negative = false;
  if (/^\(.*\)$/.test(text)) {
    negative = true;
    text = text.slice(1, -1).trim();
  }
  text = text.replace(/[₹,\s]/g, "").replace(/INR/gi, "");
  const suffix = /(DR|CR)$/i.exec(text);
  if (suffix) {
    if (suffix[1].toUpperCase() === "DR") negative = !negative;
    text = text.slice(0, -suffix[0].length);
  }
  if (text.startsWith("-")) {
    negative = !negative;
    text = text.slice(1);
  }
  if (!/^\d+(?:\.\d+)?$/.test(text)) return null;
  const minor = Math.round(Number(text) * 100);
  if (!Number.isSafeInteger(minor)) return null;
  return negative ? -minor : minor;
}

function normalizeHeader(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function parseCsvRows(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (quoted) {
      if (character === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          quoted = false;
        }
      } else {
        field += character;
      }
      continue;
    }
    if (character === '"') {
      quoted = true;
    } else if (character === delimiter) {
      row.push(field);
      field = "";
    } else if (character === "\n") {
      row.push(field.replace(/\r$/, ""));
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += character;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field.replace(/\r$/, ""));
    rows.push(row);
  }
  return rows.filter((cells) => cells.some((cell) => cell.trim() !== ""));
}

function selectColumn(headers: string[], aliases: string[]): number {
  for (const alias of aliases) {
    const index = headers.indexOf(alias);
    if (index >= 0) return index;
  }
  return -1;
}

function buildPreview(content: string, format: "csv" | "mt940"): Preview {
  const emptyMapping = {
    date: -1,
    description: -1,
    debit: -1,
    credit: -1,
    amount: -1,
    balance: -1,
    party: -1,
    account: -1,
    reference: -1,
  };
  if (format === "mt940") {
    const transactionCount = (content.match(/^:61:/gm) ?? []).length;
    return {
      format,
      headers: [],
      delimiter: "",
      mapping: emptyMapping,
      rows: [],
      errors:
        content.trim().length === 0
          ? ["The statement file is empty."]
          : transactionCount === 0
            ? ["No MT940 :61: transaction lines found."]
            : [],
      totalMinor: 0,
      debitMinor: 0,
      creditMinor: 0,
      openingBalanceMinor: null,
      closingBalanceMinor: null,
      balanceMismatch: null,
      mt940Transactions: transactionCount,
    };
  }
  const text = content.replace(/^\uFEFF/, "");
  const firstLine = text.split(/\r?\n/, 1)[0] ?? "";
  const delimiter = firstLine.includes(";") ? ";" : firstLine.includes("\t") ? "\t" : ",";
  const rawRows = parseCsvRows(text, delimiter);
  if (rawRows.length < 2) {
    return {
      format,
      headers: rawRows[0] ?? [],
      delimiter,
      mapping: emptyMapping,
      rows: [],
      errors: ["CSV has no data rows."],
      totalMinor: 0,
      debitMinor: 0,
      creditMinor: 0,
      openingBalanceMinor: null,
      closingBalanceMinor: null,
      balanceMismatch: null,
      mt940Transactions: null,
    };
  }
  const headers = rawRows[0].map(normalizeHeader);
  const mapping = {
    date: selectColumn(headers, ["date", "txndate", "transactiondate", "valuedate", "postdate"]),
    description: selectColumn(headers, [
      "description",
      "narration",
      "particulars",
      "details",
      "remarks",
      "transactiondescription",
    ]),
    debit: selectColumn(headers, [
      "debit",
      "withdrawal",
      "withdrawalamt",
      "withdrawals",
      "debitamount",
      "paidout",
      "withdrawaldr",
      "debitdr",
    ]),
    credit: selectColumn(headers, [
      "credit",
      "deposit",
      "depositamt",
      "deposits",
      "creditamount",
      "paidin",
      "depositcr",
      "creditcr",
    ]),
    amount: selectColumn(headers, ["amount", "transactionamount", "amt"]),
    balance: selectColumn(headers, ["balance", "closingbalance", "runningbalance", "balanceamt"]),
    party: selectColumn(headers, ["partycode", "party", "suppliercode", "vendorcode"]),
    account: selectColumn(headers, ["accountcode", "account", "ledgeraccount"]),
    reference: selectColumn(headers, [
      "reference",
      "refno",
      "chequeno",
      "instrumentno",
      "transactionid",
    ]),
  };
  const errors: string[] = [];
  if (mapping.date < 0) errors.push("CSV is missing a date column.");
  if (mapping.description < 0) errors.push("CSV is missing a description/narration column.");
  if (mapping.amount < 0 && mapping.debit < 0 && mapping.credit < 0) {
    errors.push("CSV needs an amount column or debit/credit columns.");
  }
  const rows: PreviewRow[] = [];
  let totalMinor = 0;
  let debitMinor = 0;
  let creditMinor = 0;
  if (errors.length === 0) {
    for (let index = 1; index < rawRows.length; index += 1) {
      const cells = rawRows[index];
      const rowNumber = index + 1;
      const date = parsePreviewDate(cells[mapping.date] ?? "");
      if (!date) {
        errors.push(`Row ${rowNumber}: invalid date "${cells[mapping.date] ?? ""}".`);
        continue;
      }
      let amountMinor: number | null;
      if (mapping.debit >= 0 || mapping.credit >= 0) {
        const debit = mapping.debit >= 0 ? parsePreviewAmount(cells[mapping.debit] ?? "") : null;
        const credit = mapping.credit >= 0 ? parsePreviewAmount(cells[mapping.credit] ?? "") : null;
        if (debit && credit) {
          errors.push(`Row ${rowNumber}: both debit and credit are set.`);
          continue;
        }
        const debitMinorValue = debit === null ? 0 : debit < 0 ? -debit : debit;
        const creditMinorValue = credit === null ? 0 : credit < 0 ? -credit : credit;
        amountMinor = creditMinorValue - debitMinorValue;
        debitMinor += debitMinorValue;
        creditMinor += creditMinorValue;
      } else {
        amountMinor = parsePreviewAmount(cells[mapping.amount] ?? "");
        if (amountMinor !== null) {
          if (amountMinor >= 0) creditMinor += amountMinor;
          else debitMinor += -amountMinor;
        }
      }
      if (amountMinor === null || amountMinor === 0) {
        errors.push(`Row ${rowNumber}: invalid or zero amount.`);
        continue;
      }
      totalMinor += amountMinor;
      const description = String(cells[mapping.description] ?? "").trim() || "Bank transaction";
      const balanceMinor =
        mapping.balance >= 0 ? parsePreviewAmount(cells[mapping.balance] ?? "") : null;
      rows.push({ rowNumber, date, description, amountMinor, balanceMinor });
    }
    if (rows.length === 0 && errors.length === 0) errors.push("CSV has no transactions.");
  }

  let openingBalanceMinor: number | null = null;
  let closingBalanceMinor: number | null = null;
  let balanceMismatch: string | null = null;
  if (mapping.balance >= 0 && rows.length > 0 && rows.every((row) => row.balanceMinor !== null)) {
    const opening = (rows[0].balanceMinor as number) - rows[0].amountMinor;
    openingBalanceMinor = opening;
    let running = opening;
    for (const row of rows) {
      running += row.amountMinor;
      if (Math.abs(running - (row.balanceMinor as number)) > 1) {
        balanceMismatch = `Row ${row.rowNumber}: running balance ${inr(running)} does not match statement balance ${inr(row.balanceMinor as number)}.`;
        break;
      }
    }
    const closing = rows[rows.length - 1].balanceMinor as number;
    closingBalanceMinor = closing;
    if (!balanceMismatch && opening + totalMinor !== closing) {
      balanceMismatch = `Opening ${inr(opening)} + net movement ${inr(totalMinor)} does not equal closing ${inr(closing)}.`;
    }
  }

  return {
    format,
    headers,
    delimiter,
    mapping,
    rows,
    errors,
    totalMinor,
    debitMinor,
    creditMinor,
    openingBalanceMinor,
    closingBalanceMinor,
    balanceMismatch,
    mt940Transactions: null,
  };
}

export default function BankStatementsPage() {
  const queryClient = useQueryClient();
  const [companyId, setCompanyId] = useState("2");
  const [journalId, setJournalId] = useState("1");
  const [importFormat, setImportFormat] = useState<"csv" | "mt940">("csv");
  const [importContent, setImportContent] = useState("");
  const [importName, setImportName] = useState("");
  const [importBusy, setImportBusy] = useState(false);
  const [importError, setImportError] = useState("");
  const [importNotice, setImportNotice] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [step, setStep] = useState<1 | 2>(1);
  const [stateFilter, setStateFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [lookbackDays, setLookbackDays] = useState("");
  const [futureDays, setFutureDays] = useState("");
  const [busyId, setBusyId] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [result, setResult] = useState<MatchResult | null>(null);
  const [resultHistory, setResultHistory] = useState<MatchResult[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [confirmBulk, setConfirmBulk] = useState(false);

  const statements = useQuery({
    queryKey: ["buildkart", "bank-statements", companyId],
    queryFn: () => {
      const query = new URLSearchParams({ company_id: companyId, limit: "50" });
      return erpFetch<{ statements?: Statement[] }>(
        `/admin/buildkart/finance/bank-statements?${query}`,
      ).then((body) => body.statements ?? []);
    },
    refetchInterval: 30_000,
  });

  const allStatements = statements.data ?? [];

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    return allStatements.filter((statement) => {
      if (stateFilter !== "all" && statement.state !== stateFilter) return false;
      if (!term) return true;
      return `${statement.name} ${statement.date} ${statement.id}`.toLowerCase().includes(term);
    });
  }, [allStatements, stateFilter, search]);

  const kpis = useMemo(() => {
    let lines = 0;
    let matched = 0;
    let drafts = 0;
    let totalMinor = 0;
    for (const statement of allStatements) {
      lines += statement.lineCount;
      matched += statement.matchedCount;
      if (statement.state === "draft") drafts += 1;
      totalMinor += Math.round(Number(statement.totalAmount || 0) * 100);
    }
    return { lines, matched, unmatched: Math.max(0, lines - matched), drafts, totalMinor };
  }, [allStatements]);

  const duplicateWarning = useMemo(() => {
    if (!preview) return null;
    if (preview.format === "mt940") return null;
    const name = importName.trim();
    const totalValue = preview.totalMinor / 100;
    const matches = allStatements.filter((statement) => {
      const sameName = name && statement.name.trim().toLowerCase() === name.toLowerCase();
      const sameFingerprint =
        statement.lineCount === preview.rows.length &&
        Math.abs(Number(statement.totalAmount || 0) - totalValue) < 0.005;
      return sameName || sameFingerprint;
    });
    if (matches.length === 0) return null;
    return `Possible duplicate: existing statement(s) ${matches
      .map((statement) => `${statement.name} (#${statement.id}, ${statement.lineCount} lines, ${inr(Math.round(Number(statement.totalAmount || 0) * 100))})`)
      .join("; ")} match this file's name or line count + total. Importing again will create a second draft statement.`;
  }, [preview, importName, allStatements]);

  const chooseFile = async (file: File | undefined) => {
    if (!file) {
      setImportContent("");
      setImportName("");
      setPreview(null);
      setStep(1);
      return;
    }
    const text = await file.text();
    setImportContent(text);
    setImportName(file.name);
    setImportFormat(text.trimStart().startsWith(":") ? "mt940" : "csv");
    setPreview(null);
    setStep(1);
    setImportError("");
    setImportNotice("");
  };

  const parseFile = () => {
    setImportError("");
    if (!importContent.trim()) {
      setImportError("Choose a CSV or MT940 file first.");
      return;
    }
    const built = buildPreview(importContent, importFormat);
    setPreview(built);
    setStep(2);
  };

  const runImport = async () => {
    if (!importContent.trim()) {
      setImportError("Choose a CSV or MT940 file first.");
      return;
    }
    setImportBusy(true);
    setImportError("");
    setImportNotice("");
    setResult(null);
    try {
      const body: Record<string, unknown> = {
        company_id: Number(companyId),
        statement_journal_id: Number(journalId),
        format: importFormat,
        content: importContent,
      };
      if (importName.trim()) body.name = importName.trim();
      const response = await erpFetch<{ statement?: ImportedStatement }>(
        "/admin/buildkart/finance/bank-statements/import",
        { method: "POST", body: JSON.stringify(body) },
      );
      const statement = response.statement;
      if (!statement) throw new Error("Import returned no statement.");
      setImportNotice(
        `Imported ${statement.name} (#${statement.statementId}): ${statement.lineCount} lines, ${inr(Math.round(Number(statement.totalAmount || 0) * 100))}, state ${statement.state}. You can now run exact invoice matching.`,
      );
      setImportContent("");
      setImportName("");
      setPreview(null);
      setStep(1);
      await queryClient.invalidateQueries({ queryKey: ["buildkart", "bank-statements"] });
    } catch (importErrorCaught) {
      setImportError((importErrorCaught as Error).message);
    } finally {
      setImportBusy(false);
    }
  };

  const matchBody = (): Record<string, unknown> => {
    const body: Record<string, unknown> = { company_id: Number(companyId) };
    if (lookbackDays.trim()) body.lookback_days = Number(lookbackDays.trim());
    if (futureDays.trim()) body.future_days = Number(futureDays.trim());
    return body;
  };

  const runMatch = async (statement: Statement) => {
    setBusyId(statement.id);
    setError("");
    setNotice("");
    setResult(null);
    try {
      const matched = await erpFetch<MatchResult>(
        `/admin/buildkart/finance/bank-statements/${statement.id}/match`,
        { method: "POST", body: JSON.stringify(matchBody()) },
      );
      setResult(matched);
      setResultHistory((current) => [matched, ...current].slice(0, 10));
      setNotice(
        `${statement.name}: ${matched.matched.length} matched, ${matched.unmatched.length} unmatched, ${matched.alreadyMatchedLineIds.length} already matched.`,
      );
      await queryClient.invalidateQueries({ queryKey: ["buildkart", "bank-statements"] });
    } catch (matchError) {
      setError((matchError as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  const draftSelected = allStatements.filter(
    (statement) => statement.state === "draft" && selectedIds.has(statement.id),
  );
  const draftIds = allStatements.filter((statement) => statement.state === "draft").map((statement) => statement.id);

  const runBulkMatch = async () => {
    setConfirmBulk(false);
    setError("");
    setNotice("");
    let matchedTotal = 0;
    let unmatchedTotal = 0;
    const failed: string[] = [];
    for (const statement of draftSelected) {
      setBusyId(statement.id);
      try {
        const matched = await erpFetch<MatchResult>(
          `/admin/buildkart/finance/bank-statements/${statement.id}/match`,
          { method: "POST", body: JSON.stringify(matchBody()) },
        );
        matchedTotal += matched.matched.length;
        unmatchedTotal += matched.unmatched.length;
        setResultHistory((current) => [matched, ...current].slice(0, 10));
      } catch (bulkError) {
        failed.push(`${statement.name}: ${(bulkError as Error).message}`);
      }
    }
    setBusyId(null);
    setSelectedIds(new Set());
    setNotice(
      `Matched ${draftSelected.length - failed.length} statement(s): ${matchedTotal} line(s) matched, ${unmatchedTotal} left unmatched for review${failed.length ? `; failed: ${failed.join("; ")}` : ""}.`,
    );
    await queryClient.invalidateQueries({ queryKey: ["buildkart", "bank-statements"] });
  };

  const expanded = allStatements.find((statement) => statement.id === expandedId) ?? null;
  const previewRows = preview?.rows ?? [];

  return (
    <SingleColumnPage>
      <Container className="divide-y p-0">
        <div className="flex flex-col gap-3 px-6 py-5 md:flex-row md:items-start md:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Heading level="h1">Bank statements</Heading>
              <StatusBadge color="blue">Import wizard · exact matching</StatusBadge>
            </div>
            <Text size="small" className="mt-1 text-ui-fg-subtle">
              Upload a CSV or MT940 statement, validate columns, totals and balances before
              committing, then match draft statement lines to posted invoices/bills by exact
              company, party, account, currency and amount. Ambiguous lines stay untouched.
            </Text>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <FieldBlock label="Company ID">
              <Input className="w-24" value={companyId} onChange={(event) => setCompanyId(event.target.value)} />
            </FieldBlock>
            <FieldBlock label="Match lookback days (optional)">
              <Input className="w-24" value={lookbackDays} onChange={(event) => setLookbackDays(event.target.value)} placeholder="default" />
            </FieldBlock>
            <FieldBlock label="Future days (optional)">
              <Input className="w-24" value={futureDays} onChange={(event) => setFutureDays(event.target.value)} placeholder="0-30" />
            </FieldBlock>
            <Button
              size="small"
              variant="secondary"
              onClick={() =>
                queryClient.invalidateQueries({ queryKey: ["buildkart", "bank-statements"] })
              }
            >
              Refresh
            </Button>
            <Link to="/bank-reconciliation" className="text-ui-fg-interactive" style={{ fontSize: 13, alignSelf: "center" }}>
              Bank reconciliation
            </Link>
          </div>
        </div>

        <StatRow>
          <StatCard label="Statements" value={allStatements.length} />
          <StatCard label="Draft statements" value={kpis.drafts} tone={kpis.drafts > 0 ? "warning" : "default"} />
          <StatCard label="Statement lines" value={kpis.lines} />
          <StatCard label="Matched lines" value={kpis.matched} tone="success" />
          <StatCard label="Unmatched lines" value={kpis.unmatched} tone={kpis.unmatched > 0 ? "warning" : "default"} />
          <StatCard label="Statement value" value={inr(kpis.totalMinor)} />
        </StatRow>

        {/* Import wizard */}
        <div style={{ padding: "16px 24px", display: "flex", flexDirection: "column", gap: 12 }}>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
            <Text size="small" weight="plus">
              Import statement
            </Text>
            <StatusBadge color={step === 1 ? "blue" : "grey"}>1 · Upload</StatusBadge>
            <StatusBadge color={step === 2 ? "blue" : "grey"}>2 · Map, validate &amp; commit</StatusBadge>
          </div>
          {importError ? (
            <Notice tone="error" onDismiss={() => setImportError("")}>
              {importError}
            </Notice>
          ) : null}
          {importNotice ? (
            <Notice tone="success" onDismiss={() => setImportNotice("")}>
              {importNotice}
            </Notice>
          ) : null}
          <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "flex-end" }}>
            <FieldBlock label="Statement journal ID" width={140}>
              <Input value={journalId} onChange={(event) => setJournalId(event.target.value)} />
            </FieldBlock>
            <FieldBlock label="Format" width={120}>
              <select
                value={importFormat}
                onChange={(event) => {
                  setImportFormat(event.target.value === "mt940" ? "mt940" : "csv");
                  setPreview(null);
                }}
                style={{
                  height: 32,
                  border: "1px solid #d1d5db",
                  borderRadius: 6,
                  padding: "0 8px",
                  background: "transparent",
                  fontSize: 13,
                  width: "100%",
                }}
              >
                <option value="csv">CSV</option>
                <option value="mt940">MT940</option>
              </select>
            </FieldBlock>
            <FieldBlock label="Statement name (optional)" width={200}>
              <Input value={importName} onChange={(event) => setImportName(event.target.value)} placeholder="e.g. HDFC Dec 2026" />
            </FieldBlock>
            <FieldBlock label="Statement file" width={280}>
              <input
                type="file"
                accept=".csv,.txt,.mt940,.sta"
                onChange={(event) => {
                  void chooseFile(event.target.files?.[0]);
                }}
                style={{ fontSize: 13 }}
              />
            </FieldBlock>
            <Button size="small" variant="secondary" onClick={parseFile} disabled={!importContent.trim()}>
              Preview &amp; validate
            </Button>
          </div>
          {importContent ? (
            <Text size="xsmall" className="text-ui-fg-subtle">
              Loaded {Math.round(importContent.length / 1024)} KB · {importFormat.toUpperCase()} ·{" "}
              {importContent.split(/\r?\n/).length} raw line(s)
            </Text>
          ) : null}

          {preview && step === 2 ? (
            <div style={{ border: "1px solid #e5e7eb", borderRadius: 8, padding: 12, display: "flex", flexDirection: "column", gap: 10 }}>
              {preview.format === "csv" ? (
                <>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
                    <StatusBadge color="grey">delimiter {preview.delimiter === "\t" ? "TAB" : JSON.stringify(preview.delimiter)}</StatusBadge>
                    <StatusBadge color="grey">{preview.headers.length} columns</StatusBadge>
                    <StatusBadge color="grey">{preview.rows.length} valid transaction(s)</StatusBadge>
                    <StatusBadge color="green">debits {inr(preview.debitMinor)}</StatusBadge>
                    <StatusBadge color="green">credits {inr(preview.creditMinor)}</StatusBadge>
                    <StatusBadge color={preview.totalMinor >= 0 ? "green" : "red"}>
                      net {inr(preview.totalMinor)}
                    </StatusBadge>
                  </div>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                    {(
                      [
                        ["date", "Date"],
                        ["description", "Description"],
                        ["debit", "Debit"],
                        ["credit", "Credit"],
                        ["amount", "Amount"],
                        ["balance", "Balance"],
                        ["party", "Party"],
                        ["account", "Account"],
                        ["reference", "Reference"],
                      ] as Array<[keyof Preview["mapping"], string]>
                    ).map(([key, label]) => {
                      const index = preview.mapping[key];
                      return (
                        <StatusBadge key={key} color={index >= 0 ? "blue" : "grey"}>
                          {label}: {index >= 0 ? preview.headers[index] || `col ${index + 1}` : "not mapped"}
                        </StatusBadge>
                      );
                    })}
                  </div>
                  {(preview.openingBalanceMinor !== null || preview.closingBalanceMinor !== null) ? (
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "center" }}>
                      <Text size="small">
                        Opening balance {preview.openingBalanceMinor !== null ? inr(preview.openingBalanceMinor) : "-"}
                      </Text>
                      <Text size="small">
                        Closing balance {preview.closingBalanceMinor !== null ? inr(preview.closingBalanceMinor) : "-"}
                      </Text>
                      <StatusBadge color={preview.balanceMismatch ? "red" : "green"}>
                        {preview.balanceMismatch ? "balance check failed" : "balance check ok"}
                      </StatusBadge>
                    </div>
                  ) : (
                    <Text size="xsmall" className="text-ui-fg-subtle">
                      No running-balance column detected; opening/closing balance check is skipped.
                    </Text>
                  )}
                  {preview.balanceMismatch ? (
                    <Notice tone="error">{preview.balanceMismatch}</Notice>
                  ) : null}
                  {duplicateWarning ? <Notice tone="warning">{duplicateWarning}</Notice> : null}
                  {preview.errors.length > 0 ? (
                    <Notice tone="error">
                      {preview.errors.length} validation error(s):{"\n"}
                      {preview.errors.slice(0, 12).join("\n")}
                      {preview.errors.length > 12 ? `\n...and ${preview.errors.length - 12} more` : ""}
                    </Notice>
                  ) : null}
                  {previewRows.length > 0 ? (
                    <div className="overflow-x-auto">
                      <Table>
                        <Table.Header>
                          <Table.Row>
                            <Table.HeaderCell>Row</Table.HeaderCell>
                            <Table.HeaderCell>Date</Table.HeaderCell>
                            <Table.HeaderCell>Description</Table.HeaderCell>
                            <Table.HeaderCell className="text-right">Amount</Table.HeaderCell>
                            <Table.HeaderCell className="text-right">Balance</Table.HeaderCell>
                          </Table.Row>
                        </Table.Header>
                        <Table.Body>
                          {previewRows.slice(0, 50).map((row) => (
                            <Table.Row key={row.rowNumber}>
                              <Table.Cell>{row.rowNumber}</Table.Cell>
                              <Table.Cell>{row.date}</Table.Cell>
                              <Table.Cell>{row.description}</Table.Cell>
                              <Table.Cell className="text-right">
                                <Text weight="plus" className={row.amountMinor < 0 ? "text-ui-fg-error" : undefined}>
                                  {inr(row.amountMinor)}
                                </Text>
                              </Table.Cell>
                              <Table.Cell className="text-right">
                                {row.balanceMinor !== null ? inr(row.balanceMinor) : "-"}
                              </Table.Cell>
                            </Table.Row>
                          ))}
                        </Table.Body>
                      </Table>
                      {previewRows.length > 50 ? (
                        <Text size="xsmall" className="text-ui-fg-subtle">
                          Showing first 50 of {previewRows.length} rows.
                        </Text>
                      ) : null}
                    </div>
                  ) : null}
                </>
              ) : (
                <>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
                    <StatusBadge color="grey">MT940</StatusBadge>
                    <StatusBadge color="grey">{preview.mt940Transactions ?? 0} transaction line(s)</StatusBadge>
                    <StatusBadge color="grey">size {Math.round(importContent.length / 1024)} KB</StatusBadge>
                  </div>
                  <Text size="xsmall" className="text-ui-fg-subtle">
                    MT940 preview is limited to transaction-line detection; full parsing and
                    validation runs when the statement is imported.
                  </Text>
                  {duplicateWarning ? <Notice tone="warning">{duplicateWarning}</Notice> : null}
                  {preview.errors.length > 0 ? (
                    <Notice tone="error">{preview.errors.join(" ")}</Notice>
                  ) : null}
                </>
              )}
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
                <Button
                  size="small"
                  variant="primary"
                  disabled={importBusy || preview.errors.length > 0}
                  onClick={() => void runImport()}
                >
                  {importBusy ? "Importing..." : "Commit import"}
                </Button>
                <Button
                  size="small"
                  variant="secondary"
                  onClick={() => {
                    setPreview(null);
                    setStep(1);
                  }}
                >
                  Back to upload
                </Button>
                {preview.errors.length > 0 ? (
                  <Text size="xsmall" className="text-ui-fg-error">
                    Fix the validation errors before committing.
                  </Text>
                ) : preview.balanceMismatch ? (
                  <Text size="xsmall" className="text-ui-fg-subtle">
                    Balance mismatch does not block import but should be reviewed before matching.
                  </Text>
                ) : null}
              </div>
            </div>
          ) : null}
        </div>

        {error ? (
          <Notice tone="error" onDismiss={() => setError("")}>
            {error}
          </Notice>
        ) : null}
        {notice ? (
          <Notice tone="success" onDismiss={() => setNotice("")}>
            {notice}
          </Notice>
        ) : null}

        {result ? (
          <div style={{ margin: "12px 24px", border: "1px solid #e5e7eb", borderRadius: 8, padding: 12 }}>
            <Text size="small" weight="plus">
              Match result — {result.statementName}
            </Text>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 12, marginTop: 8 }}>
              <StatCard label="Matched" value={result.matched.length} tone="success" />
              <StatCard label="Unmatched" value={result.unmatched.length} tone={result.unmatched.length ? "warning" : "default"} />
              <StatCard label="Already matched" value={result.alreadyMatchedLineIds.length} />
            </div>
            {result.matched.length ? (
              <div style={{ marginTop: 8, display: "flex", flexDirection: "column", gap: 4, fontSize: 13 }}>
                {result.matched.map((match) => (
                  <div key={match.lineId}>
                    ✓ Line {match.lineNumber ?? match.lineId} · {moneyText(match.amount)} →{" "}
                    <strong>{match.invoiceNumber}</strong> ({match.reason})
                  </div>
                ))}
              </div>
            ) : null}
            {result.unmatched.length ? (
              <div style={{ marginTop: 8, display: "flex", flexDirection: "column", gap: 4, fontSize: 13 }}>
                {result.unmatched.map((line) => (
                  <div key={line.lineId} className="text-ui-fg-subtle">
                    Line {line.lineNumber ?? line.lineId} · {moneyText(line.amount)} · {line.reason}
                    {line.candidateInvoiceIds.length
                      ? ` (candidate invoice ids ${line.candidateInvoiceIds.join(", ")})`
                      : ""}
                  </div>
                ))}
              </div>
            ) : null}
            <div style={{ marginTop: 8 }}>
              <Text size="xsmall" className="text-ui-fg-subtle">
                Unmatched lines remain on the draft statement for review on{" "}
                <Link to="/bank-reconciliation" className="text-ui-fg-interactive">
                  Bank reconciliation
                </Link>
                . Only exact matches are written; repeated runs are idempotent.
              </Text>
            </div>
          </div>
        ) : null}

        {resultHistory.length > 1 ? (
          <div style={{ padding: "8px 24px" }}>
            <Text size="small" weight="plus" className="mb-2">
              Recent match runs
            </Text>
            <ul style={{ fontSize: 12, display: "flex", flexDirection: "column", gap: 2 }}>
              {resultHistory.map((run, index) => (
                <li key={`${run.statementId}-${index}`}>
                  {run.statementName}: {run.matched.length} matched, {run.unmatched.length} unmatched,{" "}
                  {run.alreadyMatchedLineIds.length} already matched
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {/* Filters */}
        <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center", padding: "12px 24px" }}>
          {(
            [
              ["all", "All"],
              ["draft", "Draft"],
              ["posted", "Posted"],
            ] as Array<[string, string]>
          ).map(([value, label]) => (
            <Button
              key={value}
              size="small"
              variant={stateFilter === value ? "primary" : "secondary"}
              onClick={() => setStateFilter(value)}
            >
              {label}
            </Button>
          ))}
          <Input
            className="w-56"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search name, date or id"
          />
          <Button
            size="small"
            variant="secondary"
            disabled={draftSelected.length === 0 || busyId !== null}
            onClick={() => setConfirmBulk(true)}
          >
            Match selected drafts ({draftSelected.length})
          </Button>
          {draftIds.length > 0 ? (
            <Button
              size="small"
              variant="transparent"
              onClick={() =>
                setSelectedIds((current) =>
                  current.size === draftIds.length ? new Set() : new Set(draftIds),
                )
              }
            >
              {selectedIds.size === draftIds.length ? "Clear selection" : "Select all drafts"}
            </Button>
          ) : null}
        </div>

        {statements.isPending ? (
          <Text size="small" className="px-6 py-8 text-ui-fg-subtle">
            Loading bank statements...
          </Text>
        ) : statements.isError ? (
          <div className="flex items-center gap-3 px-6 py-6">
            <Text size="small" className="text-ui-fg-error">
              Could not load bank statements: {(statements.error as Error).message}
            </Text>
            <Button size="small" variant="secondary" onClick={() => statements.refetch()}>
              Retry
            </Button>
          </div>
        ) : filtered.length === 0 ? (
          <div className="px-6 py-8">
            <Text size="small" className="text-ui-fg-subtle">
              {allStatements.length === 0
                ? `No bank statements for company ${companyId}. Upload a CSV/MT940 above to get started.`
                : "No statements match the current filter."}
            </Text>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <Table.Header>
                <Table.Row>
                  <Table.HeaderCell />
                  <Table.HeaderCell>Statement</Table.HeaderCell>
                  <Table.HeaderCell>Date</Table.HeaderCell>
                  <Table.HeaderCell>Status</Table.HeaderCell>
                  <Table.HeaderCell>Matched</Table.HeaderCell>
                  <Table.HeaderCell className="text-right">Total</Table.HeaderCell>
                  <Table.HeaderCell />
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {filtered.map((statement) => {
                  const unmatched = statement.lines.filter((line) => !line.matched).length;
                  return (
                    <Table.Row
                      key={statement.id}
                      style={{
                        cursor: "pointer",
                        background: expandedId === statement.id ? "#f8fafc" : undefined,
                      }}
                      onClick={() =>
                        setExpandedId(expandedId === statement.id ? null : statement.id)
                      }
                    >
                      <Table.Cell onClick={(event) => event.stopPropagation()}>
                        {statement.state === "draft" ? (
                          <Checkbox
                            checked={selectedIds.has(statement.id)}
                            onCheckedChange={(checked) =>
                              setSelectedIds((current) => {
                                const next = new Set(current);
                                if (checked === true) next.add(statement.id);
                                else next.delete(statement.id);
                                return next;
                              })
                            }
                            aria-label={`Select statement ${statement.name}`}
                          />
                        ) : null}
                      </Table.Cell>
                      <Table.Cell>
                        <Text weight="plus">{statement.name}</Text>
                        <Text size="xsmall" className="text-ui-fg-subtle">
                          #{statement.id} · {statement.lineCount} line(s)
                          {unmatched ? ` · ${unmatched} unmatched` : ""}
                        </Text>
                      </Table.Cell>
                      <Table.Cell>{statement.date || "-"}</Table.Cell>
                      <Table.Cell>
                        <StatusPill status={statement.state} />
                      </Table.Cell>
                      <Table.Cell>
                        <Text size="small">
                          {statement.matchedCount}/{statement.lineCount} matched
                        </Text>
                        <div style={{ marginTop: 4, width: 110, height: 6, background: "#e5e7eb", borderRadius: 3 }}>
                          <div
                            style={{
                              width: `${statement.lineCount ? Math.round((statement.matchedCount / statement.lineCount) * 100) : 0}%`,
                              height: 6,
                              background: statement.matchedCount === statement.lineCount ? "#16a34a" : "#f59e0b",
                              borderRadius: 3,
                            }}
                          />
                        </div>
                      </Table.Cell>
                      <Table.Cell className="text-right">{moneyText(statement.totalAmount)}</Table.Cell>
                      <Table.Cell onClick={(event) => event.stopPropagation()}>
                        <Button
                          size="small"
                          variant="secondary"
                          disabled={statement.state !== "draft" || busyId !== null}
                          onClick={() => void runMatch(statement)}
                        >
                          {busyId === statement.id ? "Matching..." : "Match invoices"}
                        </Button>
                      </Table.Cell>
                    </Table.Row>
                  );
                })}
              </Table.Body>
            </Table>
          </div>
        )}

        {expanded ? (
          <div style={{ borderTop: "1px solid #e5e7eb", paddingBottom: 12 }}>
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
                {expanded.name}
              </Text>
              <StatusPill status={expanded.state} />
              <StatusBadge color="grey">#{expanded.id}</StatusBadge>
              <Button size="small" variant="transparent" onClick={() => setExpandedId(null)}>
                Close detail
              </Button>
            </div>
            <DetailGrid>
              <DetailItem label="Date">{expanded.date || "-"}</DetailItem>
              <DetailItem label="Total">{moneyText(expanded.totalAmount)}</DetailItem>
              <DetailItem label="Lines">{expanded.lineCount}</DetailItem>
              <DetailItem label="Matched">{expanded.matchedCount}</DetailItem>
            </DetailGrid>
            {expanded.lines.length === 0 ? (
              <div style={{ padding: "0 24px 8px" }}>
                <Text size="small" className="text-ui-fg-subtle">
                  No lines returned for this statement.
                </Text>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <Table.Header>
                    <Table.Row>
                      <Table.HeaderCell>Line</Table.HeaderCell>
                      <Table.HeaderCell>Date</Table.HeaderCell>
                      <Table.HeaderCell>Description</Table.HeaderCell>
                      <Table.HeaderCell>Party / account</Table.HeaderCell>
                      <Table.HeaderCell className="text-right">Amount</Table.HeaderCell>
                      <Table.HeaderCell>Match status</Table.HeaderCell>
                      <Table.HeaderCell>Matched to</Table.HeaderCell>
                    </Table.Row>
                  </Table.Header>
                  <Table.Body>
                    {expanded.lines.map((line) => (
                      <Table.Row key={line.id}>
                        <Table.Cell>{line.number ?? `#${line.id}`}</Table.Cell>
                        <Table.Cell>{line.date || "-"}</Table.Cell>
                        <Table.Cell>{line.description}</Table.Cell>
                        <Table.Cell>
                          {line.partyName || "-"}
                          <Text size="xsmall" className="text-ui-fg-subtle">
                            {line.accountCode || "-"}
                          </Text>
                        </Table.Cell>
                        <Table.Cell className="text-right">{moneyText(line.amount)}</Table.Cell>
                        <Table.Cell>
                          <StatusPill status={line.matched ? "matched" : "pending"} />
                        </Table.Cell>
                        <Table.Cell>{line.relatedTo ?? "-"}</Table.Cell>
                      </Table.Row>
                    ))}
                  </Table.Body>
                </Table>
              </div>
            )}
          </div>
        ) : null}
      </Container>

      <ConfirmModal
        open={confirmBulk}
        title={`Match ${draftSelected.length} draft statement(s)?`}
        confirmLabel="Run exact match"
        busy={busyId !== null}
        onCancel={() => setConfirmBulk(false)}
        onConfirm={() => void runBulkMatch()}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <div>
            Statements to match:{" "}
            {draftSelected.map((statement) => `${statement.name} (#${statement.id}, ${statement.lineCount} lines)`).join("; ")}
          </div>
          <div>
            Exact company, party, account, currency and amount matches will be linked to posted
            invoices/bills; ambiguous lines stay untouched. Repeated runs skip already matched lines.
          </div>
          <div>
            Options: company id {companyId}
            {lookbackDays.trim() ? `, lookback ${lookbackDays} days` : ", default lookback"}
            {futureDays.trim() ? `, future ${futureDays} days` : ""}.
          </div>
        </div>
      </ConfirmModal>
    </SingleColumnPage>
  );
}

function moneyText(value: string): string {
  return `₹${Number(value || 0).toFixed(2)}`;
}
