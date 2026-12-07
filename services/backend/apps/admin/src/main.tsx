import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@mercurjs/admin/index.css";
import "./styles/orders-responsive.css";
import App from "@mercurjs/admin";
import OpsSearch from "./components/ops-search";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
    <OpsSearch />
  </StrictMode>,
);
