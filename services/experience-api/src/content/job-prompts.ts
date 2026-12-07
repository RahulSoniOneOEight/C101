import pg from "pg";
import { randomUUID } from "node:crypto";

/**
 * Job prompts - the "Start with the job" chips on the storefront home page.
 *
 * They used to live only in `apps/web/lib/discovery.ts`, so every change was a deploy and a slug
 * that no longer existed was invisible: the search page falls back to the whole catalogue on an
 * unknown aisle, which looks like a working chip. They are now a row per chip, edited in the admin
 * console and validated against the live category tree when saved.
 *
 * The code defaults still exist and are used when the table is empty, so a fresh environment and a
 * failed read both keep the section working instead of leaving it blank.
 */

export interface JobPrompt {
  id: string;
  label: string;
  category_slug: string;
  hint: string;
  keywords: string[];
  rank: number;
  visible: boolean;
  updated_by: string | null;
  updated_at: string;
}

export interface JobPromptInput {
  id?: string | null;
  label?: unknown;
  category_slug?: unknown;
  hint?: unknown;
  keywords?: unknown;
  visible?: unknown;
}

export interface JobPromptCategory {
  handle: string;
  name: string;
  /** Live product count for the aisle, including children. */
  count: number;
}

export const DEFAULT_JOB_PROMPTS: ReadonlyArray<Omit<JobPrompt, "updated_by" | "updated_at">> = [
  {
    id: "job-seeds",
    label: "Sow and feed a crop",
    category_slug: "seeds-&-fertilizers",
    hint: "Seeds, fertilizer and crop care for the season.",
    keywords: ["seed", "sow", "crop", "fertil", "urea", "dap", "manure"],
    rank: 10,
    visible: true,
  },
  {
    id: "job-water",
    label: "Water the field",
    category_slug: "irrigation-pipes",
    hint: "Pipes, fittings and sprinklers for watering.",
    keywords: ["water", "irrigat", "pipe", "drip", "sprinkler", "hdpe"],
    rank: 20,
    visible: true,
  },
  {
    id: "job-pump",
    label: "Replace a pump",
    category_slug: "water-pumps-&-motors",
    hint: "Pumps, motors and spares for water supply.",
    keywords: ["pump", "motor", "borewell", "submersible", "monoblock"],
    rank: 30,
    visible: true,
  },
  {
    id: "job-roof",
    label: "Fix a roof or wall",
    category_slug: "building-materials",
    hint: "Cement, roofing sheets and blocks for repairs.",
    keywords: ["roof", "wall", "cement", "sheet", "plaster", "build"],
    rank: 40,
    visible: true,
  },
];

const LABEL_LIMIT = 42;
const HINT_LIMIT = 140;
const MAX_PROMPTS = 8;

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function keywordsOf(value: unknown): string[] {
  const raw = Array.isArray(value)
    ? value
    : typeof value === "string"
      ? value.split(",")
      : [];
  return raw
    .map((entry) => String(entry).trim().toLowerCase())
    .filter((entry) => entry.length > 0 && entry.length <= 24)
    .slice(0, 12);
}

export interface JobPromptValidation {
  prompts: JobPrompt[];
  errors: string[];
}

/**
 * Validate a submitted list before it reaches the database.
 *
 * The rules exist because every one of them was violated in production at least once: an aisle was
 * deleted from the catalogue and the chip kept pointing at it; a label was long enough to push the
 * fourth chip off a phone screen. Saving is refused rather than silently cleaned, so the operator
 * sees the reason.
 */
