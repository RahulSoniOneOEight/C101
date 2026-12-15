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

type CsvRow = Record<string, string>;

type UpdateResult = {
  row: number;
  sku: string;
  status: "updated" | "failed";
  product_id?: string;
  errors: string[];
  media_committed?: boolean;
};

type UpdateResponse = {
  totals: { rows: number; updated: number; failed: number };
  results: UpdateResult[];
  warning?: string;
};

/** Minimal RFC4180-ish CSV parser: quotes, escaped quotes, embedded commas. */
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
const clean = (value: unknown) => String(value ?? "").trim();
const usesNewImageColumns = (row: CsvRow) =>
  ["image_url_1", "image_url_2", "image_url_3", "image_file_1", "image_file_2", "image_file_3"].some(
    (column) => clean(row[column]),
  );
const imageCellPair = (row: CsvRow, slot: 1 | 2 | 3): { url: string; file: string } => {
  if (usesNewImageColumns(row)) {
    return {
      url: clean(row[`image_url_${slot}`]),
      file: clean(row[`image_file_${slot}`]),
    };
  }
  if (slot === 1) return { url: clean(row.image_url), file: clean(row.image_file) };
  if (slot === 2) {
    return {
      url: clean(row.variant_image_url),
      file: clean(row.variant_image_file),
    };
  }
  return { url: "", file: "" };
};
const rowHasMedia = (row: CsvRow) => {
  const images = [1, 2, 3].some((slot) => {
    const pair = imageCellPair(row, slot as 1 | 2 | 3);
    return Boolean(pair.url || pair.file);
  });
  return images || Boolean(clean(row.video_url) || clean(row.video_file));
};

