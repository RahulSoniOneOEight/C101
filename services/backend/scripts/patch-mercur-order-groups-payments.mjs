/**
 * The Mercur 2.3.4 order-groups list derives an order's payment status from
 * `orders.cart.payment_collection`. Orders created without a cart — draft orders converted in the
 * admin, and any flow that does not leave a cart behind — have no cart, so the projection reports
 * `not_paid` even when the payment is captured. The order detail page reads the order endpoint and
 * shows the truth, so the list and the detail disagree and finance reads the wrong one.
 *
 * This patch makes the projection fall back to the order's own payment collections when there is
 * no cart, and asks the query to fetch them. It is applied by the backend Dockerfile after
 * `bun install` and before the build; if Mercur changes the file layout it fails loudly rather than
 * shipping a silently unpatched admin.
 */
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

const candidates = [
  path.join(process.cwd(), "node_modules/@mercurjs/core/.medusa/server/src/workflows/order-group/workflows/get-order-groups-list.js"),
  path.join(process.cwd(), "apps/admin/node_modules/@mercurjs/core/.medusa/server/src/workflows/order-group/workflows/get-order-groups-list.js"),
  path.join(process.cwd(), "packages/api/node_modules/@mercurjs/core/.medusa/server/src/workflows/order-group/workflows/get-order-groups-list.js"),
];

function resolveFromPackage() {
  try {
    const pkg = require.resolve("@mercurjs/core/package.json");
    return path.join(path.dirname(pkg), ".medusa/server/src/workflows/order-group/workflows/get-order-groups-list.js");
  } catch {
    return undefined;
  }
}

const file = candidates.find((candidate) => fs.existsSync(candidate)) ?? resolveFromPackage();
if (!file || !fs.existsSync(file)) {
  console.error("[patch-mercur-order-groups] could not locate get-order-groups-list.js");
  process.exit(1);
}

let source = fs.readFileSync(file, "utf8");
let changed = 0;

const fieldsFrom = `            "orders.cart.payment_collection.refunded_amount",\n`;
const fieldsTo = `            "orders.cart.payment_collection.refunded_amount",\n            "orders.payment_collections.id",\n            "orders.payment_collections.status",\n            "orders.payment_collections.amount",\n            "orders.payment_collections.captured_amount",\n            "orders.payment_collections.refunded_amount",\n`;

const fallbackFrom = `                const cartPaymentCollection = order_.cart?.payment_collection;\n                order_.payment_collections = cartPaymentCollection\n                    ? [cartPaymentCollection]\n                    : [];`;
const fallbackTo = `                const cartPaymentCollection = order_.cart?.payment_collection;\n                const directPaymentCollections = Array.isArray(order_.payment_collections)\n                    ? order_.payment_collections\n                    : [];\n                order_.payment_collections = cartPaymentCollection\n                    ? [cartPaymentCollection]\n                    : directPaymentCollections;`;

if (source.includes(fallbackTo)) {
  console.log("[patch-mercur-order-groups] already patched");
  process.exit(0);
}

if (!source.includes(fieldsFrom)) {
  console.error("[patch-mercur-order-groups] field anchor not found");
  process.exit(1);
}
if (!source.includes(fallbackFrom)) {
  console.error("[patch-mercur-order-groups] fallback anchor not found");
  process.exit(1);
}

source = source.replace(fieldsFrom, fieldsTo);
source = source.replace(fallbackFrom, fallbackTo);
changed += 2;
fs.writeFileSync(file, source);
console.log(`[patch-mercur-order-groups] applied ${changed} change(s) to ${file}`);
