import { StrictMode, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import "@mercurjs/admin/index.css";
import BankStatementsPage from "../src/routes/bank-statements/page";

const companyId = 2;

const statements = [
  {
    id: 3,
    name: "QC Bank Statement 2026-12-15",
    state: "draft",
    date: "2026-12-15",
    totalAmount: "-250.00",
    lineCount: 2,
    matchedCount: 1,
    lines: [
      {
        id: 3,
        number: "1",
        date: "2026-12-15",
        amount: "-100.00",
        description: "Supplier bill BBT-BILL-000002 payment",
        partyName: "QC Supplier",
        accountCode: "2000",
        matched: true,
        relatedTo: "account.invoice,6",
      },
      {
        id: 4,
        number: "2",
        date: "2026-12-15",
        amount: "-150.00",
        description: "Supplier bill BBT-BILL-000004 payment",
        partyName: "QC Supplier",
        accountCode: "2000",
        matched: false,
        relatedTo: null,
      },
    ],
  },
  {
    id: 2,
    name: "QC Bank Match 2026-12-10",
    state: "posted",
    date: "2026-12-10",
    totalAmount: "-100.00",
    lineCount: 1,
    matchedCount: 1,
    lines: [
      {
        id: 2,
        number: "1",
        date: "2026-12-10",
        amount: "-100.00",
        description: "Supplier bill BBT-BILL-000002 payment",
        partyName: "QC Supplier",
        accountCode: "2000",
        matched: true,
        relatedTo: "account.invoice,6",
      },
    ],
  },
  {
    id: 1,
    name: "QC Bank Statement 2026-12",
    state: "posted",
    date: "2026-12-12",
    totalAmount: "100.00",
    lineCount: 1,
    matchedCount: 0,
    lines: [
      {
        id: 1,
        number: "1",
        date: "2026-12-12",
        amount: "100.00",
        description: "Supplier payment bank debit",
        partyName: "QC Supplier",
        accountCode: "1320",
        matched: false,
        relatedTo: null,
      },
    ],
  },
];

const matchResult = {
  statementId: 3,
  statementName: "QC Bank Statement 2026-12-15",
  matched: [
    {
      lineId: 4,
      lineNumber: "2",
      amount: "-150.00",
      invoiceNumber: "BBT-BILL-000004",
      reason: "exact_amount",
    },
  ],
  unmatched: [],
  alreadyMatchedLineIds: [3],
};

const currentStatements = structuredClone(statements);

const originalFetch = window.fetch.bind(window);
window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (url.includes("/bank-statements?") && (!init?.method || init.method === "GET")) {
    return new Response(JSON.stringify({ statements: currentStatements }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }
  if (/\/bank-statements\/\d+\/match$/.test(url)) {
    const draft = currentStatements.find(statement => statement.id === 3);
    if (draft) {
      draft.matchedCount = draft.lineCount;
      for (const line of draft.lines) line.matched = true;
    }
    return new Response(JSON.stringify(matchResult), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }
  return originalFetch(input, init);
};

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
});

function Preview() {
  useEffect(() => {
    if (!new URLSearchParams(window.location.search).has("autoMatch")) return;
    const timer = window.setTimeout(() => {
      const button = Array.from(document.querySelectorAll("button")).find(
        candidate =>
          candidate.textContent?.includes("Match invoices") && !candidate.disabled,
      );
      button?.click();
    }, 800);
    return () => window.clearTimeout(timer);
  }, []);

  return (
    <div style={{ minHeight: "100vh", background: "#f6f6f7", padding: 24 }}>
      <div
        style={{
          marginBottom: 12,
          font: "500 12px/1.4 ui-sans-serif, system-ui, sans-serif",
          color: "#4b5563",
        }}
      >
        Render QC · mocked authenticated finance response · company {companyId}
      </div>
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={["/bank-statements"]}>
          <BankStatementsPage />
        </MemoryRouter>
      </QueryClientProvider>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Preview />
  </StrictMode>,
);
