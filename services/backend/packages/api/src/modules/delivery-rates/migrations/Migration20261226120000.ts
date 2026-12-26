import { Migration } from "@medusajs/framework/mikro-orm/migrations";

/**
 * Serializes cart line creation with Product Studio variant removal.
 *
 * Removing a studio variant takes FOR UPDATE on the product_variant row in the same transaction
 * that runs its final cart/order/reservation checks and soft-deletes the variant. This trigger
 * makes every new cart line take FOR SHARE on that variant row and rejects lines for a missing or
 * soft-deleted variant. A concurrent add-to-cart therefore either commits before the removal locks
 * the row (and its line is seen by the removal's cart check) or waits for the removal and fails
 * instead of leaving a dangling cart line.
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

    // Reservations are created by add-to-cart before the cart line is inserted. Serialize active
    // reservation rows with inventory-item soft deletion the same way, so a reservation committed
    // just before removal is visible to the inventory step's final check instead of being
    // cascade-deleted with the item.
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

    // Offer provisioning must not create or restore an active offer for a variant that has been
    // removed. Taking FOR SHARE on the variant row serializes with the removal's FOR UPDATE lock.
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

    // Inventory links must not reference a soft-deleted inventory item. Taking FOR SHARE on the
    // inventory_item row serializes link creation/restoration with the inventory step's FOR UPDATE
    // lock and deletion, so a foreign link cannot appear after the inventory transaction commits.
    this.addSql(`
      CREATE OR REPLACE FUNCTION "buildkart_offer_inventory_link_guard"()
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
        -- Consistent lock order: variant -> offer -> inventory item. Locks are taken even for
        -- soft-delete updates so link removal serializes with inventory deletion.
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
      $$;
    `);
    this.addSql(
      `DROP TRIGGER IF EXISTS "trg_offer_inventory_link_guard" ON "offer_inventory_item";`,
    );
    this.addSql(`
      CREATE TRIGGER "trg_offer_inventory_link_guard"
      BEFORE INSERT OR UPDATE OF "offer_id", "inventory_item_id", "deleted_at" ON "offer_inventory_item"
      FOR EACH ROW
      EXECUTE FUNCTION "buildkart_offer_inventory_link_guard"();
    `);
    this.addSql(`
      CREATE OR REPLACE FUNCTION "buildkart_variant_inventory_link_guard"()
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
        -- Consistent lock order: variant -> inventory item. Locks are taken even for soft-delete
        -- updates so link removal serializes with inventory deletion.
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
      $$;
    `);
    this.addSql(
      `DROP TRIGGER IF EXISTS "trg_variant_inventory_link_guard" ON "product_variant_inventory_item";`,
    );
    this.addSql(`
      CREATE TRIGGER "trg_variant_inventory_link_guard"
      BEFORE INSERT OR UPDATE OF "variant_id", "inventory_item_id", "deleted_at" ON "product_variant_inventory_item"
      FOR EACH ROW
      EXECUTE FUNCTION "buildkart_variant_inventory_link_guard"();
    `);

    // Order lines and their offer links must serialize with variant/offer removal too. A direct
    // order writer that bypasses carts takes FOR SHARE on the referenced variant (and offer) row;
    // removal holds FOR UPDATE on the variant row while it re-checks orders and soft-deletes it.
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
    this.addSql(`
      CREATE OR REPLACE FUNCTION "buildkart_order_offer_link_guard"()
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
        -- Consistent lock order: variant -> offer.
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
      $$;
    `);
    this.addSql(
      `DROP TRIGGER IF EXISTS "trg_order_offer_link_guard" ON "order_order_line_item_offer_offer";`,
    );
    this.addSql(`
      CREATE TRIGGER "trg_order_offer_link_guard"
      BEFORE INSERT OR UPDATE OF "offer_id", "deleted_at" ON "order_order_line_item_offer_offer"
      FOR EACH ROW
      EXECUTE FUNCTION "buildkart_order_offer_link_guard"();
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
      `DROP TRIGGER IF EXISTS "trg_offer_inventory_link_guard" ON "offer_inventory_item";`,
    );
    this.addSql(
      `DROP FUNCTION IF EXISTS "buildkart_offer_inventory_link_guard"();`,
    );
    this.addSql(
      `DROP TRIGGER IF EXISTS "trg_variant_inventory_link_guard" ON "product_variant_inventory_item";`,
    );
    this.addSql(
      `DROP FUNCTION IF EXISTS "buildkart_variant_inventory_link_guard"();`,
    );
    this.addSql(
      `DROP TRIGGER IF EXISTS "trg_order_line_item_variant_guard" ON "order_line_item";`,
    );
    this.addSql(
      `DROP FUNCTION IF EXISTS "buildkart_order_line_item_variant_guard"();`,
    );
    this.addSql(
      `DROP TRIGGER IF EXISTS "trg_order_offer_link_guard" ON "order_order_line_item_offer_offer";`,
    );
    this.addSql(
      `DROP FUNCTION IF EXISTS "buildkart_order_offer_link_guard"();`,
    );
  }
}
