import { Component, StrictMode, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import "@mercurjs/admin/index.css";
import "./styles/orders-responsive.css";
import App from "@mercurjs/admin";
import OpsSearch from "./components/ops-search";

/**
 * A failed boot currently leaves an empty #root: the operator sees a white page with
 * no message and no way forward. Render the failure instead, with the reason and a
 * reload, so a transient failure is recoverable and a persistent one is diagnosable.
 */
function BootFailure({ message }: { message: string }) {
  return (
    <div
      style={{
        fontFamily: "system-ui, -apple-system, Segoe UI, sans-serif",
        margin: "0 auto",
        maxWidth: 720,
        padding: 32,
      }}
    >
      <h1 style={{ fontSize: 20, margin: "0 0 8px" }}>The console could not start</h1>
      <p style={{ color: "#52525b", margin: "0 0 16px" }}>
        Nothing was lost. Reload to try again. If this keeps happening, send this
        message to support.
      </p>
      <pre
        style={{
          background: "#f4f4f5",
          borderRadius: 8,
          fontSize: 12,
          margin: 0,
          padding: 12,
          whiteSpace: "pre-wrap",
          wordBreak: "break-word",
        }}
      >
        {message}
      </pre>
      <button
        type="button"
        onClick={() => window.location.reload()}
        style={{
          background: "#fff",
          border: "1px solid #d4d4d8",
          borderRadius: 8,
          cursor: "pointer",
          marginTop: 16,
          padding: "8px 16px",
        }}
      >
        Reload console
      </button>
    </div>
  );
}

type BootState = { message: string | null };

class BootBoundary extends Component<{ children: ReactNode }, BootState> {
  state: BootState = { message: null };

  static getDerivedStateFromError(error: unknown): BootState {
    return {
      message:
        error instanceof Error ? `${error.name}: ${error.message}` : String(error),
    };
  }

  componentDidCatch(error: unknown) {
    console.error("[admin] boot failed", error);
  }

  render() {
    if (this.state.message) return <BootFailure message={this.state.message} />;
    return this.props.children;
  }
}

// A rejected lazy route or boot query does not reach the render boundary; log it so it
// shows up in the browser console and in the user's report.
window.addEventListener("unhandledrejection", (event) => {
  console.error("[admin] unhandled rejection", event.reason);
});

// Logout clears the Mercur and ops sessions, then the console navigates to its own login
// route. That route is meaningless here: the ops TOTP page is the only way back in. Send the
// browser there directly, so logout always ends at the sign-in screen.
const originalFetch = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const response = await originalFetch(input, init);
  const url =
    typeof input === "string"
      ? input
      : input instanceof URL
        ? input.href
        : input.url;
  const method = (
    init?.method ?? (input instanceof Request ? input.method : "GET")
  ).toUpperCase();
  if (response.ok && method === "DELETE" && url.includes("/auth/session")) {
    // /ops/logout revokes the operator session in Redis before it redirects to the sign-in page.
    // Going straight to /ops/login raced that revoke: the login handler sees a still-valid session
    // and sends the browser back to /dashboard, so logout looks like it did nothing.
    window.location.assign("/ops/logout");
  }
  return response;
};

const rootElement = document.getElementById("root");

if (rootElement) {
  createRoot(rootElement).render(
    <StrictMode>
      <BootBoundary>
        <App />
        <OpsSearch />
      </BootBoundary>
    </StrictMode>,
  );
}
