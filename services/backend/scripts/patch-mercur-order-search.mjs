/**
 * Applies the order-groups search fix to the installed @mercurjs/core package.
 * The route is loaded from node_modules at runtime; the API image build copies
 * this file over the stock 2.3.4 route before the API is built.
 */
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const bunDir = path.join(root, "node_modules", ".bun");
const relative =
  "node_modules/@mercurjs/core/.medusa/server/src/api/admin/order-groups/route.js";
const candidates = [];

if (fs.existsSync(bunDir)) {
  for (const entry of fs.readdirSync(bunDir)) {
    if (!entry.startsWith("@mercurjs+core@")) continue;
    candidates.push(path.join(bunDir, entry, relative));
  }
}
candidates.push(path.join(root, "node_modules/@mercurjs/core/.medusa/server/src/api/admin/order-groups/route.js"));

const target = candidates.find((candidate) => fs.existsSync(candidate));
if (!target) {
  console.error("[patch-mercur-order-search] order-groups route not found");
  process.exit(1);
}

const current = fs.readFileSync(target, "utf8");
if (current.includes("matchesGroup")) {
  console.log(`[patch-mercur-order-search] already patched: ${target}`);
  process.exit(0);
}
if (!current.includes("getOrderGroupsListWorkflow")) {
  console.error(`[patch-mercur-order-search] unexpected route shape: ${target}`);
  process.exit(1);
}

const template = path.join(root, "scripts", "mercur-order-groups-route.js");
fs.copyFileSync(template, target);
console.log(`[patch-mercur-order-search] patched ${target}`);
