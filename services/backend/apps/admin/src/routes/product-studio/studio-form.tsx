import {
  Button,
  Container,
  Heading,
  Input,
  StatusBadge,
  Table,
  Text,
  Textarea,
} from "@medusajs/ui";
import { useQuery } from "@tanstack/react-query";
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import {
  MAX_PRODUCT_VIDEO_SECONDS,
  checkLocalVideo,
  probeLocalVideoDuration,
  uploadProductImage,
  uploadProductVideo,
} from "../../lib/product-images";
import { EnvironmentBadge } from "../../components/environment-badge";
import {
  generateVariantCombinations,
  isPlaceholderVariantName,
  variantLockInfo,
  variantNameError,
  variantRowStatus,
} from "./variant-model";
import {
  EMPTY_FULFILMENT,
  FulfilmentEditor,
  fulfilmentFromProduct,
  normalizeFulfilmentDraft,
  type FulfilmentFormValue,
  type PickupContextView,
} from "./fulfilment-editor";

declare const __BACKEND_URL__: string;

type StudioMode = "admin" | "vendor";

type Category = { id: string; name: string; parent_category_id?: string | null };
type Tag = { id: string; value: string };
type CatalogueItem = {
  id: string;
  title: string;
  thumbnail?: string | null;
  status: string;
  categories?: { name?: string | null }[];
};
type MetaResponse = {
  categories: Category[];
  tags: Tag[];
  catalogue: CatalogueItem[];
  channels: Array<{ id: string; name: string }>;
};
type Spec = { id?: string; name: string; value: string; unit: string };
type Option = { id?: string; name: string; values: string[] };
type Variant = {
  id?: string;
  title: string;
  details: string;
  /** Legacy single image; always kept in sync with images[0]. */
  image_url: string;
  /** Ordered SKU images (max 3; first is the cover). */
  images: string[];
  video_url: string;
  video_duration_seconds: number | null;
  sku: string;
  ean: string;
  upc: string;
  barcode: string;
  options: Record<string, string>;
  seller_id: string;
  has_foreign_seller_offer?: boolean;
};
type OfferPrice = {
  id: string;
  /** Minor units (paise), matching the API/DB price contract. */
  amount: number;
  currency_code: string;
  min_quantity?: number | null;
  max_quantity?: number | null;
  rules?: Record<string, string>;
};
type Offer = {
  id: string;
  seller_id: string;
  seller_name: string;
  variant_id: string;
  product_id?: string | null;
  sku: string;
  metadata?: Record<string, unknown>;
  list_price_minor?: number | null;
  gst_inclusive?: boolean;
  b2c_starts_at?: string | null;
  b2c_ends_at?: string | null;
  b2b_pricing?: {
    configured?: boolean;
    amount?: number | null;
    list_price_minor?: number | null;
    moq?: number | null;
  } | null;
  prices: OfferPrice[];
};
type ReadinessIssue = {
  id: string;
  severity: "blocker" | "warning";
  group: "visibility" | "product" | "variants" | "inventory" | "quality";
  message: string;
  view: WorkspaceView;
  field?: string;
  channel?: "b2c" | "b2b";
  variant_id?: string | null;
  offer_id?: string | null;
  seller_name?: string | null;
};
type ChannelReadiness = {
  evaluated?: boolean;
  enabled?: boolean;
  visible?: boolean;
  checked_at?: string;
  gates?: {
    published_and_channel?: boolean;
    offer?: boolean;
    price?: boolean;
    stock?: boolean;
  };
  blocker?: { code?: string; message?: string } | null;
};
type ServerReadiness = {
  checked_at: string;
  rule: string;
  blocker_count: number;
  warning_count: number;
  issues: ReadinessIssue[];
  channels: { b2c: ChannelReadiness; b2b: ChannelReadiness };
};
type ProductActivity = {
  id: string;
  action: string;
  note: string;
  actor?: string | null;
  status?: string | null;
  applied: boolean;
  created_at?: string | null;
};
type InventoryLocation = {
  id: number;
  name: string;
  on_hand: number;
  reserved: number;
  draft: number;
  atp: number;
};
type InventoryTryton = {
  found: boolean;
  product_id?: number | null;
  on_hand: number;
  reserved: number;
  draft: number;
  atp: number;
  locations: InventoryLocation[];
  error?: string;
};
type InventoryPlatform = {
  available: number;
  reserved: number;
  atp: number;
  source: string;
};
type InventoryItem = {
  sku: string;
  tryton: InventoryTryton;
  platform: InventoryPlatform | null;
};
type StudioProduct = {
  id: string;
  title: string;
  subtitle: string;
  description: string;
  status: string;
  lifecycle_state?: string | null;
  thumbnail: string;
  category_id: string;
  category_name: string;
  brand: string;
  manufacturer: string;
  model_number: string;
  product_type: string;
  hsn_code: string;
  unit_of_measure: string;
  metadata?: Record<string, unknown>;
  tags: string[];
  specifications: Spec[];
  options: Option[];
  variants: Variant[];
  offers: Offer[];
  total_offer_count?: number;
  fulfilment?: {
    mode?: string;
    pickup_point_by_seller?: Record<string, string>;
    configuration_error?: string | null;
    allows_delivery?: boolean;
    allows_pickup?: boolean;
  } | null;
  pickup_context?: PickupContextView | null;
  sales_channels?: Array<{ id: string; name: string }>;
  available_channels?: Array<{ id: string; name: string }>;
  readiness?: ServerReadiness;
  activity?: ProductActivity[];
  can_edit: boolean;
  options_editable: boolean;
  studio_managed: boolean;
  owned: boolean;
};

type FormState = {
  title: string;
  subtitle: string;
  description: string;
  category_id: string;
  brand: string;
  manufacturer: string;
  model_number: string;
  product_type: string;
  hsn_code: string;
  unit_of_measure: string;
  delivery_note: string;
  thumbnail: string;
};

type Notice = { kind: "success" | "error" | "info"; text: string };

const EMPTY_FORM: FormState = {
  title: "",
  subtitle: "",
  description: "",
  category_id: "",
  brand: "",
  manufacturer: "",
  model_number: "",
  product_type: "",
  hsn_code: "",
  unit_of_measure: "",
  delivery_note: "",
  thumbnail: "",
};

const EMPTY_SPEC: Spec = { name: "", value: "", unit: "" };

const emptyVariant = (): Variant => ({
  title: "",
  details: "",
  image_url: "",
  images: [],
  video_url: "",
  video_duration_seconds: null,
  sku: "",
  ean: "",
  upc: "",
  barcode: "",
  options: {},
  seller_id: "",
});

/** Normalizes a variant coming from the API or a local draft into complete media fields. */
function normalizeVariantMedia(
  variant: Partial<Variant> & Record<string, unknown>,
): Variant {
  const rawImages = Array.isArray(variant.images)
    ? variant.images.map((value) => draftString(value).trim()).filter(Boolean)
    : draftString(variant.image_url).trim()
      ? [draftString(variant.image_url).trim()]
      : [];
  const images = Array.from(new Set(rawImages)).slice(0, 3);
  const videoUrl = draftString(variant.video_url).trim();
  const duration = Number(variant.video_duration_seconds);
  return {
    ...emptyVariant(),
    ...(variant as Partial<Variant>),
    // Keep an empty title empty: "Default" is a legacy placeholder that the editor asks operators
    // to rename instead of silently keeping it as a customer-facing label.
    title: draftString(variant.title).trim(),
    details: draftString(variant.details),
    image_url: images[0] ?? "",
    images,
    video_url: videoUrl,
    video_duration_seconds:
      videoUrl && Number.isFinite(duration) && duration > 0 ? duration : null,
    sku: draftString(variant.sku),
    ean: draftString(variant.ean),
    upc: draftString(variant.upc),
    barcode: draftString(variant.barcode),
    options: (variant.options as Record<string, string>) ?? {},
    seller_id: draftString(variant.seller_id),
  };
}

function draftString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function normalizeDraftForm(value: unknown): FormState {
  const source =
    value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  return {
    title: draftString(source.title),
    subtitle: draftString(source.subtitle),
    description: draftString(source.description),
    category_id: draftString(source.category_id),
    brand: draftString(source.brand),
    manufacturer: draftString(source.manufacturer),
    model_number: draftString(source.model_number),
    product_type: draftString(source.product_type),
    hsn_code: draftString(source.hsn_code),
    unit_of_measure: draftString(source.unit_of_measure),
    delivery_note: draftString(source.delivery_note),
    thumbnail: draftString(source.thumbnail),
  };
}

function normalizeDraftSpecs(value: unknown): Spec[] {
  if (!Array.isArray(value)) return [{ ...EMPTY_SPEC }];
  const specs = value
    .filter((item): item is Record<string, unknown> =>
      Boolean(item) && typeof item === "object" && !Array.isArray(item),
    )
    .map((item) => ({
      name: draftString(item.name),
      value: draftString(item.value),
      unit: draftString(item.unit),
    }));
  return specs.length > 0 ? specs : [{ ...EMPTY_SPEC }];
}

function normalizeDraftTags(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((tag) => draftString(tag).trim()).filter(Boolean);
}

function normalizeDraftOptions(value: unknown): Option[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is Record<string, unknown> =>
      Boolean(item) && typeof item === "object" && !Array.isArray(item),
    )
    .map((item) => {
      const name = draftString(item.name).trim();
      const rawValues = item.values;
      const values = Array.isArray(rawValues)
        ? rawValues.map((entry) => draftString(entry).trim()).filter(Boolean)
        : draftString(rawValues)
            .split(",")
            .map((entry) => entry.trim())
            .filter(Boolean);
      const id = draftString(item.id);
      if (!name) return null;
      return { ...(id ? { id } : {}), name, values };
    })
    .filter((option): option is Option => option !== null);
}

function normalizeDraftVariants(value: unknown): Variant[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is Record<string, unknown> =>
      Boolean(item) && typeof item === "object" && !Array.isArray(item),
    )
    .map((item) => {
      const rawOptions = item.options;
      const options: Record<string, string> = {};
      if (
        rawOptions &&
        typeof rawOptions === "object" &&
        !Array.isArray(rawOptions)
      ) {
        for (const [key, optionValue] of Object.entries(
          rawOptions as Record<string, unknown>,
        )) {
          const cleanKey = key.trim();
          const cleanValue = draftString(optionValue).trim();
          if (cleanKey && cleanValue) options[cleanKey] = cleanValue;
        }
      }
      const id = draftString(item.id);
      return normalizeVariantMedia({
        ...item,
        ...(id ? { id } : { id: undefined }),
        options,
      });
    });
}

/**
 * U-014 — fill an empty variant option from the variant title when exactly one
 * option value matches. Studio-created products can carry `__default__` options
 * with no variant links; the editor must not deadlock behind that state. The
 * filled values stay local until the operator saves.
 */