export default function ProductImageUpdatePage() {
  const [rows, setRows] = useState<CsvRow[]>([]);
  const [fileName, setFileName] = useState("");
  const [imageFiles, setImageFiles] = useState<Map<string, File>>(new Map());
  const [videoFiles, setVideoFiles] = useState<Map<string, File>>(new Map());
  const [result, setResult] = useState<UpdateResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const backend = __BACKEND_URL__.replace(/\/$/, "");
  const usable = rows.filter((row) => skuOf(row) && rowHasMedia(row));

  function selectImages(files: FileList | null) {
    const next = new Map<string, File>();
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
      const problem = checkLocalImage(file);
      if (problem) {
        setError(problem);
        return;
      }
      next.set(key, file);
    }
    setImageFiles(next);
    setResult(null);
    setError(null);
  }

  async function selectVideos(files: FileList | null) {
    const next = new Map<string, File>();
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
    setError(null);
  }

  async function run() {
    if (usable.length === 0) {
      setError("No rows with a SKU and an image or video.");
      return;
    }
    setBusy(true);
    setError(null);
    setResult(null);

    const uploadedByKey = new Map<string, { id: string; url: string; duration?: number }>();
    const keysByRow = new Map<number, Set<string>>();
    const addRowKey = (rowNumber: number, key: string) => {
      const keys = keysByRow.get(rowNumber) ?? new Set<string>();
      keys.add(key);
      keysByRow.set(rowNumber, keys);
    };

    let requestStarted = false;
    try {
      const payload: Array<Record<string, unknown>> = [];
      for (const [index, row] of usable.entries()) {
        const rowNumber = index + 2;
        const images: string[] = [];
        let imagesProvided = false;

        for (const slot of [1, 2, 3] as const) {
          const { url, file } = imageCellPair(row, slot);
          if (!url && !file) continue;
          imagesProvided = true;
          if (url && file) {
            throw new Error(
              `Row ${rowNumber}: provide either image_url_${slot} or image_file_${slot}, not both.`,
            );
          }
          if (url) {
            if (!/^https?:\/\//i.test(url)) {
              throw new Error(`Row ${rowNumber}: image_url_${slot} must be an http(s) URL.`);
            }
            images.push(url);
            continue;
          }
          const key = imageFileKey(file);
          const selected = imageFiles.get(key);
          if (!selected) {
            throw new Error(`Row ${rowNumber}: no selected image matches "${file}".`);
          }
          const problem = checkLocalImage(selected);
          if (problem) throw new Error(`Row ${rowNumber}: ${problem}`);
          let uploaded = uploadedByKey.get(key);
          if (!uploaded) {
            uploaded = await uploadProductImage(selected);
            uploadedByKey.set(key, uploaded);
          }
          images.push(uploaded.url);
          addRowKey(rowNumber, key);
        }

        let videoProvided = false;
        let videoUrl: string | undefined;
        let videoDuration: number | undefined;
        const rawVideoUrl = clean(row.video_url);
        const rawVideoFile = clean(row.video_file);
        if (rawVideoUrl || rawVideoFile) {
          videoProvided = true;
          if (rawVideoUrl && rawVideoFile) {
            throw new Error(`Row ${rowNumber}: provide either video_url or video_file, not both.`);
          }
          if (rawVideoUrl) {
            if (rawVideoUrl.toUpperCase() !== "REMOVE" && !/^https?:\/\//i.test(rawVideoUrl)) {
              throw new Error(`Row ${rowNumber}: video_url must be an http(s) URL or REMOVE.`);
            }
            videoUrl = rawVideoUrl;
          } else {
            const key = imageFileKey(rawVideoFile);
            const selected = videoFiles.get(key);
            if (!selected) {
              throw new Error(`Row ${rowNumber}: no selected video matches "${rawVideoFile}".`);
            }
            const problem = checkLocalVideo(selected);
            if (problem) throw new Error(`Row ${rowNumber}: ${problem}`);
            const probed = await probeLocalVideoDuration(selected);
            if (probed !== null && probed > MAX_PRODUCT_VIDEO_SECONDS) {
              throw new Error(
                `Row ${rowNumber}: ${selected.name} is ${probed.toFixed(1)}s; videos must be 5 seconds or shorter.`,
              );
            }
            let uploaded = uploadedByKey.get(key);
            if (!uploaded) {
              const video = await uploadProductVideo(selected);
              uploaded = { id: video.id, url: video.url, duration: video.duration_seconds };
              uploadedByKey.set(key, uploaded);
            }
            videoUrl = uploaded.url;
            videoDuration = uploaded.duration;
            addRowKey(rowNumber, key);
          }
        }

        payload.push({
          sku: skuOf(row),
          ...(imagesProvided ? { images } : {}),
          ...(videoProvided ? { video_url: videoUrl, video_duration_seconds: videoDuration } : {}),
        });
      }

      requestStarted = true;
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
      // Only discard uploads when we failed before the API request was sent. Once the request
      // started, the server may have committed some rows before a network/HTTP error, so deleting
      // uploads here could break media that is already referenced.
      if (!requestStarted) {
        for (const uploaded of uploadedByKey.values()) {
          await discardUploadedProductImage(uploaded.id);
        }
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
            <Heading level="h1">Update product media</Heading>
            <Text size="small" className="mt-1 max-w-3xl text-ui-fg-subtle">
              Replace the images and/or short video for existing SKUs in one file. Each
              SKU can have up to 3 images (image 1 is the cover) and one MP4 video of 5
              seconds or shorter. Price, stock, status and offers are untouched. Use{" "}
              <code>variant_sku</code> (or <code>sku</code>) plus{" "}
              <code>image_url_1</code>…<code>image_url_3</code>,{" "}
              <code>video_url</code>, or the matching <code>image_file_N</code> /{" "}
              <code>video_file</code> columns. Legacy <code>image_url</code> /{" "}
              <code>image_file</code> still work as image 1.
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
            <Heading level="h2">2. Local files (only for image_file_N / video_file)</Heading>
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <input
                type="file"
                multiple
                accept="image/jpeg,image/png,image/webp,image/avif"
                className="text-sm text-ui-fg-base"
                onChange={(event) => {
                  selectImages(event.target.files);
                  event.target.value = "";
                }}
              />
              {imageFiles.size > 0 ? (
                <Text size="small" className="text-ui-fg-subtle">
                  {imageFiles.size} image{imageFiles.size === 1 ? "" : "s"} selected
                </Text>
              ) : null}
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <input
                type="file"
                multiple
                accept="video/mp4"
                className="text-sm text-ui-fg-base"
                data-testid="update-video-files"
                onChange={(event) => {
                  void selectVideos(event.target.files);
                  event.target.value = "";
                }}
              />
              {videoFiles.size > 0 ? (
                <Text size="small" className="text-ui-fg-subtle">
                  {videoFiles.size} video{videoFiles.size === 1 ? "" : "s"} selected
                </Text>
              ) : null}
            </div>
          </div>

          <div className="border-t border-ui-border-base pt-4">
            <Button size="small" isLoading={busy} disabled={busy || usable.length === 0} onClick={() => void run()}>
              Update {usable.length} SKU{usable.length === 1 ? "" : "s"}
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
              {result.warning ? (
                <p className="mt-2 text-sm text-ui-fg-error">{result.warning}</p>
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
