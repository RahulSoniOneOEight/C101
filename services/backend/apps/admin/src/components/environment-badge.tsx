import { StatusBadge } from "@medusajs/ui";

/**
 * The panels are served from the same build in staging and production. The
 * environment is therefore a runtime fact, not a build-time one: the production
 * operator host is the only place where "Production" is correct.
 */
export function isProductionEnvironment(): boolean {
  if (typeof window !== "undefined" && window.location.hostname === "ops.gobazarbee.com") {
    return true;
  }
  const env = (import.meta.env.VITE_ENVIRONMENT as string | undefined)?.toLowerCase();
  return env === "production";
}

export function EnvironmentBadge() {
  const production = isProductionEnvironment();
  return (
    <StatusBadge color={production ? "green" : "orange"}>
      {production ? "Production" : "Staging"}
    </StatusBadge>
  );
}
