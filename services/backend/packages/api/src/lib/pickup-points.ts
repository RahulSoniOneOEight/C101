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
): Promise<PickupPointsResult> {
  const response = await experienceAdminFetch("/v1/internal/pickup/points", {
    method: "GET",
    actorId: actorId ?? undefined,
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

export { PENDING_PICKUP_POINT };
