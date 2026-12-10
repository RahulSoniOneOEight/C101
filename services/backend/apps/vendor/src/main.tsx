import { Component, StrictMode, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import "@mercurjs/vendor/index.css";
import App from "@mercurjs/vendor";

/**
 * A failed seller boot currently leaves an empty #root. Render the failure instead,
 * with the reason and a reload, so a transient failure is recoverable and a
 * persistent one is diagnosable.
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
      <h1 style={{ fontSize: 20, margin: "0 0 8px" }}>The seller hub could not start</h1>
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
        Reload seller hub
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
    console.error("[vendor] boot failed", error);
  }

  render() {
    if (this.state.message) return <BootFailure message={this.state.message} />;
    return this.props.children;
  }
}

window.addEventListener("unhandledrejection", (event) => {
  console.error("[vendor] unhandled rejection", event.reason);
});

document.documentElement.dataset.consoleBoot = "started";

const rootElement = document.getElementById("root");

if (rootElement) {
  createRoot(rootElement).render(
    <StrictMode>
      <BootBoundary>
        <App />
      </BootBoundary>
    </StrictMode>,
  );
}
