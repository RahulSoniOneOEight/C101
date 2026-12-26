import type { ExecArgs } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";

const REQUIRED_TRIGGERS = [
  "trg_cart_line_item_variant_guard",
  "trg_reservation_item_inventory_guard",
  "trg_offer_variant_guard",
  "trg_order_line_item_variant_guard",
  "trg_offer_inventory_link_guard",
  "trg_variant_inventory_link_guard",
  "trg_order_offer_link_guard",
];

type PgConnection = {
  raw: (
    sql: string,
    bindings?: unknown[],
  ) => Promise<{ rows?: Array<Record<string, unknown>> }>;
};

/**
 * Deployment guard: Medusa's db:migrate ignores a failing db:migrate:scripts child process.
 * Fail predeploy unless all Product Studio concurrency triggers are installed and enabled.
 */
export default async function verifyProductStudioTriggers({
  container,
}: ExecArgs): Promise<void> {
  const pg = container.resolve(
    ContainerRegistrationKeys.PG_CONNECTION,
  ) as PgConnection;
  const result = await pg.raw(
    `SELECT tg.tgname, tg.tgenabled
       FROM pg_trigger tg
       JOIN pg_class c ON c.oid = tg.tgrelid
      WHERE NOT tg.tgisinternal
        AND tg.tgname = ANY(?::text[])`,
    [REQUIRED_TRIGGERS],
  );
  const enabled = new Set(
    (result?.rows ?? [])
      .filter((row) => String(row.tgenabled ?? "") === "O")
      .map((row) => String(row.tgname ?? "")),
  );
  const missing = REQUIRED_TRIGGERS.filter((name) => !enabled.has(name));
  if (missing.length > 0) {
    throw new Error(
      `Product Studio concurrency triggers missing or disabled: ${missing.join(", ")}`,
    );
  }
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
  logger.info(
    `Product Studio concurrency triggers verified: ${REQUIRED_TRIGGERS.length}/${REQUIRED_TRIGGERS.length} enabled.`,
  );
}
