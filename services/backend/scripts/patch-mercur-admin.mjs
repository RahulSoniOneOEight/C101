/**
 * The Mercur 2.3.4 admin order list hides the customer and both statuses on
 * grouped rows, and its customer cell only renders first_name/last_name. Our
 * storefront customers have neither, so every order showed "-" even though the
 * API returns the email and statuses.
 *
 * This is a narrow, version-pinned patch against the compiled package. It is
 * applied by the backend Dockerfile after `bun install` and before the admin
 * build. If Mercur changes the chunk layout the script fails loudly instead of
 * shipping a silently unpatched admin.
 */
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const candidates = [
  path.join(process.cwd(), "apps/admin/node_modules/@mercurjs/admin/package.json"),
  path.join(process.cwd(), "node_modules/@mercurjs/admin/package.json"),
];
let packageJson = candidates.find((candidate) => fs.existsSync(candidate));
if (!packageJson) {
  try {
    packageJson = require.resolve("@mercurjs/admin/package.json");
  } catch {
    packageJson = undefined;
  }
}
if (!packageJson) {
  console.error("[patch-mercur-admin] could not locate @mercurjs/admin");
  process.exit(1);
}
const packageRoot = path.dirname(packageJson);
const file = path.join(packageRoot, "dist/chunk-U2RBSUMY.js");

if (!fs.existsSync(file)) {
  console.error(`[patch-mercur-admin] expected chunk not found: ${file}`);
  process.exit(1);
}

let source = fs.readFileSync(file, "utf8");

const replacements = [
  {
    name: "group customer fallback to email",
    from:
      'const customerName = firstOrder?.customer ? `${firstOrder.customer.first_name ?? ""} ${firstOrder.customer.last_name ?? ""}`.trim() : "-";',
    to:
      'const customerName = firstOrder?.customer ? `${firstOrder.customer.first_name ?? ""} ${firstOrder.customer.last_name ?? ""}`.trim() || firstOrder.customer.email || firstOrder.email || "-" : firstOrder?.email ?? "-";',
  },
  {
    name: "sub-row customer fallback to email",
    from:
      'const name = order.customer ? `${order.customer.first_name ?? ""} ${order.customer.last_name ?? ""}`.trim() : "-";',
    to:
      'const name = order.customer ? `${order.customer.first_name ?? ""} ${order.customer.last_name ?? ""}`.trim() || order.customer.email || order.email || "-" : order.email ?? "-";',
  },
  {
    name: "single-order group payment status",
    from:
      '      customer_name: customerName,\n      payment_status: null,\n      fulfillment_status: null,',
    to:
      '      customer_name: customerName,\n      payment_status: orders.length === 1 ? firstOrder?.payment_status ?? null : null,\n      fulfillment_status: orders.length === 1 ? firstOrder?.fulfillment_status ?? null : null,',
  },
  {
    name: "group payment-status cell",
    from:
      '        cell: ({ row, getValue }) => {\n          if (row.original._type === "group") {\n            return null;\n          }\n          const status = getValue();\n          if (!status) return "-";\n          return /* @__PURE__ */ jsx3(PaymentStatusCell, { status });\n        }',
    to:
      '        cell: ({ row, getValue }) => {\n          const status = getValue();\n          if (!status) return row.original._type === "group" ? null : "-";\n          return /* @__PURE__ */ jsx3(PaymentStatusCell, { status });\n        }',
  },
  {
    name: "group fulfillment-status cell",
    from:
      '        cell: ({ row, getValue }) => {\n          if (row.original._type === "group") {\n            return null;\n          }\n          const status = getValue();\n          if (!status) return "-";\n          return /* @__PURE__ */ jsx3(FulfillmentStatusCell, { status });\n        }',
    to:
      '        cell: ({ row, getValue }) => {\n          const status = getValue();\n          if (!status) return row.original._type === "group" ? null : "-";\n          return /* @__PURE__ */ jsx3(FulfillmentStatusCell, { status });\n        }',
  },
];

