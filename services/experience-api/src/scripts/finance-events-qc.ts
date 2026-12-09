import pg from "pg";

import { TrytonClient } from "../tryton/client.js";
import { decimalToMinor } from "../tryton/bank-matching.js";
import type { Config } from "../config.js";

const apiBase = (process.env.EXPERIENCE_API_URL ?? "http://127.0.0.1:9020").replace(/\/$/, "");
const secret = process.env.BUILDKART_ADMIN_SERVICE_SECRET ?? "";
const sellerId = process.env.FINANCE_QC_SELLER ?? "sel_01M81RWH7P9AEFKB1R74JGS2G1";
const experienceDb = process.env.EXPERIENCE_DATABASE_URL ?? "";

if (!secret) throw new Error("BUILDKART_ADMIN_SERVICE_SECRET is required");
if (!process.env.TRYTON_BASE_URL) throw new Error("TRYTON_BASE_URL is required");
if (!experienceDb) throw new Error("EXPERIENCE_DATABASE_URL is required for the outbox check");

const trytonConfig = {
  trytonBaseUrl: process.env.TRYTON_BASE_URL,
  trytonDatabase: process.env.TRYTON_DATABASE ?? "tryton_finance_qc",
  trytonUsername:
    process.env.TRYTON_INDIA_USERNAME ?? process.env.TRYTON_USERNAME ?? "admin",
  trytonPassword:
    process.env.TRYTON_INDIA_PASSWORD ?? process.env.TRYTON_PASSWORD ?? "",
} as Config;

type ExpectedLines = Record<string, [number, number]>;

interface EventDefinition {
  name: string;
  path: string;
  body: Record<string, unknown>;
  key: string;
  reference: string;
  expected: ExpectedLines;
}

const definitions: EventDefinition[] = [
  {
    name: "prepaid",
    path: "/v1/admin/finance/prepaid",
    key: "prepaid",
    reference: "PREPAID:QC-FIN-PREPAID-1",
    body: {
      source_id: "QC-FIN-PREPAID-1",
      seller_id: sellerId,
      gross_minor: 10000,
      seller_payable_minor: 9596,
      commission_minor: 300,
      gst_on_commission_minor: 54,
      tcs_minor: 50,
      date: "2026-12-09",
    },
    expected: {
      "1120": [10000, 0],
      "2100": [0, 9596],
      "4000": [0, 300],
      "2200": [0, 54],
      "2210": [0, 50],
    },
  },
  {
    name: "payout",
    path: "/v1/admin/finance/payouts",
    key: "payout",
    reference: "PAYOUT:QC-FIN-PAYOUT-1",
    body: {
      payout_id: "QC-FIN-PAYOUT-1",
      seller_id: sellerId,
      amount_minor: 5000,
      date: "2026-12-09",
    },
    expected: {
      "2100": [5000, 0],
      "1120": [0, 5000],
    },
  },
  {
    name: "refund",
    path: "/v1/admin/finance/refunds",
    key: "refund",
    reference: "REFUND:QC-FIN-REFUND-1",
    body: {
      refund_id: "QC-FIN-REFUND-1",
      seller_id: sellerId,
      gross_minor: 2000,
      seller_payable_minor: 1850,
      commission_minor: 100,
      gst_on_commission_minor: 18,
      tcs_minor: 32,
      settlement: "clearing",
      date: "2026-12-09",
    },
    expected: {
      "2100": [1850, 0],
      "4000": [100, 0],
      "2200": [18, 0],
      "2210": [32, 0],
      "1120": [0, 2000],
    },
  },
  {
    name: "adjustment",
    path: "/v1/admin/finance/adjustments",
    key: "adjustment",
    reference: "ADJ:QC-FIN-ADJ-1",
    body: {
      adjustment_id: "QC-FIN-ADJ-1",
      seller_id: sellerId,
      amount_minor: -500,
      ledger: "receivable",
      reason: "QC waiver",
      date: "2026-12-09",
    },
    expected: {
      "4100": [500, 0],
      "1200": [0, 500],
    },
  },
];

