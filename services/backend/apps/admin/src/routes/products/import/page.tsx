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
  MAX_PRODUCT_VIDEO_SECONDS,
  checkLocalImage,
  checkLocalVideo,
  discardUploadedProductImage,
  imageFileKey,
  probeLocalVideoDuration,
  uploadProductImage,
  uploadProductVideo,
} from "../../../lib/product-images";
import { uploadsToDiscard } from "../../../lib/product-image-cleanup";

declare const __BACKEND_URL__: string;

const TEMPLATE_COLUMNS = [
  "product_title",
  "card_subtitle",
  "description",
  "category",
  "brand",
  "manufacturer",
  "model_number",
  "product_type",
  "hsn_code",
  "unit_of_measure",
  "image_url_1",
  "image_url_2",
  "image_url_3",
  "video_url",
  "tags",
  "specifications",
  "variant_name",
  "variant_sku",
  "variant_description",
  "seller",
  "b2c_list_price",
  "b2c_selling_price",
  "b2c_gst_inclusive",
  "b2b_list_price",
  "b2b_selling_price",
  "b2b_moq",
  "b2b_tiers",
  "stock_quantity",
  "channel",
  "cod_allowed",
  "fulfilment_mode",
  "pickup_point_name",
  "pickup_address_1",
  "pickup_address_2",
  "pickup_city",
  "pickup_state",
  "pickup_pincode",
  "pickup_phone",
  "pickup_hours",
  "image_file_1",
  "image_file_2",
  "image_file_3",
  "video_file",
];

const SAMPLE = [
  "AquaTek PPR Pipe 25mm 3m",
  "Hot-water PPR pipe",
  "Three-metre PPR pipe for hot and cold water lines.",
  "Basin Mixers & Taps",
  "AquaTek",
  "AquaTek Industries",
  "AT-PPR-25",
  "Pipe",
  "3917",
  "piece",
  "https://example.com/image-1.jpg",
  "https://example.com/image-2.jpg",
  "https://example.com/image-3.jpg",
  "",
  "plumbing;pipe",
  "Material=PPR|Length=3 m|Diameter=25 mm",
  "Default",
  "AQUATEK-PPR-25-3M",
  "Three-metre length",
  "BuildMaster Supplies",
  "1200",
  "999",
  "yes",
  "1100",
  "950",
  "5",
  "5:950|10:900",
  "50",
  "b2c",
  "yes",
  "both",
  "AquaTek Main Store",
  "12 Industrial Area",
  "",
  "Jaipur",
  "Rajasthan",
  "302001",
  "9876543210",
  "10:00-19:00",
  "",
  "",
  "",
  "",
];

const ROUTING_COLUMNS = [
  "seller",
  "variant_sku",
  "pickup_service_pincodes",
  "pickup_point_name",
  "pickup_address_1",
  "pickup_address_2",
  "pickup_city",
  "pickup_state",
  "pickup_pincode",
  "pickup_phone",
  "pickup_hours",
  "active",
];

const ROUTING_EXAMPLE_ROWS = [
  'BuildMaster Supplies,ANKUR-CEMENT-SHEET-2-0MTR,"302001-302020",Jaipur Main,12 Industrial Area,,Jaipur,Rajasthan,302001,9876543210,10:00-19:00,yes',
  'BuildMaster Supplies,ANKUR-CEMENT-SHEET-2-0MTR,"327001,327002",Banswara Depot,Main Market,,Banswara,Rajasthan,303302,9460021729,10:00-19:00,yes',
  'BuildMaster Supplies,,"302001-302020",Jaipur Main,12 Industrial Area,,Jaipur,Rajasthan,302001,9876543210,10:00-19:00,yes',
];

type RowResult = {
  row: number;
  sku: string;
  status: "ready" | "created" | "updated" | "failed";
  action?: "create" | "update";
  product_id?: string;
  errors: string[];
  media_committed?: boolean;
  routing_governed?: boolean;
  routing_note?: string;
};

type RoutingRowResult = {
  row: number;
  seller: string;
  seller_id: string | null;
  sku: string;
  service_pincodes: string;
  pincodes: number;
  default_route: boolean;
  active: boolean;
  pickup_point: string;
  status: "ready" | "applied" | "failed";
  errors: string[];
};

type RoutingResponse = {
  provided: boolean;
  mode: "merge" | "replace";
  totals: {
    rows: number;
    valid: number;
    invalid: number;
    route_rows: number;
    default_rows: number;
    pincodes: number;
  };
  results: RoutingRowResult[];
  errors: Array<{ row: number; column: string; message: string }>;
  warnings: string[];
  applied: {
    batch_id: string;
    points_created: number;
    points_reused: number;
    coverage_upserted: number;
    coverage_removed: number;
    pins_cleared: number;
  } | null;
};

type ImportResponse = {
  mode: "validate" | "apply";
  totals: { rows: number; created: number; updated: number; ready: number; failed: number };
  results: RowResult[];
  routing?: RoutingResponse;
};

