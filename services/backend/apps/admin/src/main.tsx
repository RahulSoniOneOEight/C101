import { Component, StrictMode, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import "@mercurjs/admin/index.css";
import "./styles/orders-responsive.css";
import "./styles/category-admin.css";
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

// The HTML shell watches for failures that occur before this module can execute.
document.documentElement.dataset.consoleBoot = "started";

// Logout must revoke the ops session even if the Mercur session has expired. Do not resolve the
// Mercur mutation after scheduling the full-page redirect: its success handler would otherwise
// push the SPA to /dashboard/login and race (or cancel) the /ops/logout navigation.
const originalFetch = window.fetch.bind(window);
window.fetch = (input, init) => {
  const url =
    typeof input === "string"
      ? input
      : input instanceof URL
        ? input.href
        : input.url;
  const method = (
    init?.method ?? (input instanceof Request ? input.method : "GET")
  ).toUpperCase();
  const target = new URL(url, window.location.href);
  const isLogout =
    method === "DELETE" &&
    target.origin === window.location.origin &&
    target.pathname === "/auth/session";
  if (!isLogout) return originalFetch(input, init);
  return (async () => {
    let timer: number | undefined;
    try {
      // Even a hung/failed Mercur DELETE must not strand an operator on the dashboard.
      await Promise.race([
        originalFetch(input, init).then(() => {}, () => {}),
        new Promise<void>((resolve) => {
          timer = window.setTimeout(resolve, 8000);
        }),
      ]);
    } catch {
      // /ops/logout still revokes the operator session and clears both cookies.
    } finally {
      if (timer !== undefined) window.clearTimeout(timer);
      window.location.replace("/ops/logout");
    }
    // Keep Mercur's SPA onSuccess navigation from replacing the pending full-page sign-out.
    return new Promise<Response>(() => {});
  })();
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
