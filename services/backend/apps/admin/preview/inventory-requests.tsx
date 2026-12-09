import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import "@mercurjs/admin/index.css";
import InventoryRequestsPage from "../src/routes/inventory-requests/page";

const requests = [
  {
    id: "invreq_qc_count_requested",
    sku: "QC-STOCK-FLOW",
    offer_id: null,
    product_id: null,
    seller_id: "qc-stock-seller",
    quantity_delta: -1,
    reason: "Shelf count: one damaged unit",
    status: "requested",
    requested_by: "qc.requester",
    requested_at: "2026-12-09T09:36:08.000Z",
    request_kind: "stock_count",
    counted_quantity: 7,
    on_hand_before: 8,
    company_name: "BazarBee India",
    location_id: 13,
    decided_by: null,
    decided_at: null,
    decision_note: null,
  },
  {
    id: "invreq_qc_count_approved",
    sku: "QC-TRADING-AVG",
    offer_id: null,
    product_id: null,
    seller_id: null,
    quantity_delta: 2,
    reason: "Quarterly Trading count",
    status: "approved",
    requested_by: "qc.warehouse",
    requested_at: "2026-12-09T08:10:00.000Z",
    request_kind: "stock_count",
    counted_quantity: 29,
    on_hand_before: 27,
    company_name: "BazarBee Trading",
    location_id: 1,
    decided_by: "qc.finance",
    decided_at: "2026-12-09T08:40:00.000Z",
    decision_note: "Recount agreed",
  },
  {
    id: "invreq_qc_adjustment",
    sku: "QC-AVG-1",
    offer_id: "offer_qc_1",
    product_id: "prod_qc_1",
    seller_id: "seller_qc_1",
    quantity_delta: -2,
    reason: "Damaged in transit",
    status: "rejected",
    requested_by: "seller_qc_1",
    requested_at: "2026-12-08T12:00:00.000Z",
    request_kind: "adjustment",
    counted_quantity: null,
    on_hand_before: null,
    company_name: null,
    location_id: null,
    decided_by: "qc.finance",
    decided_at: "2026-12-08T13:00:00.000Z",
    decision_note: "No photographic evidence",
  },
];

const originalFetch = window.fetch.bind(window);
window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url =
    typeof input === "string"
      ? input
      : input instanceof URL
        ? input.href
        : input.url;
  if (url.includes("/admin/buildkart/inventory/requests")) {
    return new Response(JSON.stringify({ items: requests }), {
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
        Render QC · mocked authenticated inventory requests · stock count approval
      </div>
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={["/inventory-requests"]}>
          <InventoryRequestsPage />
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
