import pg from "pg";
import {
  indiaDate,
  pickTcsRateBps,
  TCS_CONFIG_CODE,
  validateTcsRateInput,
  type TcsRateInput,
  type TcsRateRow,
} from "../finance/tax-config.js";

type Row = Record<string, unknown>;

function iso(value: unknown): string | null {
  if (value instanceof Date) return value.toISOString();
  return typeof value === "string" ? value : null;
}

function dateOnly(value: unknown): string {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return typeof value === "string" ? value.slice(0, 10) : "";
}

function mapRow(row: Row): TcsRateRow {
  return {
    rateBps: Number(row.rate_bps ?? 0),
    effectiveFrom: dateOnly(row.effective_from),
    reason: typeof row.reason === "string" ? row.reason : null,
    updatedBy: typeof row.updated_by === "string" ? row.updated_by : null,
    createdAt: iso(row.created_at),
  };
}

/**
 * Dated finance tax configuration (Phase 1.5). Today only TCS 194-O, stored as
 * (code, effective_from) rows so a rate change is auditable and never rewrites history.
 */
export class FinanceConfigStore {
  private pool: pg.Pool;
  private ready: Promise<void>;

  constructor(connectionString: string) {
    this.pool = new pg.Pool({ connectionString, max: 3 });
    this.ready = this.ensureSchema();
  }

  private async ensureSchema(): Promise<void> {
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS finance_tax_config (
        id             bigserial PRIMARY KEY,
        code           text NOT NULL,
        rate_bps       integer NOT NULL CHECK (rate_bps >= 0 AND rate_bps <= 1000),
        effective_from date NOT NULL,
        reason         text NOT NULL,
        updated_by     text,
        created_at     timestamptz NOT NULL DEFAULT now(),
        UNIQUE (code, effective_from)
      );
    `);
  }

  private async ensureReady(): Promise<void> {
    await this.ready;
  }

  async listTcsRates(): Promise<TcsRateRow[]> {
    await this.ensureReady();
    const result = await this.pool.query(
      `SELECT rate_bps, effective_from, reason, updated_by, created_at
         FROM finance_tax_config WHERE code = $1
        ORDER BY effective_from DESC`,
      [TCS_CONFIG_CODE],
    );
    return result.rows.map((row) => mapRow(row as Row));
  }

  /** TCS rate in bps that applies on `onDate` (IST calendar date), default 50. */
  async currentTcsRateBps(onDate: string = indiaDate()): Promise<number> {
    const rows = await this.listTcsRates();
    return pickTcsRateBps(
      rows.map((row) => ({ rateBps: row.rateBps, effectiveFrom: row.effectiveFrom })),
      onDate,
    );
  }

  /** Insert or replace the row for (tcs_194o, effective_from). */
  async setTcsRate(input: TcsRateInput): Promise<TcsRateRow> {
    const problem = validateTcsRateInput(input);
    if (problem) throw new Error(problem);
    await this.ensureReady();
    const result = await this.pool.query(
      `INSERT INTO finance_tax_config (code, rate_bps, effective_from, reason, updated_by)
       VALUES ($1, $2, $3::date, $4, $5)
       ON CONFLICT (code, effective_from) DO UPDATE
         SET rate_bps = EXCLUDED.rate_bps,
             reason = EXCLUDED.reason,
             updated_by = EXCLUDED.updated_by,
             created_at = now()
       RETURNING rate_bps, effective_from, reason, updated_by, created_at`,
      [TCS_CONFIG_CODE, input.rateBps, input.effectiveFrom, input.reason.trim(), input.updatedBy ?? null],
    );
    return mapRow(result.rows[0] as Row);
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}
