import { experienceAdminFetch } from "./experience-admin";
import {
  PENDING_PICKUP_POINT,
  type FulfilmentReadinessIssue,
  type FulfilmentReadinessResult,
} from "./product-fulfilment";

export type PickupCoverageMode = "legacy" | "pilot" | "enforced";

export type PickupPointRecord = {
  id: string;
  seller_id: string;
  code: string;
  name: string;
  address_1: string;
  address_2: string | null;
  city: string;
  state: string;
  pincode: string;
  phone: string | null;
  hours: string;
  active: boolean;
  origin?: "ops" | "studio";
  created_at?: string;
  updated_at?: string;
};

export type PickupPointsResult = {
  coverage_mode: PickupCoverageMode;
  points: PickupPointRecord[];
};

export type StudioPickupPointCreateInput = {
  seller_id: string;
  idempotency_key: string;
  point_name: string;
  address_1: string;
  address_2?: string | null;
  city: string;
  state: string;
  pincode: string;
  phone?: string | null;
  hours?: string | null;
};

export type FulfilmentCheckInput = {
  mode: "both" | "delivery_only" | "pickup_only";
  pickup_point_by_seller: Record<string, string>;
  sellers: Array<{ seller_id: string; skus: string[] }>;
};

export type FulfilmentCheckResult = FulfilmentReadinessResult & {
  coverage_mode: PickupCoverageMode;
  mode: string;
};

function pickupServiceError(statusCode: number, message: string): Error {
  return Object.assign(new Error(message), { statusCode });
}

function coverageModeValue(value: unknown): PickupCoverageMode {
  return value === "pilot" || value === "enforced" ? value : "legacy";
}

/** Seller-scoped pickup points from the Experience API pickup register. */
export async function fetchPickupPointsForSeller(
  sellerId: string,
  actorId?: string | null,
  requesterSellerId?: string | null,
): Promise<PickupPointsResult> {
  const response = await experienceAdminFetch("/v1/internal/pickup/points", {
    method: "GET",
    actorId: actorId ?? undefined,
    sellerId: requesterSellerId ?? undefined,
    query: new URLSearchParams({ seller_id: sellerId }).toString(),
  });
  if (response.status !== 200) {
    throw pickupServiceError(
      502,
      typeof response.body.message === "string"
        ? response.body.message
        : "The pickup register is unavailable.",
    );
  }
  const points = Array.isArray(response.body.points)
    ? (response.body.points as PickupPointRecord[]).filter(
        (point) => point && typeof point.id === "string",
      )
    : [];
  return {
    coverage_mode: coverageModeValue(response.body.coverage_mode),
    points,
  };
}

/** All pickup points (admin master export and operator validation). */
export async function fetchAllPickupPoints(
  actorId?: string | null,
): Promise<PickupPointsResult> {
  const response = await experienceAdminFetch("/v1/internal/pickup/points", {
    method: "GET",
    actorId: actorId ?? undefined,
  });
  if (response.status !== 200) {
    throw pickupServiceError(
      502,
      typeof response.body.message === "string"
        ? response.body.message
        : "The pickup register is unavailable.",
    );
  }
  const points = Array.isArray(response.body.points)
    ? (response.body.points as PickupPointRecord[]).filter(
        (point) => point && typeof point.id === "string",
      )
    : [];
  return {
    coverage_mode: coverageModeValue(response.body.coverage_mode),
    points,
  };
}

/** Create a new seller-scoped pickup point idempotently (never edits a shared point). */
export async function createStudioPickupPoint(
  input: StudioPickupPointCreateInput,
  actorId?: string | null,
): Promise<{ point: PickupPointRecord; created: boolean }> {
  const response = await experienceAdminFetch("/v1/internal/pickup/points", {
    method: "POST",
    actorId: actorId ?? undefined,
    body: input,
  });
  if (response.status === 200 || response.status === 201) {
    const point = response.body.point as PickupPointRecord | undefined;
    if (!point?.id) {
      throw pickupServiceError(502, "The pickup register returned no point.");
    }
    return { point, created: response.body.created === true };
  }
  const message =
    typeof response.body.message === "string"
      ? response.body.message
      : "The pickup point could not be created.";
  if (response.status === 409) {
    throw pickupServiceError(409, message);
  }
  if (response.status === 400 || response.status === 422) {
    throw pickupServiceError(422, message);
  }
  throw pickupServiceError(502, message);
}

/** Server-side fulfilment readiness check (coverage mode + points + coverage). */
export async function checkPickupFulfilment(
  input: FulfilmentCheckInput,
  actorId?: string | null,
): Promise<FulfilmentCheckResult> {
  const response = await experienceAdminFetch(
    "/v1/internal/pickup/fulfilment-check",
    {
      method: "POST",
      actorId: actorId ?? undefined,
      body: input,
    },
  );
  if (response.status !== 200) {
    throw pickupServiceError(
      502,
      typeof response.body.message === "string"
        ? response.body.message
        : "Pickup readiness could not be checked.",
    );
  }
  const blockers = Array.isArray(response.body.blockers)
    ? (response.body.blockers as FulfilmentReadinessIssue[])
    : [];
  const warnings = Array.isArray(response.body.warnings)
    ? (response.body.warnings as FulfilmentReadinessIssue[])
    : [];
  return {
    ok: response.body.ok === true && blockers.length === 0,
    blockers,
    warnings,
    coverage_mode: coverageModeValue(response.body.coverage_mode),
    mode: typeof response.body.mode === "string" ? response.body.mode : input.mode,
  };
}