export function validateJobPrompts(
  input: unknown,
  categories: readonly JobPromptCategory[],
): JobPromptValidation {
  const errors: string[] = [];
  const rows = Array.isArray(input) ? input : [];
  if (rows.length === 0) errors.push("At least one job prompt is required.");
  if (rows.length > MAX_PROMPTS) errors.push(`At most ${MAX_PROMPTS} job prompts can be shown.`);

  const byHandle = new Map(categories.map((category) => [category.handle, category]));
  const seen = new Set<string>();
  const prompts: JobPrompt[] = [];

  rows.slice(0, MAX_PROMPTS).forEach((row, index) => {
    const item = (row ?? {}) as JobPromptInput;
    const label = text(item.label);
    const slug = text(item.category_slug);
    const hint = text(item.hint);
    const position = index + 1;

    if (!label) errors.push(`Prompt ${position}: a label is required.`);
    if (label.length > LABEL_LIMIT) {
      errors.push(`Prompt ${position}: the label must be ${LABEL_LIMIT} characters or fewer.`);
    }
    if (hint.length > HINT_LIMIT) {
      errors.push(`Prompt ${position}: the hint must be ${HINT_LIMIT} characters or fewer.`);
    }
    if (!slug) {
      errors.push(`Prompt ${position}: choose an aisle.`);
    } else if (!byHandle.has(slug)) {
      errors.push(
        `Prompt ${position}: "${slug}" is not an aisle in the catalogue. Pick one from the list so the chip cannot lead nowhere.`,
      );
    } else if ((byHandle.get(slug)?.count ?? 0) === 0) {
      errors.push(
        `Prompt ${position}: "${byHandle.get(slug)?.name ?? slug}" has no products in stock right now.`,
      );
    }
    if (slug && seen.has(slug)) {
      errors.push(`Prompt ${position}: "${slug}" is already used by an earlier prompt.`);
    }
    if (slug) seen.add(slug);

    prompts.push({
      id: text(item.id) || randomUUID(),
      label,
      category_slug: slug,
      hint,
      keywords: keywordsOf(item.keywords),
      rank: position * 10,
      visible: item.visible === undefined ? true : Boolean(item.visible),
      updated_by: null,
      updated_at: new Date().toISOString(),
    });
  });

  return { prompts, errors };
}

function promptFromRow(row: Record<string, unknown>): JobPrompt {
  const keywords = Array.isArray(row.keywords) ? (row.keywords as string[]) : [];
  return {
    id: String(row.id),
    label: String(row.label),
    category_slug: String(row.category_slug),
    hint: String(row.hint ?? ""),
    keywords,
    rank: Number(row.rank ?? 0),
    visible: row.visible !== false,
    updated_by: row.updated_by ? String(row.updated_by) : null,
    updated_at: row.updated_at instanceof Date
      ? row.updated_at.toISOString()
      : String(row.updated_at ?? ""),
  };
}

export class JobPromptStore {
  private readonly pool: pg.Pool;
  private ready: Promise<void>;

  constructor(databaseUrl: string) {
    this.pool = new pg.Pool({ connectionString: databaseUrl, max: 2 });
    this.ready = this.ensureSchema();
  }

  private async ensureSchema(): Promise<void> {
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS storefront_job_prompts (
        id            text PRIMARY KEY,
        label         text NOT NULL,
        category_slug text NOT NULL,
        hint          text NOT NULL DEFAULT '',
        keywords      text[] NOT NULL DEFAULT '{}',
        rank          integer NOT NULL DEFAULT 0,
        visible       boolean NOT NULL DEFAULT true,
        updated_by    text,
        updated_at    timestamptz NOT NULL DEFAULT now()
      )
    `);
  }

  /** Visible prompts in display order. An empty list means "use the code defaults". */
  async list(): Promise<JobPrompt[]> {
    await this.ready;
    const result = await this.pool.query(
      `SELECT id, label, category_slug, hint, keywords, rank, visible, updated_by, updated_at
         FROM storefront_job_prompts
        WHERE visible = true
        ORDER BY rank ASC, label ASC`,
    );
    return result.rows.map((row) => promptFromRow(row as Record<string, unknown>));
  }

  /** Everything, including hidden prompts, for the console editor. */
  async listAll(): Promise<JobPrompt[]> {
    await this.ready;
    const result = await this.pool.query(
      `SELECT id, label, category_slug, hint, keywords, rank, visible, updated_by, updated_at
         FROM storefront_job_prompts
        ORDER BY rank ASC, label ASC`,
    );
    return result.rows.map((row) => promptFromRow(row as Record<string, unknown>));
  }

  async replaceAll(prompts: readonly JobPrompt[], actor: string): Promise<JobPrompt[]> {
    await this.ready;
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("DELETE FROM storefront_job_prompts");
      for (const prompt of prompts) {
        await client.query(
          `INSERT INTO storefront_job_prompts
             (id, label, category_slug, hint, keywords, rank, visible, updated_by, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now())`,
          [
            prompt.id,
            prompt.label,
            prompt.category_slug,
            prompt.hint,
            prompt.keywords,
            prompt.rank,
            prompt.visible,
            actor,
          ],
        );
      }
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
    return this.listAll();
  }
}
