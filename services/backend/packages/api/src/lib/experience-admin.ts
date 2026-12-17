import { MedusaError } from "@medusajs/framework/utils";

/**
 * Thin admin-console proxy to the Experience API, which owns shipments and returns.
 *
 * The Mercur admin session proves the operator; the staging service secret is only a
 * service-to-service credential. The Experience API still authenticates and audits the call.
 */
export function experienceAdminConfig(): { baseUrl: string; secret: string } {
  const environment = process.env.BUILDKART_ENVIRONMENT ?? "development";
  // The dashboard runs inside the private compose network. Prefer the operator service origin
  // (`http://experience-api:9020` in hosted staging); a public hostname may not resolve from the
  // container and would fail DNS even though the browser can reach it.
  const baseUrl =
    process.env.EXPERIENCE_OPERATOR_BASE_URL?.trim().replace(/\/$/, "") ??
    process.env.EXPERIENCE_API_URL?.trim().replace(/\/$/, "") ??
    (environment === "development" || environment === "integration"
      ? "http://localhost:9020"
      : undefined);
  if (!baseUrl) {
    throw new MedusaError(
      MedusaError.Types.UNEXPECTED_STATE,
      "EXPERIENCE_API_URL is required for the admin proxy.",
    );
  }

  if (environment === "production") {
    const productionSecret = process.env.EXPERIENCE_ADMIN_SERVICE_SECRET?.trim();
    if (
      !productionSecret ||
      productionSecret.length < 24 ||
      productionSecret === "buildkart-staging-dummy-admin-service-secret"
    ) {
      throw new MedusaError(
        MedusaError.Types.UNEXPECTED_STATE,
        "Production admin proxy requires a unique EXPERIENCE_ADMIN_SERVICE_SECRET.",
      );
    }
    return { baseUrl, secret: productionSecret };
  }

  // Staging uses the same dummy service secret as the Experience API.
  const secret =
    process.env.EXPERIENCE_ADMIN_SERVICE_SECRET?.trim() ||
    "buildkart-staging-dummy-admin-service-secret";
  if (secret.length < 24) {
    throw new MedusaError(
      MedusaError.Types.UNEXPECTED_STATE,
      "Experience API admin proxy is not configured.",
    );
  }
  return { baseUrl, secret };
}

export async function experienceAdminFetch(
  path: string,
  options: {
    method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
    actorId?: string | null;
    sellerId?: string | null;
    correlationId?: string | null;
    query?: string;
    body?: unknown;
  } = {},
): Promise<{ status: number; body: Record<string, unknown> }> {
  const { baseUrl, secret } = experienceAdminConfig();
  const response = await fetch(
    `${baseUrl}${path}${options.query ? `?${options.query}` : ""}`,
    {
      method: options.method ?? "GET",
      headers: {
        "content-type": "application/json",
        "x-buildkart-admin-service-secret": secret,
        "x-operator-user-id": options.actorId ?? "admin_console",
        ...(options.correlationId
          ? { "x-correlation-id": options.correlationId }
          : {}),
        ...(options.sellerId
          ? { "x-buildkart-seller-id": options.sellerId }
          : {}),
      },
      body:
        options.body === undefined ? undefined : JSON.stringify(options.body),
    },
  );
  let body: Record<string, unknown> = {};
  try {
    body = (await response.json()) as Record<string, unknown>;
  } catch {
    body = { message: "Experience API returned a non-JSON response." };
  }
  return { status: response.status, body };
}

/** Binary download from the Experience API (report exports). */
export async function experienceAdminDownload(
  path: string,
  options: { actorId?: string | null; query?: string } = {},
): Promise<{
  status: number;
  body: ArrayBuffer;
  contentType: string;
  contentDisposition: string | null;
}> {
  const { baseUrl, secret } = experienceAdminConfig();
  const response = await fetch(
    `${baseUrl}${path}${options.query ? `?${options.query}` : ""}`,
    {
      method: "GET",
      headers: {
        "x-buildkart-admin-service-secret": secret,
        "x-operator-user-id": options.actorId ?? "admin_console",
      },
    },
  );
  return {
    status: response.status,
    body: await response.arrayBuffer(),
    contentType:
      response.headers.get("content-type") ?? "application/octet-stream",
    contentDisposition: response.headers.get("content-disposition"),
  };
}