function fillVariantOptionsFromTitles(
  options: Option[],
  variants: Variant[],
): Variant[] {
  const usable = options.filter((option) => {
    const name = (option.name ?? "").trim();
    return (
      Boolean(name) &&
      name !== "__default__" &&
      (option.values ?? []).some((value) => String(value ?? "").trim())
    );
  });
  if (usable.length === 0) return variants;
  return variants.map((variant) => {
    const next = { ...(variant.options ?? {}) };
    let changed = false;
    for (const option of usable) {
      const name = option.name.trim();
      if ((next[name] ?? "").trim()) continue;
      const title = variant.title ?? "";
      const matches = option.values.filter((value) => {
        const needle = String(value ?? "").trim();
        if (!needle || needle === "__default__") return false;
        return new RegExp(
          `(^|[^a-z0-9])${escapeRegExp(needle)}($|[^a-z0-9])`,
          "i",
        ).test(title);
      });
      if (matches.length === 1) {
        next[name] = matches[0];
        changed = true;
      }
    }
    return changed ? { ...variant, options: next } : variant;
  });
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function combinationKey(options: Option[], values: Record<string, string>): string {
  return options
    .map((option) => `${option.name.trim().toLowerCase()}:${(values[option.name] ?? "").toLowerCase()}`)
    .join("|");
}

const SPEC_SUGGESTIONS = [
  "Material",
  "Finish",
  "Colour",
  "Size",
  "Voltage",
  "Power",
  "Cable length",
  "Conductor size",
  "Cores",
  "Warranty",
];

const backend = __BACKEND_URL__.replace(/\/$/, "");

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${backend}${path}`, {
    credentials: "include",
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
  const body = (await response.json().catch(() => ({}))) as {
    message?: string;
  };
  if (!response.ok) {
    throw new Error(body.message ?? `Request failed (${response.status}).`);
  }
  return body as T;
}

type WorkspaceView = "overview" | "variants" | "inventory" | "activity" | "review";

const WORKSPACE_VIEWS: Array<{ id: WorkspaceView; label: string }> = [
  { id: "overview", label: "Overview" },
  { id: "variants", label: "Variants & offers" },
  { id: "inventory", label: "Inventory" },
  { id: "activity", label: "Activity" },
  { id: "review", label: "Review & visibility" },
];

function WorkspaceNavigation({
  active,
  onChange,
  variantCount,
  inventoryAttention,
  blockerCount,
}: {
  active: WorkspaceView;
  onChange: (view: WorkspaceView) => void;
  variantCount: number;
  inventoryAttention: boolean;
  blockerCount: number;
}) {
  const label = (view: WorkspaceView, base: string) => {
    if (view === "variants") {
      return variantCount > 0 ? `${base} (${variantCount})` : base;
    }
    if (view === "inventory" && inventoryAttention) return `${base} · attention`;
    if (view === "review" && blockerCount > 0) {
      return `${base} · ${blockerCount} blocker${blockerCount === 1 ? "" : "s"}`;
    }
    return base;
  };
  return (
    <div
      className="sticky top-0 z-20 border-y border-ui-border-base bg-ui-bg-base px-4 py-2"
      data-testid="product-workspace-navigation"
    >
      <label className="flex min-h-11 items-center gap-2 md:hidden">
        <span className="text-sm font-medium text-ui-fg-base">Workspace</span>
        <select
          aria-label="Product workspace destination"
          className="h-11 min-w-0 flex-1 rounded-md border border-ui-border-base bg-ui-bg-field px-3 text-sm text-ui-fg-base"
          value={active}
          onChange={(event) => onChange(event.target.value as WorkspaceView)}
        >
          {WORKSPACE_VIEWS.map((view) => (
            <option key={view.id} value={view.id}>
              {label(view.id, view.label)}
            </option>
          ))}
        </select>
      </label>
      <nav
        aria-label="Product workspace destinations"
        className="hidden flex-wrap gap-1 md:flex"
      >
        {WORKSPACE_VIEWS.map((view) => {
          const blocked = view.id === "review" && blockerCount > 0;
          return (
            <button
              key={view.id}
              type="button"
              onClick={() => onChange(view.id)}
              aria-current={active === view.id ? "page" : undefined}
              className={`min-h-11 rounded-md px-3 text-sm font-medium transition-colors ${
                active === view.id
                  ? "bg-ui-bg-interactive text-ui-fg-on-color"
                  : blocked
                    ? "border border-ui-border-error text-ui-fg-error hover:bg-ui-bg-error"
                    : "text-ui-fg-subtle hover:bg-ui-bg-subtle"
              }`}
            >
              {blocked ? "⛔ " : ""}
              {label(view.id, view.label)}
            </button>
          );
        })}
      </nav>
    </div>
  );
}

type StudioSaveContextValue = {
  onSave: () => void;
  saving: boolean;
  dirty: boolean;
  canSave: boolean;
  isNew: boolean;
};

const StudioSaveContext = createContext<StudioSaveContextValue | null>(null);

function Section({
  id,
  number,
  title,
  description,
  complete,
  defaultOpen = true,
  ignoreStoredState = false,
  attention,
  summary,
  inlineEdit = false,
  onEdit,
  children,
}: {
  id?: string;
  number: number;
  title: string;
  description: string;
  complete?: boolean;
  defaultOpen?: boolean;
  ignoreStoredState?: boolean;
  attention?: string;
  summary?: string;
  inlineEdit?: boolean;
  onEdit?: () => void;
  children: React.ReactNode;
}) {
  const saveContext = useContext(StudioSaveContext);
  const saveSection =
    saveContext &&
    id &&
    /^studio-(details|media|organisation|specs|tags|variants)$/.test(id) &&
    (saveContext.dirty || saveContext.isNew)
      ? saveContext
      : null;
  const storageKey = id ? `buildkart:studio-section:${id}` : null;
  const [open, setOpen] = useState(() => {
    if (!storageKey || typeof window === "undefined" || ignoreStoredState) {
      return defaultOpen;
    }
    const saved = window.sessionStorage.getItem(storageKey);
    return saved === null ? defaultOpen : saved === "open";
  });
  const toggle = () => {
    setOpen((current) => {
      const next = !current;
      if (storageKey) {
        window.sessionStorage.setItem(storageKey, next ? "open" : "closed");
      }
      return next;
    });
  };
  const startInlineEdit = () => {
    setOpen(true);
    if (storageKey) window.sessionStorage.setItem(storageKey, "open");
    window.setTimeout(() => {
      const root = id ? document.getElementById(id) : null;
      root?.scrollIntoView({ behavior: "smooth", block: "start" });
      const field = root?.querySelector<HTMLElement>(
        "input:not([type='hidden']), textarea, select",
      );
      field?.focus({ preventScroll: true });
    }, 80);
  };
  return (
    <section
      id={id}
      tabIndex={-1}
      style={{ scrollMarginTop: "128px" }}
      className="scroll-mt-36 border-t border-ui-border-base px-6 py-6 first:border-t-0"
    >
      <div className={`flex min-h-11 items-start gap-2 ${open ? "mb-5" : ""}`}>
      <button
        type="button"
        onClick={toggle}
        aria-expanded={open}
        className="flex min-h-11 flex-1 items-start gap-3 rounded-md text-left focus:outline-none focus:ring-2 focus:ring-ui-fg-interactive"
      >
        <span
          className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${
            complete
              ? "bg-ui-bg-interactive text-ui-fg-on-color"
              : "bg-ui-bg-subtle text-ui-fg-subtle"
          }`}
        >
          {number}
        </span>
        <div className="min-w-0 flex-1">
          <Heading level="h2">{title}</Heading>
          <Text size="small" className="mt-1 text-ui-fg-subtle">
            {description}
          </Text>
          {attention ? (
            <Text size="xsmall" className="mt-1 text-ui-fg-error">
              ⛔ {attention}
            </Text>
          ) : null}
        </div>
        {summary ? (
          <span
            className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-medium ${
              complete
                ? "bg-ui-bg-subtle text-ui-fg-subtle"
                : "bg-ui-bg-subtle text-ui-fg-subtle"
            }`}
          >
            {summary}
          </span>
        ) : null}
        <span aria-hidden="true" className="px-2 text-ui-fg-subtle">
          {open ? "⌃" : "⌄"}
        </span>
      </button>
      {saveSection ? (
        <Button
          size="small"
          type="button"
          variant="secondary"
          isLoading={saveSection.saving}
          disabled={!saveSection.canSave || saveSection.saving}
          onClick={() => saveSection.onSave()}
        >
          Save
        </Button>
      ) : null}
      {onEdit || inlineEdit ? (
        <Button
          size="small"
          type="button"
          variant="secondary"
          data-testid={id ? `${id}-edit` : undefined}
          onClick={onEdit ?? startInlineEdit}
        >
          Edit
        </Button>
      ) : null}
      </div>
      {open ? children : null}
    </section>
  );
}

function Field({
  label,
  hint,
  required,
  children,
}: {
  label: string;
  hint?: string;
  required?: boolean;
  children: React.ReactNode;
}) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-sm font-medium text-ui-fg-base">
        {label}
        {required ? <span className="ml-1 text-ui-fg-error">*</span> : null}
      </span>
      {children}
      {hint ? (
        <span className="text-xs leading-5 text-ui-fg-subtle">{hint}</span>
      ) : null}
    </label>
  );
}

type TierDraft = { id?: string; min: string; max: string; amount: string };

// Medusa stores money in minor units (paise); `inr` formats a major amount,
// `inrMinor` converts a minor amount before formatting.
const inr = (amount: number) =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(amount);

// Product-Studio-owned snapshots (list_price_minor, B2B terms) remain in minor units.
const inrMinor = (minor: number) => inr(minor / 100);

/**
 * U-013: a selling price below 10% of the list price is almost always a
 * major/minor unit slip (₹1,850 entered for ₹1,85,000). Returns a confirmation
 * message, or null when the numbers look sane.
 */
export function priceUnitWarning(
  baseMinor: number,
  listMinor: number,
): string | null {
  if (!Number.isFinite(baseMinor) || !Number.isFinite(listMinor)) return null;
  if (baseMinor <= 0 || listMinor <= 0) return null;
  if (baseMinor >= listMinor / 10) return null;
  const major = (minor: number) =>
    new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 }).format(
      minor / 100,
    );
  return (
    `Selling price ₹${major(baseMinor)} is under 10% of the list price ` +
    `₹${major(listMinor)}. This usually means the amount was entered in the ` +
    `wrong unit (paise instead of rupees). Save anyway?`
  );
}

const rupeesFromMinor = (minor: number) => String(minor / 100);

/** Positive B2C base price on the offer, in minor units, or null when unpriced. */
const b2cBaseAmount = (offer: Offer): number | null => {
  const price = offer.prices.find(
    (row) =>
      row.currency_code === "inr" &&
      (row.min_quantity === null || row.min_quantity === undefined) &&
      row.amount > 0,
  );
  return price ? price.amount : null;
};

/** Saved B2B selling price (minor units snapshot), or null when not configured. */
const b2bAmountMinor = (offer: Offer): number | null =>
  offer.b2b_pricing?.configured === true &&
  Number(offer.b2b_pricing.amount ?? 0) > 0
    ? Number(offer.b2b_pricing.amount)
    : null;

function validatePriceLadder(base: string, tiers: TierDraft[]): string[] {
  const errors: string[] = [];
  const baseAmount = Math.round(Number(base) * 100);
  if (!Number.isFinite(baseAmount) || baseAmount <= 0) {
    errors.push("Base price must be greater than zero.");
  }
  if (tiers.length > 10) errors.push("Use at most 10 quantity tiers.");
  const parsed = tiers.map((tier, index) => ({
    index,
    min: Number(tier.min),
    max: tier.max.trim() ? Number(tier.max) : null,
    amount: Math.round(Number(tier.amount) * 100),
  }));
  for (const [index, tier] of parsed.entries()) {
    if (!Number.isInteger(tier.min) || tier.min < 2) {
      errors.push(`Tier ${index + 1}: minimum quantity must be 2 or more.`);
    }
    if (
      tier.max !== null &&
      (!Number.isInteger(tier.max) || tier.max < tier.min)
    ) {
      errors.push(`Tier ${index + 1}: maximum quantity is invalid.`);
    }
    if (
      !Number.isFinite(tier.amount) ||
      tier.amount <= 0 ||
      tier.amount > baseAmount
    ) {
      errors.push(
        `Tier ${index + 1}: price must be positive and no more than the base price.`,
      );
    }
    if (index > 0) {
      const previous = parsed[index - 1];
      if (previous.max === null || tier.min <= previous.max) {
        errors.push(
          `Tier ${index + 1}: quantity range overlaps the previous tier.`,
        );
      }
      if (tier.amount > previous.amount) {
        errors.push(
          `Tier ${index + 1}: higher quantities cannot cost more.`,
        );
      }
    }
  }
  return errors;
}

function OfferPricingEditor({
  offer,
  mode,
  variantLabel,
  onSaved,
  onDirtyChange,
}: {
  offer: Offer;
  mode: StudioMode;
  variantLabel: string;
  onSaved: (pricing: Offer) => void;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const [base, setBase] = useState("");
  const [listPrice, setListPrice] = useState("");
  const [gstInclusive, setGstInclusive] = useState(true);
  const [baseId, setBaseId] = useState<string | undefined>();
  const [tiers, setTiers] = useState<TierDraft[]>([]);
  const [otherPrices, setOtherPrices] = useState<OfferPrice[]>([]);
  const [errors, setErrors] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [b2bAmount, setB2bAmount] = useState("");
  const [b2bList, setB2bList] = useState("");
  const [b2bMoq, setB2bMoq] = useState("1");
  const [b2bFrom, setB2bFrom] = useState("");
  const [b2bTo, setB2bTo] = useState("");
  const [b2bGst, setB2bGst] = useState(true);
  const [b2bTiers, setB2bTiers] = useState<TierDraft[]>([]);
  const [b2bSaving, setB2bSaving] = useState(false);
  const [b2bNotice, setB2bNotice] = useState<string | null>(null);
  const [b2bPriceListId, setB2bPriceListId] = useState<string | null>(null);
  const [b2cScheduled, setB2cScheduled] = useState(false);
  const [b2cFrom, setB2cFrom] = useState("");
  const [b2cTo, setB2cTo] = useState("");
  const [b2bScheduled, setB2bScheduled] = useState(false);
  const [snapshot, setSnapshot] = useState("");
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);

  useEffect(() => {
    const inrPrices = offer.prices.filter(
      (price) => price.currency_code === "inr",
    );
    const basePrice = inrPrices.find(
      (price) =>
        price.min_quantity === null || price.min_quantity === undefined,
    );
    // Offer price rows arrive in minor units; the editor inputs work in rupees.
    const nextBase = basePrice ? rupeesFromMinor(basePrice.amount) : "";
    const nextList = offer.list_price_minor
      ? rupeesFromMinor(offer.list_price_minor)
      : "";
    setBase(nextBase);
    setListPrice(nextList);
    setGstInclusive(offer.gst_inclusive !== false);
    setBaseId(basePrice?.id);
    const b2cStart = offer.b2c_starts_at ? offer.b2c_starts_at.slice(0, 16) : "";
    const b2cEnd = offer.b2c_ends_at ? offer.b2c_ends_at.slice(0, 16) : "";
    setB2cFrom(b2cStart);
    setB2cTo(b2cEnd);
    setB2cScheduled(Boolean(b2cStart || b2cEnd));
    // The offer snapshot already carries saved B2B terms, so the editor renders them immediately
    // rather than waiting for the dedicated price-list read.
    const initialB2bAmount = offer.b2b_pricing?.amount
      ? rupeesFromMinor(Number(offer.b2b_pricing.amount))
      : "";
    setB2bAmount(initialB2bAmount);
    setB2bList(
      offer.b2b_pricing?.list_price_minor
        ? rupeesFromMinor(Number(offer.b2b_pricing.list_price_minor))
        : "",
    );
    setB2bMoq(String(offer.b2b_pricing?.moq ?? 1));
    setSnapshot(
      JSON.stringify({
        base: nextBase,
        list: nextList,
        gst: offer.gst_inclusive !== false,
        b2b: initialB2bAmount,
      }),
    );
    setDirty(false);
    const b2bEndpoint =
      mode === "admin"
        ? `/admin/buildkart/offers/${offer.id}/b2b-pricing`
        : `/vendor/buildkart/offers/${offer.id}/b2b-pricing`;
    void request<{
      pricing: {
        configured: boolean;
        price_list_id: string | null;
        amount: number | null;
        list_price_minor: number | null;
        moq: number | null;
        starts_at: string | null;
        ends_at: string | null;
        gst_inclusive: boolean;
        tiers: Array<{ min_quantity: number; max_quantity: number | null; amount: number }>;
      };
    }>(b2bEndpoint)
      .then((result) => {
        setB2bAmount(result.pricing.amount ? rupeesFromMinor(result.pricing.amount) : "");
        setB2bPriceListId(result.pricing.price_list_id ?? null);
        setB2bList(
          result.pricing.list_price_minor
            ? rupeesFromMinor(result.pricing.list_price_minor)
            : "",
        );
        setB2bMoq(String(result.pricing.moq ?? 1));
        setB2bFrom(result.pricing.starts_at?.slice(0, 16) ?? "");
        setB2bTo(result.pricing.ends_at?.slice(0, 16) ?? "");
        setB2bScheduled(Boolean(result.pricing.starts_at || result.pricing.ends_at));
        setB2bGst(result.pricing.gst_inclusive !== false);
        setB2bTiers(
          result.pricing.tiers.map((tier) => ({
            min: String(tier.min_quantity),
            max:
              tier.max_quantity === null || tier.max_quantity === undefined
                ? ""
                : String(tier.max_quantity),
            amount: rupeesFromMinor(tier.amount),
          })),
        );
      })
      .catch(() => undefined);
    setTiers(
      inrPrices
        .filter(
          (price) =>
            price.min_quantity !== null && price.min_quantity !== undefined,
        )
        .sort(
          (left, right) =>
            Number(left.min_quantity) - Number(right.min_quantity),
        )
        .map((price) => ({
          id: price.id,
          min: String(price.min_quantity),
          max:
            price.max_quantity === null ||
            price.max_quantity === undefined
              ? ""
              : String(price.max_quantity),
          amount: rupeesFromMinor(price.amount),
        })),
    );
    setOtherPrices(
      offer.prices.filter((price) => price.currency_code !== "inr"),
    );
    setErrors([]);
  }, [offer]);

  useEffect(() => {
    if (!snapshot) return;
    const current = JSON.stringify({
      base,
      list: listPrice,
      gst: gstInclusive,
      b2b: b2bAmount,
    });
    setDirty(current !== snapshot);
  }, [base, b2bAmount, gstInclusive, listPrice, snapshot]);

  const saveB2c = async (): Promise<boolean> => {
    const nextErrors = validatePriceLadder(base, tiers);
    const listMinor = Math.round(Number(listPrice) * 100);
    const baseMinor = Math.round(Number(base) * 100);
    if (!Number.isInteger(listMinor) || listMinor <= 0) {
      nextErrors.push("List price is required and must be greater than zero.");
    }
    if (Number.isFinite(baseMinor) && baseMinor > listMinor) {
      nextErrors.push("Selling price cannot exceed the list price.");
    }
    setErrors([...new Set(nextErrors)]);
    if (nextErrors.length > 0) return false;
    // U-013: never let a 100× unit slip save silently.
    const unitWarning = priceUnitWarning(baseMinor, listMinor);
    if (unitWarning && !window.confirm(unitWarning)) return false;
    setSaving(true);
    try {
      const payload = [
        ...otherPrices.map((price) => ({
          id: price.id,
          // Offer price rows already hold minor units, like the pricing endpoint.
          amount: Number(price.amount),
          currency_code: price.currency_code,
          min_quantity: price.min_quantity ?? null,
          max_quantity: price.max_quantity ?? null,
          ...(price.rules && Object.keys(price.rules).length > 0
            ? { rules: price.rules }
            : {}),
        })),
        {
          ...(baseId ? { id: baseId } : {}),
          amount: baseMinor,
          currency_code: "inr",
          min_quantity: null,
          max_quantity: null,
        },
        ...tiers.map((tier) => ({
          ...(tier.id ? { id: tier.id } : {}),
          amount: Math.round(Number(tier.amount) * 100),
          currency_code: "inr",
          min_quantity: Number(tier.min),
          max_quantity: tier.max.trim() ? Number(tier.max) : null,
        })),
      ];
      const endpoint =
        mode === "admin"
          ? `/admin/buildkart/offers/${offer.id}/pricing`
          : `/vendor/buildkart/offers/${offer.id}/pricing`;
      const result = await request<{
        pricing: {
          offer_id: string;
          seller_id: string;
          product_id?: string | null;
          variant_id: string;
          sku: string;
          prices: OfferPrice[];
        };
      }>(endpoint, {
        method: "POST",
        body: JSON.stringify({
          prices: payload,
          reason: null,
          list_price_minor: listMinor,
          gst_inclusive: gstInclusive,
          starts_at: b2cScheduled && b2cFrom ? new Date(b2cFrom).toISOString() : null,
          ends_at: b2cScheduled && b2cTo ? new Date(b2cTo).toISOString() : null,
          enforce_policy: true,
        }),
      });
      const updated: Offer = {
        ...offer,
        sku: result.pricing.sku,
        list_price_minor: listMinor,
        gst_inclusive: gstInclusive,
        // Both the pricing response and the offer snapshot hold minor units;
        // keep them unchanged so displays and the next save never rescale (U-013).
        prices: (result.pricing.prices ?? []).map((price) => ({
          ...price,
          amount: Number(price.amount),
        })),
      };
      onSaved(updated);
      setErrors([]);
      return true;
    } catch (error) {
      setErrors([(error as Error).message]);
      return false;
    } finally {
      setSaving(false);
    }
  };

  const saveB2b = async (): Promise<boolean> => {
    setB2bSaving(true);
    setB2bNotice(null);
    try {
      const tiers = b2bTiers.map((tier) => ({
        min_quantity: Number(tier.min),
        max_quantity: tier.max.trim() ? Number(tier.max) : null,
        amount: Math.round(Number(tier.amount) * 100),
      }));
      const endpoint =
        mode === "admin"
          ? `/admin/buildkart/offers/${offer.id}/b2b-pricing`
          : `/vendor/buildkart/offers/${offer.id}/b2b-pricing`;
      await request(endpoint, {
        method: "POST",
        body: JSON.stringify({
          amount: Math.round(Number(b2bAmount) * 100),
          list_price_minor: Math.round(Number(b2bList) * 100),
          moq: Number(b2bMoq),
          tiers,
          starts_at:
            b2bScheduled && b2bFrom ? new Date(b2bFrom).toISOString() : null,
          ends_at:
            b2bScheduled && b2bTo ? new Date(b2bTo).toISOString() : null,
          gst_inclusive: b2bGst,
          reason: null,
        }),
      });
      setB2bNotice("B2B price saved in the dedicated customer-group price list.");
      return true;
    } catch (error) {
      setB2bNotice((error as Error).message);
      return false;
    } finally {
      setB2bSaving(false);
    }
  };

  const saveAllPricing = async () => {
    const b2cSaved = await saveB2c();
    if (!b2cSaved) return;
    const hasB2bValues = Boolean(
      b2bAmount.trim() ||
        b2bList.trim() ||
        b2bTiers.length ||
        b2bPriceListId,
    );
    if (hasB2bValues) {
      await saveB2b();
    }
  };

  return (
    <div className="rounded-lg border border-ui-border-base p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-medium text-ui-fg-base">
            {variantLabel || offer.sku}
          </p>
          <p className="text-xs text-ui-fg-subtle">
            {offer.sku || "No SKU"} · {offer.seller_name}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <StatusBadge color={base ? "green" : "orange"}>
            B2C {base ? "configured" : "not configured"}
          </StatusBadge>
          <StatusBadge color={b2bAmount ? "green" : "grey"}>
            B2B {b2bAmount ? "configured" : "not configured"}
          </StatusBadge>
        </div>
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
        <section
          aria-labelledby={`b2c-pricing-${offer.id}`}
          className="rounded-lg border border-ui-border-base p-4"
        >
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <Heading id={`b2c-pricing-${offer.id}`} level="h3">
                B2C pricing
              </Heading>
              <Text size="xsmall" className="mt-1 text-ui-fg-subtle">
                B2C list price, selling price and GST
              </Text>
            </div>
            <StatusBadge color={gstInclusive ? "blue" : "grey"}>
              {gstInclusive ? "GST-inclusive" : "GST-exclusive"}
            </StatusBadge>
          </div>

          <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2">
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-ui-fg-subtle">
                MRP / list price (₹) *
              </span>
              <Input
                id={`offer-price-${offer.id}`}
                inputMode="decimal"
                value={listPrice}
                onChange={(event) => setListPrice(event.target.value)}
                placeholder="MRP / list price"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-ui-fg-subtle">
                Selling price (₹) *
              </span>
              <Input
                id={`offer-selling-${offer.id}`}
                inputMode="decimal"
                value={base}
                onChange={(event) => setBase(event.target.value)}
                placeholder="e.g. 436.90"
              />
            </label>
            <label className="flex items-center gap-2 text-sm text-ui-fg-base md:col-span-2">
              <input
                type="checkbox"
                checked={gstInclusive}
                onChange={(event) => setGstInclusive(event.target.checked)}
              />
              B2C price is GST-inclusive
            </label>
            <label className="flex items-center gap-2 text-sm text-ui-fg-base md:col-span-2">
              <input
                type="checkbox"
                checked={b2cScheduled}
                onChange={(event) => setB2cScheduled(event.target.checked)}
              />
              Schedule this price
            </label>
            {b2cScheduled ? (
              <>
                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-ui-fg-subtle">
                    Starts
                  </span>
                  <Input
                    type="datetime-local"
                    value={b2cFrom}
                    onChange={(event) => setB2cFrom(event.target.value)}
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-ui-fg-subtle">
                    Ends
                  </span>
                  <Input
                    type="datetime-local"
                    value={b2cTo}
                    onChange={(event) => setB2cTo(event.target.value)}
                  />
                </label>
              </>
            ) : (
              <p className="text-xs text-ui-fg-subtle md:col-span-2">
                Live as soon as it is saved.
              </p>
            )}
          </div>

          <p className="mt-2 text-xs text-ui-fg-subtle">
            {Number(listPrice) > 0 && Number(base) > 0
              ? `${Math.max(
                  0,
                  Math.round(
                    ((Number(listPrice) - Number(base)) /
                      Number(listPrice)) *
                      100,
                  ),
                )}% below list · ${
                  gstInclusive ? "GST-inclusive" : "GST-exclusive"
                }`
              : "Enter list and selling prices to calculate the discount."}
          </p>

          <p className="mt-3 text-xs text-ui-fg-subtle">
            B2C quantity tiers are not used. Pricing applies to every quantity.
          </p>

          {errors.length > 0 ? (
            <div className="mt-3 rounded-md border border-ui-border-error bg-ui-bg-error px-3 py-2 text-xs text-ui-fg-error">
              {errors.map((error) => (
                <p key={error}>{error}</p>
              ))}
            </div>
          ) : null}

        </section>

        <section
          aria-labelledby={`b2b-pricing-${offer.id}`}
          className="rounded-lg border border-ui-border-base p-4"
        >
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <Heading id={`b2b-pricing-${offer.id}`} level="h3">
                B2B pricing
              </Heading>
              <Text size="xsmall" className="mt-1 text-ui-fg-subtle">
                Dedicated price list · B2B Trade Customers
              </Text>
            </div>
            <StatusBadge color={b2bAmount ? "green" : "grey"}>
              {b2bAmount ? "Configured" : "Not configured"}
            </StatusBadge>
          </div>
          {!b2bAmount ? (
            <Text size="xsmall" className="mt-2 text-ui-fg-subtle">
              MOQ and GST defaults below apply only after B2B pricing is saved.
            </Text>
          ) : null}

          <div className="mt-3 grid grid-cols-1 gap-2 md:grid-cols-2">
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-ui-fg-subtle">
                B2B list price (₹)
              </span>
              <Input
                inputMode="decimal"
                value={b2bList}
                onChange={(event) => setB2bList(event.target.value)}
                placeholder="B2B list price"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-ui-fg-subtle">
                B2B selling price (₹)
              </span>
              <Input
                inputMode="decimal"
                value={b2bAmount}
                onChange={(event) => setB2bAmount(event.target.value)}
                placeholder="B2B selling price"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-ui-fg-subtle">
                MOQ (minimum order)
              </span>
              <Input
                inputMode="numeric"
                value={b2bMoq}
                onChange={(event) => setB2bMoq(event.target.value)}
                placeholder="MOQ"
              />
            </label>
            <label className="flex items-center gap-2 text-sm text-ui-fg-base">
              <input
                type="checkbox"
                checked={b2bGst}
                onChange={(event) => setB2bGst(event.target.checked)}
              />
              B2B price is GST-inclusive
            </label>
            <label className="flex items-center gap-2 text-sm text-ui-fg-base">
              <input
                type="checkbox"
                checked={b2bScheduled}
                onChange={(event) => setB2bScheduled(event.target.checked)}
              />
              Schedule this price
            </label>
            {b2bScheduled ? (
              <>
                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-ui-fg-subtle">
                    Starts
                  </span>
                  <Input
                    type="datetime-local"
                    value={b2bFrom}
                    onChange={(event) => setB2bFrom(event.target.value)}
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-ui-fg-subtle">
                    Ends
                  </span>
                  <Input
                    type="datetime-local"
                    value={b2bTo}
                    onChange={(event) => setB2bTo(event.target.value)}
                  />
                </label>
              </>
            ) : (
              <p className="text-xs text-ui-fg-subtle">
                Live as soon as it is saved.
              </p>
            )}
          </div>

          <div className="mt-4 flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm font-medium text-ui-fg-base">
                  Quantity tiers
                </p>
                <p className="text-xs text-ui-fg-subtle">
                  Higher quantities should not cost more per unit.
                </p>
              </div>
              <Button
                size="small"
                type="button"
                variant="secondary"
                onClick={() =>
                  setB2bTiers((current) => [
                    ...current,
                    {
                      min: current.length
                        ? String(Number(current[current.length - 1].max || 1) + 1)
                        : b2bMoq,
                      max: "",
                      amount: b2bAmount,
                    },
                  ])
                }
              >
                Add tier
              </Button>
            </div>
            {b2bTiers.length === 0 ? (
              <Text size="small" className="text-ui-fg-subtle">
                No B2B quantity tiers.
              </Text>
            ) : (
              b2bTiers.map((tier, index) => (
                <div
                  key={index}
                  className="flex flex-col gap-2 rounded-md border border-ui-border-base p-2 sm:flex-row sm:items-center"
                >
                  <Input
                    inputMode="numeric"
                    value={tier.min}
                    onChange={(event) =>
                      setB2bTiers((current) =>
                        current.map((row, position) =>
                          position === index
                            ? { ...row, min: event.target.value }
                            : row,
                        ),
                      )
                    }
                    placeholder="Min qty"
                    className="sm:w-20"
                  />
                  <Input
                    inputMode="numeric"
                    value={tier.max}
                    onChange={(event) =>
                      setB2bTiers((current) =>
                        current.map((row, position) =>
                          position === index
                            ? { ...row, max: event.target.value }
                            : row,
                        ),
                      )
                    }
                    placeholder="Max qty"
                    className="sm:w-20"
                  />
                  <Input
                    inputMode="decimal"
                    value={tier.amount}
                    onChange={(event) =>
                      setB2bTiers((current) =>
                        current.map((row, position) =>
                          position === index
                            ? { ...row, amount: event.target.value }
                            : row,
                        ),
                      )
                    }
                    placeholder="Unit price (INR)"
                    className="sm:flex-1"
                  />
                  <Button
                    size="small"
                    type="button"
                    variant="transparent"
                    className="shrink-0"
                    onClick={() =>
                      setB2bTiers((current) =>
                        current.filter((_, position) => position !== index),
                      )
                    }
                  >
                    Remove
                  </Button>
                </div>
              ))
            )}
          </div>

          {b2bNotice ? (
            <p className="mt-2 text-xs text-ui-fg-subtle">{b2bNotice}</p>
          ) : null}

          {mode === "admin" ? (
            <div className="mt-3">
              {b2bPriceListId ? (
                <Link
                  to={`/price-lists/${b2bPriceListId}`}
                  className="text-xs font-medium text-ui-fg-interactive hover:underline"
                >
                  View underlying B2B price list
                </Link>
              ) : (
                <Text size="xsmall" className="text-ui-fg-subtle">
                  The per-offer B2B price list is created on first save.
                </Text>
              )}
            </div>
          ) : null}
        </section>
      </div>

      <div className="mt-4 flex items-center justify-between gap-3 border-t border-ui-border-base pt-3">
        <Text size="xsmall" className="text-ui-fg-subtle">
          {dirty
            ? "Unsaved pricing · affects this offer only"
            : "Saves B2C and configured B2B pricing for this offer."}
        </Text>
        <Button
          size="small"
          type="button"
          isLoading={saving || b2bSaving}
          onClick={saveAllPricing}
        >
          Save pricing
        </Button>
      </div>
    </div>
  );
}


function InventoryRequestForm({
  offer,
  mode,
}: {
  offer: Offer;
  mode: StudioMode;
}) {
  const [delta, setDelta] = useState("");
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [history, setHistory] = useState<
    Array<{
      id: string;
      quantity_delta: number;
      status: string;
      reason: string;
      requested_at: string;
    }>
  >([]);

  const loadHistory = async () => {
    try {
      const endpoint =
        mode === "admin"
          ? "/admin/buildkart/inventory/requests?limit=100"
          : "/vendor/buildkart/inventory/requests?limit=100";
      const result = await request<{
        items?: Array<{
          id: string;
          offer_id: string | null;
          quantity_delta: number;
          status: string;
          reason: string;
          requested_at: string;
        }>;
      }>(endpoint);
      setHistory(
        (result.items ?? [])
          .filter((item) => item.offer_id === offer.id)
          .slice(0, 3),
      );
    } catch {
      setHistory([]);
    }
  };

  useEffect(() => {
    void loadHistory();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [offer.id, mode]);

  const submit = async () => {
    const parsed = Number(delta);
    if (!Number.isInteger(parsed) || parsed === 0) {
      setError("Enter a non-zero whole-number quantity change.");
      return;
    }
    if (!reason.trim()) {
      setError("A reason is required for an inventory request.");
      return;
    }
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      const endpoint =
        mode === "admin"
          ? "/admin/buildkart/inventory/requests"
          : "/vendor/buildkart/inventory/requests";
      const result = await request<{
        request_id: string;
        status: string;
        stock_effect: string;
      }>(endpoint, {
        method: "POST",
        body: JSON.stringify({
          offer_id: offer.id,
          quantity_delta: parsed,
          reason: reason.trim(),
        }),
      });
      setMessage(
        `Request ${result.request_id} recorded. Stock effect: ${result.stock_effect}.`,
      );
      setDelta("");
      setReason("");
      void loadHistory();
    } catch (requestError) {
      setError((requestError as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mt-3 border-t border-ui-border-base pt-3">
      <p className="text-xs font-medium uppercase tracking-wide text-ui-fg-subtle">
        Stock adjustment request
      </p>
      <div className="mt-2 flex flex-col gap-2 sm:flex-row sm:items-center">
        <Input
          inputMode="numeric"
          value={delta}
          onChange={(event) => setDelta(event.target.value)}
          placeholder="Quantity change (+/-)"
          className="sm:w-40"
        />
        <Input
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          placeholder="Reason for request"
          className="sm:flex-1"
        />
        <Button
          size="small"
          type="button"
          variant="secondary"
          isLoading={saving}
          onClick={submit}
        >
          Request adjustment
        </Button>
      </div>
      {message ? (
        <p className="mt-2 text-xs text-ui-fg-success">{message}</p>
      ) : null}
      {error ? (
        <p className="mt-2 text-xs text-ui-fg-error">{error}</p>
      ) : null}
      {history.length > 0 ? (
        <div className="mt-2 space-y-1">
          {history.map((item) => (
            <p key={item.id} className="text-xs text-ui-fg-subtle">
              {item.status} · {item.quantity_delta > 0 ? "+" : ""}
              {item.quantity_delta} · {item.reason} ·{" "}
              {new Date(item.requested_at).toLocaleDateString("en-IN")}
            </p>
          ))}
        </div>
      ) : null}
      <p className="mt-2 text-xs text-ui-fg-subtle">
        This records an audit request only. It does not change Tryton stock.
        Approval is recorded on the Inventory requests page; ERP posting remains
        a separate operator action.
      </p>
    </div>
  );
}

export function ProductStudioForm({
  mode,
  productId,
}: {
  mode: StudioMode;
  productId?: string;
}) {
  const navigate = useNavigate();
  const location = useLocation();
  const apiBase =
    mode === "admin"
      ? "/admin/buildkart/product-studio"
      : "/vendor/buildkart/product-studio";
  const draftKey = `buildkart:product-studio:${mode}:${productId ?? "new"}`;

  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [fulfilment, setFulfilment] =
    useState<FulfilmentFormValue>(EMPTY_FULFILMENT);
  const [pickupContext, setPickupContext] = useState<PickupContextView | null>(
    null,
  );
  const [studioSellerId, setStudioSellerId] = useState<string | null>(null);
  const [fulfilmentConfigError, setFulfilmentConfigError] = useState<string | null>(
    null,
  );
  const [specs, setSpecs] = useState<Spec[]>([{ ...EMPTY_SPEC }]);
  const [tags, setTags] = useState<string[]>([]);
  const [options, setOptions] = useState<Option[]>([]);
  const [variants, setVariants] = useState<Variant[]>([emptyVariant()]);
  const [offers, setOffers] = useState<Offer[]>([]);
  const [totalOfferCount, setTotalOfferCount] = useState(0);
  const [inventory, setInventory] = useState<InventoryItem[]>([]);
  const [inventoryLoading, setInventoryLoading] = useState(false);
  const [inventoryError, setInventoryError] = useState<string | null>(null);
  const [reviewMessage, setReviewMessage] = useState("");
  const [reviewLoading, setReviewLoading] = useState(false);
  const [reviewNotice, setReviewNotice] = useState<Notice | null>(null);
  const [bulkListPrice, setBulkListPrice] = useState("");
  const [bulkGstInclusive, setBulkGstInclusive] = useState(true);
  const [bulkSaving, setBulkSaving] = useState(false);
  const [bulkNotice, setBulkNotice] = useState<Notice | null>(null);
  const [optionsEditable, setOptionsEditable] = useState(true);
  const [studioManaged, setStudioManaged] = useState(true);
  const [skuPrefix, setSkuPrefix] = useState("");
  const [tagInput, setTagInput] = useState("");
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(Boolean(productId));
  const [loaded, setLoaded] = useState(!productId);
  const [dirty, setDirty] = useState(false);
  const [lastSaved, setLastSaved] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [imageUploading, setImageUploading] = useState<string | null>(null);
  const [videoUploading, setVideoUploading] = useState<string | null>(null);
  const [mediaUploadError, setMediaUploadError] = useState<string | null>(null);
  const variantImageInputRef = useRef<HTMLInputElement | null>(null);
  const pendingVariantImageSlot = useRef<{ variant: number; slot: number } | null>(null);
  const variantVideoInputRef = useRef<HTMLInputElement | null>(null);
  const pendingVariantVideo = useRef<number | null>(null);
  const [status, setStatus] = useState("draft");
  const [lifecycleState, setLifecycleState] = useState<string | null>(null);
  const [canEdit, setCanEdit] = useState(true);
  const [actingSellerId, setActingSellerId] = useState("");
  const [provisionSellerId, setProvisionSellerId] = useState("");
  const [sellerProvisionReason, setSellerProvisionReason] = useState("");
  const [actingReason, setActingReason] = useState("");
  const [actingReference, setActingReference] = useState("");
  const [view, setView] = useState<WorkspaceView>(() => {
    if (typeof window === "undefined") return "overview";
    const requested = new URLSearchParams(window.location.search).get("view");
    return WORKSPACE_VIEWS.some((entry) => entry.id === requested)
      ? (requested as WorkspaceView)
      : "overview";
  });
  const [selectedOfferId, setSelectedOfferId] = useState<string | null>(null);
  const [offerDirty, setOfferDirty] = useState(false);
  const [readiness, setReadiness] = useState<ServerReadiness | null>(null);
  const [activity, setActivity] = useState<ProductActivity[]>([]);
  const [availableChannels, setAvailableChannels] = useState<
    Array<{ id: string; name: string }>
  >([]);
  const [selectedChannelIds, setSelectedChannelIds] = useState<string[]>([]);
  const [channelsTouched, setChannelsTouched] = useState(false);
  const [bulkScope, setBulkScope] = useState<"b2c" | "b2b">("b2c");
  const [bulkSelected, setBulkSelected] = useState<string[]>([]);
  const [pendingFix, setPendingFix] = useState<ReadinessIssue | null>(null);
  const [openVariantIndex, setOpenVariantIndex] = useState<number | null>(null);
  const [optionValueDrafts, setOptionValueDrafts] = useState<Record<number, string>>({});
  const [selectedVariantIndexes, setSelectedVariantIndexes] = useState<number[]>([]);
  const [bulkSellerId, setBulkSellerId] = useState("");
  const [addVariantModalOpen, setAddVariantModalOpen] = useState(false);
  const [addVariantDraft, setAddVariantDraft] = useState({
    title: "",
    sku: "",
    seller_id: "",
    details: "",
  });
  const [addVariantError, setAddVariantError] = useState<string | null>(null);
  const [addVariantSaving, setAddVariantSaving] = useState(false);
  const [removeVariantTarget, setRemoveVariantTarget] = useState<{
    id: string;
    title: string;
    sku: string;
  } | null>(null);
  const [removeVariantError, setRemoveVariantError] = useState<string | null>(null);
  const [removeVariantSaving, setRemoveVariantSaving] = useState(false);
  const [newImageUrl, setNewImageUrl] = useState("");
  const [openInventorySku, setOpenInventorySku] = useState<string | null>(null);
  const autoOpenedVariant = useRef(false);
  const appliedPricingFocus = useRef(false);

  const navigateView = (next: WorkspaceView) => {
    setView(next);
    if (typeof window === "undefined") return;
    const url = new URL(window.location.href);
    url.searchParams.set("view", next);
    window.history.replaceState({}, "", url);
    window.scrollTo({ top: 0, behavior: "auto" });
  };

  const meta = useQuery({
    queryKey: ["buildkart", "product-studio", mode, "meta"],
    queryFn: () => request<MetaResponse>(apiBase),
  });
  const sellers = useQuery({
    queryKey: ["buildkart", "sellers", mode],
    enabled: mode === "admin",
    queryFn: () =>
      request<{ sellers: Array<{ id: string; name: string }> }>(
        "/admin/buildkart/sellers",
      ),
  });

  async function loadInventory(skus: string[]) {
    const unique = Array.from(
      new Set(skus.map((sku) => sku.trim()).filter(Boolean)),
    );
    if (unique.length === 0) {
      setInventory([]);
      setInventoryError(null);
      return;
    }
    setInventoryLoading(true);
    setInventoryError(null);
    try {
      const endpoint =
        mode === "admin"
          ? "/admin/buildkart/inventory/summary"
          : "/vendor/buildkart/inventory/summary";
      const result = await request<{ items: InventoryItem[] }>(endpoint, {
        method: "POST",
        body: JSON.stringify({ skus: unique }),
      });
      setInventory(result.items ?? []);
    } catch (error) {
      setInventoryError((error as Error).message);
      setInventory([]);
    } finally {
      setInventoryLoading(false);
    }
  }

  useEffect(() => {
    if (!productId) {
      const raw = localStorage.getItem(draftKey);
      if (raw) {
        try {
          const parsed = JSON.parse(raw) as unknown;
          if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
            throw new Error("Invalid local draft.");
          }
          const saved = parsed as Record<string, unknown>;
          const restoredOptions = normalizeDraftOptions(saved.options);
          const restoredVariants = normalizeDraftVariants(saved.variants);
          setForm(normalizeDraftForm(saved.form));
          setFulfilment(normalizeFulfilmentDraft(saved.fulfilment));
          setSpecs(normalizeDraftSpecs(saved.specs));
          setTags(normalizeDraftTags(saved.tags));
          setOptions(restoredOptions);
          setOptionValueDrafts({});
          setVariants(
            restoredVariants.length > 0 ? restoredVariants : [emptyVariant()],
          );
          setNotice({
            kind: "info",
            text: "Restored the unsaved local draft from this browser.",
          });
          setDirty(true);
        } catch {
          localStorage.removeItem(draftKey);
        }
      }
      setLoaded(true);
      return;
    }

    let cancelled = false;
    setLoading(true);
    request<{ product: StudioProduct }>(`${apiBase}/${productId}`)
      .then(({ product }) => {
        if (cancelled) return;
        setForm({
          title: product.title,
          subtitle: product.subtitle,
          description: product.description,
          category_id: product.category_id,
          brand: product.brand,
          manufacturer: product.manufacturer,
          model_number: product.model_number,
          product_type: product.product_type,
          hsn_code: product.hsn_code,
          unit_of_measure: product.unit_of_measure,
          delivery_note: draftString(product.metadata?.delivery_note),
          thumbnail: product.thumbnail,
        });
        setFulfilment(fulfilmentFromProduct(product));
        setFulfilmentConfigError(product.fulfilment?.configuration_error ?? null);
        setPickupContext(product.pickup_context ?? null);
        setStudioSellerId(product.pickup_context?.viewer_seller_id ?? null);
        setSpecs(
          product.specifications.length > 0
            ? product.specifications
            : [{ ...EMPTY_SPEC }],
        );
        setTags(product.tags);
        setOptions((product.options ?? []).filter((option) => option.name !== "__default__"));
        setOptionValueDrafts({});
        setSelectedVariantIndexes([]);
        // U-014: legacy/studio products can carry variants with no option links.
        // Fill each empty value from the variant title when exactly one option
        // value matches, so the editor is not deadlocked behind the read-only
        // guard. Nothing is written until the operator saves.
        setVariants(
          product.variants?.length
            ? fillVariantOptionsFromTitles(
                product.options ?? [],
                product.variants.map((variant) =>
                  normalizeVariantMedia(variant as unknown as Record<string, unknown>),
                ),
              )
            : [emptyVariant()],
        );
        setOffers(product.offers ?? []);

        setTotalOfferCount(Number(product.total_offer_count ?? product.offers?.length ?? 0));
        if (
          !appliedPricingFocus.current &&
          typeof window !== "undefined" &&
          new URLSearchParams(window.location.search).get("focus") === "pricing"
        ) {
          appliedPricingFocus.current = true;
          const firstOffer = (product.offers ?? [])[0];
          if (firstOffer?.id) {
            setSelectedOfferId(firstOffer.id);
            window.setTimeout(() => {
              document
                .getElementById("studio-pricing")
                ?.scrollIntoView({ behavior: "smooth", block: "start" });
            }, 500);
          }
        }
        setProvisionSellerId("");
        setSellerProvisionReason("");
        setOptionsEditable(Boolean(product.options_editable));
        setStudioManaged(Boolean(product.studio_managed));
        setStatus(product.status);
        setLifecycleState(product.lifecycle_state ?? null);
        setCanEdit(product.can_edit);
        setReadiness(product.readiness ?? null);
        setActivity(product.activity ?? []);
        setAvailableChannels(
          product.available_channels ?? product.sales_channels ?? [],
        );
        setSelectedChannelIds(
          (product.sales_channels ?? []).map((channel) => channel.id),
        );
        setLoaded(true);
        setDirty(false);
      })
      .catch((error: Error) => {
        if (!cancelled) {
          setNotice({ kind: "error", text: error.message });
          setCanEdit(false);
          setLoaded(true);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [apiBase, draftKey, productId]);

  useEffect(() => {
    if (!loaded || !canEdit) return;
    const handle = window.setTimeout(() => {
      localStorage.setItem(
        draftKey,
        JSON.stringify({
          form,
          specs,
          tags,
          options,
          variants,
          fulfilment,
          updated_at: Date.now(),
        }),
      );
    }, 700);
    return () => window.clearTimeout(handle);
  }, [canEdit, draftKey, form, fulfilment, loaded, options, specs, tags, variants]);

  useEffect(() => {
    if (!loaded) return;
    const skus = Array.from(
      new Set(offers.map((offer) => offer.sku).filter(Boolean)),
    );
    void loadInventory(skus);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, offers]);

  // Keep row selections valid when variants are removed or generated.
  useEffect(() => {
    setSelectedVariantIndexes((current) =>
      current.filter((index) => index < variants.length),
    );
  }, [variants.length]);

  // A single variant is the common case, so open it directly instead of making the operator click
  // "Edit" to fill the only row.
  useEffect(() => {
    if (!loaded) return;
    if (variants.length !== 1) return;
    if (openVariantIndex !== null || autoOpenedVariant.current) return;
    const only = variants[0];
    if (
      !only.title.trim() ||
      !only.sku.trim() ||
      !only.details.trim() ||
      !only.seller_id
    ) {
      autoOpenedVariant.current = true;
      setOpenVariantIndex(0);
    }
  }, [loaded, variants, openVariantIndex]);

  // Consume a notice passed across the create → edit navigation, then clear it from history state
  // so a refresh does not replay it.
  useEffect(() => {
    const carried = (location.state as
      | { studioNotice?: Notice }
      | null
      | undefined)?.studioNotice;
    if (!carried) return;
    setNotice(carried);
    navigate(`${location.pathname}${location.search}`, {
      replace: true,
      state: null,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.state]);

  useEffect(() => {
    if (productId) return;
    const channels = meta.data?.channels ?? [];
    if (channels.length === 0) return;
    setAvailableChannels((current) => (current.length > 0 ? current : channels));
    setSelectedChannelIds((current) => {
      if (current.length > 0) return current;
      const b2c = channels.find((channel) => /b2c/i.test(channel.name));
      return b2c ? [b2c.id] : [];
    });
  }, [productId, meta.data?.channels]);

  const validSpecs = useMemo(
    () => specs.filter((spec) => spec.name.trim() && spec.value.trim()),
    [specs],
  );

  const partialSpecRows = useMemo(
    () =>
      specs.filter(
        (spec) =>
          Boolean(spec.name.trim()) !== Boolean(spec.value.trim()),
      ),
    [specs],
  );

  const optionNames = options.map((option) => option.name.trim());

  const optionRowsComplete = options.every(
    (option) => option.name.trim() && option.values.length > 0,
  );

  const optionsMatchVariants = useMemo(() => {
    if (!optionsEditable) return true;
    if (options.length === 0) return true;
    if (!optionRowsComplete) return false;
    return variants.every((variant) =>
      optionNames.every((name) => Boolean(variant.options[name]?.trim())),
    );
  }, [optionNames, optionRowsComplete, options.length, optionsEditable, variants]);

  const duplicateSkus = useMemo(() => {
    const counts = new Map<string, number>();
    for (const variant of variants) {
      const sku = variant.sku.trim().toLowerCase();
      if (!sku) continue;
      counts.set(sku, (counts.get(sku) ?? 0) + 1);
    }
    return new Set(
      [...counts.entries()]
        .filter(([, count]) => count > 1)
        .map(([sku]) => sku),
    );
  }, [variants]);

  const duplicateCombinations = useMemo(() => {
    if (options.length === 0) return new Set<string>();
    const counts = new Map<string, number>();
    for (const variant of variants) {
      const key = combinationKey(options, variant.options);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return new Set(
      [...counts.entries()]
        .filter(([, count]) => count > 1)
        .map(([key]) => key),
    );
  }, [options, variants]);

  const variantsReady =
    variants.length > 0 &&
    variants.every(
      (variant) =>
        !isPlaceholderVariantName(variant.title) &&
        Boolean(variant.details.trim()) &&
        Boolean(variant.sku.trim()),
    ) &&
    optionRowsComplete &&
    optionsMatchVariants &&
    duplicateSkus.size === 0 &&
    duplicateCombinations.size === 0;

  const hasPricedVariants =
    variants.length > 0 &&
    variants.every((variant) =>
      offers.some(
        (offer) =>
          offer.variant_id === variant.id &&
          offer.prices.some(
            (price) =>
              price.currency_code === "inr" &&
              (price.min_quantity === null ||
                price.min_quantity === undefined) &&
              price.amount > 0,
          ),
      ),
    );

  const checks = useMemo(
    () => [
      { label: "Title", ok: Boolean(form.title.trim()), required: true },
      {
        label: "Category",
        ok: Boolean(form.category_id),
        required: true,
      },
      { label: "Search tags", ok: tags.length > 0 },
      { label: "Specifications", ok: validSpecs.length > 0 },
      { label: "Variants and SKUs", ok: variantsReady },
      {
        label: "Pricing",
        ok: hasPricedVariants,
        // Pricing needs a saved offer, so it cannot be satisfied before the record exists.
        deferred: !productId,
      },
      {
        label: "Cover image",
        ok: variants.some((variant) => (variant.images ?? []).length > 0),
      },
    ],
    [
      form.category_id,
      form.title,
      hasPricedVariants,
      productId,
      tags,
      validSpecs,
      variants,
      variantsReady,
    ],
  );

  const lockInfo = variantLockInfo({
    status,
    offerCount: Math.max(offers.length, totalOfferCount),
    studioManaged,
    optionsEditable,
    optionsCount: options.length,
    canEdit,
  });
  const structuralLocked = lockInfo.structuralLocked;
  const pricedOfferCount = offers.filter(
    (offer) => b2cBaseAmount(offer) !== null,
  ).length;
  const coverImage = variants.flatMap((variant) => variant.images ?? []).find(Boolean) ?? "";
  const reviewActionDisabled = reviewLoading || dirty || offerDirty;
  const actingSellerLabel =
    (sellers.data?.sellers ?? []).find((seller) => seller.id === actingSellerId)
      ?.name ?? actingSellerId;
  const sectionOneDone = Boolean(form.title.trim() && form.category_id);
  const sectionTwoDone = tags.length > 0;
  const sectionThreeDone = validSpecs.length > 0;
  const sectionFourDone = variantsReady;
  const sectionFiveDone = hasPricedVariants;
  const reviewChecks = [
    {
      label: "Product title",
      ok: Boolean(form.title.trim()),
      required: true,
    },
    {
      label: "Category",
      ok: Boolean(form.category_id),
      required: true,
    },
    {
      label: "At least one variant",
      ok: variants.length > 0,
      required: true,
    },
    {
      label: "Every variant has a customer-facing name",
      ok:
        variants.length > 0 &&
        variants.every((variant) => !isPlaceholderVariantName(variant.title)),
      required: true,
    },
    {
      label: "Every variant has details shown in the app",
      ok:
        variants.length > 0 &&
        variants.every((variant) => Boolean(variant.details.trim())),
      required: true,
    },
    {
      label: "Every variant has a SKU",
      ok:
        variants.length > 0 &&
        variants.every((variant) => Boolean(variant.sku.trim())),
      required: true,
    },
    {
      label: "Every variant has an INR offer price",
      ok: hasPricedVariants,
      required: true,
    },
  ];
  const reviewReady = reviewChecks.every(
    (check) => !check.required || check.ok,
  );
  const reviewStatusLabel =
    status === "published"
      ? "Published"
      : status === "proposed"
        ? "In review"
        : status === "rejected"
          ? "Needs attention"
          : reviewReady
            ? "Ready to publish"
            : "Needs attention";
  const reviewStatusColor =
    status === "published"
      ? "green"
      : status === "proposed"
        ? "blue"
        : status === "rejected" || !reviewReady
          ? "red"
          : "green";
  const update = <K extends keyof FormState>(key: K, value: FormState[K]) => {
    setForm((current) => ({ ...current, [key]: value }));
    setDirty(true);
    setNotice(null);
  };

  const addTagValues = (raw: string) => {
    const candidates = raw
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean);
    if (candidates.length === 0) return;
    setTags((current) => {
      const next = [...current];
      for (const candidate of candidates) {
        if (
          !next.some(
            (value) => value.toLowerCase() === candidate.toLowerCase(),
          )
        ) {
          next.push(candidate);
        }
      }
      return next;
    });
    setTagInput("");
    setDirty(true);
    setNotice(null);
  };

  const removeTag = (value: string) => {
    setTags((current) => current.filter((tag) => tag !== value));
    setDirty(true);
  };

  const updateSpec = (index: number, patch: Partial<Spec>) => {
    setSpecs((current) =>
      current.map((spec, position) =>
        position === index ? { ...spec, ...patch } : spec,
      ),
    );
    setDirty(true);
    setNotice(null);
  };

  const addSpec = () => {
    setSpecs((current) => [...current, { ...EMPTY_SPEC }]);
    setDirty(true);
  };

  const removeSpec = (index: number) => {
    setSpecs((current) => {
      const next = current.filter((_, position) => position !== index);
      return next.length > 0 ? next : [{ ...EMPTY_SPEC }];
    });
    setDirty(true);
  };

  const updateVariant = (index: number, patch: Partial<Variant>) => {
    setVariants((current) =>
      current.map((variant, position) =>
        position === index ? { ...variant, ...patch } : variant,
      ),
    );
    setDirty(true);
    setNotice(null);
  };

  const updateVariantImages = (index: number, images: string[]) => {
    const cleaned = images.map((value) => value.trim()).filter(Boolean).slice(0, 3);
    updateVariant(index, { images: cleaned, image_url: cleaned[0] ?? "" });
  };

  /** Local image upload for one SKU image slot (max 3 images per variant). */
  const uploadVariantImage = async (
    file: File | undefined,
    variantIndex: number,
    slot: number,
  ) => {
    if (!file) return;
    setMediaUploadError(null);
    setImageUploading(`image:${variantIndex}`);
    try {
      const uploaded = await uploadProductImage(file);
      setVariants((current) =>
        current.map((variant, position) => {
          if (position !== variantIndex) return variant;
          const cleaned = (variant.images ?? []).map((value) => value.trim()).filter(Boolean);
          if (slot < cleaned.length) cleaned[slot] = uploaded.url;
          else cleaned.push(uploaded.url);
          const images = Array.from(new Set(cleaned)).slice(0, 3);
          return { ...variant, images, image_url: images[0] ?? "" };
        }),
      );
      setDirty(true);
      setNotice(null);
    } catch (caught) {
      setMediaUploadError((caught as Error).message);
    } finally {
      setImageUploading(null);
    }
  };

  /** Local MP4 upload for one SKU video (≤ 5 s, ≤ 15 MB). */
  const uploadVariantVideo = async (file: File | undefined, variantIndex: number) => {
    if (!file) return;
    setMediaUploadError(null);
    setVideoUploading(`video:${variantIndex}`);
    try {
      const problem = checkLocalVideo(file);
      if (problem) {
        setMediaUploadError(problem);
        return;
      }
      const probed = await probeLocalVideoDuration(file);
      if (probed !== null && probed > MAX_PRODUCT_VIDEO_SECONDS) {
        setMediaUploadError(
          `${file.name}: videos must be 5 seconds or shorter (this file is ${probed.toFixed(1)}s).`,
        );
        return;
      }
      const uploaded = await uploadProductVideo(file);
      setVariants((current) =>
        current.map((variant, position) =>
          position === variantIndex
            ? {
                ...variant,
                video_url: uploaded.url,
                video_duration_seconds: uploaded.duration_seconds,
              }
            : variant,
        ),
      );
      setDirty(true);
      setNotice(null);
    } catch (caught) {
      setMediaUploadError((caught as Error).message);
    } finally {
      setVideoUploading(null);
    }
  };

  const removeVariant = (index: number) => {
    setVariants((current) =>
      current.filter((_, position) => position !== index),
    );
    setSelectedVariantIndexes([]);
    setOpenVariantIndex(null);
    setDirty(true);
  };

  const addVariant = () => {
    setVariants((current) => {
      const next = [...current, emptyVariant()];
      setOpenVariantIndex(next.length - 1);
      return next;
    });
    setDirty(true);
    setNotice(null);
  };

  const duplicateVariant = (index: number) => {
    setVariants((current) => {
      const source = current[index];
      if (!source) return current;
      const next = [
        ...current,
        {
          ...source,
          id: undefined,
          title:
            source.title.trim() && !isPlaceholderVariantName(source.title)
              ? `${source.title.trim()} copy`
              : "",
          images: [...(source.images ?? [])],
          sku: "",
          ean: "",
          upc: "",
          barcode: "",
        },
      ];
      setOpenVariantIndex(next.length - 1);
      return next;
    });
    setDirty(true);
    setNotice(null);
  };

  const toggleVariantSelected = (index: number) => {
    setSelectedVariantIndexes((current) =>
      current.includes(index)
        ? current.filter((value) => value !== index)
        : [...current, index].sort((left, right) => left - right),
    );
  };

  const toggleAllVariantsSelected = () => {
    setSelectedVariantIndexes((current) =>
      current.length === variants.length
        ? []
        : variants.map((_, index) => index),
    );
  };

  const selectedVariantIndexSet = new Set(selectedVariantIndexes);

  const duplicateSelectedVariants = () => {
    if (selectedVariantIndexes.length === 0) return;
    setVariants((current) => {
      const copies = selectedVariantIndexes
        .map((index) => current[index])
        .filter(Boolean)
        .map((source) => ({
          ...source,
          id: undefined,
          title:
            source.title.trim() && !isPlaceholderVariantName(source.title)
              ? `${source.title.trim()} copy`
              : "",
          images: [...(source.images ?? [])],
          sku: "",
          ean: "",
          upc: "",
          barcode: "",
        }));
      return [...current, ...copies];
    });
    setSelectedVariantIndexes([]);
    setDirty(true);
    setNotice({
      kind: "info",
      text: "Duplicated selected variants. Add unique SKUs before saving.",
    });
  };

  const removeSelectedVariants = () => {
    if (selectedVariantIndexes.length === 0) return;
    if (selectedVariantIndexes.length >= variants.length) {
      setNotice({ kind: "error", text: "Keep at least one variant." });
      return;
    }
    setVariants((current) =>
      current.filter((_, index) => !selectedVariantIndexSet.has(index)),
    );
    setSelectedVariantIndexes([]);
    setOpenVariantIndex(null);
    setDirty(true);
    setNotice(null);
  };

  const applySellerToSelected = () => {
    if (selectedVariantIndexes.length === 0) return;
    if (!bulkSellerId) {
      setNotice({
        kind: "error",
        text: "Choose a seller for the selected variants.",
      });
      return;
    }
    setVariants((current) =>
      current.map((variant, index) =>
        selectedVariantIndexSet.has(index)
          ? { ...variant, seller_id: bulkSellerId }
          : variant,
      ),
    );
    setDirty(true);
    setNotice({
      kind: "info",
      text: `Assigned seller to ${selectedVariantIndexes.length} selected variant${selectedVariantIndexes.length === 1 ? "" : "s"}.`,
    });
  };

  // ---- Option axes (new / unlocked products) ----
  const addOptionRow = () => {
    if (options.length >= 3) {
      setNotice({ kind: "error", text: "A product can have at most 3 options." });
      return;
    }
    setOptions((current) => [...current, { name: "", values: [] }]);
    setOptionValueDrafts((current) => ({ ...current, [options.length]: "" }));
    setDirty(true);
    setNotice(null);
  };

  const removeOptionRow = (index: number) => {
    setOptions((current) =>
      current.filter((_, position) => position !== index),
    );
    setOptionValueDrafts({});
    setSelectedVariantIndexes([]);
    setDirty(true);
  };

  const updateOptionName = (index: number, name: string) => {
    setOptions((current) =>
      current.map((option, position) =>
        position === index ? { ...option, name } : option,
      ),
    );
    setDirty(true);
    setNotice(null);
  };

  const updateOptionValues = (index: number, raw: string) => {
    setOptionValueDrafts((current) => ({ ...current, [index]: raw }));
    const values = raw
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean);
    setOptions((current) =>
      current.map((option, position) =>
        position === index ? { ...option, values } : option,
      ),
    );
    setDirty(true);
    setNotice(null);
  };

  const generateVariantsFromOptions = () => {
    let combinations: Array<{ title: string; options: Record<string, string> }>;
    try {
      combinations = generateVariantCombinations(options);
    } catch (error) {
      setNotice({ kind: "error", text: (error as Error).message });
      return;
    }
    const existingByKey = new Map(
      variants.map((variant) => [
        combinationKey(options, variant.options),
        variant,
      ]),
    );
    const nextVariants = combinations.map((combination) => {
      const source = existingByKey.get(
        combinationKey(options, combination.options),
      );
      if (!source) {
        return {
          ...emptyVariant(),
          title: combination.title,
          options: combination.options,
        };
      }
      return {
        ...source,
        title:
          source.title.trim() && !isPlaceholderVariantName(source.title)
            ? source.title
            : combination.title,
        options: combination.options,
      };
    });
    setVariants(nextVariants);
    setSelectedVariantIndexes([]);
    setOpenVariantIndex(null);
    setOptionValueDrafts({});
    setDirty(true);
    setNotice({
      kind: "info",
      text: `Generated ${nextVariants.length} variant${nextVariants.length === 1 ? "" : "s"} from options. Fill SKUs, sellers and details, then save.`,
    });
  };

  // ---- Add variant to a live / offered product (audited server flow) ----
  const openAddVariantModal = () => {
    const defaultSeller =
      offers.find((offer) => offer.seller_id)?.seller_id ??
      actingSellerId ??
      sellers.data?.sellers?.[0]?.id ??
      "";
    setAddVariantDraft({
      title: "",
      sku: "",
      seller_id: mode === "admin" ? defaultSeller : "",
      details: "",
    });
    setAddVariantError(null);
    setAddVariantModalOpen(true);
  };

  const closeAddVariantModal = () => {
    if (addVariantSaving) return;
    setAddVariantModalOpen(false);
    setAddVariantError(null);
  };

  const submitAddVariant = async () => {
    if (!productId || addVariantSaving) return;
    const nameProblem = variantNameError(addVariantDraft.title);
    if (nameProblem) {
      setAddVariantError(nameProblem);
      return;
    }
    if (!addVariantDraft.sku.trim()) {
      setAddVariantError("Enter a unique SKU for the new variant.");
      return;
    }
    if (mode === "admin" && !addVariantDraft.seller_id) {
      setAddVariantError("Select the seller who owns the new variant’s offer.");
      return;
    }
    if (!addVariantDraft.details.trim()) {
      setAddVariantError(
        "Add the customer-facing details for the new variant.",
      );
      return;
    }
    setAddVariantSaving(true);
    setAddVariantError(null);
    const title = addVariantDraft.title.trim();
    const sku = addVariantDraft.sku.trim();
    try {
      const result = await request<{ product: StudioProduct }>(
        `${apiBase}/${productId}/variants`,
        {
          method: "POST",
          body: JSON.stringify({
            title,
            sku,
            details: addVariantDraft.details.trim(),
            ...(mode === "admin"
              ? { seller_id: addVariantDraft.seller_id }
              : {}),
          }),
        },
      );
      const product = result.product;
      setOptions(
        (product.options ?? []).filter((option) => option.name !== "__default__"),
      );
      setOptionValueDrafts({});
      const nextVariants = product.variants?.length
        ? product.variants.map((variant) =>
            normalizeVariantMedia(variant as unknown as Record<string, unknown>),
          )
        : [emptyVariant()];
      setVariants(nextVariants);
      setOffers(product.offers ?? []);

      setTotalOfferCount(Number(product.total_offer_count ?? product.offers?.length ?? 0));
      setStatus(product.status);
      setLifecycleState(product.lifecycle_state ?? null);
      setCanEdit(product.can_edit);
      setOptionsEditable(Boolean(product.options_editable));
      setStudioManaged(Boolean(product.studio_managed));
      setReadiness(product.readiness ?? null);
      setActivity(product.activity ?? []);
      setAvailableChannels(
        product.available_channels ?? product.sales_channels ?? [],
      );
      setSelectedChannelIds(
        (product.sales_channels ?? []).map((channel) => channel.id),
      );
      const addedIndex = nextVariants.findIndex((variant) => variant.sku === sku);
      setOpenVariantIndex(addedIndex >= 0 ? addedIndex : null);
      setSelectedVariantIndexes([]);
      setAddVariantModalOpen(false);
      setDirty(false);
      setLastSaved(new Date().toLocaleTimeString());
      setNotice({
        kind: "success",
        text: `Variant “${title}” added. Set its B2C price in Pricing before it can sell.`,
      });
    } catch (error) {
      setAddVariantError(
        (error as Error).message || "The variant could not be added.",
      );
    } finally {
      setAddVariantSaving(false);
    }
  };

  // ---- Remove a variant from a live / offered product (audited server flow) ----
  const openRemoveVariantModal = (variant: Variant) => {
    if (!variant.id) return;
    if (dirty || offerDirty) {
      setNotice({
        kind: "error",
        text: "Save or discard your unsaved changes before removing a variant.",
      });
      return;
    }
    setRemoveVariantTarget({
      id: variant.id,
      title: variant.title.trim() || "Unnamed variant",
      sku: variant.sku.trim() || "no SKU",
    });
    setRemoveVariantError(null);
  };

  const closeRemoveVariantModal = () => {
    if (removeVariantSaving) return;
    setRemoveVariantTarget(null);
    setRemoveVariantError(null);
  };

  const submitRemoveVariant = async () => {
    if (!productId || !removeVariantTarget || removeVariantSaving) return;
    setRemoveVariantSaving(true);
    setRemoveVariantError(null);
    const removedTitle = removeVariantTarget.title;
    try {
      const result = await request<{ product: StudioProduct; warnings?: string[] }>(
        `${apiBase}/${productId}/variants/${encodeURIComponent(removeVariantTarget.id)}`,
        { method: "DELETE" },
      );
      const product = result.product;
      setOptions(
        (product.options ?? []).filter((option) => option.name !== "__default__"),
      );
      setOptionValueDrafts({});
      setVariants(
        product.variants?.length
          ? product.variants.map((variant) =>
              normalizeVariantMedia(variant as unknown as Record<string, unknown>),
            )
          : [emptyVariant()],
      );
      setOffers(product.offers ?? []);

      setTotalOfferCount(Number(product.total_offer_count ?? product.offers?.length ?? 0));
      setStatus(product.status);
      setLifecycleState(product.lifecycle_state ?? null);
      setCanEdit(product.can_edit);
      setOptionsEditable(Boolean(product.options_editable));
      setStudioManaged(Boolean(product.studio_managed));
      setReadiness(product.readiness ?? null);
      setActivity(product.activity ?? []);
      setAvailableChannels(
        product.available_channels ?? product.sales_channels ?? [],
      );
      setSelectedChannelIds(
        (product.sales_channels ?? []).map((channel) => channel.id),
      );
      setOpenVariantIndex(null);
      setSelectedVariantIndexes([]);
      setRemoveVariantTarget(null);
      setDirty(false);
      setLastSaved(new Date().toLocaleTimeString());
      const warnings = Array.isArray(result.warnings)
        ? result.warnings.filter(Boolean)
        : [];
      setNotice({
        kind: warnings.length ? "error" : "success",
        text: warnings.length
          ? `Variant “${removedTitle}” removed, but cleanup warnings: ${warnings.join(" ")}`
          : `Variant “${removedTitle}” removed.`,
      });
    } catch (error) {
      setRemoveVariantError(
        (error as Error).message || "The variant could not be removed.",
      );
    } finally {
      setRemoveVariantSaving(false);
    }
  };

  // Close the add/remove-variant dialogs on Escape.
  useEffect(() => {
    if (!addVariantModalOpen && !removeVariantTarget) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (addVariantModalOpen) closeAddVariantModal();
      else closeRemoveVariantModal();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [addVariantModalOpen, addVariantSaving, removeVariantTarget, removeVariantSaving]);

  const fillBlankSkus = () => {
    const prefix = skuPrefix.trim();
    if (!prefix) {
      setNotice({ kind: "error", text: "Enter a SKU prefix first." });
      return;
    }
    if (!variants.some((variant) => !variant.sku.trim())) {
      setNotice({ kind: "info", text: "Every variant already has a SKU." });
      return;
    }

    const used = new Set(
      variants
        .map((variant) => variant.sku.trim().toLowerCase())
        .filter(Boolean),
    );
    const generated: string[] = [];
    let index = 1;
    for (const variant of variants) {
      if (variant.sku.trim()) {
        generated.push(variant.sku);
        continue;
      }
      let candidate = `${prefix}-${String(index).padStart(2, "0")}`;
      while (used.has(candidate.toLowerCase())) {
        index += 1;
        candidate = `${prefix}-${String(index).padStart(2, "0")}`;
      }
      used.add(candidate.toLowerCase());
      generated.push(candidate);
      index += 1;
    }

    setVariants((current) =>
      current.map((variant, position) => ({
        ...variant,
        sku: variant.sku.trim() ? variant.sku : generated[position],
      })),
    );
    setDirty(true);
    setNotice({ kind: "success", text: "Filled blank SKUs with the prefix." });
  };

  const applyBulkReferencePricing = async () => {
    const listMinor = Math.round(Number(bulkListPrice) * 100);
    if (!Number.isInteger(listMinor) || listMinor <= 0) {
      setBulkNotice({
        kind: "error",
        text: "Enter a positive list price before applying bulk reference pricing.",
      });
      return;
    }
    const eligible = offers.filter(
      (offer) =>
        bulkSelected.includes(offer.id) &&
        offer.prices.some(
          (price) =>
            price.currency_code === "inr" &&
            (price.min_quantity === null || price.min_quantity === undefined),
        ),
    );
    if (bulkSelected.length === 0) {
      setBulkNotice({
        kind: "info",
        text: "Select at least one offer before applying a bulk change.",
      });
      return;
    }
    if (eligible.length === 0) {
      setBulkNotice({
        kind: "info",
        text: "The selected offers have no base selling price yet. Price them individually first.",
      });
      return;
    }
    const blocked = eligible.flatMap((offer) => {
      const selling = offer.prices.find(
        (price) =>
          price.currency_code === "inr" &&
          (price.min_quantity === null || price.min_quantity === undefined),
      );
      return selling && selling.amount > listMinor
        ? [`${offer.sku || offer.id} (${inrMinor(selling.amount)})`]
        : [];
    });
    if (blocked.length > 0) {
      setBulkNotice({
        kind: "error",
        text: `No offers were updated. The list price ${inrMinor(
          listMinor,
        )} is below the current selling price for: ${blocked.join(", ")}.`,
      });
      return;
    }
    setBulkSaving(true);
    setBulkNotice(null);
    const failures: string[] = [];
    let updatedCount = 0;
    for (const offer of eligible) {
      try {
        const endpoint =
          mode === "admin"
            ? `/admin/buildkart/offers/${offer.id}/pricing`
            : `/vendor/buildkart/offers/${offer.id}/pricing`;
        const result = await request<{
          pricing: { sku: string; prices: OfferPrice[] };
        }>(endpoint, {
          method: "POST",
          body: JSON.stringify({
            prices: offer.prices.map((price) => ({
              id: price.id,
              // Offer price rows and the pricing endpoint both speak minor units.
              amount: Number(price.amount),
              currency_code: price.currency_code,
              min_quantity: price.min_quantity ?? null,
              max_quantity: price.max_quantity ?? null,
              ...(price.rules && Object.keys(price.rules).length > 0
                ? { rules: price.rules }
                : {}),
            })),
            reason: null,
            list_price_minor: listMinor,
            gst_inclusive: bulkGstInclusive,
            enforce_policy: true,
          }),
        });
        setOffers((current) =>
          current.map((row) =>
            row.id === offer.id
              ? {
                  ...row,
                  sku: result.pricing.sku,
                  list_price_minor: listMinor,
                  gst_inclusive: bulkGstInclusive,
                  prices: (result.pricing.prices ?? []).map((price) => ({
                    ...price,
                    amount: Number(price.amount),
                  })),
                }
              : row,
          ),
        );
        updatedCount += 1;
      } catch (error) {
        failures.push(`${offer.sku}: ${(error as Error).message}`);
      }
    }
    setBulkSaving(false);
    if (failures.length > 0) {
      setBulkNotice({
        kind: "error",
        text: `${updatedCount} offers updated. Failed: ${failures.join("; ")}`,
      });
    } else {
      setBulkSelected([]);
      setBulkNotice({
        kind: "success",
        text: `${updatedCount} selected offers updated with list price and GST setting. Selling prices were preserved.`,
      });
      void refreshProduct();
    }
  };

  const runReviewAction = async (
    action:
      | "submit"
      | "approve"
      | "reject"
      | "request-changes"
      | "reopen"
      | "withdraw"
      | "unpublish"
      | "pause"
      | "archive"
      | "restore",
  ) => {
    if (!productId) {
      setReviewNotice({
        kind: "error",
        text: "Save the draft before using the review workflow.",
      });
      return;
    }
    if (
      (action === "reject" || action === "request-changes") &&
      !reviewMessage.trim()
    ) {
      setReviewNotice({
        kind: "error",
        text: "Add a review message before rejecting or requesting changes.",
      });
      return;
    }
    setReviewLoading(true);
    setReviewNotice(null);
    try {
      const result = await request<{
        product: { id: string; status: string; title: string };
        action: string;
      }>(`${apiBase}/${productId}/review`, {
        method: "POST",
        body: JSON.stringify({
          action,
          message: reviewMessage || undefined,
          reason: actingReason || reviewMessage || undefined,
          ...(mode === "admin" && actingSellerId
            ? {
                acting_for_seller_id: actingSellerId,
                reference: actingReference || undefined,
              }
            : {}),
        }),
      });
      setStatus(result.product.status);
      if (action === "unpublish") setLifecycleState("unpublished");
      else if (action === "pause") setLifecycleState("paused");
      else if (action === "archive") setLifecycleState("archived");
      else if (action === "restore") setLifecycleState("restored");
      else if (action === "request-changes" && status === "published") {
        setLifecycleState("changes_requested");
      } else if (action === "approve") setLifecycleState(null);
      setReviewMessage("");
      setDirty(false);
      setReviewNotice({
        kind: "success",
        text:
          action === "approve"
            ? "Product published. A STATUS_CHANGE audit record was written."
            : action === "reject"
              ? "Product rejected with the review message."
              : action === "request-changes"
                ? "Change request recorded."
                : action === "reopen"
                  ? "Product reopened as a draft."
                  : action === "withdraw"
                    ? "Submission withdrawn; product is a draft again."
                    : action === "unpublish"
                      ? "Product unpublished and returned to draft."
                      : action === "pause"
                        ? "Product paused and removed from the active catalogue."
                        : action === "archive"
                          ? "Product archived as a draft."
                          : action === "restore"
                            ? "Product restored as a draft."
                            : "Product submitted for review.",
      });
    } catch (error) {
      setReviewNotice({
        kind: "error",
        text: (error as Error).message,
      });
    } finally {
      setReviewLoading(false);
    }
  };

  const save = async () => {
    if (imageUploading !== null || videoUploading !== null) {
      setNotice({
        kind: "error",
        text: "Wait for the media upload to finish before saving.",
      });
      return;
    }
    if (!form.title.trim()) {
      setNotice({ kind: "error", text: "Enter a product title before saving." });
      return;
    }
    if (partialSpecRows.length > 0) {
      setNotice({
        kind: "error",
        text: "Complete or remove the partially filled specification rows before saving.",
      });
      return;
    }
    if (optionsEditable && !optionRowsComplete) {
      setNotice({
        kind: "error",
        text: "Complete every option name and add at least one value.",
      });
      return;
    }
    if (optionsEditable && !optionsMatchVariants) {
      setNotice({
        kind: "error",
        text: "Option values do not match the variants. Use Fix options to map them from the variant titles, or contact support.",
      });
      return;
    }
    const variantNameProblems = variants
      .map((variant, index) => {
        const issue = variantNameError(variant.title);
        return issue ? `Variant ${index + 1}: ${issue}` : null;
      })
      .filter(Boolean);
    if (variantNameProblems.length > 0) {
      setNotice({ kind: "error", text: variantNameProblems.join(" ") });
      return;
    }
    const variantDetailProblems = variants
      .map((variant, index) =>
        !variant.details.trim()
          ? `Variant ${index + 1} (${variant.title.trim()}): add customer-facing details.`
          : null,
      )
      .filter(Boolean);
    if (variantDetailProblems.length > 0) {
      setNotice({ kind: "error", text: variantDetailProblems.join(" ") });
      return;
    }
    if (duplicateSkus.size > 0) {
      setNotice({ kind: "error", text: "SKUs must be unique." });
      return;
    }
    if (duplicateCombinations.size > 0) {
      setNotice({ kind: "error", text: "Variant combinations must be unique." });
      return;
    }
    if (
      mode === "admin" &&
      !productId &&
      variants.some((variant) => !variant.seller_id)
    ) {
      setNotice({
        kind: "error",
        text: "Select a seller for every variant before creating the product.",
      });
      return;
    }
    if (mode === "admin" && provisionSellerId && !sellerProvisionReason.trim()) {
      setNotice({
        kind: "error",
        text: "Enter a reason before provisioning seller offers.",
      });
      return;
    }

    setSaving(true);
    setNotice(null);
    try {
      const coverImage = variants.flatMap((variant) => variant.images ?? []).find(Boolean) ?? "";
      const payload = {
        ...form,
        // The cover is always the first image of the first SKU that has one.
        thumbnail: coverImage,
        ...(mode === "admin" && provisionSellerId
          ? {
              seller_id: provisionSellerId,
              seller_provision_reason: sellerProvisionReason,
            }
          : {}),
        // On create an untouched list means "use the deployment default"; only an explicit
        // selection (or an edit) is sent as-is, so a product is never published to no channel.
        ...(selectedChannelIds.length > 0 || productId || channelsTouched
          ? { sales_channel_ids: selectedChannelIds }
          : {}),
        tags,
        specifications: validSpecs.map((spec) => ({
          name: spec.name,
          value: spec.value,
          unit: spec.unit,
        })),
        options: options.map((option) => ({
          name: option.name,
          values: option.values,
        })),
        fulfilment: {
          mode: fulfilment.mode,
          pickup_point_by_seller: fulfilment.pickup_point_by_seller,
          pickup_address: fulfilment.pickup_address
            ? {
                seller_id: fulfilment.pickup_address.seller_id,
                point_name: fulfilment.pickup_address.point_name,
                address_1: fulfilment.pickup_address.address_1,
                address_2: fulfilment.pickup_address.address_2 || null,
                city: fulfilment.pickup_address.city,
                state: fulfilment.pickup_address.state,
                pincode: fulfilment.pickup_address.pincode,
                phone: fulfilment.pickup_address.phone || null,
                hours: fulfilment.pickup_address.hours || null,
              }
            : null,
        },
        variants: variants.map((variant) => {
          const images = Array.from(new Set((variant.images ?? []).map((value) => value.trim()).filter(Boolean))).slice(0, 3);
          const videoUrl = variant.video_url.trim();
          return {
            id: variant.id ?? null,
            title: variant.title,
            details: variant.details,
            image_url: images[0] ?? "",
            images,
            video_url: videoUrl || null,
            video_duration_seconds: videoUrl
              ? variant.video_duration_seconds ?? null
              : null,
            sku: variant.sku,
            ean: variant.ean,
            upc: variant.upc,
            barcode: variant.barcode,
            options: variant.options,
            seller_id: variant.seller_id || null,
          };
        }),
      };
      const result = await request<{ product: StudioProduct }>(
        productId ? `${apiBase}/${productId}` : apiBase,
        {
          method: "POST",
          body: JSON.stringify(payload),
        },
      );
      localStorage.removeItem(draftKey);
      setDirty(false);
      setLastSaved(new Date().toLocaleTimeString());
      setStatus(result.product.status);
      setCanEdit(result.product.can_edit);
      setOptions(
        (result.product.options ?? []).filter((option) => option.name !== "__default__"),
      );
      setOptionValueDrafts({});
      setSelectedVariantIndexes([]);
      setVariants(
        result.product.variants?.length
          ? result.product.variants.map((variant) =>
              normalizeVariantMedia(variant as unknown as Record<string, unknown>),
            )
          : [emptyVariant()],
      );
      setOffers(result.product.offers ?? []);

      setTotalOfferCount(Number(result.product.total_offer_count ?? result.product.offers?.length ?? 0));
      setFulfilment(fulfilmentFromProduct(result.product));
      setFulfilmentConfigError(
        result.product.fulfilment?.configuration_error ?? null,
      );
      setPickupContext(result.product.pickup_context ?? null);
      if (result.product.pickup_context?.viewer_seller_id) {
        setStudioSellerId(result.product.pickup_context.viewer_seller_id);
      }
      setOptionsEditable(Boolean(result.product.options_editable));
      setStudioManaged(Boolean(result.product.studio_managed));
      setReadiness(result.product.readiness ?? null);
      setActivity(result.product.activity ?? []);
      setAvailableChannels(
        result.product.available_channels ?? result.product.sales_channels ?? [],
      );
      setSelectedChannelIds(
        (result.product.sales_channels ?? []).map((channel) => channel.id),
      );
      // On create the success message travels with the navigation, so the old page never renders a
      // stale "New product · not created yet" header.
      if (productId) {
        setNotice({
          kind: "success",
          text: "Product changes saved to the server.",
        });
      }
      if (pendingFix) {
        setPendingFix(null);
        setReviewNotice({
          kind: "success",
          text: "Server readiness re-checked after saving.",
        });
        navigateView("review");
      }
      if (!productId) {
        // Keep the operator on the same destination after the record is created; otherwise the
        // edit route remounts at Overview and feels like a different screen.
        navigate(`/product-studio/${result.product.id}?view=variants&focus=pricing`, {
          state: {
            studioNotice: {
              kind: "success",
              text: "Variant saved. Set its B2C and B2B price next.",
            },
          },
        });
      }
    } catch (error) {
      setNotice({
        kind: "error",
        text: (error as Error).message,
      });
    } finally {
      setSaving(false);
    }
  };

  const refreshProduct = async () => {
    if (!productId) return;
    try {
      const { product } = await request<{ product: StudioProduct }>(
        `${apiBase}/${productId}`,
      );
      setReadiness(product.readiness ?? null);
      setActivity(product.activity ?? []);
      setAvailableChannels(
        product.available_channels ?? product.sales_channels ?? [],
      );
      setSelectedChannelIds(
        (product.sales_channels ?? []).map((channel) => channel.id),
      );
      setStatus(product.status);
      setOffers(product.offers ?? []);

      setTotalOfferCount(Number(product.total_offer_count ?? product.offers?.length ?? 0));
      setOptions(
        (product.options ?? []).filter((option) => option.name !== "__default__"),
      );
      setOptionValueDrafts({});
      setSelectedVariantIndexes([]);
      setOptionsEditable(Boolean(product.options_editable));
      setVariants(
        product.variants?.length ? product.variants : [emptyVariant()],
      );
    } catch {
      // Readiness refresh is best-effort; saved server state remains authoritative.
    }
  };

  const gotoIssue = (issue: ReadinessIssue) => {
    setPendingFix(issue);
    navigateView(issue.view);
    if (issue.offer_id) setSelectedOfferId(issue.offer_id);
    window.setTimeout(() => {
      const target =
        (issue.field ? document.getElementById(issue.field) : null) ??
        (issue.offer_id
          ? document.getElementById(`offer-price-${issue.offer_id}`)
          : null) ??
        (issue.variant_id
          ? document.getElementById(`variant-title-${issue.variant_id}`)
          : null);
      target?.scrollIntoView({ behavior: "smooth", block: "center" });
      (target as HTMLElement | null)?.focus?.({ preventScroll: true });
    }, 250);
  };

  useEffect(() => {
    if (typeof window === "undefined") return;
    const guard = (event: BeforeUnloadEvent) => {
      if (!dirty && !offerDirty) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [dirty, offerDirty]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onKey = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== "s") {
        return;
      }
      event.preventDefault();
      if (!dirty) return;
      void save();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const reset = () => {
    if (!window.confirm("Discard this local draft and start again?")) return;
    localStorage.removeItem(draftKey);
    setForm(EMPTY_FORM);
    setSpecs([{ ...EMPTY_SPEC }]);
    setTags([]);
    setOptions([]);
    setOptionValueDrafts({});
    setSelectedVariantIndexes([]);
    setVariants([emptyVariant()]);
    setSkuPrefix("");
    setTagInput("");
    setDirty(false);
    setNotice({ kind: "info", text: "Started a new local draft." });
    if (productId) {
      navigate("/product-studio");
    }
  };

  const duplicateAsNewProduct = () => {
    if (!productId) return;
    const targetKey = `buildkart:product-studio:${mode}:new`;
    if (
      localStorage.getItem(targetKey) &&
      !window.confirm(
        "Replace the existing unsaved new-product draft with a copy of this product?",
      )
    ) {
      return;
    }
    const draft = {
      form: {
        ...form,
        title: `${form.title.trim() || "Product"} (copy)`,
      },
      specs: validSpecs.length > 0 ? validSpecs : [{ ...EMPTY_SPEC }],
      tags,
      options: options
        .filter((option) => option.name.trim() !== "__default__")
        .map((option) => ({ name: option.name, values: [...option.values] })),
      variants: variants.map((variant) => ({
        ...variant,
        id: undefined,
        sku: "",
        ean: "",
        upc: "",
        barcode: "",
        images: [...(variant.images ?? [])],
      })),
      updated_at: Date.now(),
    };
    localStorage.setItem(targetKey, JSON.stringify(draft));
    navigate("/products/new?view=variants", {
      state: {
        studioNotice: {
          kind: "info",
          text: `Duplicated “${form.title.trim() || "product"}”. Assign new SKUs and review before saving — saving publishes the new listing.`,
        },
      },
    });
  };

  const mediaUploading = imageUploading !== null || videoUploading !== null;
  const editMedia = () => {
    if (variants.length === 0) return;
    const withMedia = variants.findIndex(
      (variant) =>
        (variant.images ?? []).some((value) => value.trim()) ||
        Boolean(variant.video_url.trim()),
    );
    setOpenVariantIndex(withMedia >= 0 ? withMedia : 0);
    navigateView("variants");
    window.setTimeout(() => {
      const target =
        document.getElementById("studio-variant-media") ??
        document.getElementById("studio-variants");
      target?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 250);
  };
  const previewTitle = form.title.trim() || "Untitled product";
  const previewCategory =
    meta.data?.categories.find((category) => category.id === form.category_id)
      ?.name ?? "No category selected";
  const createBlockers = !productId
    ? [
        !form.title.trim() ? "title" : null,
        !form.category_id ? "category" : null,
        variants.some(
          (variant) =>
            isPlaceholderVariantName(variant.title) ||
            !variant.details.trim() ||
            !variant.sku.trim() ||
            !variant.seller_id,
        )
          ? "customer-facing name, SKU, seller and details on every variant"
          : null,
      ].filter(Boolean)
    : [];

  return (
    <StudioSaveContext.Provider
      value={{
        onSave: save,
        saving,
        dirty,
        canSave: Boolean(form.title.trim()) && !mediaUploading,
        isNew: !productId,
      }}
    >
    <div className="flex flex-col gap-y-3 pb-24">
      <Container className="p-0">
        <div className="flex flex-col gap-4 px-6 py-5 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Heading level="h1">
                {productId ? "Edit product" : "New product"}
              </Heading>
              <EnvironmentBadge />
              <StatusBadge
                color={
                  !productId
                    ? "grey"
                    : status === "published"
                      ? "green"
                      : status === "proposed"
                        ? "blue"
                        : "grey"
                }
              >
                {productId ? status : "Not created"}
              </StatusBadge>
              {readiness && readiness.channels.b2c.enabled !== false ? (
                <StatusBadge
                  color={readiness.channels.b2c.visible ? "green" : "orange"}
                >
                  {readiness.channels.b2c.visible
                    ? "B2C live"
                    : status === "published"
                      ? "B2C · Not live"
                      : "B2C · Not live"}
                </StatusBadge>
              ) : null}
              {readiness && readiness.channels.b2b.enabled !== false ? (
                <StatusBadge
                  color={readiness.channels.b2b.visible ? "green" : "grey"}
                >
                  {readiness.channels.b2b.visible ? "B2B live" : "B2B · Not live"}
                </StatusBadge>
              ) : null}
              {!studioManaged ? (
                <StatusBadge color="grey">Catalogue-managed</StatusBadge>
              ) : null}
            </div>
            <Text size="small" className="mt-1 max-w-3xl text-ui-fg-subtle">
              Content, variants, pricing and visibility in one place.
            </Text>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {productId ? (
              <Button
                size="small"
                variant="secondary"
                type="button"
                onClick={duplicateAsNewProduct}
                data-testid="product-duplicate"
              >
                Duplicate as new product
              </Button>
            ) : null}
            <Link to="/products">
              <Button size="small" variant="secondary">
                Back to products
              </Button>
            </Link>
          </div>
        </div>

        <div className="border-t border-ui-border-base px-6 py-4">
          <div className="flex flex-wrap items-center gap-2 text-xs text-ui-fg-subtle">
            <span className="font-medium text-ui-fg-base">
              {!productId
                ? "New product · not created yet"
                : status === "published"
                  ? readiness?.channels.b2c.visible
                    ? "Published · B2C live"
                    : "Published · Not live"
                  : `Status · ${status}`}
            </span>
            <span>·</span>
            <span>
              {dirty
                ? "Unsaved product changes"
                : lastSaved
                  ? `Saved to server ${lastSaved}`
                  : "No unsaved product changes"}
            </span>
            <span>·</span>
            <span>Local autosave is a recovery copy, not a server save.</span>
          </div>
        </div>
      </Container>

      {notice ? (
        <div
          className={`rounded-lg border px-4 py-3 text-sm ${
            notice.kind === "error"
              ? "border-ui-border-error bg-ui-bg-error text-ui-fg-error"
              : notice.kind === "success"
                ? "border-ui-border-success bg-ui-bg-success text-ui-fg-success"
                : "border-ui-border-base bg-ui-bg-subtle text-ui-fg-subtle"
          }`}
        >
          {notice.text}
        </div>
      ) : null}

      {!loading && canEdit ? (
        <WorkspaceNavigation
          active={view}
          onChange={navigateView}
          variantCount={productId ? variants.length : 0}
          inventoryAttention={Boolean(inventoryError)}
          blockerCount={readiness?.blocker_count ?? 0}
        />
      ) : null}

      {loading ? (
        <Container>
          <Text size="small" className="text-ui-fg-subtle">
            Loading product record…
          </Text>
        </Container>
      ) : productId && !canEdit ? (
        <Container className="flex flex-col gap-2">
          <Heading level="h2">Read-only product</Heading>
          <Text size="small" className="text-ui-fg-subtle">
            This product is not a draft you can edit. Published product changes
            are handled through the review flow in a later slice.
          </Text>
          <Link to={`/products/${productId}`}>
            <Button size="small">Open native record</Button>
          </Link>
        </Container>
      ) : (
        <div className="flex flex-col gap-3 md:flex-row md:items-start">
          <Container className="min-w-0 flex-1 p-0">
            {view === "overview" ? (
              <>
            <Section
              id="studio-details"
              number={1}
              title="Product details"
              description="Customer-facing name and description."
              complete={sectionOneDone}
              defaultOpen
              ignoreStoredState={!productId}
              summary={sectionOneDone ? "✓ Complete" : "Needs title and category"}
              inlineEdit
            >
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div className="md:col-span-2">
                  <Field label="Product name" required>
                    <Input
                      value={form.title}
                      onChange={(event) => update("title", event.target.value)}
                      placeholder="e.g. AquaTek PPR Pipe 25mm 3m"
                    />
                  </Field>
                </div>
                <div className="md:col-span-2">
                  <Field
                    label="Card subtitle (shown in listings)"
                    hint="Shown under the name in listings."
                  >
                    <Input
                      value={form.subtitle}
                      onChange={(event) =>
                        update("subtitle", event.target.value)
                      }
                      placeholder="Optional one-line summary"
                    />
                  </Field>
                </div>
                <div className="md:col-span-2">
                  <Field label="Product description (shown on the product page)">
                    <Textarea
                      value={form.description}
                      onChange={(event) =>
                        update("description", event.target.value)
                      }
                      placeholder="Describe what the product is, what it includes and how it is used."
                      rows={5}
                    />
                  </Field>
                </div>
              </div>
            </Section>

            <Section
              id="studio-media"
              number={2}
              title="Media"
              description="Cover syncs from the first SKU image. Manage up to 3 images and a short video per SKU in Variants & offers."
              complete={Boolean(coverImage)}
              defaultOpen={false}
              ignoreStoredState={!productId}
              summary={coverImage ? "Cover set" : "No cover"}
              onEdit={editMedia}
            >
              <div className="flex flex-wrap items-start gap-4">
                {coverImage ? (
                  <img
                    src={coverImage}
                    alt=""
                    style={{ width: 112, height: 112, objectFit: "cover" }}
                    className="rounded-lg border border-ui-border-base"
                  />
                ) : (
                  <div
                    style={{ width: 112, height: 112 }}
                    className="flex items-center justify-center rounded-lg border border-dashed border-ui-border-base text-xs text-ui-fg-subtle"
                  >
                    No cover
                  </div>
                )}
                <div className="max-w-xl">
                  <Text size="small" className="text-ui-fg-base">
                    Cover image = image 1 of the first SKU with media.
                  </Text>
                  <Text size="small" className="mt-1 text-ui-fg-subtle">
                    Open Variants &amp; offers → Variants → Open on a SKU to add up to 3
                    images (image 1 is the primary) and one MP4 video of 5 seconds or
                    shorter. Media is optional but recommended for every SKU.
                  </Text>
                </div>
              </div>
            </Section>

            <Section
              id="studio-organisation"
              number={3}
              title="Organisation"
              description="Category, channels and product facts."
              complete={Boolean(form.category_id)}
              defaultOpen={false}
              ignoreStoredState={!productId}
              summary={form.category_id ? "Category set" : "Category required"}
              inlineEdit
            >
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <Field label="Category" required>
                  <select
                    className="h-8 w-full rounded-md border border-ui-border-base bg-ui-bg-field px-3 text-sm text-ui-fg-base"
                    value={form.category_id}
                    onChange={(event) =>
                      update("category_id", event.target.value)
                    }
                  >
                    <option value="">Select a category</option>
                    {(meta.data?.categories ?? []).map((category) => (
                      <option key={category.id} value={category.id}>
                        {category.name}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field
                  label="Selling channels"
                  hint="Where customers can see this product."
                >
                  <div className="flex min-h-8 flex-col gap-2">
                    {availableChannels.length === 0 ? (
                      <span className="text-sm text-ui-fg-subtle">
                        No sales channels configured
                      </span>
                    ) : (
                      availableChannels.map((channel) => {
                        const checked = selectedChannelIds.includes(channel.id);
                        const disabled = mode !== "admin";
                        return (
                          <label
                            key={channel.id}
                            className="flex items-center gap-2 text-sm text-ui-fg-base"
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              disabled={disabled}
                              onChange={(event) => {
                                setChannelsTouched(true);
                                setSelectedChannelIds((current) =>
                                  event.target.checked
                                    ? [...current, channel.id]
                                    : current.filter(
                                        (id) => id !== channel.id,
                                      ),
                                );
                                setDirty(true);
                                setNotice(null);
                              }}
                            />
                            {channel.name || channel.id}
                          </label>
                        );
                      })
                    )}
                    {mode !== "admin" ? (
                      <span className="text-xs text-ui-fg-subtle">
                        Channel assignment is managed by the marketplace
                        operator.
                      </span>
                    ) : null}
                  </div>
                </Field>
                <Field label="Product type">
                  <Input
                    value={form.product_type}
                    onChange={(event) =>
                      update("product_type", event.target.value)
                    }
                    placeholder="e.g. Pipes and fittings"
                  />
                </Field>
                <Field label="Brand">
                  <Input
                    value={form.brand}
                    onChange={(event) => update("brand", event.target.value)}
                    placeholder="e.g. AquaTek"
                  />
                </Field>
                <Field label="Manufacturer">
                  <Input
                    value={form.manufacturer}
                    onChange={(event) =>
                      update("manufacturer", event.target.value)
                    }
                    placeholder="Legal manufacturer name"
                  />
                </Field>
                <Field label="Model / part number">
                  <Input
                    value={form.model_number}
                    onChange={(event) =>
                      update("model_number", event.target.value)
                    }
                    placeholder="Manufacturer model or part number"
                  />
                </Field>
                <Field
                  label="HSN code (tax)"
                  hint=""
                >
                  <Input
                    value={form.hsn_code}
                    onChange={(event) =>
                      update("hsn_code", event.target.value)
                    }
                    placeholder="e.g. 3917"
                  />
                </Field>
                <Field label="Selling unit">
                  <Input
                    value={form.unit_of_measure}
                    onChange={(event) =>
                      update("unit_of_measure", event.target.value)
                    }
                    placeholder="e.g. piece, metre, box"
                  />
                </Field>
                <Field
                  label="Delivery note"
                  hint="Shown on the product tile when present, e.g. “Standard delivery · 1–3 business days”."
                >
                  <Input
                    value={form.delivery_note}
                    onChange={(event) =>
                      update("delivery_note", event.target.value)
                    }
                    maxLength={120}
                    placeholder="Standard delivery · 1–3 business days"
                    data-testid="product-delivery-note"
                  />
                </Field>
                <FulfilmentEditor
                  mode={mode}
                  apiBase="/admin/buildkart/pickup-points"
                  sellerOptions={Array.from(
                    new Set(
                      [
                        ...variants.map((variant) => variant.seller_id),
                        ...offers.map((offer) => offer.seller_id),
                        provisionSellerId,
                        studioSellerId ?? "",
                      ].filter(Boolean),
                    ),
                  ).map((id) => ({
                    id,
                    name:
                      (sellers.data?.sellers ?? []).find(
                        (seller) => seller.id === id,
                      )?.name ?? id,
                  }))}
                  productSkus={variants
                    .map((variant) => variant.sku || "")
                    .filter(Boolean)}
                  value={fulfilment}
                  onChange={(next) => {
                    setFulfilment(next);
                    setDirty(true);
                    setNotice(null);
                  }}
                  pickupContext={pickupContext}
                  configurationError={fulfilmentConfigError}
                  onSellerDiscovered={setStudioSellerId}
                />
              </div>
            </Section>

            <div className="flex flex-col">
            <div style={{ order: 2 }}>
            <Section
              id="studio-tags"
              number={5}
              title="Search listing"
              description="Tags used for search and filtering."
              complete={sectionTwoDone}
              defaultOpen={false}
              ignoreStoredState={!productId}
              summary={
                tags.length > 0
                  ? `${tags.length} tag${tags.length === 1 ? "" : "s"}`
                  : "Optional"
              }
              inlineEdit
            >
              <div className="flex flex-wrap gap-2">
                {tags.map((tag) => (
                  <span
                    key={tag}
                    className="inline-flex items-center gap-1 rounded-full bg-ui-bg-subtle px-3 py-1 text-xs text-ui-fg-base"
                  >
                    {tag}
                    <button
                      type="button"
                      aria-label={`Remove ${tag}`}
                      className="text-ui-fg-muted hover:text-ui-fg-base"
                      onClick={() => removeTag(tag)}
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                <Input
                  value={tagInput}
                  onChange={(event) => setTagInput(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === ",") {
                      event.preventDefault();
                      addTagValues(tagInput);
                    }
                    if (event.key === "Backspace" && !tagInput && tags.length) {
                      removeTag(tags[tags.length - 1]);
                    }
                  }}
                  onBlur={() => addTagValues(tagInput)}
                  placeholder="Type a tag and press Enter"
                  className="max-w-sm"
                />
                <Button
                  size="small"
                  type="button"
                  variant="secondary"
                  onClick={() => addTagValues(tagInput)}
                >
                  Add tag
                </Button>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                {(meta.data?.tags ?? [])
                  .filter(
                    (tag) =>
                      !tags.some(
                        (value) =>
                          value.toLowerCase() === tag.value.toLowerCase(),
                      ),
                  )
                  .slice(0, 10)
                  .map((tag) => (
                    <button
                      key={tag.id}
                      type="button"
                      className="rounded-full border border-ui-border-base px-2.5 py-1 text-xs text-ui-fg-subtle hover:bg-ui-bg-subtle"
                      onClick={() => addTagValues(tag.value)}
                    >
                      + {tag.value}
                    </button>
                  ))}
              </div>
            </Section>
            </div>
            <div style={{ order: 1 }}>
            <Section
              id="studio-specs"
              number={4}
              title="Specifications"
              description="Filterable product facts."
              complete={sectionThreeDone}
              defaultOpen={false}
              ignoreStoredState={!productId}
              summary={
                validSpecs.length > 0
                  ? `${validSpecs.length} value${validSpecs.length === 1 ? "" : "s"}`
                  : "Optional"
              }
              inlineEdit
            >
              <div className="flex flex-col gap-2">
                {specs.map((spec, index) => (
                  <div
                    key={index}
                    className="flex flex-col gap-2 rounded-lg border border-ui-border-base p-3 sm:flex-row sm:items-center"
                  >
                    <Input
                      list="product-studio-spec-suggestions"
                      value={spec.name}
                      onChange={(event) =>
                        updateSpec(index, { name: event.target.value })
                      }
                      placeholder="Specification name"
                      className="sm:flex-1"
                    />
                    <Input
                      value={spec.value}
                      onChange={(event) =>
                        updateSpec(index, { value: event.target.value })
                      }
                      placeholder="Value"
                      className="sm:flex-1"
                    />
                    <Input
                      value={spec.unit}
                      onChange={(event) =>
                        updateSpec(index, { unit: event.target.value })
                      }
                      placeholder="Unit (optional)"
                      className="sm:w-32"
                    />
                    <Button
                      type="button"
                      size="small"
                      variant="transparent"
                      onClick={() => removeSpec(index)}
                      aria-label="Remove specification"
                      className="shrink-0"
                    >
                      ×
                    </Button>
                  </div>
                ))}
                <datalist id="product-studio-spec-suggestions">
                  {SPEC_SUGGESTIONS.map((suggestion) => (
                    <option key={suggestion} value={suggestion} />
                  ))}
                </datalist>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    size="small"
                    type="button"
                    variant="secondary"
                    onClick={addSpec}
                  >
                    Add specification
                  </Button>
                  <Text size="small" className="text-ui-fg-subtle">
                    {validSpecs.length} complete ·{" "}
                    {partialSpecRows.length} incomplete
                  </Text>
                </div>
              </div>
            </Section>
            </div>
            </div>
              </>
            ) : null}

            {view === "variants" ? (
              <div className="flex flex-col">
            <div style={{ order: 1 }}>
            <Section
              id="studio-variants"
              number={6}
              title="Variants"
              description="Each row is one sellable version with its own SKU, seller and price."
              complete={sectionFourDone}
              summary={`${variants.length} variant${
                variants.length === 1 ? "" : "s"
              }`}
            >
              <div
                className="mb-3 flex flex-wrap items-center gap-2"
                data-testid="variant-status-strip"
              >
                <StatusBadge
                  color={
                    !productId
                      ? "grey"
                      : status === "published"
                        ? "green"
                        : status === "proposed"
                          ? "blue"
                          : "orange"
                  }
                >
                  {!productId
                    ? "Not saved"
                    : status === "published"
                      ? "Published"
                      : status}
                </StatusBadge>
                <span className="text-xs text-ui-fg-subtle">
                  {variants.length} variant{variants.length === 1 ? "" : "s"}
                </span>
                <span className="text-xs text-ui-fg-subtle">·</span>
                <span
                  className="text-xs text-ui-fg-subtle"
                  data-testid="variant-priced-summary"
                >
                  {offers.length > 0
                    ? `${pricedOfferCount} of ${offers.length} offer${offers.length === 1 ? "" : "s"} priced`
                    : "No seller offers yet"}
                </span>
                {offers.length > 0 ? (
                  <>
                    <span className="text-xs text-ui-fg-subtle">·</span>
                    <span className="text-xs text-ui-fg-subtle">
                      {lockInfo.structuralLocked ? "Structure locked" : "Structure editable"}
                    </span>
                  </>
                ) : null}
              </div>
              {lockInfo.lockMessage ? (
                <div
                  className="mb-3 rounded-lg border border-ui-border-base bg-ui-bg-subtle px-4 py-3"
                  data-testid="variant-lock-banner"
                >
                  <Text
                    size="small"
                    className="text-ui-fg-subtle"
                    data-testid="variant-lock-reason"
                  >
                    {lockInfo.lockMessage}
                  </Text>
                </div>
              ) : null}
              {!productId ? (
                <div
                  className="mb-3 rounded-lg border border-ui-border-base bg-ui-bg-subtle px-4 py-3"
                  data-testid="variant-lock-notice"
                >
                  <Text size="small" className="text-ui-fg-base">
                    Add all pack sizes or grades now. Saving this new product
                    publishes it immediately and locks variant structure and
                    SKUs — after that, new variants can only be added through
                    the audited Add variant flow.
                  </Text>
                  <Text size="small" className="mt-1 block text-ui-fg-subtle">
                    Every variant needs a customer-facing name, unique SKU,
                    seller, details and a price (set pricing after saving).
                  </Text>
                </div>
              ) : null}
              {options.length > 0 && (structuralLocked || !optionsEditable) ? (
                <div
                  className="mb-3 rounded-lg border border-ui-border-base bg-ui-bg-subtle px-4 py-3"
                  data-testid="variant-options-readonly"
                >
                  <Text size="small" className="text-ui-fg-subtle">
                    Variant options:{" "}
                    {options
                      .map(
                        (option) =>
                          `${option.name || "Option"} (${option.values.join(", ")})`,
                      )
                      .join(" · ")}
                    . Options are locked for this product; variant names,
                    details and images remain editable below.
                  </Text>
                </div>
              ) : null}

              <div className="mt-3 flex flex-wrap items-end justify-between gap-3 border-t border-ui-border-base pt-5">
                <Text
                  size="small"
                  className="text-ui-fg-subtle"
                  data-testid="variants-count"
                >
                  {variants.length} variant{variants.length === 1 ? "" : "s"} · Each variant needs a unique SKU
                </Text>
                <div className="flex flex-wrap items-end gap-2">
                  {(() => {
                    const uploading =
                      imageUploading !== null || videoUploading !== null;
                    const liveBlocked = dirty || offerDirty;
                    const optionsOnly = options.length > 0;
                    const addDisabled = uploading
                      ? true
                      : structuralLocked
                        ? !lockInfo.canAddLiveVariant || liveBlocked
                        : optionsOnly || !optionsEditable || !canEdit;
                    const addTitle = uploading
                      ? "Wait for the media upload to finish."
                      : structuralLocked
                        ? !lockInfo.canAddLiveVariant
                          ? lockInfo.addDisabledReason ?? "Adding variants is not available here."
                          : liveBlocked
                            ? "Save or discard your unsaved changes before adding a variant."
                            : "Add a new SKU and seller offer to this live product."
                        : optionsOnly
                          ? "Use Generate variants below for option-based products."
                          : lockInfo.addDisabledReason ?? "Add another variant row before saving.";
                    return (
                      <span title={addTitle}>
                        <Button
                          size="small"
                          type="button"
                          variant="secondary"
                          onClick={() => {
                            if (structuralLocked) openAddVariantModal();
                            else if (!optionsOnly && optionsEditable) addVariant();
                          }}
                          disabled={addDisabled}
                          aria-describedby="variant-add-help"
                          data-testid="variant-add-button"
                        >
                          Add variant
                        </Button>
                      </span>
                    );
                  })()}
                  {lockInfo.canEditStructure &&
                  variants.filter((variant) => !variant.sku.trim()).length > 1 ? (
                    <>
                      <label className="flex flex-col gap-1">
                        <span className="text-xs font-medium text-ui-fg-subtle">
                          SKU prefix
                        </span>
                        <Input
                          value={skuPrefix}
                          onChange={(event) => setSkuPrefix(event.target.value)}
                          placeholder="e.g. AK-PPR"
                          className="w-40"
                        />
                      </label>
                      <Button
                        size="small"
                        type="button"
                        variant="secondary"
                        onClick={fillBlankSkus}
                      >
                        Fill blank SKUs
                      </Button>
                    </>
                  ) : null}
                </div>
              </div>
              <Text
                id="variant-add-help"
                size="xsmall"
                className="mt-1 block text-ui-fg-subtle"
                data-testid="variant-add-help"
              >
                {imageUploading !== null || videoUploading !== null
                  ? "Wait for the media upload to finish before changing variants."
                  : structuralLocked
                    ? !lockInfo.canAddLiveVariant
                      ? lockInfo.addDisabledReason ?? ""
                      : dirty || offerDirty
                        ? "Save or discard your unsaved changes before adding a variant."
                        : "Adding a variant creates a new SKU, seller offer and inventory item and is recorded in Activity."
                    : options.length > 0
                      ? "Use Generate variants below to rebuild the rows from the option values."
                      : "Add all variants before saving — saving publishes the product and locks its variant structure."}
                {structuralLocked && lockInfo.published && lockInfo.offerCount > 0
                  ? " Unpublishing does not remove seller offers, so existing SKUs stay locked."
                  : ""}
              </Text>

              {!structuralLocked && optionsEditable ? (
                <div
                  className="mt-3 rounded-lg border border-ui-border-base bg-ui-bg-subtle px-4 py-3"
                  data-testid="variant-options-editor"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className="text-sm font-medium text-ui-fg-base">
                        Variant options (optional)
                      </p>
                      <p className="text-xs text-ui-fg-subtle">
                        Define up to 3 options (for example Pack size, Grade)
                        and generate variant rows automatically. Leave empty to
                        add rows one at a time.
                      </p>
                    </div>
                    <Button
                      size="small"
                      type="button"
                      variant="secondary"
                      onClick={addOptionRow}
                      disabled={options.length >= 3}
                      data-testid="variant-add-option"
                    >
                      Add option
                    </Button>
                  </div>
                  {options.length > 0 ? (
                    <div className="mt-3 flex flex-col gap-2">
                      {options.map((option, index) => (
                        <div
                          key={`option-${index}`}
                          className="flex flex-wrap items-center gap-2"
                        >
                          <div style={{ flex: "1 1 180px", minWidth: 0 }}>
                            <Input
                              aria-label={`Option ${index + 1} name`}
                              placeholder="Option name (e.g., Pack size)"
                              value={option.name}
                              onChange={(event) =>
                                updateOptionName(index, event.target.value)
                              }
                              data-testid={`variant-option-name-${index}`}
                            />
                          </div>
                          <div style={{ flex: "1.4 1 240px", minWidth: 0 }}>
                            <Input
                              aria-label={`Option ${index + 1} values`}
                              placeholder="Values, comma-separated (e.g., 25 kg, 50 kg)"
                              value={
                                optionValueDrafts[index] ??
                                option.values.join(", ")
                              }
                              onChange={(event) =>
                                updateOptionValues(index, event.target.value)
                              }
                              data-testid={`variant-option-values-${index}`}
                            />
                          </div>
                          <Button
                            size="small"
                            type="button"
                            variant="transparent"
                            onClick={() => removeOptionRow(index)}
                            aria-label={`Remove option ${option.name || index + 1}`}
                          >
                            Remove
                          </Button>
                        </div>
                      ))}
                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          size="small"
                          type="button"
                          variant="secondary"
                          onClick={generateVariantsFromOptions}
                          disabled={!optionRowsComplete}
                          data-testid="variant-generate-options"
                        >
                          Generate variants
                        </Button>
                        <Text size="small" className="text-ui-fg-subtle">
                          Replaces the current rows with the option
                          combinations; matching rows keep their SKU, seller
                          and details.
                        </Text>
                      </div>
                    </div>
                  ) : null}
                </div>
              ) : null}

              {!optionsMatchVariants ? (
                <div className="mt-3 rounded-lg border border-ui-border-error bg-ui-bg-error px-4 py-3 text-sm text-ui-fg-error">
                  Option values do not match every variant row. Regenerate
                  variants from options or adjust the option values before saving.
                </div>
              ) : null}

              {lockInfo.canSelectRows && selectedVariantIndexes.length > 0 ? (
                <div
                  className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-ui-border-base bg-ui-bg-subtle px-4 py-2"
                  data-testid="variant-bulk-bar"
                >
                  <Text size="small" className="font-medium text-ui-fg-base">
                    {selectedVariantIndexes.length} selected
                  </Text>
                  <span
                    title={
                      options.length > 0
                        ? "Use Generate variants for option-based products."
                        : undefined
                    }
                  >
                    <Button
                      size="small"
                      type="button"
                      variant="secondary"
                      disabled={
                        options.length > 0 ||
                        imageUploading !== null ||
                        videoUploading !== null
                      }
                      onClick={duplicateSelectedVariants}
                    >
                      Duplicate selected
                    </Button>
                  </span>
                  <Button
                    size="small"
                    type="button"
                    variant="secondary"
                    disabled={imageUploading !== null || videoUploading !== null}
                    onClick={removeSelectedVariants}
                  >
                    Remove selected
                  </Button>
                  {mode === "admin" ? (
                    <>
                      <select
                        aria-label="Seller for selected variants"
                        className="h-8 rounded-md border border-ui-border-base bg-ui-bg-field px-3 text-sm text-ui-fg-base"
                        value={bulkSellerId}
                        onChange={(event) => setBulkSellerId(event.target.value)}
                        data-testid="variant-bulk-seller"
                      >
                        <option value="">Choose seller…</option>
                        {(sellers.data?.sellers ?? []).map((seller) => (
                          <option key={seller.id} value={seller.id}>
                            {seller.name}
                          </option>
                        ))}
                      </select>
                      <Button
                        size="small"
                        type="button"
                        variant="secondary"
                        disabled={!bulkSellerId}
                        onClick={applySellerToSelected}
                      >
                        Apply seller
                      </Button>
                    </>
                  ) : null}
                  <Button
                    size="small"
                    type="button"
                    variant="transparent"
                    onClick={() => setSelectedVariantIndexes([])}
                  >
                    Clear selection
                  </Button>
                </div>
              ) : null}

              <div className="mt-3 overflow-x-auto rounded-lg border border-ui-border-base">
                <Table>
                  <Table.Header>
                    <Table.Row>
                      {lockInfo.canSelectRows ? (
                        <Table.HeaderCell>
                          <input
                            type="checkbox"
                            aria-label="Select all variants"
                            checked={
                              variants.length > 0 &&
                              selectedVariantIndexes.length === variants.length
                            }
                            onChange={toggleAllVariantsSelected}
                          />
                        </Table.HeaderCell>
                      ) : null}
                      <Table.HeaderCell>Variant</Table.HeaderCell>
                      <Table.HeaderCell>SKU</Table.HeaderCell>
                      <Table.HeaderCell>Seller</Table.HeaderCell>
                      <Table.HeaderCell>Stock</Table.HeaderCell>
                      <Table.HeaderCell>B2C price</Table.HeaderCell>
                      <Table.HeaderCell>B2B / MOQ</Table.HeaderCell>
                      <Table.HeaderCell>Status</Table.HeaderCell>
                      <Table.HeaderCell>
                        <span className="sr-only">Actions</span>
                      </Table.HeaderCell>
                    </Table.Row>
                  </Table.Header>
                  <Table.Body>
                    {variants.map((variant, index) => {
                      const skuDuplicate = Boolean(
                        variant.sku.trim() &&
                          duplicateSkus.has(variant.sku.trim().toLowerCase()),
                      );
                      const combinationDuplicate = Boolean(
                        options.length > 0 &&
                          duplicateCombinations.has(
                            combinationKey(options, variant.options),
                          ),
                      );
                      const invalid = skuDuplicate || combinationDuplicate;
                      const variantOffer = offers.find(
                        (offer) => offer.variant_id === variant.id,
                      );
                      const amount = variantOffer
                        ? b2cBaseAmount(variantOffer)
                        : null;
                      const b2bMinor = variantOffer
                        ? b2bAmountMinor(variantOffer)
                        : null;
                      const rowStatus = variantRowStatus({
                        title: variant.title,
                        details: variant.details,
                        sku: variant.sku,
                        sellerId: variant.seller_id,
                        hasOffer: Boolean(variantOffer),
                        hasBasePrice: Boolean(amount && amount > 0),
                      });
                      const stockItem = variant.sku.trim()
                        ? inventory.find(
                            (row) =>
                              row.sku.trim().toLowerCase() ===
                              variant.sku.trim().toLowerCase(),
                          )
                        : undefined;
                      const label =
                        variant.title.trim() || `Unnamed variant ${index + 1}`;
                      const thumbnail = (variant.images ?? [])[0] ?? "";
                      return (
                        <Table.Row
                          key={variant.id ?? index}
                          data-testid={`variant-row-${index}`}
                          data-state={
                            openVariantIndex === index ? "selected" : undefined
                          }
                          style={{ cursor: "pointer" }}
                          title="Click to open this variant"
                          onClick={(event) => {
                            const target = event.target as HTMLElement | null;
                            if (
                              target?.closest(
                                "button,input,select,textarea,a,label",
                              )
                            ) {
                              return;
                            }
                            setOpenVariantIndex((current) =>
                              current === index ? null : index,
                            );
                          }}
                        >
                          {lockInfo.canSelectRows ? (
                            <Table.Cell>
                              <input
                                type="checkbox"
                                aria-label={`Select variant ${label}`}
                                checked={selectedVariantIndexSet.has(index)}
                                onChange={() => toggleVariantSelected(index)}
                              />
                            </Table.Cell>
                          ) : null}
                          <Table.Cell>
                            <div className="flex items-start gap-2">
                              {thumbnail ? (
                                <img
                                  src={thumbnail}
                                  alt=""
                                  style={{
                                    width: 36,
                                    height: 36,
                                    objectFit: "cover",
                                  }}
                                  className="rounded-md border border-ui-border-base"
                                />
                              ) : (
                                <div
                                  style={{ width: 36, height: 36 }}
                                  className="flex shrink-0 items-center justify-center rounded-md border border-dashed border-ui-border-base text-[10px] text-ui-fg-subtle"
                                >
                                  No img
                                </div>
                              )}
                              <div className="min-w-0">
                                <Input
                                  value={variant.title}
                                  onChange={(event) =>
                                    updateVariant(index, {
                                      title: event.target.value,
                                    })
                                  }
                                  placeholder="e.g., 50 kg bag"
                                  aria-label={`Variant name for ${label}`}
                                  aria-invalid={
                                    isPlaceholderVariantName(variant.title)
                                      ? true
                                      : undefined
                                  }
                                  style={{ minWidth: 190 }}
                                  data-testid={`variant-title-inline-${index}`}
                                />
                                {isPlaceholderVariantName(variant.title) ? (
                                  <p className="mt-1 text-xs text-ui-fg-error">
                                    {variant.title.trim()
                                      ? "Rename — customers see this label"
                                      : "Add a customer-facing name"}
                                  </p>
                                ) : null}
                                {invalid ? (
                                  <p className="text-xs text-ui-fg-error">
                                    Duplicate SKU or option combination
                                  </p>
                                ) : null}
                              </div>
                            </div>
                          </Table.Cell>
                          <Table.Cell>
                            {lockInfo.canEditStructure ? (
                              <Input
                                value={variant.sku}
                                onChange={(event) =>
                                  updateVariant(index, {
                                    sku: event.target.value,
                                  })
                                }
                                placeholder="Unique SKU"
                                aria-label={`SKU for ${label}`}
                                aria-invalid={
                                  skuDuplicate || !variant.sku.trim()
                                    ? true
                                    : undefined
                                }
                                style={{ minWidth: 160 }}
                                data-testid={`variant-sku-inline-${index}`}
                              />
                            ) : (
                              <span
                                className={
                                  variant.sku.trim()
                                    ? "text-sm text-ui-fg-base"
                                    : "text-sm text-ui-fg-error"
                                }
                              >
                                {variant.sku.trim() || "Missing"}
                              </span>
                            )}
                          </Table.Cell>
                          <Table.Cell>
                            <span
                              className={
                                variant.seller_id
                                  ? "text-sm text-ui-fg-base"
                                  : "text-sm text-ui-fg-error"
                              }
                            >
                              {variant.seller_id
                                ? (sellers.data?.sellers ?? []).find(
                                    (seller) =>
                                      seller.id === variant.seller_id,
                                  )?.name ?? variant.seller_id
                                : "Missing"}
                            </span>
                          </Table.Cell>
                          <Table.Cell>
                            <span
                              className="text-sm text-ui-fg-base"
                              title={
                                stockItem?.tryton.found
                                  ? `On hand ${stockItem.tryton.on_hand}, reserved ${stockItem.tryton.reserved}`
                                  : stockItem
                                    ? "No Tryton stock record yet"
                                    : undefined
                              }
                            >
                              {!variant.sku.trim()
                                ? "—"
                                : inventoryLoading
                                  ? "…"
                                  : stockItem?.tryton.found
                                    ? `${stockItem.tryton.atp} ATP`
                                    : "—"}
                            </span>
                          </Table.Cell>
                          <Table.Cell>
                            <span
                              className={
                                amount
                                  ? "text-sm text-ui-fg-base"
                                  : "text-sm text-ui-fg-subtle"
                              }
                            >
                              {amount ? inrMinor(amount) : "Not set"}
                            </span>
                          </Table.Cell>
                          <Table.Cell>
                            {b2bMinor ? (
                              <div>
                                <span className="text-sm text-ui-fg-base">
                                  {inrMinor(b2bMinor)}
                                </span>
                                {variantOffer?.b2b_pricing?.moq ? (
                                  <span className="block text-xs text-ui-fg-subtle">
                                    MOQ {variantOffer.b2b_pricing.moq}
                                  </span>
                                ) : null}
                              </div>
                            ) : (
                              <span className="text-sm text-ui-fg-subtle">
                                —
                              </span>
                            )}
                          </Table.Cell>
                          <Table.Cell>
                            <span title={rowStatus.detail}>
                              <StatusBadge color={rowStatus.color}>
                                {rowStatus.label}
                              </StatusBadge>
                            </span>
                          </Table.Cell>
                          <Table.Cell>
                            <div className="flex flex-wrap justify-end gap-1">
                              <Button
                                size="small"
                                type="button"
                                variant="secondary"
                                aria-expanded={openVariantIndex === index}
                                aria-controls="studio-variant-editor"
                                aria-label={`${
                                  openVariantIndex === index
                                    ? "Close editor for"
                                    : "Edit variant"
                                } ${label}`}
                                onClick={() =>
                                  setOpenVariantIndex((current) =>
                                    current === index ? null : index,
                                  )
                                }
                                data-testid={`variant-edit-${index}`}
                              >
                                {openVariantIndex === index ? "Close" : "Edit"}
                              </Button>
                              {lockInfo.canEditStructure &&
                              options.length === 0 ? (
                                <Button
                                  size="small"
                                  type="button"
                                  variant="transparent"
                                  disabled={
                                    imageUploading !== null ||
                                    videoUploading !== null
                                  }
                                  onClick={() => duplicateVariant(index)}
                                >
                                  Duplicate
                                </Button>
                              ) : null}
                              {lockInfo.canEditStructure &&
                              variants.length > 1 ? (
                                <Button
                                  size="small"
                                  type="button"
                                  variant="transparent"
                                  disabled={
                                    imageUploading !== null ||
                                    videoUploading !== null
                                  }
                                  onClick={() => removeVariant(index)}
                                >
                                  Remove
                                </Button>
                              ) : null}
                              {structuralLocked &&
                              studioManaged &&
                              canEdit &&
                              options.length === 0 &&
                              variants.length > 1 &&
                              variant.id &&
                              (mode === "admin" ||
                                (!variant.has_foreign_seller_offer &&
                                  Boolean(variant.seller_id) &&
                                  variant.seller_id === (studioSellerId ?? actingSellerId))) ? (
                                <Button
                                  size="small"
                                  type="button"
                                  variant="transparent"
                                  disabled={
                                    imageUploading !== null ||
                                    videoUploading !== null ||
                                    removeVariantSaving ||
                                    dirty ||
                                    offerDirty
                                  }
                                  title={
                                    dirty || offerDirty
                                      ? "Save or discard your unsaved changes before removing a variant."
                                      : undefined
                                  }
                                  onClick={() => openRemoveVariantModal(variant)}
                                  data-testid={`variant-remove-live-${index}`}
                                >
                                  Remove variant
                                </Button>
                              ) : null}
                            </div>
                          </Table.Cell>
                        </Table.Row>
                      );
                    })}
                  </Table.Body>
                </Table>
              </div>

              {openVariantIndex !== null && variants[openVariantIndex] ? (
                (() => {
                  const index = openVariantIndex;
                  const variant = variants[index];
                  const label = variant.title.trim() || `Unnamed variant ${index + 1}`;
                  const placeholderName = isPlaceholderVariantName(variant.title);
                  return (
                    <div
                      id="studio-variant-editor"
                      data-testid="variant-editor"
                      className="mt-3 rounded-lg border border-ui-border-base p-4"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <p className="text-sm font-medium text-ui-fg-base">
                            Variant · {index + 1} of {variants.length}
                          </p>
                          <p className="text-xs text-ui-fg-subtle">{label}</p>
                        </div>
                        <div className="flex flex-wrap gap-1">
                          <Button
                            size="small"
                            type="button"
                            variant="secondary"
                            disabled={index === 0}
                            onClick={() => setOpenVariantIndex(index - 1)}
                          >
                            Previous
                          </Button>
                          <Button
                            size="small"
                            type="button"
                            variant="secondary"
                            disabled={index === variants.length - 1}
                            onClick={() => setOpenVariantIndex(index + 1)}
                          >
                            Next
                          </Button>
                          <Button
                            size="small"
                            type="button"
                            variant="secondary"
                            onClick={() => setOpenVariantIndex(null)}
                          >
                            Close
                          </Button>
                        </div>
                      </div>
                      <div className="mt-3 grid grid-cols-1 gap-2 md:grid-cols-2">
                        {mode === "admin" ? (
                          <label className="flex flex-col gap-1 md:col-span-2">
                            <span className="text-xs text-ui-fg-subtle">
                              Seller (owns this variant's offer) *
                            </span>
                            <select
                              className="h-8 w-full rounded-md border border-ui-border-base bg-ui-bg-field px-3 text-sm text-ui-fg-base disabled:cursor-not-allowed disabled:opacity-60"
                              value={variant.seller_id}
                              onChange={(event) =>
                                updateVariant(index, {
                                  seller_id: event.target.value,
                                })
                              }
                              disabled={structuralLocked}
                              aria-describedby="variant-seller-hint"
                              data-testid="variant-seller"
                            >
                              <option value="">Select a seller</option>
                              {(sellers.data?.sellers ?? []).map((seller) => (
                                <option key={seller.id} value={seller.id}>
                                  {seller.name}
                                </option>
                              ))}
                            </select>
                            <span
                              id="variant-seller-hint"
                              className="text-xs text-ui-fg-subtle"
                            >
                              {structuralLocked
                                ? "Seller is locked once the product is published or has seller offers."
                                : "The offer, price and stock belong to this variant and seller."}
                            </span>
                          </label>
                        ) : (
                          <p className="text-xs text-ui-fg-subtle md:col-span-2">
                            Sold by your seller account.
                          </p>
                        )}
                        <label className="flex flex-col gap-1">
                          <span className="text-xs text-ui-fg-subtle">
                            Variant name (shown to customers) *
                          </span>
                          <Input
                            value={variant.title}
                            onChange={(event) =>
                              updateVariant(index, {
                                title: event.target.value,
                              })
                            }
                            placeholder="e.g., 50 kg bag"
                            aria-invalid={placeholderName ? true : undefined}
                            aria-describedby="variant-name-hint"
                            data-testid="variant-name-input"
                          />
                          <span
                            id="variant-name-hint"
                            className={
                              placeholderName
                                ? "text-xs text-ui-fg-error"
                                : "text-xs text-ui-fg-subtle"
                            }
                          >
                            {placeholderName
                              ? "Customers see this name — replace the placeholder with the pack size or grade."
                              : "Customers see this name. Use the pack size or grade."}
                          </span>
                        </label>
                        <label className="flex flex-col gap-1">
                          <span className="text-xs text-ui-fg-subtle">Variant SKU (used by offers, stock and orders) *</span>
                          <Input
                            value={variant.sku}
                            onChange={(event) =>
                              updateVariant(index, {
                                sku: event.target.value,
                              })
                            }
                            placeholder="Unique SKU"
                            disabled={structuralLocked}
                            title={
                              structuralLocked
                                ? "SKU is locked once the product is published or has seller offers."
                                : undefined
                            }
                            aria-describedby={
                              structuralLocked ? "variant-sku-hint" : undefined
                            }
                            data-testid="variant-sku-input"
                          />
                          {structuralLocked ? (
                            <span
                              id="variant-sku-hint"
                              className="text-xs text-ui-fg-subtle"
                            >
                              Existing SKU is locked to protect offers, stock
                              and orders. Add a new variant to introduce a new SKU.
                            </span>
                          ) : null}
                        </label>
                        <label className="flex flex-col gap-1 md:col-span-2">
                          <span className="text-xs text-ui-fg-subtle">
                            Variant details (shown on the product page) *
                          </span>
                          <Textarea
                            value={variant.details}
                            onChange={(event) =>
                              updateVariant(index, {
                                details: event.target.value,
                              })
                            }
                            placeholder="What the buyer should see for this variant (e.g., 50 kg bag of OPC 43 cement)"
                            data-testid="variant-details-input"
                          />
                          {!variant.details.trim() ? (
                            <span className="text-xs text-ui-fg-error">
                              Add customer-facing details before saving.
                            </span>
                          ) : null}
                        </label>
                        <div
                          id="studio-variant-media"
                          data-testid="studio-variant-media"
                          className="flex flex-col gap-2 rounded-lg border border-ui-border-base p-3 md:col-span-2"
                        >
                          <div>
                            <span className="text-xs font-medium text-ui-fg-base">
                              SKU media — up to 3 images + 1 video
                            </span>
                            <p className="mt-0.5 text-xs text-ui-fg-subtle">
                              Image 1 is the cover. Video: MP4, 5 seconds or shorter, 15 MB max.
                              Media is optional.
                            </p>
                          </div>
                          <input
                            ref={variantImageInputRef}
                            type="file"
                            accept="image/jpeg,image/png,image/webp,image/avif"
                            className="hidden"
                            onChange={(event) => {
                              const file = event.target.files?.[0];
                              event.target.value = "";
                              const target = pendingVariantImageSlot.current;
                              pendingVariantImageSlot.current = null;
                              if (target) {
                                void uploadVariantImage(file, target.variant, target.slot);
                              }
                            }}
                          />
                          <input
                            ref={variantVideoInputRef}
                            type="file"
                            accept="video/mp4"
                            className="hidden"
                            onChange={(event) => {
                              const file = event.target.files?.[0];
                              event.target.value = "";
                              const target = pendingVariantVideo.current;
                              pendingVariantVideo.current = null;
                              if (target !== null) {
                                void uploadVariantVideo(file, target);
                              }
                            }}
                          />
                          {variant.images.map((imageUrl, imageIndex) => (
                            <div
                              key={`${index}-${imageIndex}`}
                              className="flex flex-wrap items-center gap-2 rounded-md border border-ui-border-base bg-ui-bg-subtle p-2"
                            >
                              {imageUrl.trim() ? (
                                <img
                                  src={imageUrl}
                                  alt=""
                                  style={{ width: 56, height: 56, objectFit: "cover" }}
                                  className="rounded-md border border-ui-border-base"
                                />
                              ) : (
                                <div
                                  style={{ width: 56, height: 56 }}
                                  className="flex items-center justify-center rounded-md border border-dashed border-ui-border-base text-[10px] text-ui-fg-subtle"
                                >
                                  No image
                                </div>
                              )}
                              <Input
                                className="min-w-0 flex-1"
                                value={imageUrl}
                                onChange={(event) => {
                                  const next = [...variant.images];
                                  next[imageIndex] = event.target.value;
                                  updateVariant(index, {
                                    images: next,
                                    image_url: next.find((value) => value.trim()) ?? "",
                                  });
                                }}
                                placeholder={`Image ${imageIndex + 1} URL`}
                              />
                              {imageIndex === 0 ? (
                                <span className="rounded-md bg-ui-bg-base px-2 py-1 text-xs text-ui-fg-subtle">
                                  Cover
                                </span>
                              ) : (
                                <Button
                                  size="small"
                                  type="button"
                                  variant="secondary"
                                  disabled={!imageUrl.trim()}
                                  onClick={() => {
                                    const next = [
                                      imageUrl,
                                      ...variant.images.filter((_, position) => position !== imageIndex),
                                    ];
                                    updateVariantImages(index, next);
                                  }}
                                >
                                  Make cover
                                </Button>
                              )}
                              <Button
                                size="small"
                                type="button"
                                variant="transparent"
                                onClick={() =>
                                  updateVariantImages(
                                    index,
                                    variant.images.filter((_, position) => position !== imageIndex),
                                  )
                                }
                              >
                                Remove
                              </Button>
                            </div>
                          ))}
                          {variant.images.filter((value) => value.trim()).length < 3 ? (
                            <div className="flex flex-wrap items-center gap-2">
                              <Input
                                className="min-w-0 flex-1"
                                value={newImageUrl}
                                onChange={(event) => setNewImageUrl(event.target.value)}
                                placeholder={`Add image ${variant.images.filter((value) => value.trim()).length + 1} URL`}
                              />
                              <Button
                                size="small"
                                type="button"
                                variant="secondary"
                                disabled={!newImageUrl.trim()}
                                onClick={() => {
                                  updateVariantImages(index, [...variant.images, newImageUrl]);
                                  setNewImageUrl("");
                                }}
                              >
                                Add image URL
                              </Button>
                              <Button
                                size="small"
                                type="button"
                                variant="secondary"
                                isLoading={imageUploading === `image:${index}`}
                                disabled={imageUploading !== null || videoUploading !== null}
                                onClick={() => {
                                  pendingVariantImageSlot.current = {
                                    variant: index,
                                    slot: variant.images.filter((value) => value.trim()).length,
                                  };
                                  variantImageInputRef.current?.click();
                                }}
                              >
                                Upload image
                              </Button>
                            </div>
                          ) : (
                            <p className="text-xs text-ui-fg-subtle">
                              3 images added — remove one to add another.
                            </p>
                          )}
                          <div className="flex flex-col gap-2 border-t border-ui-border-base pt-2">
                            <span className="text-xs font-medium text-ui-fg-base">
                              SKU video (optional)
                            </span>
                            <div className="flex flex-wrap items-center gap-2">
                              <Input
                                className="min-w-0 flex-1"
                                value={variant.video_url}
                                onChange={(event) => {
                                  const value = event.target.value;
                                  const unchanged =
                                    value.trim() === variant.video_url.trim();
                                  updateVariant(index, {
                                    video_url: value,
                                    video_duration_seconds: unchanged
                                      ? variant.video_duration_seconds
                                      : null,
                                  });
                                }}
                                placeholder="https://...mp4"
                              />
                              <Button
                                size="small"
                                type="button"
                                variant="secondary"
                                isLoading={videoUploading === `video:${index}`}
                                disabled={videoUploading !== null || imageUploading !== null}
                                onClick={() => {
                                  pendingVariantVideo.current = index;
                                  variantVideoInputRef.current?.click();
                                }}
                              >
                                Upload video
                              </Button>
                              {variant.video_url.trim() ? (
                                <Button
                                  size="small"
                                  type="button"
                                  variant="transparent"
                                  onClick={() =>
                                    updateVariant(index, {
                                      video_url: "",
                                      video_duration_seconds: null,
                                    })
                                  }
                                >
                                  Remove
                                </Button>
                              ) : null}
                            </div>
                            {variant.video_url.trim() ? (
                              <video
                                src={variant.video_url}
                                controls
                                preload="metadata"
                                style={{ width: 220, height: 124, background: "#000" }}
                                className="rounded-md border border-ui-border-base"
                              />
                            ) : null}
                            {variant.video_duration_seconds ? (
                              <span className="text-xs text-ui-fg-subtle">
                                Duration {variant.video_duration_seconds.toFixed(1)}s
                              </span>
                            ) : null}
                          </div>
                          {mediaUploadError ? (
                            <span className="text-xs text-ui-fg-error">{mediaUploadError}</span>
                          ) : null}
                        </div>
                      </div>
                      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-ui-border-base pt-3">
                        <Text size="xsmall" className="text-ui-fg-subtle">
                          {productId
                            ? "Variant changes save with the product."
                            : "Save the variant to create its seller offer, then set pricing."}
                        </Text>
                        <Button
                          size="small"
                          type="button"
                          isLoading={saving}
                          disabled={
                            saving ||
                            mediaUploading ||
                            !variant.title.trim() ||
                            !variant.sku.trim() ||
                            (mode === "admin" && !variant.seller_id)
                          }
                          onClick={save}
                        >
                          Save variant
                        </Button>
                      </div>
                    </div>
                  );
                })()
              ) : (
                <Text size="small" className="mt-3 text-ui-fg-subtle">
                  Select a variant to edit its name, SKU, details and image.
                </Text>
              )}
            </Section>
            </div>
            <div style={{ order: 2 }}>
            <Section
              id="studio-pricing"
              number={7}
              title="Pricing"
              description="Set B2C and B2B for each variant."
              complete={sectionFiveDone}
              summary={
                offers.length === 0
                  ? productId
                    ? "No offer yet"
                    : "Set a variant first"
                  : `${offers.filter((offer) => b2cBaseAmount(offer)).length}/${
                      offers.length
                    } priced`
              }
            >
              {variants.length === 0 ? (
                <Text size="small" className="text-ui-fg-subtle">
                  Add a variant before setting pricing.
                </Text>
              ) : (
                <div className="flex flex-col gap-3">
                  {offers.length === 0 ? (
                    <Text size="small" className="text-ui-fg-subtle">
                      {productId
                        ? "Save the product to create its seller offers, then price them here."
                        : "Set a variant first."}
                    </Text>
                  ) : (
                    <>
                      <div className="overflow-x-auto rounded-lg border border-ui-border-base">
                        <Table>
                          <Table.Header>
                            <Table.Row>
                              <Table.HeaderCell>
                                <span className="sr-only">Select</span>
                              </Table.HeaderCell>
                              <Table.HeaderCell>Variant</Table.HeaderCell>
                              <Table.HeaderCell>Seller</Table.HeaderCell>
                              <Table.HeaderCell>B2C</Table.HeaderCell>
                              <Table.HeaderCell>B2B</Table.HeaderCell>
                              <Table.HeaderCell>
                                <span className="sr-only">Actions</span>
                              </Table.HeaderCell>
                            </Table.Row>
                          </Table.Header>
                          <Table.Body>
                            {offers.map((offer) => {
                              const variant =
                                variants.find(
                                  (row) => row.id === offer.variant_id,
                                ) ?? null;
                              const label =
                                variant?.title ||
                                offer.sku ||
                                "Unnamed variant";
                              const b2c = b2cBaseAmount(offer);
                              const b2b = b2bAmountMinor(offer);
                              return (
                                <Table.Row key={offer.id}>
                                  <Table.Cell>
                                    <input
                                      type="checkbox"
                                      aria-label={`Select ${label} ${offer.seller_name}`}
                                      checked={bulkSelected.includes(offer.id)}
                                      onChange={(event) =>
                                        setBulkSelected((current) =>
                                          event.target.checked
                                            ? [...current, offer.id]
                                            : current.filter(
                                                (id) => id !== offer.id,
                                              ),
                                        )
                                      }
                                    />
                                  </Table.Cell>
                                  <Table.Cell>
                                    <p className="text-sm font-medium text-ui-fg-base">
                                      {label}
                                    </p>
                                    <p className="text-xs text-ui-fg-subtle">
                                      {offer.sku || "No SKU"}
                                    </p>
                                  </Table.Cell>
                                  <Table.Cell>
                                    <span className="text-xs text-ui-fg-subtle">
                                      {offer.seller_name}
                                    </span>
                                  </Table.Cell>
                                  <Table.Cell>
                                    <span
                                      className={
                                        b2c
                                          ? "text-sm text-ui-fg-base"
                                          : "text-sm text-ui-fg-error"
                                      }
                                    >
                                      {b2c ? inrMinor(b2c) : "⛔ Missing"}
                                    </span>
                                  </Table.Cell>
                                  <Table.Cell>
                                    {b2b ? (
                                      <span className="text-sm text-ui-fg-base">
                                        {inrMinor(b2b)}
                                      </span>
                                    ) : (
                                      <span className="text-sm text-ui-fg-subtle">
                                        {b2c ? inrMinor(b2c) : "No price"}
                                        <span className="block text-xs">
                                          {b2c
                                            ? "B2C fallback · no B2B terms"
                                            : "No B2C or B2B terms"}
                                        </span>
                                      </span>
                                    )}
                                  </Table.Cell>
                                  <Table.Cell>
                                    <Button
                                      size="small"
                                      type="button"
                                      variant="secondary"
                                      onClick={() =>
                                        setSelectedOfferId((current) =>
                                          current === offer.id ? null : offer.id,
                                        )
                                      }
                                    >
                                      {selectedOfferId === offer.id
                                        ? "Close"
                                        : "Set pricing"}
                                    </Button>
                                  </Table.Cell>
                                </Table.Row>
                              );
                            })}
                          </Table.Body>
                        </Table>
                      </div>

                      {bulkSelected.length > 0 ? (
                        <div className="rounded-lg border border-ui-border-base bg-ui-bg-subtle p-4">
                          <p className="text-sm font-medium text-ui-fg-base">
                            Bulk edit · {bulkSelected.length} selected offer
                            {bulkSelected.length === 1 ? "" : "s"}
                          </p>
                          <p className="mt-1 text-xs text-ui-fg-subtle">
                            Changes only the list price and GST setting for the
                            selected offers. Selling prices and tiers are
                            preserved. Review the scope before applying.
                          </p>
                          <div className="mt-3 flex flex-col gap-2 md:flex-row md:items-end">
                            <label className="flex flex-col gap-1">
                              <span className="text-xs text-ui-fg-subtle">
                                Channel
                              </span>
                              <select
                                className="h-8 rounded-md border border-ui-border-base bg-ui-bg-field px-3 text-sm text-ui-fg-base"
                                value={bulkScope}
                                onChange={(event) =>
                                  setBulkScope(
                                    event.target.value as "b2c" | "b2b",
                                  )
                                }
                              >
                                <option value="b2c">B2C list price</option>
                                <option value="b2b">B2B (per offer, not bulk)</option>
                              </select>
                            </label>
                            {bulkScope === "b2c" ? (
                              <>
                                <label className="flex flex-col gap-1">
                                  <span className="text-xs text-ui-fg-subtle">
                                    List price (INR)
                                  </span>
                                  <Input
                                    inputMode="decimal"
                                    value={bulkListPrice}
                                    onChange={(event) =>
                                      setBulkListPrice(event.target.value)
                                    }
                                    placeholder="MRP / list price"
                                    className="md:w-44"
                                  />
                                </label>
                                <label className="flex items-center gap-2 pb-2 text-sm text-ui-fg-base">
                                  <input
                                    type="checkbox"
                                    checked={bulkGstInclusive}
                                    onChange={(event) =>
                                      setBulkGstInclusive(event.target.checked)
                                    }
                                  />
                                  GST-inclusive
                                </label>
                                <Button
                                  size="small"
                                  type="button"
                                  variant="secondary"
                                  isLoading={bulkSaving}
                                  onClick={() => applyBulkReferencePricing()}
                                >
                                  Apply to {bulkSelected.length}
                                </Button>
                              </>
                            ) : (
                              <Text size="small" className="text-ui-fg-subtle">
                                B2B terms are saved per offer so MOQ, tiers and
                                effective dates stay explicit. Open an offer to
                                edit its B2B price.
                              </Text>
                            )}
                          </div>
                          {bulkNotice ? (
                            <p
                              className={`mt-2 text-xs ${
                                bulkNotice.kind === "error"
                                  ? "text-ui-fg-error"
                                  : bulkNotice.kind === "success"
                                    ? "text-ui-fg-success"
                                    : "text-ui-fg-subtle"
                              }`}
                            >
                              {bulkNotice.text}
                            </p>
                          ) : null}
                        </div>
                      ) : null}

                      {selectedOfferId ? (
                        (() => {
                          const index = offers.findIndex(
                            (row) => row.id === selectedOfferId,
                          );
                          const offer = offers[index];
                          if (!offer) return null;
                          const variant =
                            variants.find(
                              (row) => row.id === offer.variant_id,
                            ) ?? null;
                          const move = (delta: number) => {
                            const next = offers[index + delta];
                            if (!next) return;
                            if (offerDirty) {
                              setNotice({
                                kind: "info",
                                text: "Save or discard pricing for this offer before opening another.",
                              });
                              return;
                            }
                            setSelectedOfferId(next.id);
                          };
                          return (
                            <div
                              id="focused-offer"
                              className="rounded-lg border border-ui-border-base"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-ui-border-base px-4 py-3">
                                <div>
                                  <p className="text-sm font-medium text-ui-fg-base">
                                    Pricing · {index + 1} of{" "}
                                    {offers.length}
                                  </p>
                                  <p className="text-xs text-ui-fg-subtle">
                                    {variant?.title || offer.sku} ·{" "}
                                    {offer.seller_name}
                                  </p>
                                </div>
                                <div className="flex flex-wrap gap-2">
                                  <Button
                                    size="small"
                                    type="button"
                                    variant="secondary"
                                    disabled={index === 0}
                                    onClick={() => move(-1)}
                                  >
                                    Previous
                                  </Button>
                                  <Button
                                    size="small"
                                    type="button"
                                    variant="secondary"
                                    disabled={index === offers.length - 1}
                                    onClick={() => move(1)}
                                  >
                                    Next
                                  </Button>
                                  <Button
                                    size="small"
                                    type="button"
                                    variant="secondary"
                                    onClick={() => {
                                      if (offerDirty) {
                                        setNotice({
                                          kind: "info",
                                          text: "Save or discard pricing before closing this offer.",
                                        });
                                        return;
                                      }
                                      setSelectedOfferId(null);
                                    }}
                                  >
                                    Close
                                  </Button>
                                </div>
                              </div>
                              <div className="p-4">
                                <OfferPricingEditor
                                  key={offer.id}
                                  offer={offer}
                                  mode={mode}
                                  variantLabel={
                                    variant?.title || offer.sku || ""
                                  }
                                  onDirtyChange={setOfferDirty}
                                  onSaved={(updated) => {
                                    setOffers((current) =>
                                      current.map((row) =>
                                        row.id === updated.id ? updated : row,
                                      ),
                                    );
                                    setOfferDirty(false);
                                    void refreshProduct();
                                    if (pendingFix) {
                                      setPendingFix(null);
                                      setReviewNotice({
                                        kind: "success",
                                        text: "Server readiness re-checked after saving pricing.",
                                      });
                                      navigateView("review");
                                    }
                                  }}
                                />
                              </div>
                            </div>
                          );
                        })()
                      ) : (
                        <Text size="small" className="text-ui-fg-subtle">
                          Select a variant to set its price. Pricing saves on its own scope and never changes product content.
                        </Text>
                      )}
                    </>
                  )}
                </div>
              )}
            </Section>
            </div>
              </div>
            ) : null}
            {view === "inventory" ? (
            <Section
              id="studio-inventory"
              number={8}
              title="Inventory"
              description="Read-only Tryton stock."
              summary={`${offers.length} SKU${offers.length === 1 ? "" : "s"}`}
            >
              {offers.length === 0 ? (
                <Text size="small" className="text-ui-fg-subtle">
                  No seller offer/SKU exists for this product yet. Inventory
                  becomes visible after offer provisioning.
                </Text>
              ) : (
                <div className="flex flex-col gap-3">
                  {inventoryLoading ? (
                    <Text size="small" className="text-ui-fg-subtle">
                      Loading inventory from Tryton…
                    </Text>
                  ) : inventoryError ? (
                    <Text size="small" className="text-ui-fg-error">
                      {inventoryError}
                    </Text>
                  ) : (
                    <>
                      <div className="overflow-x-auto rounded-lg border border-ui-border-base">
                        <Table>
                          <Table.Header>
                            <Table.Row>
                              <Table.HeaderCell>Variant</Table.HeaderCell>
                              <Table.HeaderCell>SKU</Table.HeaderCell>
                              <Table.HeaderCell>Seller</Table.HeaderCell>
                              <Table.HeaderCell>Tryton</Table.HeaderCell>
                              <Table.HeaderCell>On hand</Table.HeaderCell>
                              <Table.HeaderCell>ATP</Table.HeaderCell>
                              <Table.HeaderCell>
                                <span className="sr-only">Actions</span>
                              </Table.HeaderCell>
                            </Table.Row>
                          </Table.Header>
                          <Table.Body>
                            {offers.map((offer) => {
                              const item = inventory.find(
                                (row) => row.sku === offer.sku,
                              );
                              const variant =
                                variants.find(
                                  (row) => row.id === offer.variant_id,
                                ) ?? null;
                              return (
                                <Table.Row key={offer.id}>
                                  <Table.Cell>
                                    <span className="text-sm text-ui-fg-base">
                                      {variant?.title || "Default"}
                                    </span>
                                  </Table.Cell>
                                  <Table.Cell>
                                    <span className="text-xs text-ui-fg-subtle">
                                      {offer.sku}
                                    </span>
                                  </Table.Cell>
                                  <Table.Cell>
                                    <span className="text-xs text-ui-fg-subtle">
                                      {offer.seller_name}
                                    </span>
                                  </Table.Cell>
                                  <Table.Cell>
                                    <StatusBadge
                                      color={
                                        item?.tryton.found ? "green" : "orange"
                                      }
                                    >
                                      {item?.tryton.found ? "Found" : "Not found"}
                                    </StatusBadge>
                                  </Table.Cell>
                                  <Table.Cell>
                                    {item?.tryton.found
                                      ? item.tryton.on_hand
                                      : "—"}
                                  </Table.Cell>
                                  <Table.Cell>
                                    {item?.tryton.found ? item.tryton.atp : "—"}
                                  </Table.Cell>
                                  <Table.Cell>
                                    <Button
                                      size="small"
                                      type="button"
                                      variant="secondary"
                                      onClick={() =>
                                        setOpenInventorySku((current) =>
                                          current === offer.id ? null : offer.id,
                                        )
                                      }
                                    >
                                      {openInventorySku === offer.id
                                        ? "Close"
                                        : "Open"}
                                    </Button>
                                  </Table.Cell>
                                </Table.Row>
                              );
                            })}
                          </Table.Body>
                        </Table>
                      </div>

                      {openInventorySku ? (
                        (() => {
                          const offer = offers.find(
                            (row) => row.id === openInventorySku,
                          );
                          if (!offer) return null;
                          const item = inventory.find(
                            (row) => row.sku === offer.sku,
                          );
                          const variant =
                            variants.find(
                              (row) => row.id === offer.variant_id,
                            ) ?? null;
                          const locationRows =
                            item?.tryton.locations.filter(
                              (location) =>
                                location.on_hand !== 0 ||
                                location.reserved !== 0 ||
                                location.draft !== 0,
                            ) ?? [];
                          return (
                            <div className="rounded-lg border border-ui-border-base p-4">
                              <div className="flex flex-wrap items-start justify-between gap-2">
                                <div>
                                  <p className="text-sm font-medium text-ui-fg-base">
                                    {variant?.title || offer.sku}
                                  </p>
                                  <p className="text-xs text-ui-fg-subtle">
                                    {offer.sku} · {offer.seller_name}
                                  </p>
                                </div>
                                <Button
                                  size="small"
                                  type="button"
                                  variant="secondary"
                                  onClick={() => setOpenInventorySku(null)}
                                >
                                  Close
                                </Button>
                              </div>

                              {item?.tryton.found ? (
                                <>
                                  <div className="mt-3 grid grid-cols-2 gap-2 md:grid-cols-4">
                                    {[
                                      ["On hand", item.tryton.on_hand],
                                      ["Reserved", item.tryton.reserved],
                                      ["ATP", item.tryton.atp],
                                      ["Draft moves", item.tryton.draft],
                                    ].map(([label, value]) => (
                                      <div
                                        key={String(label)}
                                        className="rounded-md bg-ui-bg-subtle px-3 py-2"
                                      >
                                        <p className="text-xs text-ui-fg-subtle">
                                          {label}
                                        </p>
                                        <p className="text-sm font-semibold text-ui-fg-base">
                                          {String(value)}
                                        </p>
                                      </div>
                                    ))}
                                  </div>
                                  {locationRows.length > 0 ? (
                                    <div className="mt-3 overflow-x-auto">
                                      <Table>
                                        <Table.Header>
                                          <Table.Row>
                                            <Table.HeaderCell>
                                              Tryton location
                                            </Table.HeaderCell>
                                            <Table.HeaderCell>
                                              On hand
                                            </Table.HeaderCell>
                                            <Table.HeaderCell>
                                              Reserved
                                            </Table.HeaderCell>
                                            <Table.HeaderCell>ATP</Table.HeaderCell>
                                          </Table.Row>
                                        </Table.Header>
                                        <Table.Body>
                                          {locationRows.map((location) => (
                                            <Table.Row key={location.id}>
                                              <Table.Cell>
                                                {location.name}
                                              </Table.Cell>
                                              <Table.Cell>
                                                {location.on_hand}
                                              </Table.Cell>
                                              <Table.Cell>
                                                {location.reserved}
                                              </Table.Cell>
                                              <Table.Cell>{location.atp}</Table.Cell>
                                            </Table.Row>
                                          ))}
                                        </Table.Body>
                                      </Table>
                                    </div>
                                  ) : null}
                                </>
                              ) : (
                                <p className="mt-3 text-xs text-ui-fg-subtle">
                                  Tryton has no product or stock movements for
                                  this SKU yet.
                                </p>
                              )}

                              {item?.platform ? (
                                <p className="mt-3 text-xs text-ui-fg-subtle">
                                  Fixture snapshot: {item.platform.available}{" "}
                                  available, {item.platform.reserved} reserved
                                  (test data, not Tryton stock).
                                </p>
                              ) : null}

                              <InventoryRequestForm offer={offer} mode={mode} />
                            </div>
                          );
                        })()
                      ) : (
                        <Text size="small" className="text-ui-fg-subtle">
                          Select a SKU to see locations and request an
                          adjustment.
                        </Text>
                      )}
                    </>
                  )}
                </div>
              )}
              <div className="mt-4 rounded-lg border border-ui-border-base bg-ui-bg-subtle px-4 py-3">

                <Text size="small" className="text-ui-fg-subtle">
                  Tryton remains the inventory authority. Adjustment requests
                  are audited events with no stock effect. Low-stock thresholds,
                  non-stock policy and direct Tryton posting remain pending
                  approval.
                </Text>
              </div>
            </Section>
            ) : null}

            {view === "activity" ? (
            <Section
              id="studio-activity"
              number={9}
              title="Activity"
              description="Audited changes, newest first."
              summary={`${activity.length} event${activity.length === 1 ? "" : "s"}`}
            >
              {activity.length === 0 ? (
                <Text size="small" className="text-ui-fg-subtle">
                  No audit activity has been recorded for this product yet.
                </Text>
              ) : (
                <ol className="flex flex-col gap-2">
                  {activity.map((entry) => (
                    <li
                      key={entry.id}
                      className="rounded-lg border border-ui-border-base px-4 py-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-sm font-medium text-ui-fg-base">
                          {entry.action.replaceAll("_", " ")}
                        </span>
                        <span className="text-xs text-ui-fg-subtle">
                          {entry.created_at
                            ? new Date(entry.created_at).toLocaleString("en-IN")
                            : "—"}
                        </span>
                      </div>
                      {entry.note ? (
                        <p className="mt-1 text-xs text-ui-fg-subtle">
                          {entry.note}
                        </p>
                      ) : null}
                      <p className="mt-1 text-xs text-ui-fg-subtle">
                        {entry.actor ? `Actor ${entry.actor}` : "System"}
                        {entry.status ? ` · ${entry.status}` : ""}
                      </p>
                    </li>
                  ))}
                </ol>
              )}
            </Section>
            ) : null}

            {view === "review" ? (
            <Section
              id="studio-review"
              number={10}
              title="Review & visibility"
              description="Why this product is or is not live."
              complete={reviewReady && (readiness?.blocker_count ?? 0) === 0}
              summary={
                readiness
                  ? `${readiness.blocker_count} blocker${
                      readiness.blocker_count === 1 ? "" : "s"
                    } · ${readiness.warning_count} warning${
                      readiness.warning_count === 1 ? "" : "s"
                    }`
                  : "Not checked"
              }
            >
              <div className="flex flex-col gap-3">
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-ui-border-base px-4 py-3">
                  <div>
                    <p className="text-sm font-medium text-ui-fg-base">
                      {status === "published" ? "Published" : reviewStatusLabel}
                      {status === "published" &&
                      readiness &&
                      !readiness.channels.b2c.visible
                        ? " · Not live"
                        : ""}
                    </p>
                    <p className="text-xs text-ui-fg-subtle">
                      {readiness
                        ? `Server checked ${new Date(
                            readiness.checked_at,
                          ).toLocaleTimeString("en-IN")} · ${readiness.blocker_count} blocker${
                            readiness.blocker_count === 1 ? "" : "s"
                          } · ${readiness.warning_count} warning${
                            readiness.warning_count === 1 ? "" : "s"
                          }`
                        : "Visibility has not been checked yet."}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusBadge color={reviewStatusColor}>
                      {reviewStatusLabel}
                    </StatusBadge>
                    <Button
                      size="small"
                      type="button"
                      variant="secondary"
                      onClick={() => void refreshProduct()}
                    >
                      Refresh
                    </Button>
                  </div>
                </div>

                {readiness ? (
                  <div className="rounded-lg border border-ui-border-base">
                    {(["b2c", "b2b"] as const).map((channel) => {
                      const state = readiness.channels[channel];
                      const label =
                        channel === "b2c" ? "B2C storefront" : "B2B trade";
                      if (state.enabled === false) {
                        return (
                          <div
                            key={channel}
                            className="flex flex-wrap items-center justify-between gap-2 border-b border-ui-border-base px-4 py-3 last:border-b-0"
                          >
                            <span className="text-sm text-ui-fg-base">
                              {label}
                            </span>
                            <span className="text-xs text-ui-fg-subtle">
                              ○ Not enabled
                            </span>
                          </div>
                        );
                      }
                      return (
                        <div
                          key={channel}
                          className="border-b border-ui-border-base px-4 py-3 last:border-b-0"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-sm text-ui-fg-base">
                              {label}
                            </span>
                            <span
                              className={
                                state.visible
                                  ? "text-sm text-ui-fg-success"
                                  : "text-sm text-ui-fg-error"
                              }
                            >
                              {state.visible ? "✓ Live" : "⛔ Not live"}
                            </span>
                          </div>
                          <p className="mt-1 text-xs text-ui-fg-subtle">
                            Published{" "}
                            {state.gates?.published_and_channel ? "✓" : "✕"} ·
                            Offer {state.gates?.offer ? "✓" : "✕"} · Price{" "}
                            {state.gates?.price ? "✓" : "✕"} · Stock{" "}
                            {state.gates?.stock ? "✓" : "✕"}
                          </p>
                          {!state.visible && state.blocker?.message ? (
                            <p className="mt-1 text-xs text-ui-fg-error">
                              {state.blocker.message}
                            </p>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                ) : null}

                {readiness && readiness.issues.length > 0 ? (
                  <div className="rounded-lg border border-ui-border-base">
                    {readiness.issues.map((issue) => (
                      <div
                        key={issue.id}
                        className="flex flex-wrap items-center justify-between gap-2 border-b border-ui-border-base px-4 py-2.5 last:border-b-0"
                      >
                        <span
                          className={
                            issue.severity === "blocker"
                              ? "text-sm text-ui-fg-error"
                              : "text-sm text-ui-fg-subtle"
                          }
                        >
                          {issue.severity === "blocker" ? "⛔" : "⚠"}{" "}
                          {issue.message}
                        </span>
                        <Button
                          size="small"
                          type="button"
                          variant="secondary"
                          onClick={() => gotoIssue(issue)}
                        >
                          Fix
                        </Button>
                      </div>
                    ))}
                  </div>
                ) : readiness ? (
                  <p className="rounded-lg border border-ui-border-success bg-ui-bg-success px-4 py-3 text-sm text-ui-fg-success">
                    ✓ All required checks pass.
                  </p>
                ) : null}

                {pendingFix ? (
                  <div className="flex flex-wrap items-center gap-2 rounded-lg border border-ui-border-base bg-ui-bg-subtle px-4 py-3 text-xs text-ui-fg-subtle">
                    <span>Fixing: {pendingFix.message}</span>
                    <Button
                      size="small"
                      type="button"
                      variant="secondary"
                      onClick={() => {
                        setPendingFix(null);
                        navigateView("review");
                        void refreshProduct();
                      }}
                    >
                      Back to Review
                    </Button>
                  </div>
                ) : null}

                {dirty || offerDirty ? (
                  <div className="rounded-lg border border-ui-border-base bg-ui-bg-subtle px-4 py-3 text-sm text-ui-fg-subtle">
                    Review may be out of date. Save product or pricing changes
                    before changing lifecycle state.
                  </div>
                ) : null}

                {mode === "admin" ? (
                  <div className="rounded-lg border border-ui-border-base bg-ui-bg-subtle px-4 py-3">
                    <p className="text-sm font-medium text-ui-fg-base">
                      Acting for seller
                    </p>
                    <p className="mt-1 text-xs text-ui-fg-subtle">
                      Leave empty to act as BazarBee. Selecting a seller
                      requires a reason and records both identities in the audit
                      trail.
                    </p>
                    <div className="mt-3 grid grid-cols-1 gap-2 md:grid-cols-3">
                      <select
                        className="h-10 rounded-md border border-ui-border-base bg-ui-bg-base px-3 text-sm"
                        value={actingSellerId}
                        onChange={(event) => setActingSellerId(event.target.value)}
                      >
                        <option value="">Act as BazarBee</option>
                        {(sellers.data?.sellers ?? []).map((seller) => (
                          <option key={seller.id} value={seller.id}>
                            {seller.name} ({seller.id})
                          </option>
                        ))}
                      </select>
                      <Input
                        placeholder="Reason (required when acting)"
                        value={actingReason}
                        onChange={(event) => setActingReason(event.target.value)}
                      />
                      <Input
                        placeholder="Reference / ticket (optional)"
                        value={actingReference}
                        onChange={(event) => setActingReference(event.target.value)}
                      />
                    </div>
                    {actingSellerId ? (
                      <p className="mt-2 text-xs text-ui-fg-error">
                        Acting for {actingSellerLabel} ({actingSellerId}). Every
                        review action will be audited with both actor and seller.
                      </p>
                    ) : null}
                  </div>
                ) : null}

                <p className="text-xs font-medium uppercase tracking-wide text-ui-fg-subtle">
                  Content checks
                </p>
                <div className="rounded-lg border border-ui-border-base">
                  {reviewChecks.map((check) => (
                    <div
                      key={check.label}
                      className="flex items-center justify-between gap-3 border-b border-ui-border-base px-4 py-2.5 text-sm last:border-b-0"
                    >
                      <span
                        className={
                          check.ok ? "text-ui-fg-base" : "text-ui-fg-subtle"
                        }
                      >
                        {check.label}
                        {check.required ? " *" : ""}
                      </span>
                      <span
                        className={
                          check.ok
                            ? "text-ui-fg-success"
                            : "text-ui-fg-subtle"
                        }
                      >
                        {check.ok ? "Ready" : "Missing"}
                      </span>
                    </div>
                  ))}
                </div>

                {status === "proposed" && mode === "admin" ? (
                  <label className="flex flex-col gap-1">
                    <span className="text-xs font-medium text-ui-fg-subtle">
                      Review message
                    </span>
                    <Input
                      value={reviewMessage}
                      onChange={(event) => setReviewMessage(event.target.value)}
                      placeholder="Required for rejection or change request"
                    />
                  </label>
                ) : null}

                {reviewNotice ? (
                  <div
                    className={`rounded-lg border px-4 py-3 text-sm ${
                      reviewNotice.kind === "error"
                        ? "border-ui-border-error bg-ui-bg-error text-ui-fg-error"
                        : "border-ui-border-success bg-ui-bg-success text-ui-fg-success"
                    }`}
                  >
                    {reviewNotice.text}
                  </div>
                ) : null}

                <div className="flex flex-wrap items-center gap-2">
                  {status === "draft" ? (
                    <Button
                      size="small"
                      type="button"
                      isLoading={reviewLoading}
                      disabled={!reviewReady || reviewActionDisabled}
                      onClick={() => runReviewAction("submit")}
                    >
                      Submit for review
                    </Button>
                  ) : null}

                  {status === "proposed" && mode === "admin" ? (
                    <>
                      <Button
                        size="small"
                        type="button"
                        isLoading={reviewLoading}
                        disabled={!reviewReady || reviewActionDisabled}
                        onClick={() => runReviewAction("approve")}
                      >
                        Approve and publish
                      </Button>
                      <Button
                        size="small"
                        type="button"
                        variant="secondary"
                        disabled={reviewActionDisabled}
                        onClick={() => runReviewAction("request-changes")}
                      >
                        Request changes
                      </Button>
                      <Button
                        size="small"
                        type="button"
                        variant="secondary"
                        disabled={reviewActionDisabled}
                        onClick={() => runReviewAction("reject")}
                      >
                        Reject
                      </Button>
                    </>
                  ) : null}

                  {status === "proposed" && mode === "vendor" ? (
                    <Button
                      size="small"
                      type="button"
                      variant="secondary"
                      isLoading={reviewLoading}
                      disabled={reviewActionDisabled}
                      onClick={() => runReviewAction("withdraw")}
                    >
                      Withdraw submission
                    </Button>
                  ) : null}

                  {status === "rejected" && mode === "admin" ? (
                    <Button
                      size="small"
                      type="button"
                      variant="secondary"
                      isLoading={reviewLoading}
                      disabled={reviewActionDisabled}
                      onClick={() => runReviewAction("reopen")}
                    >
                      Reopen as draft
                    </Button>
                  ) : null}

                  {status === "published" && mode === "admin" ? (
                    <>
                      <Button
                        size="small"
                        type="button"
                        variant="secondary"
                        disabled={reviewActionDisabled}
                        onClick={() => runReviewAction("request-changes")}
                      >
                        Request changes
                      </Button>
                      <Button
                        size="small"
                        type="button"
                        variant="secondary"
                        disabled={reviewActionDisabled}
                        onClick={() => runReviewAction("unpublish")}
                      >
                        Unpublish
                      </Button>
                      <Button
                        size="small"
                        type="button"
                        variant="secondary"
                        disabled={reviewActionDisabled}
                        onClick={() => runReviewAction("pause")}
                      >
                        Pause
                      </Button>
                      <Button
                        size="small"
                        type="button"
                        variant="danger"
                        disabled={reviewActionDisabled}
                        onClick={() => runReviewAction("archive")}
                      >
                        Archive
                      </Button>
                    </>
                  ) : null}

                  {status === "draft" &&
                  mode === "admin" &&
                  ["paused", "archived", "unpublished", "changes_requested"].includes(
                    lifecycleState ?? "",
                  ) ? (
                    <>
                      <Text size="small" className="text-ui-fg-subtle">
                        Lifecycle state: {lifecycleState}
                      </Text>
                      <Button
                        size="small"
                        type="button"
                        variant="secondary"
                        disabled={reviewActionDisabled}
                        onClick={() => runReviewAction("restore")}
                      >
                        Restore as draft
                      </Button>
                    </>
                  ) : null}
                </div>

                {!reviewReady && status === "draft" ? (
                  <div className="rounded-lg border border-ui-border-error bg-ui-bg-error px-4 py-3 text-sm text-ui-fg-error">
                    Complete the required checks before submitting. New studio
                    variants must have an offer with an INR base price first.
                  </div>
                ) : null}

              </div>
            </Section>
            ) : null}

          </Container>

          {view === "overview" ? (
          <div
            className="flex flex-col gap-3"
            style={{ width: 360, maxWidth: "100%", flexShrink: 0 }}
          >
            <Container className="p-0">
              <div className="border-b border-ui-border-base px-5 py-4">
                <Heading level="h2">Content preview</Heading>
                <Text size="small" className="mt-1 text-ui-fg-subtle">
                  How the structured record renders. Prices are not a live
                  storefront projection.
                </Text>
              </div>
              <div className="p-5">
                {coverImage ? (
                  <img
                    src={coverImage}
                    alt=""
                    className="mb-4 aspect-square w-full rounded-lg object-cover"
                  />
                ) : (
                  <div className="mb-4 flex aspect-square w-full items-center justify-center rounded-lg bg-ui-bg-subtle text-xs text-ui-fg-subtle">
                    No thumbnail
                  </div>
                )}
                <p className="text-xs uppercase tracking-wide text-ui-fg-subtle">
                  {form.brand.trim() || "Brand"} · {previewCategory}
                </p>
                <p className="mt-1 text-lg font-semibold text-ui-fg-base">
                  {previewTitle}
                </p>
                <p className="mt-2 text-sm text-ui-fg-subtle">
                  {form.subtitle.trim() ||
                    form.description.trim() ||
                    "Add a short description to preview the listing summary."}
                </p>
                {tags.length > 0 ? (
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {tags.map((tag) => (
                      <span
                        key={tag}
                        className="rounded-full bg-ui-bg-subtle px-2 py-0.5 text-xs text-ui-fg-subtle"
                      >
                        {tag}
                      </span>
                    ))}
                  </div>
                ) : null}
                <div className="mt-4 border-t border-ui-border-base pt-3">
                  <p className="text-xs font-medium uppercase tracking-wide text-ui-fg-subtle">
                    Variants
                  </p>
                  <p className="mt-2 text-xs text-ui-fg-subtle">
                    {variants.length} variant{variants.length === 1 ? "" : "s"}
                    {variants[0]?.sku
                      ? ` · first SKU ${variants[0].sku}`
                      : " · no SKU yet"}
                  </p>
                  <p className="mt-1 text-xs text-ui-fg-subtle">
                    {offers.length === 0
                      ? "No seller offer pricing yet."
                      : `${offers.length} offer${
                          offers.length === 1 ? "" : "s"
                        } · ${inrMinor(
                          offers[0].prices.find(
                            (price) =>
                              price.currency_code === "inr" &&
                              (price.min_quantity === null ||
                                price.min_quantity === undefined),
                          )?.amount ?? 0,
                        )}`}
                  </p>
                </div>
                <div className="mt-4 border-t border-ui-border-base pt-3">
                  <p className="text-xs font-medium uppercase tracking-wide text-ui-fg-subtle">
                    Specifications
                  </p>
                  {validSpecs.length === 0 ? (
                    <p className="mt-2 text-xs text-ui-fg-subtle">
                      No specifications yet.
                    </p>
                  ) : (
                    <dl className="mt-2 divide-y divide-ui-border-base">
                      {validSpecs.map((spec) => (
                        <div
                          key={`${spec.name}-${spec.value}`}
                          className="flex items-start justify-between gap-3 py-2 text-xs"
                        >
                          <dt className="text-ui-fg-subtle">{spec.name}</dt>
                          <dd className="text-right font-medium text-ui-fg-base">
                            {spec.value}
                            {spec.unit ? ` ${spec.unit}` : ""}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  )}
                </div>
              </div>
            </Container>

            <Container className="p-0">
              <div className="border-b border-ui-border-base px-5 py-4">
                <Heading level="h2">Readiness</Heading>
              </div>
              <div className="grid grid-cols-2 gap-x-3 gap-y-2 px-5 py-4">
                {checks.map((check) => (
                  <div key={check.label} className="flex flex-col">
                    <span className="text-xs text-ui-fg-subtle">
                      {check.label}
                      {check.required ? " *" : ""}
                    </span>
                    <span
                      className={
                        check.ok
                          ? "text-xs font-medium text-ui-fg-success"
                          : "text-xs font-medium text-ui-fg-subtle"
                      }
                    >
                      {check.ok
                        ? "✓ Ready"
                        : "deferred" in check && check.deferred
                          ? "After create"
                          : "Missing"}
                    </span>
                  </div>
                ))}
              </div>
              <div className="px-5 py-4">
                <Text size="small" className="text-ui-fg-subtle">
                  New products publish immediately, but only appear to customers
                  once a seller offer has a positive channel price and sellable
                  stock. Review & visibility shows the exact missing gate.
                </Text>
              </div>
            </Container>
          </div>
          ) : null}
        </div>
      )}

      {!loading && canEdit && (dirty || saving || !productId) ? (
        <div
          aria-live="polite"
          className="sticky bottom-0 z-30 flex flex-col gap-2 border-t border-ui-border-base bg-ui-bg-base px-4 py-3 md:flex-row md:items-center md:justify-between"
        >
          <Text size="small" className="text-ui-fg-subtle">
            {saving
              ? "Saving product changes…"
              : !productId
                ? createBlockers.length > 0
                  ? `Before creating: add ${createBlockers.join(", ")}.`
                  : "Ready to create the product? Pricing can be added after."
                : "Unsaved product changes · affects content, not pricing."}
          </Text>
          <div className="flex flex-wrap items-center gap-2">
            {dirty && productId ? (
              <Button
                size="small"
                type="button"
                variant="secondary"
                disabled={saving}
                onClick={reset}
              >
                Discard
              </Button>
            ) : null}
            <Button
              size="small"
              type="button"
              isLoading={saving}
              disabled={
                !form.title.trim() ||
                saving ||
                mediaUploading ||
                !dirty ||
                (!productId && createBlockers.length > 0)
              }
              onClick={save}
            >
              {productId ? "Save changes" : "Create product"}
            </Button>
          </div>
        </div>
      ) : null}
      {addVariantModalOpen ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="variant-add-title"
          data-testid="variant-add-backdrop"
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 80,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            background: "rgba(0,0,0,0.45)",
            padding: 16,
          }}
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) closeAddVariantModal();
          }}
        >
          <div
            data-testid="variant-add-modal"
            style={{
              width: "100%",
              maxWidth: 560,
              background: "var(--ui-bg-base, #ffffff)",
              borderRadius: 12,
              border: "1px solid var(--ui-border-base, #e4e4e7)",
              padding: 20,
              maxHeight: "90vh",
              overflowY: "auto",
              boxShadow: "0 20px 50px rgba(0,0,0,0.25)",
            }}
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <Heading level="h2" id="variant-add-title">
                  Add variant to live product
                </Heading>
                <Text size="small" className="mt-1 block text-ui-fg-subtle">
                  Creates a new SKU, seller offer and inventory item with zero
                  stock. Existing variants, SKUs and options stay locked; the
                  addition is recorded in Activity.
                </Text>
              </div>
              <Button
                size="small"
                type="button"
                variant="transparent"
                onClick={closeAddVariantModal}
                aria-label="Close add variant dialog"
                data-testid="variant-add-close"
              >
                ×
              </Button>
            </div>
            <div className="mt-4 flex flex-col gap-3">
              <label className="flex flex-col gap-1">
                <span className="text-xs text-ui-fg-subtle">
                  Variant name (shown to customers) *
                </span>
                <Input
                  id="variant-add-name"
                  value={addVariantDraft.title}
                  onChange={(event) => {
                    setAddVariantDraft((current) => ({
                      ...current,
                      title: event.target.value,
                    }));
                    setAddVariantError(null);
                  }}
                  placeholder="e.g., 50 kg bag"
                  disabled={addVariantSaving}
                  autoFocus
                  data-testid="variant-add-name"
                />
                <span className="text-xs text-ui-fg-subtle">
                  Use the pack size or grade — “Default” is not shown to
                  customers.
                </span>
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-xs text-ui-fg-subtle">
                  Variant SKU (used by offers, stock and orders) *
                </span>
                <Input
                  id="variant-add-sku"
                  value={addVariantDraft.sku}
                  onChange={(event) => {
                    setAddVariantDraft((current) => ({
                      ...current,
                      sku: event.target.value,
                    }));
                    setAddVariantError(null);
                  }}
                  placeholder="Unique SKU"
                  disabled={addVariantSaving}
                  data-testid="variant-add-sku"
                />
              </label>
              {mode === "admin" ? (
                <label className="flex flex-col gap-1">
                  <span className="text-xs text-ui-fg-subtle">
                    Seller (owns this variant’s offer) *
                  </span>
                  <select
                    className="h-8 w-full rounded-md border border-ui-border-base bg-ui-bg-field px-3 text-sm text-ui-fg-base"
                    value={addVariantDraft.seller_id}
                    onChange={(event) => {
                      setAddVariantDraft((current) => ({
                        ...current,
                        seller_id: event.target.value,
                      }));
                      setAddVariantError(null);
                    }}
                    disabled={addVariantSaving}
                    data-testid="variant-add-seller"
                  >
                    <option value="">Select a seller</option>
                    {(sellers.data?.sellers ?? []).map((seller) => (
                      <option key={seller.id} value={seller.id}>
                        {seller.name}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <Text size="small" className="text-ui-fg-subtle">
                  Sold by your seller account. The offer, price and stock belong
                  to this variant and your account.
                </Text>
              )}
              <label className="flex flex-col gap-1">
                <span className="text-xs text-ui-fg-subtle">
                  Variant details (shown on the product page) *
                </span>
                <Textarea
                  id="variant-add-details"
                  rows={3}
                  value={addVariantDraft.details}
                  onChange={(event) => {
                    setAddVariantDraft((current) => ({
                      ...current,
                      details: event.target.value,
                    }));
                    setAddVariantError(null);
                  }}
                  placeholder="e.g., 50 kg bag of OPC 43 grade cement"
                  disabled={addVariantSaving}
                  data-testid="variant-add-details"
                />
              </label>
              <Text size="small" className="text-ui-fg-subtle">
                After adding: set its B2C price in Pricing (step 7) and
                provision stock in Inventory. New variants start at zero stock
                and stay hidden on the storefront until priced and stocked.
              </Text>
            </div>
            {addVariantError ? (
              <div
                role="alert"
                data-testid="variant-add-error"
                className="mt-3 rounded-lg border border-ui-border-error bg-ui-bg-error px-3 py-2 text-sm text-ui-fg-error"
              >
                {addVariantError}
              </div>
            ) : null}
            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <Button
                size="small"
                type="button"
                variant="secondary"
                onClick={closeAddVariantModal}
                disabled={addVariantSaving}
                data-testid="variant-add-cancel"
              >
                Cancel
              </Button>
              <Button
                size="small"
                type="button"
                isLoading={addVariantSaving}
                disabled={addVariantSaving}
                onClick={() => void submitAddVariant()}
                data-testid="variant-add-submit"
              >
                Add variant
              </Button>
            </div>
          </div>
        </div>
      ) : null}
      {removeVariantTarget ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="variant-remove-title"
          data-testid="variant-remove-backdrop"
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 80,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            background: "rgba(0,0,0,0.45)",
            padding: 16,
          }}
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) closeRemoveVariantModal();
          }}
        >
          <div
            data-testid="variant-remove-modal"
            style={{
              width: "100%",
              maxWidth: 520,
              background: "var(--ui-bg-base, #ffffff)",
              borderRadius: 12,
              border: "1px solid var(--ui-border-base, #e4e4e7)",
              padding: 20,
              maxHeight: "90vh",
              overflowY: "auto",
              boxShadow: "0 20px 50px rgba(0,0,0,0.25)",
            }}
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <Heading level="h2" id="variant-remove-title">
                  Remove variant
                </Heading>
                <Text size="small" className="mt-1 block text-ui-fg-subtle">
                  Remove “{removeVariantTarget.title}” (SKU{" "}
                  {removeVariantTarget.sku}) from this product?
                </Text>
              </div>
              <Button
                size="small"
                type="button"
                variant="transparent"
                onClick={closeRemoveVariantModal}
                aria-label="Close remove variant dialog"
                data-testid="variant-remove-close"
              >
                Close
              </Button>
            </div>
            <div
              className="mt-4 rounded-lg border border-ui-border-base bg-ui-bg-subtle px-3 py-2"
              data-testid="variant-remove-warning"
            >
              <Text size="small" className="text-ui-fg-subtle">
                This removes the variant’s seller offer and inventory setup and
                removes it from open carts. It is blocked if the variant appears
                in existing orders or has reserved stock. This cannot be undone
                from Product Studio.
              </Text>
            </div>
            {removeVariantError ? (
              <div
                role="alert"
                data-testid="variant-remove-error"
                className="mt-3 rounded-lg border border-ui-border-error bg-ui-bg-error px-3 py-2 text-sm text-ui-fg-error"
              >
                {removeVariantError}
              </div>
            ) : null}
            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <Button
                size="small"
                type="button"
                variant="secondary"
                onClick={closeRemoveVariantModal}
                disabled={removeVariantSaving}
                autoFocus
                data-testid="variant-remove-cancel"
              >
                Cancel
              </Button>
              <Button
                size="small"
                type="button"
                isLoading={removeVariantSaving}
                disabled={removeVariantSaving}
                onClick={() => void submitRemoveVariant()}
                data-testid="variant-remove-submit"
              >
                Remove variant
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
    </StudioSaveContext.Provider>
  );
}