async function post(path: string, body: unknown): Promise<{
  status: number;
  body: Record<string, unknown>;
}> {
  const response = await fetch(`${apiBase}${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-buildkart-admin-service-secret": secret,
      "x-operator-user-id": "qc.finance.events",
    },
    body: JSON.stringify(body),
  });
  return {
    status: response.status,
    body: (await response.json().catch(() => ({}))) as Record<string, unknown>,
  };
}

async function readLines(
  client: TrytonClient,
  reference: string,
): Promise<{
  moveId: number;
  number: string;
  state: string;
  lines: ExpectedLines;
} | null> {
  const ids = await client.search(
    "account.move",
    [["bazarbee_reference", "=", reference]],
    1,
  );
  if (!ids.length) return null;
  const [move] = await client.read("account.move", ids, ["id", "number", "state", "lines"]);
  const lineIds = Array.isArray(move.lines) ? move.lines.map(Number) : [];
  const lines = lineIds.length
    ? await client.read("account.move.line", lineIds, ["account", "debit", "credit"])
    : [];
  const accountIds = [
    ...new Set(
      lines
        .map(line => {
          const value = line.account;
          if (Array.isArray(value)) return Number(value[0]);
          if (value && typeof value === "object" && "id" in value) {
            return Number((value as { id: unknown }).id);
          }
          return Number(value);
        })
        .filter(Number.isSafeInteger),
    ),
  ];
  const accounts = accountIds.length
    ? await client.read("account.account", accountIds, ["id", "code"])
    : [];
  const codeById = new Map(accounts.map(account => [Number(account.id), String(account.code)]));
  const byCode: ExpectedLines = {};
  for (const line of lines) {
    const value = line.account;
    const accountId = Array.isArray(value)
      ? Number(value[0])
      : value && typeof value === "object" && "id" in value
        ? Number((value as { id: unknown }).id)
        : Number(value);
    const code = codeById.get(accountId) ?? String(accountId);
    const current = byCode[code] ?? [0, 0];
    byCode[code] = [
      current[0] + Number(decimalToMinor(line.debit)),
      current[1] + Number(decimalToMinor(line.credit)),
    ];
  }
  return {
    moveId: Number(move.id),
    number: String(move.number ?? ""),
    state: String(move.state ?? ""),
    lines: byCode,
  };
}

const run = async () => {
  const client = new TrytonClient(trytonConfig, {
    username: trytonConfig.trytonUsername,
    password: trytonConfig.trytonPassword,
  });
  await client.login();

  const results: Array<Record<string, unknown>> = [];
  const problems: string[] = [];
  const references: string[] = [];
  for (const definition of definitions) {
    const first = await post(definition.path, definition.body);
    const firstPayload = first.body[definition.key] as Record<string, unknown> | undefined;
    const second = await post(definition.path, definition.body);
    const secondPayload = second.body[definition.key] as Record<string, unknown> | undefined;
    if (first.status !== 200 || !firstPayload) {
      problems.push(`${definition.name}: first post failed (${first.status}) ${JSON.stringify(first.body)}`);
      results.push({ name: definition.name, first, second });
      continue;
    }
    references.push(definition.reference);
    if (
      secondPayload?.tryton_move_id !== firstPayload.tryton_move_id ||
      secondPayload?.reference !== firstPayload.reference
    ) {
      problems.push(`${definition.name}: retry did not return the same move`);
    }
    const move = await readLines(client, definition.reference);
    if (!move) {
      problems.push(`${definition.name}: Tryton move not found for ${definition.reference}`);
    } else {
      if (move.state !== "posted") problems.push(`${definition.name}: move state ${move.state}`);
      for (const [code, [debit, credit]] of Object.entries(definition.expected)) {
        const actual = move.lines[code] ?? [0, 0];
        if (actual[0] !== debit || actual[1] !== credit) {
          problems.push(
            `${definition.name}: account ${code} expected ${debit}/${credit} got ${actual[0]}/${actual[1]}`,
          );
        }
      }
    }
    results.push({
      name: definition.name,
      reference: definition.reference,
      tryton_move_id: firstPayload.tryton_move_id,
      move_number: firstPayload.move_number,
      status: firstPayload.status,
      retry_same_move: secondPayload?.tryton_move_id === firstPayload.tryton_move_id,
      move,
    });
  }

  const pool = new pg.Pool({ connectionString: experienceDb });
  let outbox: Array<Record<string, unknown>> = [];
  let audit: Array<Record<string, unknown>> = [];
  try {
    const outboxRows = await pool.query(
      `SELECT reference, status, move_id, last_error
         FROM tryton_posting_outbox
        WHERE reference = ANY($1)
        ORDER BY reference`,
      [references],
    );
    outbox = outboxRows.rows;
    const auditRows = await pool.query(
      `SELECT event_type, aggregate_id, payload->>'reference' AS reference
         FROM domain_event
        WHERE event_type LIKE 'finance.%_recorded'
        ORDER BY occurred_at`,
    );
    audit = auditRows.rows;
  } finally {
    await pool.end();
  }

  for (const reference of references) {
    const row = outbox.find(candidate => candidate.reference === reference);
    if (!row) problems.push(`outbox missing ${reference}`);
    else if (row.status !== "posted") problems.push(`outbox ${reference} status ${row.status}`);
  }
  for (const eventType of [
    "finance.prepaid_recorded",
    "finance.payout_recorded",
    "finance.refund_recorded",
    "finance.adjustment_recorded",
  ]) {
    if (!audit.some(row => row.event_type === eventType)) {
      problems.push(`audit missing ${eventType}`);
    }
  }

  console.log(JSON.stringify({ results, outbox, audit }, null, 2));
  console.log("RESULT", JSON.stringify({ ok: problems.length === 0, problems }, null, 2));
  if (problems.length) process.exitCode = 1;
};

run().catch(error => {
  console.error((error as Error).message);
  process.exitCode = 1;
});
