import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import "@mercurjs/admin/index.css";
import ReconciliationPage from "../src/routes/reconciliation/page";

const data = {
  companyName: "BazarBee India",
  period: "2026-12",
  rows: [
    {
      sellerId: "sel_01M81RWH7P9AEFKB1R74JGS2G1",
      adminDuesMinor: 15816,
      trytonDuesMinor: 15816,
      duesDifferenceMinor: 0,
      adminReceiptsMinor: 15816,
      trytonReceiptsMinor: 15816,
      receiptsDifferenceMinor: 0,
      status: "matched",
    },
  ],
  adminDuesTotalMinor: 15816,
  trytonDuesTotalMinor: 15816,
  adminReceiptsTotalMinor: 15816,
  trytonReceiptsTotalMinor: 15816,
  unexplainedDifferenceMinor: 0,
};

const originalFetch = window.fetch.bind(window);
window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (url.includes("/finance/reconciliation/cod")) {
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
        Render QC · mocked authenticated finance response · COD dues/receipts
      </div>
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={["/reconciliation"]}>
          <ReconciliationPage />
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