export type PickupCoverageRowRecord = {
  id: string;
  seller_id: string;
  sku: string | null;
  customer_pincode: string | null;
  pickup_point_id: string;
  active: boolean;
  batch_id: string | null;
  point: PickupPointRecord | null;
};

export type PickupCoverageResult = {
  coverage_mode: PickupCoverageMode;
  rows: PickupCoverageRowRecord[];
};

export type BulkRoutingEntryInput = {
  seller_id: string;
  sku: string | null;
  pincodes: string[];
  active: boolean;
  address?: {
    point_name: string;
    address_1: string;
    address_2?: string | null;
    city: string;
    state: string;
    pincode: string;
    phone?: string | null;
    hours?: string | null;
  } | null;
  point_id?: string | null;
};

export type BulkRoutingApplyInput = {
  mode: "merge" | "replace";
  sellers?: string[];
  entries: BulkRoutingEntryInput[];
  rows_total?: number;
  rows_error?: number;
  filename?: string | null;
  sha256?: string | null;
  source?: string;
};

export type BulkRoutingApplyResult = {
  batch_id: string;
  points_created: number;
  points_reused: number;
  coverage_upserted: number;
  coverage_removed: number;
  sellers: string[];
  coverage_mode: PickupCoverageMode;
};

/** Pickup coverage/routing rows (optionally seller-scoped) from the pickup register. */
export async function fetchPickupCoverage(
  input: { sellerId?: string | null } = {},
  actorId?: string | null,
  requesterSellerId?: string | null,
): Promise<PickupCoverageResult> {
  const response = await experienceAdminFetch("/v1/internal/pickup/coverage", {
    method: "GET",
    actorId: actorId ?? undefined,
    sellerId: requesterSellerId ?? undefined,
    query: input.sellerId
      ? new URLSearchParams({ seller_id: input.sellerId }).toString()
      : undefined,
  });
  if (response.status !== 200) {
    throw pickupServiceError(
      502,
      typeof response.body.message === "string"
        ? response.body.message
        : "The pickup routing register is unavailable.",
    );
  }
  const rows = Array.isArray(response.body.rows)
    ? (response.body.rows as PickupCoverageRowRecord[]).filter(
        (row) => row && typeof row.id === "string",
      )
    : [];
  return {
    coverage_mode: coverageModeValue(response.body.coverage_mode),
    rows,
  };
}

export async function fetchAllPickupCoverage(
  actorId?: string | null,
): Promise<PickupCoverageRowRecord[]> {
  const result = await fetchPickupCoverage({}, actorId);
  return result.rows;
}

/** Operator rollback of a committed routing batch (restores its coverage snapshot). */
export async function rollbackPickupRoutingBatch(
  batchId: string,
  actorId?: string | null,
): Promise<{ batch_id: string; status: string }> {
  const response = await experienceAdminFetch(
    "/v1/internal/pickup/coverage/rollback",
    {
      method: "POST",
      actorId: actorId ?? undefined,
      body: { batch_id: batchId },
    },
  );
  if (response.status !== 200) {
    const message =
      typeof response.body.message === "string"
        ? response.body.message
        : "Pickup routing batch could not be rolled back.";
    throw pickupServiceError(
      response.status === 409 || response.status === 404 ? 409 : 502,
      message,
    );
  }
  const batch = (response.body.batch ?? {}) as Record<string, unknown>;
  return {
    batch_id: String(batch.id ?? batchId),
    status: String(batch.status ?? "rolled_back"),
  };
}

/** Transactional pincode-routing apply (points reuse/create + coverage upsert + batch). */
export async function bulkUpsertPickupRouting(
  input: BulkRoutingApplyInput,
  actorId?: string | null,
): Promise<BulkRoutingApplyResult> {
  const response = await experienceAdminFetch(
    "/v1/internal/pickup/coverage/bulk",
    {
      method: "POST",
      actorId: actorId ?? undefined,
      body: input,
    },
  );
  if (response.status !== 200 && response.status !== 201) {
    const message =
      typeof response.body.message === "string"
        ? response.body.message
        : "Pickup routing could not be applied.";
    if (
      response.status === 400 ||
      response.status === 409 ||
      response.status === 422
    ) {
      throw pickupServiceError(422, message);
    }
    throw pickupServiceError(502, message);
  }
  return {
    batch_id: String(response.body.batch_id ?? ""),
    points_created: Number(response.body.points_created ?? 0),
    points_reused: Number(response.body.points_reused ?? 0),
    coverage_upserted: Number(response.body.coverage_upserted ?? 0),
    coverage_removed: Number(response.body.coverage_removed ?? 0),
    sellers: Array.isArray(response.body.sellers)
      ? (response.body.sellers as string[])
      : [],
    coverage_mode: coverageModeValue(response.body.coverage_mode),
  };
}

export { PENDING_PICKUP_POINT };
