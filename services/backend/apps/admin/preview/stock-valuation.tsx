import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import "@mercurjs/admin/index.css";
import StockValuationPage from "../src/routes/stock-valuation/page";

const data = {
  companyName: "BazarBee Trading",
  asOf: "2026-12-31",
  products: [
    {
      productId: 10,
      sku: "QC-AVG-1",
      name: "QC Average Product 1",
      quantity: 5,
      valueMinor: 7500,
      averageCostMinor: 1500,
      locations: [
        { locationId: 1, locationName: "Input Zone", quantity: 5, valueMinor: 7500 },
      ],
    },
    {
      productId: 3,
      sku: "QC-TRADING-AVG",
      name: "QC Trading Average Product",
      quantity: 27,
      valueMinor: 31500,
      averageCostMinor: 1167,
      locations: [
        { locationId: 1, locationName: "Input Zone", quantity: 27, valueMinor: 31500 },
      ],
    },
    {
      productId: 5,
      sku: "QC-FIFO-2",
      name: "QC FIFO Product 2",
      quantity: 5,
      valueMinor: 0,
      averageCostMinor: 0,
      locations: [
        { locationId: 1, locationName: "Input Zone", quantity: 5, valueMinor: 0 },
      ],
    },
  ],
  totalQuantity: 76,
  totalValueMinor: 103500,
  glInventoryMinor: 103500,
  unallocatedGlMinor: 0,
  differenceMinor: 0,
  tied: true,
  costLayerValueMinor: 109502,
  costLayerDifferenceMinor: 6002,
};

const originalFetch = window.fetch.bind(window);
window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url =
    typeof input === "string"
      ? input
      : input instanceof URL
        ? input.href
        : input.url;
  if (url.includes("/finance/reports/stock-valuation")) {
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
        Render QC · mocked authenticated stock valuation · GL tie and exports
      </div>
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={["/stock-valuation"]}>
          <StockValuationPage />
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
