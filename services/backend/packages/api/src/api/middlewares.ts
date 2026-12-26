import { validateAndTransformBody, validateAndTransformQuery } from "@medusajs/framework";
import {
  errorHandler as defaultErrorHandler,
  type MedusaErrorHandlerFunction,
  type MedusaNextFunction,
  type MedusaRequest,
  type MedusaResponse,
} from "@medusajs/framework/http";
import { PolicyOperation } from "@medusajs/framework/utils";
import { defineMiddlewares } from "@medusajs/medusa";
import { AdminGetSettlementStatementsParams } from "./admin/buildkart/settlement-statements/validators";
import {
  AdminGetCmsContent,
  AdminMutateCmsContent,
  AdminPreviewCmsContent,
} from "./admin/buildkart/content/validators";
import { ManualReturnStatus } from "./admin/buildkart/returns/[id]/status/validators";
import { ReturnInspection } from "./admin/buildkart/returns/[id]/inspection/validators";
import { RecordRefundSimulation } from "./admin/buildkart/returns/[id]/refund-simulation/validators";
import { ManualShipmentStatus } from "./admin/buildkart/shipments/[id]/status/validators";
import {
  categoryCreateGuard,
  categoryDeleteGuard,
  categoryUpdateGuard,
} from "../lib/category-write-middleware";
import { isCartLineVariantUnavailableError } from "../lib/product-studio-guard";

