import { useEffect, useRef, useState } from "react";

declare const __BACKEND_URL__: string;

const backend = __BACKEND_URL__.replace(/\/$/, "");

/**
 * ⌘K that finds records.
 *
 * The console's own palette lists pages, so typing an order number there does nothing useful. This
 * mounts beside the app, takes the shortcut before the shell's palette sees it, and searches orders,
 * products and customers through the admin API.
 *
 * Navigation uses a full page load rather than the router: this component lives outside the app's
 * router, and a record link is not worth pulling the router context up through the shell for.
 *
 * Layout comes from `styles/orders-responsive.css` (.ops-search-*), not utility classes: the shared
 * stylesheet only contains the utilities the packed UI library already uses, so an unusual one is
 * silently missing and the overlay would not dim or centre.
 */

type OrderHit = {
  id: string;
  display_id: number | string | null;
  email: string | null;
  total: number | null;
  currency_code: string;
  status: string | null;
};
type ProductHit = { id: string; title: string | null; handle: string | null };
type CustomerHit = { id: string; email: string | null; name: string | null };

type Results = {
  query: string;
  orders: OrderHit[];
  products: ProductHit[];
  customers: CustomerHit[];
};

const empty: Results = { query: "", orders: [], products: [], customers: [] };

const money = (amount: number | null, currency: string) =>
  amount === null
    ? ""
    : new Intl.NumberFormat("en-IN", {
        style: "currency",
        currency: (currency || "inr").toUpperCase(),
        maximumFractionDigits: 0,
      }).format(amount);

function go(href: string) {
  window.location.assign(href);
}

function Row({
  label,
  detail,
  onClick,
}: {
  label: string;
  detail?: string | null;
  onClick: () => void;
}) {
  return (
    <button type="button" onClick={onClick} className="ops-search-row">
      <span className="ops-search-row-label">{label}</span>
      {detail ? <span className="ops-search-row-detail">{detail}</span> : null}
    </button>
  );
}

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="ops-search-group-label">{title}</div>
      {children}
    </div>
  );
}

export default function OpsSearch() {
  const [open, setOpen] = useState(false);
  const [term, setTerm] = useState("");
  const [results, setResults] = useState<Results>(empty);
  const [loading, setLoading] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        // Capture phase: the shell's own palette listens for the same chord, and it would open on
        // top of this one. Taking the event here is the whole point.
        event.preventDefault();
        event.stopPropagation();
        setOpen((current) => !current);
      }
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, []);

  useEffect(() => {
    if (open) {
      const timer = window.setTimeout(() => inputRef.current?.focus(), 30);
      return () => window.clearTimeout(timer);
    }
    setTerm("");
    setResults(empty);
  }, [open]);

  useEffect(() => {
    const q = term.trim();
    if (q.length < 2) {
      setResults(empty);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch(
          `${backend}/admin/buildkart/search?q=${encodeURIComponent(q)}`,
          { credentials: "include" },
        );
        const body = (await response.json()) as Results;
        if (!cancelled) setResults(body);
      } catch {
        if (!cancelled) setResults(empty);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [term]);

  if (!open) return null;

  const total =
    results.orders.length + results.products.length + results.customers.length;

  return (
    <div className="ops-search-overlay" onClick={() => setOpen(false)} role="presentation">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Search records"
        className="ops-search-dialog"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="ops-search-header">
          <input
            ref={inputRef}
            value={term}
            onChange={(event) => setTerm(event.target.value)}
            placeholder="Search orders, products and customers"
            className="ops-search-input"
            aria-label="Search records"
          />
        </div>
        <div className="ops-search-body">
          {term.trim().length < 2 ? (
            <p className="ops-search-note">
              Type at least two characters — an order number, a customer email or a product name.
            </p>
          ) : loading && total === 0 ? (
            <p className="ops-search-note">Searching…</p>
          ) : total === 0 ? (
            <p className="ops-search-note">
              Nothing matches “{term.trim()}”. Orders are matched on number and email, products on
              title and handle, customers on email and name.
            </p>
          ) : (
            <>
              {results.orders.length > 0 ? (
                <Group title="Orders">
                  {results.orders.map((order) => (
                    <Row
                      key={order.id}
                      label={`#${order.display_id ?? order.id}${
                        order.email ? ` · ${order.email}` : ""
                      }`}
                      detail={money(order.total, order.currency_code)}
                      onClick={() => go(`/dashboard/orders/${order.id}`)}
                    />
                  ))}
                </Group>
              ) : null}
              {results.products.length > 0 ? (
                <Group title="Products">
                  {results.products.map((product) => (
                    <Row
                      key={product.id}
                      label={product.title ?? product.id}
                      detail={product.handle}
                      onClick={() => go(`/dashboard/products/${product.id}`)}
                    />
                  ))}
                </Group>
              ) : null}
              {results.customers.length > 0 ? (
                <Group title="Customers">
                  {results.customers.map((customer) => (
                    <Row
                      key={customer.id}
                      label={customer.name ?? customer.email ?? customer.id}
                      detail={customer.email}
                      onClick={() => go(`/dashboard/customers/${customer.id}`)}
                    />
                  ))}
                </Group>
              ) : null}
            </>
          )}
        </div>
        <div className="ops-search-footer">
          <span>Esc to close</span>
          <span>
            {loading ? "Searching…" : total > 0 ? `${total} result${total === 1 ? "" : "s"}` : ""}
          </span>
        </div>
      </div>
    </div>
  );
}
