import { Container, Text } from "@medusajs/ui";
import { defineWidgetConfig } from "@mercurjs/dashboard-sdk";
import { useEffect, useState } from "react";

declare const __BACKEND_URL__: string;

/**
 * A zero global commission is a valid pilot setting, but it must never be
 * silent: prepaid orders would otherwise generate no platform revenue while
 * COD policies still show their own rate.
 */
export const config = defineWidgetConfig({
  zone: "commissions.list.before",
});

export default function CommissionZeroWarning() {
  const [zero, setZero] = useState(false);

  useEffect(() => {
    let active = true;
    fetch(
      `${__BACKEND_URL__}/admin/commission-rates?is_default=true&fields=id,type,value,is_enabled`,
      { credentials: "include" },
    )
      .then((response) => (response.ok ? response.json() : null))
      .then((body: { commission_rates?: Array<{ type?: string; value?: number | string }> } | null) => {
        if (!active) return;
        const rate = body?.commission_rates?.[0];
        setZero(!rate || (rate.type === "percentage" && Number(rate.value ?? 0) === 0));
      })
      .catch(() => {
        if (active) setZero(false);
      });
    return () => {
      active = false;
    };
  }, []);

  if (!zero) return null;

  return (
    <Container className="mb-3 border-ui-border-error">
      <Text size="small" weight="plus" className="text-ui-fg-error">
        Global commission is 0% or unset.
      </Text>
      <Text size="xsmall" className="text-ui-fg-subtle">
        Prepaid orders will earn no platform commission until a value is set. COD seller
        policies use their own rate and are not a substitute. If this is an intentional
        pilot, record the approval before going live.
      </Text>
    </Container>
  );
}
