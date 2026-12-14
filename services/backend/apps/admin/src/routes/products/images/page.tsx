import {
  Button,
  Container,
  Heading,
  StatusBadge,
  Table,
  Text,
} from "@medusajs/ui";
import { useState } from "react";
import { Link } from "react-router-dom";
import {
  checkLocalImage,
  discardUploadedProductImage,
  imageFileKey,
  uploadProductImage,
} from "../../../lib/product-images";
import { uploadsToDiscard } from "../../../lib/product-image-cleanup";

declare const __BACKEND_URL__: string;

type CsvRow = Record<string, string>;

type UpdateResult = {
  row: number;
  sku: string;
  status: "updated" | "failed";
  product_id?: string;
  errors: string[];
};

type UpdateResponse = {
  totals: { rows: number; updated: number; failed: number };
  results: UpdateResult[];
};

/** Minimal RFC4180-ish parser: quotes, escaped quotes, embedded commas. */
function parseCsv(text: string): CsvRow[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const normalized = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  for (let index = 0; index < normalized.length; index += 1) {
    const char = normalized[index];
    if (quoted) {
      if (char === '"' && normalized[index + 1] === '"') {
        field += '"';
        index += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        field += char;
      }
      continue;
    }
    if (char === '"') {
      quoted = true;
    } else if (char === ",") {
      row.push(field);
      field = "";
    } else if (char === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += char;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  const [header, ...body] = rows.filter((entry) => entry.some((cell) => cell.trim()));
  if (!header) return [];
  return body.map((cells) =>
    Object.fromEntries(
      header.map((column, index) => [column.trim(), (cells[index] ?? "").trim()]),
    ),
  );
}

const skuOf = (row: CsvRow) => (row.sku || row.variant_sku || "").trim();
const urlOf = (row: CsvRow) => (row.image_url || "").trim();
const fileOf = (row: CsvRow) => (row.image_file || "").trim();

export default function ProductImageUpdatePage() {
  const [rows, setRows] = useState<CsvRow[]>([]);
  const [fileName, setFileName] = useState("");
  const [imageFiles, setImageFiles] = useState<Map<string, File>>(new Map());
  const [result, setResult] = useState<UpdateResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const backend = __BACKEND_URL__.replace(/\/$/, "");
  const usable = rows.filter((row) => skuOf(row) && (urlOf(row) || fileOf(row)));

  async function run() {
    if (usable.length === 0) {
      setError("No rows with both a SKU and an image.");
      return;
    }
    setBusy(true);
    setError(null);
    setResult(null);

    const uploadedByKey = new Map<string, { id: string; url: string }>();
    const keysByRow = new Map<number, Set<string>>();
    try {
      const payload = usable.map((row) => ({
        sku: skuOf(row),
        image_url: urlOf(row),
      }));

      for (const [index, row] of usable.entries()) {
        const reference = fileOf(row);
        if (!reference) continue;
        const rowNumber = index + 2;
        if (urlOf(row)) {
          throw new Error(
            `Row ${rowNumber}: provide either image_url or image_file, not both.`,
          );
        }
        const key = imageFileKey(reference);
        const file = imageFiles.get(key);
        if (!file) throw new Error(`Row ${rowNumber}: no selected image matches "${reference}".`);
        const problem = checkLocalImage(file);
        if (problem) throw new Error(`Row ${rowNumber}: ${problem}`);

        let uploaded = uploadedByKey.get(key);
        if (!uploaded) {
          uploaded = await uploadProductImage(file);
          uploadedByKey.set(key, uploaded);
        }
        payload[index].image_url = uploaded.url;
        const keys = keysByRow.get(rowNumber) ?? new Set<string>();
        keys.add(key);
        keysByRow.set(rowNumber, keys);
      }

      const response = await fetch(`${backend}/admin/buildkart/product-image-update`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rows: payload }),
      });
      const body = (await response.json().catch(() => ({}))) as
        | UpdateResponse
        | { message?: string };
      if (!response.ok) {
        throw new Error(
          (body as { message?: string }).message ?? `Request failed (${response.status}).`,
        );
      }
      const applied = body as UpdateResponse;
      setResult(applied);

      // Only delete uploads that no successfully updated row references: a
      // shared image may still be used by a row that succeeded.
      const discard = uploadsToDiscard({
        uploadsByKey: uploadedByKey,
        keysByRow,
        results: applied.results,
        successStatuses: ["updated"],
      });
      for (const id of discard) {
        await discardUploadedProductImage(id);
      }
    } catch (caught) {
      for (const uploaded of uploadedByKey.values()) {
        await discardUploadedProductImage(uploaded.id);
      }
      setError((caught as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-y-3 pb-24">
      <Container className="p-0">
        <div className="flex flex-col gap-3 px-6 py-5 lg:flex-row lg:items-start lg:justify-between">
          <div>
            <Heading level="h1">Update product images</Heading>
            <Text size="small" className="mt-1 max-w-2xl text-ui-fg-subtle">
              Replace the main image for existing products by SKU. Only the
              thumbnail changes — price, stock, status and offers are untouched.
              Use <code>variant_sku</code> (or <code>sku</code>) plus{" "}
              <code>image_url</code> or <code>image_file</code>.
            </Text>
          </div>
          <Link to="/products/import">
            <Button size="small" variant="secondary">
              Create products instead
            </Button>
          </Link>
        </div>
      </Container>

      <Container className="p-0">
        <div className="flex flex-col gap-4 px-6 py-5">
          <div>
            <Heading level="h2">1. CSV</Heading>
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <input
                type="file"
                accept=".csv,text/csv"
                className="text-sm text-ui-fg-base"
                onChange={async (event) => {
                  const file = event.target.files?.[0];
                  if (!file) return;
                  setResult(null);
                  setError(null);
                  setRows(parseCsv(await file.text()));
                  setFileName(file.name);
                }}
              />
              {fileName ? (
                <Text size="small" className="text-ui-fg-subtle">
                  {fileName} · {usable.length} usable row{usable.length === 1 ? "" : "s"}
                </Text>
              ) : null}
            </div>
          </div>

          <div className="border-t border-ui-border-base pt-4">
            <Heading level="h2">2. Local images (only for image_file)</Heading>
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <input
                type="file"
                multiple
                accept="image/jpeg,image/png,image/webp,image/avif"
                className="text-sm text-ui-fg-base"
                onChange={(event) => {
                  const next = new Map<string, File>();
                  for (const file of Array.from(event.target.files ?? [])) {
                    const key = imageFileKey(file.name);
                    if (!key || next.has(key)) {
                      setError(`Duplicate or empty filename: ${file.name}`);
                      return;
                    }
                    next.set(key, file);
                  }
                  setImageFiles(next);
                  setResult(null);
                  event.target.value = "";
                }}
              />
              {imageFiles.size > 0 ? (
                <Text size="small" className="text-ui-fg-subtle">
                  {imageFiles.size} image{imageFiles.size === 1 ? "" : "s"} selected
                </Text>
              ) : null}
            </div>
          </div>

          <div className="border-t border-ui-border-base pt-4">
            <Button size="small" isLoading={busy} disabled={busy || usable.length === 0} onClick={() => void run()}>
              Update {usable.length} image{usable.length === 1 ? "" : "s"}
            </Button>
            {error ? <p className="mt-2 text-sm text-ui-fg-error">{error}</p> : null}
          </div>

          {result ? (
            <div className="border-t border-ui-border-base pt-4">
              <div className="flex flex-wrap items-center gap-3">
                <Heading level="h2">3. Results</Heading>
                <StatusBadge color="grey">
                  {result.totals.updated} updated · {result.totals.failed} failed
                </StatusBadge>
              </div>
              <div className="mt-3 overflow-x-auto rounded-lg border border-ui-border-base">
                <Table>
                  <Table.Header>
                    <Table.Row>
                      <Table.HeaderCell>Row</Table.HeaderCell>
                      <Table.HeaderCell>SKU</Table.HeaderCell>
                      <Table.HeaderCell>Status</Table.HeaderCell>
                      <Table.HeaderCell>Detail</Table.HeaderCell>
                    </Table.Row>
                  </Table.Header>
                  <Table.Body>
                    {result.results.map((row) => (
                      <Table.Row key={`${row.row}-${row.sku}`}>
                        <Table.Cell>{row.row}</Table.Cell>
                        <Table.Cell>{row.sku || "—"}</Table.Cell>
                        <Table.Cell>
                          <StatusBadge color={row.status === "updated" ? "green" : "red"}>
                            {row.status}
                          </StatusBadge>
                        </Table.Cell>
                        <Table.Cell>
                          {row.errors.length > 0 ? (
                            <span className="text-xs text-ui-fg-error">
                              {row.errors.join("; ")}
                            </span>
                          ) : row.product_id ? (
                            <Link
                              to={`/product-studio/${row.product_id}`}
                              className="text-xs font-medium text-ui-fg-interactive hover:underline"
                            >
                              Open product
                            </Link>
                          ) : (
                            "—"
                          )}
                        </Table.Cell>
                      </Table.Row>
                    ))}
                  </Table.Body>
                </Table>
              </div>
            </div>
          ) : null}
        </div>
      </Container>
    </div>
  );
}