/** Minimal RFC4180-ish CSV parser: quotes, escaped quotes, embedded commas. */
function parseCsv(text: string): Array<Record<string, string>> {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const normalized = text
    .replace(/^\uFEFF/, "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n");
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

const download = (name: string, content: string) => {
  const blob = new Blob([content], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  URL.revokeObjectURL(url);
};

/** Source of one local image, keyed by its lowercase basename. */
type LocalImageIndex = Map<string, File>;

export default function ProductImportPage() {
  const [rows, setRows] = useState<Array<Record<string, string>>>([]);
  const [fileName, setFileName] = useState("");
  const [routingRows, setRoutingRows] = useState<Array<Record<string, string>>>([]);
  const [routingFileName, setRoutingFileName] = useState("");
  const [routingMode, setRoutingMode] = useState<"merge" | "replace">("merge");
  const [imageFiles, setImageFiles] = useState<LocalImageIndex>(new Map());
  const [videoFiles, setVideoFiles] = useState<LocalImageIndex>(new Map());
  const [result, setResult] = useState<ImportResponse | null>(null);
  const [busy, setBusy] = useState<"validate" | "apply" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [masterBusy, setMasterBusy] = useState(false);
  const [routingMasterBusy, setRoutingMasterBusy] = useState(false);
  const [confirmApply, setConfirmApply] = useState(false);
  const [validatedAt, setValidatedAt] = useState<string | null>(null);
  const [appliedAt, setAppliedAt] = useState<string | null>(null);

  const backend = __BACKEND_URL__.replace(/\/$/, "");

  async function downloadMaster() {
    setMasterBusy(true);
    setError(null);
    try {
      const response = await fetch(`${backend}/admin/buildkart/product-export`, {
        method: "GET",
        credentials: "include",
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as { message?: string };
        throw new Error(body.message ?? `Request failed (${response.status}).`);
      }
      const csv = await response.text();
      download(`product-master-${new Date().toISOString().slice(0, 10)}.csv`, csv);
    } catch (caught) {
      setError((caught as Error).message);
    } finally {
      setMasterBusy(false);
    }
  }

  async function downloadRoutingMaster() {
    setRoutingMasterBusy(true);
    setError(null);
    try {
      const response = await fetch(
        `${backend}/admin/buildkart/pickup-routing-export`,
        { method: "GET", credentials: "include" },
      );
      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as { message?: string };
        throw new Error(body.message ?? `Request failed (${response.status}).`);
      }
      const csv = await response.text();
      download(
        `pickup-routing-master-${new Date().toISOString().slice(0, 10)}.csv`,
        csv,
      );
    } catch (caught) {
      setError((caught as Error).message);
    } finally {
      setRoutingMasterBusy(false);
    }
  }

  async function run(mode: "validate" | "apply") {
    if (rows.length === 0 && routingRows.length === 0) {
      setError("Choose a product CSV or a pickup pincode routing CSV first.");
      return;
    }
    setBusy(mode);
    setError(null);

    // One upload per unique file, shared by every row that references it.
    const uploadedByKey = new Map<string, { id: string; url: string; duration?: number }>();
    const keysByRow = new Map<number, Set<string>>();
    const addRowKey = (rowNumber: number, key: string) => {
      const keys = keysByRow.get(rowNumber) ?? new Set<string>();
      keys.add(key);
      keysByRow.set(rowNumber, keys);
    };
    let requestStarted = false;
    try {
      const approvedRowNumbers =
        mode === "apply" && result?.mode === "validate"
          ? new Set(
              result.results
                .filter((row) => row.status === "ready")
                .map((row) => row.row),
            )
          : null;
      const routingValidForApply =
        routingRows.length > 0 &&
        result?.mode === "validate" &&
        result.routing?.provided === true &&
        result.routing.totals.invalid === 0 &&
        result.routing.totals.valid > 0;
      if (
        mode === "apply" &&
        routingRows.length > 0 &&
        result?.mode === "validate" &&
        result.routing?.provided === true &&
        result.routing.totals.invalid > 0
      ) {
        throw new Error(
          "Fix the pickup pincode routing errors before importing.",
        );
      }
      if (
        mode === "apply" &&
        (!approvedRowNumbers || approvedRowNumbers.size === 0) &&
        !routingValidForApply
      ) {
        throw new Error("Run Validate and fix failed rows before importing.");
      }
      const payload = rows.map((row) => ({ ...row }));

      // Resolve local image/video references before the server sees the rows.
      for (const [index, row] of payload.entries()) {
        const rowNumber = index + 2;
        const rowApproved =
          mode !== "apply" || approvedRowNumbers === null || approvedRowNumbers.has(rowNumber);
        if (mode === "apply" && !rowApproved) {
          // Rows that failed Validate are not applied; leave their local files untouched.
          delete row.image_file;
          delete row.variant_image_file;
          delete row.image_file_1;
          delete row.image_file_2;
          delete row.image_file_3;
          delete row.video_file;
          continue;
        }
        const targets = [
          { column: "image_file_1", urlColumn: "image_url_1" },
          { column: "image_file_2", urlColumn: "image_url_2" },
          { column: "image_file_3", urlColumn: "image_url_3" },
          { column: "image_file", urlColumn: "image_url" },
          { column: "variant_image_file", urlColumn: "variant_image_url" },
        ] as const;

        for (const target of targets) {
          const reference = (row[target.column] ?? "").trim();
          if (!reference) continue;

          if ((row[target.urlColumn] ?? "").trim()) {
            throw new Error(
              `Row ${rowNumber}: provide either ${target.urlColumn} or ${target.column}, not both.`,
            );
          }

          const key = imageFileKey(reference);
          const file = imageFiles.get(key);
          if (!file) {
            throw new Error(
              `Row ${rowNumber}: no selected image matches "${reference}".`,
            );
          }
          const problem = checkLocalImage(file);
          if (problem) throw new Error(`Row ${rowNumber}: ${problem}`);

          if (mode === "apply" && rowApproved) {
            let uploaded = uploadedByKey.get(key);
            if (!uploaded) {
              uploaded = await uploadProductImage(file);
              uploadedByKey.set(key, uploaded);
            }
            row[target.urlColumn] = uploaded.url;
            addRowKey(rowNumber, key);
          }
        }

        const videoReference = (row.video_file ?? "").trim();
        if (videoReference) {
          if ((row.video_url ?? "").trim()) {
            throw new Error(
              `Row ${rowNumber}: provide either video_url or video_file, not both.`,
            );
          }
          const key = imageFileKey(videoReference);
          const file = videoFiles.get(key);
          if (!file) {
            throw new Error(`Row ${rowNumber}: no selected video matches "${videoReference}".`);
          }
          const problem = checkLocalVideo(file);
          if (problem) throw new Error(`Row ${rowNumber}: ${problem}`);
          const probed = await probeLocalVideoDuration(file);
          if (probed !== null && probed > MAX_PRODUCT_VIDEO_SECONDS) {
            throw new Error(
              `Row ${rowNumber}: ${file.name} is ${probed.toFixed(1)}s; videos must be 5 seconds or shorter.`,
            );
          }
          if (mode === "apply" && rowApproved) {
            let uploaded = uploadedByKey.get(key);
            if (!uploaded) {
              const video = await uploadProductVideo(file);
              uploaded = { id: video.id, url: video.url, duration: video.duration_seconds };
              uploadedByKey.set(key, uploaded);
            }
            row.video_url = uploaded.url;
            if (uploaded.duration) row.video_duration_seconds = String(uploaded.duration);
            addRowKey(rowNumber, key);
          }
        }

        // These columns describe files on the operator's machine. They are not
        // product data and must never be stored or sent to the API route.
        delete row.image_file;
        delete row.variant_image_file;
        delete row.image_file_1;
        delete row.image_file_2;
        delete row.image_file_3;
        delete row.video_file;
      }

      requestStarted = true;
      const response = await fetch(`${backend}/admin/buildkart/product-import`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode,
          rows: payload,
          ...(mode === "apply" && approvedRowNumbers
            ? { approved_rows: Array.from(approvedRowNumbers) }
            : {}),
          ...(routingRows.length > 0
            ? {
                routing_rows: routingRows,
                routing_mode: routingMode,
                routing_filename: routingFileName,
              }
            : {}),
        }),
      });
      const body = (await response.json().catch(() => ({}))) as
        | ImportResponse
        | { message?: string };
      if (!response.ok) {
        throw new Error(
          (body as { message?: string }).message ?? `Request failed (${response.status}).`,
        );
      }

      const applied = body as ImportResponse;
      setResult(applied);
      if (mode === "validate") {
        setValidatedAt(new Date().toLocaleTimeString());
        setAppliedAt(null);
      } else {
        setAppliedAt(new Date().toLocaleTimeString());
      }

      // Only delete uploads that no successfully created row references: a
      // shared image may still be used by a row that succeeded.
      if (mode === "apply") {
        const discard = uploadsToDiscard({
          uploadsByKey: uploadedByKey,
          keysByRow,
          results: applied.results,
          successStatuses: ["created", "updated"],
        });
        for (const id of discard) {
          await discardUploadedProductImage(id);
        }
      }
    } catch (caught) {
      // Only discard uploads when we failed before the API request was sent. After the request
      // starts the server may already have stored media for some rows.
      if (!requestStarted) {
        for (const uploaded of uploadedByKey.values()) {
          await discardUploadedProductImage(uploaded.id);
        }
      }
      setError((caught as Error).message);
    } finally {
      setBusy(null);
    }
  }

  const selectImages = (files: FileList | null) => {
    const next: LocalImageIndex = new Map();
    for (const file of Array.from(files ?? [])) {
      const key = imageFileKey(file.name);
      if (!key || next.has(key)) {
        setError(
          key
            ? `Two selected images share the name "${file.name}". Keep one per filename.`
            : "Every selected image needs a filename.",
        );
        return;
      }
      next.set(key, file);
    }
    setImageFiles(next);
    setResult(null);
    setValidatedAt(null);
    setAppliedAt(null);
    setConfirmApply(false);
    setError(null);
  };

  const selectVideos = async (files: FileList | null) => {
    const next: LocalImageIndex = new Map();
    for (const file of Array.from(files ?? [])) {
      const key = imageFileKey(file.name);
      if (!key || next.has(key)) {
        setError(
          key
            ? `Two selected videos share the name "${file.name}". Keep one per filename.`
            : "Every selected video needs a filename.",
        );
        return;
      }
      const problem = checkLocalVideo(file);
      if (problem) {
        setError(problem);
        return;
      }
      const duration = await probeLocalVideoDuration(file);
      if (duration !== null && duration > MAX_PRODUCT_VIDEO_SECONDS) {
        setError(
          `${file.name}: videos must be 5 seconds or shorter (this file is ${duration.toFixed(1)}s).`,
        );
        return;
      }
      next.set(key, file);
    }
    setVideoFiles(next);
    setResult(null);
    setValidatedAt(null);
    setAppliedAt(null);
    setConfirmApply(false);
    setError(null);
  };

  const failures = result?.results.filter((row) => row.status === "failed") ?? [];
  const routingProvided = routingRows.length > 0;
  const routingValidated =
    routingProvided &&
    result?.mode === "validate" &&
    result.routing?.provided === true;
  const routingReady =
    routingValidated &&
    result.routing!.totals.invalid === 0 &&
    result.routing!.totals.valid > 0;
  // Failed rows are skipped; valid rows can still be imported. When a routing CSV
  // is attached it must validate cleanly before Apply is allowed.
  const canImport =
    result?.mode === "validate" &&
    (result.totals.ready > 0 || routingReady) &&
    (!routingProvided ||
      (result.routing?.provided === true && result.routing.totals.invalid === 0));
  const routingApplyCount = result?.routing?.provided ? result.routing.totals.rows : 0;
  const applyLabel = appliedAt
    ? "Done"
    : result?.mode === "validate"
      ? `Import / update ${
          [
            result.totals.ready > 0
              ? `${result.totals.ready} row${result.totals.ready === 1 ? "" : "s"}`
              : null,
            routingApplyCount > 0
              ? `${routingApplyCount} routing row${routingApplyCount === 1 ? "" : "s"}`
              : null,
          ]
            .filter(Boolean)
            .join(" + ") || "0 rows"
        }`
      : "Import / update";

  return (
    <div className="flex flex-col gap-y-3 pb-24">
      <Container className="p-0">
        <div className="flex flex-col gap-4 px-6 py-5 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0">
            <Heading level="h1">Import products</Heading>
            <Text size="small" className="mt-1 max-w-3xl text-ui-fg-subtle">
              Create new products or update existing SKUs from one CSV. Each row creates
              a product when its SKU is new, or updates the existing product when the
              SKU already exists: provided cells replace the current value and blank
              cells keep it. Download master to get every live SKU with its current
              values and status.
            </Text>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Link to="/products">
              <Button size="small" variant="secondary">
                Back to products
              </Button>
            </Link>
          </div>
        </div>
      </Container>

      <Container className="p-0">
        <div className="flex flex-col gap-4 px-6 py-5">
          <div>
            <Heading level="h2">1. Template</Heading>
            <Text size="small" className="mt-1 text-ui-fg-subtle">
              One row creates a new product or updates the existing SKU.{" "}
              <strong>Download master</strong> lists every live SKU with prices, seller,
              stock and status columns; edit it and upload it back to update.
              <br />
              <strong>COD:</strong> <code>cod_allowed</code> is <code>yes</code> or{" "}
              <code>no</code> per product and seller offer (blank keeps the current value;
              new rows default to <code>yes</code>). If any item in a cart has{" "}
              <code>no</code>, cash on delivery and cash/UPI at pickup are blocked for the
              whole cart.
              <br />
              <strong>Fulfilment:</strong> <code>fulfilment_mode</code> is{" "}
              <code>both</code>, <code>delivery_only</code> or <code>pickup_only</code>{" "}
              (blank keeps the current mode; new rows default to both). For{" "}
              <code>both</code> or <code>pickup_only</code>, pickup details are required:{" "}
              <code>pickup_point_name</code>, <code>pickup_address_1</code>,{" "}
              <code>pickup_city</code>, <code>pickup_state</code> and{" "}
              <code>pickup_pincode</code> (optional: <code>pickup_address_2</code>,{" "}
              <code>pickup_phone</code>, <code>pickup_hours</code>). Existing seller
              pickup points with the same address are reused; otherwise a new
              seller-scoped point is created. <code>delivery_only</code> ignores pickup
              cells and clears the product's pickup point. Keep fulfilment cells identical
              on every row of the same product.
              <br />
              <strong>Pickup pincode routing (optional companion CSV):</strong> map buyer
              pincodes to pickup addresses per seller/SKU. Columns:{" "}
              <code>seller</code>, <code>variant_sku</code> (blank = seller-wide),{" "}
              <code>pickup_service_pincodes</code> (comma/pipe separated, ranges like{" "}
              <code>302001-302020</code>, blank = default fallback route),{" "}
              <code>pickup_point_name</code>, <code>pickup_address_1</code>,{" "}
              <code>pickup_address_2</code>, <code>pickup_city</code>,{" "}
              <code>pickup_state</code>, <code>pickup_pincode</code> (the pickup
              location&apos;s own PIN, separate from service pincodes),{" "}
              <code>pickup_phone</code>, <code>pickup_hours</code>, <code>active</code>.
              When a seller/SKU has pincode routing, pickup cells on the product row must
              match an active covered point, never create single pins, and never add
              coverage. To add a fallback for that seller/SKU, include a routing row here
              with <code>pickup_service_pincodes</code> blank. Precedence: SKU+buyer
              pincode, seller+buyer pincode, SKU default, seller default, then product pin
              only for SKUs without routing.
            </Text>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button
                size="small"
                variant="secondary"
                isLoading={masterBusy}
                onClick={() => void downloadMaster()}
                data-testid="download-master"
              >
                Download master (SKU status)
              </Button>
              <Button
                size="small"
                variant="secondary"
                onClick={() =>
                  download("product-import-template.csv", TEMPLATE_COLUMNS.join(",") + "\n")
                }
              >
                Download empty template
              </Button>
              <Button
                size="small"
                variant="secondary"
                onClick={() =>
                  download(
                    "product-import-example.csv",
                    `${TEMPLATE_COLUMNS.join(",")}\n${SAMPLE.map((value) =>
                      /[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value,
                    ).join(",")}\n`,
                  )
                }
              >
                Download with example row
              </Button>
              <Button
                size="small"
                variant="secondary"
                isLoading={routingMasterBusy}
                onClick={() => void downloadRoutingMaster()}
                data-testid="download-routing-master"
              >
                Download pickup routing master
              </Button>
              <Button
                size="small"
                variant="secondary"
                data-testid="download-routing-template"
                onClick={() =>
                  download(
                    "pickup-routing-template.csv",
                    ROUTING_COLUMNS.join(",") + "\n",
                  )
                }
              >
                Download pickup routing template
              </Button>
              <Button
                size="small"
                variant="secondary"
                data-testid="download-routing-example"
                onClick={() =>
                  download(
                    "pickup-routing-example.csv",
                    `${ROUTING_COLUMNS.join(",")}\n${ROUTING_EXAMPLE_ROWS.join("\n")}\n`,
                  )
                }
              >
                Pickup routing with example rows
              </Button>
            </div>
          </div>

          <div className="border-t border-ui-border-base pt-4">
            <Heading level="h2">2. Upload</Heading>
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <input
                type="file"
                accept=".csv,text/csv"
                onChange={async (event) => {
                  const file = event.target.files?.[0];
                  if (!file) return;
                  setResult(null);
                  setValidatedAt(null);
                  setAppliedAt(null);
                  setConfirmApply(false);
                  setError(null);
                  const text = await file.text();
                  const parsed = parseCsv(text);
                  setRows(parsed);
                  setFileName(file.name);
                }}
                className="text-sm text-ui-fg-base"
              />
              {fileName ? (
                <Text size="small" className="text-ui-fg-subtle">
                  {fileName} · {rows.length} row{rows.length === 1 ? "" : "s"}
                </Text>
              ) : null}
            </div>
            {rows.length > 0 ? (
              <div className="mt-3 overflow-x-auto rounded-lg border border-ui-border-base">
                <Table>
                  <Table.Header>
                    <Table.Row>
                      <Table.HeaderCell>Row</Table.HeaderCell>
                      <Table.HeaderCell>Product</Table.HeaderCell>
                      <Table.HeaderCell>SKU</Table.HeaderCell>
                      <Table.HeaderCell>Seller</Table.HeaderCell>
                      <Table.HeaderCell>B2C</Table.HeaderCell>
                      <Table.HeaderCell>COD</Table.HeaderCell>
                    </Table.Row>
                  </Table.Header>
                  <Table.Body>
                    {rows.slice(0, 20).map((row, index) => (
                      <Table.Row key={index}>
                        <Table.Cell>{index + 2}</Table.Cell>
                        <Table.Cell>{row.product_title || "—"}</Table.Cell>
                        <Table.Cell>{row.variant_sku || "—"}</Table.Cell>
                        <Table.Cell>{row.seller || "—"}</Table.Cell>
                        <Table.Cell>
                          {row.b2c_selling_price ? `₹${row.b2c_selling_price}` : "—"}
                        </Table.Cell>
                        <Table.Cell>
                          {row.cod_allowed ? row.cod_allowed : "keep current (new: yes)"}
                        </Table.Cell>
                      </Table.Row>
                    ))}
                  </Table.Body>
                </Table>
              </div>
            ) : null}

            <div
              className="mt-4 border-t border-ui-border-base pt-4"
              data-testid="routing-upload-section"
            >
              <Text size="small" weight="plus" className="text-ui-fg-base">
                Pickup pincode routing CSV (optional)
              </Text>
              <Text size="xsmall" className="mt-1 block max-w-3xl text-ui-fg-subtle">
                Map buyer/delivery pincodes to pickup addresses. Leave{" "}
                <code>pickup_service_pincodes</code> blank for a default fallback route,
                or leave <code>variant_sku</code> blank for a seller-wide route. Multiple
                pincodes/ranges are comma or pipe separated (max 500 pincodes per row).{" "}
                <code>pickup_pincode</code> is the pickup location&apos;s own PIN, not the
                buyer pincodes.
              </Text>
              <div className="mt-3 flex flex-wrap items-center gap-3">
                <input
                  type="file"
                  accept=".csv,text/csv"
                  data-testid="routing-file-input"
                  onChange={async (event) => {
                    const file = event.target.files?.[0];
                    if (!file) return;
                    setResult(null);
                    setValidatedAt(null);
                    setAppliedAt(null);
                    setConfirmApply(false);
                    setError(null);
                    const text = await file.text();
                    setRoutingRows(parseCsv(text));
                    setRoutingFileName(file.name);
                  }}
                  className="text-sm text-ui-fg-base"
                />
                {routingFileName ? (
                  <Text size="small" className="text-ui-fg-subtle">
                    {routingFileName} — {routingRows.length} row
                    {routingRows.length === 1 ? "" : "s"}
                  </Text>
                ) : null}
                <label className="flex items-center gap-2 text-sm text-ui-fg-base">
                  <span>Upload mode</span>
                  <select
                    value={routingMode}
                    data-testid="routing-mode"
                    onChange={(event) => {
                      setRoutingMode(event.target.value === "replace" ? "replace" : "merge");
                      setResult(null);
                      setValidatedAt(null);
                      setAppliedAt(null);
                      setConfirmApply(false);
                    }}
                    className="h-8 rounded-md border border-ui-border-base bg-ui-bg-field px-2 text-sm text-ui-fg-base"
                  >
                    <option value="merge">Merge (upsert listed routes)</option>
                    <option value="replace">Replace (replace seller coverage)</option>
                  </select>
                </label>
              </div>
              {routingRows.length > 0 ? (
                <div className="mt-3 overflow-x-auto rounded-lg border border-ui-border-base">
                  <Table>
                    <Table.Header>
                      <Table.Row>
                        <Table.HeaderCell>Row</Table.HeaderCell>
                        <Table.HeaderCell>Seller</Table.HeaderCell>
                        <Table.HeaderCell>SKU</Table.HeaderCell>
                        <Table.HeaderCell>Service pincodes</Table.HeaderCell>
                        <Table.HeaderCell>Pickup point</Table.HeaderCell>
                        <Table.HeaderCell>City / PIN</Table.HeaderCell>
                        <Table.HeaderCell>Active</Table.HeaderCell>
                      </Table.Row>
                    </Table.Header>
                    <Table.Body>
                      {routingRows.slice(0, 10).map((row, index) => (
                        <Table.Row key={index}>
                          <Table.Cell>{index + 2}</Table.Cell>
                          <Table.Cell>{row.seller || "—"}</Table.Cell>
                          <Table.Cell>{row.variant_sku || "All SKUs"}</Table.Cell>
                          <Table.Cell>
                            {row.pickup_service_pincodes || "(default route)"}
                          </Table.Cell>
                          <Table.Cell>{row.pickup_point_name || "—"}</Table.Cell>
                          <Table.Cell>
                            {[row.pickup_city, row.pickup_pincode].filter(Boolean).join(" ") || "—"}
                          </Table.Cell>
                          <Table.Cell>{row.active || "yes"}</Table.Cell>
                        </Table.Row>
                      ))}
                    </Table.Body>
                  </Table>
                </div>
              ) : null}
            </div>
          </div>

          <div className="border-t border-ui-border-base pt-4">
            <Heading level="h2">3. Images and video from this computer (optional)</Heading>
            <Text size="small" className="mt-1 max-w-3xl text-ui-fg-subtle">
              Put filenames in the row&apos;s <code>image_file_1</code>,{" "}
              <code>image_file_2</code>, <code>image_file_3</code> and{" "}
              <code>video_file</code> columns and select the matching files here. Each
              SKU can have up to 3 images and one MP4 video of 5 seconds or shorter.
              Select a file here <strong>or</strong> paste a hosted URL, not both. Files
              are uploaded only when you click Import.
            </Text>
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <input
                type="file"
                multiple
                accept="image/jpeg,image/png,image/webp,image/avif"
                onChange={(event) => {
                  selectImages(event.target.files);
                  event.target.value = "";
                }}
                className="text-sm text-ui-fg-base"
              />
              {imageFiles.size > 0 ? (
                <Text size="small" className="text-ui-fg-subtle">
                  {imageFiles.size} image{imageFiles.size === 1 ? "" : "s"} selected
                </Text>
              ) : null}
            </div>
            {imageFiles.size > 0 ? (
              <ul className="mt-2 flex flex-wrap gap-2 text-xs text-ui-fg-subtle">
                {Array.from(imageFiles.keys())
                  .sort()
                  .map((name) => (
                    <li
                      key={name}
                      className="rounded-md border border-ui-border-base px-2 py-1"
                    >
                      {name}
                    </li>
                  ))}
              </ul>
            ) : null}
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <input
                type="file"
                multiple
                accept="video/mp4"
                onChange={(event) => {
                  void selectVideos(event.target.files);
                  event.target.value = "";
                }}
                className="text-sm text-ui-fg-base"
                data-testid="import-video-files"
              />
              {videoFiles.size > 0 ? (
                <Text size="small" className="text-ui-fg-subtle">
                  {videoFiles.size} video{videoFiles.size === 1 ? "" : "s"} selected
                </Text>
              ) : null}
            </div>
            {videoFiles.size > 0 ? (
              <ul className="mt-2 flex flex-wrap gap-2 text-xs text-ui-fg-subtle">
                {Array.from(videoFiles.keys())
                  .sort()
                  .map((name) => (
                    <li
                      key={name}
                      className="rounded-md border border-ui-border-base px-2 py-1"
                    >
                      {name}
                    </li>
                  ))}
              </ul>
            ) : null}
          </div>

          <div className="border-t border-ui-border-base pt-4">
            <div className="flex flex-wrap gap-2">
              <Button
                size="small"
                variant="secondary"
                isLoading={busy === "validate"}
                disabled={(rows.length === 0 && routingRows.length === 0) || busy !== null}
                onClick={() => void run("validate")}
                data-testid="import-validate"
              >
                Validate
              </Button>
              <Button
                size="small"
                isLoading={busy === "apply"}
                disabled={!canImport || busy !== null}
                onClick={() => setConfirmApply(true)}
                data-testid="import-apply"
              >
                {applyLabel}
              </Button>
            </div>
            {error ? (
              <p className="mt-2 text-sm text-ui-fg-error">{error}</p>
            ) : null}
            {result?.mode === "validate" && result.totals.ready > 0 ? (
              <div
                role="status"
                data-testid="import-validate-status"
                className="mt-3 flex flex-wrap items-center gap-2 rounded-md border border-ui-border-base bg-ui-bg-subtle px-3 py-2"
              >
                <StatusBadge color="orange">Validated — not saved yet</StatusBadge>
                <Text size="small" className="text-ui-fg-subtle">
                  {result.totals.ready} row{result.totals.ready === 1 ? "" : "s"} ready
                  {validatedAt ? ` (checked at ${validatedAt})` : ""}. Click{" "}
                  <strong>Import / update {result.totals.ready} row{result.totals.ready === 1 ? "" : "s"}</strong>{" "}
                  and confirm to save the changes.
                </Text>
              </div>
            ) : null}
            {result?.mode === "validate" &&
            result.totals.ready === 0 &&
            !routingReady ? (
              <div
                role="status"
                data-testid="import-validate-status"
                className="mt-3 flex flex-wrap items-center gap-2 rounded-md border border-ui-border-base bg-ui-bg-subtle px-3 py-2"
              >
                <StatusBadge color="red">✗ Not valid</StatusBadge>
                <Text size="small" className="text-ui-fg-subtle">
                  No rows are ready to import. Fix the failed rows below, upload the CSV and Validate again.
                </Text>
              </div>
            ) : null}
            {result?.mode === "validate" && result.routing?.provided ? (
              <div
                role="status"
                data-testid="routing-validate-status"
                className="mt-3 flex flex-wrap items-center gap-2 rounded-md border border-ui-border-base bg-ui-bg-subtle px-3 py-2"
              >
                <StatusBadge
                  color={result.routing.totals.invalid > 0 ? "red" : "orange"}
                >
                  {result.routing.totals.invalid > 0
                    ? "Pickup routing not valid"
                    : "Pickup routing validated — not saved yet"}
                </StatusBadge>
                <Text size="small" className="text-ui-fg-subtle">
                  {result.routing.totals.valid} of {result.routing.totals.rows} routing row
                  {result.routing.totals.rows === 1 ? "" : "s"} ready (
                  {result.routing.totals.route_rows} pincode route row
                  {result.routing.totals.route_rows === 1 ? "" : "s"},{" "}
                  {result.routing.totals.default_rows} default row
                  {result.routing.totals.default_rows === 1 ? "" : "s"},{" "}
                  {result.routing.totals.pincodes} buyer pincode
                  {result.routing.totals.pincodes === 1 ? "" : "s"}
                  {result.routing.totals.invalid > 0
                    ? `, ${result.routing.totals.invalid} with errors`
                    : ""}
                  ) · mode {result.routing.mode}.
                </Text>
              </div>
            ) : null}
            {result?.mode === "apply" ? (
              <div
                role="status"
                data-testid="import-done-status"
                className="mt-3 flex flex-wrap items-center gap-2 rounded-md border border-ui-border-base bg-ui-bg-subtle px-3 py-2"
              >
                <StatusBadge color={result.totals.failed > 0 ? "orange" : "green"}>
                  {result.totals.failed > 0 ? "✓ Saved with skipped rows" : "✓ Done — saved"}
                </StatusBadge>
                <Text size="small" className="text-ui-fg-subtle">
                  {result.totals.created} created · {result.totals.updated} updated
                  {result.totals.failed > 0 ? ` · ${result.totals.failed} skipped` : ""}
                  {result.routing?.applied
                    ? ` · ${result.routing.applied.coverage_upserted} pickup coverage row(s) written`
                    : ""}
                  {appliedAt ? ` · saved at ${appliedAt}` : ""}. The changes are live.
                </Text>
              </div>
            ) : null}
          </div>

          {result ? (
            <div className="border-t border-ui-border-base pt-4">
              <div className="flex flex-wrap items-center gap-3">
                <Heading level="h2">4. Results</Heading>
                <StatusBadge color="grey">
                  {result.totals.created} created · {result.totals.updated} updated ·{" "}
                  {result.totals.ready} ready · {result.totals.failed} failed
                </StatusBadge>
                {result.mode === "apply" ? (
                  <StatusBadge color={result.totals.failed > 0 ? "orange" : "green"}>
                    {result.totals.failed > 0 ? "✓ Applied (some skipped)" : "✓ Applied"}
                  </StatusBadge>
                ) : result.totals.ready > 0 || routingReady ? (
                  <StatusBadge color="orange">Not saved yet</StatusBadge>
                ) : null}
                {failures.length > 0 ? (
                  <Button
                    size="small"
                    variant="secondary"
                    onClick={() =>
                      download(
                        "product-import-errors.csv",
                        `row,sku,errors\n${failures
                          .map(
                            (row) =>
                              `${row.row},${row.sku},"${row.errors.join("; ").replace(/"/g, '""')}"`,
                          )
                          .join("\n")}\n`,
                      )
                    }
                  >
                    Download errors
                  </Button>
                ) : null}
              </div>
              {result.results.some((row) => row.routing_governed) ? (
                <div className="mt-3 rounded-lg border border-ui-border-base bg-ui-bg-subtle px-3 py-2 text-xs text-ui-fg-subtle">
                  Pickup pincode routing governs one or more rows in this file. Pickup columns on
                  those rows are checked against the seller&apos;s covered pickup points, never
                  create single pins and never add coverage; change pickup serviceability
                  through the Pickup pincode routing CSV.
                </div>
              ) : null}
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
                          <StatusBadge
                            color={
                              row.status === "failed"
                                ? "red"
                                : row.status === "created" || row.status === "updated"
                                  ? "green"
                                  : "blue"
                            }
                          >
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
                          ) : row.action === "update" ? (
                            <span className="text-xs text-ui-fg-subtle">
                              Will update existing SKU
                            </span>
                          ) : row.action === "create" ? (
                            <span className="text-xs text-ui-fg-subtle">
                              Will create new product
                            </span>
                          ) : (
                            "—"
                          )}
                          {row.errors.length === 0 && row.routing_note ? (
                            <div className="mt-1 text-xs text-ui-fg-subtle">
                              {row.routing_note}
                            </div>
                          ) : null}
                          {row.routing_governed &&
                          row.errors.some((message) =>
                            message.includes("Pickup pincode routing is configured"),
                          ) ? (
                            <button
                              type="button"
                              className="mt-1 block text-xs text-ui-fg-interactive underline"
                              onClick={() =>
                                download(
                                  "pickup-routing-template.csv",
                                  ROUTING_COLUMNS.join(",") + "\n",
                                )
                              }
                            >
                              Download pickup routing template
                            </button>
                          ) : null}
                        </Table.Cell>
                      </Table.Row>
                    ))}
                  </Table.Body>
                </Table>
              </div>

              {result.routing?.provided ? (
                <div
                  className="mt-4 border-t border-ui-border-base pt-4"
                  data-testid="routing-results"
                >
                  <div className="flex flex-wrap items-center gap-3">
                    <Heading level="h2">Pickup pincode routing</Heading>
                    <StatusBadge
                      color={result.routing.totals.invalid > 0 ? "red" : "grey"}
                    >
                      {result.routing.totals.valid} ready · {result.routing.totals.invalid} failed
                    </StatusBadge>
                    {result.mode === "apply" && result.routing.applied ? (
                      <StatusBadge color="green">✓ Applied</StatusBadge>
                    ) : result.mode === "validate" &&
                      result.routing.totals.invalid === 0 &&
                      result.routing.totals.valid > 0 ? (
                      <StatusBadge color="orange">Not saved yet</StatusBadge>
                    ) : null}
                  </div>
                  {result.routing.applied ? (
                    <Text
                      size="small"
                      className="mt-2 block text-ui-fg-subtle"
                      data-testid="routing-applied-summary"
                    >
                      Batch {result.routing.applied.batch_id}:{" "}
                      {result.routing.applied.coverage_upserted} coverage row
                      {result.routing.applied.coverage_upserted === 1 ? "" : "s"} written,{" "}
                      {result.routing.applied.points_created} point
                      {result.routing.applied.points_created === 1 ? "" : "s"} created,{" "}
                      {result.routing.applied.points_reused} reused,{" "}
                      {result.routing.applied.coverage_removed} removed,{" "}
                      {result.routing.applied.pins_cleared} product pin
                      {result.routing.applied.pins_cleared === 1 ? "" : "s"} cleared · mode{" "}
                      {result.routing.mode}.
                    </Text>
                  ) : null}
                  {result.routing.warnings.length > 0 ? (
                    <ul className="mt-2 list-disc pl-5 text-xs text-ui-fg-subtle">
                      {result.routing.warnings.map((warning, index) => (
                        <li key={index}>{warning}</li>
                      ))}
                    </ul>
                  ) : null}
                  <div className="mt-3 overflow-x-auto rounded-lg border border-ui-border-base">
                    <Table>
                      <Table.Header>
                        <Table.Row>
                          <Table.HeaderCell>Row</Table.HeaderCell>
                          <Table.HeaderCell>Seller</Table.HeaderCell>
                          <Table.HeaderCell>SKU</Table.HeaderCell>
                          <Table.HeaderCell>Service pincodes</Table.HeaderCell>
                          <Table.HeaderCell>Pickup point</Table.HeaderCell>
                          <Table.HeaderCell>Status</Table.HeaderCell>
                          <Table.HeaderCell>Detail</Table.HeaderCell>
                        </Table.Row>
                      </Table.Header>
                      <Table.Body>
                        {result.routing.results.map((row) => (
                          <Table.Row key={`routing-${row.row}`}>
                            <Table.Cell>{row.row}</Table.Cell>
                            <Table.Cell>{row.seller || "—"}</Table.Cell>
                            <Table.Cell>{row.sku || "All SKUs"}</Table.Cell>
                            <Table.Cell>
                              {row.default_route
                                ? "(default route)"
                                : `${row.service_pincodes} (${row.pincodes})`}
                            </Table.Cell>
                            <Table.Cell>{row.pickup_point || "—"}</Table.Cell>
                            <Table.Cell>
                              <StatusBadge
                                color={
                                  row.status === "failed"
                                    ? "red"
                                    : row.status === "applied"
                                      ? "green"
                                      : "blue"
                                }
                              >
                                {row.status}
                              </StatusBadge>
                            </Table.Cell>
                            <Table.Cell>
                              {row.errors.length > 0 ? (
                                <span className="text-xs text-ui-fg-error">
                                  {row.errors.join("; ")}
                                </span>
                              ) : (
                                <span className="text-xs text-ui-fg-subtle">
                                  {row.active ? "Active" : "Inactive"}
                                </span>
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
          ) : null}
        </div>
      </Container>
      {confirmApply && result?.mode === "validate" ? (
        <div
          className="fixed inset-0 z-[999] flex items-center justify-center bg-black/40 p-4"
          role="presentation"
          onClick={() => {
            if (busy === null) setConfirmApply(false);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="import-confirm-title"
            data-testid="import-confirm-dialog"
            className="w-full max-w-lg rounded-lg border border-ui-border-base bg-ui-bg-base p-5 shadow-xl"
            onClick={(event) => event.stopPropagation()}
          >
            <h2
              id="import-confirm-title"
              className="text-lg font-semibold text-ui-fg-base"
            >
              Confirm import / update
            </h2>
            <Text size="small" className="mt-2 block text-ui-fg-subtle">
              You are about to apply{" "}
              <strong>{result.totals.ready} ready product row{result.totals.ready === 1 ? "" : "s"}</strong>
              {result.routing?.provided && result.routing.totals.valid > 0 ? (
                <>
                  {" "}and{" "}
                  <strong>{result.routing.totals.valid} pickup routing row{result.routing.totals.valid === 1 ? "" : "s"}</strong>
                </>
              ) : null}
              {fileName ? ` from “${fileName}”` : ""}
              {routingFileName ? ` and “${routingFileName}”` : ""} to the live catalogue.
              Prices, stock, fulfilment and product fields will be saved immediately.
              {result.totals.failed > 0
                ? ` ${result.totals.failed} failed row${result.totals.failed === 1 ? "" : "s"} will be skipped.`
                : ""}
            </Text>
            <div className="mt-3 rounded-md border border-ui-border-base bg-ui-bg-subtle p-3">
              <Text size="xsmall" className="text-ui-fg-subtle">
                Validate only checked the file — nothing has been saved yet. Confirm below to
                apply the changes.
              </Text>
            </div>
            <div className="mt-4 flex flex-wrap justify-end gap-2">
              <Button
                size="small"
                variant="secondary"
                disabled={busy !== null}
                onClick={() => setConfirmApply(false)}
              >
                Cancel
              </Button>
              <Button
                size="small"
                isLoading={busy === "apply"}
                disabled={busy !== null}
                data-testid="import-confirm-apply"
                onClick={() => {
                  setConfirmApply(false);
                  void run("apply");
                }}
              >
                ✓ Yes, import / update {result.totals.ready} product row
                {result.totals.ready === 1 ? "" : "s"}
                {result.routing?.provided && result.routing.totals.valid > 0
                  ? ` + ${result.routing.totals.valid} routing row${result.routing.totals.valid === 1 ? "" : "s"}`
                  : ""}
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