let changed = 0;
for (const replacement of replacements) {
  if (source.includes(replacement.to)) continue;
  if (!source.includes(replacement.from)) {
    console.error(`[patch-mercur-admin] pattern not found: ${replacement.name}`);
    process.exit(1);
  }
  source = source.replace(replacement.from, replacement.to);
  changed += 1;
}

fs.writeFileSync(file, source);
console.log(`[patch-mercur-admin] applied ${changed} change(s) to ${file}`);

// Medusa stores INR in minor units in this deployment, but the shared money
// helpers format the raw amount as major. Divide by the currency's decimal
// digits so the order list, detail, payments and activity agree with the
// storefront.
const moneyFile = path.join(packageRoot, "dist/chunk-PXYDR7WQ.js");
if (!fs.existsSync(moneyFile)) {
  console.error(`[patch-mercur-admin] expected money chunk not found: ${moneyFile}`);
  process.exit(1);
}
{
  let moneySource = fs.readFileSync(moneyFile, "utf8");
  const moneyReplacements = [
    {
      name: "getStylizedAmount",
      from: "const total = amount.toLocaleString(void 0, {",
      to: "const total = (amount / 10 ** decimalDigits).toLocaleString(void 0, {",
    },
    {
      name: "getLocaleAmount",
      from: "return formatter.format(amount);",
      to: "return formatter.format(amount / 10 ** getDecimalDigits(currencyCode));",
    },
  ];
  let moneyChanged = 0;
  for (const replacement of moneyReplacements) {
    if (moneySource.includes(replacement.to)) continue;
    if (!moneySource.includes(replacement.from)) {
      console.error(
        `[patch-mercur-admin] money pattern not found: ${replacement.name}`,
      );
      process.exit(1);
    }
    moneySource = moneySource.replace(replacement.from, replacement.to);
    moneyChanged += 1;
  }
  if (moneyChanged > 0) {
    fs.writeFileSync(moneyFile, moneySource);
    console.log(
      `[patch-mercur-admin] formatted money in minor units (${moneyChanged})`,
    );
  }
}

// Only the COD provider must suppress native capture. Leave the shared
// translation intact for non-COD payments; the order-level COD banner already
// explains how the seller collects cash.
const paymentCopyFile = path.join(packageRoot, "dist/chunk-Q6M2TNLO.js");
if (!fs.existsSync(paymentCopyFile)) {
  console.error(`[patch-mercur-admin] expected payment locale chunk not found: ${paymentCopyFile}`);
  process.exit(1);
}
{
  const paymentSource = fs.readFileSync(paymentCopyFile, "utf8");
  const nativeCopy =
    'isReadyToBeCaptured: "Payment <0/> is ready to be captured.",';
  const previousGlobalCopy =
    'isReadyToBeCaptured: "Payment <0/> is pending. COD is collected at delivery; do not capture.",';
  if (paymentSource.includes(previousGlobalCopy)) {
    fs.writeFileSync(paymentCopyFile, paymentSource.replace(previousGlobalCopy, nativeCopy));
    console.log("[patch-mercur-admin] removed unconditional COD payment copy");
  } else if (!paymentSource.includes(nativeCopy)) {
    console.error("[patch-mercur-admin] native payment copy pattern not found");
    process.exit(1);
  }
}

const paymentFile = path.join(packageRoot, "dist/chunk-SNUFAEE5.js");
if (!fs.existsSync(paymentFile)) {
  console.error(`[patch-mercur-admin] expected payment component not found: ${paymentFile}`);
  process.exit(1);
}
{
  const source = fs.readFileSync(paymentFile, "utf8");
  const from =
    "const showCapture = isOrderActionable(order) && payment.captured_at === null && payment.canceled_at === null;";
  const to =
    'const showCapture = payment.provider_id !== "pp_cod_cod" && isOrderActionable(order) && payment.captured_at === null && payment.canceled_at === null;';
  if (!source.includes(to)) {
    if (!source.includes(from)) {
      console.error("[patch-mercur-admin] payment capture guard pattern not found");
      process.exit(1);
    }
    fs.writeFileSync(paymentFile, source.replace(from, to));
    console.log("[patch-mercur-admin] disabled native capture for COD payments");
  }
}
