import { Button, Container, Heading, Text } from "@medusajs/ui";
import { defineWidgetConfig } from "@mercurjs/dashboard-sdk";
import { useEffect, useState } from "react";

/**
 * Getting-started card on the Orders list.
 *
 * "/" redirects straight to Orders, so Orders is the first screen a new operator sees — the home
 * page is not a place anything can be placed. Without a starting point the console opens on an
 * empty table with no hint that products need a seller, that COD needs rules, or that access is
 * granted somewhere else entirely.
 *
 * The card is a checklist of the four things that actually block a first order, each linking to the
 * page that does it. It is dismissed per browser, because it is guidance and not a status report.
 *
 * Every link is a plain anchor, not a router Link: the staff directory is served by a different app
 * on the same origin, and client-side navigation to it would land on this console's 404 page.
 */

const DISMISSED_KEY = "bz.ops.getting-started.dismissed";

const steps = [
  {
    title: "Add products",
    detail:
      "Catalogue what you sell. Each product needs a seller and a price before checkout accepts it.",
    href: "/dashboard/products",
    action: "Open catalog",
  },
  {
    title: "Attach sellers",
    detail:
      "A product with no seller cannot be ordered. Sellers carry the offer, the stock and the payout.",
    href: "/dashboard/stores",
    action: "Open sellers",
  },
  {
    title: "Set COD rules",
    detail: "Cash on delivery is the live payment method. Set the collection and settlement terms here.",
    href: "/dashboard/cod",
    action: "Open COD",
  },
  {
    title: "Give the next operator access",
    detail: "Console logins and operator access are separate. Invite from the staff directory.",
    href: "/ops/staff",
    action: "Open staff",
  },
];

function GettingStartedWidget() {
  const [dismissed, setDismissed] = useState(true);

  useEffect(() => {
    try {
      setDismissed(window.localStorage.getItem(DISMISSED_KEY) === "1");
    } catch {
      setDismissed(false);
    }
  }, []);

  if (dismissed) return null;

  return (
    <Container className="flex flex-col gap-3 p-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <Heading level="h2">Getting started</Heading>
          <Text size="small" className="text-ui-fg-subtle">
            Four things have to be true before the first order can be placed. Each opens the page
            that sets it.
          </Text>
        </div>
        <Button
          size="small"
          variant="transparent"
          className="self-start"
          onClick={() => {
            try {
              window.localStorage.setItem(DISMISSED_KEY, "1");
            } catch {
              /* private-mode storage failures must not break the page */
            }
            setDismissed(true);
          }}
        >
          Dismiss
        </Button>
      </div>
      <div className="grid gap-2 md:grid-cols-2">
        {steps.map((step) => (
          <div key={step.title} className="rounded-md border border-ui-border-base p-3">
            <Text size="small" weight="plus">
              {step.title}
            </Text>
            <Text size="small" className="mt-1 text-ui-fg-subtle">
              {step.detail}
            </Text>
            <Button size="small" variant="secondary" className="mt-2" asChild>
              <a href={step.href}>{step.action}</a>
            </Button>
          </div>
        ))}
      </div>
    </Container>
  );
}

export const config = defineWidgetConfig({
  zone: "orders.list.before",
});

export default GettingStartedWidget;
