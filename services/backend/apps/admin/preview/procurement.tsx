import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import "@mercurjs/admin/index.css";
import ProcurementPage from "../src/routes/procurement/page";

const purchase = (overrides: Record<string, unknown>) => ({
  id: 10,
  number: "9",
  reference: "QC-ADMIN-PO-ISO-3",
  partyId: 19,
  partyName: "QC Supplier",
  state: "processing",
  shipmentState: "received",
  invoiceState: "awaiting payment",
  purchaseDate: "2026-12-09",
  totalAmount: "37.50",
  currencyId: 1,
  lines: [
    {
      id: 10,
      productId: 3,
      sku: "QC-TRADING-AVG",
      productName: "QC Trading Average Product",
      quantity: "3",
      unit: "Unit",
      unitPrice: "12.50",
      amount: "37.50",
    },
  ],
  moves: [{ id: 53, state: "done", quantity: "3" }],
  invoices: [
    {
      id: 15,
      number: "BBT-BILL-000004",
      state: "posted",
      invoiceDate: "2026-12-09",
      amountToPay: "37.50",
      totalAmount: "37.50",
    },
  ],
  ...overrides,
});

const purchases = [
  purchase({}),
  purchase({
    id: 8,
    number: "7",
    reference: "QC-ADMIN-PO-DEMO-1",
    invoiceState: "paid",
    invoices: [
      {
        id: 13,
        number: "BBT-BILL-000003",
        state: "paid",
        invoiceDate: "2026-12-09",
        amountToPay: "0",
        totalAmount: "37.50",
      },
    ],
  }),
  purchase({
    id: 11,
    number: "10",
    reference: "QC-ADMIN-PO-DRAFT-1",
    state: "processing",
    shipmentState: "waiting",
    invoiceState: "pending",
    moves: [{ id: 54, state: "draft", quantity: "3" }],
    invoices: [
      {
        id: 16,
        number: null,
        state: "draft",
        invoiceDate: "",
        amountToPay: "0",
        totalAmount: "37.50",
      },
    ],
  }),
];

const originalFetch = window.fetch.bind(window);
window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url =
    typeof input === "string"
      ? input
      : input instanceof URL
        ? input.href
        : input.url;
  if (url.includes("/admin/buildkart/procurement/purchases")) {
    return new Response(JSON.stringify({ purchases }), {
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
        Render QC · mocked authenticated procurement · supplier bill payment
      </div>
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={["/procurement"]}>
          <ProcurementPage />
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
