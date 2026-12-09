import pg from "pg";

/**
 * End-to-end QC for the admin stock-count approval workflow.
 *
 * Requires the experience API, the isolated Tryton and an experience database:
 *   EXPERIENCE_API_URL, BUILDKART_ADMIN_SERVICE_SECRET,
 *   EXPERIENCE_DATABASE_URL (optional, for the audit-event check)
 */

const base = (process.env.EXPERIENCE_API_URL ?? "http://127.0.0.1:9020").replace(/\/$/, "");
const secret = process.env.BUILDKART_ADMIN_SERVICE_SECRET ?? "";
const sku = process.env.STOCK_COUNT_SKU ?? "QC-STOCK-FLOW";
const sellerId = process.env.STOCK_COUNT_SELLER ?? "qc-stock-seller";
const companyName = process.env.STOCK_COUNT_COMPANY ?? "BazarBee India";

if (!secret) throw new Error("BUILDKART_ADMIN_SERVICE_SECRET is required");
if (!process.env.EXPERIENCE_DATABASE_URL && process.env.STOCK_COUNT_SKIP_AUDIT !== "1") {
  throw new Error("EXPERIENCE_DATABASE_URL is required for the audit check");
}

async function call(
  path: string,
  actor: string,
  body?: unknown,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const response = await fetch(`${base}${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      "content-type": "application/json",
      "x-buildkart-admin-service-secret": secret,
      "x-operator-user-id": actor,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const json = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  return { status: response.status, body: json };
}

const run = async () => {
  const summary = await call("/v1/internal/inventory/summary", "qc.script.requester", {
    skus: [sku],
  });
  const item = (summary.body.items as Array<Record<string, unknown>> | undefined)?.[0];
  const tryton = item?.tryton as { found?: boolean; on_hand?: number } | undefined;
  if (summary.status !== 200 || !tryton?.found) {
    throw new Error(`Could not read ${sku} on hand from the API`);
  }
  const onHand = Number(tryton.on_hand ?? 0);

  const created = await call("/v1/internal/inventory/count", "qc.script.requester", {
    sku,
    counted_quantity: onHand,
    reason: "QC zero-variance count workflow",
    seller_id: sellerId,
    company_name: companyName,
  });
  const request = created.body.request as Record<string, unknown> | undefined;
  if (created.status !== 201 || !request?.id) {
    throw new Error(`Stock count draft failed: ${JSON.stringify(created.body)}`);
  }
  const requestId = String(request.id);

  const selfApproval = await call(
    `/v1/internal/inventory/requests/${requestId}/approve`,
    "qc.script.requester",
    { note: "should be blocked" },
  );
  const approved = await call(
    `/v1/internal/inventory/requests/${requestId}/approve`,
    "qc.script.approver",
    { note: "independent approval" },
  );
  const posted = await call(
    `/v1/internal/inventory/requests/${requestId}/post`,
    "qc.script.poster",
    {},
  );
  const retry = await call(
    `/v1/internal/inventory/requests/${requestId}/post`,
    "qc.script.poster",
    {},
  );
  const reconciled = await call(
    `/v1/internal/inventory/requests/${requestId}/reconcile`,
    "qc.script.poster",
    {},
  );

  let audit: { eventTypes: string[]; actors: Record<string, string> } | null = null;
  if (process.env.EXPERIENCE_DATABASE_URL) {
    const pool = new pg.Pool({ connectionString: process.env.EXPERIENCE_DATABASE_URL });
    try {
      const events = await pool.query(
        `SELECT event_type, payload->>'actor_user_id' AS actor
           FROM domain_event
          WHERE payload->>'request_id' = $1
          ORDER BY occurred_at`,
        [requestId],
      );
      audit = {
        eventTypes: events.rows.map(row => String(row.event_type)),
        actors: Object.fromEntries(
          events.rows.map(row => [String(row.event_type), String(row.actor)]),
        ),
      };
    } finally {
      await pool.end();
    }
  }

  const posting = posted.body.posting as Record<string, unknown> | undefined;
  const trytonResult = posted.body.tryton as Record<string, unknown> | undefined;
  const result = {
    sku,
    sellerId,
    companyName,
    onHand,
    requestId,
    selfApprovalStatus: selfApproval.status,
    approvedBy: (approved.body.request as Record<string, unknown> | undefined)?.decided_by,
    postingStatus: posting?.status,
    trytonState: trytonResult?.state,
    trytonMoveId: posting?.tryton_move_id ?? null,
    retryIdempotent: retry.body.idempotent === true,
    reconciled: reconciled.body.matches === true,
    audit,
  };
  console.log(JSON.stringify(result, null, 2));

  const ok =
    selfApproval.status === 409 &&
    approved.status === 200 &&
    posting?.status === "posted" &&
    retry.body.idempotent === true &&
    reconciled.body.matches === true &&
    (!audit ||
      ["inventory.stock_count_requested", "inventory.stock_count_approved",
        "inventory.stock_count_posted", "inventory.stock_count_reconciled"]
        .every(type => audit!.eventTypes.includes(type)));
  if (!ok) process.exitCode = 1;
};

run().catch(error => {
  console.error((error as Error).message);
  process.exitCode = 1;
});
