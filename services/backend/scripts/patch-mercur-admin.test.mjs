import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import path from "node:path";

const packageRoot = path.join(process.cwd(), "apps/admin/node_modules/@mercurjs/admin");
const paymentSource = readFileSync(path.join(packageRoot, "dist/chunk-SNUFAEE5.js"), "utf8");
const translationSource = readFileSync(path.join(packageRoot, "dist/chunk-Q6M2TNLO.js"), "utf8");

test("COD payment never exposes the native capture action", () => {
  const expression = paymentSource.match(/const showCapture = ([^;]+);/)?.[1];
  assert.ok(expression, "patched native payment guard must exist");
  const showCapture = new Function(
    "order",
    "payment",
    "isOrderActionable",
    `return ${expression};`,
  );
  const actionable = () => true;
  const pending = { captured_at: null, canceled_at: null };
  assert.equal(showCapture({}, { ...pending, provider_id: "pp_cod_cod" }, actionable), false);
  assert.equal(showCapture({}, { ...pending, provider_id: "pp_stripe_stripe" }, actionable), true);
  assert.equal(
    showCapture({}, { ...pending, provider_id: "pp_stripe_stripe", captured_at: "2026-12-01" }, actionable),
    false,
  );
  assert.equal(showCapture({}, { ...pending, provider_id: "pp_stripe_stripe" }, () => false), false);
});

test("non-COD native capture message does not claim cash collection", () => {
  assert.ok(translationSource.includes('isReadyToBeCaptured: "Payment <0/> is ready to be captured."'));
  assert.ok(!translationSource.includes('isReadyToBeCaptured: "Payment <0/> is pending. COD is collected at delivery; do not capture."'));
});

test("a missing required money chunk stops the build patch", () => {
  const fixture = mkdtempSync(path.join(tmpdir(), "mercur-admin-patch-"));
  try {
    const fixturePackage = path.join(fixture, "apps/admin/node_modules/@mercurjs/admin");
    mkdirSync(path.join(fixturePackage, "dist"), { recursive: true });
    writeFileSync(path.join(fixturePackage, "package.json"), '{"name":"@mercurjs/admin"}');
    copyFileSync(
      path.join(packageRoot, "dist/chunk-U2RBSUMY.js"),
      path.join(fixturePackage, "dist/chunk-U2RBSUMY.js"),
    );
    const patchScript = path.join(process.cwd(), "scripts/patch-mercur-admin.mjs");
    const result = spawnSync(process.execPath, [patchScript], { cwd: fixture, encoding: "utf8" });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /expected money chunk not found/);
  } finally {
    rmSync(fixture, { recursive: true, force: true });
  }
});
