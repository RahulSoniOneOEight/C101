import type { MedusaContainer } from "@medusajs/framework";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";

type PgConnection = {
  raw: (sql: string, bindings?: unknown[]) => Promise<unknown>;
  transaction?: <T>(handler: (trx: PgConnection) => Promise<T>) => Promise<T>;
};

/**
 * Installs Product Studio link-table triggers after Medusa has synchronized link tables.
 * Module migrations run before link synchronization on a fresh database, so link-table triggers
 * cannot live in Migration20261226120000.
 */
export default async function installProductStudioLinkTriggers({
  container,
}: {
  container: MedusaContainer;
}): Promise<void> {
  const pg = container.resolve(
    ContainerRegistrationKeys.PG_CONNECTION,
  ) as PgConnection;
  const statements = [
    `CREATE OR REPLACE FUNCTION "buildkart_offer_inventory_link_guard"()
      RETURNS trigger
      LANGUAGE plpgsql
      AS $$
      DECLARE
        item_deleted_at timestamptz;
        variant_deleted_at timestamptz;
        offer_deleted_at timestamptz;
        initial_variant_id text;
        locked_variant_id text;
        offer_found boolean := false;
        variant_found boolean := false;
        item_found boolean := false;
      BEGIN
        IF NEW.inventory_item_id IS NULL THEN
          RETURN NEW;
        END IF;
        SELECT o.variant_id INTO initial_variant_id
          FROM offer o WHERE o.id = NEW.offer_id;
        IF FOUND THEN
          IF initial_variant_id IS NOT NULL THEN
            SELECT pv.deleted_at INTO variant_deleted_at
              FROM product_variant pv
             WHERE pv.id = initial_variant_id
               FOR SHARE;
            variant_found := FOUND;
          END IF;
          SELECT o.deleted_at, o.variant_id INTO offer_deleted_at, locked_variant_id
            FROM offer o
           WHERE o.id = NEW.offer_id
             FOR SHARE;
          offer_found := FOUND;
        END IF;
        SELECT ii.deleted_at INTO item_deleted_at
          FROM inventory_item ii
         WHERE ii.id = NEW.inventory_item_id
           FOR SHARE;
        item_found := FOUND;
        IF NEW.deleted_at IS NOT NULL THEN
          RETURN NEW;
        END IF;
        IF NOT offer_found OR offer_deleted_at IS NOT NULL
           OR locked_variant_id IS DISTINCT FROM initial_variant_id
           OR (initial_variant_id IS NOT NULL AND (NOT variant_found OR variant_deleted_at IS NOT NULL))
           OR NOT item_found OR item_deleted_at IS NOT NULL THEN
          RAISE EXCEPTION 'Cannot link an offer to an inventory item that is no longer available'
            USING ERRCODE = 'check_violation';
        END IF;
        RETURN NEW;
      END;
      $$;`,
    `DROP TRIGGER IF EXISTS "trg_offer_inventory_link_guard" ON "offer_inventory_item";`,
    `CREATE TRIGGER "trg_offer_inventory_link_guard"
      BEFORE INSERT OR UPDATE OF "offer_id", "inventory_item_id", "deleted_at" ON "offer_inventory_item"
      FOR EACH ROW
      EXECUTE FUNCTION "buildkart_offer_inventory_link_guard"();`,
    `CREATE OR REPLACE FUNCTION "buildkart_variant_inventory_link_guard"()
      RETURNS trigger
      LANGUAGE plpgsql
      AS $$
      DECLARE
        item_deleted_at timestamptz;
        variant_deleted_at timestamptz;
        variant_found boolean := false;
        item_found boolean := false;
      BEGIN
        IF NEW.inventory_item_id IS NULL OR NEW.variant_id IS NULL THEN
          RETURN NEW;
        END IF;
        SELECT pv.deleted_at INTO variant_deleted_at
          FROM product_variant pv
         WHERE pv.id = NEW.variant_id
           FOR SHARE;
        variant_found := FOUND;
        SELECT ii.deleted_at INTO item_deleted_at
          FROM inventory_item ii
         WHERE ii.id = NEW.inventory_item_id
           FOR SHARE;
        item_found := FOUND;
        IF NEW.deleted_at IS NOT NULL THEN
          RETURN NEW;
        END IF;
        IF NOT variant_found OR variant_deleted_at IS NOT NULL
           OR NOT item_found OR item_deleted_at IS NOT NULL THEN
          RAISE EXCEPTION 'Cannot link a variant to an inventory item that is no longer available'
            USING ERRCODE = 'check_violation';
        END IF;
        RETURN NEW;
      END;
      $$;`,
    `DROP TRIGGER IF EXISTS "trg_variant_inventory_link_guard" ON "product_variant_inventory_item";`,
    `CREATE TRIGGER "trg_variant_inventory_link_guard"
      BEFORE INSERT OR UPDATE OF "variant_id", "inventory_item_id", "deleted_at" ON "product_variant_inventory_item"
      FOR EACH ROW
      EXECUTE FUNCTION "buildkart_variant_inventory_link_guard"();`,
    `CREATE OR REPLACE FUNCTION "buildkart_order_offer_link_guard"()
      RETURNS trigger
      LANGUAGE plpgsql
      AS $$
      DECLARE
        offer_deleted_at timestamptz;
        offer_variant_id text;
        locked_offer_variant_id text;
        variant_deleted_at timestamptz;
      BEGIN
        IF NEW.offer_id IS NULL OR NEW.deleted_at IS NOT NULL THEN
          RETURN NEW;
        END IF;
        SELECT o.variant_id INTO offer_variant_id
          FROM offer o WHERE o.id = NEW.offer_id;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'Cannot link an order line to an offer that is no longer available'
            USING ERRCODE = 'check_violation';
        END IF;
        IF offer_variant_id IS NOT NULL THEN
          SELECT pv.deleted_at INTO variant_deleted_at
            FROM product_variant pv
           WHERE pv.id = offer_variant_id
             FOR SHARE;
          IF NOT FOUND OR variant_deleted_at IS NOT NULL THEN
            RAISE EXCEPTION 'Cannot link an order line to an offer that is no longer available'
              USING ERRCODE = 'check_violation';
          END IF;
        END IF;
        SELECT o.deleted_at, o.variant_id INTO offer_deleted_at, locked_offer_variant_id
          FROM offer o
         WHERE o.id = NEW.offer_id
           FOR SHARE;
        IF NOT FOUND OR offer_deleted_at IS NOT NULL
           OR locked_offer_variant_id IS DISTINCT FROM offer_variant_id THEN
          RAISE EXCEPTION 'Cannot link an order line to an offer that is no longer available'
            USING ERRCODE = 'check_violation';
        END IF;
        RETURN NEW;
      END;
      $$;`,
    `DROP TRIGGER IF EXISTS "trg_order_offer_link_guard" ON "order_order_line_item_offer_offer";`,
    `CREATE TRIGGER "trg_order_offer_link_guard"
      BEFORE INSERT OR UPDATE OF "offer_id", "deleted_at" ON "order_order_line_item_offer_offer"
      FOR EACH ROW
      EXECUTE FUNCTION "buildkart_order_offer_link_guard"();`,
  ];

  const run = async (db: PgConnection) => {
    for (const statement of statements) {
      await db.raw(statement);
    }
  };
  if (typeof pg.transaction === "function") {
    await pg.transaction(run);
  } else {
    await run(pg);
  }
}
