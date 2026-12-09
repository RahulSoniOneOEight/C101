import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import "@mercurjs/admin/index.css";
import FinancialReportsPage from "../src/routes/finance-reports/page";

const row = (
  code: string,
  name: string,
  accountClass: string,
  debitMinor: number,
  creditMinor: number,
) => ({
  code,
  name,
  class: accountClass,
  debitMinor,
  creditMinor,
  balanceMinor: debitMinor - creditMinor,
});

const data = {
  trialBalance: {
    companyName: "BazarBee India",
    period: "2026-12",
    rows: [
      row("1200", "Trade Receivables - B2C", "asset", 15816, 0),
      row("2200", "GST Output - CGST", "liability", 0, 2155),
      row("2210", "TCS Payable - GST", "liability", 0, 1691),
      row("4000", "Sales - B2C Goods", "income", 0, 11970),
    ],
    totalDebitMinor: 15816,
    totalCreditMinor: 15816,
    differenceMinor: 0,
    balanced: true,
  },
  profitLoss: {
    incomeMinor: 11970,
    expensesMinor: 0,
    netMinor: 11970,
    incomeRows: [row("4000", "Sales - B2C Goods", "income", 0, 11970)],
    expenseRows: [],
  },
  balanceSheet: {
    asOf: "2026-12-31",
    assetRows: [
      {
        code: "1320",
        name: "Bank - Current Account",
        class: "asset",
        balanceMinor: 15816,
      },
    ],
    liabilityRows: [
      {
        code: "2200",
        name: "GST Output - Commission",
        class: "liability",
        balanceMinor: 2155,
      },
      {
        code: "2210",
        name: "TCS Payable - GST",
        class: "liability",
        balanceMinor: 1691,
      },
    ],
    equityRows: [],
    priorEarningsMinor: 0,
    periodProfitMinor: 11970,
    totalAssetsMinor: 15816,
    totalLiabilitiesMinor: 3846,
    totalEquityMinor: 11970,
    differenceMinor: 0,
    balanced: true,
  },
  cashFlow: {
    openingCashMinor: 0,
    closingCashMinor: 15816,
    netChangeMinor: 15816,
    rows: [
      { category: "operating", inflowMinor: 15816, outflowMinor: 0, netMinor: 15816 },
      { category: "investing", inflowMinor: 0, outflowMinor: 0, netMinor: 0 },
      { category: "financing", inflowMinor: 0, outflowMinor: 0, netMinor: 0 },
    ],
    reconciled: true,
  },
};

const originalFetch = window.fetch.bind(window);
window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (url.includes("/finance/reports/financials")) {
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
        Render QC · mocked authenticated finance response · Trial Balance, Balance Sheet
        &amp; Cash Flow
      </div>
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={["/finance-reports"]}>
          <FinancialReportsPage />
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
