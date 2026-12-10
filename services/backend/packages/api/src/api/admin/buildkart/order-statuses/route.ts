import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import { experienceAdminFetch } from "../../../../lib/experience-admin";
import type { AdminOrderStatusListResponse } from "./types";

export async function GET(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse<AdminOrderStatusListResponse>,
): Promise<void> {
  const query = new URL(req.url ?? "", "http://localhost").searchParams.toString();
  const result = await experienceAdminFetch(
    `/v1/admin/order-statuses${query ? `?${query}` : ""}`,
    {
      actorId: req.auth_context?.actor_id,
    },
  );
  res
    .status(result.status)
    .json(result.body as unknown as AdminOrderStatusListResponse);
}