const routes = [
  {
    // Product images arrive as base64 JSON. The default body limit is far too
    // small for a normal photo, so allow the documented 5 MB image ceiling plus
    // base64 overhead on this one route.
    method: ["POST"],
    matcher: "/admin/buildkart/product-images",
    bodyParser: { sizeLimit: "12mb" },
  },
  {
    // Short per-SKU videos are MP4 up to 15 MB; base64 JSON needs ~25 MB of body headroom.
    method: ["POST"],
    matcher: "/admin/buildkart/product-video",
    bodyParser: { sizeLimit: "25mb" },
  },
  {
    // A 100-row import is a few hundred KB of CSV-derived JSON.
    method: ["POST"],
    matcher: "/admin/buildkart/product-import",
    bodyParser: { sizeLimit: "12mb" },
  },
  {
    method: ["POST"],
    matcher: "/admin/buildkart/product-image-update",
    bodyParser: { sizeLimit: "12mb" },
  },
  {
    method: ["POST"],
    matcher: "/admin/buildkart/shipments/:id/status",
    middlewares: [validateAndTransformBody(ManualShipmentStatus)],
  },
  {
    method: ["POST"],
    matcher: "/vendor/buildkart/shipments/:id/status",
    middlewares: [validateAndTransformBody(ManualShipmentStatus)],
  },
  {
    method: ["POST"],
    matcher: "/admin/buildkart/returns/:id/status",
    middlewares: [validateAndTransformBody(ManualReturnStatus)],
  },
  {
    method: ["POST"],
    matcher: "/vendor/buildkart/returns/:id/status",
    middlewares: [validateAndTransformBody(ManualReturnStatus)],
  },
  {
    method: ["POST"],
    matcher: "/admin/buildkart/returns/:id/inspection",
    middlewares: [validateAndTransformBody(ReturnInspection)],
  },
  {
    method: ["POST"],
    matcher: "/vendor/buildkart/returns/:id/inspection",
    middlewares: [validateAndTransformBody(ReturnInspection)],
  },
  {
    method: ["POST"],
    matcher: "/admin/buildkart/returns/:id/refund-simulation",
    middlewares: [validateAndTransformBody(RecordRefundSimulation)],
  },
  {
    method: ["GET"],
    matcher: "/admin/buildkart/content",
    middlewares: [
      validateAndTransformQuery(AdminGetCmsContent, {
        defaults: [],
        isList: true,
      }),
    ],
    policies: [
      {
        resource: "promotion",
        operation: PolicyOperation.read,
      },
    ],
  },
  {
    method: ["POST"],
    matcher: "/admin/buildkart/content",
    middlewares: [validateAndTransformBody(AdminMutateCmsContent)],
    policies: [
      {
        resource: "promotion",
        operation: PolicyOperation.update,
      },
    ],
  },
  {
    method: ["POST"],
    matcher: "/admin/buildkart/content/preview",
    middlewares: [validateAndTransformBody(AdminPreviewCmsContent)],
    policies: [
      {
        resource: "promotion",
        operation: PolicyOperation.read,
      },
    ],
  },
  {
    method: ["GET"],
    matcher: "/admin/buildkart/categories",
    policies: [
      {
        resource: "promotion",
        operation: PolicyOperation.read,
      },
    ],
  },
  {
    // Full two-level tree for the catalogue screens (roots + direct children + status).
    method: ["GET"],
    matcher: "/admin/buildkart/categories/tree",
    policies: [
      {
        resource: "product_category",
        operation: PolicyOperation.read,
      },
    ],
  },
  {
    // Append-only change history shown on the category detail page.
    method: ["GET"],
    matcher: "/admin/buildkart/categories/audit",
    policies: [
      {
        resource: "product_category",
        operation: PolicyOperation.read,
      },
    ],
  },
  {
    // Atomic ranking/hierarchy save for the organizer (validates the whole tree first).
    method: ["POST"],
    matcher: "/admin/buildkart/categories/reorder",
    policies: [
      {
        resource: "product_category",
        operation: PolicyOperation.update,
      },
    ],
  },
  {
    // Shared category rules on the core create route: validation, two-level hierarchy,
    // duplicate name/handle guard, authoritative append rank and audit history.
    method: ["POST"],
    matcher: "/admin/product-categories",
    policies: [
      {
        resource: "product_category",
        operation: PolicyOperation.create,
      },
    ],
    middlewares: [categoryCreateGuard],
  },
  {
    // Shared category rules on the core update route (edit, move and rank changes).
    method: ["POST"],
    matcher: "/admin/product-categories/:id",
    policies: [
      {
        resource: "product_category",
        operation: PolicyOperation.update,
      },
    ],
    middlewares: [categoryUpdateGuard],
  },
  {
    // Do not delete a parent while it still has subcategories; record deletions.
    method: ["DELETE"],
    matcher: "/admin/product-categories/:id",
    policies: [
      {
        resource: "product_category",
        operation: PolicyOperation.delete,
      },
    ],
    middlewares: [categoryDeleteGuard],
  },
  {
    method: ["GET"],
    matcher: "/admin/buildkart/settlement-statements",
    middlewares: [
      validateAndTransformQuery(AdminGetSettlementStatementsParams, {
        defaults: [],
        isList: true,
      }),
    ],
    policies: [
      {
        resource: "commission_line",
        operation: PolicyOperation.read,
      },
    ],
  },
  {
    method: ["GET"],
    matcher: "/admin/buildkart/settlement-statements/:id",
    policies: [
      {
        resource: "commission_line",
        operation: PolicyOperation.read,
      },
    ],
  },
  {
    method: ["GET"],
    matcher: "/admin/buildkart/merchandising-presets",
    policies: [
      {
        resource: "promotion",
        operation: PolicyOperation.read,
      },
    ],
  },
  {
    method: ["GET"],
    matcher: "/admin/buildkart/merchandising-offers",
    policies: [
      {
        resource: "promotion",
        operation: PolicyOperation.read,
      },
    ],
  },
  {
    // The native vendor edit-price route writes an offer price ladder without
    // the BuildKart validation or activity event. Redirect that write path to
    // the canonical /vendor/buildkart/offers/:id/pricing facade.
    method: ["POST"],
    matcher: "/vendor/offers/:id",
    middlewares: [
      (
        req: MedusaRequest,
        res: MedusaResponse,
        next: MedusaNextFunction,
      ): void => {
        const body = req.body as { prices?: unknown } | undefined;
        if (Array.isArray(body?.prices)) {
          res.status(422).json({
            type: "pricing-facade-required",
            message:
              "Use the Seller pricing editor so the price ladder is validated and audited.",
          });
          return;
        }
        next();
      },
    ],
  },
  // Mercur 2.3 supports route policies at runtime. The app still carries the older
  // Medusa middleware declaration, so keep this compatibility cast local.
];

// A variant can be removed while a buyer is adding it to a cart. The database trigger rejects
// the late cart-line insert; translate that specific error into an actionable 409 instead of the
// framework's generic 500, and leave every other error on Medusa's default handler.
const cartLineVariantUnavailableHandler: MedusaErrorHandlerFunction = (
  error,
  req,
  res,
  next,
) => {
  if (isCartLineVariantUnavailableError(error)) {
    res.status(409).json({
      type: "conflict",
      code: "variant_unavailable",
      message:
        "This variant is no longer available. Refresh the page and choose another product.",
    });
    return;
  }
  return defaultErrorHandler()(error, req, res, next);
};

export default defineMiddlewares({
  routes: routes as never,
  errorHandler: cartLineVariantUnavailableHandler,
});
