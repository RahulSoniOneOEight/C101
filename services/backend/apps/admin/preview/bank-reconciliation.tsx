import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import "@mercurjs/admin/index.css";
import BankReconciliationPage from "../src/routes/bank-reconciliation/page";

const data = {
  companyName: "BazarBee Trading",
  asOf: "2026-12-31",
  accounts: [
    {
      accountId: 50,
      code: "1320",
      name: "Bank - Current Account",
      glBalanceMinor: -20000,
      statementGlMinor: -10000,
      directGlMinor: -10000,
      postedStatementMinor: -10000,
      draftStatementMinor: 5000,
      differenceMinor: -10000,
      unmatchedPostedLineCount: 2,
      unmatchedPostedMinor: 0,
      draftLineCount: 1,
      status: "explained",
    },
  ],
  statements: [
    {
      id: 1,
      name: "QC Bank Statement 2026-12",
      state: "posted",
      date: "2026-12-12",
      totalMinor: 10000,
      glMovementMinor: 0,
      differenceMinor: 10000,
      lineCount: 1,
      matchedCount: 0,
      unmatchedCount: 1,
      toReconcile: true,
    },
    {
      id: 2,
      name: "QC Bank Match 2026-12-10",
      state: "posted",
      date: "2026-12-10",
      totalMinor: -10000,
      glMovementMinor: -10000,
      differenceMinor: 0,
      lineCount: 1,
      matchedCount: 1,
      unmatchedCount: 0,
      toReconcile: true,
    },
    {
      id: 3,
      name: "QC CSV import 2026-12-09",
      state: "posted",
      date: "2026-12-09",
      totalMinor: -10000,
      glMovementMinor: 0,
      differenceMinor: -10000,
      lineCount: 1,
      matchedCount: 0,
      unmatchedCount: 1,
      toReconcile: false,
    },
    {
      id: 4,
      name: "QC MT940 import 2026-12-10",
      state: "draft",
      date: "2026-12-10",
      totalMinor: 5000,
      glMovementMinor: 0,
      differenceMinor: 5000,
      lineCount: 1,
      matchedCount: 0,
      unmatchedCount: 1,
      toReconcile: false,
    },
  ],
  glMinor: -20000,
  postedStatementMinor: -10000,
  draftStatementMinor: 5000,
  differenceMinor: -10000,
  directGlMinor: -10000,
  unmatchedPostedLineCount: 2,
  unmatchedPostedMinor: 0,
  reconciled: false,
  explained: true,
};

const originalFetch = window.fetch.bind(window);
window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url =
    typeof input === "string"
      ? input
      : input instanceof URL
        ? input.href
        : input.url;
  if (url.includes("/finance/reconciliation/bank")) {
    return new Response(JSON.stringify(data), {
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
  return (
    <div style={{ minHeight: "100vh", background: "#f6f6f7", padding: 24 }}>
      <div
        style={{
          marginBottom: 12,
          font: "500 12px/1.4 ui-sans-serif, system-ui, sans-serif",
          color: "#4b5563",
        }}
      >
        Render QC · mocked authenticated bank reconciliation · GL vs statements
      </div>
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={["/bank-reconciliation"]}>
          <BankReconciliationPage />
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
