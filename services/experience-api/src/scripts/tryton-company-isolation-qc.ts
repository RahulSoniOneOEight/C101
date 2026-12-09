import { TrytonClient } from "../tryton/client.js";
import type { Config } from "../config.js";

if (process.env.TRYTON_QC !== "1") throw new Error("Set TRYTON_QC=1 for an isolated database");
if (!process.env.TRYTON_BASE_URL) throw new Error("TRYTON_BASE_URL is required");

const base = {
  trytonBaseUrl: process.env.TRYTON_BASE_URL,
  trytonDatabase: process.env.TRYTON_DATABASE ?? "tryton_qc",
  trytonUsername: "unused",
  trytonPassword: "unused",
} as Config;

const india = new TrytonClient(base, {
  username: process.env.TRYTON_INDIA_USERNAME ?? "bazarbee.india",
  password: process.env.TRYTON_INDIA_PASSWORD ?? "",
});
const trading = new TrytonClient(base, {
  username: process.env.TRYTON_TRADING_USERNAME ?? "bazarbee.trading",
  password: process.env.TRYTON_TRADING_PASSWORD ?? "",
});

const INDIA_ID = Number(process.env.TRYTON_INDIA_COMPANY_ID ?? 1);
const TRADING_ID = Number(process.env.TRYTON_TRADING_COMPANY_ID ?? 2);

function idOf(value: unknown): number | null {
  if (typeof value === "number" && Number.isSafeInteger(value)) return value;
  if (Array.isArray(value) && value.length) return idOf(value[0]);
  if (value && typeof value === "object" && "id" in value) {
    return idOf((value as { id: unknown }).id);
  }
  return null;
}

async function snapshot(label: string, client: TrytonClient, expected: number) {
  const accountIds = await client.search("account.move", [], 1000);
  const accountRows = accountIds.length
    ? await client.read("account.move", accountIds, ["id", "company", "number"])
    : [];
  const stockIds = await client.search("stock.move", [], 1000);
  const stockRows = stockIds.length
    ? await client.read("stock.move", stockIds, ["id", "company"])
    : [];
  const companies = new Set<number>();
  const violations: string[] = [];
  for (const row of [...accountRows, ...stockRows]) {
    const company = idOf(row.company);
    if (company == null) continue;
    companies.add(company);
    if (company !== expected) {
      violations.push(`${label}:${String(row.id)}:company=${company}`);
    }
  }
  return {
    label,
    accountMoves: accountRows.length,
    stockMoves: stockRows.length,
    companies: [...companies].sort(),
    violations,
  };
}

async function conflictProbe(
  label: string,
  client: TrytonClient,
  own: number,
  other: number,
) {
  client.setContext({ company: other, companies: [other] });
  const accountIds = await client.search("account.move", [], 1000);
  const rows = accountIds.length
    ? await client.read("account.move", accountIds, ["id", "company"])
    : [];
  const leaked = rows.filter(row => idOf(row.company) !== own);
  client.setContext({ company: own, companies: [own] });
  return {
    label,
    conflictingCompany: other,
    visible: rows.length,
    leaked: leaked.length,
    leakedCompanies: [...new Set(leaked.map(row => idOf(row.company)))],
  };
}

const run = async () => {
  await Promise.all([india.login(), trading.login()]);
  india.setContext({ company: INDIA_ID, companies: [INDIA_ID] });
  trading.setContext({ company: TRADING_ID, companies: [TRADING_ID] });

  const baselineIndia = await snapshot("india", india, INDIA_ID);
  const baselineTrading = await snapshot("trading", trading, TRADING_ID);
  console.log("BASELINE", JSON.stringify({ baselineIndia, baselineTrading }, null, 2));

  const rounds: Array<{ round: number; india: unknown; trading: unknown }> = [];
  let unstable = 0;
  for (let round = 1; round <= 3; round += 1) {
    const [i, t] = await Promise.all([
      snapshot("india", india, INDIA_ID),
      snapshot("trading", trading, TRADING_ID),
    ]);
    const stable =
      i.accountMoves === baselineIndia.accountMoves &&
      i.stockMoves === baselineIndia.stockMoves &&
      t.accountMoves === baselineTrading.accountMoves &&
      t.stockMoves === baselineTrading.stockMoves;
    if (!stable) unstable += 1;
    rounds.push({ round, india: i, trading: t });
  }
  console.log("INTERLEAVED", JSON.stringify(rounds, null, 2));

  const probes = [
    await conflictProbe("india", india, INDIA_ID, TRADING_ID),
    await conflictProbe("trading", trading, TRADING_ID, INDIA_ID),
  ];
  console.log("CONFLICT_PROBES", JSON.stringify(probes, null, 2));

  const violations = [baselineIndia, baselineTrading]
    .flatMap(result => result.violations);
  const leaked = probes.reduce((sum, probe) => sum + probe.leaked, 0);
  const ok = violations.length === 0 && leaked === 0 && unstable === 0;
  console.log("RESULT", JSON.stringify({
    ok,
    violations,
    unstableRounds: unstable,
    contextLeaks: leaked,
  }, null, 2));
  if (!ok) process.exitCode = 1;
};

run().catch(error => {
  console.error((error as Error).message);
  process.exitCode = 1;
});
