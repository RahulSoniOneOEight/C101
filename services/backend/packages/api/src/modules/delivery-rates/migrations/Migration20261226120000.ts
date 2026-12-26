import { Migration } from "@medusajs/framework/mikro-orm/migrations";

/**
 * Serializes cart, reservation, offer and order-line creation with Product Studio variant
 * removal. Link-table triggers are installed by the post-link migration script
 * `20261226120000-product-studio-link-triggers.ts` because Medusa creates link tables after
 * module migrations run.
 */
export class Migration20261226120000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(`
      CREATE OR REPLACE FUNCTION "buildkart_cart_line_item_variant_guard"()
      RETURNS trigger
      LANGUAGE plpgsql
      AS $$
      DECLARE
        variant_deleted_at timestamptz;
      BEGIN
        IF NEW.variant_id IS NULL OR NEW.deleted_at IS NOT NULL THEN
          RETURN NEW;
        END IF;
        SELECT pv.deleted_at
          INTO variant_deleted_at
          FROM product_variant pv
         WHERE pv.id = NEW.variant_id
           FOR SHARE;
        IF NOT FOUND OR variant_deleted_at IS NOT NULL THEN
          RAISE EXCEPTION 'Cannot add a cart line for a variant that is no longer available'
            USING ERRCODE = 'check_violation';
        END IF;
        RETURN NEW;
      END;
      $$;
    `);
    this.addSql(
      `DROP TRIGGER IF EXISTS "trg_cart_line_item_variant_guard" ON "cart_line_item";`,
    );
    this.addSql(`
      CREATE TRIGGER "trg_cart_line_item_variant_guard"
      BEFORE INSERT OR UPDATE OF "variant_id", "deleted_at" ON "cart_line_item"
      FOR EACH ROW
      EXECUTE FUNCTION "buildkart_cart_line_item_variant_guard"();
    `);

    this.addSql(`
      CREATE OR REPLACE FUNCTION "buildkart_reservation_item_inventory_guard"()
      RETURNS trigger
      LANGUAGE plpgsql
      AS $$
      DECLARE
        item_deleted_at timestamptz;
      BEGIN
        IF NEW.inventory_item_id IS NULL OR NEW.deleted_at IS NOT NULL THEN
          RETURN NEW;
        END IF;
        SELECT ii.deleted_at
          INTO item_deleted_at
          FROM inventory_item ii
         WHERE ii.id = NEW.inventory_item_id
           FOR SHARE;
        IF NOT FOUND OR item_deleted_at IS NOT NULL THEN
          RAISE EXCEPTION 'Cannot reserve inventory for a variant that is no longer available'
            USING ERRCODE = 'check_violation';
        END IF;
        RETURN NEW;
      END;
      $$;
    `);
    this.addSql(
      `DROP TRIGGER IF EXISTS "trg_reservation_item_inventory_guard" ON "reservation_item";`,
    );
    this.addSql(`
      CREATE TRIGGER "trg_reservation_item_inventory_guard"
      BEFORE INSERT OR UPDATE OF "inventory_item_id", "quantity", "deleted_at" ON "reservation_item"
      FOR EACH ROW
      EXECUTE FUNCTION "buildkart_reservation_item_inventory_guard"();
    `);

    this.addSql(`
      CREATE OR REPLACE FUNCTION "buildkart_offer_variant_guard"()
      RETURNS trigger
      LANGUAGE plpgsql
      AS $$
      DECLARE
        variant_deleted_at timestamptz;
        variant_found boolean := false;
      BEGIN
        -- Reject moving a soft-deleted offer to another variant. This prevents a deleted
        -- offer from being reassigned and later restored onto a new parent.
        IF TG_OP = 'UPDATE' AND OLD.variant_id IS DISTINCT FROM NEW.variant_id
           AND (OLD.deleted_at IS NOT NULL OR NEW.deleted_at IS NOT NULL) THEN
          RAISE EXCEPTION 'Cannot move a deleted offer to another variant'
            USING ERRCODE = 'check_violation';
        END IF;
        IF NEW.variant_id IS NULL THEN
          RETURN NEW;
        END IF;
        IF TG_OP = 'INSERT'
           OR (TG_OP = 'UPDATE' AND OLD.variant_id IS DISTINCT FROM NEW.variant_id) THEN
          -- Lock the parent variant for every insert (including soft-deleted rows) and for active
          -- reassignment, so a later restore serializes with the variant's removal.
          SELECT pv.deleted_at
            INTO variant_deleted_at
            FROM product_variant pv
           WHERE pv.id = NEW.variant_id
             FOR SHARE;
          variant_found := FOUND;
          IF NEW.deleted_at IS NOT NULL THEN
            RETURN NEW;
          END IF;
          IF NOT variant_found OR variant_deleted_at IS NOT NULL THEN
            RAISE EXCEPTION 'Cannot create an offer for a variant that is no longer available'
              USING ERRCODE = 'check_violation';
          END IF;
          RETURN NEW;
        END IF;
        IF NEW.deleted_at IS NOT NULL THEN
          RETURN NEW;
        END IF;
        -- Same-variant update/restoration validates without locking to avoid offer-tuple ->
        -- variant lock inversion; removal locks every offer row and revalidates before deletion.
        SELECT pv.deleted_at
          INTO variant_deleted_at
          FROM product_variant pv
         WHERE pv.id = NEW.variant_id;
        IF NOT FOUND OR variant_deleted_at IS NOT NULL THEN
          RAISE EXCEPTION 'Cannot create an offer for a variant that is no longer available'
            USING ERRCODE = 'check_violation';
        END IF;
        RETURN NEW;
      END;
      $$;
    `);
    this.addSql(
      `DROP TRIGGER IF EXISTS "trg_offer_variant_guard" ON "offer";`,
    );
    this.addSql(`
      CREATE TRIGGER "trg_offer_variant_guard"
      BEFORE INSERT OR UPDATE OF "variant_id", "deleted_at" ON "offer"
      FOR EACH ROW
      EXECUTE FUNCTION "buildkart_offer_variant_guard"();
    `);

    this.addSql(`
      CREATE OR REPLACE FUNCTION "buildkart_order_line_item_variant_guard"()
      RETURNS trigger
      LANGUAGE plpgsql
      AS $$
      DECLARE
        variant_deleted_at timestamptz;
      BEGIN
        IF NEW.variant_id IS NULL OR NEW.deleted_at IS NOT NULL THEN
          RETURN NEW;
        END IF;
        SELECT pv.deleted_at
          INTO variant_deleted_at
          FROM product_variant pv
         WHERE pv.id = NEW.variant_id
           FOR SHARE;
        IF NOT FOUND OR variant_deleted_at IS NOT NULL THEN
          RAISE EXCEPTION 'Cannot add an order line for a variant that is no longer available'
            USING ERRCODE = 'check_violation';
        END IF;
        RETURN NEW;
      END;
      $$;
    `);
    this.addSql(
      `DROP TRIGGER IF EXISTS "trg_order_line_item_variant_guard" ON "order_line_item";`,
    );
    this.addSql(`
      CREATE TRIGGER "trg_order_line_item_variant_guard"
      BEFORE INSERT OR UPDATE OF "variant_id", "deleted_at" ON "order_line_item"
      FOR EACH ROW
      EXECUTE FUNCTION "buildkart_order_line_item_variant_guard"();
    `);
  }

  override async down(): Promise<void> {
    this.addSql(
      `DROP TRIGGER IF EXISTS "trg_cart_line_item_variant_guard" ON "cart_line_item";`,
    );
    this.addSql(
      `DROP FUNCTION IF EXISTS "buildkart_cart_line_item_variant_guard"();`,
    );
    this.addSql(
      `DROP TRIGGER IF EXISTS "trg_reservation_item_inventory_guard" ON "reservation_item";`,
    );
    this.addSql(
      `DROP FUNCTION IF EXISTS "buildkart_reservation_item_inventory_guard"();`,
    );
    this.addSql(
      `DROP TRIGGER IF EXISTS "trg_offer_variant_guard" ON "offer";`,
    );
    this.addSql(
      `DROP FUNCTION IF EXISTS "buildkart_offer_variant_guard"();`,
    );
    this.addSql(
      `DROP TRIGGER IF EXISTS "trg_order_line_item_variant_guard" ON "order_line_item";`,
    );
    this.addSql(
      `DROP FUNCTION IF EXISTS "buildkart_order_line_item_variant_guard"();`,
    );
    this.addSql(`
      DO $$
      BEGIN
        IF to_regclass('public.offer_inventory_item') IS NOT NULL THEN
          DROP TRIGGER IF EXISTS "trg_offer_inventory_link_guard" ON "offer_inventory_item";
        END IF;
        IF to_regclass('public.product_variant_inventory_item') IS NOT NULL THEN
          DROP TRIGGER IF EXISTS "trg_variant_inventory_link_guard" ON "product_variant_inventory_item";
        END IF;
        IF to_regclass('public.order_order_line_item_offer_offer') IS NOT NULL THEN
          DROP TRIGGER IF EXISTS "trg_order_offer_link_guard" ON "order_order_line_item_offer_offer";
        END IF;
      END
      $$;
    `);
    this.addSql(
      `DROP FUNCTION IF EXISTS "buildkart_offer_inventory_link_guard"();`,
    );
    this.addSql(
      `DROP FUNCTION IF EXISTS "buildkart_variant_inventory_link_guard"();`,
    );
    this.addSql(
      `DROP FUNCTION IF EXISTS "buildkart_order_offer_link_guard"();`,
    );
  }
}
