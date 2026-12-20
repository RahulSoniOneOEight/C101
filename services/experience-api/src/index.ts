import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import type { ServerWebSocket } from "bun";
import { loadConfig } from "./config.js";
import {
  MedusaStoreClient,
  COD_PAYMENT_PROVIDER_ID,
  RAZORPAY_PAYMENT_PROVIDER_ID,
  SIMULATED_PAYMENT_PROVIDER_ID,
  type StoreOffer,
  type StoreCart,
  type StoreAddress,
  type StorePaymentCollection,
  type StorePaymentSession,
  type StoreProduct,
  type StoreShippingOption,
} from "./medusa/store-client.js";
import { SimulatedPaymentAdapter } from "./payment/simulated-adapter.js";
import type { Money, SimulatorOutcome } from "./payment/types.js";
import { TrytonClient } from "./tryton/client.js";
import {
  listBankStatements,
  matchBankStatement,
  matchBankStatementLine,
  suggestBankStatementMatches,
  StatementLineMatchError,
  StatementNotDraftError,
  StatementNotFoundError,
} from "./tryton/bank-matching.js";
import { BankStatementParseError, importBankStatement } from "./tryton/bank-statement-import.js";
import { loadCodReconciliation } from "./tryton/reconciliation.js";
import { loadBankReconciliation } from "./tryton/bank-reconciliation.js";
import { loadFinancialReports } from "./tryton/financial-reports.js";
import { loadStockValuation } from "./tryton/stock-valuation.js";
import {
  exportFinancialReports,
  exportGstReturns,
  exportStockValuation,
} from "./tryton/report-exports.js";
import { buildCodStatementPdf } from "./tryton/cod-statement-pdf.js";
import { TrytonErp, type SupplierPaymentResult } from "./tryton/erp.js";
import {
  INDIA_COMPANY,
  TRADING_COMPANY,
  TrytonCompanies,
} from "./tryton/company-clients.js";
import pg from "pg";
import { TrytonPostingOutbox } from "./tryton/outbox.js";
import { TrytonPostingService, type JournalPosting } from "./tryton/posting.js";
import { enqueueCodSettlements } from "./tryton/settlements.js";
import {
  adjustmentPosting,
  prepaidSalePosting,
  refundPosting,
  sellerPayoutPosting,
} from "./tryton/posting-maps.js";
import {
  CorrelationStore,
  type CorrelationRecord,
} from "./store/correlation-store.js";
import { GuestCheckoutStore } from "./store/guest-checkout-store.js";
import { CodStore, currentPeriod, type CodOrderDue } from "./store/cod-store.js";
import {
  PickupStore,
  type BulkRoutingEntry,
  type PickupPoint,
  type PickupResolution,
} from "./store/pickup-store.js";
import { PickupOrderStore, type PickupOrder, type PickupOrderSeed } from "./store/pickup-order-store.js";
import { FinanceConfigStore } from "./store/finance-config-store.js";
import { DEFAULT_TCS_RATE_BPS, formatRatePercent, indiaDate } from "./finance/tax-config.js";
import { buildJournalPosting } from "./finance/journal-entry.js";
import {
  parseReceiptApprovalThreshold,
  receiptRequiresApproval,
} from "./finance/cod-approvals.js";
import {
  buildOpeningJournalPayload,
  parseOpeningStockCsv,
  parseOpeningTrialBalanceCsv,
} from "./finance/opening-balances.js";
import {
  buildAgeingReport,
  parseTrytonDate,
  parseTrytonMinor,
  type AgeingSourceLine,
  type AgeingKind,
} from "./finance/ageing.js";
import {
  buildGstReturns,
  ordersFromOrderGroups,
  resolveStateCode,
  type GstOrderGroupInput,
  type GstProductInfo,
  type GstReturnsReport,
} from "./finance/gst-returns.js";
import {
  buildAccountLedger,
  buildVoucherDetail,
  type LedgerLineInput,
  type VoucherLineInput,
} from "./finance/ledger.js";
import {
  applyQueueAction,
  buildEinvoicePayload,
  buildEwayPayload,
  buildManualGstDocument,
  DEFAULT_EWAY_THRESHOLD_MINOR,
  evaluateDocumentEligibility,
  sellerProfileFromEnv,
  validateSellerProfile,
  type QueueDocType,
  type QueueStatus,
  type SellerProfile,
} from "./finance/e-invoice.js";
import { EinvoiceStore } from "./store/e-invoice-store.js";
import { GrnStore } from "./store/grn-store.js";
import { buildGrnPlan, buildThreeWayMatch } from "./finance/grn.js";
import {
  awardQuote,
  compareQuotes,
  validateQuoteInput,
  validateRfqInput,
  type RfqQuoteView,
} from "./finance/rfq.js";
import { RfqStore, type RfqStatus } from "./store/rfq-store.js";
import {
  buildScheduleBoard,
  planPaymentRun,
  resolveDueDate,
  validIsoDate,
  validateAdvanceApplication,
  validatePaymentAgainstBill,
  validatePaymentRunInput,
  validateVendorPaymentInput,
  type ScheduleBillInput,
} from "./finance/vendor-payments.js";
import {
  VendorPaymentStore,
  type VendorPaymentRecord,
} from "./store/vendor-payment-store.js";
import {
  buildLowStockReport,
  canCancelTransfer,
  canDispatchTransfer,
  canReceiveTransfer,
  validateReorderLevelInput,
  validateStockTransferInput,
  validateTransferDispatch,
  type ReorderPolicyRow,
} from "./finance/inventory.js";
import { InventoryStore } from "./store/inventory-store.js";
import {
  allocateLandedCost,
  batchExpiryStatus,
  buildCycleVariance,
  parseSkuBarcode,
  validateBatchInput,
  validateCycleCountInput,
  validateLandedCostInput,
} from "./finance/inventory-depth.js";
import {
  InventoryDepthStore,
  type CycleLineRecord,
} from "./store/inventory-depth-store.js";
import {
  buildPurchaseRegister,
  buildVendorScorecard,
  type GrnAnalyticsInput,
  type PurchaseBillAnalytics,
  type PurchaseOrderAnalytics,
  type VendorPaymentAnalyticsInput,
} from "./finance/purchase-analytics.js";
import {
  buildPartyStatement,
  classifyReference,
  type PartyStatementLineInput,
} from "./finance/party-statement.js";
import { buildCreditDebitNotePosting } from "./finance/credit-debit-note.js";
import { validateAttachmentInput, validateVoucherDecision } from "./finance/voucher-workflow.js";
import {
  FinanceVoucherStore,
  type VoucherKind,
  type VoucherStatus,
} from "./store/finance-voucher-store.js";
import {
  generatePickupOtp,
  hashPickupOtp,
  maskBuyerEmail,
  pickupActionProblem,
  verifyPickupOtp,
  PICKUP_OTP_TTL_MS,
  PICKUP_OTP_MAX_ATTEMPTS,
} from "./pickup/lifecycle.js";
import { buildPickupReadyEmail } from "./email/pickup-ready.js";
import { buildPickupImport } from "./pickup/importer.js";
import {
  decidePinnedPickup,
  type PinnedPickupDecision,
} from "./pickup/pin-resolution.js";
import {
  checkPickupReadiness,
  PENDING_PICKUP_POINT,
  type FulfilmentCheckSeller,
} from "./pickup/readiness.js";
import {
  evaluateCartFulfilment,
  FULFILMENT_REASON_MESSAGES,
  pinnedReasonToFulfilmentReason,
  type CartFulfilmentDeps,
  type CartFulfilmentEvaluation,
  type FulfilmentReason,
} from "./catalogue/fulfilment-evaluator.js";
import {
  parseProductFulfilmentMetadata,
  publicProductFulfilment,
  sanitizePublicProductMetadata,
  validatePickupAddress,
  type ProductFulfilmentMode,
} from "./catalogue/product-fulfilment.js";
import {
  pickupCoverageCsvTemplate,
  pickupPointsCsvTemplate,
} from "./pickup/csv.js";
import { CustomerIdentityStore } from "./auth/customer-identity.js";
import { RealmSessionStore } from "./auth/realm-session.js";
import { AuthRateLimiter } from "./auth/rate-limit.js";
import { AccessJwtVerifier } from "./auth/ops-access-jwt.js";
import { OpsGate, OPS_SESSION_COOKIE, readCookie } from "./auth/ops-gate.js";
import { OpsSessionStore } from "./auth/ops-session.js";
import {
  OpsTrustedDeviceStore,
  OPS_DEVICE_COOKIE,
  OPS_DEVICE_TTL_SECONDS,
  rememberDeviceRequested,
  trustedDeviceBindingMatches,
} from "./auth/ops-devices.js";
import { CloudflareAccessGroupSync } from "./auth/ops-cloudflare-sync.js";
import { MedusaAdminInvites } from "./auth/medusa-invites.js";
import { MedusaSso } from "./auth/medusa-sso.js";
import { OpsOffboard } from "./auth/ops-offboard.js";
import { decodeOpsEncryptionKey, nearDuplicateWarning, OpsStaffStore, type OpsStaff, type OpsStaffRole } from "./auth/ops-staff.js";
import { needsSecondApproval, superadminChangeError } from "./auth/ops-staff-policy.js";
import {
  issueFormToken,
  opsEnrollPage,
  opsLoginPage,
  opsNoticePage,
  opsRecoveryPage,
  opsStaffAuditPage,
  opsStaffPage,
  verifyFormToken,
} from "./auth/ops-pages.js";
import {
  generateRecoveryCodes,
  generateTotpSecret,
  otpauthUri,
  verifyTotp,
} from "./auth/ops-totp.js";
import {
  normalizeIndianMobile,
  parseGuestCheckoutBody,
  parseGuestQuoteBody,
} from "./guest/guest-checkout.js";
import { EventStore } from "./store/event-store.js";
import { ReservationStore } from "./store/reservation-store.js";
import { InventoryRequestStore } from "./store/inventory-request-store.js";
import { NotificationStore } from "./store/notification-store.js";
import { PrivilegedAuditStore } from "./store/privileged-audit-store.js";
import { PilotAccessStore } from "./store/pilot-access-store.js";
import { NatsPublisher, eventSubject } from "./events/nats-publisher.js";
import { appContent, resolveContent, type AppLocale } from "./content/app-content.js";
import { CmsContentAdapter, buildBannerPreview } from "./content/cms-adapter.js";
import {
  DEFAULT_JOB_PROMPTS,
  JobPromptStore,
  validateJobPrompts,
  type JobPromptCategory,
} from "./content/job-prompts.js";
import {
  composeOffers,
  composeVariantPrices,
  type B2bPricingSnapshot,
  type ComposeOptions,
} from "./commerce/offer-composition.js";
import { attachVariantMedia } from "./commerce/variant-media.js";
import { cartAllowsCod, resolveCartCodLines } from "./commerce/cod-eligibility.js";
import {
  composeStorefrontCategories,
  resolveSeedBanners,
  type ComposedCategory,
} from "./content/presentation.js";
import { resolveSectionProducts } from "./content/section-products.js";
import type { StorefrontChannel } from "./content/storefront-layout.js";
import { verifyCmsWebhook } from "./content/cms-webhook.js";
import { CmsContentStore } from "./store/cms-content-store.js";
import { CollectionNotFoundError, CollectionResolver } from "./collections/resolver.js";
import { collections as collectionRegistry } from "./collections/registry.js";
import {
  loadPilotUsers,
  PilotUserDirectory,
  type PilotUser,
} from "./auth/pilot-users.js";
import { PilotAuthStore } from "./auth/dummy-otp.js";
import { EmailAuthStore } from "./auth/email-auth.js";
import { ResendEmailSender, type EmailMessage } from "./email/sender.js";
import { buildOpsInviteEmail } from "./email/ops-invite.js";
import {
  hasAnyRole,
  loadPilotAuthorizations,
  PILOT_ROLES,
  type PilotAuthorization,
  type PilotRole,
} from "./auth/pilot-authorization.js";
import { checkServiceability } from "./logistics/simulated-logistics.js";
import {
  ShipmentStore,
  SHIPMENT_STATUSES,
  SELLER_SHIPMENT_TRANSITIONS,
  sellerAllowedShipmentTransitions,
  type ShipmentRecord,
  type ShipmentStatus,
} from "./logistics/shipment-store.js";
import { SimulatedLogisticsProvider } from "./logistics/provider.js";
import {
  ReturnStore,
  SELLER_RETURN_TRANSITIONS,
  type ReturnCase,
  type ReturnCondition,
  type ReturnDisposition,
  type ReturnStatus,
} from "./store/return-store.js";
import {
  EVIDENCE_MAX_BYTES,
  LocalEvidenceStore,
  isEvidenceContentType,
} from "./evidence/evidence-store.js";
import { evidenceUrl, verifyEvidenceSignature } from "./evidence/evidence-url.js";
import {
  BoughtTogetherStore,
  BoughtTogetherError,
  type BoughtTogetherChannel,
  type BoughtTogetherPair,
  type BoughtTogetherStatus,
} from "./store/bought-together-store.js";
import {
  RETURN_POLICY,
  computeReturnEligibility,
  orderLineSnapshots,
} from "./returns/eligibility.js";
import { itemSubtotalMinor } from "./commerce/cart-totals.js";
import {
  csvSet,
  matchesOrderView,
  orderDisplayForRef,
  projectOrderStatus,
  type OrderStatusProjection,
} from "./orders/order-status-projection.js";
import { medusaToMinor, medusaToMinorOr } from "./commerce/money.js";
import {
  imageQualityScore,
  orderByImageQuality,
} from "./catalogue/image-quality-order.js";
import {
  buildRelatedDeals,
  type RelatedDealCandidate,
} from "./catalogue/related-deals.js";

const config = loadConfig(process.env);
const payment = new SimulatedPaymentAdapter();
const medusa = new MedusaStoreClient(config);
// One Tryton login per company. Dedicated service users keep the rule-domain
// cache scoped to a single company instead of switching with the request.
const trytonCompanies = new TrytonCompanies(config);
const tryton = trytonCompanies.india;
const erp = trytonCompanies.erpFor(INDIA_COMPANY);
const tradingErp = trytonCompanies.erpFor(TRADING_COMPANY);
// Pre-resolve Tryton company/UoM/locations so concurrent reserves don't race setup.
erp.warmup().catch((e) => console.warn("[experience-api] Tryton warmup skipped:", (e as Error).message));
if (trytonCompanies.isolated) {
  tradingErp
    .warmup()
    .catch((e) =>
      console.warn("[experience-api] Trading Tryton warmup skipped:", (e as Error).message),
    );
} else {
  console.warn(
    "[experience-api] TRYTON_INDIA_USERNAME/PASSWORD and TRYTON_TRADING_USERNAME/PASSWORD are not both set; company cache isolation is incomplete.",
  );
}
const trytonPostingEnabled = process.env.TRYTON_POSTING_ENABLED === "1";
const trytonPostingPool = trytonPostingEnabled
  ? new pg.Pool({ connectionString: config.experienceDatabaseUrl, max: 3 })
  : null;
// Route each outbox posting to the client scoped to its company (India vs Trading service user).
const indiaPostingService = new TrytonPostingService(tryton);
const tradingPostingService = new TrytonPostingService(trytonCompanies.trading);
const routedPostingService = {
  postJournal: (posting: JournalPosting) =>
    posting.company.trim().toLowerCase() === TRADING_COMPANY.toLowerCase()
      ? tradingPostingService.postJournal(posting)
      : indiaPostingService.postJournal(posting),
};
const trytonOutbox = trytonPostingPool
  ? new TrytonPostingOutbox(trytonPostingPool, routedPostingService)
  : null;
if (trytonOutbox) {
  trytonOutbox.ensureSchema().catch((e) =>
    console.warn("[experience-api] Tryton outbox schema skipped:", (e as Error).message),
  );
}
const correlation = new CorrelationStore(config.experienceDatabaseUrl);
const guestCheckout = new GuestCheckoutStore(config.experienceDatabaseUrl);
const codStore = new CodStore(config.experienceDatabaseUrl);
const pickupStore = new PickupStore(config.experienceDatabaseUrl);
const pickupOrderStore = new PickupOrderStore(config.experienceDatabaseUrl);
const financeConfigStore = new FinanceConfigStore(config.experienceDatabaseUrl);
const einvoiceStore = new EinvoiceStore(config.experienceDatabaseUrl);
const grnStore = new GrnStore(config.experienceDatabaseUrl);
const rfqStore = new RfqStore(config.experienceDatabaseUrl);
const vendorPaymentStore = new VendorPaymentStore(config.experienceDatabaseUrl);
const inventoryStore = new InventoryStore(config.experienceDatabaseUrl);
const inventoryDepthStore = new InventoryDepthStore(config.experienceDatabaseUrl);
const financeVoucherStore = new FinanceVoucherStore(config.experienceDatabaseUrl);
const events = new EventStore(config.experienceDatabaseUrl);
const reservations = new ReservationStore(config.experienceDatabaseUrl);
const inventoryRequests = new InventoryRequestStore(config.experienceDatabaseUrl);
const notifications = new NotificationStore(config.experienceDatabaseUrl);
const shipmentStore = new ShipmentStore(config.experienceDatabaseUrl);
const logistics = new SimulatedLogisticsProvider(shipmentStore);
const returns = new ReturnStore(config.experienceDatabaseUrl);
const evidenceStore = new LocalEvidenceStore(config.evidenceDir);
const evidenceUrlFor = (evidenceId: string) =>
  evidenceUrl(config.publicApiBaseUrl, config.evidenceSigningSecret, evidenceId);
const withEvidenceUrls = (record: ReturnCase) => ({
  ...record,
  evidence: record.evidence.map((item) => ({ ...item, url: evidenceUrlFor(item.id) })),
});
const boughtTogether = new BoughtTogetherStore(config.experienceDatabaseUrl);
const privilegedAudit = new PrivilegedAuditStore(config.experienceDatabaseUrl);
const cmsContentStore = new CmsContentStore(config.experienceDatabaseUrl);
const jobPrompts = new JobPromptStore(config.experienceDatabaseUrl);
const cmsContent = new CmsContentAdapter(
  {
    baseUrl: config.cmsBaseUrl,
    apiToken: config.cmsApiToken,
    cacheTtlSeconds: config.cmsCacheTtlSeconds,
  },
  cmsContentStore,
);
const nats = new NatsPublisher(config.natsUrl, {
  user: config.natsUser,
  password: config.natsPassword,
});
const pilotDirectory = new PilotUserDirectory(
  config.identityMode === "pilot"
    ? loadPilotUsers(config.pilotUsersJson, config.pilotExpectedUserCount)
    : [],
);
const pilotAuthorizations = config.identityMode === "pilot"
  ? loadPilotAuthorizations(
      config.pilotRoleAssignmentsJson,
      pilotDirectory.users,
      config.pilotExpectedUserCount !== undefined,
    )
  : new Map<string, PilotAuthorization>();
const customerIdentity = config.identityMode === "directory"
  ? new CustomerIdentityStore(config.experienceDatabaseUrl)
  : null;
const customerSessions = new RealmSessionStore(
  config.redisUrl,
  "bazarbee:customer-auth:v1",
  config.customerSessionTtlSeconds,
);
const authRateLimiter = new AuthRateLimiter(config.redisUrl);
const opsContext = (() => {
  if (config.opsTotpGate === "off") return null;
  const masterKey = decodeOpsEncryptionKey(config.opsTotpEncryptionKey as string);
  const staff = new OpsStaffStore(config.experienceDatabaseUrl, masterKey);
  const sessions = new OpsSessionStore(
    config.redisUrl,
    "bazarbee:ops-realm:v1",
    config.opsSessionTtlSeconds,
  );
  const devices = new OpsTrustedDeviceStore(config.experienceDatabaseUrl);
  const verifier = new AccessJwtVerifier({
    teamDomain: config.opsAccessTeamDomain,
    audience: config.opsAccessAudience as string,
  });
  const gate = new OpsGate({ mode: config.opsTotpGate, staff, sessions, verifier });
  const formKey = createHmac("sha256", masterKey).update("ops-form-csrf-v1").digest();
  const groupSync = config.cloudflareAccessSyncEnabled
    ? new CloudflareAccessGroupSync({
        accountId: config.cloudflareAccountId as string,
        apiToken: config.cloudflareAccessApiToken as string,
        staffGroupId: config.cloudflareAccessStaffGroupId as string,
        erpGroupId: config.cloudflareAccessErpGroupId as string,
      })
    : null;
  const medusaInvites = config.medusaInviteAutomationEnabled
    ? new MedusaAdminInvites({
        baseUrl: config.medusaBaseUrl,
        email: config.medusaAdminEmail as string,
        password: config.medusaAdminPassword as string,
        adminBaseUrl: config.publicOpsBaseUrl,
      })
    : null;
  if (medusaInvites) console.info("[ops-invite] Mercur invite automation enabled");
  const medusaSso =
    config.commerceDatabaseUrl && config.medusaCookieSecret
      ? new MedusaSso({
          commerceDatabaseUrl: config.commerceDatabaseUrl,
          redisUrl: config.redisUrl,
          cookieSecret: config.medusaCookieSecret,
        })
      : null;
  if (medusaSso) console.info("[ops-sso] passwordless console entry enabled");
  const offboard = config.commerceDatabaseUrl
    ? new OpsOffboard({
        staff,
        groupSync,
        invites: medusaInvites,
        commerceDatabaseUrl: config.commerceDatabaseUrl,
        redisUrl: config.redisUrl,
      })
    : null;
  return { staff, sessions, devices, verifier, gate, formKey, groupSync, medusaInvites, medusaSso, offboard };
})();

if (opsContext?.groupSync) {
  const sync = opsContext.groupSync;
  const reconcile = async () => {
    try {
      const staff = await opsContext.staff.list();
      const result = await sync.reconcile(
        staff.map((person) => ({
          email: person.email,
          roles: person.roles,
          status: person.status,
        })),
      );
      if (!result.ok) {
        console.error("[ops-sync] reconciliation failed:", result.errors.join("; "));
      }
    } catch (error) {
      console.error("[ops-sync] reconciliation crashed:", (error as Error).message);
    }
  };
  const boot = setTimeout(reconcile, 15_000) as unknown as { unref?: () => void };
  boot.unref?.();
  const timer = setInterval(reconcile, 5 * 60 * 1000) as unknown as { unref?: () => void };
  timer.unref?.();
}
const pilotAccess = new PilotAccessStore(config.experienceDatabaseUrl);
const pilotAuth = new PilotAuthStore(
  config.redisUrl,
  config.pilotOtpCode,
  config.pilotChallengeTtlSeconds,
  config.pilotSessionTtlSeconds,
);
const emailAuth = new EmailAuthStore(
  config.redisUrl,
  config.emailCodeTtlSeconds,
  config.emailMagicTtlSeconds,
  5,
  config.emailCooldownSeconds,
  config.identityMode === "directory"
    ? "bazarbee:customer-email-auth:v1"
    : "buildkart:email-auth:v1",
);
const emailSender = config.resendApiKey
  ? new ResendEmailSender(config.resendApiKey, config.emailFrom)
  : null;

// Outbox → NATS drain: publish unpublished cross-system domain events, then mark them published.
async function drainOutbox(): Promise<void> {
  if (!nats.connected) return;
  const unpublished = await events.listUnpublished(100);
  for (const e of unpublished) {
    try {
      await nats.publish(eventSubject(e.event_type), {
        id: e.id,
        event_type: e.event_type,
        aggregate_type: e.aggregate_type,
        aggregate_id: e.aggregate_id,
        correlation_id: e.correlation_id,
        payload: e.payload,
        occurred_at: e.occurred_at,
      });
      await events.markPublished(e.id);
    } catch (err) {
      console.warn("[experience-api] NATS publish failed:", (err as Error).message);
    }
  }
}

// Reservation TTL (CHG-017 `reservation_ttl_minutes_proposed: 15`; overridable for tests).
const RESERVATION_TTL_MS = Number(process.env.RESERVATION_TTL_MS ?? 15 * 60 * 1000);

// Read-model offer cache (browse only). Never caches cart/order/reservation decisions.
const OFFER_CACHE_TTL_MS = Number(process.env.OFFER_CACHE_TTL_MS ?? 30000);
const offerCache = new Map<string, { offers: StoreOffer[]; expiresAt: number }>();
const offerCacheKey = (productIds: string[], context: string) =>
  `${[...productIds].sort().join("|")}|${context}`;

// Operational counters (exposed on /metrics). Browse cache only; never transactional.
let offerCacheHits = 0;
let offerCacheMisses = 0;

// Process CPU sampling for the operational metrics endpoint.
let lastCpuUsage = process.cpuUsage();
let lastCpuAt = Date.now();
function processSnapshot(): { cpu_percent: number; rss_mb: number; heap_used_mb: number } {
  const now = Date.now();
  const usage = process.cpuUsage();
  const elapsedUs = Math.max(1, (now - lastCpuAt) * 1000);
  const cpuUs = usage.user - lastCpuUsage.user + (usage.system - lastCpuUsage.system);
  lastCpuUsage = usage;
  lastCpuAt = now;
  const mem = process.memoryUsage();
  return {
    cpu_percent: Number(((cpuUs / elapsedUs) * 100).toFixed(2)),
    rss_mb: Number((mem.rss / 1048576).toFixed(1)),
    heap_used_mb: Number((mem.heapUsed / 1048576).toFixed(1)),
  };
}

/** Read-model offer fetch with a short TTL cache. Never used for cart/order/reservation decisions. */
async function getOffersCached(
  productIds: string[],
  context: string,
  regionId: string = config.medusaRegionId,
  salesChannelId?: string,
): Promise<{ offers: StoreOffer[]; cacheHit: boolean }> {
  const key = `${offerCacheKey(productIds, context)}|${regionId}`;
  const cached = offerCache.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    offerCacheHits++;
    return { offers: cached.offers, cacheHit: true };
  }
  const offers = await medusa.listOffersByProducts(
    productIds,
    regionId,
    salesChannelId,
  );
  offerCache.set(key, { offers, expiresAt: Date.now() + OFFER_CACHE_TTL_MS });
  offerCacheMisses++;
  return { offers, cacheHit: false };
}
const collections = new CollectionResolver(medusa);

type CatalogueCountsPayload = {
  total: number;
  brand_count: number;
  categories: Record<string, number>;
};

/** Short-lived shared cache for the homepage category-count projection. */
let catalogueCountsCache: { at: number; payload: CatalogueCountsPayload } | null = null;
let catalogueCountsInFlight: Promise<CatalogueCountsPayload> | null = null;

/**
 * Product counts per category, with children rolled into their parents.
 *
 * Shared by /v1/catalogue/counts and by the content presentation, which hides
 * aisles that hold no product. The in-flight promise stops the homepage from
 * composing the same projection twice when both endpoints load together.
 */
/**
 * Live aisles with their product counts, for the job-prompt picker.
 *
 * Counts are the same rollup the storefront uses (a parent includes its children), so the number
 * the operator sees in the console is the number the shopper would land on.
 */
async function jobPromptCategories(): Promise<JobPromptCategory[]> {
  const [categoryList, counts] = await Promise.all([
    medusa.listProductCategories(),
    loadCatalogueCounts(),
  ]);
  return categoryList
    .filter(
      (category) =>
        !category.parent_category_id &&
        category.is_active !== false &&
        category.is_internal !== true,
    )
    .map((category) => ({
      handle: category.handle ?? "",
      name: category.name,
      count: counts.categories[category.id] ?? 0,
    }))
    .filter((category) => category.handle.length > 0);
}

async function loadCatalogueCounts(): Promise<CatalogueCountsPayload> {
  const now = Date.now();
  if (catalogueCountsCache && now - catalogueCountsCache.at < 60_000) {
    return catalogueCountsCache.payload;
  }
  if (catalogueCountsInFlight) return catalogueCountsInFlight;
  catalogueCountsInFlight = (async () => {
    const origin = `http://127.0.0.1:${process.env.PORT ?? "9020"}`;
    const all: Array<{
      categories?: Array<{ id: string }>;
      best_price?: { seller_name?: string } | null;
    }> = [];
    for (let offset = 0; offset < 5000; offset += 250) {
      const response = await fetch(
        `${origin}/v1/products?limit=250&offset=${offset}`,
      );
      if (!response.ok) break;
      const data = (await response.json()) as { products?: typeof all };
      const batch = data.products ?? [];
      all.push(...batch);
      if (batch.length < 250) break;
    }
    const counts: Record<string, number> = {};
    const brands = new Set<string>();
    for (const product of all) {
      for (const category of product.categories ?? []) {
        counts[category.id] = (counts[category.id] ?? 0) + 1;
      }
      const brand = product.best_price?.seller_name;
      if (brand) brands.add(brand);
    }

    // Roll child counts into their parents, matching the category pages.
    try {
      const tree = await medusa.listProductCategories(300);
      const parentOf = new Map(
        tree.map((category) => [category.id, category.parent_category_id ?? null]),
      );
      const direct = { ...counts };
      for (const [id, value] of Object.entries(direct)) {
        let parent = parentOf.get(id) ?? null;
        while (parent) {
          counts[parent] = (counts[parent] ?? 0) + value;
          parent = parentOf.get(parent) ?? null;
        }
      }
    } catch {
      // Counts still work without the rollup.
    }
    return { total: all.length, brand_count: brands.size, categories: counts };
  })();
  try {
    const payload = await catalogueCountsInFlight;
    catalogueCountsCache = { at: Date.now(), payload };
    return payload;
  } finally {
    catalogueCountsInFlight = null;
  }
}

/**
 * Category identity, cached for a minute.
 *
 * A storefront aisle is a parent category ("Lighting & Electrical") while every
 * product is filed under a leaf ("Wires"). Filtering by the parent id alone
 * therefore returned an empty aisle, and the app's category chips — which match
 * the composed product's category — could not see the ancestry either. Both
 * need the tree, so it is read once and shared.
 */
type CategoryTree = {
  at: number;
  parentOf: Map<string, string | null>;
  nameOf: Map<string, string>;
};
let categoryTreeCache: CategoryTree | null = null;

async function loadCategoryTree(): Promise<CategoryTree> {
  const now = Date.now();
  if (categoryTreeCache && now - categoryTreeCache.at < 60_000) {
    return categoryTreeCache;
  }
  const tree = await medusa.listProductCategories(300);
  const next: CategoryTree = {
    at: now,
    parentOf: new Map(tree.map((c) => [c.id, c.parent_category_id ?? null])),
    nameOf: new Map(tree.map((c) => [c.id, c.name])),
  };
  categoryTreeCache = next;
  return next;
}

/** Root-to-leaf category names for one category id. */
function categoryPathFor(tree: CategoryTree, categoryId: string | undefined): string[] {
  if (!categoryId) return [];
  const path: string[] = [];
  let cursor: string | null | undefined = categoryId;
  const seen = new Set<string>();
  while (cursor && !seen.has(cursor)) {
    seen.add(cursor);
    const name = tree.nameOf.get(cursor);
    if (name) path.unshift(name);
    cursor = tree.parentOf.get(cursor) ?? null;
  }
  return path;
}

/** A parent category id expands to itself plus every descendant. */
function withDescendants(tree: CategoryTree, ids: string[]): string[] {
  if (ids.length === 0) return ids;
  const children = new Map<string, string[]>();
  for (const [id, parent] of tree.parentOf) {
    if (!parent) continue;
    const list = children.get(parent) ?? [];
    list.push(id);
    children.set(parent, list);
  }
  const out = new Set<string>();
  const stack = [...ids];
  while (stack.length > 0) {
    const id = stack.pop();
    if (!id || out.has(id)) continue;
    out.add(id);
    for (const child of children.get(id) ?? []) stack.push(child);
  }
  return [...out];
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json",
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "authorization, content-type, idempotency-key, x-device-id, x-correlation-id",
      "access-control-allow-methods": "GET, POST, PATCH, OPTIONS",
    },
  });

const attachment = (file: {
  body: Uint8Array;
  contentType: string;
  filename: string;
}) =>
  new Response(file.body, {
    status: 200,
    headers: {
      "content-type": file.contentType,
      "content-disposition": `attachment; filename="${file.filename}"`,
      "cache-control": "no-store",
    },
  });

async function postOutboxEntry(
  outbox: TrytonPostingOutbox,
  posting: Parameters<TrytonPostingOutbox["enqueue"]>[0],
) {
  const queued = await outbox.enqueue(posting);
  await outbox.postPending(500);
  return (await outbox.get(posting.reference)) ?? queued;
}

const problem = (
  status: number,
  title: string,
  detail?: string,
  extensions?: Record<string, unknown>,
) => json({ type: "about:blank", title, status, detail, ...(extensions ?? {}) }, status);

function boughtTogetherFailure(error: unknown): Response {
  if (error instanceof BoughtTogetherError) {
    return problem(error.status, error.code, error.message);
  }
  console.warn("[experience-api] bought-together store failed:", (error as Error).message);
  return problem(500, "pair-store-error", "The pair store is unavailable.");
}

function correlationId(req: Request): string {
  return req.headers.get("x-correlation-id") ?? randomUUID();
}

function bearerToken(req: Request): string | null {
  const value = req.headers.get("authorization")?.trim();
  if (!value) return null;
  const match = value.match(/^Bearer\s+(.+)$/i);
  return match?.[1]?.trim() || null;
}

type AuthenticationResult = {
  user: PilotUser;
  token: string;
  authorization: PilotAuthorization;
} | { response: Response };

async function authenticate(req: Request): Promise<AuthenticationResult> {
  const token = bearerToken(req);
  if (!token) {
    return { response: problem(401, "authentication-required", "A bearer session is required.") };
  }
  try {
    if (config.identityMode === "directory") {
      const userId = await customerSessions.resolveSession(token);
      const identity = userId ? await customerIdentity!.get(userId) : null;
      if (!identity || identity.status !== "active") {
        return {
          response: problem(401, "invalid-session", "The session is invalid or expired."),
        };
      }
      return {
        user: {
          id: identity.id,
          email: identity.email,
          name: identity.name,
          ...(identity.phone ? { phone: identity.phone } : {}),
        },
        token,
        authorization: {
          userId: identity.id,
          roles: identity.roles as PilotAuthorization["roles"],
          ...(identity.businessAccountId
            ? { businessAccountId: identity.businessAccountId }
            : {}),
        },
      };
    }
    const userId = await pilotAuth.resolveSession(token);
    const user = userId ? pilotDirectory.get(userId) : undefined;
    let authorization = userId ? pilotAuthorizations.get(userId) : undefined;
    if (userId) {
      // A super-admin update is effective on the next request; if the override store is
      // unavailable the deployment assignment remains the safe fallback.
      const override = await pilotAccess.get(userId).catch(() => undefined);
      if (override) authorization = override;
    }
    if (!user || !authorization) {
      return { response: problem(401, "invalid-session", "The session is invalid or expired.") };
    }
    return { user, token, authorization };
  } catch (error) {
    console.warn("[experience-api] session lookup failed:", (error as Error).message);
    return { response: problem(503, "identity-store-unavailable", "Sessions are temporarily unavailable.") };
  }
}

function identityUser(identity: {
  id: string;
  email: string;
  name: string;
  phone: string | null;
}): PilotUser {
  return {
    id: identity.id,
    email: identity.email,
    name: identity.name,
    ...(identity.phone ? { phone: identity.phone } : {}),
  };
}

async function resolveEmailUser(email: string): Promise<PilotUser | null> {
  if (config.identityMode === "directory") {
    const identity = await customerIdentity!.findOrCreate(email);
    return identity ? identityUser(identity) : null;
  }
  return pilotDirectory.find(email) ?? null;
}

async function resolveSessionUser(userId: string): Promise<PilotUser | null> {
  if (config.identityMode === "directory") {
    const identity = await customerIdentity!.get(userId);
    return identity && identity.status === "active" ? identityUser(identity) : null;
  }
  return pilotDirectory.get(userId) ?? null;
}

async function issueUserSession(userId: string): Promise<{
  session_token: string;
  expires_in_seconds: number;
}> {
  if (config.identityMode === "directory") {
    await customerIdentity!.markLogin(userId);
    return customerSessions.issueSession(userId);
  }
  return pilotAuth.issueSession(userId);
}

function clientAddress(req: Request): string {
  const forwarded = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return (
    req.headers.get("cf-connecting-ip")?.trim() ||
    forwarded ||
    req.headers.get("x-real-ip")?.trim() ||
    "unknown"
  );
}

async function enforceAuthRateLimit(
  req: Request,
  bucket: string,
  options: { ipLimit?: number; deviceLimit?: number; windowSeconds?: number } = {},
): Promise<Response | null> {
  const windowSeconds = options.windowSeconds ?? 600;
  try {
    const ip = await authRateLimiter.hit(
      `${bucket}:ip`,
      clientAddress(req),
      options.ipLimit ?? 10,
      windowSeconds,
    );
    if (!ip.allowed) {
      return problem(429, "rate-limited", "Too many attempts. Try again later.", {
        retry_after_seconds: ip.retryAfterSeconds,
      });
    }
    const device = req.headers.get("x-device-id")?.trim();
    if (device) {
      const result = await authRateLimiter.hit(
        `${bucket}:device`,
        device.slice(0, 200),
        options.deviceLimit ?? 5,
        windowSeconds,
      );
      if (!result.allowed) {
        return problem(429, "rate-limited", "Too many attempts. Try again later.", {
          retry_after_seconds: result.retryAfterSeconds,
        });
      }
    }
    return null;
  } catch (error) {
    console.warn("[experience-api] auth rate limiter unavailable:", (error as Error).message);
    return problem(503, "rate-limit-unavailable", "Sign-in is temporarily unavailable.");
  }
}

function opsHtml(html: string, status = 200): Response {
  return new Response(html, {
    status,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
  });
}

function opsRedirect(location: string, cookie?: string | string[]): Response {
  const headers = new Headers({ location, "cache-control": "no-store" });
  if (Array.isArray(cookie)) {
    for (const value of cookie) headers.append("set-cookie", value);
  } else if (cookie) {
    headers.set("set-cookie", cookie);
  }
  return new Response(null, { status: 303, headers });
}

function opsSessionCookie(token: string, ttlSeconds: number): string {
  return `${OPS_SESSION_COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${ttlSeconds}`;
}

function clearOpsSessionCookie(): string {
  return `${OPS_SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}

function opsDeviceCookie(token: string, ttlSeconds = OPS_DEVICE_TTL_SECONDS): string {
  return `${OPS_DEVICE_COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${ttlSeconds}`;
}

function clearOpsDeviceCookie(): string {
  return `${OPS_DEVICE_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}

function safeOpsNext(value: string | null | undefined): string {
  if (!value || !value.startsWith("/") || value.startsWith("//")) return "/dashboard/";
  return value.slice(0, 500);
}

function csvCell(value: unknown): string {
  const text = String(value ?? "");
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function sameOriginPost(req: Request): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return true;
  try {
    return new URL(origin).host === req.headers.get("host");
  } catch {
    return false;
  }
}

async function opsIdentity(req: Request): Promise<{ email: string; sub: string | null } | null> {
  if (!opsContext) return null;
  const verified = await opsContext.verifier.verify(req.headers.get("cf-access-jwt-assertion"));
  return verified.ok ? { email: verified.claims.email, sub: verified.claims.sub } : null;
}

async function resolveTrustedDevice(
  req: Request,
  staff: {
    email: string;
    status: string;
    totpEnrolled: boolean;
    totpConfirmedAt: string | null;
    lockedUntil: string | null;
  },
): Promise<{ id: string; totpConfirmedAt: string } | null> {
  if (!opsContext) return null;
  if (staff.status !== "active" || !staff.totpEnrolled || !staff.totpConfirmedAt) return null;
  if (staff.lockedUntil && new Date(staff.lockedUntil).getTime() > Date.now()) return null;
  const token = readCookie(req.headers.get("cookie"), OPS_DEVICE_COOKIE);
  if (!token) return null;
  try {
    const device = await opsContext.devices.verify(token, staff.email);
    if (!device) return null;
    if (!trustedDeviceBindingMatches(device.totpConfirmedAt, staff.totpConfirmedAt)) return null;
    return { id: device.id, totpConfirmedAt: device.totpConfirmedAt as string };
  } catch (error) {
    console.warn("[ops-device] verify failed:", (error as Error).message);
    return null;
  }
}

type OpsActor = { email: string; staff: OpsStaff };

async function resolveOpsActor(
  req: Request,
): Promise<{ actor: OpsActor } | { error: "not-configured" | "access" | "session" | "denied" }> {
  if (!opsContext) return { error: "not-configured" };
  const identity = await opsIdentity(req);
  if (!identity) return { error: "access" };
  const session = await opsContext.sessions.resolveSession(
    readCookie(req.headers.get("cookie"), OPS_SESSION_COOKIE),
  );
  if (!session || session.email !== identity.email) return { error: "session" };
  const staff = await opsContext.staff.get(identity.email);
  if (!staff || staff.status !== "active" || !staff.roles.includes("super_admin")) {
    return { error: "denied" };
  }
  return { actor: { email: staff.email, staff } };
}

function opsActorHtmlError(
  error: "not-configured" | "access" | "session" | "denied",
): Response {
  if (error === "session") return opsRedirect("/ops/login?next=/ops/staff");
  if (error === "access") {
    return opsHtml(
      opsNoticePage({
        title: "Access required",
        message: "Open this page through Cloudflare Access.",
      }),
      401,
    );
  }
  if (error === "denied") {
    return opsHtml(
      opsNoticePage({
        title: "No access",
        message: "This account is not an active superadmin.",
      }),
      403,
    );
  }
  return opsHtml(
    opsNoticePage({ title: "Not configured", message: "Ops identity is not enabled." }),
    404,
  );
}

function opsActorJsonError(
  error: "not-configured" | "access" | "session" | "denied",
): Response {
  if (error === "session" || error === "access") {
    return problem(401, "authentication-required", "An ops session is required.");
  }
  if (error === "denied") {
    return problem(403, "forbidden", "An active superadmin is required.");
  }
  return problem(404, "not-found");
}

async function syncOpsStaff(person: OpsStaff): Promise<string | null> {
  if (!opsContext?.groupSync) return null;
  const result = await opsContext.groupSync.syncUser({
    email: person.email,
    roles: person.roles,
    status: person.status,
  });
  if (!result.ok) {
    console.error("[ops-sync] Cloudflare group sync failed:", person.email, result.errors.join("; "));
    return "Cloudflare Access group sync failed; the app gate still applies and reconciliation will retry.";
  }
  return null;
}

type MercurInviteResult =
  | { status: "created"; id: string; url: string; replacedInviteIds: string[] }
  | { status: "unavailable" }
  | { status: "failed"; error: string };

async function createMercurInvite(email: string): Promise<MercurInviteResult> {
  if (!opsContext?.medusaInvites) return { status: "unavailable" };
  try {
    // Mercur rejects a second invite while one exists (even an expired one), so a fresh invite
    // replaces any pending invite the address still has instead of failing the whole step.
    const invite = await opsContext.medusaInvites.reissueInvite(email);
    return {
      status: "created",
      id: invite.id,
      url: invite.url,
      replacedInviteIds: invite.replacedInviteIds ?? [],
    };
  } catch (error) {
    console.error("[ops-invite] Mercur invite failed:", email, (error as Error).message);
    return { status: "failed", error: (error as Error).message };
  }
}

function inviteCreatedDetail(id: string, replacedInviteIds: readonly string[]): string {
  const replaced = replacedInviteIds.length;
  return replaced > 0
    ? `${id} (replaced ${replaced} old invite${replaced === 1 ? "" : "s"})`
    : id;
}

/**
 * Emails the set-password link to an invited operator.
 *
 * The invite used to be delivered by hand: the page showed the URL once and a superadmin copied it
 * into another app. That is the step where links expire unnoticed and where the wrong environment
 * gets used. The link is still shown on the page as a fallback, so a failed send is never a
 * blocked invite — it just puts us back to the manual path.
 */
async function sendStaffInviteEmail(input: {
  email: string;
  name?: string | null;
}): Promise<string | null> {
  if (!emailSender) {
    return "Email delivery is not configured, so the invite link was not sent. Copy it below.";
  }
  // One stable entry point for every onboarding state (Access -> TOTP -> invite -> dashboard).
  // The token is resolved server-side, so redirects, expiry of a copied URL and plain
  // copy-paste cannot break it. /ops/invite stays as an alias.
  const entryUrl = `${config.publicOpsBaseUrl}/ops/start`;
  const message = buildOpsInviteEmail({
    email: input.email,
    name: input.name,
    inviteUrl: entryUrl,
    portalUrl: entryUrl,
  });
  try {
    await emailSender.send({ to: input.email, ...message });
    return null;
  } catch (error) {
    console.error("[ops-invite] invite email failed:", input.email, (error as Error).message);
    return "The invite email could not be sent. Copy the link below and send it yourself.";
  }
}

/**
 * Email the alert inbox when a privileged operator action happens (super_admin grant or
 * removal, disabling an admin, TOTP reset). Never throws and never blocks the request: the
 * audit row is the system of record, this is only the nudge.
 */
function alertPrivilegeChange(input: {
  action: string;
  actor: string;
  target: string;
  detail: string;
}): void {
  if (!emailSender || !config.opsAlertEmail) return;
  const lines = [
    "Privileged operator action in BazarBee ops (production).",
    "",
    `Action: ${input.action}`,
    `Actor:  ${input.actor}`,
    `Target: ${input.target}`,
    `Detail: ${input.detail}`,
    "",
    "Audit: /ops/staff  ·  export: /v1/ops/staff/export.csv",
  ];
  void emailSender
    .send({
      to: config.opsAlertEmail,
      subject: `[BazarBee ops] ${input.action}: ${input.target}`,
      text: lines.join("\n"),
      html: `<pre style="font:13px/1.5 monospace">${lines
        .map((line) =>
          line.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"),
        )
        .join("\n")}</pre>`,
    })
    .catch((error) => {
      console.error("[ops-alert] email failed:", (error as Error).message);
    });
}

async function renderStaffPage(
  actor: OpsActor,
  options: {
    message?: string;
    error?: string;
    inviteUrl?: string;
    inviteEmail?: string;
    inviteWarning?: string;
    report?: { label: string; ok: boolean; detail: string }[];
    reportTitle?: string;
    undo?: { email: string; status: "active" | "disabled" };
    inviteAnother?: boolean;
    auditEmail?: string;
  } = {},
): Promise<Response> {
  if (!opsContext) return opsActorHtmlError("not-configured");
  const staff = await opsContext.staff.list();
  const requests = await opsContext.staff.listPendingRequests();
  const csrf = issueFormToken(actor.email, opsContext.formKey);
  return opsHtml(
    opsStaffPage({
      actorEmail: actor.email,
      staff,
      requests,
      csrf,
      ...options,
      // The reversal form needs the same signed token the rest of the page carries, so the option
      // stays small at the call site and the token is never stale.
      undo: options.undo ? { ...options.undo, csrf } : undefined,
    }),
  );
}

function requestedRoles(payload: Record<string, unknown>): OpsStaffRole[] {
  return Array.isArray(payload.roles) ? (payload.roles.map(String) as OpsStaffRole[]) : [];
}

/**
 * Staging-only service identity for the Mercur admin console proxy. The shared secret is never
 * accepted unless configured, and the resulting actor is always an operator, never a customer.
 */
function serviceOperatorAuthentication(req: Request): AuthenticationResult | null {
  const expected = config.adminServiceSecret;
  if (!expected) return null;
  // A trusted request carrying a seller scope is a Seller portal identity, never an operator.
  // This prevents the shared proxy secret from collapsing the Admin/Seller authority boundary.
  if (req.headers.get("x-buildkart-seller-id")?.trim()) return null;
  const supplied = req.headers.get("x-buildkart-admin-service-secret") ?? "";
  if (
    supplied.length !== expected.length ||
    !timingSafeEqual(Buffer.from(supplied), Buffer.from(expected))
  ) {
    return null;
  }
  const userId = req.headers.get("x-operator-user-id")?.trim() || "admin_console";
  const authorization: PilotAuthorization = {
    userId,
    roles: [
      "marketplace_operator",
      "support_operator",
      "finance_operator",
      "erp_operator",
    ],
  };
  return {
    user: {
      id: userId,
      email: "admin-console@buildkart.invalid",
      name: "Admin console operator",
    },
    token: "admin-console-service",
    authorization,
  };
}

/**
 * Service-to-service identity for internal pickup-register operations called by the
 * Medusa Product Studio API / CSV import. Only the shared service secret can authenticate here.
 */
type InternalPickupActor =
  | { kind: "operator"; actor: string }
  | { kind: "seller"; sellerId: string; actor: string };

function internalPickupActor(req: Request): InternalPickupActor | null {
  const seller = serviceSellerAuthentication(req);
  if (seller && !("response" in seller) && seller.authorization.sellerId) {
    return {
      kind: "seller",
      sellerId: seller.authorization.sellerId,
      actor: seller.user.id,
    };
  }
  const operator = serviceOperatorAuthentication(req);
  if (operator && !("response" in operator)) {
    return { kind: "operator", actor: operator.user.id };
  }
  return null;
}

async function requireAnyRole(req: Request, roles: readonly PilotRole[]): Promise<AuthenticationResult> {
  const sellerService = serviceSellerAuthentication(req);
  if (sellerService && !("response" in sellerService)) {
    return {
      response: problem(403, "operator-required", "Seller-scoped service identity cannot access operator routes."),
    };
  }
  const service = serviceOperatorAuthentication(req);
  if (service && !("response" in service) && hasAnyRole(service.authorization, roles)) {
    return service;
  }
  const authenticated = await authenticate(req);
  if ("response" in authenticated) return authenticated;
  if (!hasAnyRole(authenticated.authorization, roles)) {
    return { response: problem(404, "not-found") };
  }
  return authenticated;
}

/**
 * Resolve an optional session without failing the request. Used by read endpoints so a B2B caller
 * can be priced against the B2B region while anonymous/B2C callers get the default region.
 */
type WorkspaceStreamData = {
  workspaceId: string;
  ticket: string;
  signature: string;
  cursor: number;
};
// Bun exposes the client WebSocket at runtime; the shared DOM type does not
// describe its event properties in this TypeScript configuration.
const workspaceStreams = new Map<ServerWebSocket<unknown>, any>();

function signWorkspaceTicket(
  user: PilotUser,
  authorization: PilotAuthorization,
  cid: string,
  workspaceId: string,
): { ticket: string; signature: string; expires_in_seconds: number } {
  const payload = {
    userId: user.id,
    name: user.name,
    email: user.email,
    roles: authorization.roles,
    businessAccountId: authorization.businessAccountId,
    sellerId: authorization.sellerId,
    iat: Math.floor(Date.now() / 1000),
    correlationId: cid,
    purpose: "workspace-stream",
    workspaceId,
  };
  const ticket = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const signature = createHmac("sha256", config.workspaceServiceSecret as string)
    .update(ticket)
    .digest("hex");
  return { ticket, signature, expires_in_seconds: 120 };
}

function verifyWorkspaceTicket(
  ticket: string,
  signature: string,
  workspaceId: string,
  cid: string,
): { userId: string; businessAccountId?: string } | Response {
  let payload: {
    userId?: string;
    roles?: string[];
    businessAccountId?: string;
    iat?: number;
    purpose?: string;
    workspaceId?: string;
  };
  try {
    payload = JSON.parse(Buffer.from(ticket, "base64url").toString("utf8"));
  } catch {
    return problem(401, "invalid-workspace-ticket", "Workspace stream ticket is invalid.");
  }
  if (config.workspaceServiceSecret) {
    const expected = createHmac("sha256", config.workspaceServiceSecret)
      .update(ticket)
      .digest();
    const provided = Buffer.from(signature, "hex");
    if (
      expected.length !== provided.length ||
      !timingSafeEqual(expected, provided)
    ) {
      return problem(401, "invalid-workspace-ticket-signature", "Workspace stream ticket signature is invalid.");
    }
  } else {
    return problem(503, "workspace-not-configured", "The workspace service is not configured.");
  }
  const hasWorkspaceRole = payload.roles?.some((role) =>
    ["b2b_buyer", "b2b_account_admin", "b2b_approver", "super_admin", "customer"].includes(role),
  );
  if (
    payload.purpose !== "workspace-stream" ||
    payload.workspaceId !== workspaceId ||
    !payload.userId ||
    (!payload.businessAccountId && !payload.roles?.includes("customer")) ||
    !hasWorkspaceRole ||
    !Number.isInteger(payload.iat) ||
    Math.abs(Date.now() / 1000 - (payload.iat as number)) > 120
  ) {
    return problem(401, "expired-workspace-ticket", "Workspace stream ticket is invalid or expired.");
  }
  return {
    userId: payload.userId,
    businessAccountId: payload.businessAccountId,
  };
}

async function handleWorkspaceStream(
  req: Request,
  server: Bun.Server,
  workspaceId: string,
  url: URL,
  cid: string,
): Promise<Response | undefined> {
  const ticket = url.searchParams.get("ticket");
  const signature = url.searchParams.get("signature");
  if (!ticket || !signature) {
    return problem(401, "workspace-ticket-required", "A workspace stream ticket is required.");
  }
  const verified = verifyWorkspaceTicket(ticket, signature, workspaceId, cid);
  if (verified instanceof Response) return verified;
  const cursor = Number.parseInt(url.searchParams.get("cursor") ?? "0", 10);
  if (!Number.isInteger(cursor) || cursor < 0) {
    return problem(400, "invalid-cursor", "Cursor must be a non-negative integer.");
  }
  const upgraded = server.upgrade(req, {
    data: { workspaceId, ticket, signature, cursor },
  });
  if (!upgraded) {
    return problem(400, "websocket-upgrade-failed", "WebSocket upgrade failed.");
  }
  return undefined;
}

/**
 * Signed proxy to the internal Workspace Service. The browser never sees the service origin or
 * secret. The workspace service independently verifies the actor context and membership.
 */
async function proxyWorkspace(
  req: Request,
  user: PilotUser,
  authorization: PilotAuthorization,
  cid: string,
): Promise<Response> {
  if (!config.workspaceServiceUrl || !config.workspaceServiceSecret) {
    return problem(503, "workspace-not-configured", "The workspace service is not configured.");
  }
  // B2B members and B2C consumers share the workspace proxy. The workspace service performs the
  // scope and membership check; this layer only rejects identities with no collaboration role.
  if (
    !hasAnyRole(authorization, [
      "b2b_buyer",
      "b2b_account_admin",
      "b2b_approver",
      "super_admin",
      "customer",
    ])
  ) {
    return problem(404, "not-found");
  }
  const url = new URL(req.url);
  const body = req.method === "GET" || req.method === "HEAD" ? undefined : await req.text();
  const actor = {
    userId: user.id,
    name: user.name,
    email: user.email,
    roles: authorization.roles,
    businessAccountId: authorization.businessAccountId,
    sellerId: authorization.sellerId,
    iat: Math.floor(Date.now() / 1000),
    correlationId: cid,
  };
  const encoded = Buffer.from(JSON.stringify(actor)).toString("base64url");
  const signature = createHmac("sha256", config.workspaceServiceSecret)
    .update(encoded)
    .digest("hex");
  try {
    const upstream = await fetch(`${config.workspaceServiceUrl}${url.pathname}${url.search}`, {
      method: req.method,
      headers: {
        "x-workspace-actor": encoded,
        "x-workspace-signature": signature,
        "x-correlation-id": cid,
        ...(body ? { "content-type": req.headers.get("content-type") ?? "application/json" } : {}),
        ...(req.headers.get("idempotency-key")
          ? { "idempotency-key": req.headers.get("idempotency-key")! }
          : {}),
      },
      body,
    });
    const text = await upstream.text();
    return new Response(text, {
      status: upstream.status,
      headers: {
        "content-type": upstream.headers.get("content-type") ?? "application/json",
        "access-control-allow-origin": "*",
      },
    });
  } catch (error) {
    console.warn("[experience-api] workspace proxy failed:", (error as Error).message);
    return problem(503, "workspace-unavailable", "The workspace service is temporarily unavailable.");
  }
}

async function optionalAuthorization(req: Request): Promise<PilotAuthorization | undefined> {
  const token = bearerToken(req);
  if (!token) return undefined;
  try {
    const userId = await pilotAuth.resolveSession(token);
    if (!userId || !pilotDirectory.get(userId)) return undefined;
    const override = await pilotAccess.get(userId).catch(() => undefined);
    return override ?? pilotAuthorizations.get(userId);
  } catch {
    return undefined;
  }
}

function isBusinessBuyer(authorization?: PilotAuthorization): boolean {
  return Boolean(
    authorization?.roles.some((role) =>
      role === "b2b_buyer" || role === "b2b_account_admin" || role === "b2b_approver",
    ),
  );
}

/**
 * B2B callers are priced against the B2B region, which carries the trade price list. The region is
 * part of the pricing context, so the trade price is resolved canonically by Medusa — the same value
 * is used for product reads, cart lines and orders.
 */
function regionFor(authorization?: PilotAuthorization): string {
  return isBusinessBuyer(authorization) && config.medusaB2bRegionId
    ? config.medusaB2bRegionId
    : config.medusaRegionId;
}

/**
 * Effective read channel.
 *
 * An explicit `channel=b2b` is honoured only for an authenticated business buyer. A consumer token (or
 * no token) can never widen its catalogue view by adding a query parameter, so the B2B sales channel is
 * a consequence of identity rather than a client assertion.
 */
function requestedChannel(
  requested: string | null,
  authorization?: PilotAuthorization,
): "b2b" | "b2c" {
  const business = isBusinessBuyer(authorization);
  if (!business) return "b2c";
  return requested?.trim().toLowerCase() === "b2c" ? "b2c" : "b2b";
}

function salesChannelIdFor(channel: "b2b" | "b2c"): string | undefined {
  return channel === "b2b"
    ? config.medusaB2bSalesChannelId ?? config.medusaB2cSalesChannelId
    : config.medusaB2cSalesChannelId;
}

function productComposeOptions(
  product: StoreProduct,
  channel: "b2b" | "b2c",
): ComposeOptions {
  return {
    channel,
    b2bPricing:
      channel === "b2b"
        ? ((product.metadata?.buildkart_b2b_pricing ?? {}) as Record<
            string,
            B2bPricingSnapshot
          >)
        : null,
  };
}

function productCommercialReadiness(
  product: StoreProduct,
  offers: StoreOffer[],
  channel: "b2b" | "b2c",
) {
  const composeOptions = productComposeOptions(product, channel);
  const composed = composeOffers(offers, composeOptions);
  const priced = composed.offerViews.some(
    (offer) =>
      offer.unit_amount_minor !== null && offer.unit_amount_minor > 0,
  );
  const stocked = composed.offerViews.some(
    (offer) =>
      offer.in_stock === true &&
      offer.unit_amount_minor !== null &&
      offer.unit_amount_minor > 0,
  );
  return {
    composeOptions,
    ...composed,
    gates: {
      published_and_channel: true,
      offer: offers.length > 0,
      price: priced,
      stock: stocked,
    },
    visible: composed.selected !== null,
  };
}

const relatedDealCatalogueCache = new Map<
  string,
  { at: number; items: RelatedDealCandidate[] }
>();
const RELATED_DEAL_CACHE_MS = 60_000;

/**
 * Composes the storefront catalogue once per channel for related-deals
 * requests. Ranking itself stays in the pure module; this only resolves
 * commercially-ready products and their selected offer into the contract shape.
 */
async function loadRelatedDealCatalogue(
  channel: "b2b" | "b2c",
  regionId: string,
  channelId: string | undefined,
): Promise<RelatedDealCandidate[]> {
  const cacheKey = `${channel}:${regionId}`;
  const cached = relatedDealCatalogueCache.get(cacheKey);
  if (cached && Date.now() - cached.at < RELATED_DEAL_CACHE_MS) {
    return cached.items;
  }

  const products: StoreProduct[] = [];
  for (
    let start = 0;
    start < MAX_CATALOGUE_SCAN;
    start += CATALOGUE_SCAN_PAGE_SIZE
  ) {
    const page = await medusa.listProducts(
      CATALOGUE_SCAN_PAGE_SIZE,
      start,
      channelId,
    );
    products.push(...page);
    if (page.length < CATALOGUE_SCAN_PAGE_SIZE) break;
  }

  const { offers } = await getOffersCached(
    products.map((product) => product.id),
    `${config.medusaCountryCode}:inr:${channel}`,
    regionId,
    channelId,
  );
  const offersByProduct = new Map<string, StoreOffer[]>();
  for (const offer of offers) {
    const list = offersByProduct.get(offer.product_id) ?? [];
    list.push(offer);
    offersByProduct.set(offer.product_id, list);
  }

  const items: RelatedDealCandidate[] = [];
  for (const product of products) {
    const readiness = productCommercialReadiness(
      product,
      offersByProduct.get(product.id) ?? [],
      channel,
    );
    const selected = readiness.selected;
    if (!readiness.visible || !selected) continue;
    const unit = selected.unit_amount_minor;
    if (unit === null || unit <= 0) continue;
    const list = Math.max(selected.list_amount_minor ?? unit, unit);
    const brand =
      typeof product.metadata?.brand === "string"
        ? product.metadata.brand
        : null;
    items.push({
      productId: product.id,
      offerId: selected.id,
      variantId: selected.variant_id ?? "",
      sku: selected.sku ?? "",
      title: product.title,
      seller: selected.seller_name ?? "",
      imageUrl: product.thumbnail ?? null,
      price: Math.round(unit / 100),
      mrp: Math.round(list / 100),
      roots: (product.categories ?? []).map(
        (category) => category.parent_category_id ?? category.id,
      ),
      brand,
      inStock:
        selected.in_stock !== false &&
        (selected.inventory_quantity ?? 1) > 0,
    });
  }

  relatedDealCatalogueCache.set(cacheKey, { at: Date.now(), items });
  return items;
}

function deliveryTierFor(option: StoreShippingOption): "standard" | "express" {
  const code = option.type?.code?.trim().toLowerCase();
  if (code === "express") return "express";
  if (code === "standard") return "standard";
  const name = option.name.trim().toLowerCase();
  if (name.includes("express") || name.includes("priority")) return "express";
  return "standard";
}

async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error("timeout")), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function validateBoughtTogetherInput(input: {
  product_a_id: string;
  product_b_id: string;
  variant_a_id?: string | null;
  variant_b_id?: string | null;
  channel: BoughtTogetherChannel;
}): Promise<void> {
  const channels: Array<"b2c" | "b2b"> =
    input.channel === "both" ? ["b2c", "b2b"] : [input.channel];
  const members = [
    { productId: input.product_a_id, variantId: input.variant_a_id ?? null },
    { productId: input.product_b_id, variantId: input.variant_b_id ?? null },
  ];
  const productIds = members.map((member) => member.productId);
  for (const channel of channels) {
    const products = new Map<string, StoreProduct>();
    for (const productId of productIds) {
      try {
        products.set(
          productId,
          await withTimeout(
            medusa.getProduct(productId, salesChannelIdFor(channel)),
            4000,
          ),
        );
      } catch {
        throw new BoughtTogetherError(
          "product_not_found",
          `Product ${productId} is not available in ${channel}.`,
          404,
        );
      }
    }
    const regionId = channel === "b2b"
      ? config.medusaB2bRegionId ?? config.medusaRegionId
      : config.medusaRegionId;
    const offers = await withTimeout(
      medusa.listOffersByProducts(productIds, regionId),
      4000,
    );
    for (const member of members) {
      const product = products.get(member.productId);
      const productOffers = offers.filter(
        (offer) =>
          offer.product_id === member.productId &&
          (!member.variantId || offer.variant_id === member.variantId),
      );
      if (productOffers.length === 0) {
        throw new BoughtTogetherError(
          "pair_not_ready",
          member.variantId
            ? `SKU ${member.variantId} has no offer in ${channel}.`
            : `Product ${member.productId} has no offer in ${channel}.`,
          409,
        );
      }
      const options: ComposeOptions = {
        channel,
        b2bPricing:
          channel === "b2b"
            ? ((product?.metadata?.buildkart_b2b_pricing ?? {}) as Record<
                string,
                B2bPricingSnapshot
              >)
            : null,
      };
      const composed = composeOffers(productOffers, options);
      const priced = composed.offerViews.some(
        (offer) => offer.unit_amount_minor != null && offer.unit_amount_minor > 0,
      );
      if (!priced) {
        throw new BoughtTogetherError(
          "pair_not_ready",
          member.variantId
            ? `SKU ${member.variantId} has no priced offer in ${channel}.`
            : `Product ${member.productId} has no priced offer in ${channel}.`,
          409,
        );
      }
      if (channel === "b2b") {
        const snapshots = (product?.metadata?.buildkart_b2b_pricing ?? {}) as Record<
          string,
          B2bPricingSnapshot
        >;
        const tradePriced = productOffers.some((offer) => {
          const snapshot = snapshots[offer.id];
          return snapshot?.configured === true && (snapshot.amount ?? 0) > 0;
        });
        if (!tradePriced) {
          throw new BoughtTogetherError(
            "pair_not_ready",
            member.variantId
              ? `SKU ${member.variantId} has no B2B trade price.`
              : `Product ${member.productId} has no B2B trade price.`,
            409,
          );
        }
      }
    }
  }
}

type BoughtTogetherEnrichedPair = BoughtTogetherPair & {
  products: Array<{
    id: string;
    title: string;
    thumbnail: string | null;
    sku_count: number;
    variant_id: string | null;
    variant_title: string | null;
    sku: string | null;
    status: "published" | "unavailable";
    channel_ready: { b2c: boolean; b2b: boolean };
    variant_channel_ready: { b2c: boolean | null; b2b: boolean | null };
  }>;
  health: "ready" | "out_of_stock" | "unavailable";
  health_by_channel: { b2c: "ready" | "out_of_stock" | "unavailable"; b2b: "ready" | "out_of_stock" | "unavailable" };
};

async function enrichBoughtTogetherPairs(
  rows: BoughtTogetherPair[],
): Promise<BoughtTogetherEnrichedPair[]> {
  if (rows.length === 0) return [];
  const ids = [...new Set(rows.flatMap((row) => [row.product_a_id, row.product_b_id]))];
  const productsByChannel = new Map<string, Map<string, StoreProduct>>();
  for (const channel of ["b2c", "b2b"] as const) {
    const entries = await Promise.all(
      ids.map(async (id) => {
        try {
          const product = await withTimeout(
            medusa.getProduct(id, salesChannelIdFor(channel)),
            4000,
          );
          return [id, product] as const;
        } catch {
          return [id, null] as const;
        }
      }),
    );
    productsByChannel.set(
      channel,
      new Map(entries.filter((entry): entry is readonly [string, StoreProduct] => Boolean(entry[1]))),
    );
  }

  const offersByProduct = new Map<string, StoreOffer[]>();
  try {
    const offers = await withTimeout(
      medusa.listOffersByProducts(ids, config.medusaRegionId),
      4000,
    );
    for (const offer of offers) {
      const list = offersByProduct.get(offer.product_id) ?? [];
      list.push(offer);
      offersByProduct.set(offer.product_id, list);
    }
  } catch {
    // Health is best-effort; the admin list still renders.
  }

  const productFor = (id: string) =>
    productsByChannel.get("b2c")?.get(id) ?? productsByChannel.get("b2b")?.get(id);
  const variantFor = (id: string, variantId: string | null) => {
    const product = productFor(id);
    if (!product || !variantId) return null;
    return (product.variants ?? []).find((variant) => variant.id === variantId) ?? null;
  };
  const offersFor = (id: string, variantId: string | null) =>
    (offersByProduct.get(id) ?? []).filter(
      (offer) => !variantId || offer.variant_id === variantId,
    );
  const channelHealth = (id: string, variantId: string | null, channel: "b2c" | "b2b") => {
    if (!productsByChannel.get(channel)?.has(id)) return "unavailable" as const;
    const offers = offersFor(id, variantId);
    if (offers.length === 0) return "unavailable" as const;
    return offers.some((offer) => offer.in_stock !== false)
      ? ("ready" as const)
      : ("out_of_stock" as const);
  };
  const variantChannelReady = (
    id: string,
    variantId: string | null,
    channel: "b2c" | "b2b",
  ) => {
    if (!variantId) return null;
    if (!productsByChannel.get(channel)?.has(id)) return false;
    return offersFor(id, variantId).some(
      (offer) => (offer.calculated_price?.calculated_amount ?? 0) > 0,
    );
  };

  return rows.map((row) => {
    const selectedChannels: Array<"b2c" | "b2b"> =
      row.channel === "both" ? ["b2c", "b2b"] : [row.channel];
    const healthForChannel = (channel: "b2c" | "b2b") => {
      const a = channelHealth(row.product_a_id, row.variant_a_id, channel);
      const b = channelHealth(row.product_b_id, row.variant_b_id, channel);
      if (a === "unavailable" || b === "unavailable") return "unavailable" as const;
      if (a === "out_of_stock" || b === "out_of_stock") return "out_of_stock" as const;
      return "ready" as const;
    };
    const healthByChannel = {
      b2c: healthForChannel("b2c"),
      b2b: healthForChannel("b2b"),
    };
    const health = selectedChannels.some((channel) => healthByChannel[channel] === "unavailable")
      ? ("unavailable" as const)
      : selectedChannels.some((channel) => healthByChannel[channel] === "out_of_stock")
        ? ("out_of_stock" as const)
        : ("ready" as const);
    const summary = (id: string, variantId: string | null) => {
      const product = productFor(id);
      const variant = variantFor(id, variantId);
      return {
        id,
        title: product?.title ?? "Product unavailable",
        thumbnail: product?.thumbnail ?? null,
        sku_count: product?.variants?.length ?? 0,
        variant_id: variantId,
        variant_title: variant?.title ?? null,
        sku: variant?.sku ?? null,
        status: product ? ("published" as const) : ("unavailable" as const),
        channel_ready: {
          b2c: productsByChannel.get("b2c")?.has(id) ?? false,
          b2b: productsByChannel.get("b2b")?.has(id) ?? false,
        },
        variant_channel_ready: {
          b2c: variantChannelReady(id, variantId, "b2c"),
          b2b: variantChannelReady(id, variantId, "b2b"),
        },
      };
    };
    return {
      ...row,
      products: [
        summary(row.product_a_id, row.variant_a_id),
        summary(row.product_b_id, row.variant_b_id),
      ],
      health,
      health_by_channel: healthByChannel,
    };
  });
}


/** Scan ceiling for the metadata-selected staged catalogue. Bounded so a bad marker cannot page forever. */
const CATALOGUE_SCAN_PAGE_SIZE = 250;
const MAX_CATALOGUE_SCAN = 2000;

function privilegedRoles(pathname: string): readonly PilotRole[] | null {
  if (/^\/v1\/admin\/(tryton|inventory)(?:\/|$)/.test(pathname)) {
    return ["erp_operator", "super_admin"];
  }
  if (/^\/v1\/admin\/collections(?:\/|$)/.test(pathname)) {
    return ["marketplace_operator", "super_admin"];
  }
  if (/^\/v1\/admin\/merchandising\/bought-together(?:\/|$)/.test(pathname)) {
    return ["marketplace_operator", "super_admin"];
  }
  if (/^\/v1\/admin\/notifications(?:\/|$)/.test(pathname)) {
    return ["marketplace_operator", "super_admin"];
  }
  if (
    /^\/v1\/admin\/(shipments|shipment-exceptions|returns|order-statuses|order-groups|seller-activity)(?:\/|$)/.test(
      pathname,
    )
  ) {
    return ["marketplace_operator", "support_operator", "super_admin"];
  }
  if (/^\/v1\/admin\/procurement\/purchases\/\d+\/three-way-match$/.test(pathname)) {
    return ["marketplace_operator", "erp_operator", "finance_operator", "super_admin"];
  }
  if (/^\/v1\/admin\/finance\/reports\/(purchase-register|vendor-scorecard)(?:\/|$)/.test(pathname)) {
    return ["marketplace_operator", "erp_operator", "finance_operator", "super_admin"];
  }
  if (/^\/v1\/admin\/procurement\/purchases\/\d+\/bill$/.test(pathname)) {
    return ["finance_operator", "super_admin"];
  }
  if (/^\/v1\/admin\/procurement(?:\/|$)/.test(pathname)) {
    return ["marketplace_operator", "erp_operator", "super_admin"];
  }
  if (/^\/v1\/admin\/finance(?:\/|$)/.test(pathname)) {
    return ["finance_operator", "super_admin"];
  }
  if (/^\/v1\/admin\/cod(?:\/|$)/.test(pathname)) {
    return ["marketplace_operator", "finance_operator", "super_admin"];
  }
  if (/^\/v1\/admin\/(events|orders)(?:\/|$)/.test(pathname)) {
    return ["support_operator", "marketplace_operator", "erp_operator", "finance_operator", "super_admin"];
  }
  if (/^\/v1\/ops(?:\/|$)/.test(pathname) || pathname === "/ops" || pathname === "/ops/") {
    return ["support_operator", "marketplace_operator", "erp_operator", "finance_operator", "super_admin"];
  }
  if (pathname === "/metrics") {
    return ["marketplace_operator", "erp_operator", "finance_operator", "super_admin"];
  }
  if (/^\/v1\/shipments\/[^/]+\/advance$/.test(pathname)) {
    return ["marketplace_operator", "erp_operator", "super_admin"];
  }
  if (/^\/v1\/payments\/[^/]+\/simulate$/.test(pathname)) {
    return ["finance_operator", "super_admin"];
  }
  if (/^\/v1\/admin(?:\/|$)/.test(pathname)) {
    return ["super_admin"];
  }
  return null;
}

async function authorizeCheckoutOwner(req: Request, checkoutRef: string): Promise<AuthenticationResult> {
  const authenticated = await authenticate(req);
  if ("response" in authenticated) return authenticated;
  if (!hasAnyRole(authenticated.authorization, ["customer", "b2b_buyer", "b2b_account_admin", "b2b_approver"])) {
    return { response: problem(404, "checkout-not-found", "No checkout was found for this user.") };
  }
  const record = await correlation.get(checkoutRef);
  if (!record || record.owner_user_id !== authenticated.user.id) {
    // Use 404 so one pilot user cannot use this endpoint to enumerate another user's references.
    return { response: problem(404, "checkout-not-found", "No checkout was found for this user.") };
  }
  return authenticated;
}

async function shipmentsWithEvents(orderGroupId: string) {
  const shipments = await logistics.listByOrderGroup(orderGroupId);
  return Promise.all(
    shipments.map(async (shipment) => ({
      ...shipment,
      events: await logistics.listEvents(shipment.id),
    })),
  );
}

function sellerShipmentView(shipment: ShipmentRecord): ShipmentRecord {
  return {
    ...shipment,
    allowedTransitions: sellerAllowedShipmentTransitions(shipment.status),
  };
}

async function sellerScopedReturns(sellerId: string, limit = 100) {
  const cases = await returns.listAll(limit);
  const scoped = [];
  for (const record of cases) {
    if (!record.orderGroupId) continue;
    const shipments = await logistics.listByOrderGroup(record.orderGroupId);
    const lineKeys = new Set(
      shipments
        .filter((shipment) => shipment.sellerId === sellerId)
        .flatMap((shipment) => shipment.lines.map((line) => line.lineKey)),
    );
    if (lineKeys.size === 0) continue;
    const lines = record.lines.filter((line) => lineKeys.has(line.lineKey));
    if (lines.length === 0) continue;
    const scopedEvents = record.events.map((event) => {
      if (event.eventType === "return.refund_simulation_recorded") {
        return {
          ...event,
          detail: {
            status: event.detail.status,
            test_data: true,
            simulated: true,
            money_effect: "none",
            stock_effect: "none",
          },
        };
      }
      const detail = { ...event.detail };
      if (Array.isArray(detail.lines)) {
        detail.lines = detail.lines.filter((line) =>
          Boolean(
            line &&
              typeof line === "object" &&
              lineKeys.has(String((line as { lineKey?: unknown; line_key?: unknown }).lineKey ??
                (line as { line_key?: unknown }).line_key ?? "")),
          )
        );
      }
      if (Array.isArray(detail.approved_lines)) {
        detail.approved_lines = detail.approved_lines.filter((line) =>
          Boolean(
            line &&
              typeof line === "object" &&
              lineKeys.has(String((line as { lineKey?: unknown; line_key?: unknown }).lineKey ??
                (line as { line_key?: unknown }).line_key ?? "")),
          )
        );
      }
      return { ...event, detail };
    });
    scoped.push({
      ...record,
      lines,
      events: scopedEvents,
      refundSimulation: null,
      allowedTransitions: ["requested", "under_review"].includes(record.status)
        ? []
        : record.allowedTransitions.filter((status) =>
            SELLER_RETURN_TRANSITIONS.has(status)
          ),
      seller_scope: sellerId,
    });
  }
  return scoped;
}

type ManualShipmentStatusBody = {
  status?: string;
  expected_version?: number;
  operation_key?: string;
  occurred_at?: string;
  reason?: string;
  note?: string;
  attempt_number?: number;
  attempt_reason?: string;
  next_action?: string;
  revised_delivery_at?: string;
  notify_customer?: boolean;
  proof_ref?: string;
  delivered_lines?: Array<{ line_key?: string; delivered_qty?: number }>;
};

const SHIPMENT_REASON_STATUSES = new Set<ShipmentStatus>([
  "delayed",
  "delivery_attempted",
  "delivery_failed",
  "buyer_action_required",
  "damaged",
  "lost",
  "returning_to_seller",
  "returned_to_seller",
  "rto_in_transit",
  "rto_delivered",
  "cancelled",
]);

function validateManualShipmentBody(
  body: ManualShipmentStatusBody,
  requireActingReason: boolean,
): { status: ShipmentStatus } | Response {
  if (!body.status || !SHIPMENT_STATUSES.includes(body.status as ShipmentStatus)) {
    return problem(
      400,
      "invalid-shipment-status",
      `Status must be one of ${SHIPMENT_STATUSES.join(", ")}.`,
    );
  }
  const status = body.status as ShipmentStatus;
  if (!Number.isInteger(body.expected_version) || Number(body.expected_version) < 1) {
    return problem(
      400,
      "expected-version-required",
      "expected_version must be a positive integer.",
    );
  }
  if (
    (requireActingReason || SHIPMENT_REASON_STATUSES.has(status)) &&
    !body.reason?.trim()
  ) {
    return problem(
      400,
      "reason-required",
      requireActingReason
        ? "A reason is required when an Admin updates a Seller shipment."
        : "A reason is required for this shipment status.",
    );
  }
  if (
    ["delivery_attempted", "delivery_failed", "buyer_action_required"].includes(
      status,
    ) &&
    (!Number.isInteger(body.attempt_number) || Number(body.attempt_number) < 1)
  ) {
    return problem(
      400,
      "attempt-number-required",
      "attempt_number must be a positive integer for this status.",
    );
  }
  if (
    ["delivery_attempted", "delivery_failed"].includes(status) &&
    !body.attempt_reason?.trim()
  ) {
    return problem(
      400,
      "attempt-reason-required",
      "attempt_reason is required for an attempted or failed delivery.",
    );
  }
  if (status === "buyer_action_required" && !body.next_action?.trim()) {
    return problem(
      400,
      "next-action-required",
      "next_action is required when buyer action is needed.",
    );
  }
  if (
    status === "delayed" &&
    (!body.revised_delivery_at || Number.isNaN(Date.parse(body.revised_delivery_at)))
  ) {
    return problem(
      400,
      "revised-delivery-required",
      "A valid revised_delivery_at timestamp is required for a delay.",
    );
  }
  if (body.occurred_at && Number.isNaN(Date.parse(body.occurred_at))) {
    return problem(400, "invalid-occurred-at", "occurred_at must be an ISO timestamp.");
  }
  return { status };
}

async function orderEligibility(
  orderId: string,
  userId: string,
  ref: {
    medusa_order_group_id?: string | null;
    medusa_order_group?: Record<string, unknown> | null;
  },
) {
  const orderLines = orderLineSnapshots(ref);
  const shipments = ref.medusa_order_group_id
    ? await logistics.listByOrderGroup(ref.medusa_order_group_id)
    : [];
  const alreadyRequested = await returns.requestedQuantitiesForOrder(userId, orderId);
  return computeReturnEligibility({
    orderLines,
    shipments,
    alreadyRequested,
  });
}

function returnPolicySnapshot(lines: Array<{ line_key: string; delivered_qty: number; returnable_qty: number }>) {
  return {
    policy_version: RETURN_POLICY.version,
    window_days: RETURN_POLICY.windowDays,
    requires_delivery: RETURN_POLICY.requiresDelivery,
    resolution_options: [...RETURN_POLICY.resolutions],
    allowed_reasons: [...RETURN_POLICY.reasons],
    evaluated_at: new Date().toISOString(),
    line_inputs: lines,
    money_effect: "none",
    stock_effect: "none",
  };
}

async function authorizeShipmentOwner(req: Request, shipmentId: string) {
  const authenticated = await authenticate(req);
  if ("response" in authenticated) return authenticated;
  const shipment = await logistics.get(shipmentId);
  if (!shipment) {
    return { response: problem(404, "shipment-not-found", "Shipment not found.") };
  }
  const ref = await correlation.getByOrderGroup(shipment.orderGroupId);
  if (!ref || ref.owner_user_id !== authenticated.user.id) {
    return { response: problem(404, "shipment-not-found", "Shipment not found.") };
  }
  return { ...authenticated, shipment, ref };
}

async function requireErpOperator(req: Request): Promise<AuthenticationResult> {
  const service = serviceOperatorAuthentication(req);
  if (service && !("response" in service)) return service;
  const authenticated = await authenticate(req);
  if ("response" in authenticated) return authenticated;
  if (!hasAnyRole(authenticated.authorization, ["erp_operator", "super_admin"])) {
    return {
      response: problem(
        403,
        "erp-operator-required",
        "An ERP Operator role is required to post inventory.",
      ),
    };
  }
  return authenticated;
}

async function requireOperator(req: Request): Promise<AuthenticationResult> {
  const sellerService = serviceSellerAuthentication(req);
  if (sellerService && !("response" in sellerService)) {
    return {
      response: problem(403, "operator-required", "Seller-scoped service identity cannot access operator routes."),
    };
  }
  const service = serviceOperatorAuthentication(req);
  if (service && !("response" in service)) return service;
  const authenticated = await authenticate(req);
  if ("response" in authenticated) return authenticated;
  if (!hasAnyRole(authenticated.authorization, ["marketplace_operator", "support_operator", "super_admin"])) {
    return { response: problem(403, "operator-required", "An operator role is required.") };
  }
  return authenticated;
}

/**
 * Seller identity for the vendor portal proxy. The trusted Mercur backend supplies the seller id
 * after authenticating the vendor session; the shared service secret prevents public spoofing.
 */
function serviceSellerAuthentication(req: Request): AuthenticationResult | null {
  const expected = config.adminServiceSecret;
  if (!expected) return null;
  const supplied = req.headers.get("x-buildkart-admin-service-secret") ?? "";
  if (
    supplied.length !== expected.length ||
    !timingSafeEqual(Buffer.from(supplied), Buffer.from(expected))
  ) {
    return null;
  }
  const sellerId = req.headers.get("x-buildkart-seller-id")?.trim();
  if (!sellerId) return null;
  const authorization: PilotAuthorization = {
    userId: req.headers.get("x-operator-user-id")?.trim() || `seller:${sellerId}`,
    roles: ["seller_admin", "seller_order_manager"],
    sellerId,
  };
  return {
    user: {
      id: authorization.userId,
      email: "seller-portal@buildkart.invalid",
      name: "Seller portal",
    },
    token: "seller-portal-service",
    authorization,
  };
}

/**
 * Seller scope for routes a seller may use themselves (their own inventory requests).
 *
 * The seller id comes from the signed proxy header, never from the request body or query,
 * so a seller cannot widen the scope to another seller by editing the payload.
 */
function sellerScopeOf(req: Request): { sellerId: string; userId: string } | null {
  const scope = serviceSellerAuthentication(req);
  if (!scope || "response" in scope) return null;
  const sellerId = scope.authorization.sellerId;
  return sellerId ? { sellerId, userId: scope.user.id } : null;
}

async function requireSeller(req: Request): Promise<AuthenticationResult> {
  const service = serviceSellerAuthentication(req);
  if (service && !("response" in service)) return service;
  const authenticated = await authenticate(req);
  if ("response" in authenticated) return authenticated;
  if (
    !hasAnyRole(authenticated.authorization, ["seller_admin", "seller_order_manager"]) ||
    !authenticated.authorization.sellerId
  ) {
    return {
      response: problem(403, "seller-required", "A seller role with a seller scope is required."),
    };
  }
  return authenticated;
}

function sellerIdOf(authentication: Exclude<AuthenticationResult, { response: Response }>): string | null {
  return authentication.authorization.sellerId ?? null;
}

function findValidSimulatedSession(
  paymentCollection: StorePaymentCollection,
): StorePaymentSession | undefined {
  return paymentCollection.payment_sessions?.find((session) =>
    session.provider_id === SIMULATED_PAYMENT_PROVIDER_ID &&
    session.data?.payment_mode === "simulated" &&
    session.data?.test_data === true &&
    session.amount === paymentCollection.amount,
  );
}

/** Cart metadata key holding the per-seller delivery lines applied by this API. */
const CART_DELIVERY_LINES_KEY = "delivery_lines";
const CART_DELIVERY_PINCODE_KEY = "delivery_pincode";
const CART_FULFILMENT_MODE_KEY = "fulfilment_mode";
const CART_PICKUP_KEY = "pickup";
/** Buyer pincode the pickup decision was resolved against (Phase B). */
const CART_PICKUP_PINCODE_KEY = "pickup_customer_pincode";
/**
 * Private resolved pickup-point snapshot (full address, phone, point identity).
 * Never returned in public cart responses; copied privately onto the order snapshot.
 */
const CART_PICKUP_PRIVATE_KEY = "pickup_private";

/**
 * Seller-location pickup for v1. The seller's street address is deliberately not exposed at
 * checkout; the confirmed order carries the collection window and the postcode is shared with
 * the buyer in the confirmation message.
 */
export const PICKUP_LOCATION = {
  city: "Banswara",
  province: "Rajasthan",
  postal_code: "327001",
  hours: "10:00-19:00",
  country_code: "in",
} as const;

/** Placeholder street line for pickup carts; never the real seller address. */
export const PICKUP_ADDRESS_PLACEHOLDER =
  "Pickup from seller — address shared after order";

export const PICKUP_ADDRESS_NOTE =
  "The seller will share the exact pickup address after order confirmation.";

export type FulfilmentMode = "delivery" | "pickup";

/**
 * Where the pickup point came from: coverage (`exact`, `pincode_default`, `seller_default`),
 * a product-assigned pickup point used in pilot/unconfigured mode (`product`), or the v1 location.
 */
export type PickupSource =
  | "product"
  | "exact"
  | "sku_default"
  | "pincode_default"
  | "seller_default"
  | "legacy";

/** Private resolved point details stored on the cart and order snapshot only. */
export type CartPickupPrivate = {
  point_id: string | null;
  point_code: string | null;
  point_name: string | null;
  address_1: string | null;
  address_2: string | null;
  city: string;
  state: string;
  postal_code: string;
  phone: string | null;
  hours: string;
  seller_id: string | null;
  source: PickupSource;
  batch_id: string | null;
  customer_pincode: string | null;
  coverage_mode: "legacy" | "pilot" | "enforced";
  resolved_at: string;
};

export type CartPickup = {
  city: string;
  state: string;
  postal_code: string;
  hours: string;
  address_note: string;
  seller_id: string | null;
  seller_name: string | null;
  /** Phase B: the resolved coverage point. Street address stays hidden until handoff. */
  point_id: string | null;
  point_code: string | null;
  point_name: string | null;
  /** Buyer pincode this pickup decision was resolved against. */
  customer_pincode: string | null;
  source: PickupSource;
  /** Coverage upload batch that supplied the point, when there is one. */
  batch_id: string | null;
  coverage_mode: "legacy" | "pilot" | "enforced";
  address_shared_after_order: true;
};

export type DeliveryLine = {
  seller_id: string | null;
  seller_name?: string | null;
  option_id: string | null;
  name: string;
  amount: number;
  status: "applied" | "unavailable";
};

export type CartDelivery = {
  pincode: string | null;
  lines: DeliveryLine[];
  total: number;
};

/**
 * One flat Delivery option per seller (U-009 D4). The cart stores the resolved
 * lines in metadata so every cart response can render the per-seller fee
 * without a second upstream call.
 */
function deliveryFromMetadata(cart: StoreCart): CartDelivery {
  const raw = cart.metadata?.[CART_DELIVERY_LINES_KEY];
  const lines: DeliveryLine[] = Array.isArray(raw)
    ? (raw as DeliveryLine[]).filter(
        (line) =>
          line &&
          typeof line === "object" &&
          (line.status === "applied" || line.status === "unavailable"),
      )
    : [];
  const pincode =
    typeof cart.metadata?.[CART_DELIVERY_PINCODE_KEY] === "string"
      ? (cart.metadata?.[CART_DELIVERY_PINCODE_KEY] as string)
      : null;
  return {
    pincode,
    lines,
    total: lines.reduce(
      (sum, line) => sum + (line.status === "applied" ? line.amount : 0),
      0,
    ),
  };
}

function cartSellerIds(cart: StoreCart): string[] {
  return [
    ...new Set(
      (cart.items ?? [])
        .map((item) => item.seller_id)
        .filter((sellerId): sellerId is string => typeof sellerId === "string" && sellerId.length > 0),
    ),
  ];
}

/**
 * Resolve the sellers represented by a cart.
 *
 * Store cart lines often omit `seller_id`; the offer behind each line is
 * authoritative. The direct field is preferred when present so a cart with
 * seller metadata avoids an upstream lookup.
 */
async function resolveCartSellerIds(cart: StoreCart): Promise<string[]> {
  const direct = cartSellerIds(cart);
  if (direct.length > 0) return direct;
  const productIds = [
    ...new Set(
      (cart.items ?? [])
        .map((item) => item.product_id)
        .filter((productId): productId is string => typeof productId === "string" && productId.length > 0),
    ),
  ];
  if (productIds.length === 0) return [];
  const offers = await medusa.listOffersByProducts(productIds, config.medusaRegionId);
  const offerById = new Map(offers.map((offer) => [offer.id, offer]));
  return [
    ...new Set(
      (cart.items ?? [])
        .map((item) => {
          const offerId = item.metadata?.offer_id;
          return typeof offerId === "string" ? offerById.get(offerId)?.seller_id : null;
        })
        .filter((sellerId): sellerId is string => typeof sellerId === "string" && sellerId.length > 0),
    ),
  ];
}

function sellerCountFromMetadata(cart: StoreCart): number {
  if (pickupFromMetadata(cart)) return 1;
  return new Set(
    deliveryFromMetadata(cart)
      .lines.map((line) => line.seller_id)
      .filter((sellerId): sellerId is string => typeof sellerId === "string" && sellerId.length > 0),
  ).size;
}

function fulfilmentModeOf(cart: StoreCart): FulfilmentMode {
  return cart.metadata?.[CART_FULFILMENT_MODE_KEY] === "pickup" ? "pickup" : "delivery";
}

function pickupFromMetadata(cart: StoreCart): CartPickup | null {
  const raw = cart.metadata?.[CART_PICKUP_KEY];
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const value = raw as Record<string, unknown>;
  const source = value.source;
  const coverageMode = value.coverage_mode;
  return {
    city: typeof value.city === "string" ? value.city : PICKUP_LOCATION.city,
    state: typeof value.state === "string" ? value.state : PICKUP_LOCATION.province,
    postal_code:
      typeof value.postal_code === "string"
        ? value.postal_code
        : PICKUP_LOCATION.postal_code,
    hours: typeof value.hours === "string" ? value.hours : PICKUP_LOCATION.hours,
    address_note:
      typeof value.address_note === "string" ? value.address_note : PICKUP_ADDRESS_NOTE,
    seller_id: typeof value.seller_id === "string" ? value.seller_id : null,
    seller_name: typeof value.seller_name === "string" ? value.seller_name : null,
    point_id: typeof value.point_id === "string" ? value.point_id : null,
    point_code: typeof value.point_code === "string" ? value.point_code : null,
    point_name: typeof value.point_name === "string" ? value.point_name : null,
    customer_pincode:
      typeof value.customer_pincode === "string" ? value.customer_pincode : null,
    source:
      source === "product" ||
      source === "exact" ||
      source === "pincode_default" ||
      source === "seller_default"
        ? source
        : "legacy",
    batch_id: typeof value.batch_id === "string" ? value.batch_id : null,
    coverage_mode:
      coverageMode === "pilot" || coverageMode === "enforced"
        ? coverageMode
        : "legacy",
    address_shared_after_order: true,
  };
}

function pickupPrivateFromMetadata(cart: StoreCart): CartPickupPrivate | null {
  const raw = cart.metadata?.[CART_PICKUP_PRIVATE_KEY];
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const value = raw as Record<string, unknown>;
  const source = value.source;
  const coverageMode = value.coverage_mode;
  return {
    point_id: typeof value.point_id === "string" ? value.point_id : null,
    point_code: typeof value.point_code === "string" ? value.point_code : null,
    point_name: typeof value.point_name === "string" ? value.point_name : null,
    address_1: typeof value.address_1 === "string" ? value.address_1 : null,
    address_2: typeof value.address_2 === "string" ? value.address_2 : null,
    city: typeof value.city === "string" ? value.city : PICKUP_LOCATION.city,
    state: typeof value.state === "string" ? value.state : PICKUP_LOCATION.province,
    postal_code:
      typeof value.postal_code === "string"
        ? value.postal_code
        : PICKUP_LOCATION.postal_code,
    phone: typeof value.phone === "string" ? value.phone : null,
    hours: typeof value.hours === "string" ? value.hours : PICKUP_LOCATION.hours,
    seller_id: typeof value.seller_id === "string" ? value.seller_id : null,
    source:
      source === "product" ||
      source === "exact" ||
      source === "pincode_default" ||
      source === "seller_default"
        ? source
        : "legacy",
    batch_id: typeof value.batch_id === "string" ? value.batch_id : null,
    customer_pincode:
      typeof value.customer_pincode === "string" ? value.customer_pincode : null,
    coverage_mode:
      coverageMode === "pilot" || coverageMode === "enforced"
        ? coverageMode
        : "legacy",
    resolved_at:
      typeof value.resolved_at === "string" ? value.resolved_at : new Date().toISOString(),
  };
}

/** Cart metadata safe for public responses: never expose the private pickup snapshot. */
function publicCartMetadata(
  metadata: Record<string, unknown> | null | undefined,
): Record<string, unknown> | null {
  if (!metadata) return metadata ?? null;
  if (!(CART_PICKUP_PRIVATE_KEY in metadata)) return metadata;
  const copy = { ...metadata };
  delete copy[CART_PICKUP_PRIVATE_KEY];
  return copy;
}

/** Strip internal product fulfilment assignments from any nested product metadata on cart lines. */
function sanitizeCartItemForPublic<T extends Record<string, unknown>>(item: T): T {
  const copy: Record<string, unknown> = { ...item };
  const variant = (item as { variant?: Record<string, unknown> }).variant;
  if (variant && typeof variant === "object" && !Array.isArray(variant)) {
    const product = (variant as { product?: Record<string, unknown> }).product;
    if (product && typeof product === "object" && !Array.isArray(product)) {
      copy.variant = {
        ...variant,
        product: {
          ...product,
          metadata: sanitizePublicProductMetadata(product.metadata),
        },
      };
    }
  }
  const product = (item as { product?: Record<string, unknown> }).product;
  if (product && typeof product === "object" && !Array.isArray(product)) {
    copy.product = {
      ...product,
      metadata: sanitizePublicProductMetadata(product.metadata),
    };
  }
  return copy as T;
}

/**
 * Stable cart view for the storefront.
 *
 * Medusa exposes the arithmetic but nests line adjustments under each item. The UI needs one
 * predictable shape: applied codes, a discount total and a flat adjustment list, so it can show
 * "you save X" without recomputing money from item internals.
 */
function channelOfCart(cart: StoreCart): "b2c" | "b2b" {
  const value = cart.metadata?.channel;
  return value === "b2b" || value === "b2b_web" || value === "b2b_app" ? "b2b" : "b2c";
}

function composeCartView(
  cart: StoreCart,
  fulfilment?: CartFulfilmentEvaluation | null,
  codAllowed = false,
) {
  const itemSubtotal = itemSubtotalMinor(cart);
  const items = (cart.items ?? []).map((item) => ({
    ...sanitizeCartItemForPublic(item),
    // Medusa amounts are scaled into the API's minor-unit contract here; clients keep dividing by 100.
    unit_price: medusaToMinorOr(item.unit_price),
    subtotal: medusaToMinorOr(item.subtotal),
    total: medusaToMinorOr(item.total),
    adjustments: (item.adjustments ?? []).map((adjustment) => ({
      code: adjustment.code ?? null,
      amount: Math.abs(medusaToMinorOr(adjustment.amount)),
      label: adjustment.description ?? adjustment.code ?? "Discount",
    })),
  }));
  // U-003: FLAT5 is a normal code promotion applied by this API, so the engine reports it as
  // non-automatic. The cart view carries the store-applied marker from cart metadata, which is
  // what lets the app offer an honest remove action.
  const autoCode = automaticOfferCode(cart);
  const promotions = cartPromotions(cart).map((promotion) => ({
    code: promotion.code,
    label: promotionLabel(promotion.code),
    is_automatic:
      Boolean(promotion.is_automatic) ||
      (autoCode !== null && promotion.code.toLowerCase() === autoCode.toLowerCase()),
  }));
  const pickup = pickupFromMetadata(cart);
  return {
    ...cart,
    metadata: publicCartMetadata(cart.metadata),
    items,
    delivery: deliveryFromMetadata(cart),
    fulfilment_mode: fulfilmentModeOf(cart),
    pickup,
    pickup_coverage_mode: config.pickupCoverageMode,
    pickup_eligible: fulfilment
      ? fulfilment.pickup.eligible
      : pickup !== null || sellerCountFromMetadata(cart) === 1,
    delivery_eligible: fulfilment ? fulfilment.delivery.eligible : true,
    cod_allowed: codAllowed,
    ...(fulfilment
      ? {
          fulfilment: {
            selected_mode: fulfilmentModeOf(cart),
            delivery: fulfilment.delivery,
            pickup: fulfilment.pickup,
            lines: fulfilment.lines.map((line) => ({
              line_id: line.line_id,
              product_id: line.product_id,
              variant_id: line.variant_id,
              sku: line.sku,
              offer_id: line.offer_id,
              seller_id: line.seller_id,
              mode: line.mode,
              configuration_error: line.configuration_error,
              has_pickup_point: Boolean(line.pin_id),
            })),
          },
        }
      : {}),
    seller_count: fulfilment ? fulfilment.sellerIds.length : sellerCountFromMetadata(cart),
    total: medusaToMinorOr(cart.total),
    shipping_total: medusaToMinorOr(cart.shipping_total),
    // Stable storefront semantics: "subtotal" is products only. Preserve the
    // engine's shipping-inclusive subtotal separately for audit/debugging.
    subtotal: itemSubtotal,
    item_subtotal: itemSubtotal,
    engine_subtotal: medusaToMinorOr(cart.subtotal),
    promotions,
    auto_offer:
      autoCode !== null && promotions.some((promotion) => promotion.is_automatic)
        ? { code: autoCode, label: promotionLabel(autoCode), removable: true }
        : null,
    discount_total: medusaToMinorOr(cart.discount_total),
    item_discount_total: medusaToMinorOr(cart.item_discount_total),
    shipping_discount_total: medusaToMinorOr(cart.shipping_discount_total),
    adjustments: items.flatMap((item) =>
      item.adjustments.map((adjustment) => ({
        ...adjustment,
        target: "item" as const,
        line_item_id: item.id,
      })),
    ),
  };
}

/** Code the Experience API applies on the customer's behalf (U-003 D5: FLAT5, shown as Flat5%). */
const AUTOMATIC_OFFER_CODE = "FLAT5";
/** Cart metadata: the code this API applied automatically, or null once the customer chooses. */
const AUTOMATIC_OFFER_APPLIED_KEY = "auto_offer_applied_code";
/** Cart metadata: the customer removed or replaced the offer, so it must not return (D2). */
const AUTOMATIC_OFFER_OPT_OUT_KEY = "auto_offer_opt_out";
/** Display labels where the engine code is not the customer-facing label. */
const PROMOTION_LABELS: Record<string, string> = { FLAT5: "Flat5%" };

function promotionLabel(code: string): string {
  return PROMOTION_LABELS[code.toUpperCase()] ?? code;
}

function automaticOfferCode(cart: StoreCart): string | null {
  const value = cart.metadata?.[AUTOMATIC_OFFER_APPLIED_KEY];
  return typeof value === "string" && value ? value : null;
}

type CartPromotion = NonNullable<StoreCart["promotions"]>[number];

/**
 * Applied promotions, dropping entries Medusa can no longer resolve.
 *
 * Deleting a promotion leaves its id on open carts; the store API then returns
 * `promotions: [null]`. Mapping that crashed the cart view with a 502, so every
 * reader filters the holes first.
 */
function cartPromotions(cart: StoreCart): CartPromotion[] {
  return (cart.promotions ?? []).filter(
    (promotion): promotion is CartPromotion => Boolean(promotion),
  );
}

function appliedPromotionCodes(cart: StoreCart): string[] {
  return [...new Set(cartPromotions(cart).map((promotion) => promotion.code))];
}

function hasPromotionCode(cart: StoreCart, code: string): boolean {
  return cartPromotions(cart).some(
    (promotion) => promotion.code.toLowerCase() === code.toLowerCase(),
  );
}

/** Cart metadata plus the offer state a write is about to persist. */
function offerMetadata(
  cart: StoreCart,
  state: { appliedCode: string | null; optedOut: boolean },
): Record<string, unknown> {
  return {
    ...(cart.metadata ?? {}),
    [AUTOMATIC_OFFER_APPLIED_KEY]: state.appliedCode,
    [AUTOMATIC_OFFER_OPT_OUT_KEY]: state.optedOut,
  };
}

/**
 * Apply FLAT5 to a cart that has lines and no offer yet (U-003).
 *
 * The engine cannot make an automatic promotion removable: it re-applies it on every
 * recalculation. So the API owns the "automatic" behaviour and records the applied code in cart
 * metadata. A failed apply never blocks the cart; the view only advertises what the engine
 * actually granted.
 */
async function applyAutomaticOffer(cartId: string, cart: StoreCart): Promise<StoreCart> {
  if ((cart.items ?? []).length === 0) return cart;
  if (cartPromotions(cart).length > 0) return cart;
  if (cart.metadata?.[AUTOMATIC_OFFER_OPT_OUT_KEY] === true) return cart;
  try {
    const applied = await medusa.addPromotion(cartId, AUTOMATIC_OFFER_CODE);
    if (!hasPromotionCode(applied, AUTOMATIC_OFFER_CODE)) return cart;
    const metadata = offerMetadata(
      { ...cart, ...applied, metadata: { ...(cart.metadata ?? {}), ...(applied.metadata ?? {}) } },
      { appliedCode: AUTOMATIC_OFFER_CODE, optedOut: false },
    );
    try {
      await medusa.updateCartMetadata(cartId, metadata);
    } catch {
      // The engine already granted the discount; a metadata write failure must not hide it.
    }
    return { ...applied, metadata };
  } catch {
    return cart;
  }
}

/** Maps an engine rejection onto a reason the customer UI can explain. */
function promotionRejectionReason(message: string): string {
  const m = message.toLowerCase();
  if (m.includes("not found") || m.includes("does not exist") || m.includes("invalid")) {
    return "not_found";
  }
  if (m.includes("expired") || m.includes("not started") || m.includes("has not started")) {
    return "expired";
  }
  if (m.includes("limit") || m.includes("usage")) return "usage_limit";
  return "not_eligible";
}

/**
 * Stable, non-enumerable customer-facing order reference.
 *
 * Medusa/Mercur merchant numbers (#G110/#127) are only served on the admin API, which the Experience
 * API cannot read without an operator session. Until the backend returns `display_id` on completion,
 * the customer reference is derived deterministically from the order group so it survives retries and
 * is safe to quote to support alongside the internal group id.
 */
function customerOrderReference(
  orderGroupId: string,
  createdAt?: string | null,
): string {
  const day = (createdAt ?? new Date().toISOString()).slice(2, 10).replace(/-/g, "");
  const digest = createHash("sha256").update(orderGroupId).digest();
  const alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
  let suffix = "";
  for (let i = 0; i < 6; i += 1) suffix += alphabet[digest[i] % 32];
  return `BK-${day}-${suffix}`;
}

/**
 * Buyer-visible money and reference for a correlated order.
 *
 * Amounts are stored at completion in the API's minor-unit convention. Legacy rows written before
 * that (older than this change) carry only the group total, so the summary degrades to a total and
 * null line components rather than inventing subtotal or shipping values.
 */
function orderMoneySummary(ref: {
  medusa_order_group?: Record<string, unknown> | null;
}): {
  order_number: string | null;
  subtotal_minor: number | null;
  shipping_minor: number | null;
  discount_minor: number | null;
  total_minor: number | null;
  currency_code: string;
} {
  const group = ref.medusa_order_group ?? null;
  const amounts =
    group && typeof group.amounts === "object" && group.amounts !== null
      ? (group.amounts as Record<string, unknown>)
      : null;
  const minor = (value: unknown): number | null =>
    typeof value === "number" && Number.isFinite(value) ? value : null;
  const groupId = group ? String(group.id ?? "") : "";
  const createdAt = group ? String(group.created_at ?? "") : "";
  const stored = group ? String(group.customer_reference ?? "") : "";
  return {
    order_number:
      stored || (groupId ? customerOrderReference(groupId, createdAt || null) : null),
    subtotal_minor: minor(amounts?.subtotal),
    shipping_minor: minor(amounts?.shipping),
    discount_minor: minor(amounts?.discount),
    total_minor: minor(amounts?.total) ?? minor(group?.total),
    currency_code: String(group?.currency_code ?? "inr").toUpperCase(),
  };
}

/** Minimal read-only operator console (staging) served as a static HTML page. */
function opsPageForEnvironment(): string {
  const html = opsPage();
  const env = (process.env.BUILDKART_ENVIRONMENT ?? "").trim();
  if (env !== "production") return html;
  return html
    .replace(/<title>[^<]*<\/title>/, "<title>BazarBee Ops — Production</title>")
    .replace(/(<span class="badge">)[^<]*(<\/span>)/, "$1production$2");
}

function opsPage(): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>BazarBee Ops — Staging</title>
<style>
  body { font-family: ui-sans-serif, system-ui, sans-serif; margin: 2rem; color: #111; }
  h1 { font-size: 1.25rem; }
  .badge { font-size: .75rem; background: #fde68a; color: #713f12; padding: .15rem .5rem; border-radius: 999px; vertical-align: middle; }
  h2 { font-size: 1rem; margin-top: 2rem; border-bottom: 1px solid #e5e7eb; padding-bottom: .25rem; }
  table { border-collapse: collapse; width: 100%; font-size: .85rem; }
  th, td { text-align: left; padding: .5rem .6rem; border-bottom: 1px solid #e5e7eb; }
  th { color: #6b7280; font-weight: 600; }
  .ok { color: #15803d; } .warn { color: #b45309; } .empty { color: #6b7280; }
  code { background: #f3f4f6; padding: .1rem .3rem; border-radius: .25rem; font-size: .8rem; }
</style>
</head>
<body>
<h1>BazarBee Ops Console <span class="badge">staging · simulated payment</span></h1>
<section>
  <h2>Correlated orders</h2>
  <div id="orders">Loading…</div>
</section>
<section>
  <h2>Integration exceptions</h2>
  <div id="exceptions">Loading…</div>
</section>
<script>
async function load() {
  try {
    const [orders, exceptions] = await Promise.all([
      fetch('/v1/admin/orders').then(r => r.json()),
      fetch('/v1/ops/integration-exceptions').then(r => r.json()),
    ]);
    renderOrders(orders.items || []);
    renderExceptions(exceptions.items || []);
  } catch (e) {
    document.getElementById('orders').textContent = 'Failed to load: ' + e;
  }
}
function renderOrders(items) {
  const el = document.getElementById('orders');
  if (!items.length) { el.innerHTML = '<p class="empty">No orders yet — complete a checkout to see a correlated order.</p>'; return; }
  el.innerHTML = '<table><thead><tr><th>Order ref</th><th>Order group</th><th>Reservation</th><th>Reconciled</th></tr></thead><tbody>' +
    items.map(o => {
      const ok = o.reconciled ? '<span class="ok">yes</span>' : '<span class="warn">no</span>';
      return '<tr><td><code>' + esc(o.order_id) + '</code></td><td><code>' + esc(o.medusa_order_group_id || '—') + '</code></td><td><code>' + esc(o.reservation_id || '—') + '</code></td><td>' + ok + '</td></tr>';
    }).join('') + '</tbody></table>';
}
function renderExceptions(items) {
  const el = document.getElementById('exceptions');
  if (!items.length) { el.innerHTML = '<p class="empty">No integration exceptions recorded.</p>'; return; }
  el.innerHTML = '<table><thead><tr><th>Type</th><th>Aggregate</th><th>Occurred</th></tr></thead><tbody>' +
    items.map(e => '<tr><td><code>' + esc(e.event_type) + '</code></td><td><code>' + esc(e.aggregate_id) + '</code></td><td>' + esc(e.occurred_at) + '</td></tr>').join('') + '</tbody></table>';
}
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c])); }
load();
setInterval(load, 5000);
</script>
</body>
</html>`;
}

/**
 * Superadmin pickup coverage console.
 *
 * The page is intentionally self-contained: it uses the existing ops session
 * cookie, reads the two CSV files in the browser and posts their text to the
 * superadmin-only JSON endpoints. No coverage row is written until Commit.
 */
function pickupCoveragePage(): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>BazarBee Ops — Pickup coverage</title>
<style>
  body { font-family: ui-sans-serif, system-ui, sans-serif; margin: 2rem; color: #111; max-width: 1100px; }
  h1 { font-size: 1.25rem; }
  .badge { font-size: .75rem; background: #dbeafe; color: #1e3a8a; padding: .15rem .5rem; border-radius: 999px; vertical-align: middle; }
  h2 { font-size: 1rem; margin-top: 2rem; border-bottom: 1px solid #e5e7eb; padding-bottom: .25rem; }
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 1rem; }
  label { display: block; font-size: .85rem; color: #374151; margin: .4rem 0 .2rem; }
  input[type=file], select, textarea { width: 100%; box-sizing: border-box; }
  button { margin-top: .75rem; margin-right: .5rem; padding: .5rem .9rem; border: 1px solid #111; background: #111; color: #fff; border-radius: .35rem; cursor: pointer; }
  button.secondary { background: #fff; color: #111; }
  button:disabled { opacity: .45; cursor: not-allowed; }
  a { color: #1d4ed8; }
  pre { background: #f9fafb; border: 1px solid #e5e7eb; border-radius: .35rem; padding: .75rem; overflow: auto; max-height: 420px; font-size: .78rem; }
  table { border-collapse: collapse; width: 100%; font-size: .82rem; }
  th, td { text-align: left; padding: .45rem .5rem; border-bottom: 1px solid #e5e7eb; vertical-align: top; }
  th { color: #6b7280; font-weight: 600; }
  .muted { color: #6b7280; font-size: .82rem; }
  .ok { color: #15803d; }
  .warn { color: #b45309; }
  .err { color: #b91c1c; }
</style>
</head>
<body>
<h1>Pickup coverage <span class="badge">superadmin</span></h1>
<p class="muted">
  A row means: for a buyer in <code>customer_pincode</code>, this seller can hand over
  <code>sku</code> at <code>point_code</code>. Use <code>*</code> for a seller+pincode
  default (<code>sku=*</code>) or the seller global default
  (<code>sku=*</code>, <code>customer_pincode=*</code>). Exact rows override defaults.
</p>

<section>
  <h2>Upload</h2>
  <div class="grid">
    <div>
      <label for="points">Pickup points CSV</label>
      <input id="points" type="file" accept=".csv,text/csv" />
    </div>
    <div>
      <label for="coverage">Coverage CSV</label>
      <input id="coverage" type="file" accept=".csv,text/csv" />
    </div>
  </div>
  <label for="mode">Commit mode</label>
  <select id="mode">
    <option value="replace">Replace coverage for sellers in the file</option>
    <option value="merge">Merge / upsert only</option>
  </select>
  <div>
    <button id="preview">Preview</button>
    <button id="commit" class="secondary" disabled>Commit</button>
    <a href="/v1/ops/pickup-coverage/template?type=points">Points template</a> ·
    <a href="/v1/ops/pickup-coverage/template?type=coverage">Coverage template</a> ·
    <a href="/v1/ops/pickup-coverage/export?type=points">Export points</a> ·
    <a href="/v1/ops/pickup-coverage/export?type=coverage">Export coverage</a>
  </div>
  <pre id="output">Choose the CSV files and preview. Nothing is written until Commit.</pre>
</section>

<section>
  <h2>Recent uploads</h2>
  <div id="batches">Loading…</div>
</section>

<script>
let previewOk = false;
const output = document.getElementById('output');
const commitButton = document.getElementById('commit');

function esc(value) {
  return String(value == null ? '' : value).replace(/[&<>"]/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
  });
}
async function readFile(input) {
  const file = input.files && input.files[0];
  return file ? await file.text() : '';
}
async function payload() {
  return {
    pointsCsv: await readFile(document.getElementById('points')),
    coverageCsv: await readFile(document.getElementById('coverage')),
    mode: document.getElementById('mode').value,
  };
}
async function post(path, body) {
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const text = await response.text();
  let parsed = null;
  try { parsed = JSON.parse(text); } catch (_) {}
  return { response: response, body: parsed, text: text };
}
function show(value) {
  output.textContent = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
}
document.getElementById('preview').addEventListener('click', async function () {
  previewOk = false;
  commitButton.disabled = true;
  show('Validating…');
  try {
    const result = await post('/v1/ops/pickup-coverage/preview', await payload());
    if (!result.response.ok) {
      show(result.body || result.text);
      return;
    }
    previewOk = !(result.body.errors && result.body.errors.length);
    commitButton.disabled = !previewOk;
    show(result.body);
  } catch (error) {
    show(String(error));
  }
});
commitButton.addEventListener('click', async function () {
  if (!previewOk) return;
  if (!confirm('Commit this coverage? Sellers in the file will be replaced when mode is replace.')) return;
  commitButton.disabled = true;
  show('Committing…');
  try {
    const result = await post('/v1/ops/pickup-coverage/commit', await payload());
    show(result.body || result.text);
    if (result.response.ok) {
      previewOk = false;
      loadBatches();
    } else {
      commitButton.disabled = false;
    }
  } catch (error) {
    commitButton.disabled = false;
    show(String(error));
  }
});
async function loadBatches() {
  const el = document.getElementById('batches');
  try {
    const response = await fetch('/v1/ops/pickup-coverage/batches');
    const data = await response.json();
    if (!response.ok) throw new Error(data.detail || data.title || 'Could not load batches');
    const rows = data.items || [];
    if (!rows.length) { el.innerHTML = '<p class="muted">No uploads yet.</p>'; return; }
    el.innerHTML = '<table><thead><tr><th>Batch</th><th>Status</th><th>Mode</th><th>Sellers</th><th>Rows</th><th>Coverage</th><th>Uploaded</th><th></th></tr></thead><tbody>' +
      rows.map(function (batch) {
        const rollback = batch.status === 'committed'
          ? '<button class="secondary" style="margin:0;padding:.25rem .5rem" data-rollback="' + esc(batch.id) + '">Rollback</button>'
          : '';
        return '<tr><td><code>' + esc(batch.id) + '</code></td><td>' + esc(batch.status) + '</td><td>' + esc(batch.mode) + '</td><td>' + esc((batch.sellers || []).join(', ')) + '</td><td>' + esc(batch.rows_valid) + '</td><td>+' + esc(batch.coverage_upserted) + ' / -' + esc(batch.coverage_removed) + '</td><td>' + esc(batch.uploaded_at) + '<br><span class="muted">' + esc(batch.uploaded_by || '') + '</span></td><td>' + rollback + '</td></tr>';
      }).join('') + '</tbody></table>';
    el.querySelectorAll('[data-rollback]').forEach(function (button) {
      button.addEventListener('click', async function () {
        const id = button.getAttribute('data-rollback');
        if (!confirm('Roll back batch ' + id + '? Current coverage for its sellers will be replaced by the previous snapshot.')) return;
        const result = await post('/v1/ops/pickup-coverage/batches/' + encodeURIComponent(id) + '/rollback', {});
        show(result.body || result.text);
        loadBatches();
      });
    });
  } catch (error) {
    el.innerHTML = '<p class="err">' + esc(String(error)) + '</p>';
  }
}
loadBatches();
</script>
</body>
</html>`;
}

const MAX_PICKUP_CSV_BYTES = 5 * 1024 * 1024;

type PickupCsvBody = {
  pointsCsv: string;
  coverageCsv: string;
  mode: "replace" | "merge";
  filename: string | null;
};

async function readPickupCsvBody(
  req: Request,
): Promise<{ ok: true; value: PickupCsvBody } | { ok: false; response: Response }> {
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return {
      ok: false,
      response: problem(400, "invalid-request-body", "Expected a JSON body."),
    };
  }
  const pointsCsv = typeof body.pointsCsv === "string" ? body.pointsCsv : "";
  const coverageCsv =
    typeof body.coverageCsv === "string" ? body.coverageCsv : "";
  if (!pointsCsv.trim() && !coverageCsv.trim()) {
    return {
      ok: false,
      response: problem(
        400,
        "empty-upload",
        "Upload a pickup points CSV, a coverage CSV, or both.",
      ),
    };
  }
  const bytes =
    Buffer.byteLength(pointsCsv, "utf8") +
    Buffer.byteLength(coverageCsv, "utf8");
  if (bytes > MAX_PICKUP_CSV_BYTES) {
    return {
      ok: false,
      response: problem(
        413,
        "upload-too-large",
        "The combined CSV upload must be 5 MB or smaller.",
      ),
    };
  }
  return {
    ok: true,
    value: {
      pointsCsv,
      coverageCsv,
      mode: body.mode === "merge" ? "merge" : "replace",
      filename:
        typeof body.filename === "string" && body.filename.trim()
          ? body.filename.trim().slice(0, 240)
          : null,
    },
  };
}

function pickupPointsExportCsv(
  points: Awaited<ReturnType<PickupStore["listPoints"]>>,
  sellerCodeById: Map<string, string>,
): string {
  const header = [
    "seller_code",
    "point_code",
    "point_name",
    "address_1",
    "address_2",
    "city",
    "state",
    "point_pincode",
    "phone",
    "hours",
    "active",
  ];
  const lines = points.map((point) =>
    [
      sellerCodeById.get(point.seller_id) ?? point.seller_id,
      point.code,
      point.name,
      point.address_1,
      point.address_2 ?? "",
      point.city,
      point.state,
      point.pincode,
      point.phone ?? "",
      point.hours,
      point.active ? "true" : "false",
    ]
      .map(csvCell)
      .join(","),
  );
  return [header.join(","), ...lines].join("\n") + "\n";
}

function pickupCoverageExportCsv(
  coverage: Awaited<ReturnType<PickupStore["listCoverage"]>>,
  points: Awaited<ReturnType<PickupStore["listPoints"]>>,
  sellerCodeById: Map<string, string>,
): string {
  const pointById = new Map(points.map((point) => [point.id, point]));
  const header = [
    "seller_code",
    "sku",
    "customer_pincode",
    "point_code",
    "active",
  ];
  const lines = coverage.map((row) => {
    const point = pointById.get(row.pickup_point_id);
    return [
      sellerCodeById.get(row.seller_id) ?? row.seller_id,
      row.sku ?? "*",
      row.customer_pincode ?? "*",
      point?.code ?? "",
      row.active ? "true" : "false",
    ]
      .map(csvCell)
      .join(",");
  });
  return [header.join(","), ...lines].join("\n") + "\n";
}

async function completeCanonicalCart(input: {
  cartId: string;
  regionId: string;
  cid: string;
  ownerUserId?: string;
  guest?: { email: string; mobile: string };
  payment?: {
    collectionId: string;
    sessionId: string;
    providerId: string;
    providerPaymentId?: string;
    providerStatus?: string;
    /** Prepaid gateway or seller-collected cash. */
    method?: "prepaid" | "cod";
    expectedMinor?: number;
  };
}): Promise<Response> {
  const { cartId, regionId, cid, ownerUserId, guest, payment } = input;
  return correlation.withCheckoutLock(cartId, async () => {
    // Mercur 2.3.4's split workflow can create a second group if invoked again after success.
    // Stop retries here and return the first persisted canonical completion snapshot.
    const existingCompletion = await correlation.get(cartId);
    if (existingCompletion?.medusa_order_group_id) {
      const existingGroup = existingCompletion.medusa_order_group as
        | Record<string, unknown>
        | null;
      const existingAmounts = (existingGroup?.amounts ?? {}) as Record<string, unknown>;
      return json({
        type: "order_group",
        order_group: existingCompletion.medusa_order_group ?? {
          id: existingCompletion.medusa_order_group_id,
          cart_id: cartId,
        },
        order_number: (existingGroup?.customer_reference as string | undefined) ?? null,
        total_minor: existingAmounts.total ?? null,
        payment: existingCompletion.payment_evidence,
        environment: config.environment,
        test_data:
          (existingCompletion.payment_evidence as { test_data?: boolean } | null)?.test_data ===
          true,
        payment_mode: config.paymentAdapterMode,
        correlation_id: cid,
        idempotent_replay: true,
      });
    }

    let cart = await medusa.getCart(cartId);
    // Revalidate fulfilment immediately before order creation. Eligibility or the
    // resolved pickup point may have changed after the buyer's quote.
    const initialFulfilmentMode = fulfilmentModeOf(cart);
    const revalidationPincode =
      initialFulfilmentMode === "pickup"
        ? pickupPincodeForCart(cart)
        : cart.shipping_address?.postal_code ?? null;
    const evaluation = await evaluateCartFulfilmentFor(cart, {
      channel: channelOfCart(cart),
      pincode: revalidationPincode,
    });
    if (initialFulfilmentMode === "pickup") {
      const refusal = fulfilmentErrorCode(evaluation);
      const decision = evaluation.pickupDecision;
      if (refusal || !decision || decision.action === "refuse") {
        return problem(
          409,
          "fulfilment-changed",
          refusal?.message ??
            "Pickup is no longer available for this cart. Refresh checkout and try again.",
        );
      }
      const sellerId = evaluation.sellerIds[0];
      const sellerNames = await medusa.listSellerNames();
      const sellerName = sellerNames[sellerId] ?? pickupFromMetadata(cart)?.seller_name ?? null;
      const freshPickup = pickupFromDecision({
        decision,
        sellerId,
        sellerName,
        customerPincode: revalidationPincode,
      });
      const stored = pickupFromMetadata(cart);
      const changed =
        !stored ||
        stored.point_id !== freshPickup.point_id ||
        stored.point_name !== freshPickup.point_name ||
        stored.city !== freshPickup.city ||
        stored.state !== freshPickup.state ||
        stored.postal_code !== freshPickup.postal_code ||
        stored.hours !== freshPickup.hours ||
        stored.source !== freshPickup.source;
      if (changed) {
        const options = await medusa
          .listShippingOptions(cartId)
          .catch(() => [] as StoreShippingOption[]);
        const option = pickupOptionForSeller(options, sellerId);
        cart = await applyPickupDecisionToCart({
          cart,
          decision,
          optionId: option?.id ?? null,
          sellerId,
          sellerName,
          customerPincode: revalidationPincode,
        });
      }
    } else {
      const deliveryError = deliveryIneligibleError(evaluation);
      if (deliveryError) {
        return problem(409, "fulfilment-changed", deliveryError.message);
      }
    }
    const isCod = input.payment?.method === "cod";
    const paymentMode = input.payment ? (isCod ? "cod" : "provider") : "simulated";
    const fulfilmentMode = fulfilmentModeOf(cart);
    const pickup = pickupFromMetadata(cart);
    const pickupPrivate = pickupPrivateFromMetadata(cart);
    const payAtPickup = fulfilmentMode === "pickup";
    if (!cart.completed_at) {
      await medusa.updateCartMetadata(cartId, {
        ...(cart.metadata ?? {}),
        payment_mode: paymentMode,
        ...(isCod ? { cod_status: "pending" } : {}),
        test_data:
          paymentMode === "simulated" || (isCod && config.environment !== "production"),
      });
    }

    // In provider mode the browser has already created a Razorpay session. Reuse that exact
    // collection/session so completion verifies the payment the buyer actually made.
    let paymentCollection: StorePaymentCollection | undefined;
    let paymentSession: StorePaymentSession | undefined;
    if (input.payment) {
      // The store API does not expose a payment-collection read. Medusa owns the session and
      // completeCart resolves it internally; we only need the ids and the verified Razorpay
      // evidence returned by the caller.
      paymentCollection = {
        id: input.payment.collectionId,
        currency_code: "inr",
        amount: 0,
        payment_sessions: [],
      };
      paymentSession = {
        id: input.payment.sessionId,
        provider_id: input.payment.providerId,
        status: "pending",
        amount: 0,
        data: isCod
          ? {
              payment_mode: "cod",
              provider: "cod",
              cod_status: "pending",
              test_data: config.environment !== "production",
              cod_amount_minor: input.payment.expectedMinor ?? 0,
            }
          : {
              payment_mode: "provider",
              test_data: Boolean(config.razorpayKeyId?.startsWith("rzp_test")),
              ...(input.payment.providerPaymentId
                ? { razorpay_payment_id: input.payment.providerPaymentId }
                : {}),
              ...(input.payment.providerStatus
                ? { razorpay_status: input.payment.providerStatus }
                : {}),
            },
      };
    } else {
      // Simulated staging/local path: reuse an amount-matched simulated session on retries so an
      // authorization is never replaced.
      paymentCollection = await medusa.createPaymentCollection(cartId);
      paymentSession = findValidSimulatedSession(paymentCollection);
      if (!paymentSession) {
        paymentCollection = await medusa.createPaymentSession(
          paymentCollection.id,
          SIMULATED_PAYMENT_PROVIDER_ID,
        );
        paymentSession = findValidSimulatedSession(paymentCollection);
      }
    }
    if (!paymentCollection || !paymentSession) {
      throw new Error("The payment session could not be initialized.");
    }

    const result = await medusa.completeCart(cartId);
    if (result.type === "order_group") {
      const paymentIsTest =
        paymentMode === "simulated" || paymentSession.data?.test_data === true;
      const paymentEvidence = {
        payment_collection_id: paymentCollection.id,
        payment_session_id: paymentSession.id,
        provider_id: paymentSession.provider_id,
        payment_mode: paymentMode,
        fulfilment_mode: fulfilmentMode,
        ...(payAtPickup ? { payment_method: "pay_at_pickup" } : {}),
        test_data: paymentIsTest,
        ...(isCod
          ? {
              provider_status: "authorized",
              provider_payment_id: null,
              provider_order_id: null,
              cod_status: "pending",
              expected_minor: input.payment?.expectedMinor ?? medusaToMinor(cart.total),
              collected_minor: 0,
            }
          : paymentMode === "provider"
            ? {
                provider_payment_id: input.payment?.providerPaymentId ?? null,
                provider_order_id: input.payment?.providerPaymentId
                  ? String(cart.metadata?.razorpay_order_id ?? "")
                  : null,
                provider_status: input.payment?.providerStatus ?? null,
              }
            : {}),
      };
      const productIds = [
        ...new Set(
          (cart.items ?? [])
            .map((item) => item.product_id)
            .filter((id): id is string => Boolean(id)),
        ),
      ];
      const completionOffers = await medusa.listOffersByProducts(productIds, regionId);
      const offerById = new Map(completionOffers.map((offer) => [offer.id, offer]));
      const orderGroupPayload = {
        ...(result.order_group ?? {}),
        ...(guest
          ? {
              guest_checkout: true,
              guest_contact: { email: guest.email, mobile: guest.mobile },
            }
          : {}),
        fulfilment_mode: fulfilmentMode,
        ...(payAtPickup
          ? {
              payment_method: "pay_at_pickup",
              pickup,
              // Private full-address snapshot for seller handoff and tax/ops; never
              // included in buyer-facing order responses.
              pickup_private: pickupPrivate,
              pickup_status: "awaiting_pickup",
            }
          : {}),
        destination_postcode:
          (cart as { shipping_address?: StoreAddress }).shipping_address?.postal_code ?? null,
        // Buyer-visible delivery address, stored once at completion so the
        // order page can show where the order ships (B2C + B2B).
        shipping_address:
          (cart as { shipping_address?: StoreAddress }).shipping_address ?? null,
        // Buyer-visible money, stored once at completion in the API's minor-unit convention.
        // Legacy rows without this block fall back to the group total only.
        currency_code: cart.currency_code ?? "inr",
        amounts: {
          subtotal: itemSubtotalMinor(cart),
          shipping: medusaToMinor(cart.shipping_total),
          discount: medusaToMinorOr(cart.discount_total),
          total: medusaToMinor(result.order_group?.total ?? cart.total),
        },
        customer_reference: customerOrderReference(
          result.order_group?.id ?? cartId,
          (result.order_group as { created_at?: string } | undefined)?.created_at ?? null,
        ),
        lines: (cart.items ?? []).map((item) => {
          const offer = item.metadata?.offer_id
            ? offerById.get(item.metadata.offer_id)
            : undefined;
          return {
            line_key: item.id,
            sku: item.sku ?? offer?.sku ?? item.variant_id ?? item.id,
            title: item.product_title ?? item.title,
            quantity: item.quantity,
            unit_price: medusaToMinorOr(item.unit_price),
            product_id: item.product_id ?? null,
            variant_id: item.variant_id ?? null,
            seller_id: item.seller_id ?? offer?.seller_id ?? null,
          };
        }),
      };
      // Reserve every ordered line in Tryton before the completion is recorded. The order is
      // already canonical in Medusa; a failed reservation is surfaced as an ERP mismatch, not
      // as a lost order, so the operator can recover from the reconciliation queue.
      const reservationMoves: Array<{
        move_id: number;
        sku: string;
        quantity: number;
        line_id?: string;
      }> = [];
      // Reuse an explicit /reserve move instead of creating a second Tryton move for the
      // same line. The correlation store correctly refuses to replace an established
      // tryton_move_id with a different one.
      const existingReservation = await reservations.getReservation(cartId);
      const existingLine = existingReservation?.move_id
        ? (cart.items ?? []).find((item) => {
            const offer = item.metadata?.offer_id
              ? offerById.get(item.metadata.offer_id)
              : undefined;
            return (item.sku ?? offer?.sku ?? item.variant_id) === existingReservation.sku;
          })
        : undefined;
      if (existingReservation?.move_id && existingLine) {
        await erp.commit(existingReservation.move_id).catch((error: Error) => {
          console.warn(
            `[experience-api] Tryton commit reuse failed for move ${existingReservation.move_id}:`,
            error.message,
          );
        });
        await reservations.markCommitted(cartId).catch(() => undefined);
        reservationMoves.push({
          move_id: existingReservation.move_id,
          sku: existingReservation.sku,
          quantity: existingLine.quantity,
          line_id: existingLine.id,
        });
      }
      for (const item of cart.items ?? []) {
        if (existingLine && item.id === existingLine.id) continue;
        const offer = item.metadata?.offer_id
          ? offerById.get(item.metadata.offer_id)
          : undefined;
        const sku = item.sku ?? offer?.sku ?? item.variant_id;
        if (!sku) continue;
        try {
          await erp.syncVariant(
            sku,
            item.product_title ?? item.title ?? sku,
            medusaToMinorOr(item.unit_price),
          );
          const moveId = await erp.reserve(`${cartId}:${item.id}`, sku, item.quantity);
          await erp.commit(moveId);
          // Keep the reservation ledger in sync with automatic completion so a later
          // release/re-reserve can find and replace this move.
          await reservations
            .recordReservation(cartId, sku, item.quantity, moveId)
            .catch((error: Error) => {
              console.warn(
                `[experience-api] Reservation record failed for ${sku}:`,
                error.message,
              );
            });
          reservationMoves.push({
            move_id: moveId,
            sku,
            quantity: item.quantity,
            line_id: item.id,
          });
          await events.append({
            event_type: "inventory.reservation_created",
            aggregate_type: "checkout",
            aggregate_id: cartId,
            correlation_id: cid,
            payload: {
              sku,
              quantity: item.quantity,
              tryton_move_id: moveId,
              order_group_id: result.order_group?.id ?? null,
            },
          });
        } catch (error) {
          console.warn(
            `[experience-api] Tryton reservation failed for ${sku}:`,
            (error as Error).message,
          );
        }
      }
      await correlation.link(cartId, {
        orderGroup: result.order_group?.id,
        orderGroupPayload,
        paymentEvidence,
        trytonMove: reservationMoves[0]?.move_id,
        trytonMoves: reservationMoves.length > 0 ? reservationMoves : undefined,
        ...(ownerUserId ? { ownerUserId } : {}),
      });
      await events.appendOrderConfirmed({
        event_type: "order.confirmed",
        aggregate_type: "order_group",
        aggregate_id: result.order_group?.id ?? cartId,
        correlation_id: cid,
        payload: {
          cart_id: cartId,
          order_group: result.order_group,
          lines: orderGroupPayload.lines,
          payment: paymentEvidence,
          ...(guest ? { guest_checkout: true, guest_contact: orderGroupPayload.guest_contact } : {}),
        },
      });
      if (!isCod) {
        void enqueuePrepaidSales({
          orderGroupId: String(result.order_group?.id ?? cartId),
          lines: orderGroupPayload.lines as Array<Record<string, unknown>>,
          date: new Date().toISOString().slice(0, 10),
        }).catch((error: Error) => {
          console.warn(
            "[experience-api] Prepaid Tryton outbox enqueue failed:",
            error.message,
          );
        });
      }
      return json({
        type: "order_group",
        order_group: result.order_group,
        order_number: orderGroupPayload.customer_reference,
        total_minor: orderGroupPayload.amounts.total,
        payment: paymentEvidence,
        environment: config.environment,
        test_data: paymentIsTest,
        payment_mode: paymentMode,
        correlation_id: cid,
      });
    }
    return json({
      type: "cart",
      cart: result.cart,
      error: result.error,
      payment: {
        payment_collection_id: paymentCollection.id,
        payment_session_id: paymentSession.id,
        provider_id: paymentSession.provider_id,
        payment_mode: paymentMode,
        test_data: paymentMode === "simulated" || paymentSession.data?.test_data === true,
      },
      environment: config.environment,
      test_data: paymentMode === "simulated" || paymentSession.data?.test_data === true,
      correlation_id: cid,
    });
  });
}

/** Assemble a guest B2C cart with contact, delivery and one promotion. */
async function prepareGuestCart(input: {
  lines: Array<{ offerId: string; quantity: number }>;
  email: string;
  mobile?: string;
  firstName: string;
  lastName: string;
  address1: string;
  city: string;
  postalCode: string;
  promoCode?: string;
  fulfilment?: FulfilmentMode;
}, onCartCreated?: (cartId: string) => Promise<void>): Promise<StoreCart> {
  const pickup = input.fulfilment === "pickup";
  const cart = await medusa.createCart(config.medusaRegionId, "inr");
  if (onCartCreated) await onCartCreated(cart.id);
  await medusa.updateCartMetadata(cart.id, {
    ...(cart.metadata ?? {}),
    channel: "b2c",
    guest_checkout: true,
    guest_email: input.email,
    ...(input.mobile ? { guest_mobile: input.mobile } : {}),
    ...(pickup ? { [CART_FULFILMENT_MODE_KEY]: "pickup" } : {}),
  });
  for (const line of input.lines) {
    await medusa.addLineItem(cart.id, line.offerId, line.quantity);
  }
  const withOffer = await applyAutomaticOffer(cart.id, await medusa.getCart(cart.id));
  await medusa.updateCartCustomerDetails(cart.id, {
    email: input.email,
    shipping_address: pickup
      ? {
          first_name: input.firstName,
          last_name: input.lastName,
          address_1: PICKUP_ADDRESS_PLACEHOLDER,
          city: PICKUP_LOCATION.city,
          province: PICKUP_LOCATION.province,
          postal_code: PICKUP_LOCATION.postal_code,
          country_code: PICKUP_LOCATION.country_code,
          ...(input.mobile ? { phone: input.mobile } : {}),
        }
      : {
          first_name: input.firstName,
          last_name: input.lastName,
          address_1: input.address1,
          city: input.city,
          postal_code: input.postalCode,
          country_code: "in",
          ...(input.mobile ? { phone: input.mobile } : {}),
        },
  });
  if (input.promoCode) {
    for (const code of appliedPromotionCodes(withOffer)) {
      try {
        await medusa.removePromotion(cart.id, code);
      } catch {
        // The replacement below still validates what the engine actually grants.
      }
    }
    const applied = await medusa.addPromotion(cart.id, input.promoCode);
    if (!hasPromotionCode(applied, input.promoCode)) {
      throw Object.assign(new Error("That promo code is not eligible for this order."), {
        code: "promotion-rejected",
      });
    }
  }
  return pickup
    ? applyPickupForCart(cart.id, input.postalCode)
    : applyDeliveryForCart(cart.id);
}

async function applyDeliveryForCart(cartId: string): Promise<StoreCart> {
  const current = await medusa.getCart(cartId);
  const evaluation = await evaluateCartFulfilmentFor(current, {
    pincode: current.shipping_address?.postal_code ?? null,
    pickupOptionAvailable: null,
  });
  const deliveryError = deliveryIneligibleError(evaluation);
  if (deliveryError) throw deliveryError;
  const options = await medusa.listShippingOptions(cartId);
  // Medusa lists calculated options for every seller in the sales channel, not
  // only the sellers present in this cart. Applying all of them would charge a
  // delivery fee for sellers with no items, so scope to the cart's own sellers.
  const cartSellerIds = new Set(
    (current.items ?? [])
      .map((item) => item.seller_id)
      .filter((sellerId): sellerId is string => Boolean(sellerId)),
  );

  const bySeller = new Map<string, StoreShippingOption[]>();
  for (const option of options) {
    if (cartSellerIds.size > 0 && !cartSellerIds.has(option.seller_id)) {
      continue;
    }
    const list = bySeller.get(option.seller_id) ?? [];
    list.push(option);
    bySeller.set(option.seller_id, list);
  }

  // Medusa adds a method per call; it does not replace one for the same option.
  // Re-resolving delivery on every checkout open therefore stacked identical
  // fees ("Shipping ₹99" five times). Keep the method already applied.
  const appliedOptions = new Map(
    (current.shipping_methods ?? [])
      .filter((method) => Boolean(method.shipping_option_id))
      .map((method) => [method.shipping_option_id as string, method]),
  );

  const lines: DeliveryLine[] = [];
  const sellerNames = await medusa.listSellerNames();
  let cart = current;
  for (const [sellerId, sellerOptions] of bySeller) {
    const option =
      sellerOptions.find(
        (candidate) => candidate.provider_id === "pincode_pincode",
      ) ?? sellerOptions.find((candidate) => /delivery/i.test(candidate.name));
    if (!option) {
      lines.push({
        seller_id: sellerId,
        seller_name: sellerNames[sellerId] ?? null,
        option_id: null,
        name: "Delivery",
        amount: 0,
        status: "unavailable",
      });
      continue;
    }
    const alreadyApplied = appliedOptions.get(option.id);
    if (!alreadyApplied) {
      cart = await medusa.addShippingMethod(cartId, option.id);
    }
    lines.push({
      seller_id: sellerId,
      seller_name: sellerNames[sellerId] ?? null,
      option_id: option.id,
      name: option.name,
      // The applied method is authoritative once it exists: a price change
      // mid-cart must not silently restate what the buyer was charged.
      amount: medusaToMinorOr(alreadyApplied?.amount ?? option.amount),
      status: "applied",
    });
  }

  // The Mercur store shipping-options workflow prices flat options from the
  // Pricing Module and leaves calculated options unpriced, so the applied
  // method on the cart is the authoritative amount for a calculated fee.
  const refreshed = await medusa.getCart(cartId);
  const methods = refreshed.shipping_methods ?? [];
  for (const line of lines) {
    if (!line.option_id) continue;
    const method = methods.find(
      (candidate) => candidate.shipping_option_id === line.option_id,
    );
    if (method) line.amount = medusaToMinorOr(method.amount);
  }

  return medusa.updateCartMetadata(cartId, {
    ...(refreshed.metadata ?? {}),
    [CART_DELIVERY_LINES_KEY]: lines,
    [CART_DELIVERY_PINCODE_KEY]: refreshed.shipping_address?.postal_code ?? null,
    [CART_FULFILMENT_MODE_KEY]: "delivery",
    [CART_PICKUP_KEY]: null,
    [CART_PICKUP_PRIVATE_KEY]: null,
    [CART_PICKUP_PINCODE_KEY]: null,
    pickup_status: null,
  });
}

/**
 * Buyer pincode the pickup decision is resolved against.
 *
 * A pickup cart's Medusa shipping address is the pickup placeholder, so it is
 * only a last resort: the pincode the buyer just entered wins, then the pincode
 * stored when pickup was first applied.
 */
function pickupPincodeForCart(
  cart: StoreCart,
  explicit?: string | null,
): string | null {
  const stored = cart.metadata?.[CART_PICKUP_PINCODE_KEY];
  const addressPincode = cart.shipping_address?.postal_code;
  for (const candidate of [explicit, stored, addressPincode]) {
    if (typeof candidate !== "string") continue;
    const digits = candidate.replace(/\D/g, "");
    if (/^\d{6}$/.test(digits)) return digits;
  }
  return null;
}

/** Cart line SKUs, falling back to the offer attached to each line. */
async function cartPickupSkus(cart: StoreCart): Promise<Array<string | null>> {
  const items = cart.items ?? [];
  const direct = items.map((item) => item.sku ?? null);
  if (direct.every((sku) => typeof sku === "string" && sku.length > 0)) {
    return direct;
  }
  const productIds = [
    ...new Set(
      items
        .map((item) => item.product_id)
        .filter((id): id is string => typeof id === "string" && id.length > 0),
    ),
  ];
  if (productIds.length === 0) return direct;
  const offers = await medusa.listOffersByProducts(productIds, config.medusaRegionId);
  const skuByOffer = new Map(offers.map((offer) => [offer.id, offer.sku ?? null]));
  return items.map(
    (item, index) =>
      direct[index] ?? skuByOffer.get(item.metadata?.offer_id ?? "") ?? null,
  );
}

/** Compose the cart/order public `pickup` object from the pickup decision. */
function pickupFromDecision(input: {
  decision: Extract<PinnedPickupDecision, { action: "point" } | { action: "legacy" }>;
  sellerId: string;
  sellerName: string | null;
  customerPincode: string | null;
}): CartPickup {
  const base: CartPickup = {
    city: PICKUP_LOCATION.city,
    state: PICKUP_LOCATION.province,
    postal_code: PICKUP_LOCATION.postal_code,
    hours: PICKUP_LOCATION.hours,
    address_note: PICKUP_ADDRESS_NOTE,
    seller_id: input.sellerId,
    seller_name: input.sellerName,
    point_id: null,
    point_code: null,
    point_name: null,
    customer_pincode: input.customerPincode,
    source: "legacy",
    batch_id: null,
    coverage_mode: config.pickupCoverageMode,
    address_shared_after_order: true,
  };
  if (input.decision.action !== "point") return base;
  const point = input.decision.point;
  return {
    ...base,
    city: point.city || base.city,
    state: point.state || base.state,
    postal_code: point.pincode || base.postal_code,
    hours: point.hours || base.hours,
    point_id: point.id,
    point_code: point.code,
    point_name: point.name,
    source: input.decision.source,
    batch_id: input.decision.batchId,
  };
}

/** Private full-address snapshot for the order (never returned in public cart payloads). */
function pickupPrivateFromDecision(input: {
  decision: Extract<PinnedPickupDecision, { action: "point" } | { action: "legacy" }>;
  pickup: CartPickup;
}): CartPickupPrivate {
  const { decision, pickup } = input;
  if (decision.action === "point") {
    const point = decision.point;
    return {
      point_id: point.id,
      point_code: point.code,
      point_name: point.name,
      address_1: point.address_1,
      address_2: point.address_2,
      city: point.city || pickup.city,
      state: point.state || pickup.state,
      postal_code: point.pincode || pickup.postal_code,
      phone: point.phone,
      hours: point.hours || pickup.hours,
      seller_id: pickup.seller_id,
      source: decision.source,
      batch_id: decision.batchId,
      customer_pincode: pickup.customer_pincode,
      coverage_mode: config.pickupCoverageMode,
      resolved_at: new Date().toISOString(),
    };
  }
  return {
    point_id: null,
    point_code: null,
    point_name: null,
    address_1: null,
    address_2: null,
    city: pickup.city,
    state: pickup.state,
    postal_code: pickup.postal_code,
    phone: null,
    hours: pickup.hours,
    seller_id: pickup.seller_id,
    source: "legacy",
    batch_id: null,
    customer_pincode: pickup.customer_pincode,
    coverage_mode: config.pickupCoverageMode,
    resolved_at: new Date().toISOString(),
  };
}

// ---------------------------------------------------------------------------
// Fulfilment evaluation helpers (single evaluator used by every cart/checkout path)
// ---------------------------------------------------------------------------

function fulfilmentDeps(): CartFulfilmentDeps {
  return {
    loadProduct: async (productId, channel) => {
      try {
        return await medusa.getProduct(productId, salesChannelIdFor(channel));
      } catch {
        try {
          return await medusa.getProduct(productId);
        } catch {
          return null;
        }
      }
    },
    listOffers: async (productIds, channel) => {
      const regionId =
        channel === "b2b" && config.medusaB2bRegionId
          ? config.medusaB2bRegionId
          : config.medusaRegionId;
      return medusa.listOffersByProducts(productIds, regionId);
    },
    pickupStore,
    coverageMode: config.pickupCoverageMode,
  };
}

function isPickupShippingOption(option: StoreShippingOption): boolean {
  return (
    option.type?.code?.trim().toLowerCase() === "pickup" ||
    option.name.trim().toLowerCase() === "pickup"
  );
}

function pickupOptionForSeller(
  options: StoreShippingOption[],
  sellerId: string,
): StoreShippingOption | undefined {
  return options.find(
    (candidate) =>
      candidate.seller_id === sellerId &&
      isPickupShippingOption(candidate) &&
      Number(candidate.amount ?? 0) === 0,
  );
}

async function hasUsablePickupOption(
  cartId: string,
  sellerId: string,
): Promise<{ available: boolean; optionId: string | null }> {
  try {
    const options = await medusa.listShippingOptions(cartId);
    const option = pickupOptionForSeller(options, sellerId);
    return { available: Boolean(option), optionId: option?.id ?? null };
  } catch {
    return { available: false, optionId: null };
  }
}

async function evaluateCartFulfilmentFor(
  cart: StoreCart,
  opts: {
    channel?: "b2c" | "b2b";
    pincode?: string | null;
    pickupOptionAvailable?: boolean | null;
  } = {},
): Promise<CartFulfilmentEvaluation> {
  const channel = opts.channel ?? channelOfCart(cart);
  const pincode =
    opts.pincode !== undefined ? opts.pincode : pickupPincodeForCart(cart);
  const evaluation = await evaluateCartFulfilment(fulfilmentDeps(), {
    cart,
    channel,
    pincode,
    pickupOptionAvailable: opts.pickupOptionAvailable ?? null,
  });
  if (
    opts.pickupOptionAvailable === undefined &&
    evaluation.pickup.eligible &&
    evaluation.sellerIds.length === 1 &&
    cart.shipping_address
  ) {
    const option = await hasUsablePickupOption(cart.id, evaluation.sellerIds[0]);
    if (!option.available) {
      const affected = evaluation.lines.map((line) => line.line_id);
      return {
        ...evaluation,
        pickupDecision: null,
        pickup: {
          eligible: false,
          status: "ineligible",
          reasons: ["pickup_option_unavailable"],
          message: FULFILMENT_REASON_MESSAGES.pickup_option_unavailable,
          affected_line_ids: affected,
        },
      };
    }
  }
  return evaluation;
}

/** Cart view plus structured fulfilment eligibility (the single public cart contract). */
/** Whole-cart COD availability from the per-offer cod_allowed flags. */
async function cartCodAllowed(cart: StoreCart): Promise<boolean> {
  const items = cart.items ?? [];
  if (items.length === 0) return true;
  const productIds = [
    ...new Set(
      items
        .map((item) => item.product_id)
        .filter((id): id is string => typeof id === "string" && id.length > 0),
    ),
  ];
  if (productIds.length === 0) return false;
  try {
    const offers = await medusa.listOffersByProducts(productIds, config.medusaRegionId);
    return cartAllowsCod({ items, offers });
  } catch (error) {
    // Fail closed: if the offer lookup fails we cannot prove COD is allowed,
    // so the cart view hides COD/pickup until a later quote succeeds. Checkout
    // still re-checks server-side in assertCodEligible.
    console.warn("[cod] cart eligibility check failed:", (error as Error).message);
    return false;
  }
}

async function cartViewWithFulfilment(
  cart: StoreCart,
  opts: { channel?: "b2c" | "b2b"; pincode?: string | null } = {},
): Promise<Record<string, unknown>> {
  let evaluation: CartFulfilmentEvaluation | null = null;
  try {
    evaluation = await evaluateCartFulfilmentFor(cart, opts);
  } catch (error) {
    console.warn(
      "[fulfilment] cart evaluation failed:",
      (error as Error).message,
    );
  }
  const codAllowed = await cartCodAllowed(cart);
  return composeCartView(cart, evaluation, codAllowed) as unknown as Record<
    string,
    unknown
  >;
}

function fulfilmentErrorCode(evaluation: CartFulfilmentEvaluation): {
  code: string;
  message: string;
} | null {
  if (!evaluation.pickup.eligible) {
    const reasons = evaluation.pickup.reasons;
    const code = reasons.includes("pickup_multiple_sellers")
      ? "pickup-single-seller"
      : reasons.includes("pickup_pincode_missing")
        ? "pickup-pincode-required"
        : "pickup-unavailable";
    return {
      code,
      message:
        evaluation.pickup.message ??
        "Pickup is not available for this cart.",
    };
  }
  return null;
}

function deliveryIneligibleError(evaluation: CartFulfilmentEvaluation): Error | null {
  if (evaluation.delivery.eligible) return null;
  return Object.assign(
    new Error(
      evaluation.delivery.message ?? "Delivery is not available for this cart.",
    ),
    { code: "delivery-not-eligible" },
  );
}

/** Map fulfilment errors raised during a cart/checkout mutation to a public problem response. */
function fulfilmentProblem(error: unknown): Response | null {
  const code = (error as { code?: string }).code;
  if (!code) return null;
  const message = (error as Error).message || "Fulfilment is not available.";
  if (code === "pickup-single-seller" || code === "pickup-unavailable" || code === "pickup-pincode-required") {
    return problem(400, "pickup-not-eligible", message);
  }
  if (code === "delivery-not-eligible") {
    return problem(400, "delivery-not-eligible", message);
  }
  return null;
}

/**
 * Align the pickup cart's placeholder shipping address with the resolved point.
 *
 * v1 already treats the pickup location as the order's shipping address (that is
 * what Tryton and the tax engine read), so a resolved point must replace the
 * hardcoded Banswara line. The street line stays a placeholder.
 */
async function syncPickupShippingAddress(
  cartId: string,
  cart: StoreCart,
  point: { city: string; state: string; pincode: string },
): Promise<void> {
  const address = cart.shipping_address;
  if (!address || !cart.email) return;
  if (
    address.postal_code === point.pincode &&
    address.city === point.city &&
    (address.province ?? "") === point.state
  ) {
    return;
  }
  await medusa.updateCartCustomerDetails(cartId, {
    email: cart.email,
    shipping_address: {
      first_name: address.first_name,
      last_name: address.last_name,
      address_1: PICKUP_ADDRESS_PLACEHOLDER,
      ...(address.address_2 ? { address_2: address.address_2 } : {}),
      city: point.city,
      province: point.state,
      postal_code: point.pincode,
      country_code: "in",
      ...(address.phone ? { phone: address.phone } : {}),
    },
  });
}

/** Build the pickup lifecycle seed for a pickup order from its correlation snapshot. */
function pickupOrderSeedFromCorrelation(record: CorrelationRecord): PickupOrderSeed | null {
  const group = record.medusa_order_group;
  if (!record.medusa_order_group_id || !group || typeof group !== "object") return null;
  if (group.fulfilment_mode !== "pickup") return null;
  const pickup =
    group.pickup && typeof group.pickup === "object" && !Array.isArray(group.pickup)
      ? (group.pickup as Record<string, unknown>)
      : null;
  const lines = Array.isArray(group.lines) ? (group.lines as Array<Record<string, unknown>>) : [];
  const sellerId =
    (typeof pickup?.seller_id === "string" && pickup.seller_id) ||
    (lines.find((line) => typeof line.seller_id === "string")?.seller_id as string | undefined) ||
    null;
  if (!sellerId) return null;
  const guest = group.guest_contact as { email?: string; mobile?: string } | undefined;
  const address =
    group.shipping_address && typeof group.shipping_address === "object"
      ? (group.shipping_address as Record<string, unknown>)
      : null;
  const buyerName =
    [address?.first_name, address?.last_name]
      .filter((part): part is string => typeof part === "string" && part.trim().length > 0)
      .join(" ")
      .trim() || null;
  const amounts =
    group.amounts && typeof group.amounts === "object"
      ? (group.amounts as { total?: unknown })
      : null;
  const totalMinor = Number(amounts?.total ?? 0);
  return {
    orderGroupId: record.medusa_order_group_id,
    orderId: record.medusa_order_group_id,
    orderNumber: typeof group.customer_reference === "string" ? group.customer_reference : null,
    sellerId,
    buyerName,
    buyerEmail: typeof guest?.email === "string" ? guest.email : null,
    buyerPhone:
      typeof guest?.mobile === "string"
        ? guest.mobile
        : typeof address?.phone === "string"
          ? address.phone
          : null,
    totalMinor: Number.isFinite(totalMinor) ? totalMinor : 0,
    currency: (typeof group.currency_code === "string" ? group.currency_code : "inr").toUpperCase(),
    pickup,
    items: lines.map((line) => ({
      title: line.title ?? "",
      sku: line.sku ?? null,
      quantity: line.quantity ?? 0,
      unit_price: line.unit_price ?? null,
    })),
  };
}

/** Buyer email for pickup notifications: guest contact first, then the signed-in customer. */
async function resolvePickupBuyerEmail(
  record: CorrelationRecord,
  seed: PickupOrderSeed,
): Promise<string | null> {
  if (seed.buyerEmail) return seed.buyerEmail;
  if (record.owner_user_id && customerIdentity) {
    const person = await customerIdentity.get(record.owner_user_id).catch(() => null);
    if (person?.email) return person.email;
  }
  return null;
}

function trytonRefId(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (Array.isArray(value) && typeof value[0] === "number") return value[0];
  if (value && typeof value === "object" && typeof (value as { id?: unknown }).id === "number") {
    return (value as { id: number }).id;
  }
  return null;
}

function formatPickupAmount(minor: number, currency: string): string {
  const amount = Math.max(0, Number(minor) || 0) / 100;
  try {
    return new Intl.NumberFormat("en-IN", {
      style: "currency",
      currency: (currency || "INR").toUpperCase(),
      minimumFractionDigits: amount % 1 === 0 ? 0 : 2,
      maximumFractionDigits: 2,
    }).format(amount);
  } catch {
    return `${currency} ${amount.toFixed(2)}`;
  }
}

/** Email the collection code to the buyer. Returns a warning string when the send did not happen. */
async function sendPickupReadyEmail(
  order: PickupOrder,
  otp: string,
  expiresAt: string,
): Promise<string | null> {
  const email = (order.buyerEmail ?? "").trim();
  if (!email) {
    return "No buyer email is stored for this order; share the code with the buyer directly.";
  }
  if (!emailSender) {
    return "Email delivery is not configured; share the code with the buyer directly.";
  }
  const point = order.pickup ?? {};
  const message = buildPickupReadyEmail({
    orderNumber: order.orderNumber ?? order.orderGroupId,
    buyerName: order.buyerName,
    sellerName: typeof point.seller_name === "string" ? point.seller_name : null,
    pointName: typeof point.point_name === "string" ? point.point_name : null,
    city: typeof point.city === "string" ? point.city : "the pickup city",
    state: typeof point.state === "string" ? point.state : "",
    postalCode: typeof point.postal_code === "string" ? point.postal_code : "",
    hours: typeof point.hours === "string" ? point.hours : "seller hours",
    otp,
    otpExpiresAt: expiresAt,
    amountText: formatPickupAmount(order.totalMinor, order.currency),
    orderUrl: null,
  });
  try {
    await emailSender.send({ to: email, ...message });
    return null;
  } catch (error) {
    console.error("[pickup] ready email failed:", (error as Error).message);
    return "The pickup code email could not be sent. Share the code with the buyer directly.";
  }
}

/** Buyer-facing pickup lifecycle fields merged into the customer order view. */
async function pickupLifecycleForRecord(
  record: CorrelationRecord,
  group: Record<string, unknown> | null,
): Promise<Record<string, unknown>> {
  const fallbackStatus =
    typeof group?.pickup_status === "string" ? group.pickup_status : null;
  const seed = pickupOrderSeedFromCorrelation(record);
  if (!seed) {
    return {
      pickup_status: fallbackStatus,
      pickup_ready_at: null,
      pickup_collected_at: null,
      pickup_otp_expires_at: null,
      pickup_otp_sent_to: null,
    };
  }
  await pickupOrderStore.ensure(seed).catch(() => undefined);
  const order = await pickupOrderStore.get(seed.orderGroupId).catch(() => null);
  const ready = order?.status === "ready_for_pickup";
  return {
    pickup_status: order?.status ?? fallbackStatus ?? "awaiting_pickup",
    pickup_ready_at: order?.readyAt ?? null,
    pickup_collected_at: order?.collectedAt ?? null,
    pickup_otp_expires_at: ready ? order?.otpExpiresAt ?? null : null,
    pickup_otp_sent_to: ready ? maskBuyerEmail(order?.buyerEmail) : null,
  };
}

/** Persist a resolved pickup decision on the cart (public summary + private full address). */
async function applyPickupDecisionToCart(input: {
  cart: StoreCart;
  decision: Extract<PinnedPickupDecision, { action: "point" } | { action: "legacy" }>;
  optionId: string | null;
  sellerId: string;
  sellerName: string | null;
  customerPincode: string | null;
}): Promise<StoreCart> {
  const alreadyApplied = input.optionId
    ? (input.cart.shipping_methods ?? []).some(
        (method) => method.shipping_option_id === input.optionId,
      )
    : true;
  const cart =
    alreadyApplied || !input.optionId
      ? input.cart
      : await medusa.addShippingMethod(input.cart.id, input.optionId);
  const pickup = pickupFromDecision({
    decision: input.decision,
    sellerId: input.sellerId,
    sellerName: input.sellerName,
    customerPincode: input.customerPincode,
  });
  const pickupPrivate = pickupPrivateFromDecision({
    decision: input.decision,
    pickup,
  });
  // The pickup location is the order's shipping address (v1 semantics), so the
  // placeholder row is replaced for every pickup cart, covered or legacy.
  await syncPickupShippingAddress(input.cart.id, cart, {
    city: pickup.city,
    state: pickup.state,
    pincode: pickup.postal_code,
  });
  return medusa.updateCartMetadata(input.cart.id, {
    ...(cart.metadata ?? {}),
    [CART_FULFILMENT_MODE_KEY]: "pickup",
    [CART_PICKUP_KEY]: pickup,
    [CART_PICKUP_PRIVATE_KEY]: pickupPrivate,
    [CART_PICKUP_PINCODE_KEY]: input.customerPincode,
    // A pickup cart has no delivery fee lines; keeping these empty makes every
    // existing "delivery total" reader render zero without special cases.
    [CART_DELIVERY_LINES_KEY]: [],
    [CART_DELIVERY_PINCODE_KEY]: pickup.postal_code,
    pickup_status: "awaiting_pickup",
  });
}

/**
 * Apply the zero-fee seller-location pickup option.
 *
 * Uses the shared fulfilment evaluator: product-level mode and pickup pin,
 * single-seller cart, buyer pincode, coverage mode and a usable zero-fee pickup
 * shipping option are all enforced server-side. The private full address is stored
 * on the cart for the order snapshot; public payloads only show locality.
 */
async function applyPickupForCart(
  cartId: string,
  customerPincode?: string | null,
): Promise<StoreCart> {
  const current = await medusa.getCart(cartId);
  const sellerIds = await resolveCartSellerIds(current);
  if (sellerIds.length !== 1) {
    throw Object.assign(
      new Error("Pickup is available only when every item in the cart is from one seller."),
      { code: "pickup-single-seller" },
    );
  }
  const sellerId = sellerIds[0];
  const options = await medusa.listShippingOptions(cartId);
  const option = pickupOptionForSeller(options, sellerId);
  if (!option) {
    throw Object.assign(new Error("Pickup is not available for this seller."), {
      code: "pickup-unavailable",
    });
  }

  const pincode = pickupPincodeForCart(current, customerPincode);
  const evaluation = await evaluateCartFulfilmentFor(current, {
    pincode,
    pickupOptionAvailable: true,
  });
  const refusal = fulfilmentErrorCode(evaluation);
  if (refusal) {
    throw Object.assign(new Error(refusal.message), { code: refusal.code });
  }
  const decision = evaluation.pickupDecision;
  if (!decision || decision.action === "refuse") {
    throw Object.assign(new Error("Pickup is not available for this cart."), {
      code: "pickup-unavailable",
    });
  }
  const sellerNames = await medusa.listSellerNames();
  return applyPickupDecisionToCart({
    cart: current,
    decision,
    optionId: option.id,
    sellerId,
    sellerName: sellerNames[sellerId] ?? null,
    customerPincode: pincode,
  });
}

type RazorpayCartInput = {
  lines: Array<{ offerId: string; quantity: number }>;
  email: string;
  mobile?: string;
  firstName: string;
  lastName: string;
  address1: string;
  city: string;
  postalCode: string;
  promoCode?: string;
  channel: "b2c" | "b2b";
  regionId: string;
  customerEmail?: string;
  businessAccountId?: string;
};

async function razorpayCapturedPayment(orderId: string): Promise<{
  id: string;
  status: string;
  amount: number;
  currency: string;
} | null> {
  if (!config.razorpayKeyId || !config.razorpayKeySecret) {
    throw new Error("Razorpay is not configured.");
  }
  const auth = Buffer.from(
    `${config.razorpayKeyId}:${config.razorpayKeySecret}`,
  ).toString("base64");
  const response = await fetch(
    `https://api.razorpay.com/v1/orders/${encodeURIComponent(orderId)}/payments`,
    {
      headers: { authorization: `Basic ${auth}`, accept: "application/json" },
    },
  );
  if (!response.ok) throw new Error(`Razorpay order lookup failed (${response.status}).`);
  const data = (await response.json()) as {
    items?: Array<{ id: string; status: string; amount: number; currency: string }>;
  };
  const payments = data.items ?? [];
  return (
    payments.find((payment) => payment.status === "captured") ??
    payments.find((payment) => payment.status === "authorized") ??
    null
  );
}

type CheckoutTokenPayload = {
  cartId: string;
  collectionId: string;
  sessionId: string;
  email: string;
  mobile: string;
  exp: number;
};

function signCheckoutToken(payload: CheckoutTokenPayload): string {
  const secret = config.razorpayKeySecret;
  if (!secret) throw new Error("Razorpay is not configured.");
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const signature = createHmac("sha256", secret).update(body).digest("base64url");
  return `${body}.${signature}`;
}

function verifyCheckoutToken(token: string): CheckoutTokenPayload | null {
  const secret = config.razorpayKeySecret;
  if (!secret) return null;
  const [body, signature] = token.split(".");
  if (!body || !signature) return null;
  const expected = createHmac("sha256", secret).update(body).digest("base64url");
  if (
    expected.length !== signature.length ||
    !timingSafeEqual(Buffer.from(expected), Buffer.from(signature))
  ) {
    return null;
  }
  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString()) as CheckoutTokenPayload;
    if (
      !payload.cartId ||
      !payload.collectionId ||
      !payload.sessionId ||
      !payload.email ||
      !payload.mobile ||
      payload.exp < Date.now()
    ) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

/** Create the cart, delivery and Razorpay order before the browser opens Checkout. */
async function prepareRazorpayCart(input: RazorpayCartInput): Promise<{
  cart: StoreCart;
  collection: StorePaymentCollection;
  session: StorePaymentSession;
  orderId: string;
  keyId: string;
  amountMinor: number;
  currency: string;
}> {
  const cart = await medusa.createCart(
    // Canonical carts use the India delivery region for both channels; the B2B region has no
    // countries and cannot accept an address.
    config.medusaRegionId,
    "inr",
    input.customerEmail ? { customerEmail: input.customerEmail } : {},
  );
  await medusa.updateCartMetadata(cart.id, {
    ...(cart.metadata ?? {}),
    channel: input.channel,
    ...(input.channel === "b2b" && input.businessAccountId
      ? { business_account_id: input.businessAccountId }
      : {}),
    ...(input.mobile ? { guest_mobile: input.mobile } : {}),
  });
  for (const line of input.lines) {
    await medusa.addLineItem(cart.id, line.offerId, line.quantity);
  }
  const withOffer = await applyAutomaticOffer(cart.id, await medusa.getCart(cart.id));
  await medusa.updateCartCustomerDetails(cart.id, {
    email: input.email,
    shipping_address: {
      first_name: input.firstName,
      last_name: input.lastName,
      address_1: input.address1,
      city: input.city,
      postal_code: input.postalCode,
      country_code: "in",
      ...(input.mobile ? { phone: input.mobile } : {}),
    },
  });
  if (input.promoCode) {
    for (const code of appliedPromotionCodes(withOffer)) {
      try {
        await medusa.removePromotion(cart.id, code);
      } catch {
        // The add below still validates what the engine grants.
      }
    }
    const applied = await medusa.addPromotion(cart.id, input.promoCode);
    if (!hasPromotionCode(applied, input.promoCode)) {
      throw Object.assign(new Error("That promo code is not eligible for this order."), {
        code: "promotion-rejected",
      });
    }
  }
  const delivered = await applyDeliveryForCart(cart.id);
  const collection = await medusa.createPaymentCollection(cart.id);
  const withSession = await medusa.createPaymentSession(
    collection.id,
    RAZORPAY_PAYMENT_PROVIDER_ID,
  );
  const session = withSession.payment_sessions.find(
    (candidate) => candidate.provider_id === RAZORPAY_PAYMENT_PROVIDER_ID,
  );
  if (!session) throw new Error("Razorpay payment session was not created.");
  const orderId = String(session.data?.razorpay_order_id ?? "");
  const keyId = String(session.data?.razorpay_key_id ?? "");
  if (!orderId || !keyId) {
    throw new Error("Razorpay order id or public key is missing.");
  }
  await medusa.updateCartMetadata(cart.id, {
    ...(delivered.metadata ?? {}),
    razorpay_order_id: orderId,
    razorpay_payment_session_id: session.id,
  });
  return {
    cart: delivered,
    collection: withSession,
    session,
    orderId,
    keyId,
    amountMinor: medusaToMinor(Number(session.amount ?? 0)) ?? 0,
    currency: String(session.data?.razorpay_currency ?? "INR").toUpperCase(),
  };
}

type CodCartInput = RazorpayCartInput & {
  buyerScope?: string;
  fulfilment?: FulfilmentMode;
};

/** Order-value caps in paise. Server-side only; the browser cannot raise them. */
const COD_B2C_CAP_MINOR = Number(process.env.COD_B2C_MAX_MINOR ?? "2000000");
const COD_B2B_CAP_MINOR = Number(process.env.COD_B2B_MAX_MINOR ?? "5000000");
const COD_BUYER_DAILY_CAP_MINOR = Number(process.env.COD_BUYER_DAILY_CAP_MINOR ?? "5000000");
const COD_SELLER_DAILY_CAP_MINOR = Number(process.env.COD_SELLER_DAILY_CAP_MINOR ?? "20000000");
// TCS 0.5% approved by finance on 2026-12-09. 194-O remains disabled by decision.
const COD_TCS_RATE_BPS = 50;
const BAZARBEE_GST_RATE_BPS = 1800;
/** Cash corrections above this value require a second finance operator. */
const COD_CASH_APPROVAL_THRESHOLD_MINOR = Number(
  process.env.COD_CASH_APPROVAL_THRESHOLD_MINOR ?? "5000000",
);
/** Settlement receipts at or above this value require a second finance operator (0 = all). */
const COD_RECEIPT_APPROVAL_THRESHOLD_MINOR = parseReceiptApprovalThreshold(
  process.env.COD_RECEIPT_APPROVAL_THRESHOLD_MINOR,
);

/**
 * Enforce the seller policy and daily caps before a COD session exists. Every rule is evaluated
 * server-side against the canonical cart; the client cannot opt a seller in or raise a cap.
 */
async function assertCodEligible(input: {
  postalCode: string;
  buyerScope: string;
  totalMinor: number;
  items: NonNullable<StoreCart["items"]>;
  fulfilment?: FulfilmentMode;
}): Promise<void> {
  const productIds = [
    ...new Set(
      input.items
        .map((item) => item.product_id)
        .filter((id): id is string => typeof id === "string" && id.length > 0),
    ),
  ];
  const offers =
    productIds.length > 0
      ? await medusa.listOffersByProducts(productIds, config.medusaRegionId)
      : [];
  // COD availability is set per seller offer from the CSV `cod_allowed` column.
  // A single line with cod_allowed=false (or an unresolved offer) blocks COD
  // for the whole cart.
  if (!cartAllowsCod({ items: input.items, offers })) {
    throw Object.assign(
      new Error(
        input.fulfilment === "pickup"
          ? "Cash or UPI at pickup is not available for a product in this cart."
          : "Cash on delivery is not available for a product in this cart.",
      ),
      { code: "cod-not-eligible" },
    );
  }
  // Resolve each line through the same offer lookup used for COD eligibility so
  // fallback-resolved offers are included in seller policy checks.
  const codLines = resolveCartCodLines({ items: input.items, offers });
  const sellerIds = [
    ...new Set(
      codLines
        .map((line) => line.sellerId)
        .filter((id): id is string => typeof id === "string" && id.length > 0),
    ),
  ];
  if (sellerIds.length === 0) {
    throw Object.assign(new Error("This cart has no seller eligible for cash on delivery."), {
      code: "cod-not-eligible",
    });
  }
  const policies = await Promise.all(sellerIds.map((sellerId) => codStore.getPolicy(sellerId)));
  for (let index = 0; index < sellerIds.length; index += 1) {
    const policy = policies[index];
    if (
      input.fulfilment !== "pickup" &&
      policy.pincodes.length > 0 &&
      !policy.pincodes.includes(input.postalCode)
    ) {
      throw Object.assign(
        new Error("Cash on delivery is not available for this delivery postcode."),
        { code: "cod-not-eligible" },
      );
    }
    if (policy.max_order_minor && input.totalMinor > Number(policy.max_order_minor)) {
      throw Object.assign(
        new Error("This order is above the seller's cash-on-delivery limit."),
        { code: "cod-not-eligible" },
      );
    }
    const sellerCap = policy.seller_daily_cap_minor
      ? Number(policy.seller_daily_cap_minor)
      : COD_SELLER_DAILY_CAP_MINOR;
    if (
      sellerCap > 0 &&
      (await codStore.sellerDailyTotal(sellerIds[index])) + input.totalMinor > sellerCap
    ) {
      throw Object.assign(
        new Error("This seller has reached today's cash-on-delivery limit."),
        { code: "cod-not-eligible" },
      );
    }
  }

  const buyerCap =
    policies
      .map((policy) => (policy?.buyer_daily_cap_minor ? Number(policy.buyer_daily_cap_minor) : null))
      .filter((value): value is number => value !== null)
      .sort((left, right) => left - right)[0] ?? COD_BUYER_DAILY_CAP_MINOR;
  if (buyerCap > 0 && (await codStore.buyerDailyTotal(input.buyerScope)) + input.totalMinor > buyerCap) {
    throw Object.assign(new Error("Today's cash-on-delivery limit for this buyer is reached."), {
      code: "cod-not-eligible",
    });
  }

  const categoryCache = new Map<string, string[]>();
  for (const line of codLines) {
    const item = line.item;
    const sellerId = line.sellerId ?? "";
    const policy = policies[sellerIds.indexOf(sellerId)];
    if (!policy || policy.blocked_category_ids.length === 0 || !item.product_id) continue;
    let categoryIds = categoryCache.get(item.product_id);
    if (!categoryIds) {
      try {
        const product = await medusa.getProduct(item.product_id);
        categoryIds = (product.categories ?? []).map((category) => category.id);
      } catch {
        categoryIds = [];
      }
      categoryCache.set(item.product_id, categoryIds);
    }
    if (categoryIds.some((id) => policy.blocked_category_ids.includes(id))) {
      throw Object.assign(
        new Error("Cash on delivery is not available for a product in this cart."),
        { code: "cod-not-eligible" },
      );
    }
  }
}


/**
 * Build a COD cart and authorise a cash-due session. The order is completed immediately, but no
 * money moves: the seller collects at delivery and the order stays `cod_pending`.
 */
async function prepareCodCart(input: CodCartInput): Promise<{
  cart: StoreCart;
  collection: StorePaymentCollection;
  session: StorePaymentSession;
  amountMinor: number;
  currency: string;
  capMinor: number;
}> {
  const pickup = input.fulfilment === "pickup";
  const paymentMethod = pickup ? "pay_at_pickup" : "cod";
  const cart = await medusa.createCart(
    // A Medusa country belongs to one region. The B2B region is a read-side pricing context with
    // no countries, so a canonical cart (B2C or B2B) must use the India delivery region.
    config.medusaRegionId,
    "inr",
    input.customerEmail ? { customerEmail: input.customerEmail } : {},
  );
  await medusa.updateCartMetadata(cart.id, {
    ...(cart.metadata ?? {}),
    channel: input.channel,
    payment_method: paymentMethod,
    cod_status: "pending",
    ...(pickup
      ? { [CART_FULFILMENT_MODE_KEY]: "pickup", pickup_status: "awaiting_pickup" }
      : { [CART_FULFILMENT_MODE_KEY]: "delivery" }),
    ...(input.channel === "b2b" && input.businessAccountId
      ? { business_account_id: input.businessAccountId }
      : {}),
    ...(input.mobile ? { guest_mobile: input.mobile } : {}),
  });
  for (const line of input.lines) {
    await medusa.addLineItem(cart.id, line.offerId, line.quantity);
  }
  const withOffer = await applyAutomaticOffer(cart.id, await medusa.getCart(cart.id));
  await medusa.updateCartCustomerDetails(cart.id, {
    email: input.email,
    shipping_address: pickup
      ? {
          first_name: input.firstName,
          last_name: input.lastName,
          address_1: PICKUP_ADDRESS_PLACEHOLDER,
          city: PICKUP_LOCATION.city,
          province: PICKUP_LOCATION.province,
          postal_code: PICKUP_LOCATION.postal_code,
          country_code: PICKUP_LOCATION.country_code,
          ...(input.mobile ? { phone: input.mobile } : {}),
        }
      : {
          first_name: input.firstName,
          last_name: input.lastName,
          address_1: input.address1,
          city: input.city,
          postal_code: input.postalCode,
          country_code: "in",
          ...(input.mobile ? { phone: input.mobile } : {}),
        },
  });
  if (input.promoCode) {
    for (const code of appliedPromotionCodes(withOffer)) {
      try {
        await medusa.removePromotion(cart.id, code);
      } catch {
        // The add below still validates what the engine grants.
      }
    }
    const applied = await medusa.addPromotion(cart.id, input.promoCode);
    if (!hasPromotionCode(applied, input.promoCode)) {
      throw Object.assign(new Error("That promo code is not eligible for this order."), {
        code: "promotion-rejected",
      });
    }
  }
  const delivered = pickup
    ? await applyPickupForCart(cart.id, input.postalCode)
    : await applyDeliveryForCart(cart.id);
  const totalMinor = medusaToMinor(delivered.total) ?? 0;
  if (totalMinor <= 0) {
    throw Object.assign(new Error("The order total could not be calculated."), {
      code: "cod-not-eligible",
    });
  }
  const capMinor = input.channel === "b2b" ? COD_B2B_CAP_MINOR : COD_B2C_CAP_MINOR;
  if (!Number.isFinite(capMinor) || capMinor <= 0 || totalMinor > capMinor) {
    throw Object.assign(
      new Error(
        input.channel === "b2b"
          ? "This order is above the cash-on-delivery limit for trade orders. Pay online instead."
          : "This order is above the cash-on-delivery limit. Pay online instead.",
      ),
      { code: "cod-not-eligible" },
    );
  }
  await assertCodEligible({
    postalCode: input.postalCode,
    buyerScope: input.buyerScope ?? input.email,
    totalMinor,
    items: delivered.items ?? [],
    fulfilment: input.fulfilment,
  });
  const collection = await medusa.createPaymentCollection(cart.id);
  const withSession = await medusa.createPaymentSession(collection.id, COD_PAYMENT_PROVIDER_ID);
  const session = withSession.payment_sessions.find(
    (candidate) => candidate.provider_id === COD_PAYMENT_PROVIDER_ID,
  );
  if (!session) throw new Error("COD payment session was not created.");
  await medusa.updateCartMetadata(cart.id, {
    ...(delivered.metadata ?? {}),
    payment_method: paymentMethod,
    cod_status: "pending",
    ...(pickup ? { pickup_status: "awaiting_pickup" } : {}),
    cod_amount_minor: totalMinor,
    cod_payment_session_id: session.id,
  });
  return {
    cart: delivered,
    collection: withSession,
    session,
    amountMinor: totalMinor,
    currency: String(delivered.currency_code ?? "inr").toUpperCase(),
    capMinor,
  };
}

/**
 * Validate the shared checkout fields. Kept beside the COD flow so prepaid validation is untouched
 * until both paths are refactored together.
 */
type ParsedCheckoutFields = {
  channel: "b2c" | "b2b";
  lines: Array<{ offerId: string; quantity: number; channel: "b2c" | "b2b" }>;
  email: string;
  firstName: string;
  lastName: string;
  address1: string;
  city: string;
  postalCode: string;
  fulfilment: FulfilmentMode;
};

function parseCheckoutFields(
  body: Record<string, unknown>,
):
  | { ok: true; fields: ParsedCheckoutFields }
  | { ok: false; status: number; code: string; message: string } {
  const channel = body.channel === "b2b" ? "b2b" : "b2c";
  const fulfilment: FulfilmentMode = body.fulfilment === "pickup" ? "pickup" : "delivery";
  // Pickup is available on both Shop (B2C) and Trade (B2B) when the cart is otherwise eligible.
  const rawLines = Array.isArray(body.lines) ? body.lines : [];
  const lines = rawLines
    .map((line) => {
      if (!line || typeof line !== "object") return null;
      const entry = line as { offerId?: unknown; quantity?: unknown; channel?: unknown };
      const offerId = typeof entry.offerId === "string" ? entry.offerId.trim() : "";
      const quantity = Number(entry.quantity);
      if (!offerId || !Number.isInteger(quantity) || quantity < 1 || quantity > 99) {
        return null;
      }
      return {
        offerId,
        quantity,
        channel: entry.channel === "b2b" ? ("b2b" as const) : ("b2c" as const),
      };
    })
    .filter(
      (line): line is { offerId: string; quantity: number; channel: "b2c" | "b2b" } =>
        line !== null,
    );
  if (lines.length === 0) {
    return { ok: false, status: 400, code: "empty-cart", message: "The cart is empty." };
  }
  if (lines.length > 30) {
    return {
      ok: false,
      status: 400,
      code: "too-many-lines",
      message: "This cart has too many lines.",
    };
  }
  if (new Set(lines.map((line) => line.channel)).size !== 1 || lines[0].channel !== channel) {
    return {
      ok: false,
      status: 400,
      code: "mixed-cart",
      message: "The cart channel does not match its items.",
    };
  }
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const firstName =
    typeof body.firstName === "string" ? body.firstName.trim().slice(0, 80) : "";
  const lastName =
    typeof body.lastName === "string" ? body.lastName.trim().slice(0, 80) : "";
  const address1 =
    typeof body.address1 === "string" ? body.address1.trim().slice(0, 240) : "";
  const city = typeof body.city === "string" ? body.city.trim().slice(0, 120) : "";
  const postalCode =
    typeof body.postalCode === "string"
      ? body.postalCode.replace(/\D/g, "").slice(0, 6)
      : "";
  if (fulfilment === "pickup") {
    if (!email || !firstName || !lastName) {
      return {
        ok: false,
        status: 400,
        code: "invalid-customer-details",
        message: "Email and name are required for a pickup order.",
      };
    }
    return {
      ok: true,
      fields: {
        channel,
        lines,
        email,
        firstName,
        lastName,
        address1: address1 || PICKUP_ADDRESS_PLACEHOLDER,
        city: city || PICKUP_LOCATION.city,
        // The buyer's pincode is the coverage key. Only an absent/invalid
        // pincode falls back to the legacy pickup location.
        postalCode: /^\d{6}$/.test(postalCode) ? postalCode : PICKUP_LOCATION.postal_code,
        fulfilment,
      },
    };
  }
  if (!email || !firstName || !lastName || !address1 || !city || !/^\d{6}$/.test(postalCode)) {
    return {
      ok: false,
      status: 400,
      code: "invalid-customer-details",
      message: "Email, name, address, city and a six-digit postal code are required.",
    };
  }
  return {
    ok: true,
    fields: { channel, lines, email, firstName, lastName, address1, city, postalCode, fulfilment },
  };
}

/** Fallback until sellers supply a product-level GST rate. */
const DEFAULT_GST_RATE_PERCENT = 18;
/** Default GST state for the marketplace seller of record (Rajasthan / 08). */
const DEFAULT_GST_SELLER_STATE = "08";

let gstCommercePool: pg.Pool | null = null;
let gstCommercePoolUrl: string | null = null;

/** Read-only commerce DB pool for catalogue metadata (includes draft/archived products). */
function gstCataloguePool(): pg.Pool | null {
  if (!config.commerceDatabaseUrl) return null;
  if (!gstCommercePool || gstCommercePoolUrl !== config.commerceDatabaseUrl) {
    gstCommercePool = new pg.Pool({ connectionString: config.commerceDatabaseUrl, max: 2 });
    gstCommercePoolUrl = config.commerceDatabaseUrl;
  }
  return gstCommercePool;
}

function productGstInfoFromRow(title: unknown, metadata: unknown): GstProductInfo {
  const meta = (metadata && typeof metadata === "object" ? metadata : {}) as Record<string, unknown>;
  return {
    hsn: typeof meta.hsn_code === "string" ? meta.hsn_code : null,
    gstRate:
      typeof meta.gst_rate === "number" || typeof meta.gst_rate === "string"
        ? meta.gst_rate
        : null,
    uom: typeof meta.unit_of_measure === "string" ? meta.unit_of_measure : null,
    title: typeof title === "string" ? title : null,
  };
}

/**
 * GST returns pack loader (Phase 1.1): completed order groups for the period from the sales
 * register, enriched with product HSN/GST metadata from the store catalogue.
 */
async function loadGstReturnsPack(input: {
  period: string;
  sellerState?: string | null;
}): Promise<{ report: GstReturnsReport; orderGroupsScanned: number; productLookups: number }> {
  const refs = await correlation.list(1000);
  const groups: GstOrderGroupInput[] = [];
  const productIds = new Set<string>();
  for (const ref of refs) {
    const group = ref.medusa_order_group;
    if (!group || typeof group !== "object") continue;
    const record = group as Record<string, unknown>;
    const groupCreated = typeof record.created_at === "string" ? record.created_at : "";
    const rawCreated: unknown = ref.created_at;
    const refCreated =
      rawCreated instanceof Date ? rawCreated.toISOString() : String(rawCreated ?? "");
    const createdAt = groupCreated || refCreated;
    if (createdAt.slice(0, 7) !== input.period) continue;
    const candidate = { ...record, created_at: createdAt } as GstOrderGroupInput;
    groups.push(candidate);
    if (Array.isArray(candidate.lines)) {
      for (const line of candidate.lines as Array<Record<string, unknown>>) {
        if (typeof line.product_id === "string" && line.product_id) productIds.add(line.product_id);
      }
    }
  }
  const productInfo = new Map<string, GstProductInfo>();
  let productLookups = 0;
  const missingProductIds = new Set(productIds);
  const cataloguePool = gstCataloguePool();
  if (cataloguePool && productIds.size) {
    try {
      const result = await cataloguePool.query(
        "SELECT id, title, metadata FROM product WHERE id = ANY($1::text[])",
        [[...productIds]],
      );
      for (const row of result.rows) {
        const id = String(row.id);
        productInfo.set(id, productGstInfoFromRow(row.title, row.metadata));
        missingProductIds.delete(id);
        productLookups += 1;
      }
    } catch {
      // Fall through to the storefront API for any products not resolved from the catalogue.
    }
  }
  for (const productId of missingProductIds) {
    try {
      const product = await medusa.getProduct(productId);
      productLookups += 1;
      const info = productGstInfoFromRow(product.title, product.metadata);
      productInfo.set(productId, info);
      for (const variant of product.variants ?? []) {
        if (variant.sku) productInfo.set(variant.sku, info);
      }
    } catch {
      // Catalogue lookup unavailable: fall back to defaults and warnings for this product.
    }
  }
  const sellerStateCode =
    resolveStateCode(input.sellerState) ??
    resolveStateCode(process.env.BAZARBEE_SELLER_STATE_CODE) ??
    DEFAULT_GST_SELLER_STATE;
  const built = ordersFromOrderGroups(groups, productInfo, {
    period: input.period,
    sellerStateCode,
  });
  const report = buildGstReturns(built.orders, {
    period: input.period,
    sellerStateCode,
    warnings: built.warnings,
  });
  return { report, orderGroupsScanned: groups.length, productLookups };
}

/** Seller profile for e-invoice / e-way payloads: stored row overrides environment defaults. */
async function loadSellerProfileForPortal(): Promise<{
  profile: SellerProfile;
  source: "stored" | "environment";
  configured: boolean;
  errors: string[];
}> {
  const stored = await einvoiceStore.getSellerProfile();
  const profile = stored ?? sellerProfileFromEnv(process.env);
  const check = validateSellerProfile(profile);
  return {
    profile,
    source: stored ? "stored" : "environment",
    configured: check.ok,
    errors: check.ok ? [] : check.errors,
  };
}

function safeFilenamePart(value: string): string {
  return value.replace(/[^A-Za-z0-9._-]+/g, "_").slice(0, 80) || "payload";
}

/** Receivable/payable control accounts for a company (Tryton 8 account.account.type flags). */
async function loadPartyControlAccounts(
  client: ReturnType<typeof trytonCompanies.clientFor>,
  companyId: number,
): Promise<Map<number, "receivable" | "payable">> {
  const kindByAccount = new Map<number, "receivable" | "payable">();
  const typeIds = await client.search("account.account.type", [], 100);
  const accountTypes = typeIds.length
    ? await client.read("account.account.type", typeIds, ["id", "receivable", "payable"])
    : [];
  const receivableTypeIds = accountTypes
    .filter((row) => row.receivable === true)
    .map((row) => Number(row.id));
  const payableTypeIds = accountTypes
    .filter((row) => row.payable === true)
    .map((row) => Number(row.id));
  if (receivableTypeIds.length) {
    const ids = await client.search(
      "account.account",
      [
        ["company", "=", companyId],
        ["type", "in", receivableTypeIds],
      ],
      500,
    );
    for (const id of ids) kindByAccount.set(id, "receivable");
  }
  if (payableTypeIds.length) {
    const ids = await client.search(
      "account.account",
      [
        ["company", "=", companyId],
        ["type", "in", payableTypeIds],
      ],
      500,
    );
    for (const id of ids) kindByAccount.set(id, "payable");
  }
  return kindByAccount;
}

/** Load supplier bills with schedule overrides and scheduled payments for the board. */
async function loadVendorSchedule(options: {
  supplierCode?: string;
  includePaid?: boolean;
  asOf?: string;
}): Promise<{
  asOf: string;
  board: ReturnType<typeof buildScheduleBoard>;
}> {
  const asOf = validIsoDate(options.asOf) ?? indiaDate();
  const bills = await tradingErp.listSupplierBills({
    ...(options.supplierCode ? { supplierCode: options.supplierCode } : {}),
    includePaid: options.includePaid === true,
  });
  const scheduled = await vendorPaymentStore.scheduledMinorByInvoice(
    bills.map((bill) => bill.invoiceId),
  );
  const scheduleInputs: ScheduleBillInput[] = [];
  for (const bill of bills) {
    const override = await vendorPaymentStore.getBillSchedule(bill.invoiceId);
    scheduleInputs.push({
      invoiceId: bill.invoiceId,
      invoiceNumber: bill.number,
      supplierCode: bill.supplierCode,
      supplierName: bill.supplierName,
      invoiceDate: bill.invoiceDate || asOf,
      trytonDueDate: bill.paymentTermDate,
      totalMinor: bill.totalMinor,
      amountToPayMinor: bill.amountToPayMinor,
      state: bill.state,
      overrideDueDate: override?.dueDate ?? null,
      creditDays: override?.creditDays ?? null,
      scheduledMinor: scheduled.get(bill.invoiceId) ?? 0,
    });
  }
  return { asOf, board: buildScheduleBoard(scheduleInputs, asOf) };
}

/** Post one vendor payment record (invoice payment or advance) to Tryton and update its state. */
async function executeVendorPaymentRecord(record: VendorPaymentRecord): Promise<{
  payment: VendorPaymentRecord;
  result: SupplierPaymentResult | null;
  error: string | null;
}> {
  try {
    const result = await tradingErp.postSupplierPayment({
      invoiceId: record.invoiceId,
      supplierCode: record.supplierCode,
      amountMinor: record.amountMinor,
      date: record.paymentDate,
      reference: record.reference,
      description:
        record.kind === "advance"
          ? `Supplier advance ${record.reference} - ${record.supplierCode}`
          : `Supplier bill payment ${record.reference} - ${record.invoiceNumber ?? record.invoiceId}`,
      bankAccount: record.bankAccount,
    });
    const payment =
      (await vendorPaymentStore.updatePayment(record.id, {
        status: "paid",
        trytonMoveId: result.moveId,
        moveNumber: result.moveNumber,
        payableLineId: result.payableLineId,
        error: null,
        paidAt: new Date().toISOString(),
      })) ?? record;
    return { payment, result, error: null };
  } catch (error) {
    const message = (error as Error).message;
    const payment =
      (await vendorPaymentStore.updatePayment(record.id, {
        status: "failed",
        error: message,
      })) ?? record;
    return { payment, result: null, error: message };
  }
}

/** Load purchase orders, supplier bills, GRNs and paid vendor payments for analytics. */
async function loadPurchaseAnalyticsData(options: {
  includeDraftBills?: boolean;
  supplierCode?: string;
} = {}): Promise<{
  orders: PurchaseOrderAnalytics[];
  bills: PurchaseBillAnalytics[];
  grns: GrnAnalyticsInput[];
  payments: VendorPaymentAnalyticsInput[];
}> {
  const orders = await tradingErp.listPurchaseOrdersForAnalytics();
  const billSummaries = await tradingErp.listSupplierBillsForAnalytics({
    includeDraft: options.includeDraftBills === true,
    ...(options.supplierCode ? { supplierCode: options.supplierCode } : {}),
  });
  const invoiceToOrder = new Map<number, number>();
  for (const order of orders) {
    for (const invoiceId of order.invoiceIds ?? []) {
      invoiceToOrder.set(invoiceId, order.orderId);
    }
  }
  const bills: PurchaseBillAnalytics[] = [];
  for (const bill of billSummaries) {
    const override = await vendorPaymentStore.getBillSchedule(bill.invoiceId);
    const due = resolveDueDate({
      invoiceDate: bill.invoiceDate || indiaDate(),
      trytonDueDate: bill.paymentTermDate,
      overrideDueDate: override?.dueDate ?? null,
      creditDays: override?.creditDays ?? null,
    });
    const dueDate = due.ok ? due.value.dueDate : bill.paymentTermDate;
    const purchaseIds =
      bill.purchaseIds.length > 0
        ? bill.purchaseIds
        : invoiceToOrder.has(bill.invoiceId)
          ? [invoiceToOrder.get(bill.invoiceId)!]
          : [];
    const paidMinor =
      bill.state === "draft"
        ? 0
        : Math.max(0, Math.round(bill.totalMinor) - Math.round(bill.amountToPayMinor));
    bills.push({
      invoiceId: bill.invoiceId,
      number: bill.number,
      invoiceDate: bill.invoiceDate || indiaDate(),
      state: bill.state,
      supplierCode: bill.supplierCode,
      supplierName: bill.supplierName,
      untaxedMinor: bill.untaxedMinor,
      taxMinor: bill.taxMinor,
      totalMinor: bill.totalMinor,
      amountToPayMinor: bill.amountToPayMinor,
      paidMinor,
      purchaseIds,
      dueDate,
    });
  }
  const grnRecords = await grnStore.listAll(1000);
  const grns: GrnAnalyticsInput[] = grnRecords.map((grn) => ({
    number: grn.number,
    purchaseId: grn.purchaseId,
    date: grn.date,
    supplierCode: grn.supplierCode,
    lines: grn.lines.map((line) => ({
      sku: line.sku,
      receivedQty: line.receivedQty,
      acceptedQty: line.acceptedQty,
      rejectedQty: line.rejectedQty,
    })),
  }));
  const paymentRecords = await vendorPaymentStore.listPayments({ limit: 500 });
  const payments: VendorPaymentAnalyticsInput[] = paymentRecords.map((payment) => ({
    reference: payment.reference,
    kind: payment.kind,
    supplierCode: payment.supplierCode,
    invoiceId: payment.invoiceId,
    status: payment.status,
    amountMinor: payment.amountMinor,
    paymentDate: payment.paymentDate,
    dueDate: payment.dueDate,
    appliedInvoiceId: payment.appliedInvoiceId,
  }));
  return { orders, bills, grns, payments };
}

/** Compute the low-stock report from reorder policies, Tryton stock snapshot and last PO prices. */
async function loadLowStockReport(asOfInput?: string) {
  const asOf = validIsoDate(asOfInput) ?? indiaDate();
  const levels = await inventoryStore.listReorderLevels(true);
  const policies: ReorderPolicyRow[] = levels.map((level) => ({
    sku: level.sku,
    reorderPoint: level.reorderPoint,
    reorderQty: level.reorderQty,
    supplierCode: level.supplierCode,
    leadTimeDays: level.leadTimeDays,
    active: level.active,
  }));
  const snapshot = await tradingErp.stockMovementSnapshot();
  const orders = await tradingErp.listPurchaseOrdersForAnalytics();
  const priceMap = new Map<string, { date: string; orderId: number; unitPrice: string; unitPriceMinor: number }>();
  for (const order of orders) {
    if (order.state === "cancelled") continue;
    for (const line of order.lines) {
      const key = line.sku.toUpperCase();
      const existing = priceMap.get(key);
      if (
        !existing ||
        order.purchaseDate > existing.date ||
        (order.purchaseDate === existing.date && order.orderId >= existing.orderId)
      ) {
        priceMap.set(key, {
          date: order.purchaseDate,
          orderId: order.orderId,
          unitPrice: line.unitPrice,
          unitPriceMinor: line.unitPriceMinor,
        });
      }
    }
  }
  const lastPrices: Record<string, { unitPrice: string; unitPriceMinor: number }> = {};
  for (const [sku, entry] of priceMap) {
    lastPrices[sku] = { unitPrice: entry.unitPrice, unitPriceMinor: entry.unitPriceMinor };
  }
  const productNames: Record<string, string | null> = {};
  for (const [sku, name] of snapshot.productNames) productNames[sku] = name;
  const report = buildLowStockReport({
    policies,
    onHandBySku: snapshot.onHandBySku,
    inTransitBySku: snapshot.inTransitBySku,
    onOrderBySku: snapshot.onOrderBySku,
    productNames,
    lastPrices,
    asOf,
  });
  return report;
}

/** Resolve a Tryton company id by the company party name. */
async function resolveTrytonCompanyId(
  client: ReturnType<typeof trytonCompanies.clientFor>,
  companyName: string,
): Promise<number | null> {
  const partyIds = await client.search("party.party", [["name", "=", companyName]], 5);
  for (const partyId of partyIds) {
    const companyIds = await client.search("company.company", [["party", "=", partyId]], 1);
    if (companyIds.length) return companyIds[0];
  }
  return null;
}

/** Last calendar day of a YYYY-MM period. */
function lastDayOfPeriod(period: string): string {
  const [year, month] = period.split("-").map(Number);
  const day = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${period}-${String(day).padStart(2, "0")}`;
}

async function productGstRate(
  productId: unknown,
): Promise<{ rate: number; source: "product" | "default" }> {
  if (typeof productId === "string" && productId) {
    try {
      const product = await medusa.getProduct(productId);
      const raw = product.metadata?.gst_rate;
      const rate = Number(raw);
      if (Number.isFinite(rate) && rate >= 0 && rate <= 28) {
        return { rate, source: "product" };
      }
    } catch {
      // Fall through to the governed default.
    }
  }
  return { rate: DEFAULT_GST_RATE_PERCENT, source: "default" };
}

/**
 * Write the seller receivable for a collected COD order: commission, GST on commission, COD fee
 * and TCS. TCS uses the product GST rate when present and the governed 18% fallback otherwise.
 */
async function postCodDues(input: {
  orderGroupId: string;
  record: { medusa_order_group: Record<string, unknown> | null };
  sellerId: string;
  policy: { commission_bps: number; cod_fee_minor: number };
  status: string;
  /** Collection month; defaults to the existing snapshot or the current period. */
  period?: string | null;
}): Promise<void> {
  if (input.status === "refused") return;
  const group = input.record.medusa_order_group ?? {};
  const lines = Array.isArray(group.lines)
    ? (group.lines as Array<Record<string, unknown>>).filter(
        (line) => line.seller_id === input.sellerId,
      )
    : [];
  const goodsMinor = lines.reduce(
    (total, line) =>
      total + Math.round(Number(line.unit_price ?? 0)) * Number(line.quantity ?? 0),
    0,
  );
  if (goodsMinor <= 0) return;
  // Per-order override wins; otherwise the seller policy rate applies.
  const orderCommission = await codStore.getOrderCommission(input.orderGroupId, input.sellerId);
  const commissionBps = orderCommission?.commission_bps ?? input.policy.commission_bps;
  const commissionSource: "override" | "policy" = orderCommission ? "override" : "policy";
  const commission = Math.round((goodsMinor * commissionBps) / 10000);
  const gstOnCommission = Math.round((commission * BAZARBEE_GST_RATE_BPS) / 10000);
  const entries: Array<{ kind: string; amountMinor: number; note: string }> = [
    {
      kind: "commission",
      amountMinor: commission,
      note:
        commissionSource === "override"
          ? `${commissionBps} bps (per-order override: ${orderCommission!.reason})`
          : `${commissionBps} bps (seller policy)`,
    },
    { kind: "gst_on_commission", amountMinor: gstOnCommission, note: "18% GST on commission" },
  ];
  if (input.policy.cod_fee_minor > 0) {
    entries.push({
      kind: "cod_fee",
      amountMinor: input.policy.cod_fee_minor,
      note: "COD collection fee",
    });
  }
  // TCS 194-O rate comes from dated configuration; the statutory 0.5% is the fallback.
  const tcsRateBps = await financeConfigStore
    .currentTcsRateBps()
    .catch(() => COD_TCS_RATE_BPS);
  let tcs = 0;
  let usedDefaultRate = false;
  for (const line of lines) {
    const { rate, source } = await productGstRate(line.product_id);
    if (source === "default") usedDefaultRate = true;
    const lineTotal = Math.round(Number(line.unit_price ?? 0)) * Number(line.quantity ?? 0);
    const taxable = Math.round(lineTotal / (1 + rate / 100));
    tcs += Math.round((taxable * tcsRateBps) / 10000);
  }
  entries.push({
    kind: "tcs",
    amountMinor: tcs,
    note: usedDefaultRate
      ? `${formatRatePercent(tcsRateBps)} of net taxable value at the 18% default GST rate (product rate not set)`
      : `${formatRatePercent(tcsRateBps)} of net taxable value (ex-GST)`,
  });
  // Reuse the period recorded when the order was first posted so a recompute does not move
  // historical dues into the current month.
  const existingDue = await codStore.getOrderDue(input.orderGroupId, input.sellerId);
  const period =
    existingDue?.period ??
    (input.period ? new Date(input.period).toISOString().slice(0, 7) : currentPeriod());
  await codStore.addDues(
    entries.map((entry) => ({
      sellerId: input.sellerId,
      period,
      kind: entry.kind,
      amountMinor: entry.amountMinor,
      sourceRef: `${input.orderGroupId}:${input.sellerId}`,
      note: entry.note,
    })),
  );
  await codStore.upsertOrderDue({
    orderGroupId: input.orderGroupId,
    sellerId: input.sellerId,
    period,
    goodsMinor,
    commissionBps,
    commissionSource,
    commissionMinor: commission,
    gstOnCommissionMinor: gstOnCommission,
    tcsMinor: tcs,
    tcsDefaultRate: usedDefaultRate,
    codFeeMinor: input.policy.cod_fee_minor,
    invoiceRef: existingDue?.invoice_ref ?? null,
  });
}

async function enqueuePrepaidSales(input: {
  orderGroupId: string;
  lines: Array<Record<string, unknown>>;
  date: string;
}): Promise<string[]> {
  if (!trytonOutbox) return [];
  const sellerIds = [
    ...new Set(
      input.lines
        .map(line => (typeof line.seller_id === "string" ? line.seller_id.trim() : ""))
        .filter(Boolean),
    ),
  ];
  const references: string[] = [];
  for (const sellerId of sellerIds) {
    const lines = input.lines.filter(line => line.seller_id === sellerId);
    const goodsMinor = lines.reduce(
      (total, line) =>
        total + Math.round(Number(line.unit_price ?? 0)) * Number(line.quantity ?? 0),
      0,
    );
    if (goodsMinor <= 0) continue;
    const policy = await codStore.getPolicy(sellerId).catch(() => null);
    const commissionBps = policy?.commission_bps ?? 300;
    const commission = Math.round((goodsMinor * commissionBps) / 10000);
    const gstOnCommission = Math.round((commission * BAZARBEE_GST_RATE_BPS) / 10000);
    const tcsRateBps = await financeConfigStore
      .currentTcsRateBps()
      .catch(() => COD_TCS_RATE_BPS);
    let tcs = 0;
    for (const line of lines) {
      const { rate } = await productGstRate(line.product_id);
      const lineTotal =
        Math.round(Number(line.unit_price ?? 0)) * Number(line.quantity ?? 0);
      const taxable = Math.round(lineTotal / (1 + rate / 100));
      tcs += Math.round((taxable * tcsRateBps) / 10000);
    }
    const sellerPayable = goodsMinor - commission - gstOnCommission - tcs;
    if (sellerPayable < 0) continue;
    const posting = prepaidSalePosting({
      company: process.env.TRYTON_COMPANY ?? "BazarBee India",
      date: input.date,
      sourceId: `${input.orderGroupId}:${sellerId}`,
      sellerId,
      grossMinor: goodsMinor,
      sellerPayableMinor: sellerPayable,
      commissionMinor: commission,
      gstOnCommissionMinor: gstOnCommission,
      tcsMinor: tcs,
      feeMinor: 0,
    });
    await trytonOutbox.enqueue(posting);
    references.push(posting.reference);
  }
  return references;
}

function duesTotals(entries: Array<{ amount_minor: number }>): number {
  return entries.reduce((total, entry) => total + Number(entry.amount_minor ?? 0), 0);
}

function duesCsv(entries: Array<Record<string, unknown>>): string {
  const header = ["seller_id", "period", "kind", "amount_minor", "currency", "source_ref", "status", "note"];
  const rows = entries.map((entry) =>
    header.map((key) => `"${String(entry[key] ?? "").replaceAll('"', '""')}"`).join(","),
  );
  return [header.join(","), ...rows].join("\n");
}

/** Order-level rows for the COD statement CSV: one line per seller per order, never a net-only total. */
function orderDuesCsv(lines: CodOrderDue[]): string {
  const header = [
    "order_ref",
    "invoice_ref",
    "seller_id",
    "period",
    "goods_minor",
    "commission_bps",
    "commission_source",
    "commission_minor",
    "gst_on_commission_minor",
    "tcs_minor",
    "cod_fee_minor",
    "adjustments_minor",
    "amount_due_minor",
    "currency",
  ];
  const rows = lines.map((line) =>
    header
      .map((key) => {
        const value =
          key === "order_ref"
            ? line.order_group_id
            : key === "commission_bps"
              ? line.commission_bps
              : key === "commission_source"
                ? line.commission_source
                : (line as unknown as Record<string, unknown>)[key];
        return `"${String(value ?? "").replaceAll('"', '""')}"`;
      })
      .join(","),
  );
  return [header.join(","), ...rows].join("\n");
}

async function handle(req: Request, url: URL, cid: string): Promise<Response> {
  if (req.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        "access-control-allow-origin": "*",
        "access-control-allow-headers": "authorization, content-type, idempotency-key, x-device-id, x-correlation-id",
        "access-control-allow-methods": "GET, POST, DELETE, OPTIONS",
      },
    });
  }

  // Razorpay webhook receiver for prepaid reconciliation. Signature-verified against
  // RAZORPAY_WEBHOOK_SECRET. It acknowledges signed events only; it never marks an order
  // paid — capture still goes through the provider's verified confirm path.
  if (url.pathname === "/v1/payments/razorpay/webhook" && req.method === "POST") {
    if (!config.razorpayWebhookSecret) {
      return problem(
        503,
        "razorpay-webhook-not-configured",
        "Razorpay webhook secret is not configured.",
      );
    }
    const rawBody = await req.text();
    if (rawBody.length > 262144) return problem(413, "payload-too-large");
    const supplied = (req.headers.get("x-razorpay-signature") ?? "").trim().toLowerCase();
    // Unsigned mode is opt-in and loud. It exists only because the owner chose not to
    // configure a webhook secret. The handler acknowledges events; it never changes
    // payment state, so an unsigned event cannot mark anything paid. Revert this the
    // moment reconciliation is implemented.
    const allowUnsigned = process.env.RAZORPAY_WEBHOOK_ALLOW_UNSIGNED === "true";
    if (!supplied && allowUnsigned) {
      console.warn(
        JSON.stringify({
          level: "warn",
          message: "razorpay webhook accepted WITHOUT signature (RAZORPAY_WEBHOOK_ALLOW_UNSIGNED=true)",
          correlation_id: cid,
        }),
      );
    } else {
      const expected = createHmac("sha256", config.razorpayWebhookSecret)
        .update(rawBody)
        .digest("hex");
      const suppliedBytes = Buffer.from(supplied, "hex");
      const expectedBytes = Buffer.from(expected, "hex");
      if (
        !/^[a-f0-9]{64}$/.test(supplied) ||
        suppliedBytes.length !== expectedBytes.length ||
        !timingSafeEqual(suppliedBytes, expectedBytes)
      ) {
        return problem(401, "invalid-signature", "Webhook signature verification failed.");
      }
    }
    let event: string | null = null;
    try {
      const parsed = JSON.parse(rawBody) as { event?: unknown };
      event = typeof parsed.event === "string" ? parsed.event : null;
    } catch {
      return problem(400, "invalid-json", "Webhook body is not valid JSON.");
    }
    console.log(
      JSON.stringify({
        level: "info",
        message: "razorpay webhook accepted",
        event,
        correlation_id: cid,
      }),
    );
    return json({ received: true, event, correlation_id: cid, test_data: false });
  }

  // Private-network-only Strapi publish/unpublish receiver. Authentication is the timestamped
  // HMAC signature; nginx blocks /v1/internal at both public hostnames.
  if (url.pathname === "/v1/internal/cms/webhooks" && req.method === "POST") {
    if (!config.cmsWebhookSecret) return problem(404, "not-found");
    const rawBody = await req.text();
    if (rawBody.length > 65536) return problem(413, "payload-too-large");
    const verified = verifyCmsWebhook(
      rawBody,
      req.headers,
      config.cmsWebhookSecret,
      new Date(),
      config.cmsWebhookToleranceSeconds,
    );
    if (!verified.ok) return problem(verified.status, verified.reason);
    try {
      const payload = verified.payload;
      const recorded = await cmsContentStore.recordWebhook({
        eventId: payload.event_id,
        eventVersion: payload.version,
        action: payload.event === "entry.publish" ? "publish" : "unpublish",
        uid: payload.uid,
        documentId: payload.document_id,
        occurredAt: payload.occurred_at,
      });
      if (recorded.applied) cmsContent.invalidate(payload.uid, payload.document_id);
      return json({
        accepted: true,
        duplicate: recorded.duplicate,
        applied: recorded.applied,
        event_id: payload.event_id,
        correlation_id: cid,
        test_data: true,
      }, recorded.duplicate ? 200 : 202);
    } catch (error) {
      console.warn("[experience-api] CMS webhook persistence failed:", (error as Error).message);
      return problem(503, "cms-webhook-store-unavailable");
    }
  }

  // Private-network-only draft preview projection. Server-to-server only: Medusa authenticates with
  // a dedicated bearer secret. nginx blocks /v1/internal at both public hostnames, and no CMS or
  // Experience API credential is ever returned to a browser.
  if (url.pathname === "/v1/internal/content/preview" && req.method === "POST") {
    if (!config.experienceOperatorSecret) return problem(404, "not-found");
    const authorization = req.headers.get("authorization") ?? "";
    const supplied = authorization.startsWith("Bearer ") ? authorization.slice(7).trim() : "";
    const suppliedBuffer = Buffer.from(supplied);
    const expectedBuffer = Buffer.from(config.experienceOperatorSecret);
    const authorized = suppliedBuffer.length === expectedBuffer.length
      && timingSafeEqual(suppliedBuffer, expectedBuffer);
    if (!authorized) return problem(401, "unauthorized");

    const rawBody = await req.text();
    if (rawBody.length > 65536) return problem(413, "payload-too-large");
    let parsed: { kind?: unknown; locale?: unknown; data?: unknown };
    try {
      parsed = JSON.parse(rawBody) as typeof parsed;
    } catch {
      return problem(400, "invalid-json");
    }
    if (parsed.kind !== "banner") return problem(400, "unsupported-content-kind");
    const locale = parsed.locale === "hi-IN" ? "hi-IN" : "en-IN";
    const now = new Date();
    const preview = buildBannerPreview(parsed.data, now);
    return json({
      kind: "banner",
      locale,
      presentation: preview.presentation ?? null,
      eligibility: preview.eligibility,
      complete: Boolean(preview.presentation),
      illustrative: true,
      generated_at: now.toISOString(),
      correlation_id: cid,
      test_data: true,
    });
  }

  // Hosted RBAC is enabled when the governed deployment supplies explicit role assignments.
  // Local legacy integration runs without that configuration retain their existing operator access.
  // Ops identity endpoints authenticate themselves: the gate with the Cloudflare assertion, the
  // TOTP forms with that assertion plus a CSRF token.
  const opsSelfAuthenticated =
    url.pathname === "/v1/ops/gate" ||
    url.pathname === "/v1/ops/totp/verify" ||
    url.pathname === "/v1/ops/totp/enroll" ||
    url.pathname === "/v1/ops/staff" ||
    url.pathname.startsWith("/v1/ops/staff/");
  const requiredRoles =
    config.pilotRoleAssignmentsJson && !opsSelfAuthenticated
      ? privilegedRoles(url.pathname)
      : null;
  if (requiredRoles) {
    const privileged = await requireAnyRole(req, requiredRoles);
    if ("response" in privileged) return privileged.response;
  }

  if (url.pathname === "/ops" || url.pathname === "/ops/") {
    // The read-only summary is superseded by the governed staff console, which handles
    // Cloudflare assertion -> login -> TOTP enrolment -> staff/audit pages itself.
    return new Response(null, {
      status: 302,
      headers: { location: "/v1/ops/staff", "cache-control": "no-store" },
    });
  }

  if (url.pathname === "/health") {
    const identityStore = await pilotAuth.ping().then(() => "connected" as const).catch(() => "unavailable" as const);
    return json({
      status: identityStore === "connected" ? "ok" : "degraded",
      environment: config.environment,
      payment_mode: config.paymentAdapterMode,
      nats: nats.connected ? "connected" : "disconnected",
      identity_store: identityStore,
      identity_mode: config.identityMode,
      pilot_user_count: pilotDirectory.users.length,
      cms_adapter: cmsContent.enabled ? "configured" : "governed-seed-fallback",
      test_data: config.environment !== "production",
      correlation_id: cid,
    }, identityStore === "connected" ? 200 : 503);
  }

  // GET /metrics — Prometheus-style resource + operational telemetry (process, pg pools,
  // offer cache, NATS consumer lag). Read-only; no transactional state.
  if (url.pathname === "/metrics") {
    const proc = processSnapshot();
    const lag = await nats.consumerLag([
      "mercur-allocation",
      "tryton-reservation",
      "reconciliation-tracker",
    ]);
    const pools: Array<[string, { total: number; idle: number; waiting: number }]> = [
      ["reservation", reservations.poolStats()],
      ["event", events.poolStats()],
      ["correlation", correlation.poolStats()],
      ["notification", notifications.poolStats()],
      ["privileged_audit", privilegedAudit.poolStats()],
      ["pilot_access", pilotAccess.poolStats()],
      ["cms_content", cmsContentStore.poolStats()],
    ];
    const lines: string[] = [
      `buildkart_process_cpu_percent ${proc.cpu_percent}`,
      `buildkart_process_rss_mb ${proc.rss_mb}`,
      `buildkart_process_heap_used_mb ${proc.heap_used_mb}`,
      `buildkart_offer_cache_entries ${offerCache.size}`,
      `buildkart_offer_cache_hits_total ${offerCacheHits}`,
      `buildkart_offer_cache_misses_total ${offerCacheMisses}`,
      `buildkart_nats_connected ${nats.connected ? 1 : 0}`,
    ];
    for (const [store, pool] of pools) {
      lines.push(`buildkart_pg_pool_total{store="${store}"} ${pool.total}`);
      lines.push(`buildkart_pg_pool_idle{store="${store}"} ${pool.idle}`);
      lines.push(`buildkart_pg_pool_waiting{store="${store}"} ${pool.waiting}`);
    }
    for (const [name, value] of Object.entries(lag)) {
      lines.push(`buildkart_nats_consumer_lag{consumer="${name}"} ${value}`);
    }
    return new Response(`${lines.join("\n")}\n`, {
      headers: { "content-type": "text/plain; version=0.0.4" },
    });
  }

  // GET /v1/ops/gate — nginx auth_request for the operator host. Not a browser endpoint.
  if (url.pathname === "/v1/ops/gate" && req.method === "GET") {
    if (!opsContext) {
      return new Response(null, {
        status: 204,
        headers: { "x-ops-gate": "off", "cache-control": "no-store" },
      });
    }
    const decision = await opsContext.gate.evaluate({
      accessJwt: req.headers.get("cf-access-jwt-assertion"),
      sessionToken: readCookie(req.headers.get("cookie"), OPS_SESSION_COOKIE),
    });
    const headers = new Headers({
      "x-ops-reason": decision.reason,
      "cache-control": "no-store",
    });
    if (decision.next) headers.set("x-ops-next", decision.next);
    if (decision.shadow) {
      headers.set("x-ops-shadow-status", String(decision.shadow.wouldBeStatus));
      headers.set("x-ops-shadow-reason", decision.shadow.reason);
    }
    return new Response(null, { status: decision.status, headers });
  }

  // GET /ops/sso — passwordless entry into the Mercur console for an authenticated operator.
  // Reached only after the ops gate has accepted the Cloudflare identity and TOTP session; nginx
  // sends browsers here when /dashboard is requested without a console session.
  if (url.pathname === "/ops/sso" && req.method === "GET") {
    const sso = opsContext?.medusaSso ?? null;
    if (!opsContext || !sso) return opsRedirect("/dashboard/login");

    const identity = await opsIdentity(req);
    if (!identity) return opsRedirect("/ops/login?next=/dashboard/");

    const session = await opsContext.sessions.resolveSession(
      readCookie(req.headers.get("cookie"), OPS_SESSION_COOKIE),
    );
    if (!session || session.email !== identity.email) {
      return opsRedirect("/ops/login?next=/dashboard/");
    }

    const staff = await opsContext.staff.get(identity.email);
    if (!staff || staff.status !== "active") {
      return opsHtml(
        opsNoticePage({
          title: "No access",
          message: "This account is not an active operator. Ask a superadmin to check the directory.",
        }),
        403,
      );
    }

    const minted = await sso.mintForEmail(staff.email);
    if (!minted) {
      // No Mercur account yet is the normal state for an invitee: enrolment comes first, the
      // password second. Send them to their pending invite instead of dead-ending on a notice.
      const token = await sso.pendingInviteToken(staff.email);
      if (token) {
        return opsRedirect(`/dashboard/invite?token=${encodeURIComponent(token)}`);
      }
      return opsHtml(
        opsNoticePage({
          title: "No Mercur account yet",
          message:
            "Your operator identity is valid, but there is no Mercur admin account for this email and no open invite. Ask a superadmin to send you an invite.",
        }),
        403,
      );
    }

    const requested = url.searchParams.get("next") ?? "/dashboard/";
    const next =
      requested.startsWith("/") && !requested.startsWith("//") ? requested : "/dashboard/";
    // Mark the bounce so nginx does not redirect again if the browser refused the cookie. Without
    // this, a blocked or dropped connect.sid loops /dashboard <-> /ops/sso forever.
    const marked = new URL(next, "https://ops.invalid");
    marked.searchParams.set("sso", "1");
    return opsRedirect(
      `${marked.pathname}${marked.search}`,
      `connect.sid=${minted.cookieValue}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${minted.expiresInSeconds}`,
    );
  }

  // GET /ops/invite — stable entry for the set-password step. Looks up the pending invite for the
  // gate-verified identity instead of carrying a token in a URL that redirects can strip. It is
  // state-aware: an invited operator who has not enrolled TOTP yet is sent to enrolment instead
  // of a 403 ("not an active operator"), because enrolment is what makes the row active.
  if (url.pathname === "/ops/invite" && req.method === "GET") {
    const sso = opsContext?.medusaSso ?? null;
    if (!opsContext || !sso) return opsRedirect("/dashboard/login");

    const identity = await opsIdentity(req);
    if (!identity) return opsRedirect("/ops/login?next=/ops/invite");

    const staff = await opsContext.staff.get(identity.email);
    if (!staff || staff.status === "disabled") {
      return opsHtml(
        opsNoticePage({
          title: "No access",
          message: "This account is not on the ops staff list. Ask a superadmin to check the directory.",
        }),
        403,
      );
    }
    if (!staff.totpEnrolled) {
      return opsRedirect("/ops/enroll?next=/ops/invite");
    }

    const session = await opsContext.sessions.resolveSession(
      readCookie(req.headers.get("cookie"), OPS_SESSION_COOKIE),
    );
    if (!session || session.email !== identity.email) {
      return opsRedirect("/ops/login?next=/ops/invite");
    }

    if (staff.status !== "active") {
      return opsHtml(
        opsNoticePage({
          title: "No access",
          message: "This account is not an active operator. Ask a superadmin to check the directory.",
        }),
        403,
      );
    }

    const token = await sso.pendingInviteToken(staff.email);
    if (!token) {
      return opsHtml(
        opsNoticePage({
          title: "No open invite",
          message:
            "There is no open invite for this email. Ask a superadmin to send a new one, then open this link again.",
        }),
        403,
      );
    }
    return opsRedirect(`/dashboard/invite?token=${encodeURIComponent(token)}`);
  }

  // GET /ops/start — the one entry link emailed to every invited operator. It walks the
  // onboarding state machine in order (Cloudflare identity -> directory row -> TOTP enrolment ->
  // TOTP session -> pending Mercur invite or dashboard), so the invitee never has to guess which
  // screen comes next and never lands on Mercur's email/password form without a password.
  if (url.pathname === "/ops/start" && req.method === "GET") {
    if (!opsContext) {
      return opsHtml(
        opsNoticePage({
          title: "Not configured",
          message: "Ops identity is not enabled in this environment.",
        }),
        404,
      );
    }
    const identity = await opsIdentity(req);
    if (!identity) {
      return opsHtml(
        opsNoticePage({
          title: "Access required",
          message: "Open this page through Cloudflare Access.",
        }),
        401,
      );
    }
    const staff = await opsContext.staff.get(identity.email);
    if (!staff || staff.status === "disabled") {
      return opsHtml(
        opsNoticePage({
          title: "No access",
          message:
            "This account is not on the ops staff list. Ask a superadmin to check the directory.",
        }),
        403,
      );
    }
    if (!staff.totpEnrolled) {
      return opsRedirect("/ops/enroll?next=/ops/start");
    }
    const session = await opsContext.sessions.resolveSession(
      readCookie(req.headers.get("cookie"), OPS_SESSION_COOKIE),
    );
    if (!session || session.email !== staff.email) {
      const device = await resolveTrustedDevice(req, staff);
      if (device) {
        const issued = await opsContext.sessions.issueSession({
          email: staff.email,
          name: staff.name,
          roles: staff.roles,
          accessSub: identity.sub,
          totpAt: device.totpConfirmedAt,
        });
        return opsRedirect(
          "/ops/start",
          opsSessionCookie(issued.session_token, issued.expires_in_seconds),
        );
      }
      return opsRedirect("/ops/login?next=/ops/start");
    }
    if (staff.status !== "active") {
      return opsHtml(
        opsNoticePage({
          title: "No access",
          message: "This account is not an active operator. Ask a superadmin to check the directory.",
        }),
        403,
      );
    }
    const token = opsContext.medusaSso
      ? await opsContext.medusaSso.pendingInviteToken(staff.email)
      : null;
    if (token) return opsRedirect(`/dashboard/invite?token=${encodeURIComponent(token)}`);
    return opsRedirect("/dashboard/");
  }

  // GET /ops/login — TOTP step for a staff user already verified by Cloudflare Access.
  if (url.pathname === "/ops/login" && req.method === "GET") {
    if (!opsContext) {
      return opsHtml(
        opsNoticePage({
          title: "Not configured",
          message: "Ops identity is not enabled in this environment.",
        }),
        404,
      );
    }
    const identity = await opsIdentity(req);
    if (!identity) {
      return opsHtml(
        opsNoticePage({
          title: "Access required",
          message: "Open this page through Cloudflare Access.",
        }),
        401,
      );
    }
    const staff = await opsContext.staff.get(identity.email);
    if (!staff || staff.status === "disabled") {
      return opsHtml(
        opsNoticePage({
          title: "No access",
          message: "This account is not on the ops staff list.",
        }),
        403,
      );
    }
    const next = safeOpsNext(url.searchParams.get("next"));
    if (!staff.totpEnrolled) {
      // Carry the destination through enrolment, otherwise a deep link (an invite, for example) is
      // lost and the person restarts at /dashboard.
      return opsRedirect(`/ops/enroll?next=${encodeURIComponent(next)}`);
    }
    const existing = await opsContext.sessions.resolveSession(
      readCookie(req.headers.get("cookie"), OPS_SESSION_COOKIE),
    );
    if (existing?.email === staff.email) return opsRedirect(next);
    const device = await resolveTrustedDevice(req, staff);
    if (device) {
      const issued = await opsContext.sessions.issueSession({
        email: staff.email,
        name: staff.name,
        roles: staff.roles,
        accessSub: identity.sub,
        totpAt: device.totpConfirmedAt,
      });
      return opsRedirect(next, opsSessionCookie(issued.session_token, issued.expires_in_seconds));
    }
    const notice =
      url.searchParams.get("notice") === "refreshed"
        ? "Your sign-in was refreshed after the session timed out. Enter the authenticator code to continue."
        : undefined;
    return opsHtml(
      opsLoginPage({
        email: staff.email,
        csrf: issueFormToken(staff.email, opsContext.formKey),
        next,
        ...(notice ? { notice } : {}),
      }),
    );
  }

  // GET /ops/enroll — first-time authenticator setup for an invited staff user.
  if (url.pathname === "/ops/enroll" && req.method === "GET") {
    if (!opsContext) return opsRedirect("/ops/login");
    const identity = await opsIdentity(req);
    if (!identity) {
      return opsHtml(
        opsNoticePage({
          title: "Access required",
          message: "Open this page through Cloudflare Access.",
        }),
        401,
      );
    }
    const staff = await opsContext.staff.get(identity.email);
    if (!staff || staff.status === "disabled") {
      return opsHtml(
        opsNoticePage({
          title: "No access",
          message: "This account is not on the ops staff list.",
        }),
        403,
      );
    }
    if (staff.totpEnrolled) {
      const next = safeOpsNext(url.searchParams.get("next"));
      return opsRedirect(`/ops/login?next=${encodeURIComponent(next)}`);
    }
    const enrollNext = safeOpsNext(url.searchParams.get("next"));
    let state = await opsContext.staff.getTotpState(staff.email);
    if (!state?.secret) {
      const secret = generateTotpSecret();
      const started = await opsContext.staff.beginEnrollment(staff.email, secret);
      if (!started) return opsRedirect("/ops/login");
      state = await opsContext.staff.getTotpState(staff.email);
    }
    if (!state?.secret) {
      return opsHtml(
        opsNoticePage({
          title: "Enrolment unavailable",
          message: "The authenticator secret could not be prepared. Try again.",
        }),
        500,
      );
    }
    return opsHtml(
      opsEnrollPage({
        email: staff.email,
        csrf: issueFormToken(staff.email, opsContext.formKey),
        secret: state.secret,
        uri: otpauthUri(state.secret, staff.email),
        next: enrollNext,
      }),
    );
  }

  // GET /ops/logout — clear the ops session cookie.
  if (url.pathname === "/ops/logout" && req.method === "GET") {
    if (opsContext) {
      await opsContext.sessions.revokeSession(
        readCookie(req.headers.get("cookie"), OPS_SESSION_COOKIE),
      );
    }
    return opsRedirect("/ops/login", clearOpsSessionCookie());
  }

  // POST /v1/ops/totp/verify — verify TOTP or a recovery code and issue the ops session.
  // A GET to the form action happens when a Cloudflare Access session expires mid-login, when
  // the URL is opened directly, or from a stale bookmark. Send the operator back to the login
  // form (preserving a safe `next` target) instead of returning a bare JSON 404.
  if (url.pathname === "/v1/ops/totp/verify" && req.method === "GET") {
    const next = safeOpsNext(url.searchParams.get("next"));
    const params = new URLSearchParams({ notice: "refreshed" });
    if (next !== "/dashboard/") params.set("next", next);
    return opsRedirect(`/ops/login?${params.toString()}`);
  }

  if (url.pathname === "/v1/ops/totp/enroll" && req.method === "GET") {
    return opsRedirect("/ops/enroll");
  }

  if (url.pathname === "/v1/ops/totp/verify" && req.method === "POST") {
    if (!opsContext) return problem(404, "not-found");
    if (!sameOriginPost(req)) {
      return opsHtml(
        opsNoticePage({ title: "Rejected", message: "Cross-origin form submission." }),
        403,
      );
    }
    const limited = await enforceAuthRateLimit(req, "ops-totp-verify", {
      ipLimit: 20,
      windowSeconds: 600,
    });
    if (limited) {
      return opsHtml(
        opsNoticePage({
          title: "Too many attempts",
          message: "Wait a few minutes before trying again.",
        }),
        429,
      );
    }
    let code = "";
    let next = "/dashboard/";
    let csrfToken = "";
    let remember = false;
    try {
      const form = await req.formData();
      code = String(form.get("code") ?? "").trim();
      next = safeOpsNext(String(form.get("next") ?? ""));
      csrfToken = String(form.get("csrf") ?? "");
      remember = rememberDeviceRequested(form.get("remember"));
    } catch {
      return problem(400, "invalid-request-body", "Expected a form body.");
    }
    const identity = await opsIdentity(req);
    if (!identity) return problem(401, "access-required", "Cloudflare Access is required.");
    if (!verifyFormToken(csrfToken, identity.email, opsContext.formKey)) {
      return opsHtml(
        opsNoticePage({ title: "Expired form", message: "Reload the sign-in page and try again." }),
        403,
      );
    }
    const staff = await opsContext.staff.get(identity.email);
    if (!staff || staff.status === "disabled") {
      return opsHtml(
        opsNoticePage({ title: "No access", message: "This account is not on the ops staff list." }),
        403,
      );
    }
    // Already signed in (e.g. a stale tab or a double-submitted form after another tab
    // succeeded): land on the destination instead of rejecting a now-replayed code.
    const existing = await opsContext.sessions.resolveSession(
      readCookie(req.headers.get("cookie"), OPS_SESSION_COOKIE),
    );
    if (existing?.email === staff.email) return opsRedirect(next);
    if (staff.lockedUntil && new Date(staff.lockedUntil).getTime() > Date.now()) {
      return opsHtml(
        opsNoticePage({
          title: "Temporarily locked",
          message: "Too many failed codes. Try again in 15 minutes or ask a superadmin to reset.",
        }),
        423,
      );
    }
    const state = await opsContext.staff.getTotpState(staff.email);
    if (!state?.secret) return opsRedirect(`/ops/enroll?next=${encodeURIComponent(next)}`);

    let success = false;
    let replay = false;
    if (/^\d{6}$/.test(code)) {
      const result = verifyTotp(state.secret, code, state.lastStep);
      if (result.valid) {
        success = await opsContext.staff.consumeTotpStep(staff.email, result.step);
        replay = !success;
      }
    } else {
      success = await opsContext.staff.consumeRecoveryCode(staff.email, code);
    }

    if (success) {
      const issued = await opsContext.sessions.issueSession({
        email: staff.email,
        name: staff.name,
        roles: staff.roles,
        accessSub: identity.sub,
        totpAt: new Date().toISOString(),
      });
      const cookies = [opsSessionCookie(issued.session_token, issued.expires_in_seconds)];
      if (remember && staff.totpConfirmedAt) {
        try {
          const trusted = await opsContext.devices.issue({
            email: staff.email,
            totpConfirmedAt: staff.totpConfirmedAt,
            userAgent: req.headers.get("user-agent"),
            ttlSeconds: OPS_DEVICE_TTL_SECONDS,
          });
          cookies.push(opsDeviceCookie(trusted.token));
        } catch (error) {
          console.warn("[ops-device] issue failed:", (error as Error).message);
        }
      } else {
        const presented = readCookie(req.headers.get("cookie"), OPS_DEVICE_COOKIE);
        if (presented) {
          try {
            await opsContext.devices.revokeByToken(presented);
          } catch (error) {
            console.warn("[ops-device] revoke failed:", (error as Error).message);
          }
          cookies.push(clearOpsDeviceCookie());
        }
      }
      return opsRedirect(next, cookies);
    }

    const failure = await opsContext.staff.registerFailure(staff.email);
    if (failure.lockedUntil && new Date(failure.lockedUntil).getTime() > Date.now()) {
      return opsHtml(
        opsNoticePage({
          title: "Temporarily locked",
          message: "Too many failed codes. Try again in 15 minutes or ask a superadmin to reset.",
        }),
        423,
      );
    }
    return opsHtml(
      opsLoginPage({
        email: staff.email,
        csrf: issueFormToken(staff.email, opsContext.formKey),
        next,
        error:
          replay
            ? "That code was already used. Wait for the next code."
            : "That code was not accepted.",
      }),
      401,
    );
  }

  // POST /v1/ops/totp/enroll — confirm the first authenticator code and show recovery codes once.
  if (url.pathname === "/v1/ops/totp/enroll" && req.method === "POST") {
    if (!opsContext) return problem(404, "not-found");
    if (!sameOriginPost(req)) {
      return opsHtml(
        opsNoticePage({ title: "Rejected", message: "Cross-origin form submission." }),
        403,
      );
    }
    const limited = await enforceAuthRateLimit(req, "ops-totp-enroll", {
      ipLimit: 10,
      windowSeconds: 600,
    });
    if (limited) {
      return opsHtml(
        opsNoticePage({
          title: "Too many attempts",
          message: "Wait a few minutes before trying again.",
        }),
        429,
      );
    }
    let code = "";
    let csrfToken = "";
    let nextRaw = "";
    try {
      const form = await req.formData();
      code = String(form.get("code") ?? "").trim();
      csrfToken = String(form.get("csrf") ?? "");
      nextRaw = String(form.get("next") ?? "");
    } catch {
      return problem(400, "invalid-request-body", "Expected a form body.");
    }
    const identity = await opsIdentity(req);
    if (!identity) return problem(401, "access-required", "Cloudflare Access is required.");
    if (!verifyFormToken(csrfToken, identity.email, opsContext.formKey)) {
      return opsHtml(
        opsNoticePage({ title: "Expired form", message: "Reload the setup page and try again." }),
        403,
      );
    }
    const staff = await opsContext.staff.get(identity.email);
    if (!staff || staff.status === "disabled") {
      return opsHtml(
        opsNoticePage({ title: "No access", message: "This account is not on the ops staff list." }),
        403,
      );
    }
    const next = safeOpsNext(nextRaw);
    if (staff.totpEnrolled) return opsRedirect(`/ops/login?next=${encodeURIComponent(next)}`);
    const state = await opsContext.staff.getTotpState(staff.email);
    if (!state?.secret) return opsRedirect(`/ops/enroll?next=${encodeURIComponent(next)}`);
    const result = verifyTotp(state.secret, code, null);
    if (!result.valid) {
      const failure = await opsContext.staff.registerFailure(staff.email);
      if (failure.lockedUntil && new Date(failure.lockedUntil).getTime() > Date.now()) {
        return opsHtml(
          opsNoticePage({
            title: "Temporarily locked",
            message: "Too many failed codes. Ask a superadmin to reset your enrolment.",
          }),
          423,
        );
      }
      return opsHtml(
        opsEnrollPage({
          email: staff.email,
          csrf: issueFormToken(staff.email, opsContext.formKey),
          secret: state.secret,
          uri: otpauthUri(state.secret, staff.email),
          error: "That code was not accepted. Check the device clock and try the next code.",
        }),
        401,
      );
    }
    const recoveryCodes = generateRecoveryCodes();
    const confirmed = await opsContext.staff.confirmEnrollment(
      staff.email,
      recoveryCodes,
      staff.email,
      result.step,
    );
    if (!confirmed) return opsRedirect(`/ops/login?next=${encodeURIComponent(next)}`);
    return opsHtml(opsRecoveryPage({ codes: recoveryCodes, next }));
  }

  // GET /ops/staff - superadmin staff directory.
  if (url.pathname === "/ops/staff" && req.method === "GET") {
    if (!opsContext) return opsActorHtmlError("not-configured");
    const auth = await resolveOpsActor(req);
    if ("error" in auth) return opsActorHtmlError(auth.error);
    return renderStaffPage(auth.actor, {
      message: url.searchParams.get("message") ?? undefined,
      error: url.searchParams.get("error") ?? undefined,
    });
  }

  // POST /ops/staff - staff actions from the page.
  if (url.pathname === "/ops/staff" && req.method === "POST") {
    if (!opsContext) return opsActorHtmlError("not-configured");
    const auth = await resolveOpsActor(req);
    if ("error" in auth) return opsActorHtmlError(auth.error);
    if (!sameOriginPost(req)) {
      return problem(403, "cross-origin", "Cross-origin form submission.");
    }
    let action = "";
    let email = "";
    let reason = "";
    let name = "";
    let status = "";
    let csrfToken = "";
    let roles: string[] = [];
    try {
      const form = await req.formData();
      action = String(form.get("action") ?? "");
      email = String(form.get("email") ?? "").trim().toLowerCase();
      reason = String(form.get("reason") ?? "").trim();
      name = String(form.get("name") ?? "").trim();
      status = String(form.get("status") ?? "");
      csrfToken = String(form.get("csrf") ?? "");
      roles = form.getAll("roles").map(String);
    } catch {
      return problem(400, "invalid-request-body", "Expected a form body.");
    }
    if (!verifyFormToken(csrfToken, auth.actor.email, opsContext.formKey)) {
      return opsHtml(
        opsNoticePage({
          title: "Expired form",
          message: "Reload the staff page and try again.",
        }),
        403,
      );
    }
    // The row already identifies the person, and the actor is recorded by the audit trail, so a
    // typed reason only slowed things down. Keep a default instead of blocking the action.
    reason = reason || "Changed from the staff directory";
    const back = (kind: "message" | "error", text: string) =>
      opsRedirect(`/ops/staff?${kind}=${encodeURIComponent(text)}`);
    try {
      if (action === "invite") {
        const nextRoles = roles as OpsStaffRole[];
        if (needsSecondApproval("create", null, nextRoles)) {
          const request = await opsContext.staff.createRequest({
            action: "create",
            targetEmail: email,
            payload: { email, name, roles: nextRoles },
            reason,
            requestedBy: auth.actor.email,
          });
          return back("message", `Second approval required: request ${request.id} is pending.`);
        }
        const existingEmails = (await opsContext.staff.list()).map((person) => person.email);
        const similarWarning = nearDuplicateWarning(email, existingEmails);
        const created = await opsContext.staff.create({
          email,
          name,
          roles: nextRoles,
          actorEmail: auth.actor.email,
          reason,
        });
        // Each step reports itself, and the three external calls are independent, so they run in
        // parallel. Sequentially the console waited ~2-3 s for Cloudflare, then Mercur, then Resend.
        const [syncWarning, mercur, emailWarning] = await Promise.all([
          syncOpsStaff(created),
          createMercurInvite(created.email),
          sendStaffInviteEmail({ email: created.email, name: created.name }),
        ]);
        const steps: { label: string; ok: boolean; detail: string }[] = [
          { label: "directory", ok: true, detail: `created (${created.status})` },
          {
            label: "cloudflare groups",
            ok: !syncWarning,
            detail: syncWarning ?? "synced",
          },
          {
            label: "mercur invite",
            ok: mercur.status === "created",
            detail:
              mercur.status === "created"
                ? inviteCreatedDetail(mercur.id, mercur.replacedInviteIds)
                : mercur.status === "failed"
                  ? mercur.error
                  : "invite automation is not configured",
          },
          {
            label: "invite email",
            ok: !emailWarning && mercur.status === "created",
            detail:
              emailWarning ??
              (mercur.status === "created"
                ? "sent"
                : "sent, but there is no Mercur invite yet — reissue the invite once Mercur is reachable"),
          },
        ];
        if (similarWarning) {
          steps.push({ label: "similar staff email", ok: false, detail: similarWarning });
        }
        if (created.roles.includes("super_admin")) {
          alertPrivilegeChange({
            action: "super_admin granted",
            actor: auth.actor.email,
            target: created.email,
            detail: `Invited with roles: ${created.roles.join(", ")}`,
          });
        }
        return renderStaffPage(auth.actor, {
          message: similarWarning
            ? `Invited ${created.email}. Check the spelling: ${similarWarning}`
            : `Invited ${created.email}.`,
          report: steps,
          reportTitle: "Invite steps",
          inviteAnother: true,
          inviteEmail: created.email,
          inviteUrl: mercur.status === "created" ? mercur.url : undefined,
        });
      }
      if (action === "reissue-invite") {
        const target = await opsContext.staff.get(email);
        if (!target) return back("error", "Staff user not found.");
        if (target.status === "disabled") {
          return back("error", "Restore access before reissuing an invite for a disabled account.");
        }
        const mercur = await createMercurInvite(target.email);
        if (mercur.status !== "created") {
          return renderStaffPage(auth.actor, {
            error: `Could not reissue the invite for ${target.email}.`,
            reportTitle: "Invite steps",
            report: [
              {
                label: "mercur invite",
                ok: false,
                detail:
                  mercur.status === "failed"
                    ? mercur.error
                    : "invite automation is not configured",
              },
            ],
          });
        }
        const emailWarning = await sendStaffInviteEmail({
          email: target.email,
          name: target.name,
        });
        await opsContext.staff.recordEvent(
          target.email,
          auth.actor.email,
          "staff.invite_reissued",
          reason,
          { invite_id: mercur.id, replaced_invite_ids: mercur.replacedInviteIds, email_sent: !emailWarning },
        );
        return renderStaffPage(auth.actor, {
          message: `Reissued the Mercur invite for ${target.email}.`,
          reportTitle: "Invite steps",
          report: [
            {
              label: "mercur invite",
              ok: true,
              detail: inviteCreatedDetail(mercur.id, mercur.replacedInviteIds),
            },
            { label: "invite email", ok: !emailWarning, detail: emailWarning ?? "sent" },
          ],
          inviteEmail: target.email,
          inviteUrl: mercur.url,
        });
      }
      if (action === "offboard") {
        if (!opsContext?.offboard) {
          return back("error", "Access removal is not configured in this environment.");
        }
        const target = await opsContext.staff.get(email);
        if (!target) return back("error", "Staff user not found.");
        const report = await opsContext.offboard.run(
          email,
          auth.actor.email,
          reason,
          // Removal must obey the same lockout rules as disabling: no self-removal, and never the
          // last active superadmin.
          (people) =>
            superadminChangeError({
              action: "status",
              actorEmail: auth.actor.email,
              targetEmail: email,
              status: "disabled",
              staff: people,
            }),
        );
        const complete = report.every((step) => step.ok);
        return renderStaffPage(auth.actor, {
          message: complete
            ? `Access removed for ${email}.`
            : `Access removal for ${email} did not complete every step.`,
          report,
        });
      }
      if (action === "reinstate") {
        if (!opsContext?.offboard) {
          return back("error", "Access management is not configured in this environment.");
        }
        const target = await opsContext.staff.get(email);
        if (!target) return back("error", "Staff user not found.");
        const enabled = await opsContext.staff.setStatus(email, "active", auth.actor.email, reason);
        if (!enabled.ok) return back("error", enabled.message);
        const warning = await syncOpsStaff(enabled.staff);
        if (warning) return back("error", warning);
        const restored = await opsContext.offboard.reinstate(email, auth.actor.email, reason);
        let emailWarning: string | null = null;
        if (restored.inviteUrl) {
          emailWarning = await sendStaffInviteEmail({
            email,
            name: target.name,
          });
        }
        return renderStaffPage(auth.actor, {
          message: emailWarning
            ? `Restored ${email} and synced the Access group. ${emailWarning}`
            : `Restored ${email} and synced the Access group.`,
          report: restored.steps,
        });
      }
      if (action === "roles") {
        const target = await opsContext.staff.get(email);
        if (!target) return back("error", "Staff user not found.");
        const nextRoles = roles as OpsStaffRole[];
        if (needsSecondApproval("roles", target, nextRoles)) {
          const request = await opsContext.staff.createRequest({
            action: "roles",
            targetEmail: email,
            payload: { email, roles: nextRoles },
            reason,
            requestedBy: auth.actor.email,
          });
          return back("message", `Second approval required: request ${request.id} is pending.`);
        }
        const result = await opsContext.staff.setRoles(
          email,
          nextRoles,
          auth.actor.email,
          reason,
          (staffSnapshot) =>
            superadminChangeError({
              action: "roles",
              actorEmail: auth.actor.email,
              targetEmail: email,
              roles: nextRoles,
              staff: staffSnapshot,
            }),
        );
        if (!result.ok) return back("error", result.message);
        const updated = result.staff;
        const warning = await syncOpsStaff(updated);
        if (warning) return back("error", warning);
        if (target.roles.includes("super_admin") || updated.roles.includes("super_admin")) {
          alertPrivilegeChange({
            action: "operator roles changed",
            actor: auth.actor.email,
            target: updated.email,
            detail: `${target.roles.join(", ") || "(none)"} -> ${updated.roles.join(", ") || "(none)"}`,
          });
        }
        return back("message", `Roles updated for ${updated.email} and synced.`);
      }
      if (action === "status") {
        const nextStatus =
          status === "active" ? "active" : status === "disabled" ? "disabled" : null;
        if (!nextStatus) return back("error", "Invalid status.");
        const target = await opsContext.staff.get(email);
        if (!target) return back("error", "Staff user not found.");
        if (needsSecondApproval("status", target)) {
          const request = await opsContext.staff.createRequest({
            action: "status",
            targetEmail: email,
            payload: { email, status: nextStatus },
            reason,
            requestedBy: auth.actor.email,
          });
          return back("message", `Second approval required: request ${request.id} is pending.`);
        }
        const result = await opsContext.staff.setStatus(
          email,
          nextStatus,
          auth.actor.email,
          reason,
          (staffSnapshot) =>
            superadminChangeError({
              action: "status",
              actorEmail: auth.actor.email,
              targetEmail: email,
              status: nextStatus,
              staff: staffSnapshot,
            }),
        );
        if (!result.ok) return back("error", result.message);
        const updated = result.staff;
        const warning = await syncOpsStaff(updated);
        if (warning) return back("error", warning);
        if (target.roles.includes("super_admin")) {
          alertPrivilegeChange({
            action: `super_admin ${updated.status === "disabled" ? "disabled" : "enabled"}`,
            actor: auth.actor.email,
            target: updated.email,
            detail: `status ${target.status} -> ${updated.status}`,
          });
        }
        // A disable or re-enable is one click and easy to get wrong from a long list, so the result
        // page offers the reversal instead of asking the operator to hunt for the right row.
        return renderStaffPage(auth.actor, {
          message: `${updated.email} is now ${updated.status} and synced.`,
          undo:
            updated.status !== target.status
              ? {
                  email: updated.email,
                  status: target.status === "disabled" ? "disabled" : "active",
                }
              : undefined,
        });
      }
      if (action === "reset-totp") {
        const target = await opsContext.staff.get(email);
        if (!target) return back("error", "Staff user not found.");
        if (needsSecondApproval("reset_totp", target)) {
          const request = await opsContext.staff.createRequest({
            action: "reset_totp",
            targetEmail: email,
            payload: { email },
            reason,
            requestedBy: auth.actor.email,
          });
          return back("message", `Second approval required: request ${request.id} is pending.`);
        }
        const updated = await opsContext.staff.resetEnrollment(email, auth.actor.email, reason);
        if (!updated) return back("error", "Staff user not found.");
        if (target.roles.includes("super_admin")) {
          alertPrivilegeChange({
            action: "super_admin TOTP reset",
            actor: auth.actor.email,
            target: updated.email,
            detail: reason,
          });
        }
        // A reset cannot be undone — the old secret is gone — so the page proves what happened and
        // points at the trail rather than leaving the operator to trust a one-line banner.
        return renderStaffPage(auth.actor, {
          message: `TOTP reset for ${updated.email}; they must enrol again.`,
          auditEmail: updated.email,
        });
      }
      return problem(400, "unknown-action", "Unknown staff action.");
    } catch (error) {
      return back("error", (error as Error).message);
    }
  }

  // POST /ops/staff/approvals - second-superadmin decision on a pending request.
  if (url.pathname === "/ops/staff/approvals" && req.method === "POST") {
    if (!opsContext) return opsActorHtmlError("not-configured");
    const auth = await resolveOpsActor(req);
    if ("error" in auth) return opsActorHtmlError(auth.error);
    if (!sameOriginPost(req)) {
      return problem(403, "cross-origin", "Cross-origin form submission.");
    }
    let requestId = "";
    let decision = "";
    let reason = "";
    let csrfToken = "";
    try {
      const form = await req.formData();
      requestId = String(form.get("request_id") ?? "").trim();
      decision = String(form.get("decision") ?? "").trim();
      reason = String(form.get("reason") ?? "").trim();
      csrfToken = String(form.get("csrf") ?? "");
    } catch {
      return problem(400, "invalid-request-body", "Expected a form body.");
    }
    if (!verifyFormToken(csrfToken, auth.actor.email, opsContext.formKey)) {
      return opsHtml(
        opsNoticePage({ title: "Expired form", message: "Reload the staff page and try again." }),
        403,
      );
    }
    if (decision !== "approved" && decision !== "rejected") {
      return problem(400, "invalid-decision", "Decision must be approved or rejected.");
    }
    if (!reason) {
      return opsRedirect(`/ops/staff?error=${encodeURIComponent("A decision reason is required.")}`);
    }
    const request = await opsContext.staff.decideRequest(
      requestId,
      decision,
      auth.actor.email,
      reason,
    );
    if (!request) {
      return opsRedirect(
        `/ops/staff?error=${encodeURIComponent("Request not found, already decided, expired, or your own.")}`,
      );
    }
    const back = (kind: "message" | "error", text: string) =>
      opsRedirect(`/ops/staff?${kind}=${encodeURIComponent(text)}`);
    if (decision === "rejected") {
      return back("message", `Request ${request.id} rejected.`);
    }
    const baseReason = `approved request ${request.id}: ${request.reason}`;
    try {
      if (request.action === "create") {
        const created = await opsContext.staff.create({
          email: request.targetEmail,
          name: String(request.payload.name ?? ""),
          roles: requestedRoles(request.payload),
          actorEmail: auth.actor.email,
          reason: baseReason,
        });
        const [warning, mercur, emailWarning] = await Promise.all([
          syncOpsStaff(created),
          createMercurInvite(created.email),
          sendStaffInviteEmail({ email: created.email, name: created.name }),
        ]);
        if (created.roles.includes("super_admin")) {
          alertPrivilegeChange({
            action: "super_admin granted (second approval)",
            actor: auth.actor.email,
            target: created.email,
            detail: `Approved request ${request.id} by ${request.requestedBy}; roles: ${created.roles.join(", ")}`,
          });
        }
        const mercurDetail =
          mercur.status === "created"
            ? inviteCreatedDetail(mercur.id, mercur.replacedInviteIds)
            : mercur.status === "failed"
              ? `Mercur invite failed: ${mercur.error}. Create the user in Mercur manually.`
              : "Mercur invite automation is not configured; create the user in Mercur manually.";
        if (warning) {
          return renderStaffPage(auth.actor, {
            message: `Approved: ${created.email} created.`,
            report: [
              { label: "cloudflare groups", ok: false, detail: warning },
              { label: "mercur invite", ok: mercur.status === "created", detail: mercurDetail },
              {
                label: "invite email",
                ok: !emailWarning,
                detail: emailWarning ?? "sent",
              },
            ],
            inviteEmail: created.email,
            inviteUrl: mercur.status === "created" ? mercur.url : undefined,
          });
        }
        return renderStaffPage(auth.actor, {
          message: `Approved: ${created.email} created and synced.`,
          inviteEmail: created.email,
          inviteUrl: mercur.status === "created" ? mercur.url : undefined,
          inviteWarning:
            mercur.status !== "created"
              ? mercurDetail
              : emailWarning ?? undefined,
        });
      }
      if (request.action === "roles") {
        const roles = requestedRoles(request.payload);
        const result = await opsContext.staff.setRoles(
          request.targetEmail,
          roles,
          auth.actor.email,
          baseReason,
          (staffSnapshot) =>
            superadminChangeError({
              action: "roles",
              actorEmail: auth.actor.email,
              targetEmail: request.targetEmail,
              roles,
              staff: staffSnapshot,
            }),
        );
        if (!result.ok) {
          await opsContext.staff.markRequestFailed(request.id, result.message);
          return back("error", result.message);
        }
        const updated = result.staff;
        const warning = await syncOpsStaff(updated);
        if (warning) return back("error", warning);
        if (roles.includes("super_admin")) {
          alertPrivilegeChange({
            action: "operator roles changed (second approval)",
            actor: auth.actor.email,
            target: updated.email,
            detail: `Approved request ${request.id} by ${request.requestedBy}; roles: ${updated.roles.join(", ") || "(none)"}`,
          });
        }
        return back("message", `Approved: roles updated for ${updated.email}.`);
      }
      if (request.action === "status") {
        const nextStatus =
          request.payload.status === "active"
            ? "active"
            : request.payload.status === "disabled"
              ? "disabled"
              : null;
        if (!nextStatus) {
          await opsContext.staff.markRequestFailed(request.id, "Invalid status in request.");
          return back("error", "Invalid status in request.");
        }
        const result = await opsContext.staff.setStatus(
          request.targetEmail,
          nextStatus,
          auth.actor.email,
          baseReason,
          (staffSnapshot) =>
            superadminChangeError({
              action: "status",
              actorEmail: auth.actor.email,
              targetEmail: request.targetEmail,
              status: nextStatus,
              staff: staffSnapshot,
            }),
        );
        if (!result.ok) {
          await opsContext.staff.markRequestFailed(request.id, result.message);
          return back("error", result.message);
        }
        const updated = result.staff;
        const warning = await syncOpsStaff(updated);
        if (warning) return back("error", warning);
        return back("message", `Approved: ${updated.email} is now ${updated.status}.`);
      }
      if (request.action === "reset_totp") {
        const updated = await opsContext.staff.resetEnrollment(
          request.targetEmail,
          auth.actor.email,
          baseReason,
        );
        if (!updated) {
          await opsContext.staff.markRequestFailed(request.id, "Staff user not found.");
          return back("error", "Staff user not found.");
        }
        return back("message", `Approved: TOTP reset for ${updated.email}.`);
      }
      await opsContext.staff.markRequestFailed(request.id, "Unknown request action.");
      return back("error", "Unknown request action.");
    } catch (error) {
      const message = (error as Error).message;
      await opsContext.staff.markRequestFailed(request.id, message);
      return back("error", message);
    }
  }

  // GET /ops/staff/audit - audit trail for one staff user.
  if (url.pathname === "/ops/staff/audit" && req.method === "GET") {
    if (!opsContext) return opsActorHtmlError("not-configured");
    const auth = await resolveOpsActor(req);
    if ("error" in auth) return opsActorHtmlError(auth.error);
    const email = (url.searchParams.get("email") ?? "").trim().toLowerCase();
    if (!email) return opsRedirect("/ops/staff");
    const rows = await opsContext.staff.auditTrail(email, 200);
    return opsHtml(
      opsStaffAuditPage({
        actorEmail: auth.actor.email,
        targetEmail: email,
        rows,
      }),
    );
  }

  // GET /v1/ops/staff - JSON list.
  if (url.pathname === "/v1/ops/staff" && req.method === "GET") {
    if (!opsContext) return problem(404, "not-found");
    const auth = await resolveOpsActor(req);
    if ("error" in auth) return opsActorJsonError(auth.error);
    return json({ items: await opsContext.staff.list() });
  }

  // GET /v1/ops/staff/requests - pending second-approval requests.
  if (url.pathname === "/v1/ops/staff/requests" && req.method === "GET") {
    if (!opsContext) return problem(404, "not-found");
    const auth = await resolveOpsActor(req);
    if ("error" in auth) return opsActorJsonError(auth.error);
    return json({ items: await opsContext.staff.listPendingRequests() });
  }

  // POST /v1/ops/staff - JSON invite.
  if (url.pathname === "/v1/ops/staff" && req.method === "POST") {
    if (!opsContext) return problem(404, "not-found");
    const auth = await resolveOpsActor(req);
    if ("error" in auth) return opsActorJsonError(auth.error);
    if (!sameOriginPost(req)) return problem(403, "cross-origin", "Cross-origin request.");
    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return problem(400, "invalid-request-body", "Expected a JSON body.");
    }
    const email = String(body.email ?? "").trim().toLowerCase();
    const name = String(body.name ?? "").trim();
    const roles = Array.isArray(body.roles) ? body.roles.map(String) : [];
    const reason = String(body.reason ?? "").trim();
    if (!reason) return problem(400, "reason-required", "A reason is required.");
    if (needsSecondApproval("create", null, roles)) {
      const request = await opsContext.staff.createRequest({
        action: "create",
        targetEmail: email,
        payload: { email, name, roles },
        reason,
        requestedBy: auth.actor.email,
      });
      return json({ request }, 202);
    }
    try {
      const existingEmails = (await opsContext.staff.list()).map((person) => person.email);
      const similarWarning = nearDuplicateWarning(email, existingEmails);
      const created = await opsContext.staff.create({
        email,
        name,
        roles: roles as OpsStaffRole[],
        actorEmail: auth.actor.email,
        reason,
      });
      // Independent external calls run in parallel so the invite response stays fast.
      const [warning, mercur, emailWarning] = await Promise.all([
        syncOpsStaff(created),
        createMercurInvite(created.email),
        sendStaffInviteEmail({ email: created.email, name: created.name }),
      ]);
      const inviteEmailWarning =
        emailWarning ??
        (mercur.status === "created"
          ? null
          : "Mercur invite was not created; the setup email points at /ops/start, which shows no open invite until one exists.");
      if (created.roles.includes("super_admin")) {
        alertPrivilegeChange({
          action: "super_admin granted",
          actor: auth.actor.email,
          target: created.email,
          detail: `Invited with roles: ${created.roles.join(", ")}`,
        });
      }
      return json(
        {
          staff: created,
          sync_warning: warning,
          mercur_invite: mercur,
          invite_email_warning: inviteEmailWarning,
          similar_email_warning: similarWarning,
        },
        201,
      );
    } catch (error) {
      return problem(400, "staff-create-failed", (error as Error).message);
    }
  }

  // POST /v1/ops/staff/roles - JSON role change.
  if (url.pathname === "/v1/ops/staff/roles" && req.method === "POST") {
    if (!opsContext) return problem(404, "not-found");
    const auth = await resolveOpsActor(req);
    if ("error" in auth) return opsActorJsonError(auth.error);
    if (!sameOriginPost(req)) return problem(403, "cross-origin", "Cross-origin request.");
    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return problem(400, "invalid-request-body", "Expected a JSON body.");
    }
    const email = String(body.email ?? "").trim().toLowerCase();
    const roles = Array.isArray(body.roles) ? body.roles.map(String) : [];
    const reason = String(body.reason ?? "").trim();
    if (!reason) return problem(400, "reason-required", "A reason is required.");
    const target = await opsContext.staff.get(email);
    if (!target) return problem(404, "not-found");
    if (needsSecondApproval("roles", target, roles)) {
      const request = await opsContext.staff.createRequest({
        action: "roles",
        targetEmail: email,
        payload: { email, roles },
        reason,
        requestedBy: auth.actor.email,
      });
      return json({ request }, 202);
    }
    try {
      const result = await opsContext.staff.setRoles(
        email,
        roles as OpsStaffRole[],
        auth.actor.email,
        reason,
        (staffSnapshot) =>
          superadminChangeError({
            action: "roles",
            actorEmail: auth.actor.email,
            targetEmail: email,
            roles,
            staff: staffSnapshot,
          }),
      );
      if (!result.ok) {
        return result.reason === "not-found"
          ? problem(404, "not-found")
          : problem(409, "superadmin-guard", result.message);
      }
      const updated = result.staff;
      const warning = await syncOpsStaff(updated);
      if (target.roles.includes("super_admin") || updated.roles.includes("super_admin")) {
        alertPrivilegeChange({
          action: "operator roles changed",
          actor: auth.actor.email,
          target: updated.email,
          detail: `${target.roles.join(", ") || "(none)"} -> ${updated.roles.join(", ") || "(none)"}`,
        });
      }
      return json({ staff: updated, sync_warning: warning });
    } catch (error) {
      return problem(400, "staff-update-failed", (error as Error).message);
    }
  }

  // POST /v1/ops/staff/status - JSON disable/enable.
  if (url.pathname === "/v1/ops/staff/status" && req.method === "POST") {
    if (!opsContext) return problem(404, "not-found");
    const auth = await resolveOpsActor(req);
    if ("error" in auth) return opsActorJsonError(auth.error);
    if (!sameOriginPost(req)) return problem(403, "cross-origin", "Cross-origin request.");
    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return problem(400, "invalid-request-body", "Expected a JSON body.");
    }
    const email = String(body.email ?? "").trim().toLowerCase();
    const status = body.status === "active" ? "active" : body.status === "disabled" ? "disabled" : null;
    const reason = String(body.reason ?? "").trim();
    if (!status) return problem(400, "invalid-status", "Status must be active or disabled.");
    if (!reason) return problem(400, "reason-required", "A reason is required.");
    const target = await opsContext.staff.get(email);
    if (!target) return problem(404, "not-found");
    if (needsSecondApproval("status", target)) {
      const request = await opsContext.staff.createRequest({
        action: "status",
        targetEmail: email,
        payload: { email, status },
        reason,
        requestedBy: auth.actor.email,
      });
      return json({ request }, 202);
    }
    const result = await opsContext.staff.setStatus(
      email,
      status,
      auth.actor.email,
      reason,
      (staffSnapshot) =>
        superadminChangeError({
          action: "status",
          actorEmail: auth.actor.email,
          targetEmail: email,
          status,
          staff: staffSnapshot,
        }),
    );
    if (!result.ok) {
      return result.reason === "not-found"
        ? problem(404, "not-found")
        : problem(409, "superadmin-guard", result.message);
    }
    const updated = result.staff;
    const warning = await syncOpsStaff(updated);
    if (target.roles.includes("super_admin")) {
      alertPrivilegeChange({
        action: `super_admin ${updated.status === "disabled" ? "disabled" : "enabled"}`,
        actor: auth.actor.email,
        target: updated.email,
        detail: `status ${target.status} -> ${updated.status}`,
      });
    }
    return json({ staff: updated, sync_warning: warning });
  }

  // POST /v1/ops/staff/reset-totp - JSON TOTP reset.
  if (url.pathname === "/v1/ops/staff/reset-totp" && req.method === "POST") {
    if (!opsContext) return problem(404, "not-found");
    const auth = await resolveOpsActor(req);
    if ("error" in auth) return opsActorJsonError(auth.error);
    if (!sameOriginPost(req)) return problem(403, "cross-origin", "Cross-origin request.");
    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return problem(400, "invalid-request-body", "Expected a JSON body.");
    }
    const email = String(body.email ?? "").trim().toLowerCase();
    const reason = String(body.reason ?? "").trim();
    if (!reason) return problem(400, "reason-required", "A reason is required.");
    const target = await opsContext.staff.get(email);
    if (!target) return problem(404, "not-found");
    if (needsSecondApproval("reset_totp", target)) {
      const request = await opsContext.staff.createRequest({
        action: "reset_totp",
        targetEmail: email,
        payload: { email },
        reason,
        requestedBy: auth.actor.email,
      });
      return json({ request }, 202);
    }
    const updated = await opsContext.staff.resetEnrollment(email, auth.actor.email, reason);
    if (!updated) return problem(404, "not-found");
    if (target.roles.includes("super_admin")) {
      alertPrivilegeChange({
        action: "super_admin TOTP reset",
        actor: auth.actor.email,
        target: updated.email,
        detail: reason,
      });
    }
    return json({ staff: updated });
  }

  // GET /v1/ops/staff/export.csv - access review export.
  if (url.pathname === "/v1/ops/staff/export.csv" && req.method === "GET") {
    if (!opsContext) return problem(404, "not-found");
    const auth = await resolveOpsActor(req);
    if ("error" in auth) return opsActorJsonError(auth.error);
    const staff = await opsContext.staff.list();
    const header = [
      "email",
      "name",
      "roles",
      "status",
      "totp_enrolled",
      "recovery_codes",
      "created_at",
      "last_login_at",
    ];
    const lines = staff.map((person) =>
      [
        person.email,
        person.name,
        person.roles.join("|"),
        person.status,
        person.totpEnrolled ? "yes" : "no",
        person.recoveryCodesRemaining,
        person.createdAt,
        person.lastLoginAt ?? "",
      ]
        .map(csvCell)
        .join(","),
    );
    return new Response([header.join(","), ...lines].join("\n") + "\n", {
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": 'attachment; filename="bazarbee-ops-staff.csv"',
        "cache-control": "no-store",
      },
    });
  }

  // GET /v1/ops/pickup-coverage - superadmin CSV coverage console.
  if (url.pathname === "/v1/ops/pickup-coverage" && req.method === "GET") {
    const auth = await resolveOpsActor(req);
    if ("error" in auth) return opsActorHtmlError(auth.error);
    return opsHtml(pickupCoveragePage());
  }

  // GET /v1/ops/pickup-coverage/template?type=points|coverage
  if (
    url.pathname === "/v1/ops/pickup-coverage/template" &&
    req.method === "GET"
  ) {
    const auth = await resolveOpsActor(req);
    if ("error" in auth) return opsActorJsonError(auth.error);
    const type = url.searchParams.get("type") === "coverage" ? "coverage" : "points";
    return new Response(
      type === "coverage" ? pickupCoverageCsvTemplate() : pickupPointsCsvTemplate(),
      {
        headers: {
          "content-type": "text/csv; charset=utf-8",
          "content-disposition": `attachment; filename="pickup-${type}-template.csv"`,
          "cache-control": "no-store",
        },
      },
    );
  }

  // GET /v1/ops/pickup-coverage/export?type=points|coverage
  if (
    url.pathname === "/v1/ops/pickup-coverage/export" &&
    req.method === "GET"
  ) {
    const auth = await resolveOpsActor(req);
    if ("error" in auth) return opsActorJsonError(auth.error);
    const sellers = await medusa.listSellers();
    const sellerCodeById = new Map(
      sellers.map((seller) => [seller.id, seller.handle ?? seller.id]),
    );
    const type = url.searchParams.get("type") === "coverage" ? "coverage" : "points";
    if (type === "coverage") {
      const [coverage, points] = await Promise.all([
        pickupStore.listCoverage(),
        pickupStore.listPoints(),
      ]);
      return new Response(
        pickupCoverageExportCsv(coverage, points, sellerCodeById),
        {
          headers: {
            "content-type": "text/csv; charset=utf-8",
            "content-disposition": 'attachment; filename="pickup-coverage.csv"',
            "cache-control": "no-store",
          },
        },
      );
    }
    const points = await pickupStore.listPoints();
    return new Response(pickupPointsExportCsv(points, sellerCodeById), {
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": 'attachment; filename="pickup-points.csv"',
        "cache-control": "no-store",
      },
    });
  }

  // GET /v1/ops/pickup-coverage/batches - upload history.
  if (
    url.pathname === "/v1/ops/pickup-coverage/batches" &&
    req.method === "GET"
  ) {
    const auth = await resolveOpsActor(req);
    if ("error" in auth) return opsActorJsonError(auth.error);
    return json({ items: await pickupStore.listBatches(50) });
  }

  // POST /v1/ops/pickup-coverage/preview - validate without writing.
  if (
    url.pathname === "/v1/ops/pickup-coverage/preview" &&
    req.method === "POST"
  ) {
    const auth = await resolveOpsActor(req);
    if ("error" in auth) return opsActorJsonError(auth.error);
    if (!sameOriginPost(req)) {
      return problem(403, "cross-origin", "Cross-origin request.");
    }
    const parsed = await readPickupCsvBody(req);
    if (!parsed.ok) return parsed.response;
    const existingPoints = await pickupStore.listPoints();
    const built = await buildPickupImport({
      pointsCsv: parsed.value.pointsCsv,
      coverageCsv: parsed.value.coverageCsv,
      medusa,
      existingPoints,
    });
    const preview = await pickupStore.preview(built.plan, parsed.value.mode);
    return json({
      ...preview,
      mode: parsed.value.mode,
      rows_total: built.rowsTotal,
      rows_error: built.errors.length,
      errors: built.errors,
      warnings: [...new Set([...preview.warnings, ...built.warnings])],
      ok: built.errors.length === 0,
    });
  }

  // POST /v1/ops/pickup-coverage/commit - validate again, then write.
  if (
    url.pathname === "/v1/ops/pickup-coverage/commit" &&
    req.method === "POST"
  ) {
    const auth = await resolveOpsActor(req);
    if ("error" in auth) return opsActorJsonError(auth.error);
    if (!sameOriginPost(req)) {
      return problem(403, "cross-origin", "Cross-origin request.");
    }
    const parsed = await readPickupCsvBody(req);
    if (!parsed.ok) return parsed.response;
    const existingPoints = await pickupStore.listPoints();
    const built = await buildPickupImport({
      pointsCsv: parsed.value.pointsCsv,
      coverageCsv: parsed.value.coverageCsv,
      medusa,
      existingPoints,
    });
    if (built.errors.length > 0) {
      return json(
        {
          ok: false,
          errors: built.errors,
          warnings: built.warnings,
          rows_total: built.rowsTotal,
          rows_error: built.errors.length,
        },
        422,
      );
    }
    const sha256 = createHash("sha256")
      .update(`${parsed.value.pointsCsv}\n---\n${parsed.value.coverageCsv}`)
      .digest("hex");
    const batch = await pickupStore.commit({
      plan: built.plan,
      mode: parsed.value.mode,
      filename: parsed.value.filename,
      sha256,
      uploadedBy: auth.actor.email,
      rowsTotal: built.rowsTotal,
      rowsError: 0,
    });
    return json({ ok: true, batch, warnings: built.warnings }, 201);
  }

  // POST /v1/ops/pickup-coverage/batches/{id}/rollback
  const pickupRollback = url.pathname.match(
    /^\/v1\/ops\/pickup-coverage\/batches\/([^/]+)\/rollback$/,
  );
  if (pickupRollback && req.method === "POST") {
    const auth = await resolveOpsActor(req);
    if ("error" in auth) return opsActorJsonError(auth.error);
    if (!sameOriginPost(req)) {
      return problem(403, "cross-origin", "Cross-origin request.");
    }
    try {
      const batch = await pickupStore.rollback({
        batchId: decodeURIComponent(pickupRollback[1]),
        actor: auth.actor.email,
      });
      return json({ ok: true, batch });
    } catch (error) {
      return problem(409, "pickup-rollback-failed", (error as Error).message);
    }
  }

  /**
   * Shared shell for the two sign-in emails.
   *
   * Inbox previews get a hidden preheader; the card carries the horizontal
   * logo and a support footer. The magic-link CTA uses inline-block so Outlook
   * keeps the padding.
   */
  function authEmailDocument(input: {
    preheader: string;
    body: string;
    footer: string;
  }): string {
    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light only">
<title>BazarBee</title>
</head>
<body style="margin:0;padding:0;background:#F6F7FE;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;mso-hide:all;">${input.preheader}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#F6F7FE;">
<tr><td align="center" style="padding:32px 16px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:520px;background:#ffffff;border-radius:16px;">
<tr><td style="padding:32px;font-family:Inter,Arial,sans-serif;color:#1C2260;">
<a href="https://app.gobazarbee.com" style="text-decoration:none;"><img src="https://app.gobazarbee.com/assets/assets/branding/bazarbee-logo-horizontal-dark.png" width="150" alt="BazarBee" style="display:block;height:auto;border:0;outline:none;text-decoration:none;margin:0 0 24px;"></a>
${input.body}
<p style="margin:28px 0 0;padding-top:16px;border-top:1px solid #E6E8F5;font-size:12px;line-height:1.6;color:#5B6478;">${input.footer}</p>
</td></tr>
</table>
<p style="max-width:520px;margin:16px auto 0;font-family:Inter,Arial,sans-serif;font-size:12px;line-height:1.5;color:#5B6478;text-align:center;">BazarBee · support@gobazarbee.com</p>
</td></tr>
</table>
</body>
</html>`;
  }

  // POST /v1/auth/email/code — email a six-digit sign-in code.
  if (url.pathname === "/v1/auth/email/code" && req.method === "POST") {
    const limited = await enforceAuthRateLimit(req, "email-code", {
      ipLimit: 10,
      deviceLimit: 5,
    });
    if (limited) return limited;
    let body: { email?: string };
    try {
      body = (await req.json()) as { email?: string };
    } catch {
      return problem(400, "invalid-request-body", "Expected a JSON body.");
    }
    const email = body.email?.trim().toLowerCase() ?? "";
    if (!email || !email.includes("@")) {
      return problem(400, "invalid-email", "A valid email address is required.");
    }
    if (!emailSender && config.environment === "production") {
      return problem(503, "email-not-configured", "Email sign-in is not configured.");
    }
    const user = await resolveEmailUser(email);
    if (!user) {
      return problem(403, "sign-in-unavailable", "This email is not available for sign-in.");
    }
    if (!(await emailAuth.beginRequest(email))) {
      return problem(429, "email-cooldown", "Wait a minute before requesting another code.");
    }
    try {
      // App-store review account: a fixed code avoids requiring inbox access.
      // Only active while both PLAY_REVIEW_* variables are set.
      const reviewEmail = (process.env.PLAY_REVIEW_EMAIL ?? "")
        .trim()
        .toLowerCase();
      const reviewCode = (process.env.PLAY_REVIEW_CODE ?? "").trim();
      const fixedCode =
        reviewEmail && reviewCode && email === reviewEmail ? reviewCode : undefined;
      const issued = await emailAuth.issueCode(user.id, fixedCode);
      // The review account uses a fixed code and no inbox, so do not send to a
      // mailbox that may not exist (bounces hurt the sending domain).
      const skipDelivery = Boolean(fixedCode);
      const minutes = Math.max(1, Math.round(issued.expiresInSeconds / 60));
      const message: EmailMessage = {
        to: user.email,
        subject: "Your BazarBee sign-in code",
        text: `Your BazarBee sign-in code is ${issued.code}. It expires in ${minutes} minutes. If you did not request it, ignore this email.\n\nNeed help? support@gobazarbee.com`,
        html: authEmailDocument({
          preheader: `Your BazarBee sign-in code expires in ${minutes} minutes.`,
          body: `<p style="margin:0 0 8px;font-size:15px;line-height:1.5;">Use this code to sign in:</p>
<div style="font-size:34px;letter-spacing:8px;font-weight:800;color:#5B6EE1;margin:16px 0 8px;">${issued.code}</div>
<p style="margin:0;font-size:13px;line-height:1.6;color:#5B6478;">It expires in ${minutes} minutes. If you didn’t request it, ignore this email.</p>`,
          footer:
            "You received this because someone requested a sign-in code for this address.",
        }),
      };
      if (emailSender && !skipDelivery) await emailSender.send(message);
      return json({
        challenge_id: issued.challengeId,
        expires_in_seconds: issued.expiresInSeconds,
        test_data: config.environment !== "production",
        ...(emailSender ? {} : { preview_code: issued.code }),
        environment: config.environment,
        correlation_id: cid,
      }, 201);
    } catch (error) {
      console.warn("[experience-api] email code send failed:", (error as Error).message);
      return problem(502, "email-send-failed", "The sign-in email could not be sent.");
    }
  }

  // POST /v1/auth/email/verify — verify an email code and issue a session.
  if (url.pathname === "/v1/auth/email/verify" && req.method === "POST") {
    const limited = await enforceAuthRateLimit(req, "email-verify", {
      ipLimit: 30,
      deviceLimit: 15,
    });
    if (limited) return limited;
    let body: { challenge_id?: string; code?: string };
    try {
      body = (await req.json()) as { challenge_id?: string; code?: string };
    } catch {
      return problem(400, "invalid-request-body", "Expected a JSON body.");
    }
    const challengeId = body.challenge_id?.trim() ?? "";
    const code = body.code?.trim() ?? "";
    if (!challengeId || !/^\d{6}$/.test(code)) {
      return problem(400, "invalid-email-code", "challenge_id and a six-digit code are required.");
    }
    const userId = await emailAuth.verifyCode(challengeId, code);
    if (!userId) {
      return problem(401, "invalid-email-code", "Invalid or expired email code.");
    }
    const user = await resolveSessionUser(userId);
    if (!user) {
      return problem(401, "invalid-email-code", "The sign-in identity is no longer active.");
    }
    const session = await issueUserSession(userId);
    return json({
      session_token: session.session_token,
      expires_in_seconds: session.expires_in_seconds,
      user,
      test_data: config.environment !== "production",
      environment: config.environment,
      correlation_id: cid,
    });
  }

  // POST /v1/auth/email/magic-link — email a single-use sign-in link.
  if (url.pathname === "/v1/auth/email/magic-link" && req.method === "POST") {
    const limited = await enforceAuthRateLimit(req, "email-magic", {
      ipLimit: 10,
      deviceLimit: 5,
    });
    if (limited) return limited;
    let body: { email?: string; redirect_base?: string };
    try {
      body = (await req.json()) as { email?: string; redirect_base?: string };
    } catch {
      return problem(400, "invalid-request-body", "Expected a JSON body.");
    }
    const email = body.email?.trim().toLowerCase() ?? "";
    if (!email || !email.includes("@")) {
      return problem(400, "invalid-email", "A valid email address is required.");
    }
    if (!emailSender && config.environment === "production") {
      return problem(503, "email-not-configured", "Email sign-in is not configured.");
    }
    const user = await resolveEmailUser(email);
    if (!user) {
      return problem(403, "sign-in-unavailable", "This email is not available for sign-in.");
    }
    if (!(await emailAuth.beginRequest(email))) {
      return problem(429, "email-cooldown", "Wait a minute before requesting another link.");
    }
    try {
      const issued = await emailAuth.issueMagicToken(user.id);
      // The app and the web store share the same landing route. Only known
      // storefront origins may be used, so the token cannot be redirected to
      // an attacker-controlled host.
      const allowedMagicBases = new Set([
        "https://gobazarbee.com",
        "https://app.gobazarbee.com",
      ]);
      const requestedBase = (body.redirect_base ?? "").trim().replace(/\/+$/, "");
      const magicLinkBase = allowedMagicBases.has(requestedBase)
        ? requestedBase
        : config.emailAuthLinkBaseUrl;
      const link = `${magicLinkBase}/auth/email?token=${encodeURIComponent(issued.token)}`;
      const minutes = Math.max(1, Math.round(issued.expiresInSeconds / 60));
      const appFallback = `bazarbee://open/auth/email?token=${encodeURIComponent(issued.token)}`;
      const message: EmailMessage = {
        to: user.email,
        subject: "Your BazarBee sign-in link",
        text: `Sign in to BazarBee: ${link}\nThis link expires in ${minutes} minutes and can be used once. If you did not request it, ignore this email.\n\nIf the link does not open the app: ${appFallback}\nNeed help? support@gobazarbee.com`,
        html: authEmailDocument({
          preheader: `Your one-time BazarBee sign-in link expires in ${minutes} minutes.`,
          body: `<p style="margin:0 0 20px;font-size:15px;line-height:1.5;">Use the button below to sign in. This link can be used once.</p>
<p style="margin:0;"><a href="${link}" role="button" style="display:inline-block;background:#5B6EE1;color:#ffffff;text-decoration:none;padding:13px 22px;border-radius:10px;font-weight:700;font-family:Inter,Arial,sans-serif;mso-padding-alt:0;">Sign in to BazarBee</a></p>
<p style="margin:24px 0 0;font-size:13px;line-height:1.6;color:#5B6478;">The link expires in ${minutes} minutes. If you didn’t request it, ignore this email.</p>
<p style="margin:16px 0 0;font-size:13px;line-height:1.6;color:#5B6478;">Button not opening the app? <a href="${appFallback}" style="color:#5B6EE1;text-decoration:underline;">Open it in the BazarBee app</a>.</p>`,
          footer:
            "You received this because someone requested a sign-in link for this address.",
        }),
      };
      if (emailSender) await emailSender.send(message);
      return json({
        expires_in_seconds: issued.expiresInSeconds,
        test_data: config.environment !== "production",
        ...(emailSender ? {} : { preview_link: link }),
        environment: config.environment,
        correlation_id: cid,
      }, 201);
    } catch (error) {
      console.warn("[experience-api] magic link send failed:", (error as Error).message);
      return problem(502, "email-send-failed", "The sign-in link could not be sent.");
    }
  }

  // POST /v1/auth/email/magic/verify — consume a magic link and issue a session.
  if (url.pathname === "/v1/auth/email/magic/verify" && req.method === "POST") {
    const limited = await enforceAuthRateLimit(req, "magic-verify", {
      ipLimit: 30,
      deviceLimit: 15,
    });
    if (limited) return limited;
    let body: { token?: string };
    try {
      body = (await req.json()) as { token?: string };
    } catch {
      return problem(400, "invalid-request-body", "Expected a JSON body.");
    }
    const token = body.token?.trim() ?? "";
    if (!token) {
      return problem(400, "invalid-magic-link", "A magic-link token is required.");
    }
    const userId = await emailAuth.consumeMagicToken(token);
    if (!userId) {
      return problem(401, "invalid-magic-link", "This sign-in link is invalid or has expired.");
    }
    const user = await resolveSessionUser(userId);
    if (!user) {
      return problem(401, "invalid-magic-link", "The sign-in identity is no longer active.");
    }
    const session = await issueUserSession(userId);
    return json({
      session_token: session.session_token,
      expires_in_seconds: session.expires_in_seconds,
      user,
      test_data: config.environment !== "production",
      environment: config.environment,
      correlation_id: cid,
    });
  }

  // POST /v1/auth/otp/challenges — issue a simulated OTP challenge (allowlisted pilot users only)
  if (url.pathname === "/v1/auth/otp/challenges" && req.method === "POST") {
    const limited = await enforceAuthRateLimit(req, "otp-challenge", {
      ipLimit: 10,
      deviceLimit: 5,
    });
    if (limited) return limited;
    let body: { identifier?: string };
    try {
      body = (await req.json()) as { identifier?: string };
    } catch {
      return problem(400, "invalid-request-body", "Expected a JSON body.");
    }
    if (!body.identifier) {
      return problem(400, "missing-identifier", "identifier (email or phone) is required.");
    }
    const user = pilotDirectory.find(body.identifier);
    if (!user) {
      return problem(403, "not-pilot-user", "This identity is not allowlisted for the pilot.");
    }
    try {
      const challenge = await pilotAuth.issueChallenge(user.id);
      return json({
        ...challenge,
        environment: config.environment,
        test_data: true,
        correlation_id: cid,
      }, 201);
    } catch (error) {
      console.warn("[experience-api] pilot challenge persistence failed:", (error as Error).message);
      return problem(503, "identity-store-unavailable", "Pilot authentication is temporarily unavailable.");
    }
  }

  // POST /v1/auth/otp/verify — verify the simulated OTP and return a pilot session
  if (url.pathname === "/v1/auth/otp/verify" && req.method === "POST") {
    const limited = await enforceAuthRateLimit(req, "otp-verify", {
      ipLimit: 30,
      deviceLimit: 15,
    });
    if (limited) return limited;
    let body: { challenge_id?: string; code?: string };
    try {
      body = (await req.json()) as { challenge_id?: string; code?: string };
    } catch {
      return problem(400, "invalid-request-body", "Expected a JSON body.");
    }
    if (!body.challenge_id || !body.code) {
      return problem(400, "missing-fields", "challenge_id and code are required.");
    }
    try {
      const verified = await pilotAuth.verifyChallenge(body.challenge_id, body.code);
      if (!verified) {
        return problem(401, "invalid-otp", "Invalid or expired OTP.");
      }
      const user = pilotDirectory.get(verified.user_id);
      if (!user) {
        await pilotAuth.revokeSession(verified.session_token);
        return problem(401, "invalid-otp", "The pilot identity is no longer allowlisted.");
      }
      return json({
        session_token: verified.session_token,
        expires_in_seconds: verified.expires_in_seconds,
        user,
        environment: config.environment,
        test_data: true,
        correlation_id: cid,
      });
    } catch (error) {
      console.warn("[experience-api] pilot verification failed:", (error as Error).message);
      return problem(503, "identity-store-unavailable", "Pilot authentication is temporarily unavailable.");
    }
  }

  // POST /v1/auth/logout — revoke the current Redis-backed session.
  if (url.pathname === "/v1/auth/logout" && req.method === "POST") {
    const authenticated = await authenticate(req);
    if ("response" in authenticated) return authenticated.response;
    let deviceId: string | undefined;
    try {
      const text = await req.text();
      if (text.trim()) {
        const body = JSON.parse(text) as { device_id?: unknown };
        if (typeof body.device_id === "string") deviceId = body.device_id;
      }
    } catch {
      return problem(400, "invalid-request-body", "Expected a JSON body when one is supplied.");
    }
    if (deviceId) await notifications.removeDevice(authenticated.user.id, deviceId);
    await pilotAuth.revokeSession(authenticated.token);
    return new Response(null, { status: 204 });
  }

  // GET /v1/me/contexts — server-owned role and scope projection.
  if (url.pathname === "/v1/me/contexts" && req.method === "GET") {
    const authenticated = await authenticate(req);
    if ("response" in authenticated) return authenticated.response;
    return json({
      contexts: [{
        user_id: authenticated.user.id,
        roles: authenticated.authorization.roles,
        business_account_id: authenticated.authorization.businessAccountId ?? null,
        seller_id: authenticated.authorization.sellerId ?? null,
      }],
      environment: config.environment,
      test_data: true,
      correlation_id: cid,
    });
  }

  // GET /v1/logistics/serviceability?postcode=... — simulated delivery serviceability (Step 3)
  if (url.pathname === "/v1/logistics/serviceability" && req.method === "GET") {
    const postcode = url.searchParams.get("postcode") ?? "";
    const result = checkServiceability(postcode);
    return json({ ...result, environment: config.environment, test_data: true, correlation_id: cid });
  }

  // Customer shipment timeline for one order.
  const orderShipments = url.pathname.match(/^\/v1\/orders\/([^/]+)\/shipments$/);
  if (orderShipments && req.method === "GET") {
    const orderId = orderShipments[1];
    const authenticated = await authorizeCheckoutOwner(req, orderId);
    if ("response" in authenticated) return authenticated.response;
    const ref = await correlation.get(orderId);
    if (!ref) return problem(404, "order-not-found", "No correlated order for this reference.");
    const shipments = ref.medusa_order_group_id
      ? await shipmentsWithEvents(ref.medusa_order_group_id)
      : [];
    return json({
      order_id: orderId,
      shipments,
      environment: config.environment,
      test_data: true,
      logistics_mode: "simulated",
      correlation_id: cid,
    });
  }

  // Owner-scoped shipment detail and timeline.
  const shipmentMatch = url.pathname.match(/^\/v1\/shipments\/([^/]+)$/);
  if (shipmentMatch && req.method === "GET") {
    const authorized = await authorizeShipmentOwner(req, shipmentMatch[1]);
    if ("response" in authorized) return authorized.response;
    return json({
      shipment: authorized.shipment,
      events: await logistics.listEvents(authorized.shipment.id),
      environment: config.environment,
      test_data: true,
      logistics_mode: "simulated",
      correlation_id: cid,
    });
  }

  // Seller-scoped shipment queue. Sellers only see and update their own shipments.
  if (url.pathname === "/v1/seller/cod/collections" && req.method === "GET") {
    const seller = await requireSeller(req);
    if ("response" in seller) return seller.response;
    const sellerId = seller.authorization.sellerId!;
    const shipments = (await logistics.list(500)).filter(
      (shipment) => shipment.sellerId === sellerId,
    );
    const shipmentByGroup = new Map(
      shipments.map((shipment) => [shipment.orderGroupId, shipment]),
    );
    const collections = await codStore.listCollections([
      "pending",
      "collected",
      "short",
      "refused",
    ]);
    const items = [];
    for (const collection of collections) {
      const record = await correlation.getByOrderGroup(collection.order_group_id);
      if (record?.payment_evidence?.payment_mode !== "cod") continue;
      const lines = Array.isArray(record.medusa_order_group?.lines)
        ? (record.medusa_order_group!.lines as Array<Record<string, unknown>>)
        : [];
      if (!lines.some((line) => line.seller_id === sellerId)) continue;
      const shipment = shipmentByGroup.get(collection.order_group_id);
      items.push({
        ...collection,
        shipment_id: shipment?.id ?? null,
        shipment_status: shipment?.status ?? "not_booked",
        order_total_minor: Number(record.medusa_order_group?.total ?? 0),
      });
    }
    items.sort((left, right) => String(right.created_at).localeCompare(String(left.created_at)));
    return json({
      items,
      seller_id: sellerId,
      test_data: config.environment !== "production",
      correlation_id: cid,
    });
  }

  if (url.pathname === "/v1/seller/shipments" && req.method === "GET") {
    const seller = await requireSeller(req);
    if ("response" in seller) return seller.response;
    const sellerId = seller.authorization.sellerId!;
    const all = await logistics.list(500);
    return json({
      items: all
        .filter((shipment) => shipment.sellerId === sellerId)
        .map(sellerShipmentView),
      environment: config.environment,
      test_data: true,
      logistics_mode: "simulated",
      seller_id: sellerId,
      correlation_id: cid,
    });
  }

  if (url.pathname === "/v1/seller/shipment-exceptions" && req.method === "GET") {
    const seller = await requireSeller(req);
    if ("response" in seller) return seller.response;
    const sellerId = seller.authorization.sellerId!;
    const all = await logistics.listExceptions(500);
    return json({
      items: all
        .filter((shipment) => shipment.sellerId === sellerId)
        .map(sellerShipmentView),
      environment: config.environment,
      test_data: true,
      logistics_mode: "simulated",
      seller_id: sellerId,
      correlation_id: cid,
    });
  }

  const sellerShipment = url.pathname.match(/^\/v1\/seller\/shipments\/([^/]+)$/);
  if (sellerShipment && req.method === "GET") {
    const seller = await requireSeller(req);
    if ("response" in seller) return seller.response;
    const shipment = await logistics.get(sellerShipment[1]);
    if (!shipment || shipment.sellerId !== seller.authorization.sellerId) {
      return problem(404, "shipment-not-found");
    }
    return json({
      shipment: sellerShipmentView(shipment),
      events: await logistics.listEvents(shipment.id),
      environment: config.environment,
      test_data: true,
      logistics_mode: "simulated",
      seller_id: seller.authorization.sellerId,
      correlation_id: cid,
    });
  }

  const sellerShipmentStatus = url.pathname.match(
    /^\/v1\/seller\/shipments\/([^/]+)\/status$/,
  );
  if (sellerShipmentStatus && req.method === "POST") {
    const seller = await requireSeller(req);
    if ("response" in seller) return seller.response;
    const shipment = await logistics.get(sellerShipmentStatus[1]);
    if (!shipment || shipment.sellerId !== seller.authorization.sellerId) {
      return problem(404, "shipment-not-found");
    }
    let body: ManualShipmentStatusBody;
    try {
      body = (await req.json()) as typeof body;
    } catch {
      return problem(400, "invalid-request-body", "Expected a JSON body.");
    }
    const validation = validateManualShipmentBody(body, false);
    if (validation instanceof Response) return validation;
    if (!SELLER_SHIPMENT_TRANSITIONS.has(validation.status)) {
      return problem(
        403,
        "seller-action-not-permitted",
        "This status change is reserved for an Admin operator.",
      );
    }
    const deliveredLines = (body.delivered_lines ?? []).map((line) => ({
      lineKey: String(line.line_key ?? ""),
      deliveredQty: Number(line.delivered_qty ?? 0),
    }));
    const auditId = await privilegedAudit.start({
      actorUserId: seller.user.id,
      actorRoles: seller.authorization.roles,
      sellerId: seller.authorization.sellerId,
      method: "POST",
      path: url.pathname,
      correlationId: cid,
    });
    try {
      const idempotencyKey = body.operation_key?.trim() ||
        req.headers.get("idempotency-key")?.trim() ||
        `seller:${randomUUID()}`;
      const result = await shipmentStore.transitionManual({
        shipmentId: shipment.id,
        expectedVersion: Number(body.expected_version),
        idempotencyKey,
        status: validation.status,
        occurredAt: body.occurred_at ?? new Date().toISOString(),
        actorId: seller.user.id,
        actorRole: "seller",
        source: "seller_portal",
        reason: body.reason?.trim() ?? null,
        note: body.note?.trim() ?? null,
        attemptNumber: body.attempt_number ?? null,
        attemptReason: body.attempt_reason?.trim() ?? null,
        nextAction: body.next_action?.trim() ?? null,
        revisedDeliveryAt: body.revised_delivery_at ?? null,
        notifyCustomer: body.notify_customer ?? false,
        deliveredLines,
        proofRef: body.proof_ref?.trim() ?? null,
      });
      if (!result.duplicate) {
        await events.append({
          event_type: "shipment.status_changed",
          aggregate_type: "order_group",
          aggregate_id: shipment.orderGroupId,
          correlation_id: cid,
          payload: {
            shipment_id: shipment.id,
            status: result.event.status,
            previous_status: shipment.status,
            version: result.shipment.version,
            seller_id: seller.authorization.sellerId,
            source: "seller_portal",
          },
        });
      }
      await privilegedAudit.complete(auditId, 200);
      return json({
        shipment: sellerShipmentView(result.shipment),
        event: result.event,
        duplicate: result.duplicate,
        status_changed: result.statusChanged,
        environment: config.environment,
        test_data: true,
        seller_id: seller.authorization.sellerId,
        correlation_id: cid,
      }, result.duplicate ? 200 : 201);
    } catch (error) {
      const code = (error as { code?: string }).code;
      const status = code === "shipment-not-found"
        ? 404
        : code === "shipment-version-conflict" ||
            code === "invalid-shipment-transition"
          ? 409
          : 400;
      await privilegedAudit.complete(auditId, status);
      return problem(status, code ?? "shipment-transition-failed", (error as Error).message);
    }
  }

  if (url.pathname === "/v1/seller/returns" && req.method === "GET") {
    const seller = await requireSeller(req);
    if ("response" in seller) return seller.response;
    const sellerId = seller.authorization.sellerId!;
    return json({
      items: await sellerScopedReturns(sellerId, 200),
      environment: config.environment,
      test_data: true,
      seller_id: sellerId,
      correlation_id: cid,
    });
  }

  const sellerReturn = url.pathname.match(/^\/v1\/seller\/returns\/([^/]+)$/);
  if (sellerReturn && req.method === "GET") {
    const seller = await requireSeller(req);
    if ("response" in seller) return seller.response;
    const sellerId = seller.authorization.sellerId!;
    const record = (await sellerScopedReturns(sellerId, 500))
      .find((candidate) => candidate.id === sellerReturn[1]);
    if (!record) return problem(404, "return-not-found");
    return json({
      return: withEvidenceUrls(record),
      environment: config.environment,
      test_data: true,
      seller_id: sellerId,
      correlation_id: cid,
    });
  }

  const sellerOrderGroupLifecycle = url.pathname.match(
    /^\/v1\/seller\/order-groups\/([^/]+)\/delivery-returns$/,
  );
  if (sellerOrderGroupLifecycle && req.method === "GET") {
    const seller = await requireSeller(req);
    if ("response" in seller) return seller.response;
    const sellerId = seller.authorization.sellerId!;
    const orderGroupId = decodeURIComponent(sellerOrderGroupLifecycle[1]);
    const ref = await correlation.getByOrderGroup(orderGroupId);
    if (!ref) return problem(404, "order-group-correlation-not-found");
    const sellerShipments = (await logistics.listByOrderGroup(orderGroupId)).filter(
      (shipment) => shipment.sellerId === sellerId,
    );
    if (sellerShipments.length === 0) {
      return problem(404, "order-group-not-found");
    }
    const scopedReturns = (await sellerScopedReturns(sellerId, 500)).filter(
      (record) =>
        record.orderGroupId === orderGroupId || record.orderId === ref.checkout_ref,
    );
    const shipments = await Promise.all(
      sellerShipments.map(async (shipment) => ({
        ...sellerShipmentView(shipment),
        events: await logistics.listEvents(shipment.id),
      })),
    );
    const latestUpdates = [
      ...shipments.map((shipment) => shipment.updatedAt),
      ...scopedReturns.map((record) => record.decidedAt ?? record.requestedAt),
    ].sort();
    return json({
      order_group_id: orderGroupId,
      order_id: ref.checkout_ref,
      owner_user_id: null,
      seller_id: sellerId,
      shipments,
      returns: scopedReturns,
      latest_update: latestUpdates.at(-1) ?? ref.updated_at,
      effects: {
        refund: "none",
        payment: "none",
        inventory: "none",
        accounting: "none",
      },
      environment: config.environment,
      test_data: true,
      logistics_mode: "simulated",
      correlation_id: cid,
    });
  }

  const sellerReturnStatus = url.pathname.match(
    /^\/v1\/seller\/returns\/([^/]+)\/status$/,
  );
  if (sellerReturnStatus && req.method === "POST") {
    const seller = await requireSeller(req);
    if ("response" in seller) return seller.response;
    const sellerId = seller.authorization.sellerId!;
    const scoped = (await sellerScopedReturns(sellerId, 500)).find(
      (candidate) => candidate.id === sellerReturnStatus[1],
    );
    if (!scoped) return problem(404, "return-not-found");
    let body: {
      status?: string;
      expected_version?: number;
      operation_key?: string;
      note?: string;
    };
    try {
      body = (await req.json()) as typeof body;
    } catch {
      return problem(400, "invalid-request-body", "Expected a JSON body.");
    }
    if (
      !body.status ||
      !scoped.allowedTransitions.includes(body.status as ReturnStatus)
    ) {
      return problem(
        409,
        "invalid-return-transition",
        `Allowed transitions are ${scoped.allowedTransitions.join(", ") || "none"}.`,
      );
    }
    if (!Number.isInteger(body.expected_version) || Number(body.expected_version) < 1) {
      return problem(
        400,
        "expected-version-required",
        "expected_version must be a positive integer.",
      );
    }
    if (!body.note?.trim()) {
      return problem(400, "reason-required", "A reason is required for a return update.");
    }
    const auditId = await privilegedAudit.start({
      actorUserId: seller.user.id,
      actorRoles: seller.authorization.roles,
      sellerId,
      method: "POST",
      path: url.pathname,
      correlationId: cid,
    });
    try {
      const idempotencyKey = body.operation_key?.trim() ||
        req.headers.get("idempotency-key")?.trim() ||
        `seller-return:${randomUUID()}`;
      const transition = await returns.updateStatus({
        id: scoped.id,
        status: body.status as ReturnStatus,
        expectedVersion: Number(body.expected_version),
        idempotencyKey,
        actorId: seller.user.id,
        actorRole: "seller",
        note: body.note.trim(),
      });
      const updated = transition.returnCase;
      if (!transition.duplicate) {
        await events.append({
          event_type: "return.status_changed",
          aggregate_type: "return",
          aggregate_id: updated.id,
          correlation_id: cid,
          payload: {
            return_id: updated.id,
            order_id: updated.orderId,
            order_group_id: updated.orderGroupId,
            status: updated.status,
            version: updated.version,
            seller_id: sellerId,
            source: "seller_portal",
            money_effect: "none",
            stock_effect: "none",
          },
        });
      }
      await privilegedAudit.complete(auditId, 200);
      return json({
        return: updated,
        environment: config.environment,
        test_data: true,
        duplicate: transition.duplicate,
        seller_id: sellerId,
        correlation_id: cid,
      });
    } catch (error) {
      const code = (error as { code?: string }).code;
      const status = code === "return-not-found"
        ? 404
        : code === "return-version-conflict" || code === "invalid-return-transition"
          ? 409
          : 400;
      await privilegedAudit.complete(auditId, status);
      return problem(status, code ?? "return-transition-failed", (error as Error).message);
    }
  }

  const sellerReturnInspection = url.pathname.match(
    /^\/v1\/seller\/returns\/([^/]+)\/inspection$/,
  );
  if (sellerReturnInspection && req.method === "POST") {
    const seller = await requireSeller(req);
    if ("response" in seller) return seller.response;
    const sellerId = seller.authorization.sellerId!;
    const scoped = (await sellerScopedReturns(sellerId, 500)).find(
      (candidate) => candidate.id === sellerReturnInspection[1],
    );
    if (!scoped) return problem(404, "return-not-found");
    let body: {
      expected_version?: number;
      lines?: Array<{
        line_key?: string;
        received_qty?: number;
        condition?: string;
        disposition?: string;
        note?: string;
      }>;
      note?: string;
    };
    try {
      body = (await req.json()) as typeof body;
    } catch {
      return problem(400, "invalid-request-body", "Expected a JSON body.");
    }
    if (!Number.isInteger(body.expected_version) || Number(body.expected_version) < 1) {
      return problem(400, "expected-version-required", "expected_version must be a positive integer.");
    }
    if (!Array.isArray(body.lines) || body.lines.length === 0) {
      return problem(400, "inspection-lines-required", "Inspection lines are required.");
    }
    const auditId = await privilegedAudit.start({
      actorUserId: seller.user.id,
      actorRoles: seller.authorization.roles,
      sellerId,
      method: "POST",
      path: url.pathname,
      correlationId: cid,
    });
    try {
      const updated = await returns.inspect({
        id: scoped.id,
        expectedVersion: Number(body.expected_version),
        actorId: seller.user.id,
        actorRole: "seller",
        allowedLineKeys: scoped.lines.map((line) => line.lineKey),
        note: body.note?.trim() || null,
        lines: body.lines.map((line) => ({
          lineKey: String(line.line_key ?? ""),
          receivedQty: Number(line.received_qty ?? 0),
          condition: String(line.condition ?? "") as ReturnCondition,
          disposition: String(line.disposition ?? "") as ReturnDisposition,
          note: line.note?.trim() || body.note?.trim() || null,
        })),
      });
      await events.append({
        event_type: "return.inspection_completed",
        aggregate_type: "return",
        aggregate_id: updated.id,
        correlation_id: cid,
        payload: {
          return_id: updated.id,
          order_id: updated.orderId,
          order_group_id: updated.orderGroupId,
          status: updated.status,
          version: updated.version,
          seller_id: sellerId,
          source: "seller_portal",
          lines: updated.lines
            .filter((line) => line.inspectedAt !== null)
            .map((line) => ({
              line_key: line.lineKey,
              approved_qty: line.approvedQty,
              received_qty: line.receivedQty,
              condition: line.condition,
              disposition: line.disposition,
              note: line.inspectionNote,
            })),
          inspected_at: updated.lines.find((line) => line.inspectedAt)?.inspectedAt,
          inspected_by: seller.user.id,
          test_data: true,
          simulated: true,
          money_effect: "none",
          stock_effect: "none",
        },
      });
      await privilegedAudit.complete(auditId, 200);
      return json({
        return: updated,
        environment: config.environment,
        test_data: true,
        seller_id: sellerId,
        correlation_id: cid,
      });
    } catch (error) {
      const code = (error as { code?: string }).code;
      const status = code === "return-not-found"
        ? 404
        : code === "return-version-conflict" ||
            code === "return-not-inspectable" ||
            code === "inspection-scope-incomplete"
          ? 409
          : 400;
      await privilegedAudit.complete(auditId, status);
      return problem(status, code ?? "return-inspection-failed", (error as Error).message);
    }
  }

  // Combined order-level delivery and return status for the admin console.
  if (url.pathname === "/v1/admin/order-statuses" && req.method === "GET") {
    const operator = await requireOperator(req);
    if ("response" in operator) return operator.response;

    // The correlation payload already carries the order number, customer address and
    // payment evidence. Project it into display fields so the console never has to
    // show cart/customer UUIDs as the primary label.
    const correlations = await correlation.list(1000);
    const identities =
      config.identityMode === "directory" && customerIdentity
        ? await customerIdentity.list(500)
        : [];
    const identityById = new Map(identities.map((identity) => [identity.id, identity]));
    const allReturns = await returns.listAll(500);
    const returnsByOrder = new Map<string, ReturnCase[]>();
    for (const record of allReturns) {
      const list = returnsByOrder.get(record.orderId) ?? [];
      list.push(record);
      returnsByOrder.set(record.orderId, list);
    }
    const groupIds = correlations
      .map((ref) => ref.medusa_order_group_id)
      .filter((value): value is string => Boolean(value));
    const allShipments = await logistics.listByOrderGroups(groupIds);
    const shipmentsByGroup = new Map<string, ShipmentRecord[]>();
    for (const shipment of allShipments) {
      const list = shipmentsByGroup.get(shipment.orderGroupId) ?? [];
      list.push(shipment);
      shipmentsByGroup.set(shipment.orderGroupId, list);
    }

    const projected = correlations.map((ref) =>
      projectOrderStatus(
        ref,
        ref.medusa_order_group_id
          ? (shipmentsByGroup.get(ref.medusa_order_group_id) ?? [])
          : [],
        returnsByOrder.get(ref.checkout_ref) ?? [],
        orderMoneySummary(ref),
        identityById.get(ref.owner_user_id ?? ""),
      ),
    );

    const summary = {
      all: projected.length,
      needs_action: projected.filter(
        (row) =>
          Boolean(row.medusa_order_group_id) &&
          ["unfulfilled", "in_progress", "partially_fulfilled", "exception"].includes(
            row.fulfillment_status,
          ),
      ).length,
      in_transit: projected.filter((row) =>
        ["in_transit", "out_for_delivery", "partially_delivered"].includes(
          row.delivery_status,
        ),
      ).length,
      delivered: projected.filter((row) => row.delivery_status === "delivered").length,
      returns: projected.filter((row) => row.return_status !== "none").length,
      exceptions: projected.filter(
        (row) =>
          row.fulfillment_status === "exception" ||
          row.delivery_status === "exception",
      ).length,
      unlinked: projected.filter((row) => !row.medusa_order_group_id).length,
    };

    const q = (url.searchParams.get("q") ?? "").trim().toLowerCase();
    const view = (url.searchParams.get("view") ?? "all").trim();
    const fulfillmentFilter = csvSet(url.searchParams.get("fulfillment"));
    const deliveryFilter = csvSet(url.searchParams.get("delivery"));
    const returnFilter = csvSet(url.searchParams.get("returns"));
    const paymentFilter = csvSet(url.searchParams.get("payment"));

    const filtered = projected.filter((row) => {
      if (!matchesOrderView(row, view)) return false;
      if (fulfillmentFilter.size > 0 && !fulfillmentFilter.has(row.fulfillment_status)) return false;
      if (deliveryFilter.size > 0 && !deliveryFilter.has(row.delivery_status)) return false;
      if (returnFilter.size > 0 && !returnFilter.has(row.return_status)) return false;
      if (
        paymentFilter.size > 0 &&
        !paymentFilter.has(row.payment.mode ?? "") &&
        !paymentFilter.has(row.payment.status ?? "")
      ) {
        return false;
      }
      if (!q) return true;
      return [
        row.order_number,
        row.order_id,
        row.medusa_order_group_id,
        row.customer.name,
        row.customer.email,
        row.destination?.city,
        row.destination?.region,
        row.payment.mode,
        row.payment.status,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(q);
    });

    const sort = (url.searchParams.get("sort") ?? "latest_update_desc").trim();
    const comparators: Record<
      string,
      (left: OrderStatusProjection, right: OrderStatusProjection) => number
    > = {
      latest_update_desc: (left, right) => right.latest_update.localeCompare(left.latest_update),
      created_at_desc: (left, right) => right.created_at.localeCompare(left.created_at),
      total_desc: (left, right) => (right.total_minor ?? 0) - (left.total_minor ?? 0),
      order_number_asc: (left, right) => left.order_number.localeCompare(right.order_number),
      customer_asc: (left, right) =>
        (left.customer.name ?? "").localeCompare(right.customer.name ?? ""),
    };
    filtered.sort(comparators[sort] ?? comparators.latest_update_desc);

    const requestedPage = Number.parseInt(url.searchParams.get("page") ?? "1", 10);
    const page = Number.isFinite(requestedPage) && requestedPage > 0 ? requestedPage : 1;
    const requestedLimit = Number.parseInt(url.searchParams.get("limit") ?? "25", 10);
    const limit = Math.min(
      100,
      Math.max(10, Number.isFinite(requestedLimit) ? requestedLimit : 25),
    );
    const offset = (page - 1) * limit;
    const items = filtered.slice(offset, offset + limit);

    return json({
      items,
      count: items.length,
      total: filtered.length,
      limit,
      offset,
      summary,
      environment: config.environment,
      test_data: true,
      logistics_mode: "simulated",
      correlation_id: cid,
    });
  }

  // Native Mercur order-detail widgets resolve the seller order to an order group first, then
  // request the complete delivery/return projection here. The dashboard remains a read-through
  // surface; shipment and return ownership stays in the Experience API stores.
  const adminOrderGroupLifecycle = url.pathname.match(
    /^\/v1\/admin\/order-groups\/([^/]+)\/delivery-returns$/,
  );
  if (adminOrderGroupLifecycle && req.method === "GET") {
    const operator = await requireOperator(req);
    if ("response" in operator) return operator.response;
    const orderGroupId = decodeURIComponent(adminOrderGroupLifecycle[1]);
    const ref = await correlation.getByOrderGroup(orderGroupId);
    if (!ref) return problem(404, "order-group-correlation-not-found");
    const groupShipments = await logistics.listByOrderGroup(orderGroupId);
    const groupReturns = (await returns.listAll(500)).filter(
      (record) =>
        record.orderGroupId === orderGroupId || record.orderId === ref.checkout_ref,
    );
    const shipments = await Promise.all(
      groupShipments.map(async (shipment) => ({
        ...shipment,
        events: await logistics.listEvents(shipment.id),
      })),
    );
    const latestUpdates = [
      ...shipments.map((shipment) => shipment.updatedAt),
      ...groupReturns.map((record) => record.decidedAt ?? record.requestedAt),
    ].sort();
    return json({
      order_group_id: orderGroupId,
      order_id: ref.checkout_ref,
      owner_user_id: ref.owner_user_id,
      shipments,
      returns: groupReturns,
      latest_update: latestUpdates.at(-1) ?? ref.updated_at,
      effects: {
        refund: "none",
        payment: "none",
        inventory: "none",
        accounting: "none",
      },
      environment: config.environment,
      test_data: true,
      logistics_mode: "simulated",
      correlation_id: cid,
    });
  }

  // Operator shipment queue.
  if (url.pathname === "/v1/admin/shipments" && req.method === "GET") {
    const operator = await requireOperator(req);
    if ("response" in operator) return operator.response;
    const limit = Number.parseInt(url.searchParams.get("limit") ?? "100", 10);
    const refs = await correlation.list(1000);
    const byGroup = new Map(
      refs
        .filter((ref) => ref.medusa_order_group_id)
        .map((ref) => [ref.medusa_order_group_id!, ref]),
    );
    const shipments = await logistics.list(Number.isFinite(limit) ? limit : 100);
    return json({
      items: shipments.map((shipment) => {
        const ref = byGroup.get(shipment.orderGroupId);
        return {
          ...shipment,
          ...orderDisplayForRef(
            ref,
            ref ? orderMoneySummary(ref) : null,
          ),
        };
      }),
      environment: config.environment,
      test_data: true,
      logistics_mode: "simulated",
      correlation_id: cid,
    });
  }

  // Admin COD seller policy: opt-in, pincodes, blocked categories, caps and commission.
  if (url.pathname === "/v1/admin/cod/policies") {
    const operator = await requireOperator(req);
    if ("response" in operator) return operator.response;
    if (req.method === "GET") {
      return json({
        policies: await codStore.listPolicies(),
        test_data: config.environment !== "production",
        correlation_id: cid,
      });
    }
    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return problem(400, "invalid-request-body", "Expected a JSON body.");
    }
    const sellerId = typeof body.seller_id === "string" ? body.seller_id.trim() : "";
    if (!sellerId) return problem(400, "seller-required", "seller_id is required.");
    const stringArray = (value: unknown): string[] =>
      Array.isArray(value)
        ? value.filter((item): item is string => typeof item === "string" && item.length > 0)
        : [];
    const numberOrNull = (value: unknown): number | null => {
      if (value === null || value === undefined || value === "") return null;
      const parsed = Math.round(Number(value));
      return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
    };
    const policy = await codStore.upsertPolicy({
      sellerId,
      enabled: body.enabled === true,
      pincodes: stringArray(body.pincodes).map((code) => code.replace(/\D/g, "")).filter(Boolean),
      blockedCategoryIds: stringArray(body.blocked_category_ids),
      maxOrderMinor: numberOrNull(body.max_order_minor),
      buyerDailyCapMinor: numberOrNull(body.buyer_daily_cap_minor),
      sellerDailyCapMinor: numberOrNull(body.seller_daily_cap_minor),
      codFeeMinor: numberOrNull(body.cod_fee_minor) ?? 0,
      commissionBps: numberOrNull(body.commission_bps) ?? 300,
      updatedBy: operator.user.id,
    });
    return json({
      policy,
      test_data: config.environment !== "production",
      correlation_id: cid,
    });
  }

  // Seller dues for one period, with an optional CSV export.
  if (url.pathname === "/v1/seller/dues" && req.method === "GET") {
    const seller = await requireSeller(req);
    if ("response" in seller) return seller.response;
    const sellerId = seller.authorization.sellerId!;
    const period = (url.searchParams.get("period") ?? currentPeriod()).slice(0, 7);
    const entries = await codStore.listDues({ sellerId, period, limit: 1000 });
    if (url.searchParams.get("format") === "csv") {
      return new Response(duesCsv(entries as unknown as Array<Record<string, unknown>>), {
        headers: {
          "content-type": "text/csv; charset=utf-8",
          "content-disposition": `attachment; filename="bazarbee-dues-${period}.csv"`,
          "access-control-allow-origin": "*",
        },
      });
    }
    const receipts = await codStore.listReceipts({ sellerId, period });
    const totalDue = duesTotals(entries);
    const paid = receipts.reduce((total, receipt) => total + receipt.amount_minor, 0);
    return json({
      seller_id: sellerId,
      period,
      entries,
      receipts,
      total_due_minor: totalDue,
      paid_minor: paid,
      balance_minor: Math.max(0, totalDue - paid),
      currency: "INR",
      tcs_pending: entries.some(
        (entry) => entry.kind === "tcs" && String(entry.note ?? "").startsWith("pending"),
      ),
      tcs_default_rate_applied: entries.some(
        (entry) =>
          entry.kind === "tcs" &&
          String(entry.note ?? "").includes("default GST rate"),
      ),
      test_data: config.environment !== "production",
      correlation_id: cid,
    });
  }

  // Admin COD cash collections.
  if (url.pathname === "/v1/admin/cod/collections" && req.method === "GET") {
    const operator = await requireOperator(req);
    if ("response" in operator) return operator.response;
    const status = url.searchParams.get("status");
    const allowed = ["pending", "collected", "short", "refused"];
    const statuses = status && allowed.includes(status) ? [status] : allowed;
    return json({
      collections: await codStore.listCollections(statuses),
      test_data: config.environment !== "production",
      correlation_id: cid,
    });
  }

  // COD dues receipts and period close. Receipts are seller-level allocations to a
  // monthly statement; they do not create a second bank movement.
  if (url.pathname === "/v1/admin/cod/receipts" && (req.method === "GET" || req.method === "POST")) {
    const operator = await requireAnyRole(req, ["super_admin", "finance_operator"]);
    if ("response" in operator) return operator.response;
    if (req.method === "GET") {
      const period = url.searchParams.get("period")?.slice(0, 7) || undefined;
      const sellerId = url.searchParams.get("seller_id")?.trim() || undefined;
      return json({
        receipts: await codStore.listReceipts({ sellerId, period }),
        test_data: config.environment !== "production",
        correlation_id: cid,
      });
    }
    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return problem(400, "invalid-request-body", "Expected a JSON body.");
    }
    const sellerId = typeof body.seller_id === "string" ? body.seller_id.trim() : "";
    const period = typeof body.period === "string" ? body.period.slice(0, 7) : "";
    const amountMinor = Math.round(Number(body.amount_minor ?? 0));
    const reference = typeof body.reference === "string" ? body.reference.trim().slice(0, 200) : "";
    const note = typeof body.note === "string" ? body.note.trim().slice(0, 500) : null;
    if (!sellerId) return problem(400, "seller-required", "seller_id is required.");
    if (!/^\d{4}-\d{2}$/.test(period)) {
      return problem(400, "invalid-period", "Period must be YYYY-MM.");
    }
    if (!Number.isInteger(amountMinor) || amountMinor <= 0) {
      return problem(400, "invalid-amount", "amount_minor must be a positive integer.");
    }
    if (!reference) {
      return problem(400, "reference-required", "A receipt reference is required.");
    }
    if (await codStore.isPeriodClosed(period)) {
      return problem(409, "period-closed", `COD dues for ${period} are closed.`);
    }
    const dues = await codStore.listOrderDues({ sellerId, period, limit: 5000 });
    const dueMinor = dues.reduce((total, due) => total + due.amount_due_minor, 0);
    const carryMinor = await codStore.carryForwardMinor(sellerId, period);
    const alreadyPaid = await codStore.receiptTotal(sellerId, period);
    const balance = Math.max(0, dueMinor + carryMinor - alreadyPaid);
    if (balance === 0) {
      return problem(409, "nothing-outstanding", "There is no outstanding dues balance.");
    }
    if (amountMinor > balance) {
      return problem(
        400,
        "amount-exceeds-balance",
        `Receipt exceeds the outstanding balance (${balance} minor units).`,
      );
    }
    if (receiptRequiresApproval(amountMinor, COD_RECEIPT_APPROVAL_THRESHOLD_MINOR)) {
      const approval = await codStore.createApproval({
        actionType: "dues_receipt",
        orderGroupId: null,
        sellerId,
        payload: { seller_id: sellerId, period, amount_minor: amountMinor, reference, note },
        requestedBy: operator.user.id,
      });
      return json(
        {
          requires_approval: true,
          approval,
          threshold_minor: COD_RECEIPT_APPROVAL_THRESHOLD_MINOR,
          message: `Receipt requires a second finance operator's approval (amount at or above ${COD_RECEIPT_APPROVAL_THRESHOLD_MINOR} minor units).`,
          receipts: await codStore.listReceipts({ sellerId, period }),
          test_data: config.environment !== "production",
          correlation_id: cid,
        },
        202,
      );
    }
    const receipt = await codStore.addReceipt({
      sellerId,
      period,
      amountMinor,
      reference,
      note,
      actorUserId: operator.user.id,
    });
    return json({
      receipt,
      receipts: await codStore.listReceipts({ sellerId, period }),
      test_data: config.environment !== "production",
      correlation_id: cid,
    });
  }

  if (url.pathname === "/v1/admin/cod/period-close" && req.method === "POST") {
    const operator = await requireAnyRole(req, ["super_admin", "finance_operator"]);
    if ("response" in operator) return operator.response;
    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return problem(400, "invalid-request-body", "Expected a JSON body.");
    }
    const period = typeof body.period === "string" ? body.period.slice(0, 7) : "";
    if (!/^\d{4}-\d{2}$/.test(period)) {
      return problem(400, "invalid-period", "Period must be YYYY-MM.");
    }
    const closure = await codStore.closePeriod({
      period,
      actorUserId: operator.user.id,
      note: typeof body.note === "string" ? body.note.trim().slice(0, 500) : null,
    });
    return json({
      closure,
      test_data: config.environment !== "production",
      correlation_id: cid,
    });
  }

  // Maker-checker queue for high-value cash corrections and commission overrides.
  if (url.pathname === "/v1/admin/cod/approvals" && req.method === "GET") {
    const operator = await requireAnyRole(req, ["super_admin", "finance_operator"]);
    if ("response" in operator) return operator.response;
    return json({
      approvals: await codStore.listApprovals("pending"),
      cash_threshold_minor: COD_CASH_APPROVAL_THRESHOLD_MINOR,
      receipt_threshold_minor: COD_RECEIPT_APPROVAL_THRESHOLD_MINOR,
      test_data: config.environment !== "production",
      correlation_id: cid,
    });
  }

  const approvalDecision = url.pathname.match(
    /^\/v1\/admin\/cod\/approvals\/([^/]+)\/(approve|reject)$/,
  );
  if (approvalDecision && req.method === "POST") {
    const operator = await requireAnyRole(req, ["super_admin", "finance_operator"]);
    if ("response" in operator) return operator.response;
    const approval = await codStore.getApproval(approvalDecision[1]);
    if (!approval || approval.status !== "pending") {
      return problem(409, "not-pending", "That approval is not pending.");
    }
    if (approval.requested_by === operator.user.id) {
      return problem(
        409,
        "independent-approval-required",
        "The requester cannot approve their own finance action.",
      );
    }
    let body: Record<string, unknown> = {};
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      body = {};
    }
    const note = typeof body.note === "string" ? body.note.trim().slice(0, 500) : null;
    if (approvalDecision[2] === "reject") {
      return json({
        approval: await codStore.decideApproval({
          id: approval.id,
          status: "rejected",
          decidedBy: operator.user.id,
          note,
        }),
        test_data: config.environment !== "production",
        correlation_id: cid,
      });
    }
    const claimed = await codStore.decideApproval({
      id: approval.id,
      status: "approved",
      decidedBy: operator.user.id,
      note,
    });
    try {
      let result: Record<string, unknown> = {};
      if (approval.action_type === "cash_correction") {
        const orderGroupId = approval.order_group_id ?? "";
        if (!orderGroupId) {
          return problem(409, "missing-order", "This approval has no order group.");
        }
        const payload = approval.payload;
        const record = await correlation.getByOrderGroup(orderGroupId);
        if (!record || record.payment_evidence?.payment_mode !== "cod") {
          return problem(409, "not-a-cod-order", "This order is not cash on delivery.");
        }
        const expectedMinor = Number(record.payment_evidence?.expected_minor ?? 0);
        const group = record.medusa_order_group ?? {};
        const buyerScope =
          record.owner_user_id ??
          `guest:${String((group.guest_contact as { email?: string } | undefined)?.email ?? "")}`;
        await codStore.ensureCollection({
          orderGroupId,
          checkoutRef: record.checkout_ref,
          buyerScope,
          expectedMinor,
        });
        const updated = await codStore.recordCollection({
          orderGroupId,
          status:
            payload.status === "short" || payload.status === "refused"
              ? payload.status
              : "collected",
          collectedMinor: Number(payload.amount_minor ?? 0),
          collectorKind: "admin",
          collectorUserId: operator.user.id,
          proofRef: typeof payload.proof_ref === "string" ? payload.proof_ref : null,
          reason: typeof payload.reason === "string" ? payload.reason : "Approved correction",
          actorRoles: operator.authorization.roles,
          eventType: "cod.admin_approved_correction",
          expectedVersion:
            typeof payload.expected_version === "number"
              ? payload.expected_version
              : undefined,
        });
        const lines = Array.isArray(group.lines)
          ? (group.lines as Array<Record<string, unknown>>)
          : [];
        const sellerIds = [
          ...new Set(
            lines
              .map((line) => (typeof line.seller_id === "string" ? line.seller_id : ""))
              .filter(Boolean),
          ),
        ];
        for (const sellerId of sellerIds) {
          const policy = await codStore.getPolicy(sellerId);
          if (!policy) continue;
          await postCodDues({
            orderGroupId,
            record,
            sellerId,
            policy,
            status: updated.status,
            period: updated.collected_at,
          });
        }
        result = { collection: updated };
      } else if (approval.action_type === "commission_override") {
        const orderGroupId = approval.order_group_id ?? "";
        if (!orderGroupId) {
          return problem(409, "missing-order", "This approval has no order group.");
        }
        const payload = approval.payload;
        const sellerId = approval.seller_id ?? "";
        const record = await correlation.getByOrderGroup(orderGroupId);
        if (!record) return problem(404, "order-not-found", "That order group does not exist.");
        const commission = await codStore.setOrderCommission({
          orderGroupId,
          sellerId,
          commissionBps: Number(payload.commission_bps ?? 0),
          reason: typeof payload.reason === "string" ? payload.reason : "Approved override",
          actorUserId: operator.user.id,
        });
        const collection = await codStore.getCollectionByOrderGroup(orderGroupId);
        const policy = await codStore.getPolicy(sellerId);
        if (collection && collection.status !== "pending" && policy) {
          await postCodDues({
            orderGroupId,
            record,
            sellerId,
            policy,
            status: collection.status,
          });
        }
        result = { commission, due: await codStore.getOrderDue(orderGroupId, sellerId) };
      } else {
        // dues_receipt: approved settlement receipt against a seller's period statement.
        const payload = approval.payload;
        const sellerId =
          typeof payload.seller_id === "string" ? payload.seller_id : approval.seller_id ?? "";
        const period = typeof payload.period === "string" ? payload.period.slice(0, 7) : "";
        const amountMinor = Math.round(Number(payload.amount_minor ?? 0));
        const reference =
          typeof payload.reference === "string" ? payload.reference.trim().slice(0, 200) : "";
        const note =
          typeof payload.note === "string" && payload.note.trim()
            ? payload.note.trim().slice(0, 500)
            : null;
        const invalid = (message: string) =>
          Object.assign(new Error(message), { code: "receipt-invalid" });
        if (!sellerId) throw invalid("seller_id is required on the receipt approval.");
        if (!/^\d{4}-\d{2}$/.test(period)) throw invalid("Period must be YYYY-MM.");
        if (!Number.isInteger(amountMinor) || amountMinor <= 0) {
          throw invalid("Amount must be a positive integer.");
        }
        if (!reference) throw invalid("A receipt reference is required.");
        if (await codStore.isPeriodClosed(period)) {
          throw invalid(`COD dues for ${period} are closed; receipts can no longer be added.`);
        }
        const dues = await codStore.listOrderDues({ sellerId, period, limit: 5000 });
        const dueMinor = dues.reduce((total, due) => total + due.amount_due_minor, 0);
        const carryMinor = await codStore.carryForwardMinor(sellerId, period);
        const alreadyPaid = await codStore.receiptTotal(sellerId, period);
        const balance = Math.max(0, dueMinor + carryMinor - alreadyPaid);
        if (balance === 0) throw invalid("There is no outstanding dues balance.");
        if (amountMinor > balance) {
          throw invalid(`Receipt exceeds the outstanding balance (${balance} minor units).`);
        }
        const receipt = await codStore.addReceipt({
          sellerId,
          period,
          amountMinor,
          reference,
          note,
          actorUserId: operator.user.id,
        });
        result = {
          receipt,
          seller_id: sellerId,
          period,
          requested_by: approval.requested_by,
          approved_from_approval: approval.id,
        };
      }
      return json({
        approval: await codStore.markApprovalExecuted(approval.id, result),
        result,
        decided_by: claimed.decided_by,
        test_data: config.environment !== "production",
        correlation_id: cid,
      });
    } catch (error) {
      const code = (error as { code?: string }).code;
      if (code === "version-conflict" || code === "receipt-invalid") {
        return problem(409, code, (error as Error).message);
      }
      if (code === "amount-mismatch" || code === "invalid-transition" || code === "not-found") {
        return problem(400, code, (error as Error).message);
      }
      return problem(502, "approval-execution-failed", (error as Error).message);
    }
  }

  // Recompute derived COD dues from stored orders, e.g. after a TCS rate change.
  if (url.pathname === "/v1/admin/cod/recompute-dues" && req.method === "POST") {
    const operator = await requireOperator(req);
    if ("response" in operator) return operator.response;
    const collections = await codStore.listCollections(["collected", "short"]);
    let sellersUpdated = 0;
    for (const collection of collections) {
      const record = await correlation.getByOrderGroup(collection.order_group_id);
      if (!record) continue;
      const lines = Array.isArray(record.medusa_order_group?.lines)
        ? (record.medusa_order_group!.lines as Array<Record<string, unknown>>)
        : [];
      const sellerIds = [
        ...new Set(
          lines
            .map((line) => (typeof line.seller_id === "string" ? line.seller_id : ""))
            .filter(Boolean),
        ),
      ];
      for (const sellerId of sellerIds) {
        const policy = await codStore.getPolicy(sellerId);
        if (!policy) continue;
        await postCodDues({
          orderGroupId: collection.order_group_id,
          record,
          sellerId,
          policy,
          status: collection.status,
          period: collection.collected_at,
        });
        sellersUpdated += 1;
      }
    }
    return json({
      collections: collections.length,
      seller_dues_recomputed: sellersUpdated,
      default_gst_rate_percent: DEFAULT_GST_RATE_PERCENT,
      test_data: config.environment !== "production",
      correlation_id: cid,
    });
  }

  // Admin monthly COD statement across sellers.
  if (url.pathname === "/v1/admin/cod/statements" && req.method === "GET") {
    const operator = await requireOperator(req);
    if ("response" in operator) return operator.response;
    const period = (url.searchParams.get("period") ?? currentPeriod()).slice(0, 7);
    const entries = await codStore.listDues({ period, limit: 5000 });
    const bySeller = new Map<string, typeof entries>();
    for (const entry of entries) {
      const list = bySeller.get(entry.seller_id) ?? [];
      list.push(entry);
      bySeller.set(entry.seller_id, list);
    }
    if (url.searchParams.get("format") === "csv") {
      return new Response(duesCsv(entries as unknown as Array<Record<string, unknown>>), {
        headers: {
          "content-type": "text/csv; charset=utf-8",
          "content-disposition": `attachment; filename="bazarbee-cod-statement-${period}.csv"`,
          "access-control-allow-origin": "*",
        },
      });
    }
    return json({
      period,
      statements: [...bySeller.entries()].map(([sellerId, rows]) => ({
        seller_id: sellerId,
        total_due_minor: duesTotals(rows),
        tcs_pending: rows.some(
          (entry) => entry.kind === "tcs" && String(entry.note ?? "").startsWith("pending"),
        ),
        tcs_default_rate_applied: rows.some(
          (entry) =>
            entry.kind === "tcs" &&
            String(entry.note ?? "").includes("default GST rate"),
        ),
        entries: rows,
      })),
      currency: "INR",
      test_data: config.environment !== "production",
      correlation_id: cid,
    });
  }


  async function buildStatementsFromLines(lines: CodOrderDue[], period: string) {
    const bySeller = new Map<string, CodOrderDue[]>();
    for (const line of lines) {
      const list = bySeller.get(line.seller_id) ?? [];
      list.push(line);
      bySeller.set(line.seller_id, list);
    }
    const statements = [];
    for (const [sellerId, sellerLines] of bySeller) {
      const sum = (key: keyof CodOrderDue) =>
        sellerLines.reduce((total, line) => total + Number(line[key] ?? 0), 0);
      const amountDue = sum("amount_due_minor");
      const carryForward = await codStore.carryForwardMinor(sellerId, period);
      const receipts = await codStore.listReceipts({ sellerId, period });
      const paid = receipts.reduce((total, receipt) => total + receipt.amount_minor, 0);
      const outstanding = Math.max(0, amountDue + carryForward - paid);
      const periodEnd = new Date(`${period}-01T00:00:00.000Z`);
      periodEnd.setUTCMonth(periodEnd.getUTCMonth() + 1);
      const ageDays = Math.max(
        0,
        Math.floor((Date.now() - periodEnd.getTime()) / 86_400_000),
      );
      const status =
        outstanding === 0 ? "paid" : paid > 0 ? "part-paid" : ageDays >= 14 ? "overdue" : "open";
      const closure = await codStore.getPeriodClose(period);
      statements.push({
        id: `${period}~${sellerId}`,
        statement_number: `COD-${period}-${sellerId.replace(/^sel_/, "").slice(0, 8).toUpperCase()}`,
        seller_id: sellerId,
        seller_name: sellerId,
        period,
        currency: sellerLines[0]?.currency ?? "INR",
        status,
        order_count: sellerLines.length,
        goods_minor: sum("goods_minor"),
        commission_minor: sum("commission_minor"),
        gst_on_commission_minor: sum("gst_on_commission_minor"),
        tcs_minor: sum("tcs_minor"),
        cod_fee_minor: sum("cod_fee_minor"),
        adjustments_minor: sum("adjustments_minor"),
        amount_due_minor: amountDue,
        carry_forward_minor: carryForward,
        total_outstanding_minor: amountDue + carryForward,
        paid_minor: paid,
        balance_minor: outstanding,
        age_days: ageDays,
        suspension:
          outstanding === 0
            ? "none"
            : ageDays >= 30
              ? "listings-block"
              : ageDays >= 14
                ? "cod-disabled"
                : "none",
        period_closed: Boolean(closure),
        receipts,
        tcs_default_rate_applied: sellerLines.some((line) => line.tcs_default_rate === true),
        lines: sellerLines.map((line) => ({
          order_group_id: line.order_group_id,
          invoice_ref: line.invoice_ref,
          goods_minor: line.goods_minor,
          commission_bps: line.commission_bps,
          commission_source: line.commission_source,
          commission_minor: line.commission_minor,
          gst_on_commission_minor: line.gst_on_commission_minor,
          tcs_minor: line.tcs_minor,
          cod_fee_minor: line.cod_fee_minor,
          adjustments_minor: line.adjustments_minor,
          amount_due_minor: line.amount_due_minor,
        })),
      });
    }
    statements.sort(
      (left, right) => right.total_outstanding_minor - left.total_outstanding_minor,
    );
    return statements;
  }

  // Admin settlement statements built from the COD dues ledger (one line per order).
  if (url.pathname === "/v1/admin/cod/settlement-statements" && req.method === "GET") {
    const operator = await requireOperator(req);
    if ("response" in operator) return operator.response;
    const period = (url.searchParams.get("period") ?? currentPeriod()).slice(0, 7);
    const sellerFilter = url.searchParams.get("seller_id")?.trim() || null;
    const allLines = await codStore.listOrderDues({ period, limit: 5000 });
    const lines = sellerFilter
      ? allLines.filter((line) => line.seller_id === sellerFilter)
      : allLines;
    if (url.searchParams.get("format") === "csv") {
      return new Response(orderDuesCsv(lines), {
        headers: {
          "content-type": "text/csv; charset=utf-8",
          "content-disposition": `attachment; filename="bazarbee-cod-dues-${period}.csv"`,
          "access-control-allow-origin": "*",
        },
      });
    }
    const statements = await buildStatementsFromLines(lines, period);
    return json({
      period,
      statements,
      currency: "INR",
      test_data: config.environment !== "production",
      correlation_id: cid,
    });
  }

  // Server-side PDF of one seller's COD dues statement for a period.
  if (url.pathname === "/v1/admin/cod/settlement-statements/pdf" && req.method === "GET") {
    const operator = await requireAnyRole(req, ["super_admin", "finance_operator"]);
    if ("response" in operator) return operator.response;
    const period = (url.searchParams.get("period") ?? currentPeriod()).slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(period)) {
      return problem(400, "invalid-period", "period must be YYYY-MM.");
    }
    const sellerId = url.searchParams.get("seller_id")?.trim() || "";
    if (!sellerId) return problem(400, "seller-required", "seller_id is required.");
    try {
      const lines = await codStore.listOrderDues({ sellerId, period, limit: 5000 });
      const statements = await buildStatementsFromLines(lines, period);
      const statement = statements.find((item) => item.seller_id === sellerId);
      if (!statement) {
        return problem(
          404,
          "statement-not-found",
          `No COD dues statement for ${sellerId} in ${period}.`,
        );
      }
      const pdf = await buildCodStatementPdf(statement);
      const safeSeller = sellerId.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 40);
      return attachment({
        body: pdf,
        contentType: "application/pdf",
        filename: `bazarbee-cod-statement-${safeSeller}-${period}.pdf`,
      });
    } catch (error) {
      return problem(502, "cod-statement-pdf-failed", (error as Error).message);
    }
  }

  // Post the current period's COD dues and receipts to the Tryton outbox.
  if (url.pathname === "/v1/admin/cod/settlement-statements/post" && req.method === "POST") {
    const operator = await requireAnyRole(req, ["super_admin", "finance_operator"]);
    if ("response" in operator) return operator.response;
    if (!trytonOutbox) {
      return problem(503, "tryton-posting-disabled", "Tryton posting is not enabled in this environment.");
    }
    let body: Record<string, unknown> = {};
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      body = {};
    }
    const period = String(body.period ?? url.searchParams.get("period") ?? currentPeriod()).slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(period)) {
      return problem(400, "invalid-period", "period must be YYYY-MM.");
    }
    const sellerFilter = String(body.seller_id ?? url.searchParams.get("seller_id") ?? "").trim() || null;
    const allLines = await codStore.listOrderDues({ period, limit: 5000 });
    const lines = sellerFilter
      ? allLines.filter((line) => line.seller_id === sellerFilter)
      : allLines;
    const statements = await buildStatementsFromLines(lines, period);
    const [year, month] = period.split("-").map(Number);
    const postingDate = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);

    try {
      const queued = await enqueueCodSettlements(trytonOutbox, statements, {
        company: process.env.TRYTON_COMPANY ?? "BazarBee India",
        date: postingDate,
      });
      const processed = await trytonOutbox.postPending(500);
      const references = new Set(queued.references);
      const results = processed.filter((entry) => references.has(entry.reference));
      const failed = results.filter((entry) => entry.status === "failed");
      return json({
        period,
        queued: queued.entries.length,
        posted: results.filter((entry) => entry.status === "posted").length,
        failed,
        results,
        test_data: config.environment !== "production",
        correlation_id: cid,
      });
    } catch (error) {
      return problem(409, "settlement-posting-failed", (error as Error).message);
    }
  }

  // Record a prepaid marketplace sale in the Tryton outbox.
  if (url.pathname === "/v1/admin/finance/prepaid" && req.method === "POST") {
    const operator = await requireAnyRole(req, ["super_admin", "finance_operator"]);
    if ("response" in operator) return operator.response;
    if (!trytonOutbox) {
      return problem(503, "tryton-posting-disabled", "Tryton posting is not enabled in this environment.");
    }
    let body: Record<string, unknown> = {};
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return problem(400, "invalid-request-body", "Expected a JSON body.");
    }
    const sourceId = String(body.source_id ?? "").trim();
    const sellerId = String(body.seller_id ?? "").trim();
    const values = {
      gross: Number(body.gross_minor),
      payable: Number(body.seller_payable_minor),
      commission: Number(body.commission_minor ?? 0),
      gst: Number(body.gst_on_commission_minor ?? 0),
      tcs: Number(body.tcs_minor ?? 0),
      fee: Number(body.fee_minor ?? 0),
    };
    if (
      !sourceId ||
      !sellerId ||
      !Object.values(values).every(value => Number.isSafeInteger(value) && value >= 0) ||
      values.gross <= 0
    ) {
      return problem(422, "invalid-prepaid-event", "source_id, seller_id and non-negative integer amounts are required.");
    }
    const date = /^\d{4}-\d{2}-\d{2}$/.test(String(body.date ?? ""))
      ? String(body.date)
      : new Date().toISOString().slice(0, 10);
    try {
      const posting = prepaidSalePosting({
        company: String(body.company ?? process.env.TRYTON_COMPANY ?? "BazarBee India"),
        date,
        sourceId,
        sellerId,
        grossMinor: values.gross,
        sellerPayableMinor: values.payable,
        commissionMinor: values.commission,
        gstOnCommissionMinor: values.gst,
        tcsMinor: values.tcs,
        feeMinor: values.fee,
      });
      const existing = await trytonOutbox.get(posting.reference);
      const entry = await postOutboxEntry(trytonOutbox, posting);
      if (existing?.status !== "posted") {
        await events.append({
          event_type: "finance.prepaid_recorded",
          aggregate_type: "finance",
          aggregate_id: sourceId,
          correlation_id: cid,
          payload: { source_id: sourceId, seller_id: sellerId, reference: posting.reference, status: entry.status, tryton_move_id: entry.moveId, amounts_minor: values },
        });
      }
      return json({
        prepaid: { source_id: sourceId, seller_id: sellerId, reference: posting.reference, status: entry.status, tryton_move_id: entry.moveId, move_number: entry.moveNumber, last_error: entry.lastError },
        test_data: config.environment !== "production",
        correlation_id: cid,
      }, entry.status === "failed" ? 502 : 200);
    } catch (error) {
      return problem(422, "prepaid-posting-failed", (error as Error).message);
    }
  }

  // Record a seller payout against the bank (execution is outside Tryton).
  if (url.pathname === "/v1/admin/finance/payouts" && req.method === "POST") {
    const operator = await requireAnyRole(req, ["super_admin", "finance_operator"]);
    if ("response" in operator) return operator.response;
    if (!trytonOutbox) {
      return problem(503, "tryton-posting-disabled", "Tryton posting is not enabled in this environment.");
    }
    let body: Record<string, unknown> = {};
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return problem(400, "invalid-request-body", "Expected a JSON body.");
    }
    const payoutId = String(body.payout_id ?? "").trim();
    const sellerId = String(body.seller_id ?? "").trim();
    const amount = Number(body.amount_minor);
    if (!payoutId || !sellerId || !Number.isSafeInteger(amount) || amount <= 0) {
      return problem(422, "invalid-payout-event", "payout_id, seller_id and a positive integer amount_minor are required.");
    }
    const date = /^\d{4}-\d{2}-\d{2}$/.test(String(body.date ?? ""))
      ? String(body.date)
      : new Date().toISOString().slice(0, 10);
    try {
      const posting = sellerPayoutPosting({
        company: String(body.company ?? process.env.TRYTON_COMPANY ?? "BazarBee India"),
        date,
        payoutId,
        sellerId,
        amountMinor: amount,
      });
      const existing = await trytonOutbox.get(posting.reference);
      const entry = await postOutboxEntry(trytonOutbox, posting);
      if (existing?.status !== "posted") {
        await events.append({
          event_type: "finance.payout_recorded",
          aggregate_type: "finance",
          aggregate_id: payoutId,
          correlation_id: cid,
          payload: { payout_id: payoutId, seller_id: sellerId, amount_minor: amount, reference: posting.reference, status: entry.status, tryton_move_id: entry.moveId },
        });
      }
      return json({
        payout: { payout_id: payoutId, seller_id: sellerId, reference: posting.reference, status: entry.status, tryton_move_id: entry.moveId, move_number: entry.moveNumber, last_error: entry.lastError },
        test_data: config.environment !== "production",
        correlation_id: cid,
      }, entry.status === "failed" ? 502 : 200);
    } catch (error) {
      return problem(422, "payout-posting-failed", (error as Error).message);
    }
  }

  // Record a buyer refund/credit note and reverse marketplace deductions.
  if (url.pathname === "/v1/admin/finance/refunds" && req.method === "POST") {
    const operator = await requireAnyRole(req, ["super_admin", "finance_operator"]);
    if ("response" in operator) return operator.response;
    if (!trytonOutbox) {
      return problem(503, "tryton-posting-disabled", "Tryton posting is not enabled in this environment.");
    }
    let body: Record<string, unknown> = {};
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return problem(400, "invalid-request-body", "Expected a JSON body.");
    }
    const refundId = String(body.refund_id ?? "").trim();
    const sellerId = String(body.seller_id ?? "").trim();
    const values = {
      gross: Number(body.gross_minor),
      payable: Number(body.seller_payable_minor),
      commission: Number(body.commission_minor ?? 0),
      gst: Number(body.gst_on_commission_minor ?? 0),
      tcs: Number(body.tcs_minor ?? 0),
      fee: Number(body.fee_minor ?? 0),
    };
    if (
      !refundId ||
      !sellerId ||
      !Object.values(values).every(value => Number.isSafeInteger(value) && value >= 0) ||
      values.gross <= 0
    ) {
      return problem(422, "invalid-refund-event", "refund_id, seller_id and non-negative integer amounts are required.");
    }
    const settlement = body.settlement === "bank" ? "bank" : "clearing";
    const date = /^\d{4}-\d{2}-\d{2}$/.test(String(body.date ?? ""))
      ? String(body.date)
      : new Date().toISOString().slice(0, 10);
    try {
      const posting = refundPosting({
        company: String(body.company ?? process.env.TRYTON_COMPANY ?? "BazarBee India"),
        date,
        refundId,
        sellerId,
        grossMinor: values.gross,
        sellerPayableMinor: values.payable,
        commissionMinor: values.commission,
        gstOnCommissionMinor: values.gst,
        tcsMinor: values.tcs,
        feeMinor: values.fee,
        settlement,
      });
      const existing = await trytonOutbox.get(posting.reference);
      const entry = await postOutboxEntry(trytonOutbox, posting);
      if (existing?.status !== "posted") {
        await events.append({
          event_type: "finance.refund_recorded",
          aggregate_type: "finance",
          aggregate_id: refundId,
          correlation_id: cid,
          payload: { refund_id: refundId, seller_id: sellerId, settlement, amounts_minor: values, reference: posting.reference, status: entry.status, tryton_move_id: entry.moveId },
        });
      }
      return json({
        refund: { refund_id: refundId, seller_id: sellerId, reference: posting.reference, status: entry.status, tryton_move_id: entry.moveId, move_number: entry.moveNumber, last_error: entry.lastError },
        test_data: config.environment !== "production",
        correlation_id: cid,
      }, entry.status === "failed" ? 502 : 200);
    } catch (error) {
      return problem(422, "refund-posting-failed", (error as Error).message);
    }
  }

  // Record a finance adjustment against a seller receivable or payable.
  if (url.pathname === "/v1/admin/finance/adjustments" && req.method === "POST") {
    const operator = await requireAnyRole(req, ["super_admin", "finance_operator"]);
    if ("response" in operator) return operator.response;
    if (!trytonOutbox) {
      return problem(503, "tryton-posting-disabled", "Tryton posting is not enabled in this environment.");
    }
    let body: Record<string, unknown> = {};
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return problem(400, "invalid-request-body", "Expected a JSON body.");
    }
    const adjustmentId = String(body.adjustment_id ?? "").trim();
    const sellerId = String(body.seller_id ?? "").trim();
    const amount = Number(body.amount_minor);
    if (!adjustmentId || !sellerId || !Number.isSafeInteger(amount) || amount === 0) {
      return problem(422, "invalid-adjustment-event", "adjustment_id, seller_id and a non-zero integer amount_minor are required.");
    }
    const ledger = body.ledger === "payable" ? "payable" : "receivable";
    const date = /^\d{4}-\d{2}-\d{2}$/.test(String(body.date ?? ""))
      ? String(body.date)
      : new Date().toISOString().slice(0, 10);
    try {
      const posting = adjustmentPosting({
        company: String(body.company ?? process.env.TRYTON_COMPANY ?? "BazarBee India"),
        date,
        adjustmentId,
        sellerId,
        amountMinor: amount,
        ledger,
      });
      const existing = await trytonOutbox.get(posting.reference);
      const entry = await postOutboxEntry(trytonOutbox, posting);
      if (existing?.status !== "posted") {
        await events.append({
          event_type: "finance.adjustment_recorded",
          aggregate_type: "finance",
          aggregate_id: adjustmentId,
          correlation_id: cid,
          payload: { adjustment_id: adjustmentId, seller_id: sellerId, amount_minor: amount, ledger, reason: String(body.reason ?? ""), reference: posting.reference, status: entry.status, tryton_move_id: entry.moveId },
        });
      }
      return json({
        adjustment: { adjustment_id: adjustmentId, seller_id: sellerId, reference: posting.reference, status: entry.status, tryton_move_id: entry.moveId, move_number: entry.moveNumber, last_error: entry.lastError },
        test_data: config.environment !== "production",
        correlation_id: cid,
      }, entry.status === "failed" ? 502 : 200);
    } catch (error) {
      return problem(422, "adjustment-posting-failed", (error as Error).message);
    }
  }

  // Finance tax configuration (TCS 194-O rate, dated rows) — read.
  if (url.pathname === "/v1/admin/finance/tax-config" && req.method === "GET") {
    const operator = await requireAnyRole(req, ["super_admin", "finance_operator"]);
    if ("response" in operator) return operator.response;
    try {
      const history = await financeConfigStore.listTcsRates();
      const effectiveRateBps = await financeConfigStore.currentTcsRateBps();
      return json({
        tcs: {
          code: "tcs_194o",
          statutory_default_bps: DEFAULT_TCS_RATE_BPS,
          effective_rate_bps: effectiveRateBps,
          effective_rate_percent: formatRatePercent(effectiveRateBps),
          history,
        },
        test_data: config.environment !== "production",
        correlation_id: cid,
      });
    } catch (error) {
      return problem(502, "tax-config-read-failed", (error as Error).message);
    }
  }

  // Finance tax configuration — insert/replace the TCS rate effective from a date.
  if (url.pathname === "/v1/admin/finance/tax-config/tcs" && req.method === "POST") {
    const operator = await requireAnyRole(req, ["super_admin", "finance_operator"]);
    if ("response" in operator) return operator.response;
    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return problem(400, "invalid-request-body", "Expected a JSON body.");
    }
    const rateBps = Number(body.rate_bps);
    const effectiveFrom = typeof body.effective_from === "string" ? body.effective_from.trim() : "";
    const reason = typeof body.reason === "string" ? body.reason.trim() : "";
    try {
      const row = await financeConfigStore.setTcsRate({
        rateBps,
        effectiveFrom,
        reason,
        updatedBy: operator.user.email ?? null,
      });
      const effectiveRateBps = await financeConfigStore.currentTcsRateBps();
      return json(
        {
          tcs: {
            ...row,
            effective_rate_bps: effectiveRateBps,
            effective_rate_percent: formatRatePercent(effectiveRateBps),
          },
          test_data: config.environment !== "production",
          correlation_id: cid,
        },
        201,
      );
    } catch (error) {
      return problem(422, "tax-config-invalid", (error as Error).message);
    }
  }

  // Manual journal entry (Phase 1.4): validated here, posted idempotently through the outbox.
  if (url.pathname === "/v1/admin/finance/journal-entries" && req.method === "POST") {
    const operator = await requireAnyRole(req, ["super_admin", "finance_operator"]);
    if ("response" in operator) return operator.response;
    if (!trytonOutbox) {
      return problem(503, "tryton-posting-disabled", "Tryton posting is not enabled in this environment.");
    }
    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return problem(400, "invalid-request-body", "Expected a JSON body.");
    }
    const built = buildJournalPosting(body);
    if (!built.ok) {
      return problem(422, "invalid-journal-entry", built.errors.join(" "));
    }
    try {
      const existing = await trytonOutbox.get(built.posting.reference);
      if (existing) {
        return json({
          entry: existing,
          duplicate: true,
          test_data: config.environment !== "production",
          correlation_id: cid,
        });
      }
      await trytonOutbox.enqueue(built.posting);
      await trytonOutbox.postPending(500);
      const entry = await trytonOutbox.get(built.posting.reference);
      if (entry?.status === "posted") {
        return json(
          {
            entry,
            posted: true,
            test_data: config.environment !== "production",
            correlation_id: cid,
          },
          201,
        );
      }
      return json(
        {
          entry,
          posted: false,
          error:
            entry?.lastError ??
            "The journal entry was queued in the outbox but has not been posted yet. Retry from the outbox monitor.",
          test_data: config.environment !== "production",
          correlation_id: cid,
        },
        502,
      );
    } catch (error) {
      return problem(502, "journal-posting-failed", (error as Error).message);
    }
  }

  // AR / AP ageing report (Phase 1.3) — open posted Tryton receivable/payable move lines.
  if (url.pathname === "/v1/admin/finance/reports/ageing" && req.method === "GET") {
    const operator = await requireAnyRole(req, ["super_admin", "finance_operator"]);
    if ("response" in operator) return operator.response;
    const companyName = (url.searchParams.get("company") ?? "").trim() || "BazarBee India";
    const kindParam = (url.searchParams.get("kind") ?? "both").trim();
    const kind = kindParam === "receivable" || kindParam === "payable" ? kindParam : "both";
    const asOfRaw = (url.searchParams.get("as_of") ?? "").trim();
    const asOf = /^\d{4}-\d{2}-\d{2}$/.test(asOfRaw) ? asOfRaw : new Date().toISOString().slice(0, 10);
    try {
      const client = trytonCompanies.clientFor(companyName);
      const companyParties = await client.search("party.party", [["name", "=", companyName]], 5);
      let companyId: number | null = null;
      for (const party of companyParties) {
        const companies = await client.search("company.company", [["party", "=", party]], 1);
        if (companies.length) {
          companyId = companies[0];
          break;
        }
      }
      if (!companyId) {
        return problem(404, "company-not-found", `Unknown Tryton company: ${companyName}`);
      }
      await client.clearRuleCache().catch(() => undefined);
      client.setContext({ company: companyId, companies: [companyId] });
      // Tryton 8: account.account.type is a relation with receivable/payable flags.
      const typeIds = await client.search("account.account.type", [], 100);
      const accountTypes = typeIds.length
        ? await client.read("account.account.type", typeIds, ["id", "name", "receivable", "payable"])
        : [];
      const receivableTypeIds = accountTypes
        .filter((row) => row.receivable === true)
        .map((row) => Number(row.id));
      const payableTypeIds = accountTypes
        .filter((row) => row.payable === true)
        .map((row) => Number(row.id));
      const arAccountIds = receivableTypeIds.length
        ? await client.search(
            "account.account",
            [
              ["company", "=", companyId],
              ["type", "in", receivableTypeIds],
            ],
            500,
          )
        : [];
      const apAccountIds = payableTypeIds.length
        ? await client.search(
            "account.account",
            [
              ["company", "=", companyId],
              ["type", "in", payableTypeIds],
            ],
            500,
          )
        : [];
      const kindByAccount = new Map<number, AgeingKind>();
      for (const id of arAccountIds) kindByAccount.set(id, "receivable");
      for (const id of apAccountIds) kindByAccount.set(id, "payable");
      const controlAccountIds = [...kindByAccount.keys()];
      const lineIds = controlAccountIds.length
        ? await client.search(
            "account.move.line",
            [
              ["account", "in", controlAccountIds],
              ["move_state", "=", "posted"],
              ["reconciliation", "=", null],
            ],
            2000,
          )
        : [];
      const lines: AgeingSourceLine[] = [];
      if (lineIds.length) {
        const rows = await client.read("account.move.line", lineIds, [
          "debit",
          "credit",
          "date",
          "maturity_date",
          "account",
          "party",
        ]);
        const accountIds = [
          ...new Set(rows.map((row) => trytonRefId(row.account)).filter((id): id is number => id !== null)),
        ];
        const partyIds = [
          ...new Set(rows.map((row) => trytonRefId(row.party)).filter((id): id is number => id !== null)),
        ];
        const accounts = accountIds.length
          ? await client.read("account.account", accountIds, ["code", "type"])
          : [];
        const parties = partyIds.length
          ? await client.read("party.party", partyIds, ["code", "name"])
          : [];
        const accountById = new Map(accounts.map((row) => [Number(row.id), row]));
        const partyById = new Map(parties.map((row) => [Number(row.id), row]));
        for (const row of rows) {
          const accountId = trytonRefId(row.account) ?? -1;
          const kindOfLine = kindByAccount.get(accountId);
          if (!kindOfLine) continue;
          const account = accountById.get(accountId);
          const debit = parseTrytonMinor(row.debit);
          const credit = parseTrytonMinor(row.credit);
          const amountMinor = kindOfLine === "receivable" ? debit - credit : credit - debit;
          const party = partyById.get(trytonRefId(row.party) ?? -1);
          lines.push({
            kind: kindOfLine,
            partyCode: typeof party?.code === "string" && party.code ? party.code : null,
            partyName: typeof party?.name === "string" ? party.name : null,
            accountCode: typeof account?.code === "string" ? account.code : "",
            date: parseTrytonDate(row.date),
            dueDate: parseTrytonDate(row.maturity_date) || null,
            amountMinor,
          });
        }
      }
      const report = buildAgeingReport(lines, asOf, kind);
      return json({
        report,
        company: companyName,
        open_lines_scanned: lineIds.length,
        control_accounts: {
          receivable: arAccountIds.length,
          payable: apAccountIds.length,
        },
        test_data: config.environment !== "production",
        correlation_id: cid,
      });
    } catch (error) {
      return problem(502, "ageing-report-failed", (error as Error).message);
    }
  }

  // GST returns pack (Phase 1.1): outward supplies register, HSN summary, GSTR-3B working.
  if (url.pathname === "/v1/admin/finance/gst/returns" && req.method === "GET") {
    const operator = await requireAnyRole(req, ["super_admin", "finance_operator"]);
    if ("response" in operator) return operator.response;
    const period = (url.searchParams.get("period") ?? currentPeriod()).slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(period)) {
      return problem(400, "invalid-period", "period must be YYYY-MM.");
    }
    const sellerState = url.searchParams.get("seller_state")?.trim() || undefined;
    if (sellerState && !resolveStateCode(sellerState)) {
      return problem(400, "invalid-seller-state", "seller_state must be a GST state code or name.");
    }
    try {
      const loaded = await loadGstReturnsPack({ period, sellerState });
      return json({
        ...loaded.report,
        source: "sales_register",
        order_groups_scanned: loaded.orderGroupsScanned,
        product_lookups: loaded.productLookups,
        test_data: config.environment !== "production",
        correlation_id: cid,
      });
    } catch (error) {
      return problem(502, "gst-returns-failed", (error as Error).message);
    }
  }

  if (url.pathname === "/v1/admin/finance/gst/returns/export" && req.method === "GET") {
    const operator = await requireAnyRole(req, ["super_admin", "finance_operator"]);
    if ("response" in operator) return operator.response;
    const period = (url.searchParams.get("period") ?? currentPeriod()).slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(period)) {
      return problem(400, "invalid-period", "period must be YYYY-MM.");
    }
    const sellerState = url.searchParams.get("seller_state")?.trim() || undefined;
    if (sellerState && !resolveStateCode(sellerState)) {
      return problem(400, "invalid-seller-state", "seller_state must be a GST state code or name.");
    }
    const rawFormat = (url.searchParams.get("format") ?? "xlsx").trim().toLowerCase();
    const format =
      rawFormat === "xlsx" || rawFormat === "csv" || rawFormat === "hsn-csv" || rawFormat === "tax-csv"
        ? rawFormat
        : null;
    if (!format) {
      return problem(400, "invalid-format", "format must be xlsx, csv, hsn-csv or tax-csv.");
    }
    try {
      const loaded = await loadGstReturnsPack({ period, sellerState });
      return attachment(await exportGstReturns(loaded.report, format));
    } catch (error) {
      return problem(502, "gst-returns-export-failed", (error as Error).message);
    }
  }

  // Account ledger drill-down (Phase 1.7): account -> posted moves -> running balance.
  if (url.pathname === "/v1/admin/finance/reports/ledger" && req.method === "GET") {
    const operator = await requireAnyRole(req, ["super_admin", "finance_operator"]);
    if ("response" in operator) return operator.response;
    const accountCode = (url.searchParams.get("account") ?? "").trim();
    if (!/^[0-9A-Za-z._-]{2,20}$/.test(accountCode)) {
      return problem(400, "invalid-account", "account must be an account code (for example 5040).");
    }
    const companyName = url.searchParams.get("company")?.trim() || "BazarBee India";
    const periodParam = (url.searchParams.get("period") ?? "").trim();
    let from = (url.searchParams.get("from") ?? "").trim();
    let to = (url.searchParams.get("to") ?? "").trim();
    if (periodParam) {
      if (!/^\d{4}-\d{2}$/.test(periodParam)) {
        return problem(400, "invalid-period", "period must be YYYY-MM.");
      }
      from = from || `${periodParam}-01`;
      to = to || lastDayOfPeriod(periodParam);
    } else if (!from && !to) {
      const period = currentPeriod();
      from = `${period}-01`;
      to = lastDayOfPeriod(period);
    } else {
      from = from || `${currentPeriod()}-01`;
      to = to || lastDayOfPeriod(from.slice(0, 7));
    }
    const datePattern = /^\d{4}-\d{2}-\d{2}$/;
    if (!datePattern.test(from) || !datePattern.test(to)) {
      return problem(400, "invalid-date-range", "from and to must be YYYY-MM-DD dates.");
    }
    if (from > to) {
      return problem(400, "invalid-date-range", "from must be on or before to.");
    }
    try {
      const client = trytonCompanies.clientFor(companyName);
      const companyId = await resolveTrytonCompanyId(client, companyName);
      if (!companyId) {
        return problem(404, "company-not-found", `Unknown Tryton company: ${companyName}`);
      }
      await client.clearRuleCache().catch(() => undefined);
      client.setContext({ company: companyId, companies: [companyId] });
      const accountIds = await client.search(
        "account.account",
        [
          ["code", "=", accountCode],
          ["company", "=", companyId],
        ],
        1,
      );
      if (!accountIds.length) {
        return problem(404, "account-not-found", `Unknown account code: ${accountCode}`);
      }
      const [accountRow] = await client.read("account.account", [accountIds[0]], [
        "code",
        "name",
        "type",
      ]);
      const lineIds = await client.search(
        "account.move.line",
        [
          ["account", "=", accountIds[0]],
          ["move_state", "=", "posted"],
        ],
        5000,
      );
      const ledgerLines: LedgerLineInput[] = [];
      let openingMinor = 0;
      if (lineIds.length) {
        const rows = await client.read("account.move.line", lineIds, [
          "id",
          "move",
          "account",
          "party",
          "debit",
          "credit",
          "description",
        ]);
        const moveIds = [
          ...new Set(
            rows.map((row) => trytonRefId(row.move)).filter((id): id is number => id !== null),
          ),
        ];
        const partyIds = [
          ...new Set(
            rows.map((row) => trytonRefId(row.party)).filter((id): id is number => id !== null),
          ),
        ];
        const moves = moveIds.length
          ? await client.read("account.move", moveIds, [
              "id",
              "number",
              "date",
              "journal",
              "description",
              "bazarbee_reference",
              "state",
            ])
          : [];
        const journalIds = [
          ...new Set(
            moves
              .map((row) => trytonRefId(row.journal))
              .filter((id): id is number => id !== null),
          ),
        ];
        const journals = journalIds.length
          ? await client.read("account.journal", journalIds, ["id", "code", "name"])
          : [];
        const parties = partyIds.length
          ? await client.read("party.party", partyIds, ["id", "code", "name"])
          : [];
        const moveById = new Map(moves.map((row) => [Number(row.id), row]));
        const journalById = new Map(journals.map((row) => [Number(row.id), row]));
        const partyById = new Map(parties.map((row) => [Number(row.id), row]));
        for (const row of rows) {
          const move = moveById.get(trytonRefId(row.move) ?? -1);
          if (!move || String(move.state ?? "") !== "posted") continue;
          const date = parseTrytonDate(move.date);
          if (!date) continue;
          const debitMinor = parseTrytonMinor(row.debit);
          const creditMinor = parseTrytonMinor(row.credit);
          if (date < from) {
            openingMinor += debitMinor - creditMinor;
            continue;
          }
          if (date > to) continue;
          const journal = journalById.get(trytonRefId(move.journal) ?? -1);
          const party = partyById.get(trytonRefId(row.party) ?? -1);
          ledgerLines.push({
            lineId: Number(row.id),
            moveId: Number(move.id),
            moveNumber: typeof move.number === "string" ? move.number : null,
            date,
            journalCode: typeof journal?.code === "string" ? journal.code : "",
            journalName: typeof journal?.name === "string" ? journal.name : "",
            accountCode: typeof accountRow?.code === "string" ? accountRow.code : accountCode,
            partyCode: typeof party?.code === "string" ? party.code : null,
            partyName: typeof party?.name === "string" ? party.name : null,
            description: typeof row.description === "string" ? row.description : null,
            reference:
              typeof move.bazarbee_reference === "string" ? move.bazarbee_reference : null,
            debitMinor,
            creditMinor,
          });
        }
      }
      const ledger = buildAccountLedger({
        accountCode: typeof accountRow?.code === "string" ? accountRow.code : accountCode,
        accountName: typeof accountRow?.name === "string" ? accountRow.name : accountCode,
        company: companyName,
        from,
        to,
        openingMinor,
        lines: ledgerLines,
      });
      return json({
        ledger,
        company: companyName,
        accountId: accountIds[0],
        accountType: typeof accountRow?.type === "string" ? accountRow.type : null,
        source: "tryton_gl",
        test_data: config.environment !== "production",
        correlation_id: cid,
      });
    } catch (error) {
      return problem(502, "account-ledger-failed", (error as Error).message);
    }
  }

  // Voucher / move detail (Phase 1.7): account ledger rows drill into the full Tryton move.
  const financeMoveMatch = /^\/v1\/admin\/finance\/moves\/(\d+)$/.exec(url.pathname);
  if (financeMoveMatch && req.method === "GET") {
    const operator = await requireAnyRole(req, ["super_admin", "finance_operator"]);
    if ("response" in operator) return operator.response;
    const moveId = Number(financeMoveMatch[1]);
    const companyName = url.searchParams.get("company")?.trim() || "BazarBee India";
    try {
      const client = trytonCompanies.clientFor(companyName);
      const companyId = await resolveTrytonCompanyId(client, companyName);
      if (!companyId) {
        return problem(404, "company-not-found", `Unknown Tryton company: ${companyName}`);
      }
      await client.clearRuleCache().catch(() => undefined);
      client.setContext({ company: companyId, companies: [companyId] });
      let move: Record<string, unknown>;
      try {
        const [row] = await client.read("account.move", [moveId], [
          "id",
          "number",
          "date",
          "journal",
          "description",
          "bazarbee_reference",
          "state",
        ]);
        if (!row) return problem(404, "move-not-found", `Unknown move: ${moveId}`);
        move = row;
      } catch (error) {
        const message = (error as Error).message;
        return problem(
          /trying to read record|not found|doesn.t exist|does not exist/i.test(message) ? 404 : 502,
          "move-read-failed",
          message,
        );
      }
      const lineIds = await client.search("account.move.line", [["move", "=", moveId]], 500);
      const rows = lineIds.length
        ? await client.read("account.move.line", lineIds, [
            "id",
            "account",
            "party",
            "debit",
            "credit",
            "description",
          ])
        : [];
      const accountIds = [
        ...new Set(
          rows.map((row) => trytonRefId(row.account)).filter((id): id is number => id !== null),
        ),
      ];
      const partyIds = [
        ...new Set(
          rows.map((row) => trytonRefId(row.party)).filter((id): id is number => id !== null),
        ),
      ];
      const journalId = trytonRefId(move.journal);
      const journalIds = journalId !== null ? [journalId] : [];
      const accounts = accountIds.length
        ? await client.read("account.account", accountIds, ["id", "code", "name"])
        : [];
      const parties = partyIds.length
        ? await client.read("party.party", partyIds, ["id", "code", "name"])
        : [];
      const journals = journalIds.length
        ? await client.read("account.journal", journalIds, ["id", "code", "name"])
        : [];
      const accountById = new Map(accounts.map((row) => [Number(row.id), row]));
      const partyById = new Map(parties.map((row) => [Number(row.id), row]));
      const journal = journals[0];
      const voucherLines: VoucherLineInput[] = rows.map((row) => {
        const account = accountById.get(trytonRefId(row.account) ?? -1);
        const party = partyById.get(trytonRefId(row.party) ?? -1);
        return {
          lineId: Number(row.id),
          accountCode: typeof account?.code === "string" ? account.code : "",
          accountName: typeof account?.name === "string" ? account.name : "",
          partyCode: typeof party?.code === "string" ? party.code : null,
          partyName: typeof party?.name === "string" ? party.name : null,
          description: typeof row.description === "string" ? row.description : null,
          debitMinor: parseTrytonMinor(row.debit),
          creditMinor: parseTrytonMinor(row.credit),
        };
      });
      const voucher = buildVoucherDetail({
        moveId: Number(move.id),
        number: typeof move.number === "string" ? move.number : null,
        date: parseTrytonDate(move.date),
        state: typeof move.state === "string" ? move.state : "",
        journalCode: typeof journal?.code === "string" ? journal.code : "",
        journalName: typeof journal?.name === "string" ? journal.name : "",
        description: typeof move.description === "string" ? move.description : null,
        reference:
          typeof move.bazarbee_reference === "string" ? move.bazarbee_reference : null,
        lines: voucherLines,
      });
      return json({
        voucher,
        company: companyName,
        source: "tryton_gl",
        test_data: config.environment !== "production",
        correlation_id: cid,
      });
    } catch (error) {
      return problem(502, "voucher-detail-failed", (error as Error).message);
    }
  }

  // ---- E-invoice / e-way bill queue (Phase 1.2) ----

  if (url.pathname === "/v1/admin/finance/e-invoice/seller") {
    const operator = await requireAnyRole(req, ["super_admin", "finance_operator"]);
    if ("response" in operator) return operator.response;
    if (req.method === "GET") {
      try {
        const loaded = await loadSellerProfileForPortal();
        return json({
          seller: loaded.profile,
          source: loaded.source,
          configured: loaded.configured,
          validation_errors: loaded.errors,
          test_data: config.environment !== "production",
          correlation_id: cid,
        });
      } catch (error) {
        return problem(502, "seller-profile-read-failed", (error as Error).message);
      }
    }
    if (req.method === "POST") {
      let body: Record<string, unknown>;
      try {
        body = (await req.json()) as Record<string, unknown>;
      } catch {
        return problem(400, "invalid-request-body", "Expected a JSON body.");
      }
      const check = validateSellerProfile(body);
      if (!check.ok) {
        return problem(422, "invalid-seller-profile", check.errors.join(" "));
      }
      try {
        const saved = await einvoiceStore.setSellerProfile(
          check.value,
          operator.user.email ?? operator.user.id ?? null,
        );
        return json({
          seller: saved,
          source: "stored",
          configured: true,
          test_data: config.environment !== "production",
          correlation_id: cid,
        });
      } catch (error) {
        return problem(502, "seller-profile-save-failed", (error as Error).message);
      }
    }
  }

  if (url.pathname === "/v1/admin/finance/e-invoice/queue" && req.method === "GET") {
    const operator = await requireAnyRole(req, ["super_admin", "finance_operator"]);
    if ("response" in operator) return operator.response;
    const period = url.searchParams.get("period")?.trim() || undefined;
    if (period && !/^\d{4}-\d{2}$/.test(period)) {
      return problem(400, "invalid-period", "period must be YYYY-MM.");
    }
    const docTypeRaw = url.searchParams.get("doc_type")?.trim() || undefined;
    if (docTypeRaw && docTypeRaw !== "einvoice" && docTypeRaw !== "eway") {
      return problem(400, "invalid-doc-type", "doc_type must be einvoice or eway.");
    }
    const statuses = ["queued", "exported", "uploaded", "generated", "failed", "cancelled"];
    const statusRaw = url.searchParams.get("status")?.trim() || undefined;
    if (statusRaw && !statuses.includes(statusRaw)) {
      return problem(400, "invalid-status", `status must be one of: ${statuses.join(", ")}.`);
    }
    try {
      const items = await einvoiceStore.list({
        ...(period ? { period } : {}),
        ...(docTypeRaw ? { docType: docTypeRaw as QueueDocType } : {}),
        ...(statusRaw ? { status: statusRaw as QueueStatus } : {}),
      });
      const counts: Record<string, number> = {};
      for (const item of items) counts[item.status] = (counts[item.status] ?? 0) + 1;
      return json({
        items,
        count: items.length,
        counts,
        filters: { period: period ?? null, doc_type: docTypeRaw ?? null, status: statusRaw ?? null },
        test_data: config.environment !== "production",
        correlation_id: cid,
      });
    } catch (error) {
      return problem(502, "einvoice-queue-list-failed", (error as Error).message);
    }
  }

  if (url.pathname === "/v1/admin/finance/e-invoice/queue/sync" && req.method === "POST") {
    const operator = await requireAnyRole(req, ["super_admin", "finance_operator"]);
    if ("response" in operator) return operator.response;
    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return problem(400, "invalid-request-body", "Expected a JSON body.");
    }
    const period = typeof body.period === "string" && body.period.trim() ? body.period.trim() : currentPeriod();
    if (!/^\d{4}-\d{2}$/.test(period)) {
      return problem(400, "invalid-period", "period must be YYYY-MM.");
    }
    const docTypeRaw = body.doc_type === undefined ? "all" : String(body.doc_type).trim();
    if (docTypeRaw !== "all" && docTypeRaw !== "einvoice" && docTypeRaw !== "eway") {
      return problem(400, "invalid-doc-type", "doc_type must be einvoice, eway or all.");
    }
    const thresholdRaw =
      body.threshold_minor === undefined || body.threshold_minor === null || body.threshold_minor === ""
        ? DEFAULT_EWAY_THRESHOLD_MINOR
        : Number(body.threshold_minor);
    if (!Number.isInteger(thresholdRaw) || thresholdRaw < 0) {
      return problem(400, "invalid-threshold", "threshold_minor must be a non-negative integer (paise).");
    }
    try {
      const sellerLoaded = await loadSellerProfileForPortal();
      if (!sellerLoaded.configured) {
        return problem(
          422,
          "seller-profile-not-configured",
          `Configure the seller GSTIN/profile first: ${sellerLoaded.errors.join(" ")}`,
        );
      }
      const seller = sellerLoaded.profile;
      const loadedPack = await loadGstReturnsPack({ period, sellerState: seller.stateCode });
      const docTypes: QueueDocType[] =
        docTypeRaw === "all" ? ["einvoice", "eway"] : [docTypeRaw as QueueDocType];
      const queued: Array<Record<string, unknown>> = [];
      const skipped: Array<Record<string, unknown>> = [];
      let created = 0;
      let alreadyQueued = 0;
      const actor = operator.user.email ?? operator.user.id ?? null;
      for (const doc of loadedPack.report.documents) {
        const eligibility = evaluateDocumentEligibility(doc, { thresholdMinor: thresholdRaw });
        for (const docType of docTypes) {
          const verdict = eligibility[docType];
          if (!verdict.applicable) {
            skipped.push({ order_ref: doc.orderRef, doc_type: docType, reason: verdict.reason });
            continue;
          }
          try {
            const payload =
              docType === "einvoice"
                ? buildEinvoicePayload(doc, seller)
                : buildEwayPayload(doc, seller);
            const result = await einvoiceStore.insertQueued({
              period,
              orderRef: doc.orderRef,
              invoiceDate: doc.invoiceDate,
              docType,
              buyerGstin: doc.gstin,
              posCode: doc.placeOfSupplyCode,
              taxableMinor: doc.taxableMinor,
              taxMinor: doc.taxMinor,
              grossMinor: doc.grossMinor,
              payload,
              createdBy: actor,
            });
            if (result.created) created += 1;
            else alreadyQueued += 1;
            queued.push({
              id: result.entry.id,
              order_ref: result.entry.orderRef,
              doc_type: result.entry.docType,
              status: result.entry.status,
              created: result.created,
            });
          } catch (error) {
            skipped.push({
              order_ref: doc.orderRef,
              doc_type: docType,
              reason: (error as Error).message,
            });
          }
        }
      }
      return json({
        period,
        doc_type: docTypeRaw,
        threshold_minor: thresholdRaw,
        seller_state: seller.stateCode,
        scanned_documents: loadedPack.report.documents.length,
        created,
        already_queued: alreadyQueued,
        queued,
        skipped,
        test_data: config.environment !== "production",
        correlation_id: cid,
      });
    } catch (error) {
      return problem(502, "einvoice-queue-sync-failed", (error as Error).message);
    }
  }

  if (url.pathname === "/v1/admin/finance/e-invoice/queue/manual" && req.method === "POST") {
    const operator = await requireAnyRole(req, ["super_admin", "finance_operator"]);
    if ("response" in operator) return operator.response;
    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return problem(400, "invalid-request-body", "Expected a JSON body.");
    }
    const docTypeRaw = typeof body.doc_type === "string" ? body.doc_type.trim() : "";
    if (docTypeRaw !== "einvoice" && docTypeRaw !== "eway") {
      return problem(400, "invalid-doc-type", "doc_type must be einvoice or eway.");
    }
    const docType = docTypeRaw as QueueDocType;
    try {
      const sellerLoaded = await loadSellerProfileForPortal();
      if (!sellerLoaded.configured) {
        return problem(
          422,
          "seller-profile-not-configured",
          `Configure the seller GSTIN/profile first: ${sellerLoaded.errors.join(" ")}`,
        );
      }
      const seller = sellerLoaded.profile;
      const built = buildManualGstDocument(body, seller.stateCode, {
        requireBuyerGstin: docType === "einvoice",
      });
      if (!built.ok) {
        return problem(422, "invalid-manual-invoice", built.errors.join(" "));
      }
      const doc = built.value;
      const threshold = Number(body.threshold_minor ?? DEFAULT_EWAY_THRESHOLD_MINOR);
      const eligibility = evaluateDocumentEligibility(doc, {
        thresholdMinor:
          Number.isInteger(threshold) && threshold >= 0 ? threshold : DEFAULT_EWAY_THRESHOLD_MINOR,
      });
      if (!eligibility[docType].applicable) {
        return problem(422, "document-not-eligible", eligibility[docType].reason);
      }
      const payload =
        docType === "einvoice"
          ? buildEinvoicePayload(doc, seller)
          : buildEwayPayload(doc, seller);
      const result = await einvoiceStore.insertQueued({
        period: doc.invoiceDate.slice(0, 7),
        orderRef: doc.orderRef,
        invoiceDate: doc.invoiceDate,
        docType,
        buyerGstin: doc.gstin,
        posCode: doc.placeOfSupplyCode,
        taxableMinor: doc.taxableMinor,
        taxMinor: doc.taxMinor,
        grossMinor: doc.grossMinor,
        payload,
        createdBy: operator.user.email ?? operator.user.id ?? null,
      });
      return json(
        {
          entry: result.entry,
          created: result.created,
          test_data: config.environment !== "production",
          correlation_id: cid,
        },
        result.created ? 201 : 200,
      );
    } catch (error) {
      return problem(422, "einvoice-payload-failed", (error as Error).message);
    }
  }

  if (url.pathname === "/v1/admin/finance/e-invoice/queue/export" && req.method === "GET") {
    const operator = await requireAnyRole(req, ["super_admin", "finance_operator"]);
    if ("response" in operator) return operator.response;
    const period = url.searchParams.get("period")?.trim() || undefined;
    if (period && !/^\d{4}-\d{2}$/.test(period)) {
      return problem(400, "invalid-period", "period must be YYYY-MM.");
    }
    const docTypeRaw = url.searchParams.get("doc_type")?.trim() || undefined;
    if (docTypeRaw && docTypeRaw !== "einvoice" && docTypeRaw !== "eway") {
      return problem(400, "invalid-doc-type", "doc_type must be einvoice or eway.");
    }
    const statuses = ["queued", "exported", "uploaded", "generated", "failed", "cancelled"];
    const statusRaw = url.searchParams.get("status")?.trim() || "queued";
    if (statusRaw !== "all" && !statuses.includes(statusRaw)) {
      return problem(400, "invalid-status", `status must be one of: ${statuses.join(", ")}, all.`);
    }
    const format = (url.searchParams.get("format") ?? "json").trim().toLowerCase();
    if (format !== "json" && format !== "csv") {
      return problem(400, "invalid-format", "format must be json or csv.");
    }
    try {
      const items = await einvoiceStore.list({
        ...(period ? { period } : {}),
        ...(docTypeRaw ? { docType: docTypeRaw as QueueDocType } : {}),
        ...(statusRaw === "all" ? {} : { status: statusRaw as QueueStatus }),
      });
      const label = period ?? "all";
      if (format === "csv") {
        const header = [
          "id",
          "period",
          "order_ref",
          "invoice_date",
          "doc_type",
          "status",
          "buyer_gstin",
          "pos_code",
          "taxable_inr",
          "tax_inr",
          "gross_inr",
          "portal_reference",
          "ack_number",
          "error",
        ];
        const quote = (value: string | number) => {
          const textValue = String(value);
          return /[",\r\n]/.test(textValue) ? `"${textValue.replace(/"/g, '""')}"` : textValue;
        };
        const rows = [
          header.join(","),
          ...items.map((entry) =>
            [
              entry.id,
              entry.period,
              entry.orderRef,
              entry.invoiceDate,
              entry.docType,
              entry.status,
              entry.buyerGstin ?? "",
              entry.posCode,
              (entry.taxableMinor / 100).toFixed(2),
              (entry.taxMinor / 100).toFixed(2),
              (entry.grossMinor / 100).toFixed(2),
              entry.portalReference ?? "",
              entry.ackNumber ?? "",
              entry.error ?? "",
            ]
              .map(quote)
              .join(","),
          ),
        ];
        return attachment({
          body: new TextEncoder().encode(rows.join("\n") + "\n"),
          contentType: "text/csv; charset=utf-8",
          filename: `einvoice-queue-${label}.csv`,
        });
      }
      const exportBody = {
        period: period ?? null,
        exported_at: new Date().toISOString(),
        count: items.length,
        entries: items.map((entry) => ({
          id: entry.id,
          doc_type: entry.docType,
          order_ref: entry.orderRef,
          invoice_date: entry.invoiceDate,
          status: entry.status,
          payload: entry.payload,
        })),
      };
      return attachment({
        body: new TextEncoder().encode(JSON.stringify(exportBody, null, 2)),
        contentType: "application/json; charset=utf-8",
        filename: `einvoice-queue-${label}.json`,
      });
    } catch (error) {
      return problem(502, "einvoice-queue-export-failed", (error as Error).message);
    }
  }

  const einvoicePayloadMatch = /^\/v1\/admin\/finance\/e-invoice\/queue\/(eiq_[A-Za-z0-9-]+)\/payload$/.exec(
    url.pathname,
  );
  if (einvoicePayloadMatch && req.method === "GET") {
    const operator = await requireAnyRole(req, ["super_admin", "finance_operator"]);
    if ("response" in operator) return operator.response;
    try {
      const entry = await einvoiceStore.get(einvoicePayloadMatch[1]);
      if (!entry) return problem(404, "queue-entry-not-found", "Queue entry not found.");
      return attachment({
        body: new TextEncoder().encode(JSON.stringify(entry.payload, null, 2)),
        contentType: "application/json; charset=utf-8",
        filename: `${entry.docType}-${safeFilenamePart(entry.orderRef)}.json`,
      });
    } catch (error) {
      return problem(502, "einvoice-payload-read-failed", (error as Error).message);
    }
  }

  const einvoiceStatusMatch = /^\/v1\/admin\/finance\/e-invoice\/queue\/(eiq_[A-Za-z0-9-]+)\/status$/.exec(
    url.pathname,
  );
  if (einvoiceStatusMatch && req.method === "POST") {
    const operator = await requireAnyRole(req, ["super_admin", "finance_operator"]);
    if ("response" in operator) return operator.response;
    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return problem(400, "invalid-request-body", "Expected a JSON body.");
    }
    try {
      const entry = await einvoiceStore.get(einvoiceStatusMatch[1]);
      if (!entry) return problem(404, "queue-entry-not-found", "Queue entry not found.");
      const applied = applyQueueAction(entry.status, body);
      if (!applied.ok) {
        return problem(422, "invalid-status-transition", applied.errors.join(" "));
      }
      const updated = await einvoiceStore.updateStatus(
        entry.id,
        applied.value,
        operator.user.email ?? operator.user.id ?? null,
      );
      return json({
        entry: updated,
        test_data: config.environment !== "production",
        correlation_id: cid,
      });
    } catch (error) {
      return problem(502, "einvoice-status-update-failed", (error as Error).message);
    }
  }

  const einvoiceEntryMatch = /^\/v1\/admin\/finance\/e-invoice\/queue\/(eiq_[A-Za-z0-9-]+)$/.exec(
    url.pathname,
  );
  if (einvoiceEntryMatch && req.method === "GET") {
    const operator = await requireAnyRole(req, ["super_admin", "finance_operator"]);
    if ("response" in operator) return operator.response;
    try {
      const entry = await einvoiceStore.get(einvoiceEntryMatch[1]);
      if (!entry) return problem(404, "queue-entry-not-found", "Queue entry not found.");
      return json({
        entry,
        test_data: config.environment !== "production",
        correlation_id: cid,
      });
    } catch (error) {
      return problem(502, "einvoice-entry-read-failed", (error as Error).message);
    }
  }

  // Party statement (Phase 1.3): posted AR/AP movements for one party with opening/running balance.
  if (url.pathname === "/v1/admin/finance/reports/party-statement" && req.method === "GET") {
    const operator = await requireAnyRole(req, ["super_admin", "finance_operator"]);
    if ("response" in operator) return operator.response;
    const partyCode = (url.searchParams.get("party") ?? "").trim();
    if (!/^[A-Za-z0-9._/-]{2,60}$/.test(partyCode)) {
      return problem(400, "invalid-party", "party must be a Tryton party code (for example SUP-001).");
    }
    const companyName = url.searchParams.get("company")?.trim() || "BazarBee Trading";
    const periodParam = (url.searchParams.get("period") ?? "").trim();
    let from = (url.searchParams.get("from") ?? "").trim();
    let to = (url.searchParams.get("to") ?? "").trim();
    if (periodParam) {
      if (!/^\d{4}-\d{2}$/.test(periodParam)) {
        return problem(400, "invalid-period", "period must be YYYY-MM.");
      }
      from = from || `${periodParam}-01`;
      to = to || lastDayOfPeriod(periodParam);
    } else if (!from && !to) {
      const period = currentPeriod();
      from = `${period}-01`;
      to = lastDayOfPeriod(period);
    } else {
      from = from || `${currentPeriod()}-01`;
      to = to || lastDayOfPeriod(from.slice(0, 7));
    }
    const datePattern = /^\d{4}-\d{2}-\d{2}$/;
    if (!datePattern.test(from) || !datePattern.test(to)) {
      return problem(400, "invalid-date-range", "from and to must be YYYY-MM-DD dates.");
    }
    if (from > to) {
      return problem(400, "invalid-date-range", "from must be on or before to.");
    }
    try {
      const client = trytonCompanies.clientFor(companyName);
      const companyId = await resolveTrytonCompanyId(client, companyName);
      if (!companyId) {
        return problem(404, "company-not-found", `Unknown Tryton company: ${companyName}`);
      }
      await client.clearRuleCache().catch(() => undefined);
      client.setContext({ company: companyId, companies: [companyId] });
      const partyIds = await client.search("party.party", [["code", "=", partyCode]], 1);
      if (!partyIds.length) {
        return problem(404, "party-not-found", `Unknown party code: ${partyCode}`);
      }
      const [partyRow] = await client.read("party.party", [partyIds[0]], ["code", "name"]);
      const controlAccounts = await loadPartyControlAccounts(client, companyId);
      const controlIds = [...controlAccounts.keys()];
      const lineIds = controlIds.length
        ? await client.search(
            "account.move.line",
            [
              ["party", "=", partyIds[0]],
              ["move_state", "=", "posted"],
              ["account", "in", controlIds],
            ],
            5000,
          )
        : [];
      const lines: PartyStatementLineInput[] = [];
      let openingMinor = 0;
      if (lineIds.length) {
        const rows = await client.read("account.move.line", lineIds, [
          "id",
          "move",
          "account",
          "debit",
          "credit",
          "description",
          "maturity_date",
        ]);
        const moveIds = [
          ...new Set(rows.map((row) => trytonRefId(row.move)).filter((id): id is number => id !== null)),
        ];
        const accountIds = [
          ...new Set(rows.map((row) => trytonRefId(row.account)).filter((id): id is number => id !== null)),
        ];
        const moves = moveIds.length
          ? await client.read("account.move", moveIds, [
              "id",
              "number",
              "date",
              "journal",
              "description",
              "bazarbee_reference",
              "state",
            ])
          : [];
        const accounts = accountIds.length
          ? await client.read("account.account", accountIds, ["id", "code", "name"])
          : [];
        const journalIds = [
          ...new Set(moves.map((row) => trytonRefId(row.journal)).filter((id): id is number => id !== null)),
        ];
        const journals = journalIds.length
          ? await client.read("account.journal", journalIds, ["id", "code", "name"])
          : [];
        const moveById = new Map(moves.map((row) => [Number(row.id), row]));
        const accountById = new Map(accounts.map((row) => [Number(row.id), row]));
        const journalById = new Map(journals.map((row) => [Number(row.id), row]));
        for (const row of rows) {
          const accountId = trytonRefId(row.account) ?? -1;
          if (!controlAccounts.has(accountId)) continue;
          const move = moveById.get(trytonRefId(row.move) ?? -1);
          if (!move || String(move.state ?? "") !== "posted") continue;
          const date = parseTrytonDate(move.date);
          if (!date) continue;
          const debitMinor = parseTrytonMinor(row.debit);
          const creditMinor = parseTrytonMinor(row.credit);
          if (date < from) {
            openingMinor += debitMinor - creditMinor;
            continue;
          }
          if (date > to) continue;
          const account = accountById.get(accountId);
          const journal = journalById.get(trytonRefId(move.journal) ?? -1);
          const reference =
            typeof move.bazarbee_reference === "string" ? move.bazarbee_reference : null;
          lines.push({
            lineId: Number(row.id),
            moveId: Number(move.id),
            moveNumber: typeof move.number === "string" ? move.number : null,
            date,
            journalCode: typeof journal?.code === "string" ? journal.code : "",
            journalName: typeof journal?.name === "string" ? journal.name : "",
            accountCode: typeof account?.code === "string" ? account.code : "",
            accountName: typeof account?.name === "string" ? account.name : "",
            documentType: classifyReference(reference),
            reference,
            description:
              typeof row.description === "string"
                ? row.description
                : typeof move.description === "string"
                  ? move.description
                  : null,
            debitMinor,
            creditMinor,
            maturityDate: parseTrytonDate(row.maturity_date) || null,
          });
        }
      }
      const statement = buildPartyStatement({
        party: {
          code: typeof partyRow?.code === "string" ? partyRow.code : partyCode,
          name: typeof partyRow?.name === "string" ? partyRow.name : null,
        },
        company: companyName,
        from,
        to,
        openingMinor,
        lines,
      });
      return json({
        statement,
        party: { id: partyIds[0], code: statement.party.code, name: statement.party.name },
        company: companyName,
        control_accounts: controlIds.length,
        source: "tryton_gl",
        test_data: config.environment !== "production",
        correlation_id: cid,
      });
    } catch (error) {
      return problem(502, "party-statement-failed", (error as Error).message);
    }
  }

  // Credit / debit notes (Phase 1.4): validated double-entry posted idempotently via the outbox.
  if (url.pathname === "/v1/admin/finance/credit-debit-notes" && req.method === "GET") {
    const operator = await requireAnyRole(req, ["super_admin", "finance_operator"]);
    if ("response" in operator) return operator.response;
    if (!trytonOutbox) {
      return problem(503, "tryton-posting-disabled", "Tryton posting is not enabled in this environment.");
    }
    const typeRaw = (url.searchParams.get("type") ?? "all").trim().toLowerCase();
    if (typeRaw !== "all" && typeRaw !== "credit" && typeRaw !== "debit") {
      return problem(400, "invalid-type", "type must be credit, debit or all.");
    }
    const parsedLimit = Number.parseInt(url.searchParams.get("limit") ?? "100", 10);
    const limit = Math.max(1, Math.min(Number.isFinite(parsedLimit) ? parsedLimit : 100, 200));
    try {
      const entries =
        typeRaw === "all"
          ? [
              ...(await trytonOutbox.listByReferencePrefix("CN:", limit)),
              ...(await trytonOutbox.listByReferencePrefix("DN:", limit)),
            ]
              .sort((a, b) => b.id - a.id)
              .slice(0, limit)
          : await trytonOutbox.listByReferencePrefix(typeRaw === "credit" ? "CN:" : "DN:", limit);
      return json({
        items: entries.map((entry) => ({
          ...entry,
          note_type: entry.reference.startsWith("DN:") ? "debit" : "credit",
        })),
        count: entries.length,
        test_data: config.environment !== "production",
        correlation_id: cid,
      });
    } catch (error) {
      return problem(502, "credit-debit-notes-list-failed", (error as Error).message);
    }
  }

  if (url.pathname === "/v1/admin/finance/credit-debit-notes" && req.method === "POST") {
    const operator = await requireAnyRole(req, ["super_admin", "finance_operator"]);
    if ("response" in operator) return operator.response;
    if (!trytonOutbox) {
      return problem(503, "tryton-posting-disabled", "Tryton posting is not enabled in this environment.");
    }
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return problem(400, "invalid-request-body", "Expected a JSON body.");
    }
    const built = buildCreditDebitNotePosting(body);
    if (!built.ok) {
      return problem(422, "invalid-credit-debit-note", built.errors.join(" "));
    }
    try {
      const existing = await trytonOutbox.get(built.posting.reference);
      if (existing) {
        return json({
          note: built.note,
          entry: existing,
          duplicate: true,
          posted: existing.status === "posted",
          test_data: config.environment !== "production",
          correlation_id: cid,
        });
      }
      await trytonOutbox.enqueue(built.posting);
      await trytonOutbox.postPending(500);
      const entry = await trytonOutbox.get(built.posting.reference);
      if (entry?.status === "posted") {
        return json(
          {
            note: built.note,
            entry,
            posted: true,
            test_data: config.environment !== "production",
            correlation_id: cid,
          },
          201,
        );
      }
      return json(
        {
          note: built.note,
          entry,
          posted: false,
          error:
            entry?.lastError ??
            "The note was queued in the outbox but has not been posted yet. Retry from the outbox monitor.",
          test_data: config.environment !== "production",
          correlation_id: cid,
        },
        502,
      );
    } catch (error) {
      return problem(502, "credit-debit-note-posting-failed", (error as Error).message);
    }
  }

  // ---- Vendor payment scheduling, advances, partial payments and payment runs (Phase 3.5) ----

  if (url.pathname === "/v1/admin/finance/vendor-payments/bills" && req.method === "GET") {
    const operator = await requireAnyRole(req, ["super_admin", "finance_operator"]);
    if ("response" in operator) return operator.response;
    const supplierCode = url.searchParams.get("supplier_code")?.trim() || undefined;
    const asOfRaw = url.searchParams.get("as_of")?.trim() || undefined;
    if (asOfRaw && !validIsoDate(asOfRaw)) {
      return problem(400, "invalid-as-of", "as_of must be a YYYY-MM-DD date.");
    }
    const includePaid = ["1", "true", "yes"].includes(
      (url.searchParams.get("include_paid") ?? "").trim().toLowerCase(),
    );
    try {
      const loaded = await loadVendorSchedule({ supplierCode, includePaid, asOf: asOfRaw });
      return json({
        as_of: loaded.asOf,
        board: loaded.board,
        test_data: config.environment !== "production",
        correlation_id: cid,
      });
    } catch (error) {
      return problem(502, "vendor-bills-failed", (error as Error).message);
    }
  }

  const vpScheduleMatch = /^\/v1\/admin\/finance\/vendor-payments\/bills\/(\d+)\/schedule$/.exec(
    url.pathname,
  );
  if (vpScheduleMatch && (req.method === "PUT" || req.method === "POST")) {
    const operator = await requireAnyRole(req, ["super_admin", "finance_operator"]);
    if ("response" in operator) return operator.response;
    const invoiceId = Number(vpScheduleMatch[1]);
    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return problem(400, "invalid-request-body", "Expected a JSON body.");
    }
    let dueDate: string | null = null;
    if (body.due_date !== undefined && body.due_date !== null && body.due_date !== "") {
      dueDate = validIsoDate(body.due_date);
      if (!dueDate) return problem(422, "invalid-due-date", "due_date must be a valid YYYY-MM-DD date.");
    }
    let creditDays: number | null = null;
    if (body.credit_days !== undefined && body.credit_days !== null && body.credit_days !== "") {
      const value = Number(body.credit_days);
      if (!Number.isInteger(value) || value < 0 || value > 365) {
        return problem(422, "invalid-credit-days", "credit_days must be an integer between 0 and 365.");
      }
      creditDays = value;
    }
    if (!dueDate && creditDays === null) {
      return problem(422, "schedule-invalid", "Provide due_date and/or credit_days.");
    }
    const notesRaw = typeof body.notes === "string" ? body.notes.trim() : "";
    if (notesRaw.length > 300) {
      return problem(422, "schedule-invalid", "notes must be at most 300 characters.");
    }
    try {
      const bill = await tradingErp.getSupplierBill(invoiceId);
      const schedule = await vendorPaymentStore.upsertBillSchedule({
        invoiceId,
        dueDate: dueDate ?? null,
        creditDays: creditDays ?? null,
        notes: notesRaw || null,
        updatedBy: operator.user.email ?? operator.user.id ?? null,
      });
      return json({
        schedule,
        bill,
        test_data: config.environment !== "production",
        correlation_id: cid,
      });
    } catch (error) {
      const message = (error as Error).message;
      return problem(/not found|trying to read record/i.test(message) ? 404 : 502, "bill-schedule-failed", message);
    }
  }

  if (url.pathname === "/v1/admin/finance/vendor-payments/runs") {
    const operator = await requireAnyRole(req, ["super_admin", "finance_operator"]);
    if ("response" in operator) return operator.response;
    if (req.method === "GET") {
      try {
        const items = await vendorPaymentStore.listRuns(100);
        return json({
          items,
          count: items.length,
          test_data: config.environment !== "production",
          correlation_id: cid,
        });
      } catch (error) {
        return problem(502, "payment-runs-list-failed", (error as Error).message);
      }
    }
    if (req.method === "POST") {
      let body: unknown = {};
      const rawBody = await req.text().catch(() => "");
      if (rawBody.trim()) {
        try {
          body = JSON.parse(rawBody);
        } catch {
          return problem(400, "invalid-request-body", "Expected a JSON body.");
        }
      }
      const validated = validatePaymentRunInput(body, { asOf: indiaDate() });
      if (!validated.ok) return problem(422, "payment-run-invalid", validated.errors.join(" "));
      const request = validated.value;
      try {
        const loaded = await loadVendorSchedule({ asOf: request.asOf });
        const plan = planPaymentRun(request, loaded.board.rows);
        if (!plan.items.length) {
          return json(
            {
              error: "no-bills-due",
              message: "No bills are due for the selected filters.",
              plan,
              test_data: config.environment !== "production",
              correlation_id: cid,
            },
            422,
          );
        }
        const { seq, number } = await vendorPaymentStore.nextRunNumber();
        const actor = operator.user.email ?? operator.user.id ?? null;
        const run = await vendorPaymentStore.insertRun({
          seq,
          number,
          asOf: request.asOf,
          request: {
            as_of: request.asOf,
            supplier_code: request.supplierCode,
            invoice_ids: request.invoiceIds,
            include_not_due: request.includeNotDue,
            max_total_minor: request.maxTotalMinor,
          },
          totals: { ...plan.totals },
          notes: request.notes,
          createdBy: actor,
        });
        const payments = [];
        for (const item of plan.items) {
          const paymentNumber = await vendorPaymentStore.nextPaymentNumber();
          const payment = await vendorPaymentStore.insertPayment({
            seq: paymentNumber.seq,
            reference: paymentNumber.reference,
            kind: "invoice_payment",
            supplierCode: item.supplierCode,
            supplierName: item.supplierName,
            invoiceId: item.invoiceId,
            invoiceNumber: item.invoiceNumber,
            purchaseId: null,
            amountMinor: item.amountMinor,
            dueDate: item.dueDate,
            paymentDate: request.asOf,
            mode: "bank_transfer",
            bankAccount: "1320",
            runId: run.id,
            notes: request.notes ?? `Payment run ${run.number}`,
            createdBy: actor,
          });
          payments.push(payment);
        }
        const updatedRun =
          (await vendorPaymentStore.updateRun(run.id, {
            totals: { ...plan.totals, paymentCount: payments.length },
          })) ?? run;
        return json(
          {
            run: updatedRun,
            payments,
            plan,
            test_data: config.environment !== "production",
            correlation_id: cid,
          },
          201,
        );
      } catch (error) {
        return problem(502, "payment-run-create-failed", (error as Error).message);
      }
    }
    return problem(405, "method-not-allowed", "Use GET or POST.");
  }

  const vpRunExecuteMatch = /^\/v1\/admin\/finance\/vendor-payments\/runs\/([A-Za-z0-9_-]+)\/execute$/.exec(
    url.pathname,
  );
  if (vpRunExecuteMatch && req.method === "POST") {
    const operator = await requireAnyRole(req, ["super_admin", "finance_operator"]);
    if ("response" in operator) return operator.response;
    try {
      const run = await vendorPaymentStore.getRun(vpRunExecuteMatch[1]);
      if (!run) return problem(404, "payment-run-not-found", "Payment run not found.");
      if (run.status === "cancelled") {
        return problem(409, "payment-run-cancelled", "Payment run is cancelled.");
      }
      const payments = await vendorPaymentStore.listPaymentsByRun(run.id);
      const pending = payments.filter(
        (payment) => payment.status === "scheduled" || payment.status === "failed",
      );
      if (!pending.length) {
        return json({
          run,
          payments,
          processed: 0,
          paid: 0,
          failed: [],
          message: "No scheduled or failed payments in this run.",
          test_data: config.environment !== "production",
          correlation_id: cid,
        });
      }
      let paidCount = 0;
      const failed: Array<{ id: string; reference: string; error: string | null }> = [];
      for (const payment of pending) {
        const outcome = await executeVendorPaymentRecord(payment);
        if (outcome.error) {
          failed.push({
            id: outcome.payment.id,
            reference: outcome.payment.reference,
            error: outcome.error,
          });
        } else {
          paidCount += 1;
        }
      }
      const refreshed = await vendorPaymentStore.listPaymentsByRun(run.id);
      const updatedRun =
        (await vendorPaymentStore.updateRun(run.id, {
          status: failed.length ? "partial" : "executed",
          executedAt: new Date().toISOString(),
          executedBy: operator.user.email ?? operator.user.id ?? null,
          totals: {
            ...run.totals,
            executedPayments: paidCount,
            failedPayments: failed.length,
          },
        })) ?? run;
      return json({
        run: updatedRun,
        payments: refreshed,
        processed: pending.length,
        paid: paidCount,
        failed,
        test_data: config.environment !== "production",
        correlation_id: cid,
      });
    } catch (error) {
      return problem(502, "payment-run-execute-failed", (error as Error).message);
    }
  }

  const vpRunDetailMatch = /^\/v1\/admin\/finance\/vendor-payments\/runs\/([A-Za-z0-9_-]+)$/.exec(
    url.pathname,
  );
  if (vpRunDetailMatch && req.method === "GET") {
    const operator = await requireAnyRole(req, ["super_admin", "finance_operator"]);
    if ("response" in operator) return operator.response;
    try {
      const run = await vendorPaymentStore.getRun(vpRunDetailMatch[1]);
      if (!run) return problem(404, "payment-run-not-found", "Payment run not found.");
      const payments = await vendorPaymentStore.listPaymentsByRun(run.id);
      return json({
        run,
        payments,
        test_data: config.environment !== "production",
        correlation_id: cid,
      });
    } catch (error) {
      return problem(502, "payment-run-read-failed", (error as Error).message);
    }
  }

  const vpAdvanceApplyMatch = /^\/v1\/admin\/finance\/vendor-payments\/advances\/([A-Za-z0-9_-]+)\/apply$/.exec(
    url.pathname,
  );
  if (vpAdvanceApplyMatch && req.method === "POST") {
    const operator = await requireAnyRole(req, ["super_admin", "finance_operator"]);
    if ("response" in operator) return operator.response;
    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return problem(400, "invalid-request-body", "Expected a JSON body.");
    }
    const invoiceId = Number(body.invoice_id);
    if (!Number.isInteger(invoiceId) || invoiceId <= 0) {
      return problem(400, "invoice-id-required", "invoice_id must be a positive integer.");
    }
    const dateRaw = typeof body.date === "string" && body.date.trim() ? body.date.trim() : indiaDate();
    const date = validIsoDate(dateRaw);
    if (!date) return problem(422, "invalid-date", "date must be a valid YYYY-MM-DD date.");
    try {
      const advance = await vendorPaymentStore.getPayment(vpAdvanceApplyMatch[1]);
      if (!advance) return problem(404, "payment-not-found", "Payment not found.");
      let bill;
      try {
        bill = await tradingErp.getSupplierBill(invoiceId);
      } catch (error) {
        const message = (error as Error).message;
        return problem(/not found|trying to read record/i.test(message) ? 404 : 502, "bill-not-found", message);
      }
      const check = validateAdvanceApplication({
        advanceStatus: advance.status,
        advanceKind: advance.kind,
        advanceAppliedInvoiceId: advance.appliedInvoiceId,
        advanceAmountMinor: advance.amountMinor,
        advanceSupplierCode: advance.supplierCode,
        invoiceSupplierCode: bill.supplierCode,
        invoiceAmountToPayMinor: bill.amountToPayMinor,
        invoiceId,
      });
      if (!check.ok) return problem(422, "advance-apply-invalid", check.errors.join(" "));
      if (!advance.payableLineId) {
        return problem(422, "advance-not-posted", "Advance has no posted Tryton payment line.");
      }
      let application;
      try {
        application = await tradingErp.applySupplierAdvanceToInvoice({
          payableLineId: advance.payableLineId,
          invoiceId,
          date,
        });
      } catch (error) {
        return problem(502, "advance-apply-failed", (error as Error).message);
      }
      const updated =
        (await vendorPaymentStore.updatePayment(advance.id, {
          appliedInvoiceId: invoiceId,
          appliedAt: new Date().toISOString(),
          error: null,
        })) ?? advance;
      return json({
        advance: updated,
        application,
        test_data: config.environment !== "production",
        correlation_id: cid,
      });
    } catch (error) {
      return problem(502, "advance-apply-failed", (error as Error).message);
    }
  }

  if (url.pathname === "/v1/admin/finance/vendor-payments") {
    const operator = await requireAnyRole(req, ["super_admin", "finance_operator"]);
    if ("response" in operator) return operator.response;
    if (req.method === "GET") {
      const statusRaw = (url.searchParams.get("status") ?? "").trim();
      if (statusRaw && !["scheduled", "paid", "failed", "cancelled"].includes(statusRaw)) {
        return problem(400, "invalid-status", "status must be scheduled, paid, failed or cancelled.");
      }
      const kindRaw = (url.searchParams.get("kind") ?? "").trim();
      if (kindRaw && kindRaw !== "invoice_payment" && kindRaw !== "advance") {
        return problem(400, "invalid-kind", "kind must be invoice_payment or advance.");
      }
      const parsedLimit = Number.parseInt(url.searchParams.get("limit") ?? "100", 10);
      const limit = Math.max(1, Math.min(Number.isFinite(parsedLimit) ? parsedLimit : 100, 500));
      const supplierCode = url.searchParams.get("supplier_code")?.trim() || undefined;
      const runId = url.searchParams.get("run_id")?.trim() || undefined;
      const invoiceRaw = url.searchParams.get("invoice_id")?.trim() || "";
      let invoiceId: number | undefined;
      if (invoiceRaw) {
        const parsed = Number(invoiceRaw);
        if (!Number.isInteger(parsed) || parsed <= 0) {
          return problem(400, "invalid-invoice-id", "invoice_id must be a positive integer.");
        }
        invoiceId = parsed;
      }
      try {
        const items = await vendorPaymentStore.listPayments({
          ...(statusRaw ? { status: statusRaw as "scheduled" | "paid" | "failed" | "cancelled" } : {}),
          ...(kindRaw ? { kind: kindRaw as "invoice_payment" | "advance" } : {}),
          ...(supplierCode ? { supplierCode } : {}),
          ...(invoiceId !== undefined ? { invoiceId } : {}),
          ...(runId ? { runId } : {}),
          limit,
        });
        return json({
          items,
          count: items.length,
          test_data: config.environment !== "production",
          correlation_id: cid,
        });
      } catch (error) {
        return problem(502, "vendor-payments-list-failed", (error as Error).message);
      }
    }
    if (req.method === "POST") {
      let body: unknown;
      try {
        body = await req.json();
      } catch {
        return problem(400, "invalid-request-body", "Expected a JSON body.");
      }
      const built = validateVendorPaymentInput(body, { asOf: indiaDate() });
      if (!built.ok) return problem(422, "vendor-payment-invalid", built.errors.join(" "));
      const request = built.value;
      try {
        let kind: "invoice_payment" | "advance" = request.invoiceId !== null ? "invoice_payment" : "advance";
        let supplierName: string | null = null;
        let invoiceNumber: string | null = null;
        let purchaseId = request.purchaseId;
        let dueDate: string | null = request.paymentDate;
        if (request.invoiceId !== null) {
          let bill;
          try {
            bill = await tradingErp.getSupplierBill(request.invoiceId);
          } catch (error) {
            const message = (error as Error).message;
            return problem(/not found|trying to read record/i.test(message) ? 404 : 502, "bill-not-found", message);
          }
          const scheduledMap = await vendorPaymentStore.scheduledMinorByInvoice([request.invoiceId]);
          const check = validatePaymentAgainstBill(request.amountMinor, request.supplierCode, {
            invoiceId: bill.invoiceId,
            invoiceNumber: bill.number,
            supplierCode: bill.supplierCode,
            amountToPayMinor: bill.amountToPayMinor,
            scheduledMinor: scheduledMap.get(request.invoiceId) ?? 0,
          });
          if (!check.ok) return problem(422, "vendor-payment-invalid", check.errors.join(" "));
          supplierName = bill.supplierName;
          invoiceNumber = bill.number;
          purchaseId = request.purchaseId ?? bill.purchaseIds[0] ?? null;
          const override = await vendorPaymentStore.getBillSchedule(request.invoiceId);
          const due = resolveDueDate({
            invoiceDate: bill.invoiceDate || request.paymentDate,
            trytonDueDate: bill.paymentTermDate,
            overrideDueDate: override?.dueDate ?? null,
            creditDays: override?.creditDays ?? null,
          });
          dueDate = due.ok ? due.value.dueDate : bill.invoiceDate || request.paymentDate;
        } else {
          kind = "advance";
        }
        const actor = operator.user.email ?? operator.user.id ?? null;
        const { seq, reference } = await vendorPaymentStore.nextPaymentNumber();
        const payment = await vendorPaymentStore.insertPayment({
          seq,
          reference,
          kind,
          supplierCode: request.supplierCode,
          supplierName,
          invoiceId: request.invoiceId,
          invoiceNumber,
          purchaseId,
          amountMinor: request.amountMinor,
          dueDate,
          paymentDate: request.paymentDate,
          mode: request.mode,
          bankAccount: request.bankAccount,
          runId: null,
          notes: request.notes,
          createdBy: actor,
        });
        if (request.payNow) {
          const outcome = await executeVendorPaymentRecord(payment);
          if (outcome.error) {
            return json(
              {
                error: "payment-failed",
                detail: outcome.error,
                message: outcome.error,
                payment: outcome.payment,
                posted: false,
                test_data: config.environment !== "production",
                correlation_id: cid,
              },
              502,
            );
          }
          return json(
            {
              payment: outcome.payment,
              result: outcome.result,
              posted: true,
              test_data: config.environment !== "production",
              correlation_id: cid,
            },
            201,
          );
        }
        return json(
          {
            payment,
            test_data: config.environment !== "production",
            correlation_id: cid,
          },
          201,
        );
      } catch (error) {
        return problem(502, "vendor-payment-create-failed", (error as Error).message);
      }
    }
    return problem(405, "method-not-allowed", "Use GET or POST.");
  }

  const vpPayMatch = /^\/v1\/admin\/finance\/vendor-payments\/([A-Za-z0-9_-]+)\/pay$/.exec(
    url.pathname,
  );
  if (vpPayMatch && req.method === "POST") {
    const operator = await requireAnyRole(req, ["super_admin", "finance_operator"]);
    if ("response" in operator) return operator.response;
    try {
      const payment = await vendorPaymentStore.getPayment(vpPayMatch[1]);
      if (!payment) return problem(404, "payment-not-found", "Payment not found.");
      if (payment.status === "paid") {
        return json(
          {
            error: "payment-already-paid",
            message: "Payment is already paid.",
            detail: "Payment is already paid.",
            payment,
            test_data: config.environment !== "production",
            correlation_id: cid,
          },
          409,
        );
      }
      if (payment.status === "cancelled") {
        return problem(409, "payment-cancelled", "Cancelled payments cannot be paid.");
      }
      const outcome = await executeVendorPaymentRecord(payment);
      if (outcome.error) {
        return json(
          {
            error: "payment-failed",
            detail: outcome.error,
            message: outcome.error,
            payment: outcome.payment,
            posted: false,
            test_data: config.environment !== "production",
            correlation_id: cid,
          },
          502,
        );
      }
      return json({
        payment: outcome.payment,
        result: outcome.result,
        posted: true,
        test_data: config.environment !== "production",
        correlation_id: cid,
      });
    } catch (error) {
      return problem(502, "vendor-payment-pay-failed", (error as Error).message);
    }
  }

  const vpCancelMatch = /^\/v1\/admin\/finance\/vendor-payments\/([A-Za-z0-9_-]+)\/cancel$/.exec(
    url.pathname,
  );
  if (vpCancelMatch && req.method === "POST") {
    const operator = await requireAnyRole(req, ["super_admin", "finance_operator"]);
    if ("response" in operator) return operator.response;
    try {
      const payment = await vendorPaymentStore.getPayment(vpCancelMatch[1]);
      if (!payment) return problem(404, "payment-not-found", "Payment not found.");
      if (payment.status !== "scheduled" && payment.status !== "failed") {
        return problem(409, "payment-not-cancellable", `Payment is ${payment.status} and cannot be cancelled.`);
      }
      const updated = await vendorPaymentStore.updatePayment(payment.id, {
        status: "cancelled",
        error: null,
      });
      return json({
        payment: updated,
        test_data: config.environment !== "production",
        correlation_id: cid,
      });
    } catch (error) {
      return problem(502, "vendor-payment-cancel-failed", (error as Error).message);
    }
  }

  const vpDetailMatch = /^\/v1\/admin\/finance\/vendor-payments\/([A-Za-z0-9_-]+)$/.exec(
    url.pathname,
  );
  if (vpDetailMatch && req.method === "GET") {
    const operator = await requireAnyRole(req, ["super_admin", "finance_operator"]);
    if ("response" in operator) return operator.response;
    try {
      const payment = await vendorPaymentStore.getPayment(vpDetailMatch[1]);
      if (!payment) return problem(404, "payment-not-found", "Payment not found.");
      return json({
        payment,
        test_data: config.environment !== "production",
        correlation_id: cid,
      });
    } catch (error) {
      return problem(502, "vendor-payment-read-failed", (error as Error).message);
    }
  }

  // Purchase register (Phase 3.6): bill-wise register with PO/GRN references and monthly totals.
  if (url.pathname === "/v1/admin/finance/reports/purchase-register" && req.method === "GET") {
    const operator = await requireAnyRole(req, [
      "marketplace_operator",
      "erp_operator",
      "finance_operator",
      "super_admin",
    ]);
    if ("response" in operator) return operator.response;
    const fromRaw = url.searchParams.get("from")?.trim() || "";
    const toRaw = url.searchParams.get("to")?.trim() || "";
    if (fromRaw && !validIsoDate(fromRaw)) {
      return problem(400, "invalid-from", "from must be a valid YYYY-MM-DD date.");
    }
    if (toRaw && !validIsoDate(toRaw)) {
      return problem(400, "invalid-to", "to must be a valid YYYY-MM-DD date.");
    }
    if (fromRaw && toRaw && fromRaw > toRaw) {
      return problem(400, "invalid-date-range", "from must be on or before to.");
    }
    const supplierCode = url.searchParams.get("supplier_code")?.trim() || null;
    const includeDraft = ["1", "true", "yes"].includes(
      (url.searchParams.get("include_draft") ?? "").trim().toLowerCase(),
    );
    try {
      const data = await loadPurchaseAnalyticsData({
        includeDraftBills: includeDraft,
        ...(supplierCode ? { supplierCode } : {}),
      });
      const register = buildPurchaseRegister({
        bills: data.bills,
        orders: data.orders,
        grns: data.grns,
        from: fromRaw || null,
        to: toRaw || null,
        supplierCode,
        includeDraft,
      });
      return json({
        register,
        filters: {
          from: fromRaw || null,
          to: toRaw || null,
          supplier_code: supplierCode,
          include_draft: includeDraft,
        },
        test_data: config.environment !== "production",
        correlation_id: cid,
      });
    } catch (error) {
      return problem(502, "purchase-register-failed", (error as Error).message);
    }
  }

  // Vendor scorecard (Phase 3.6): delivery/rejection/payment/price-trend metrics per supplier.
  if (url.pathname === "/v1/admin/finance/reports/vendor-scorecard" && req.method === "GET") {
    const operator = await requireAnyRole(req, [
      "marketplace_operator",
      "erp_operator",
      "finance_operator",
      "super_admin",
    ]);
    if ("response" in operator) return operator.response;
    const supplierCode = url.searchParams.get("supplier_code")?.trim() || null;
    const asOfRaw = url.searchParams.get("as_of")?.trim() || indiaDate();
    if (!validIsoDate(asOfRaw)) {
      return problem(400, "invalid-as-of", "as_of must be a valid YYYY-MM-DD date.");
    }
    const leadRaw = url.searchParams.get("default_lead_days")?.trim() || "0";
    const leadDays = Number(leadRaw);
    if (!Number.isInteger(leadDays) || leadDays < 0 || leadDays > 365) {
      return problem(400, "invalid-lead-days", "default_lead_days must be an integer between 0 and 365.");
    }
    try {
      const data = await loadPurchaseAnalyticsData({ includeDraftBills: false });
      const names = new Map<string, string | null>();
      for (const order of data.orders) {
        if (order.supplierCode) names.set(order.supplierCode, order.supplierName);
      }
      for (const bill of data.bills) {
        if (bill.supplierCode) names.set(bill.supplierCode, bill.supplierName);
      }
      for (const grn of data.grns) {
        if (grn.supplierCode && !names.has(grn.supplierCode)) names.set(grn.supplierCode, null);
      }
      for (const payment of data.payments) {
        if (payment.supplierCode && !names.has(payment.supplierCode)) {
          names.set(payment.supplierCode, null);
        }
      }
      let codes = [...names.keys()].filter(Boolean).sort();
      if (supplierCode) {
        codes = codes.filter((code) => code.toLowerCase() === supplierCode.toLowerCase());
        if (!codes.length) {
          return problem(404, "supplier-not-found", `No procurement data for supplier ${supplierCode}.`);
        }
      }
      const suppliers = codes.map((code) =>
        buildVendorScorecard({
          supplierCode: code,
          supplierName: names.get(code) ?? null,
          orders: data.orders,
          grns: data.grns,
          bills: data.bills,
          payments: data.payments,
          asOf: asOfRaw,
          defaultLeadDays: leadDays,
        }),
      );
      return json({
        as_of: asOfRaw,
        default_lead_days: leadDays,
        suppliers,
        count: suppliers.length,
        test_data: config.environment !== "production",
        correlation_id: cid,
      });
    } catch (error) {
      return problem(502, "vendor-scorecard-failed", (error as Error).message);
    }
  }

  // ---- Stock transfers with in-transit state (Phase 2.1) ----

  if (url.pathname === "/v1/admin/inventory/transfers") {
    const operator = await requireAnyRole(req, ["erp_operator", "super_admin"]);
    if ("response" in operator) return operator.response;
    if (req.method === "GET") {
      const statusRaw = (url.searchParams.get("status") ?? "").trim();
      if (statusRaw && !["pending", "in_transit", "received", "cancelled"].includes(statusRaw)) {
        return problem(400, "invalid-status", "status must be pending, in_transit, received or cancelled.");
      }
      const sku = url.searchParams.get("sku")?.trim() || undefined;
      const parsedLimit = Number.parseInt(url.searchParams.get("limit") ?? "100", 10);
      const limit = Math.max(1, Math.min(Number.isFinite(parsedLimit) ? parsedLimit : 100, 500));
      try {
        const items = await inventoryStore.listTransfers({
          ...(statusRaw ? { status: statusRaw as "pending" | "in_transit" | "received" | "cancelled" } : {}),
          ...(sku ? { sku } : {}),
          limit,
        });
        return json({
          items,
          count: items.length,
          test_data: config.environment !== "production",
          correlation_id: cid,
        });
      } catch (error) {
        return problem(502, "transfers-list-failed", (error as Error).message);
      }
    }
    if (req.method === "POST") {
      let body: unknown;
      try {
        body = await req.json();
      } catch {
        return problem(400, "invalid-request-body", "Expected a JSON body.");
      }
      const built = validateStockTransferInput(body);
      if (!built.ok) return problem(422, "transfer-invalid", built.errors.join(" "));
      const request = built.value;
      try {
        const locations = await tradingErp.locations();
        const locationById = new Map(locations.map((location) => [location.id, location.name]));
        const fromName = locationById.get(request.fromLocationId);
        const toName = locationById.get(request.toLocationId);
        if (!fromName) {
          return problem(422, "transfer-invalid", `Unknown storage location ${request.fromLocationId}.`);
        }
        if (!toName) {
          return problem(422, "transfer-invalid", `Unknown storage location ${request.toLocationId}.`);
        }
        const summary = await tradingErp.stockSummary(request.sku);
        if (!summary.found) {
          return problem(422, "transfer-invalid", `Unknown SKU ${request.sku}.`);
        }
        const available = summary.locations.find((location) => location.id === request.fromLocationId)?.on_hand ?? 0;
        const check = validateTransferDispatch({
          status: "pending",
          sku: request.sku,
          quantity: request.quantity,
          availableAtFrom: available,
          fromLocationName: fromName,
        });
        if (!check.ok) return problem(422, "transfer-invalid", check.errors.join(" "));
        const actor = operator.user.email ?? operator.user.id ?? null;
        const { seq, reference } = await inventoryStore.nextTransferNumber();
        const transfer = await inventoryStore.insertTransfer({
          seq,
          reference,
          sku: request.sku,
          quantity: request.quantity,
          fromLocationId: request.fromLocationId,
          fromLocationName: fromName,
          toLocationId: request.toLocationId,
          toLocationName: toName,
          transitLocationId: null,
          notes: request.notes,
          createdBy: actor,
        });
        return json(
          {
            transfer,
            test_data: config.environment !== "production",
            correlation_id: cid,
          },
          201,
        );
      } catch (error) {
        return problem(502, "transfer-create-failed", (error as Error).message);
      }
    }
    return problem(405, "method-not-allowed", "Use GET or POST.");
  }

  const transferDispatchMatch = /^\/v1\/admin\/inventory\/transfers\/([A-Za-z0-9_-]+)\/dispatch$/.exec(
    url.pathname,
  );
  if (transferDispatchMatch && req.method === "POST") {
    const operator = await requireAnyRole(req, ["erp_operator", "super_admin"]);
    if ("response" in operator) return operator.response;
    try {
      const transfer = await inventoryStore.getTransfer(transferDispatchMatch[1]);
      if (!transfer) return problem(404, "transfer-not-found", "Transfer not found.");
      if (!canDispatchTransfer(transfer.status)) {
        return problem(409, "transfer-not-dispatchable", `Transfer is ${transfer.status}; only pending transfers can be dispatched.`);
      }
      let transitId: number;
      let move;
      try {
        transitId = await tradingErp.transitLocationId();
        move = await tradingErp.transferStock({
          sku: transfer.sku,
          quantity: transfer.quantity,
          fromLocationId: transfer.fromLocationId,
          toLocationId: transitId,
          reference: `${transfer.reference}:OUT`,
        });
      } catch (error) {
        const message = (error as Error).message;
        return problem(/Insufficient stock|Unknown storage location|Unknown SKU/i.test(message) ? 422 : 502, "transfer-dispatch-failed", message);
      }
      const updated = await inventoryStore.updateTransfer(transfer.id, {
        status: "in_transit",
        transitLocationId: transitId,
        trytonOutMoveId: move.moveId,
        dispatchedAt: new Date().toISOString(),
        error: null,
      });
      return json({
        transfer: updated,
        move,
        test_data: config.environment !== "production",
        correlation_id: cid,
      });
    } catch (error) {
      return problem(502, "transfer-dispatch-failed", (error as Error).message);
    }
  }

  const transferReceiveMatch = /^\/v1\/admin\/inventory\/transfers\/([A-Za-z0-9_-]+)\/receive$/.exec(
    url.pathname,
  );
  if (transferReceiveMatch && req.method === "POST") {
    const operator = await requireAnyRole(req, ["erp_operator", "super_admin"]);
    if ("response" in operator) return operator.response;
    try {
      const transfer = await inventoryStore.getTransfer(transferReceiveMatch[1]);
      if (!transfer) return problem(404, "transfer-not-found", "Transfer not found.");
      if (!canReceiveTransfer(transfer.status)) {
        return problem(409, "transfer-not-receivable", `Transfer is ${transfer.status}; only in-transit transfers can be received.`);
      }
      let move;
      try {
        const transitId = transfer.transitLocationId ?? (await tradingErp.transitLocationId());
        move = await tradingErp.transferStock({
          sku: transfer.sku,
          quantity: transfer.quantity,
          fromLocationId: transitId,
          toLocationId: transfer.toLocationId,
          reference: `${transfer.reference}:IN`,
        });
      } catch (error) {
        const message = (error as Error).message;
        return problem(/Insufficient stock|Unknown storage location|Unknown SKU/i.test(message) ? 422 : 502, "transfer-receive-failed", message);
      }
      const updated = await inventoryStore.updateTransfer(transfer.id, {
        status: "received",
        trytonInMoveId: move.moveId,
        receivedAt: new Date().toISOString(),
        error: null,
      });
      return json({
        transfer: updated,
        move,
        test_data: config.environment !== "production",
        correlation_id: cid,
      });
    } catch (error) {
      return problem(502, "transfer-receive-failed", (error as Error).message);
    }
  }

  const transferCancelMatch = /^\/v1\/admin\/inventory\/transfers\/([A-Za-z0-9_-]+)\/cancel$/.exec(
    url.pathname,
  );
  if (transferCancelMatch && req.method === "POST") {
    const operator = await requireAnyRole(req, ["erp_operator", "super_admin"]);
    if ("response" in operator) return operator.response;
    try {
      const transfer = await inventoryStore.getTransfer(transferCancelMatch[1]);
      if (!transfer) return problem(404, "transfer-not-found", "Transfer not found.");
      if (!canCancelTransfer(transfer.status)) {
        return problem(409, "transfer-not-cancellable", `Transfer is ${transfer.status}; only pending transfers can be cancelled.`);
      }
      const updated = await inventoryStore.updateTransfer(transfer.id, { status: "cancelled" });
      return json({
        transfer: updated,
        test_data: config.environment !== "production",
        correlation_id: cid,
      });
    } catch (error) {
      return problem(502, "transfer-cancel-failed", (error as Error).message);
    }
  }

  const transferDetailMatch = /^\/v1\/admin\/inventory\/transfers\/([A-Za-z0-9_-]+)$/.exec(
    url.pathname,
  );
  if (transferDetailMatch && req.method === "GET") {
    const operator = await requireAnyRole(req, ["erp_operator", "super_admin"]);
    if ("response" in operator) return operator.response;
    try {
      const transfer = await inventoryStore.getTransfer(transferDetailMatch[1]);
      if (!transfer) return problem(404, "transfer-not-found", "Transfer not found.");
      return json({
        transfer,
        test_data: config.environment !== "production",
        correlation_id: cid,
      });
    } catch (error) {
      return problem(502, "transfer-read-failed", (error as Error).message);
    }
  }

  // ---- Reorder levels and low-stock dashboard (Phase 2.4) ----

  if (url.pathname === "/v1/admin/inventory/reorder-levels" && req.method === "GET") {
    const operator = await requireAnyRole(req, ["erp_operator", "super_admin"]);
    if ("response" in operator) return operator.response;
    const activeOnly = ["1", "true", "yes"].includes(
      (url.searchParams.get("active_only") ?? "").trim().toLowerCase(),
    );
    try {
      const items = await inventoryStore.listReorderLevels(activeOnly);
      return json({
        items,
        count: items.length,
        test_data: config.environment !== "production",
        correlation_id: cid,
      });
    } catch (error) {
      return problem(502, "reorder-levels-list-failed", (error as Error).message);
    }
  }

  const reorderLevelMatch = /^\/v1\/admin\/inventory\/reorder-levels\/([^/]+)$/.exec(url.pathname);
  if (reorderLevelMatch && (req.method === "PUT" || req.method === "POST" || req.method === "GET")) {
    const operator = await requireAnyRole(req, ["erp_operator", "super_admin"]);
    if ("response" in operator) return operator.response;
    const sku = decodeURIComponent(reorderLevelMatch[1]);
    if (req.method === "GET") {
      try {
        const level = await inventoryStore.getReorderLevel(sku);
        if (!level) return problem(404, "reorder-level-not-found", "Reorder level not found.");
        return json({ level, test_data: config.environment !== "production", correlation_id: cid });
      } catch (error) {
        return problem(502, "reorder-level-read-failed", (error as Error).message);
      }
    }
    let body: unknown = {};
    const rawBody = await req.text().catch(() => "");
    if (rawBody.trim()) {
      try {
        body = JSON.parse(rawBody);
      } catch {
        return problem(400, "invalid-request-body", "Expected a JSON body.");
      }
    }
    const built = validateReorderLevelInput(body, sku);
    if (!built.ok) return problem(422, "reorder-level-invalid", built.errors.join(" "));
    try {
      const level = await inventoryStore.upsertReorderLevel({
        sku: built.value.sku,
        reorderPoint: built.value.reorderPoint,
        reorderQty: built.value.reorderQty,
        supplierCode: built.value.supplierCode,
        leadTimeDays: built.value.leadTimeDays,
        active: built.value.active,
        updatedBy: operator.user.email ?? operator.user.id ?? null,
      });
      return json({
        level,
        test_data: config.environment !== "production",
        correlation_id: cid,
      });
    } catch (error) {
      return problem(502, "reorder-level-save-failed", (error as Error).message);
    }
  }

  if (url.pathname === "/v1/admin/inventory/low-stock" && req.method === "GET") {
    const operator = await requireAnyRole(req, ["erp_operator", "super_admin"]);
    if ("response" in operator) return operator.response;
    const asOfRaw = url.searchParams.get("as_of")?.trim() || "";
    if (asOfRaw && !validIsoDate(asOfRaw)) {
      return problem(400, "invalid-as-of", "as_of must be a valid YYYY-MM-DD date.");
    }
    try {
      const report = await loadLowStockReport(asOfRaw || undefined);
      return json({
        report,
        test_data: config.environment !== "production",
        correlation_id: cid,
      });
    } catch (error) {
      return problem(502, "low-stock-failed", (error as Error).message);
    }
  }

  if (url.pathname === "/v1/admin/inventory/low-stock/draft-pos" && req.method === "POST") {
    const operator = await requireAnyRole(req, ["erp_operator", "super_admin"]);
    if ("response" in operator) return operator.response;
    let body: Record<string, unknown> = {};
    const rawBody = await req.text().catch(() => "");
    if (rawBody.trim()) {
      try {
        body = JSON.parse(rawBody) as Record<string, unknown>;
      } catch {
        return problem(400, "invalid-request-body", "Expected a JSON body.");
      }
    }
    const asOfRaw = typeof body.as_of === "string" && body.as_of.trim() ? body.as_of.trim() : indiaDate();
    const asOf = validIsoDate(asOfRaw);
    if (!asOf) return problem(422, "invalid-as-of", "as_of must be a valid YYYY-MM-DD date.");
    const supplierFilter =
      typeof body.supplier_code === "string" && body.supplier_code.trim()
        ? body.supplier_code.trim()
        : null;
    const skuFilter = Array.isArray(body.skus)
      ? new Set(
          body.skus
            .filter((value): value is string => typeof value === "string" && value.trim() !== "")
            .map((value) => value.trim().toUpperCase()),
        )
      : null;
    try {
      const report = await loadLowStockReport(asOf);
      const suggestions = report.draftPoSuggestions
        .filter(
          (suggestion) =>
            !supplierFilter ||
            (suggestion.supplierCode ?? "").toLowerCase() === supplierFilter.toLowerCase(),
        )
        .map((suggestion) => {
          const lines = skuFilter
            ? suggestion.lines.filter((line) => skuFilter.has(line.sku.toUpperCase()))
            : suggestion.lines;
          return {
            ...suggestion,
            skuCount: lines.length,
            lines,
            estimatedTotalMinor: lines.reduce(
              (sum, line) => sum + (line.estimatedValueMinor ?? 0),
              0,
            ),
          };
        })
        .filter((suggestion) => suggestion.lines.length > 0);
      if (body.dry_run === true) {
        return json({
          dry_run: true,
          suggestions,
          report,
          test_data: config.environment !== "production",
          correlation_id: cid,
        });
      }
      if (!suggestions.length) {
        return json(
          {
            error: "no-low-stock-orders",
            message: "No low-stock suggestions match the filters.",
            report,
            test_data: config.environment !== "production",
            correlation_id: cid,
          },
          422,
        );
      }
      const errors: string[] = [];
      for (const suggestion of suggestions) {
        if (!suggestion.supplierCode) {
          errors.push(`Missing preferred supplier for SKU(s): ${suggestion.lines.map((line) => line.sku).join(", ")}.`);
        }
        for (const line of suggestion.lines) {
          if (line.estimatedUnitPrice === null) {
            errors.push(`No recent purchase price for SKU ${line.sku}; set a purchase price before creating a PO.`);
          }
        }
      }
      if (errors.length) {
        return problem(422, "draft-po-invalid", errors.join(" "));
      }
      const orders = [];
      for (const suggestion of suggestions) {
        const created = await tradingErp.createPurchaseOrders({
          supplierCode: suggestion.supplierCode!,
          date: asOf,
          references: suggestion.lines.map((line) => `REORDER-${line.sku}-${asOf}`),
          lines: suggestion.lines.map((line) => ({
            sku: line.sku,
            quantity: line.quantity,
            unitPrice: line.estimatedUnitPrice!,
          })),
        });
        for (const purchase of created) {
          orders.push({
            id: purchase.id,
            number: purchase.number,
            reference: purchase.reference,
            state: purchase.state,
            totalAmount: purchase.totalAmount,
            lines: purchase.lines,
          });
        }
      }
      return json(
        {
          orders,
          suggestions,
          test_data: config.environment !== "production",
          correlation_id: cid,
        },
        201,
      );
    } catch (error) {
      return problem(502, "draft-po-failed", (error as Error).message);
    }
  }

  // ---- Batch / expiry / serial registry + barcode lookup (Phase 2.2, 2.6) ----

  if (url.pathname === "/v1/admin/inventory/batches") {
    const operator = await requireAnyRole(req, ["erp_operator", "super_admin"]);
    if ("response" in operator) return operator.response;
    if (req.method === "GET") {
      const sku = url.searchParams.get("sku")?.trim() || undefined;
      const statusFilter = url.searchParams.get("status")?.trim() || "";
      if (statusFilter && !["expired", "expiring_soon", "ok", "no_expiry"].includes(statusFilter)) {
        return problem(400, "invalid-status", "status must be expired, expiring_soon, ok or no_expiry.");
      }
      const asOfRaw = url.searchParams.get("as_of")?.trim() || indiaDate();
      if (!validIsoDate(asOfRaw)) return problem(400, "invalid-as-of", "as_of must be a valid YYYY-MM-DD date.");
      const warnRaw = url.searchParams.get("expiring_within_days")?.trim() || "30";
      const warnDays = Number(warnRaw);
      if (!Number.isInteger(warnDays) || warnDays < 0 || warnDays > 365) {
        return problem(400, "invalid-expiring-days", "expiring_within_days must be an integer between 0 and 365.");
      }
      try {
        const batches = await inventoryDepthStore.listBatches({ ...(sku ? { sku } : {}) });
        const items = batches
          .map((batch) => {
            const expiry = batchExpiryStatus(batch.expiryDate, asOfRaw, warnDays);
            return { ...batch, expiryStatus: expiry.status, daysToExpiry: expiry.daysToExpiry };
          })
          .filter((item) => !statusFilter || item.expiryStatus === statusFilter);
        return json({
          items,
          count: items.length,
          as_of: asOfRaw,
          expiring_within_days: warnDays,
          test_data: config.environment !== "production",
          correlation_id: cid,
        });
      } catch (error) {
        return problem(502, "batches-list-failed", (error as Error).message);
      }
    }
    if (req.method === "POST") {
      let body: unknown;
      try {
        body = await req.json();
      } catch {
        return problem(400, "invalid-request-body", "Expected a JSON body.");
      }
      const built = validateBatchInput(body);
      if (!built.ok) return problem(422, "batch-invalid", built.errors.join(" "));
      try {
        const { seq, batchCode: generatedCode } = await inventoryDepthStore.nextBatchNumber();
        const batchCode = built.value.batchCode ?? generatedCode;
        const batch = await inventoryDepthStore.insertBatch({
          seq,
          batchCode,
          barcode: batchCode,
          sku: built.value.sku,
          kind: built.value.kind,
          mfgDate: built.value.mfgDate,
          expiryDate: built.value.expiryDate,
          quantity: built.value.quantity,
          supplierCode: built.value.supplierCode,
          grnNumber: built.value.grnNumber,
          notes: built.value.notes,
          createdBy: operator.user.email ?? operator.user.id ?? null,
        });
        return json(
          {
            batch,
            expiry: batchExpiryStatus(batch.expiryDate, indiaDate()),
            test_data: config.environment !== "production",
            correlation_id: cid,
          },
          201,
        );
      } catch (error) {
        const message = (error as Error).message;
        if (/duplicate key|unique constraint/i.test(message)) {
          return problem(409, "batch-duplicate", `Batch code ${built.value.batchCode ?? ""} already exists.`);
        }
        return problem(502, "batch-create-failed", message);
      }
    }
    return problem(405, "method-not-allowed", "Use GET or POST.");
  }

  const batchDetailMatch = /^\/v1\/admin\/inventory\/batches\/([A-Za-z0-9._-]+)$/.exec(url.pathname);
  if (batchDetailMatch && req.method === "GET") {
    const operator = await requireAnyRole(req, ["erp_operator", "super_admin"]);
    if ("response" in operator) return operator.response;
    const asOf = validIsoDate(url.searchParams.get("as_of")) ?? indiaDate();
    try {
      const batch = await inventoryDepthStore.getBatch(decodeURIComponent(batchDetailMatch[1]));
      if (!batch) return problem(404, "batch-not-found", "Batch not found.");
      return json({
        batch,
        expiry: batchExpiryStatus(batch.expiryDate, asOf),
        test_data: config.environment !== "production",
        correlation_id: cid,
      });
    } catch (error) {
      return problem(502, "batch-read-failed", (error as Error).message);
    }
  }

  if (url.pathname === "/v1/admin/inventory/barcode/lookup" && req.method === "POST") {
    const operator = await requireAnyRole(req, ["erp_operator", "super_admin"]);
    if ("response" in operator) return operator.response;
    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return problem(400, "invalid-request-body", "Expected a JSON body.");
    }
    const barcode = typeof body.barcode === "string" ? body.barcode.trim() : "";
    if (!barcode) return problem(400, "barcode-required", "barcode is required.");
    const asOf = validIsoDate(body.as_of) ?? indiaDate();
    try {
      const batch = await inventoryDepthStore.getBatch(barcode);
      if (batch) {
        const expiry = batchExpiryStatus(batch.expiryDate, asOf);
        return json({
          found: true,
          kind: "batch",
          sku: batch.sku,
          quantity: 1,
          format: "batch",
          batch: { ...batch, expiryStatus: expiry.status, daysToExpiry: expiry.daysToExpiry },
          test_data: config.environment !== "production",
          correlation_id: cid,
        });
      }
      const parsed = parseSkuBarcode(barcode);
      if (!parsed.ok) return problem(422, "barcode-invalid", parsed.errors.join(" "));
      const summary = await tradingErp.stockSummary(parsed.value.sku);
      if (!summary.found) {
        return problem(404, "sku-not-found", `No product found for barcode / SKU ${parsed.value.sku}.`);
      }
      return json({
        found: true,
        kind: "sku",
        sku: parsed.value.sku,
        quantity: parsed.value.quantity,
        format: parsed.value.format,
        product_id: summary.product_id,
        on_hand: summary.on_hand,
        locations: summary.locations,
        test_data: config.environment !== "production",
        correlation_id: cid,
      });
    } catch (error) {
      return problem(502, "barcode-lookup-failed", (error as Error).message);
    }
  }

  // ---- Landed cost allocation on purchase receipts (Phase 2.3) ----

  if (url.pathname === "/v1/admin/inventory/landed-costs") {
    const operator = await requireAnyRole(req, ["erp_operator", "super_admin"]);
    if ("response" in operator) return operator.response;
    if (req.method === "GET") {
      const purchaseRaw = url.searchParams.get("purchase_id")?.trim() || "";
      let purchaseId: number | undefined;
      if (purchaseRaw) {
        const parsed = Number(purchaseRaw);
        if (!Number.isInteger(parsed) || parsed <= 0) {
          return problem(400, "invalid-purchase-id", "purchase_id must be a positive integer.");
        }
        purchaseId = parsed;
      }
      const parsedLimit = Number.parseInt(url.searchParams.get("limit") ?? "100", 10);
      const limit = Math.max(1, Math.min(Number.isFinite(parsedLimit) ? parsedLimit : 100, 500));
      try {
        const items = await inventoryDepthStore.listLandedCosts({
          ...(purchaseId !== undefined ? { purchaseId } : {}),
          limit,
        });
        return json({
          items,
          count: items.length,
          test_data: config.environment !== "production",
          correlation_id: cid,
        });
      } catch (error) {
        return problem(502, "landed-costs-list-failed", (error as Error).message);
      }
    }
    if (req.method === "POST") {
      let body: Record<string, unknown>;
      try {
        body = (await req.json()) as Record<string, unknown>;
      } catch {
        return problem(400, "invalid-request-body", "Expected a JSON body.");
      }
      const purchaseId = Number(body.purchase_id);
      if (!Number.isInteger(purchaseId) || purchaseId <= 0) {
        return problem(422, "landed-cost-invalid", "purchase_id must be a positive integer.");
      }
      const costDate = body.date === undefined || body.date === null || body.date === ""
        ? indiaDate()
        : validIsoDate(body.date);
      if (!costDate) return problem(422, "landed-cost-invalid", "date must be a valid YYYY-MM-DD date.");
      try {
        let context;
        try {
          context = await tradingErp.getPurchaseForGrn(purchaseId);
        } catch (error) {
          const message = (error as Error).message;
          return problem(/not found|trying to read record/i.test(message) ? 404 : 502, "purchase-not-found", message);
        }
        const lines = context.lines
          .filter((line) => line.previouslyAcceptedQty > 0)
          .map((line) => ({
            sku: line.sku,
            quantity: line.previouslyAcceptedQty,
            baseUnitPriceMinor: line.unitPriceMinor,
          }));
        if (!lines.length) {
          return problem(
            422,
            "landed-cost-invalid",
            "Purchase order has no accepted/received quantity; receive goods via GRN before allocating landed cost.",
          );
        }
        const built = validateLandedCostInput(body, lines);
        if (!built.ok) return problem(422, "landed-cost-invalid", built.errors.join(" "));
        const allocation = allocateLandedCost(built.value);
        const { seq, reference } = await inventoryDepthStore.nextLandedCostNumber();
        const record = await inventoryDepthStore.insertLandedCost({
          seq,
          reference,
          purchaseId,
          costDate,
          charges: allocation.charges,
          lines: allocation.lines,
          totals: allocation.totals,
          createdBy: operator.user.email ?? operator.user.id ?? null,
        });
        return json(
          {
            landed_cost: record,
            test_data: config.environment !== "production",
            correlation_id: cid,
          },
          201,
        );
      } catch (error) {
        return problem(502, "landed-cost-create-failed", (error as Error).message);
      }
    }
    return problem(405, "method-not-allowed", "Use GET or POST.");
  }

  const landedCostDetailMatch = /^\/v1\/admin\/inventory\/landed-costs\/([A-Za-z0-9_-]+)$/.exec(url.pathname);
  if (landedCostDetailMatch && req.method === "GET") {
    const operator = await requireAnyRole(req, ["erp_operator", "super_admin"]);
    if ("response" in operator) return operator.response;
    try {
      const record = await inventoryDepthStore.getLandedCost(landedCostDetailMatch[1]);
      if (!record) return problem(404, "landed-cost-not-found", "Landed cost not found.");
      return json({
        landed_cost: record,
        test_data: config.environment !== "production",
        correlation_id: cid,
      });
    } catch (error) {
      return problem(502, "landed-cost-read-failed", (error as Error).message);
    }
  }

  // ---- Stock count cycles with variance report (Phase 2.5) ----

  if (url.pathname === "/v1/admin/inventory/count-cycles") {
    const operator = await requireAnyRole(req, ["erp_operator", "super_admin"]);
    if ("response" in operator) return operator.response;
    if (req.method === "GET") {
      const statusRaw = url.searchParams.get("status")?.trim() || "";
      if (statusRaw && !["open", "closed", "cancelled"].includes(statusRaw)) {
        return problem(400, "invalid-status", "status must be open, closed or cancelled.");
      }
      const parsedLimit = Number.parseInt(url.searchParams.get("limit") ?? "100", 10);
      const limit = Math.max(1, Math.min(Number.isFinite(parsedLimit) ? parsedLimit : 100, 500));
      try {
        const cycles = await inventoryDepthStore.listCycles({
          ...(statusRaw ? { status: statusRaw as "open" | "closed" | "cancelled" } : {}),
          limit,
        });
        return json({
          items: cycles.map((cycle) => ({
            ...cycle,
            variance: buildCycleVariance(cycle.lines).totals,
          })),
          count: cycles.length,
          test_data: config.environment !== "production",
          correlation_id: cid,
        });
      } catch (error) {
        return problem(502, "count-cycles-list-failed", (error as Error).message);
      }
    }
    if (req.method === "POST") {
      let body: Record<string, unknown>;
      try {
        body = (await req.json()) as Record<string, unknown>;
      } catch {
        return problem(400, "invalid-request-body", "Expected a JSON body.");
      }
      const rawSkus = Array.isArray(body.skus) ? body.skus : [];
      const skus = [
        ...new Set(
          rawSkus
            .filter((value): value is string => typeof value === "string" && value.trim() !== "")
            .map((value) => value.trim()),
        ),
      ];
      if (!skus.length) return problem(422, "count-cycle-invalid", "skus must be a non-empty array of SKU codes.");
      if (skus.length > 500) return problem(422, "count-cycle-invalid", "At most 500 SKUs per count cycle.");
      const nameRaw = typeof body.name === "string" ? body.name.trim() : "";
      if (nameRaw.length > 160) return problem(422, "count-cycle-invalid", "name must be at most 160 characters.");
      const notesRaw = typeof body.notes === "string" ? body.notes.trim() : "";
      if (notesRaw.length > 500) return problem(422, "count-cycle-invalid", "notes must be at most 500 characters.");
      let scheduledDate: string | null = null;
      if (body.scheduled_date !== undefined && body.scheduled_date !== null && body.scheduled_date !== "") {
        scheduledDate = validIsoDate(body.scheduled_date);
        if (!scheduledDate) return problem(422, "count-cycle-invalid", "scheduled_date must be a valid YYYY-MM-DD date.");
      }
      try {
        const locations = await tradingErp.locations();
        const locationById = new Map(locations.map((location) => [location.id, location.name]));
        const locationIdRaw = body.location_id;
        const locationId =
          locationIdRaw === undefined || locationIdRaw === null || locationIdRaw === ""
            ? locations[0]?.id
            : Number(locationIdRaw);
        if (!locationId || !Number.isInteger(locationId) || !locationById.has(locationId)) {
          return problem(422, "count-cycle-invalid", "location_id must be a valid storage location.");
        }
        const locationName = locationById.get(locationId)!;
        const orders = await tradingErp.listPurchaseOrdersForAnalytics();
        const priceBySku = new Map<string, { date: string; orderId: number; unitPriceMinor: number }>();
        for (const order of orders) {
          if (order.state === "cancelled") continue;
          for (const line of order.lines) {
            const key = line.sku.toUpperCase();
            const existing = priceBySku.get(key);
            if (
              !existing ||
              order.purchaseDate > existing.date ||
              (order.purchaseDate === existing.date && order.orderId >= existing.orderId)
            ) {
              priceBySku.set(key, {
                date: order.purchaseDate,
                orderId: order.orderId,
                unitPriceMinor: line.unitPriceMinor,
              });
            }
          }
        }
        const lines: CycleLineRecord[] = [];
        for (const sku of skus) {
          const summary = await tradingErp.stockSummary(sku);
          if (!summary.found) return problem(422, "count-cycle-invalid", `Unknown SKU ${sku}.`);
          const systemQty = summary.locations.find((location) => location.id === locationId)?.on_hand ?? 0;
          const unitCostMinor = priceBySku.get(sku.toUpperCase())?.unitPriceMinor ?? 0;
          lines.push({ sku, systemQty, countedQty: null, unitCostMinor, countedAt: null, countedBy: null });
        }
        const { seq, number } = await inventoryDepthStore.nextCycleNumber();
        const cycle = await inventoryDepthStore.insertCycle({
          seq,
          number,
          name: nameRaw || `Cycle ${number}`,
          locationId,
          locationName,
          scheduledDate,
          lines,
          notes: notesRaw || null,
          createdBy: operator.user.email ?? operator.user.id ?? null,
        });
        return json(
          {
            cycle,
            variance: buildCycleVariance(cycle.lines),
            test_data: config.environment !== "production",
            correlation_id: cid,
          },
          201,
        );
      } catch (error) {
        return problem(502, "count-cycle-create-failed", (error as Error).message);
      }
    }
    return problem(405, "method-not-allowed", "Use GET or POST.");
  }

  const cycleCountsMatch = /^\/v1\/admin\/inventory\/count-cycles\/([A-Za-z0-9_-]+)\/counts$/.exec(url.pathname);
  if (cycleCountsMatch && req.method === "POST") {
    const operator = await requireAnyRole(req, ["erp_operator", "super_admin"]);
    if ("response" in operator) return operator.response;
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return problem(400, "invalid-request-body", "Expected a JSON body.");
    }
    try {
      const cycle = await inventoryDepthStore.getCycle(cycleCountsMatch[1]);
      if (!cycle) return problem(404, "count-cycle-not-found", "Count cycle not found.");
      if (cycle.status !== "open") {
        return problem(409, "count-cycle-closed", `Count cycle is ${cycle.status}; counts can only be recorded on open cycles.`);
      }
      const built = validateCycleCountInput(body);
      if (!built.ok) return problem(422, "count-invalid", built.errors.join(" "));
      const bySku = new Map(cycle.lines.map((line) => [line.sku.toUpperCase(), line]));
      for (const entry of built.value.lines) {
        if (!bySku.has(entry.sku.toUpperCase())) {
          return problem(422, "count-invalid", `SKU ${entry.sku} is not part of cycle ${cycle.number}.`);
        }
      }
      const now = new Date().toISOString();
      const actor = operator.user.email ?? operator.user.id ?? null;
      const updatedLines = cycle.lines.map((line) => {
        const match = built.value.lines.find(
          (entry) => entry.sku.toUpperCase() === line.sku.toUpperCase(),
        );
        if (!match) return line;
        return {
          ...line,
          countedQty: match.countedQty,
          countedAt: now,
          countedBy: actor,
        };
      });
      const updated = await inventoryDepthStore.updateCycleLines(cycle.id, updatedLines);
      if (!updated) return problem(409, "count-cycle-closed", "Count cycle is no longer open.");
      return json({
        cycle: updated,
        variance: buildCycleVariance(updated.lines),
        test_data: config.environment !== "production",
        correlation_id: cid,
      });
    } catch (error) {
      return problem(502, "count-update-failed", (error as Error).message);
    }
  }

  const cycleCloseMatch = /^\/v1\/admin\/inventory\/count-cycles\/([A-Za-z0-9_-]+)\/close$/.exec(url.pathname);
  if (cycleCloseMatch && req.method === "POST") {
    const operator = await requireAnyRole(req, ["erp_operator", "super_admin"]);
    if ("response" in operator) return operator.response;
    try {
      const cycle = await inventoryDepthStore.getCycle(cycleCloseMatch[1]);
      if (!cycle) return problem(404, "count-cycle-not-found", "Count cycle not found.");
      if (cycle.status !== "open") {
        return problem(409, "count-cycle-closed", `Count cycle is already ${cycle.status}.`);
      }
      const variance = buildCycleVariance(cycle.lines);
      if (variance.totals.uncountedCount > 0) {
        return problem(
          422,
          "count-incomplete",
          `${variance.totals.uncountedCount} line(s) have not been counted yet.`,
        );
      }
      const closed = await inventoryDepthStore.closeCycle(
        cycle.id,
        operator.user.email ?? operator.user.id ?? null,
      );
      if (!closed) return problem(409, "count-cycle-closed", "Count cycle is no longer open.");
      return json({
        cycle: closed,
        variance: buildCycleVariance(closed.lines),
        test_data: config.environment !== "production",
        correlation_id: cid,
      });
    } catch (error) {
      return problem(502, "count-close-failed", (error as Error).message);
    }
  }

  const cycleDetailMatch = /^\/v1\/admin\/inventory\/count-cycles\/([A-Za-z0-9_-]+)$/.exec(url.pathname);
  if (cycleDetailMatch && req.method === "GET") {
    const operator = await requireAnyRole(req, ["erp_operator", "super_admin"]);
    if ("response" in operator) return operator.response;
    try {
      const cycle = await inventoryDepthStore.getCycle(cycleDetailMatch[1]);
      if (!cycle) return problem(404, "count-cycle-not-found", "Count cycle not found.");
      return json({
        cycle,
        variance: buildCycleVariance(cycle.lines),
        test_data: config.environment !== "production",
        correlation_id: cid,
      });
    } catch (error) {
      return problem(502, "count-cycle-read-failed", (error as Error).message);
    }
  }

  // ---- Journal voucher requests: attachments + maker-checker approval (Phase 1.4 workflow) ----

  if (url.pathname === "/v1/admin/finance/vouchers" && req.method === "GET") {
    const operator = await requireAnyRole(req, ["super_admin", "finance_operator"]);
    if ("response" in operator) return operator.response;
    const statusRaw = url.searchParams.get("status")?.trim() || "";
    if (statusRaw && !["pending_approval", "approved", "rejected", "posted", "failed"].includes(statusRaw)) {
      return problem(400, "invalid-status", "status must be pending_approval, approved, rejected, posted or failed.");
    }
    const kindRaw = url.searchParams.get("kind")?.trim() || "";
    if (kindRaw && !["journal", "credit_note", "debit_note"].includes(kindRaw)) {
      return problem(400, "invalid-kind", "kind must be journal, credit_note or debit_note.");
    }
    const parsedLimit = Number.parseInt(url.searchParams.get("limit") ?? "100", 10);
    const limit = Math.max(1, Math.min(Number.isFinite(parsedLimit) ? parsedLimit : 100, 500));
    try {
      const items = await financeVoucherStore.list({
        ...(statusRaw ? { status: statusRaw as VoucherStatus } : {}),
        ...(kindRaw ? { kind: kindRaw as VoucherKind } : {}),
        limit,
      });
      return json({
        items,
        count: items.length,
        test_data: config.environment !== "production",
        correlation_id: cid,
      });
    } catch (error) {
      return problem(502, "vouchers-list-failed", (error as Error).message);
    }
  }

  if (url.pathname === "/v1/admin/finance/vouchers" && req.method === "POST") {
    const operator = await requireAnyRole(req, ["super_admin", "finance_operator"]);
    if ("response" in operator) return operator.response;
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return problem(400, "invalid-request-body", "Expected a JSON body.");
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return problem(422, "voucher-invalid", "Expected a JSON object.");
    }
    const raw = body as Record<string, unknown>;
    const kindRaw = typeof raw.kind === "string" && raw.kind.trim() ? raw.kind.trim().toLowerCase() : "journal";
    if (!["journal", "credit_note", "debit_note"].includes(kindRaw)) {
      return problem(422, "voucher-invalid", "kind must be journal, credit_note or debit_note.");
    }
    let posting: JournalPosting;
    let summary: Record<string, unknown>;
    try {
      if (kindRaw === "journal") {
        const built = buildJournalPosting(raw);
        if (!built.ok) return problem(422, "voucher-invalid", built.errors.join(" "));
        posting = built.posting;
        const debit = posting.lines.reduce((sum, line) => sum + Number(line.debit ?? 0), 0);
        const credit = posting.lines.reduce((sum, line) => sum + Number(line.credit ?? 0), 0);
        summary = {
          company: posting.company,
          journal: posting.journal,
          date: posting.date,
          description: posting.description,
          reference: posting.reference,
          lineCount: posting.lines.length,
          totalDebitMinor: debit,
          totalCreditMinor: credit,
        };
      } else {
        const noteInput = {
          ...raw,
          note_type:
            raw.note_type ??
            (kindRaw === "credit_note" ? "credit" : kindRaw === "debit_note" ? "debit" : undefined),
        };
        const built = buildCreditDebitNotePosting(noteInput);
        if (!built.ok) return problem(422, "voucher-invalid", built.errors.join(" "));
        posting = built.posting;
        summary = { ...built.note };
      }
    } catch (error) {
      return problem(422, "voucher-invalid", (error as Error).message);
    }
    try {
      const existing = await financeVoucherStore.findByPostingReference(posting.reference);
      if (existing) {
        return json({
          voucher: existing,
          duplicate: true,
          test_data: config.environment !== "production",
          correlation_id: cid,
        });
      }
      const { seq, number } = await financeVoucherStore.nextNumber();
      const actor = operator.user.id;
      const now = new Date().toISOString();
      const voucher = await financeVoucherStore.insert({
        seq,
        number,
        kind: kindRaw as VoucherKind,
        postingReference: posting.reference,
        payload: { kind: kindRaw, posting },
        summary,
        requestedBy: actor,
        history: [{ action: "submitted", at: now, actor, note: null }],
      });
      return json(
        {
          voucher,
          duplicate: false,
          test_data: config.environment !== "production",
          correlation_id: cid,
        },
        201,
      );
    } catch (error) {
      return problem(502, "voucher-create-failed", (error as Error).message);
    }
  }

  const voucherAttachmentMatch = /^\/v1\/admin\/finance\/vouchers\/([A-Za-z0-9_-]+)\/attachments\/([A-Za-z0-9_-]+)$/.exec(
    url.pathname,
  );
  if (voucherAttachmentMatch && (req.method === "GET" || req.method === "DELETE")) {
    const operator = await requireAnyRole(req, ["super_admin", "finance_operator"]);
    if ("response" in operator) return operator.response;
    try {
      const voucher = await financeVoucherStore.get(voucherAttachmentMatch[1]);
      if (!voucher) return problem(404, "voucher-not-found", "Voucher not found.");
      if (req.method === "GET") {
        const file = await financeVoucherStore.getAttachment(voucher.id, voucherAttachmentMatch[2]);
        if (!file) return problem(404, "attachment-not-found", "Attachment not found.");
        return attachment({
          body: new Uint8Array(file.data),
          contentType: file.contentType,
          filename: file.filename,
        });
      }
      if (voucher.status !== "pending_approval") {
        return problem(409, "voucher-not-editable", `Voucher is ${voucher.status}; attachments can only be removed while pending approval.`);
      }
      const deleted = await financeVoucherStore.deleteAttachment(voucher.id, voucherAttachmentMatch[2]);
      if (!deleted) return problem(404, "attachment-not-found", "Attachment not found.");
      return json({
        deleted: true,
        voucher_id: voucher.id,
        attachment_id: voucherAttachmentMatch[2],
        test_data: config.environment !== "production",
        correlation_id: cid,
      });
    } catch (error) {
      return problem(502, "voucher-attachment-failed", (error as Error).message);
    }
  }

  const voucherAttachmentsMatch = /^\/v1\/admin\/finance\/vouchers\/([A-Za-z0-9_-]+)\/attachments$/.exec(
    url.pathname,
  );
  if (voucherAttachmentsMatch && req.method === "POST") {
    const operator = await requireAnyRole(req, ["super_admin", "finance_operator"]);
    if ("response" in operator) return operator.response;
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return problem(400, "invalid-request-body", "Expected a JSON body.");
    }
    try {
      const voucher = await financeVoucherStore.get(voucherAttachmentsMatch[1]);
      if (!voucher) return problem(404, "voucher-not-found", "Voucher not found.");
      if (voucher.status !== "pending_approval") {
        return problem(409, "voucher-not-editable", `Voucher is ${voucher.status}; attachments can only be added while pending approval.`);
      }
      const built = validateAttachmentInput(body);
      if (!built.ok) return problem(422, "attachment-invalid", built.errors.join(" "));
      const attachment = await financeVoucherStore.insertAttachment({
        voucherId: voucher.id,
        filename: built.value.filename,
        contentType: built.value.contentType,
        sizeBytes: built.value.sizeBytes,
        sha256: built.value.sha256,
        data: Buffer.from(built.value.data),
        uploadedBy: operator.user.id,
      });
      return json(
        {
          attachment,
          voucher_id: voucher.id,
          test_data: config.environment !== "production",
          correlation_id: cid,
        },
        201,
      );
    } catch (error) {
      return problem(502, "voucher-attachment-failed", (error as Error).message);
    }
  }

  const voucherApproveMatch = /^\/v1\/admin\/finance\/vouchers\/([A-Za-z0-9_-]+)\/approve$/.exec(url.pathname);
  if (voucherApproveMatch && req.method === "POST") {
    const operator = await requireAnyRole(req, ["super_admin", "finance_operator"]);
    if ("response" in operator) return operator.response;
    if (!trytonOutbox) {
      return problem(503, "tryton-posting-disabled", "Tryton posting is not enabled in this environment.");
    }
    let body: Record<string, unknown> = {};
    const rawBody = await req.text().catch(() => "");
    if (rawBody.trim()) {
      try {
        body = JSON.parse(rawBody) as Record<string, unknown>;
      } catch {
        return problem(400, "invalid-request-body", "Expected a JSON body.");
      }
    }
    const note = typeof body.note === "string" ? body.note.trim() : "";
    try {
      const voucher = await financeVoucherStore.get(voucherApproveMatch[1]);
      if (!voucher) return problem(404, "voucher-not-found", "Voucher not found.");
      const actor = operator.user.id;
      if (voucher.status !== "pending_approval") {
        return problem(409, "voucher-not-pending", `Voucher is ${voucher.status}; only pending_approval vouchers can be approved.`);
      }
      if (actor.trim().toLowerCase() === voucher.requestedBy.trim().toLowerCase()) {
        return problem(403, "maker-checker-violation", "Approver must be a different person from the voucher submitter (maker-checker).");
      }
      const decided = validateVoucherDecision({
        status: voucher.status,
        requestedBy: voucher.requestedBy,
        actorId: actor,
        action: "approve",
        note,
      });
      if (!decided.ok) return problem(422, "voucher-decision-invalid", decided.errors.join(" "));
      const now = new Date().toISOString();
      const approved = await financeVoucherStore.update(voucher.id, {
        status: "approved",
        decidedBy: actor,
        decidedAt: now,
        decisionNote: decided.value.note,
        historyEntry: { action: "approved", at: now, actor, note: decided.value.note },
      });
      if (!approved) return problem(404, "voucher-not-found", "Voucher not found.");
      const posting = voucher.payload.posting as JournalPosting | undefined;
      if (!posting || !posting.reference) {
        return problem(500, "voucher-payload-invalid", "Voucher payload has no posting.");
      }
      await trytonOutbox.enqueue(posting);
      await trytonOutbox.postPending(500);
      const entry = await trytonOutbox.get(posting.reference);
      if (entry?.status === "posted") {
        const postedAt = new Date().toISOString();
        const posted = await financeVoucherStore.update(voucher.id, {
          status: "posted",
          outboxReference: posting.reference,
          moveId: entry.moveId,
          moveNumber: entry.moveNumber,
          postedAt,
          lastError: null,
          historyEntry: {
            action: "posted",
            at: postedAt,
            actor,
            note: `Move ${entry.moveNumber ?? entry.moveId}`,
          },
        });
        return json({
          voucher: posted,
          entry,
          posted: true,
          test_data: config.environment !== "production",
          correlation_id: cid,
        });
      }
      const errorText =
        entry?.lastError ??
        "Voucher was approved and queued in the outbox but has not been posted yet. Retry from the voucher or outbox monitor.";
      const failedAt = new Date().toISOString();
      const failed = await financeVoucherStore.update(voucher.id, {
        status: "failed",
        outboxReference: posting.reference,
        lastError: errorText,
        historyEntry: { action: "failed", at: failedAt, actor, note: errorText },
      });
      return json(
        {
          voucher: failed,
          entry,
          posted: false,
          error: errorText,
          test_data: config.environment !== "production",
          correlation_id: cid,
        },
        502,
      );
    } catch (error) {
      return problem(502, "voucher-approve-failed", (error as Error).message);
    }
  }

  const voucherRejectMatch = /^\/v1\/admin\/finance\/vouchers\/([A-Za-z0-9_-]+)\/reject$/.exec(url.pathname);
  if (voucherRejectMatch && req.method === "POST") {
    const operator = await requireAnyRole(req, ["super_admin", "finance_operator"]);
    if ("response" in operator) return operator.response;
    let body: Record<string, unknown> = {};
    const rawBody = await req.text().catch(() => "");
    if (rawBody.trim()) {
      try {
        body = JSON.parse(rawBody) as Record<string, unknown>;
      } catch {
        return problem(400, "invalid-request-body", "Expected a JSON body.");
      }
    }
    const reason = typeof body.reason === "string" ? body.reason.trim() : typeof body.note === "string" ? body.note.trim() : "";
    try {
      const voucher = await financeVoucherStore.get(voucherRejectMatch[1]);
      if (!voucher) return problem(404, "voucher-not-found", "Voucher not found.");
      const actor = operator.user.id;
      if (voucher.status !== "pending_approval") {
        return problem(409, "voucher-not-pending", `Voucher is ${voucher.status}; only pending_approval vouchers can be rejected.`);
      }
      if (actor.trim().toLowerCase() === voucher.requestedBy.trim().toLowerCase()) {
        return problem(403, "maker-checker-violation", "Approver must be a different person from the voucher submitter (maker-checker).");
      }
      const decided = validateVoucherDecision({
        status: voucher.status,
        requestedBy: voucher.requestedBy,
        actorId: actor,
        action: "reject",
        reason,
      });
      if (!decided.ok) return problem(422, "voucher-decision-invalid", decided.errors.join(" "));
      const now = new Date().toISOString();
      const rejected = await financeVoucherStore.update(voucher.id, {
        status: "rejected",
        decidedBy: actor,
        decidedAt: now,
        decisionNote: decided.value.note,
        historyEntry: { action: "rejected", at: now, actor, note: decided.value.note },
      });
      return json({
        voucher: rejected,
        test_data: config.environment !== "production",
        correlation_id: cid,
      });
    } catch (error) {
      return problem(502, "voucher-reject-failed", (error as Error).message);
    }
  }

  const voucherRetryMatch = /^\/v1\/admin\/finance\/vouchers\/([A-Za-z0-9_-]+)\/retry$/.exec(url.pathname);
  if (voucherRetryMatch && req.method === "POST") {
    const operator = await requireAnyRole(req, ["super_admin", "finance_operator"]);
    if ("response" in operator) return operator.response;
    if (!trytonOutbox) {
      return problem(503, "tryton-posting-disabled", "Tryton posting is not enabled in this environment.");
    }
    try {
      const voucher = await financeVoucherStore.get(voucherRetryMatch[1]);
      if (!voucher) return problem(404, "voucher-not-found", "Voucher not found.");
      if (voucher.status !== "failed") {
        return problem(409, "voucher-not-failed", `Voucher is ${voucher.status}; only failed vouchers can be retried.`);
      }
      const posting = voucher.payload.posting as JournalPosting | undefined;
      if (!posting || !posting.reference) {
        return problem(500, "voucher-payload-invalid", "Voucher payload has no posting.");
      }
      const actor = operator.user.id;
      const current = await trytonOutbox.get(posting.reference);
      if (current?.status === "failed") {
        await trytonOutbox.retry(posting.reference);
      }
      await trytonOutbox.postPending(500);
      const entry = await trytonOutbox.get(posting.reference);
      if (entry?.status === "posted") {
        const postedAt = new Date().toISOString();
        const posted = await financeVoucherStore.update(voucher.id, {
          status: "posted",
          outboxReference: posting.reference,
          moveId: entry.moveId,
          moveNumber: entry.moveNumber,
          postedAt,
          lastError: null,
          historyEntry: { action: "posted", at: postedAt, actor, note: `Retry posted move ${entry.moveNumber ?? entry.moveId}` },
        });
        return json({
          voucher: posted,
          entry,
          posted: true,
          test_data: config.environment !== "production",
          correlation_id: cid,
        });
      }
      const errorText = entry?.lastError ?? "Retry did not post the voucher yet.";
      const failedAt = new Date().toISOString();
      const failed = await financeVoucherStore.update(voucher.id, {
        status: "failed",
        lastError: errorText,
        historyEntry: { action: "retry_failed", at: failedAt, actor, note: errorText },
      });
      return json(
        {
          voucher: failed,
          entry,
          posted: false,
          error: errorText,
          test_data: config.environment !== "production",
          correlation_id: cid,
        },
        502,
      );
    } catch (error) {
      return problem(502, "voucher-retry-failed", (error as Error).message);
    }
  }

  const voucherDetailMatch = /^\/v1\/admin\/finance\/vouchers\/([A-Za-z0-9_-]+)$/.exec(url.pathname);
  if (voucherDetailMatch && req.method === "GET") {
    const operator = await requireAnyRole(req, ["super_admin", "finance_operator"]);
    if ("response" in operator) return operator.response;
    try {
      const voucher = await financeVoucherStore.get(voucherDetailMatch[1]);
      if (!voucher) return problem(404, "voucher-not-found", "Voucher not found.");
      const attachments = await financeVoucherStore.listAttachments(voucher.id);
      return json({
        voucher,
        attachments,
        test_data: config.environment !== "production",
        correlation_id: cid,
      });
    } catch (error) {
      return problem(502, "voucher-read-failed", (error as Error).message);
    }
  }

  // ---- Opening stock (0.2) and opening trial balance (0.5) previews ----

  if (url.pathname === "/v1/admin/inventory/opening-stock/preview" && req.method === "POST") {
    const operator = await requireAnyRole(req, ["erp_operator", "finance_operator", "super_admin"]);
    if ("response" in operator) return operator.response;
    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return problem(400, "invalid-request-body", "Expected a JSON body.");
    }
    const content = typeof body.content === "string" ? body.content : "";
    if (!content.trim()) return problem(422, "content-required", "CSV content is required.");
    if (content.length > 2_000_000) {
      return problem(413, "content-too-large", "Opening stock CSV is limited to 2 MB.");
    }
    const defaultCompanyName =
      typeof body.default_company_name === "string" && body.default_company_name.trim()
        ? body.default_company_name.trim()
        : undefined;
    const preview = parseOpeningStockCsv(
      content,
      defaultCompanyName ? { defaultCompanyName } : {},
    );
    return json({
      preview,
      test_data: config.environment !== "production",
      correlation_id: cid,
    });
  }

  if (url.pathname === "/v1/admin/finance/opening-balances/preview" && req.method === "POST") {
    const operator = await requireAnyRole(req, ["finance_operator", "super_admin"]);
    if ("response" in operator) return operator.response;
    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return problem(400, "invalid-request-body", "Expected a JSON body.");
    }
    const content = typeof body.content === "string" ? body.content : "";
    if (!content.trim()) return problem(422, "content-required", "CSV content is required.");
    if (content.length > 2_000_000) {
      return problem(413, "content-too-large", "Opening trial balance CSV is limited to 2 MB.");
    }
    const preview = parseOpeningTrialBalanceCsv(content);
    const company =
      typeof body.company === "string" && body.company.trim() ? body.company.trim() : "BazarBee India";
    const journal =
      typeof body.journal === "string" && body.journal.trim() ? body.journal.trim() : "MISC";
    const dateRaw = typeof body.date === "string" && body.date.trim() ? body.date.trim() : indiaDate();
    const date = validIsoDate(dateRaw);
    if (!date) return problem(422, "invalid-date", "date must be a valid YYYY-MM-DD date.");
    const description = typeof body.description === "string" ? body.description.trim() : "";
    let journalPayload: Record<string, unknown> | null = null;
    let journalErrors: string[] = [];
    if (preview.errors.length === 0) {
      const built = buildOpeningJournalPayload({
        company,
        journal,
        date,
        description,
        lines: preview.lines,
      });
      journalPayload = built.payload ?? null;
      journalErrors = built.errors;
    }
    return json({
      preview,
      journal: journalPayload,
      journal_errors: journalErrors,
      company,
      journal_code: journal,
      date,
      test_data: config.environment !== "production",
      correlation_id: cid,
    });
  }

  // Outbox monitor: list posting failures / queue state for the finance operator.
  if (url.pathname === "/v1/admin/finance/outbox" && req.method === "GET") {
    const operator = await requireAnyRole(req, ["super_admin", "finance_operator"]);
    if ("response" in operator) return operator.response;
    if (!trytonOutbox) {
      return problem(503, "tryton-posting-disabled", "Tryton posting is not enabled in this environment.");
    }
    const rawStatus = (url.searchParams.get("status") ?? "").trim();
    const status =
      rawStatus === "pending" || rawStatus === "posting" || rawStatus === "posted" || rawStatus === "failed"
        ? rawStatus
        : null;
    const limit = Math.min(500, Math.max(1, Number.parseInt(url.searchParams.get("limit") ?? "100", 10) || 100));
    try {
      const [items, counts] = await Promise.all([
        trytonOutbox.list({ limit, status }),
        trytonOutbox.counts(),
      ]);
      return json({
        items,
        counts,
        status_filter: status,
        test_data: config.environment !== "production",
        correlation_id: cid,
      });
    } catch (error) {
      return problem(502, "outbox-list-failed", (error as Error).message);
    }
  }

  // Outbox monitor: move a failed entry back to pending (the drain/worker posts it again).
  if (url.pathname === "/v1/admin/finance/outbox/retry" && req.method === "POST") {
    const operator = await requireAnyRole(req, ["super_admin", "finance_operator"]);
    if ("response" in operator) return operator.response;
    if (!trytonOutbox) {
      return problem(503, "tryton-posting-disabled", "Tryton posting is not enabled in this environment.");
    }
    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return problem(400, "invalid-request-body", "Expected a JSON body.");
    }
    const reference = typeof body.reference === "string" ? body.reference.trim() : "";
    if (!reference) return problem(400, "reference-required", "A posting reference is required.");
    const current = await trytonOutbox.get(reference);
    if (!current) return problem(404, "outbox-entry-not-found");
    if (current.status !== "failed") {
      return problem(409, "not-failed", `Outbox entry is ${current.status}; only failed entries can be retried.`);
    }
    const updated = await trytonOutbox.retry(reference);
    return json({
      entry: updated,
      test_data: config.environment !== "production",
      correlation_id: cid,
    });
  }

  // Drain pending outbox entries (worker fallback / operator action).
  if (url.pathname === "/v1/admin/finance/outbox/drain" && req.method === "POST") {
    const operator = await requireAnyRole(req, ["super_admin", "finance_operator"]);
    if ("response" in operator) return operator.response;
    if (!trytonOutbox) {
      return problem(503, "tryton-posting-disabled", "Tryton posting is not enabled in this environment.");
    }
    try {
      const processed = await trytonOutbox.postPending(500);
      return json({
        processed: processed.length,
        posted: processed.filter(entry => entry.status === "posted").length,
        failed: processed.filter(entry => entry.status === "failed"),
        test_data: config.environment !== "production",
        correlation_id: cid,
      });
    } catch (error) {
      return problem(502, "outbox-drain-failed", (error as Error).message);
    }
  }

  // Import a CSV or MT940 bank statement as a draft Tryton statement.
  if (url.pathname === "/v1/admin/finance/bank-statements/import" && req.method === "POST") {
    const operator = await requireAnyRole(req, ["super_admin", "finance_operator"]);
    if ("response" in operator) return operator.response;
    let body: Record<string, unknown> = {};
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return problem(400, "invalid-request-body", "Expected a JSON body.");
    }
    const companyId = Number(body.company_id);
    const statementJournalId = Number(body.statement_journal_id);
    const format =
      body.format === "csv" || body.format === "mt940" ? body.format : null;
    const content = typeof body.content === "string" ? body.content : "";
    if (!Number.isSafeInteger(companyId) || companyId <= 0) {
      return problem(422, "company-required", "company_id is required.");
    }
    if (!Number.isSafeInteger(statementJournalId) || statementJournalId <= 0) {
      return problem(422, "journal-required", "statement_journal_id is required.");
    }
    if (!format) {
      return problem(422, "format-required", "format must be csv or mt940.");
    }
    if (!content.trim()) {
      return problem(422, "content-required", "The statement file is empty.");
    }
    if (content.length > 2_000_000) {
      return problem(413, "statement-too-large", "Statement files are limited to 2 MB.");
    }
    const importClient = trytonCompanies.clientForId(companyId);
    importClient.setContext({ company: companyId, companies: [companyId] });
    try {
      const statement = await importBankStatement(importClient, {
        companyId,
        statementJournalId,
        format,
        content,
        ...(typeof body.name === "string" && body.name.trim()
          ? { name: body.name.trim() }
          : {}),
        ...(typeof body.date === "string" && body.date.trim()
          ? { date: body.date.trim() }
          : {}),
      });
      return json(
        {
          statement,
          test_data: config.environment !== "production",
          correlation_id: cid,
        },
        201,
      );
    } catch (error) {
      if (error instanceof BankStatementParseError) {
        return problem(400, "bank-statement-parse-failed", error.message);
      }
      return problem(422, "bank-statement-import-failed", (error as Error).message);
    }
  }

  // Admin-vs-Tryton COD dues/receipts reconciliation monitor.
  if (url.pathname === "/v1/admin/finance/reconciliation/cod" && req.method === "GET") {
    const operator = await requireAnyRole(req, ["finance_operator", "super_admin"]);
    if ("response" in operator) return operator.response;
    const period = (url.searchParams.get("period") ?? currentPeriod()).slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(period)) {
      return problem(400, "invalid-period", "period must be YYYY-MM.");
    }
    const companyName = url.searchParams.get("company")?.trim() || "BazarBee India";
    const sellerId = url.searchParams.get("seller_id")?.trim() || undefined;
    try {
      const [dues, receipts] = await Promise.all([
        codStore.listOrderDues({ period, sellerId, limit: 5000 }),
        codStore.listReceipts({ period, sellerId, limit: 5000 }),
      ]);
      const reconciliationClient = trytonCompanies.clientFor(companyName);
      const result = await loadCodReconciliation(reconciliationClient, {
        companyName,
        period,
        dues: dues.map(row => ({
          sellerId: row.seller_id,
          amountMinor: row.amount_due_minor,
        })),
        receipts: receipts.map(row => ({
          sellerId: row.seller_id,
          amountMinor: row.amount_minor,
        })),
      });
      return json({
        ...result,
        test_data: config.environment !== "production",
        correlation_id: cid,
      });
    } catch (error) {
      return problem(502, "reconciliation-failed", (error as Error).message);
    }
  }

  // Bank statement vs GL reconciliation monitor.
  if (url.pathname === "/v1/admin/finance/reconciliation/bank" && req.method === "GET") {
    const operator = await requireAnyRole(req, ["finance_operator", "super_admin"]);
    if ("response" in operator) return operator.response;
    const companyName = url.searchParams.get("company")?.trim() || "BazarBee India";
    const asOf = url.searchParams.get("as_of")?.trim() || undefined;
    try {
      const bankClient = trytonCompanies.clientFor(companyName);
      const result = await loadBankReconciliation(bankClient, {
        companyName,
        ...(asOf ? { asOf } : {}),
      });
      return json({
        ...result,
        test_data: config.environment !== "production",
        correlation_id: cid,
      });
    } catch (error) {
      return problem(502, "bank-reconciliation-failed", (error as Error).message);
    }
  }

  // Trial Balance and P&L from posted Tryton move lines.
  if (url.pathname === "/v1/admin/finance/reports/financials" && req.method === "GET") {
    const operator = await requireAnyRole(req, ["finance_operator", "super_admin"]);
    if ("response" in operator) return operator.response;
    const period = (url.searchParams.get("period") ?? currentPeriod()).slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(period)) {
      return problem(400, "invalid-period", "period must be YYYY-MM.");
    }
    const companyName = url.searchParams.get("company")?.trim() || "BazarBee India";
    const reportClient = trytonCompanies.clientFor(companyName);
    try {
      const reports = await loadFinancialReports(reportClient, {
        companyName,
        period,
      });
      return json({
        ...reports,
        test_data: config.environment !== "production",
        correlation_id: cid,
      });
    } catch (error) {
      return problem(502, "financial-report-failed", (error as Error).message);
    }
  }

  if (url.pathname === "/v1/admin/finance/reports/financials/export" && req.method === "GET") {
    const operator = await requireAnyRole(req, ["finance_operator", "super_admin"]);
    if ("response" in operator) return operator.response;
    const period = (url.searchParams.get("period") ?? currentPeriod()).slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(period)) {
      return problem(400, "invalid-period", "period must be YYYY-MM.");
    }
    const companyName = url.searchParams.get("company")?.trim() || "BazarBee India";
    const format = url.searchParams.get("format") === "pdf" ? "pdf" : "xlsx";
    try {
      const reports = await loadFinancialReports(
        trytonCompanies.clientFor(companyName),
        { companyName, period },
      );
      return attachment(await exportFinancialReports(reports, format));
    } catch (error) {
      return problem(502, "financial-report-export-failed", (error as Error).message);
    }
  }

  // Trading stock valuation, reconciled to the posted inventory GL.
  if (url.pathname === "/v1/admin/finance/reports/stock-valuation" && req.method === "GET") {
    const operator = await requireAnyRole(req, ["finance_operator", "super_admin"]);
    if ("response" in operator) return operator.response;
    const companyName = url.searchParams.get("company")?.trim() || "BazarBee Trading";
    const asOf = url.searchParams.get("as_of")?.trim() || undefined;
    const valuationClient = trytonCompanies.clientFor(companyName);
    try {
      const valuation = await loadStockValuation(valuationClient, {
        companyName,
        ...(asOf ? { asOf } : {}),
      });
      return json({
        ...valuation,
        test_data: config.environment !== "production",
        correlation_id: cid,
      });
    } catch (error) {
      return problem(502, "stock-valuation-failed", (error as Error).message);
    }
  }

  if (url.pathname === "/v1/admin/finance/reports/stock-valuation/export" && req.method === "GET") {
    const operator = await requireAnyRole(req, ["finance_operator", "super_admin"]);
    if ("response" in operator) return operator.response;
    const companyName = url.searchParams.get("company")?.trim() || "BazarBee Trading";
    const asOf = url.searchParams.get("as_of")?.trim() || undefined;
    const format = url.searchParams.get("format") === "pdf" ? "pdf" : "xlsx";
    try {
      const valuation = await loadStockValuation(
        trytonCompanies.clientFor(companyName),
        { companyName, ...(asOf ? { asOf } : {}) },
      );
      return attachment(await exportStockValuation(valuation, format));
    } catch (error) {
      return problem(502, "stock-valuation-export-failed", (error as Error).message);
    }
  }

  // List draft/posted bank statements and their match state for the finance screen.
  if (url.pathname === "/v1/admin/finance/bank-statements" && req.method === "GET") {
    const operator = await requireAnyRole(req, ["super_admin", "finance_operator"]);
    if ("response" in operator) return operator.response;
    const companyId = Number(
      url.searchParams.get("company_id") ?? process.env.TRYTON_BANK_COMPANY_ID ?? 0,
    );
    if (!Number.isSafeInteger(companyId) || companyId <= 0) {
      return problem(
        400,
        "company-required",
        "company_id is required for bank statement reads.",
      );
    }
    const state = url.searchParams.get("state")?.trim() || undefined;
    const limit = Math.min(
      200,
      Math.max(1, Number.parseInt(url.searchParams.get("limit") ?? "50", 10) || 50),
    );
    const listClient = trytonCompanies.clientForId(companyId);
    listClient.setContext({ company: companyId, companies: [companyId] });
    try {
      return json({
        statements: await listBankStatements(listClient, {
          companyId,
          ...(state ? { state } : {}),
          limit,
        }),
        test_data: config.environment !== "production",
        correlation_id: cid,
      });
    } catch (error) {
      return problem(502, "bank-statement-list-failed", (error as Error).message);
    }
  }

  // Match a draft bank statement's lines to posted invoices/bills. Only exact
  // party/account/currency/amount matches are written; ambiguous lines are returned
  // for review and never posted automatically.
  const bankMatch = /^\/v1\/admin\/finance\/bank-statements\/(\d+)\/match$/.exec(url.pathname);
  if (bankMatch && req.method === "POST") {
    const operator = await requireAnyRole(req, ["super_admin", "finance_operator"]);
    if ("response" in operator) return operator.response;
    const statementId = Number(bankMatch[1]);
    let body: Record<string, unknown> = {};
    if (req.headers.get("content-length") !== "0") {
      try {
        body = (await req.json()) as Record<string, unknown>;
      } catch {
        return problem(400, "invalid-request-body", "Expected a JSON body.");
      }
    }
    const integerOption = (name: string, min: number, max: number): number | undefined => {
      const value = body[name];
      if (value === undefined || value === null || value === "") return undefined;
      const parsed = Number(value);
      if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
        throw new Error(`${name} must be an integer between ${min} and ${max}`);
      }
      return parsed;
    };
    let lookbackDays: number | undefined;
    let futureDays: number | undefined;
    try {
      lookbackDays = integerOption("lookback_days", 1, 365);
      futureDays = integerOption("future_days", 0, 30);
    } catch (error) {
      return problem(400, "invalid-match-options", (error as Error).message);
    }
    const companyId = Number(body.company_id ?? 0);
    const matchClient = trytonCompanies.clientForId(companyId);
    if (Number.isSafeInteger(companyId) && companyId > 0) {
      matchClient.setContext({ company: companyId, companies: [companyId] });
    }
    try {
      const result = await matchBankStatement(matchClient, statementId, {
        ...(lookbackDays === undefined ? {} : { lookbackDays }),
        ...(futureDays === undefined ? {} : { futureDays }),
      });
      return json({
        ...result,
        test_data: config.environment !== "production",
        correlation_id: cid,
      });
    } catch (error) {
      if (error instanceof StatementNotFoundError) {
        return problem(404, "bank-statement-not-found", error.message);
      }
      if (error instanceof StatementNotDraftError) {
        return problem(409, "bank-statement-not-draft", error.message);
      }
      return problem(502, "bank-statement-match-failed", (error as Error).message);
    }
  }

  // Advisory rule-window suggestions for draft bank statement lines (never writes).
  const bankSuggestions = /^\/v1\/admin\/finance\/bank-statements\/(\d+)\/suggestions$/.exec(
    url.pathname,
  );
  if (bankSuggestions && req.method === "GET") {
    const operator = await requireAnyRole(req, ["super_admin", "finance_operator"]);
    if ("response" in operator) return operator.response;
    const statementId = Number(bankSuggestions[1]);
    const integerParam = (name: string, min: number, max: number): number | undefined => {
      const raw = url.searchParams.get(name);
      if (raw === null || raw.trim() === "") return undefined;
      const value = Number(raw);
      if (!Number.isInteger(value) || value < min || value > max) {
        throw new Error(`${name} must be an integer between ${min} and ${max}`);
      }
      return value;
    };
    let lookbackDays: number | undefined;
    let futureDays: number | undefined;
    let toleranceMinor: number | undefined;
    try {
      lookbackDays = integerParam("lookback_days", 1, 365);
      futureDays = integerParam("future_days", 0, 30);
      toleranceMinor = integerParam("tolerance_minor", 0, 1_000_000);
    } catch (error) {
      return problem(400, "invalid-suggestion-options", (error as Error).message);
    }
    const companyRaw = url.searchParams.get("company_id");
    let companyId = 0;
    if (companyRaw !== null && companyRaw.trim() !== "") {
      companyId = Number(companyRaw);
      if (!Number.isSafeInteger(companyId) || companyId <= 0) {
        return problem(400, "invalid-company-id", "company_id must be a positive integer.");
      }
    }
    const suggestionClient = trytonCompanies.clientForId(companyId);
    if (companyId > 0) {
      suggestionClient.setContext({ company: companyId, companies: [companyId] });
    }
    try {
      const result = await suggestBankStatementMatches(suggestionClient, statementId, {
        ...(lookbackDays === undefined ? {} : { lookbackDays }),
        ...(futureDays === undefined ? {} : { futureDays }),
        ...(toleranceMinor === undefined ? {} : { toleranceMinor: BigInt(toleranceMinor) }),
      });
      return json({
        ...result,
        test_data: config.environment !== "production",
        correlation_id: cid,
      });
    } catch (error) {
      if (error instanceof StatementNotFoundError) {
        return problem(404, "bank-statement-not-found", error.message);
      }
      if (error instanceof StatementNotDraftError) {
        return problem(409, "bank-statement-not-draft", error.message);
      }
      return problem(502, "bank-statement-suggestions-failed", (error as Error).message);
    }
  }

  // Accept a suggested / manual invoice for one draft statement line (writes related_to).
  const bankMatchLine = /^\/v1\/admin\/finance\/bank-statements\/(\d+)\/match-line$/.exec(
    url.pathname,
  );
  if (bankMatchLine && req.method === "POST") {
    const operator = await requireAnyRole(req, ["super_admin", "finance_operator"]);
    if ("response" in operator) return operator.response;
    let body: Record<string, unknown> = {};
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return problem(400, "invalid-request-body", "Expected a JSON body.");
    }
    const statementId = Number(bankMatchLine[1]);
    const lineId = Number(body.line_id);
    const invoiceId = Number(body.invoice_id);
    if (!Number.isSafeInteger(lineId) || lineId <= 0) {
      return problem(400, "invalid-line-id", "line_id must be a positive integer.");
    }
    if (!Number.isSafeInteger(invoiceId) || invoiceId <= 0) {
      return problem(400, "invalid-invoice-id", "invoice_id must be a positive integer.");
    }
    const companyId = Number(body.company_id ?? 0);
    const lineClient = trytonCompanies.clientForId(companyId);
    if (Number.isSafeInteger(companyId) && companyId > 0) {
      lineClient.setContext({ company: companyId, companies: [companyId] });
    }
    try {
      const result = await matchBankStatementLine(lineClient, statementId, lineId, invoiceId);
      return json({
        ...result,
        test_data: config.environment !== "production",
        correlation_id: cid,
      });
    } catch (error) {
      if (error instanceof StatementNotFoundError) {
        return problem(404, "bank-statement-not-found", error.message);
      }
      if (error instanceof StatementNotDraftError) {
        return problem(409, "bank-statement-not-draft", error.message);
      }
      if (error instanceof StatementLineMatchError) {
        return problem(error.status, error.code, error.message);
      }
      return problem(502, "bank-statement-match-line-failed", (error as Error).message);
    }
  }

  // ---- RFQ → supplier quotation comparison → award-to-PO (Phase 3.4) ----

  if (url.pathname === "/v1/admin/procurement/rfqs" && req.method === "GET") {
    const operator = await requireAnyRole(req, [
      "marketplace_operator",
      "erp_operator",
      "finance_operator",
      "super_admin",
    ]);
    if ("response" in operator) return operator.response;
    const statusRaw = (url.searchParams.get("status") ?? "").trim();
    const statuses = ["open", "quoted", "awarded", "cancelled"];
    if (statusRaw && !statuses.includes(statusRaw)) {
      return problem(400, "invalid-status", `status must be one of: ${statuses.join(", ")}.`);
    }
    const parsedLimit = Number.parseInt(url.searchParams.get("limit") ?? "100", 10);
    const limit = Math.max(1, Math.min(Number.isFinite(parsedLimit) ? parsedLimit : 100, 500));
    try {
      const items = await rfqStore.list(
        statusRaw ? (statusRaw as RfqStatus) : null,
        limit,
      );
      return json({
        items,
        count: items.length,
        test_data: config.environment !== "production",
        correlation_id: cid,
      });
    } catch (error) {
      return problem(502, "rfq-list-failed", (error as Error).message);
    }
  }

  if (url.pathname === "/v1/admin/procurement/rfqs" && req.method === "POST") {
    const operator = await requireAnyRole(req, ["erp_operator", "super_admin"]);
    if ("response" in operator) return operator.response;
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return problem(400, "invalid-request-body", "Expected a JSON body.");
    }
    const built = validateRfqInput(body);
    if (!built.ok) return problem(422, "rfq-invalid", built.errors.join(" "));
    try {
      const { seq, number } = await rfqStore.nextNumber();
      const rfq = await rfqStore.insert({
        seq,
        number,
        title: built.value.title,
        notes: built.value.notes,
        requiredBy: built.value.requiredBy,
        lines: built.value.lines,
        createdBy: operator.user.email ?? operator.user.id ?? null,
      });
      return json(
        {
          rfq,
          test_data: config.environment !== "production",
          correlation_id: cid,
        },
        201,
      );
    } catch (error) {
      return problem(502, "rfq-create-failed", (error as Error).message);
    }
  }

  const rfqComparisonMatch = /^\/v1\/admin\/procurement\/rfqs\/([A-Za-z0-9_-]+)\/comparison$/.exec(
    url.pathname,
  );
  if (rfqComparisonMatch && req.method === "GET") {
    const operator = await requireAnyRole(req, [
      "marketplace_operator",
      "erp_operator",
      "finance_operator",
      "super_admin",
    ]);
    if ("response" in operator) return operator.response;
    try {
      const rfq = await rfqStore.get(rfqComparisonMatch[1]);
      if (!rfq) return problem(404, "rfq-not-found", "RFQ not found.");
      const quotes = await rfqStore.listQuotes(rfq.id);
      const asOf = url.searchParams.get("as_of")?.trim() || indiaDate();
      const comparison = compareQuotes(rfq, quotes, { asOf });
      return json({
        rfq_id: rfq.id,
        rfq_number: rfq.number,
        status: rfq.status,
        comparison,
        quotes,
        test_data: config.environment !== "production",
        correlation_id: cid,
      });
    } catch (error) {
      return problem(502, "rfq-comparison-failed", (error as Error).message);
    }
  }

  const rfqQuotesMatch = /^\/v1\/admin\/procurement\/rfqs\/([A-Za-z0-9_-]+)\/quotes$/.exec(
    url.pathname,
  );
  if (rfqQuotesMatch && req.method === "POST") {
    const operator = await requireAnyRole(req, ["erp_operator", "super_admin"]);
    if ("response" in operator) return operator.response;
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return problem(400, "invalid-request-body", "Expected a JSON body.");
    }
    try {
      const rfq = await rfqStore.get(rfqQuotesMatch[1]);
      if (!rfq) return problem(404, "rfq-not-found", "RFQ not found.");
      if (rfq.status === "awarded" || rfq.status === "cancelled") {
        return problem(409, "rfq-closed", `RFQ ${rfq.number} is ${rfq.status}; quotes can no longer be added.`);
      }
      const built = validateQuoteInput(body, rfq.lines);
      if (!built.ok) return problem(422, "quote-invalid", built.errors.join(" "));
      const { quote, created } = await rfqStore.upsertQuote({
        rfqId: rfq.id,
        supplierCode: built.value.supplierCode,
        supplierName: built.value.supplierName,
        leadTimeDays: built.value.leadTimeDays,
        validUntil: built.value.validUntil,
        notes: built.value.notes,
        lines: built.value.lines,
        totalMinor: built.value.totalMinor,
        createdBy: operator.user.email ?? operator.user.id ?? null,
      });
      const quotes = await rfqStore.listQuotes(rfq.id);
      const comparison = compareQuotes(rfq, quotes, { asOf: indiaDate() });
      return json(
        {
          quote,
          created,
          comparison,
          test_data: config.environment !== "production",
          correlation_id: cid,
        },
        created ? 201 : 200,
      );
    } catch (error) {
      return problem(502, "rfq-quote-failed", (error as Error).message);
    }
  }

  const rfqAwardMatch = /^\/v1\/admin\/procurement\/rfqs\/([A-Za-z0-9_-]+)\/award$/.exec(
    url.pathname,
  );
  if (rfqAwardMatch && req.method === "POST") {
    const operator = await requireAnyRole(req, ["erp_operator", "super_admin"]);
    if ("response" in operator) return operator.response;
    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return problem(400, "invalid-request-body", "Expected a JSON body.");
    }
    const quoteId = typeof body.quote_id === "string" ? body.quote_id.trim() : "";
    if (!quoteId) return problem(400, "quote-id-required", "quote_id is required.");
    try {
      const rfq = await rfqStore.get(rfqAwardMatch[1]);
      if (!rfq) return problem(404, "rfq-not-found", "RFQ not found.");
      if (rfq.status === "awarded") {
        return json(
          {
            error: "rfq-already-awarded",
            message: `RFQ ${rfq.number} is already awarded.`,
            detail: `RFQ ${rfq.number} is already awarded.`,
            rfq,
            award_result: rfq.awardResult,
            test_data: config.environment !== "production",
            correlation_id: cid,
          },
          409,
        );
      }
      const quote = await rfqStore.getQuote(quoteId);
      if (!quote) return problem(404, "quote-not-found", "Quote not found.");
      if (quote.rfqId !== rfq.id) {
        return problem(422, "quote-rfq-mismatch", "Quote does not belong to this RFQ.");
      }
      const decided = awardQuote(rfq, quote as RfqQuoteView, {
        asOf: indiaDate(),
        allowExpired: body.allow_expired === true,
      });
      if (!decided.ok) {
        return problem(422, "award-invalid", decided.errors.join(" "));
      }
      const award = decided.value;
      const references = award.lines.map((_, index) => `${rfq.number}-L${index + 1}`);
      let purchases;
      try {
        purchases = await tradingErp.createPurchaseOrders({
          supplierCode: award.supplierCode,
          date: new Date().toISOString().slice(0, 10),
          references,
          lines: award.lines.map((line) => ({
            sku: line.sku,
            quantity: line.quantity,
            unitPrice: line.unitPrice,
          })),
        });
      } catch (error) {
        return problem(502, "award-po-failed", (error as Error).message);
      }
      const awardResult = {
        quoteId: award.quoteId,
        supplierCode: award.supplierCode,
        supplierName: award.supplierName,
        totalMinor: award.totalMinor,
        allowExpiredUsed: award.allowExpiredUsed,
        awardedAt: new Date().toISOString(),
        awardedBy: operator.user.email ?? operator.user.id ?? null,
        lines: award.lines,
        purchases: purchases.map((purchase) => ({
          id: purchase.id,
          number: purchase.number,
          reference: purchase.reference,
          state: purchase.state,
          totalAmount: purchase.totalAmount,
          lines: purchase.lines,
        })),
      };
      const updated = await rfqStore.award(rfq.id, quote.id, awardResult);
      if (!updated) {
        return json(
          {
            error: "rfq-already-awarded",
            message: "RFQ was awarded concurrently; purchase orders were created idempotently by reference.",
            detail: "RFQ was awarded concurrently; purchase orders were created idempotently by reference.",
            rfq: await rfqStore.get(rfq.id),
            award_result: awardResult,
            test_data: config.environment !== "production",
            correlation_id: cid,
          },
          409,
        );
      }
      return json({
        rfq: updated,
        award: awardResult,
        test_data: config.environment !== "production",
        correlation_id: cid,
      });
    } catch (error) {
      return problem(502, "rfq-award-failed", (error as Error).message);
    }
  }

  const rfqDetailMatch = /^\/v1\/admin\/procurement\/rfqs\/([A-Za-z0-9_-]+)$/.exec(
    url.pathname,
  );
  if (rfqDetailMatch && req.method === "GET") {
    const operator = await requireAnyRole(req, [
      "marketplace_operator",
      "erp_operator",
      "finance_operator",
      "super_admin",
    ]);
    if ("response" in operator) return operator.response;
    try {
      const rfq = await rfqStore.get(rfqDetailMatch[1]);
      if (!rfq) return problem(404, "rfq-not-found", "RFQ not found.");
      const quotes = await rfqStore.listQuotes(rfq.id);
      const asOf = url.searchParams.get("as_of")?.trim() || indiaDate();
      const comparison = compareQuotes(rfq, quotes, { asOf });
      return json({
        rfq,
        quotes,
        comparison,
        test_data: config.environment !== "production",
        correlation_id: cid,
      });
    } catch (error) {
      return problem(502, "rfq-detail-failed", (error as Error).message);
    }
  }

  // Admin procurement: purchase orders are created in Tryton, received through the
  // native stock moves, and the resulting supplier bill is posted by finance.
  if (url.pathname === "/v1/admin/procurement/purchases") {
    const operator = await requireAnyRole(req, [
      "marketplace_operator",
      "erp_operator",
      "super_admin",
    ]);
    if ("response" in operator) return operator.response;
    if (req.method === "GET") {
      const limit = Math.min(
        200,
        Math.max(1, Number.parseInt(url.searchParams.get("limit") ?? "100", 10) || 100),
      );
      try {
        return json({
          purchases: await tradingErp.listPurchases(limit),
          test_data: config.environment !== "production",
          correlation_id: cid,
        });
      } catch (error) {
        return problem(502, "procurement-list-failed", (error as Error).message);
      }
    }
    if (req.method === "POST") {
      let body: Record<string, unknown> = {};
      try {
        body = (await req.json()) as Record<string, unknown>;
      } catch {
        return problem(400, "invalid-request-body", "Expected a JSON body.");
      }
      const supplierCode =
        typeof body.supplier_code === "string" ? body.supplier_code.trim() : "";
      const sku = typeof body.sku === "string" ? body.sku.trim() : "";
      const quantity = Number(body.quantity);
      const unitPrice =
        typeof body.unit_price === "number"
          ? String(body.unit_price)
          : typeof body.unit_price === "string"
            ? body.unit_price.trim()
            : "";
      try {
        const purchase = await tradingErp.createPurchase({
          supplierCode,
          sku,
          quantity,
          unitPrice,
          ...(typeof body.date === "string" && body.date.trim()
            ? { date: body.date.trim() }
            : {}),
          ...(typeof body.reference === "string" && body.reference.trim()
            ? { reference: body.reference.trim() }
            : {}),
        });
        return json(
          {
            purchase,
            test_data: config.environment !== "production",
            correlation_id: cid,
          },
          201,
        );
      } catch (error) {
        return problem(422, "procurement-create-failed", (error as Error).message);
      }
    }
    return problem(405, "method-not-allowed", "Use GET or POST.");
  }

  const procurementDetail = /^\/v1\/admin\/procurement\/purchases\/(\d+)$/.exec(
    url.pathname,
  );
  if (procurementDetail && req.method === "GET") {
    const operator = await requireAnyRole(req, [
      "marketplace_operator",
      "erp_operator",
      "super_admin",
    ]);
    if ("response" in operator) return operator.response;
    try {
      const purchaseId = Number(procurementDetail[1]);
      const purchase = await tradingErp.getPurchase(purchaseId);
      const grns = await grnStore.listByPurchase(purchaseId).catch(() => []);
      return json({
        purchase,
        grns,
        test_data: config.environment !== "production",
        correlation_id: cid,
      });
    } catch (error) {
      const message = (error as Error).message;
      return problem(
        /not found|doesn.t exist|does not exist|trying to read record/i.test(message) ? 404 : 502,
        "purchase-detail-failed",
        message,
      );
    }
  }

  // Goods Receipt Note (Phase 3.2): partial receipts with QC accept/reject.
  const procurementGrn = /^\/v1\/admin\/procurement\/purchases\/(\d+)\/grn$/.exec(
    url.pathname,
  );
  if (procurementGrn && req.method === "GET") {
    const operator = await requireAnyRole(req, [
      "marketplace_operator",
      "erp_operator",
      "super_admin",
    ]);
    if ("response" in operator) return operator.response;
    const purchaseId = Number(procurementGrn[1]);
    try {
      const context = await tradingErp.getPurchaseForGrn(purchaseId);
      const grns = await grnStore.listByPurchase(purchaseId);
      return json({
        purchase: {
          id: context.purchaseId,
          number: context.number,
          reference: context.reference,
          supplier_code: context.supplierCode,
          supplier_name: context.supplierName,
          state: context.state,
          shipment_state: context.shipmentState,
          invoice_state: context.invoiceState,
          lines: context.lines.map((line) => ({
            line_id: line.lineId,
            sku: line.sku,
            product_name: line.productName,
            ordered_qty: line.orderedQty,
            accepted_qty: line.previouslyAcceptedQty,
            pending_move_qty: line.pendingMoveQty,
            unit: line.unit,
            unit_price: line.unitPrice,
            unit_price_minor: line.unitPriceMinor,
          })),
        },
        grns,
        accepted_by_line: Object.fromEntries(
          context.lines.map((line) => [line.lineId, line.previouslyAcceptedQty]),
        ),
        test_data: config.environment !== "production",
        correlation_id: cid,
      });
    } catch (error) {
      const message = (error as Error).message;
      return problem(
        /not found|trying to read record/i.test(message) ? 404 : 502,
        "procurement-grn-list-failed",
        message,
      );
    }
  }

  if (procurementGrn && req.method === "POST") {
    const operator = await requireAnyRole(req, ["erp_operator", "super_admin"]);
    if ("response" in operator) return operator.response;
    const purchaseId = Number(procurementGrn[1]);
    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return problem(400, "invalid-request-body", "Expected a JSON body.");
    }
    try {
      const context = await tradingErp.getPurchaseForGrn(purchaseId);
      const built = buildGrnPlan(body, tradingErp.poLinesForGrn(context));
      if (!built.ok) {
        return problem(422, "grn-invalid", built.errors.join(" "));
      }
      const plan = built.plan;
      if (body.dry_run === true || body.preview === true) {
        return json({
          preview: plan,
          purchase_id: purchaseId,
          dry_run: true,
          test_data: config.environment !== "production",
          correlation_id: cid,
        });
      }
      const { seq, number } = await grnStore.nextNumber();
      let moveIds: number[] = [];
      const acceptedLines = plan.lines.filter((line) => line.acceptedQty > 0);
      if (acceptedLines.length) {
        const receipt = await tradingErp.postGrnReceipt({
          purchaseId,
          grnNumber: number,
          date: plan.date,
          lines: acceptedLines.map((line) => ({
            purchaseLineId: line.purchaseLineId,
            acceptedQty: line.acceptedQty,
          })),
        });
        moveIds = receipt.moveIds;
      }
      const grn = await grnStore.insert({
        seq,
        number,
        purchaseId,
        date: plan.date,
        supplierCode: context.supplierCode,
        supplierName: context.supplierName,
        company: TRADING_COMPANY,
        tolerancePercent: plan.tolerancePercent,
        totals: plan.totals,
        lines: plan.lines,
        trytonMoveIds: moveIds,
        notes: plan.notes,
        createdBy: operator.user.email ?? operator.user.id ?? null,
      });
      const purchase = await tradingErp.getPurchase(purchaseId);
      return json(
        {
          grn,
          purchase,
          dry_run: false,
          test_data: config.environment !== "production",
          correlation_id: cid,
        },
        201,
      );
    } catch (error) {
      const message = (error as Error).message;
      return problem(
        /not found|trying to read record/i.test(message) ? 404 : 502,
        "procurement-grn-failed",
        message,
      );
    }
  }

  // 3-way match (Phase 3.3): PO ↔ GRN accepted ↔ vendor bill.
  const procurementMatch = /^\/v1\/admin\/procurement\/purchases\/(\d+)\/three-way-match$/.exec(
    url.pathname,
  );
  if (procurementMatch && req.method === "GET") {
    const operator = await requireAnyRole(req, [
      "marketplace_operator",
      "erp_operator",
      "finance_operator",
      "super_admin",
    ]);
    if ("response" in operator) return operator.response;
    const purchaseId = Number(procurementMatch[1]);
    const qtyTolRaw = url.searchParams.get("qty_tolerance_percent");
    const priceTolRaw = url.searchParams.get("price_tolerance_percent");
    const qtyTol = qtyTolRaw === null || qtyTolRaw === "" ? 0 : Number(qtyTolRaw);
    const priceTol = priceTolRaw === null || priceTolRaw === "" ? 0 : Number(priceTolRaw);
    try {
      const input = await tradingErp.getThreeWayMatchInput(purchaseId, {
        qtyTolerancePercent: Number.isFinite(qtyTol) ? qtyTol : 0,
        priceTolerancePercent: Number.isFinite(priceTol) ? priceTol : 0,
      });
      const match = buildThreeWayMatch(input);
      const grns = await grnStore.listByPurchase(purchaseId);
      return json({
        match,
        grns: grns.map((grn) => ({
          id: grn.id,
          number: grn.number,
          date: grn.date,
          totals: grn.totals,
          lines: grn.lines,
        })),
        test_data: config.environment !== "production",
        correlation_id: cid,
      });
    } catch (error) {
      const message = (error as Error).message;
      return problem(
        /not found|trying to read record/i.test(message) ? 404 : 502,
        "three-way-match-failed",
        message,
      );
    }
  }

  const procurementReceive = /^\/v1\/admin\/procurement\/purchases\/(\d+)\/receive$/.exec(
    url.pathname,
  );
  if (procurementReceive && req.method === "POST") {
    const operator = await requireAnyRole(req, ["erp_operator", "super_admin"]);
    if ("response" in operator) return operator.response;
    try {
      const purchase = await tradingErp.receivePurchase(Number(procurementReceive[1]));
      return json({
        purchase,
        test_data: config.environment !== "production",
        correlation_id: cid,
      });
    } catch (error) {
      return problem(502, "procurement-receive-failed", (error as Error).message);
    }
  }

  const procurementBill = /^\/v1\/admin\/procurement\/purchases\/(\d+)\/bill$/.exec(
    url.pathname,
  );
  if (procurementBill && req.method === "POST") {
    const operator = await requireAnyRole(req, ["finance_operator", "super_admin"]);
    if ("response" in operator) return operator.response;
    const purchaseId = Number(procurementBill[1]);
    let body: Record<string, unknown> = {};
    const rawBody = await req.text().catch(() => "");
    if (rawBody.trim()) {
      try {
        body = JSON.parse(rawBody) as Record<string, unknown>;
      } catch {
        return problem(400, "invalid-request-body", "Expected a JSON body.");
      }
    }
    const qtyTolRaw = body.qty_tolerance_percent;
    const priceTolRaw = body.price_tolerance_percent;
    const qtyTol =
      qtyTolRaw === undefined || qtyTolRaw === null || qtyTolRaw === ""
        ? 0
        : Number(qtyTolRaw);
    const priceTol =
      priceTolRaw === undefined || priceTolRaw === null || priceTolRaw === ""
        ? 0
        : Number(priceTolRaw);
    const overrideReason =
      typeof body.override_reason === "string" ? body.override_reason.trim() : "";
    try {
      const matchInput = await tradingErp.getThreeWayMatchInput(purchaseId, {
        qtyTolerancePercent: Number.isFinite(qtyTol) ? qtyTol : 0,
        priceTolerancePercent: Number.isFinite(priceTol) ? priceTol : 0,
      });
      const match = buildThreeWayMatch(matchInput);
      const codes = [...new Set(match.mismatches.map((m) => m.code))];
      const onlyPriceMismatch = codes.length > 0 && codes.every((code) => code === "price_mismatch");
      let override: { reason: string; mismatches: typeof match.mismatches } | null = null;
      if (match.blocking) {
        if (onlyPriceMismatch && overrideReason.length >= 4) {
          override = { reason: overrideReason, mismatches: match.mismatches };
          console.warn(
            `[procurement] bill posting override for purchase ${purchaseId}: ${overrideReason}`,
          );
        } else if (onlyPriceMismatch) {
          const detail =
            "Bill unit price differs from the purchase order price; provide override_reason (4+ chars) to post with a documented override.";
          return json(
            {
              error: "three-way-match-failed",
              message: detail,
              detail,
              match,
              test_data: config.environment !== "production",
              correlation_id: cid,
            },
            409,
          );
        } else {
          const detail = `PO/GRN/bill mismatch: ${match.mismatches
            .map((m) => m.message)
            .join("; ")}`;
          return json(
            {
              error: "three-way-match-failed",
              message: detail,
              detail,
              match,
              test_data: config.environment !== "production",
              correlation_id: cid,
            },
            409,
          );
        }
      }
      const purchase = await tradingErp.postPurchaseBill(purchaseId);
      return json({
        purchase,
        match,
        ...(override ? { override } : {}),
        test_data: config.environment !== "production",
        correlation_id: cid,
      });
    } catch (error) {
      const message = (error as Error).message;
      return problem(
        /not found|trying to read record/i.test(message) ? 404 : 502,
        "procurement-bill-failed",
        message,
      );
    }
  }

  const procurementPay = /^\/v1\/admin\/procurement\/purchases\/(\d+)\/pay$/.exec(
    url.pathname,
  );
  if (procurementPay && req.method === "POST") {
    const operator = await requireAnyRole(req, ["finance_operator", "super_admin"]);
    if ("response" in operator) return operator.response;
    try {
      const payment = await tradingErp.payPurchaseBill(Number(procurementPay[1]));
      return json({
        payment,
        test_data: config.environment !== "production",
        correlation_id: cid,
      });
    } catch (error) {
      return problem(502, "procurement-payment-failed", (error as Error).message);
    }
  }

  // Per-order commission override. Applies to one seller on one COD order, with a reason.
  if (
    url.pathname === "/v1/admin/cod/commission" &&
    (req.method === "POST" || req.method === "DELETE")
  ) {
    const operator = await requireOperator(req);
    if ("response" in operator) return operator.response;
    let body: Record<string, unknown> = {};
    if (req.method === "POST") {
      try {
        body = (await req.json()) as Record<string, unknown>;
      } catch {
        return problem(400, "invalid-request-body", "Expected a JSON body.");
      }
    }
    const orderGroupId = String(
      body.order_group_id ?? url.searchParams.get("order_group_id") ?? "",
    ).trim();
    const sellerId = String(body.seller_id ?? url.searchParams.get("seller_id") ?? "").trim();
    if (!orderGroupId || !sellerId) {
      return problem(400, "order-and-seller-required", "order_group_id and seller_id are required.");
    }
    const record = await correlation.getByOrderGroup(orderGroupId);
    if (!record) return problem(404, "order-not-found", "That order group does not exist.");
    const group = record.medusa_order_group ?? {};
    const groupLines = Array.isArray(group.lines)
      ? (group.lines as Array<Record<string, unknown>>)
      : [];
    if (!groupLines.some((line) => line.seller_id === sellerId)) {
      return problem(400, "seller-not-on-order", "That seller has no line on this order.");
    }
    let commission: Record<string, unknown> | null = null;
    if (req.method === "DELETE") {
      await codStore.clearOrderCommission(orderGroupId, sellerId);
    } else {
      const commissionBps = Math.round(Number(body.commission_bps ?? -1));
      const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 500) : "";
      if (!Number.isFinite(commissionBps) || commissionBps < 0 || commissionBps > 10000) {
        return problem(400, "invalid-commission", "commission_bps must be between 0 and 10000.");
      }
      if (reason.length < 3) {
        return problem(400, "reason-required", "A reason is required for a per-order commission.");
      }
      const approval = await codStore.createApproval({
        actionType: "commission_override",
        orderGroupId,
        sellerId,
        payload: { commission_bps: commissionBps, reason },
        requestedBy: operator.user.id,
      });
      return json(
        {
          approval_required: true,
          approval,
          test_data: config.environment !== "production",
          correlation_id: cid,
        },
        202,
      );
    }
    // If cash was already recorded, reprice this order so the ledger and statement agree.
    const collection = await codStore.getCollectionByOrderGroup(orderGroupId);
    const policy = await codStore.getPolicy(sellerId);
    const closedPeriod = collection?.collected_at
      ? new Date(collection.collected_at).toISOString().slice(0, 7)
      : null;
    if (closedPeriod && (await codStore.isPeriodClosed(closedPeriod))) {
      return problem(409, "period-closed", `COD dues for ${closedPeriod} are closed.`);
    }
    let recomputed = false;
    if (collection && collection.status !== "pending" && policy) {
      await postCodDues({
        orderGroupId,
        record,
        sellerId,
        policy,
        status: collection.status,
      });
      recomputed = true;
    }
    return json({
      commission,
      due: await codStore.getOrderDue(orderGroupId, sellerId),
      recomputed,
      seller_id: sellerId,
      order_group_id: orderGroupId,
      test_data: config.environment !== "production",
      correlation_id: cid,
    });
  }

  const adminShipment = url.pathname.match(/^\/v1\/admin\/shipments\/([^/]+)$/);
  if (adminShipment && req.method === "GET") {
    const operator = await requireOperator(req);
    if ("response" in operator) return operator.response;
    const shipment = await logistics.get(adminShipment[1]);
    if (!shipment) return problem(404, "shipment-not-found");
    return json({
      shipment,
      events: await logistics.listEvents(shipment.id),
      environment: config.environment,
      test_data: true,
      correlation_id: cid,
    });
  }

  const adminShipmentStatus = url.pathname.match(
    /^\/v1\/admin\/shipments\/([^/]+)\/status$/,
  );
  if (adminShipmentStatus && req.method === "POST") {
    const operator = await requireOperator(req);
    if ("response" in operator) return operator.response;
    let body: ManualShipmentStatusBody;
    try {
      body = (await req.json()) as typeof body;
    } catch {
      return problem(400, "invalid-request-body", "Expected a JSON body.");
    }
    const validation = validateManualShipmentBody(body, true);
    if (validation instanceof Response) return validation;
    const shipment = await logistics.get(adminShipmentStatus[1]);
    if (!shipment) return problem(404, "shipment-not-found");
    const deliveredLines = (body.delivered_lines ?? []).map((line) => ({
      lineKey: String(line.line_key ?? ""),
      deliveredQty: Number(line.delivered_qty ?? 0),
    }));
    const auditId = await privilegedAudit.start({
      actorUserId: operator.user.id,
      actorRoles: operator.authorization.roles,
      businessAccountId: operator.authorization.businessAccountId,
      sellerId: shipment.sellerId,
      method: "POST",
      path: url.pathname,
      correlationId: cid,
    });
    try {
      const idempotencyKey = body.operation_key?.trim() ||
        req.headers.get("idempotency-key")?.trim() ||
        `admin:${randomUUID()}`;
      const result = await shipmentStore.transitionManual({
        shipmentId: shipment.id,
        expectedVersion: Number(body.expected_version),
        idempotencyKey,
        status: validation.status,
        occurredAt: body.occurred_at ?? new Date().toISOString(),
        actorId: operator.user.id,
        actorRole: operator.authorization.roles.includes("super_admin")
          ? "super_admin"
          : "marketplace_operator",
        source: "admin_console",
        reason: body.reason?.trim() ?? null,
        note: body.note?.trim() ?? null,
        attemptNumber: body.attempt_number ?? null,
        attemptReason: body.attempt_reason?.trim() ?? null,
        nextAction: body.next_action?.trim() ?? null,
        revisedDeliveryAt: body.revised_delivery_at ?? null,
        notifyCustomer: body.notify_customer ?? false,
        deliveredLines,
        proofRef: body.proof_ref?.trim() ?? null,
      });
      if (!result.duplicate) {
        await events.append({
          event_type: "shipment.status_changed",
          aggregate_type: "order_group",
          aggregate_id: shipment.orderGroupId,
          correlation_id: cid,
          payload: {
            shipment_id: shipment.id,
            status: result.event.status,
            previous_status: shipment.status,
            version: result.shipment.version,
            seller_id: shipment.sellerId,
            acting_for_seller_id: shipment.sellerId,
            reason: body.reason?.trim(),
            source: "admin_console",
          },
        });
      }
      await privilegedAudit.complete(auditId, 200);
      return json({
        shipment: result.shipment,
        event: result.event,
        duplicate: result.duplicate,
        status_changed: result.statusChanged,
        environment: config.environment,
        test_data: true,
        correlation_id: cid,
      }, result.duplicate ? 200 : 201);
    } catch (error) {
      const code = (error as { code?: string }).code;
      const status = code === "shipment-not-found"
        ? 404
        : code === "shipment-version-conflict" ||
            code === "invalid-shipment-transition"
          ? 409
          : 400;
      await privilegedAudit.complete(auditId, status);
      return problem(status, code ?? "shipment-transition-failed", (error as Error).message);
    }
  }

  const deliveryEvidence = url.pathname.match(
    /^\/v1\/admin\/shipments\/([^/]+)\/delivery-evidence$/,
  );
  if (deliveryEvidence && req.method === "POST") {
    const operator = await requireOperator(req);
    if ("response" in operator) return operator.response;
    let body: {
      proof_ref?: string;
      delivered_at?: string;
      delivered_lines?: Array<{ line_key?: string; delivered_qty?: number }>;
    };
    try {
      body = (await req.json()) as typeof body;
    } catch {
      return problem(400, "invalid-request-body", "Expected a JSON body.");
    }
    if (!body.proof_ref?.trim()) {
      return problem(400, "proof-ref-required", "A proof reference is required.");
    }
    const shipment = await logistics.get(deliveryEvidence[1]);
    if (!shipment) return problem(404, "shipment-not-found");
    const deliveredLines = (body.delivered_lines ?? []).map((line) => ({
      lineKey: String(line.line_key ?? ""),
      deliveredQty: Number(line.delivered_qty ?? 0),
    }));
    if (
      deliveredLines.length === 0 ||
      deliveredLines.some((line) => !line.lineKey || line.deliveredQty <= 0)
    ) {
      return problem(
        400,
        "delivery-lines-required",
        "At least one positive delivered quantity is required.",
      );
    }
    const auditId = await privilegedAudit.start({
      actorUserId: operator.user.id,
      actorRoles: operator.authorization.roles,
      businessAccountId: operator.authorization.businessAccountId,
      sellerId: shipment.sellerId,
      method: "POST",
      path: url.pathname,
      correlationId: cid,
    });
    try {
      const result = await logistics.deliver({
        shipmentId: shipment.id,
        proofRef: body.proof_ref.trim(),
        deliveredAt: body.delivered_at,
        deliveredLines,
      });
      const updated = await logistics.get(shipment.id);
      if (!result.duplicate) {
        await events.append({
          event_type: "shipment.status_changed",
          aggregate_type: "order_group",
          aggregate_id: shipment.orderGroupId,
          correlation_id: cid,
          payload: {
            shipment_id: shipment.id,
            status: result.event.status,
            previous_status: shipment.status,
            seller_id: shipment.sellerId,
            acting_for_seller_id: shipment.sellerId,
            proof_ref: body.proof_ref.trim(),
            source: "admin_console",
          },
        });
      }
      await privilegedAudit.complete(auditId, 200);
      return json({
        shipment: updated,
        event: result.event,
        duplicate: result.duplicate,
        status_changed: result.statusChanged,
        environment: config.environment,
        test_data: true,
        correlation_id: cid,
      });
    } catch (error) {
      const code = (error as { code?: string }).code;
      const status = code === "delivery-evidence-required" ||
          code === "invalid-delivered-lines"
        ? 400
        : 500;
      await privilegedAudit.complete(auditId, status);
      if (status === 400) {
        return problem(400, code as string, (error as Error).message);
      }
      throw error;
    }
  }

  const simulateShipment = url.pathname.match(/^\/v1\/admin\/shipments\/([^/]+)\/simulate-event$/);
  if (simulateShipment && req.method === "POST") {
    const operator = await requireOperator(req);
    if ("response" in operator) return operator.response;
    let body: {
      scenario?: string;
      proof_ref?: string;
      delivered_lines?: Array<{ line_key?: string; delivered_qty?: number }>;
    };
    try {
      body = (await req.json()) as typeof body;
    } catch {
      return problem(400, "invalid-request-body", "Expected a JSON body.");
    }
    const scenarios = ["failed_attempt", "delay", "damaged", "lost", "rto", "duplicate", "out_of_order"] as const;
    if (!body.scenario || !scenarios.includes(body.scenario as (typeof scenarios)[number])) {
      return problem(400, "invalid-scenario", `Scenario must be one of ${scenarios.join(", ")}.`);
    }
    const auditId = await privilegedAudit.start({
      actorUserId: operator.user.id,
      actorRoles: operator.authorization.roles,
      businessAccountId: operator.authorization.businessAccountId,
      method: "POST",
      path: url.pathname,
      correlationId: cid,
    });
    try {
      const shipment = await logistics.get(simulateShipment[1]);
      if (!shipment) {
        await privilegedAudit.complete(auditId, 404);
        return problem(404, "shipment-not-found");
      }
      const result = await logistics.simulate({
        shipmentId: shipment.id,
        scenario: body.scenario as (typeof scenarios)[number],
        proofRef: body.proof_ref,
        deliveredLines: (body.delivered_lines ?? []).map((line) => ({
          lineKey: String(line.line_key ?? ""),
          deliveredQty: Number(line.delivered_qty ?? 0),
        })),
      });
      await events.append({
        event_type: "shipment.status_changed",
        aggregate_type: "order_group",
        aggregate_id: shipment.orderGroupId,
        correlation_id: cid,
        payload: {
          shipment_id: shipment.id,
          status: result.event.status,
          simulated: true,
          scenario: body.scenario,
        },
      });
      await privilegedAudit.complete(auditId, 200);
      return json({
        shipment: await logistics.get(shipment.id),
        event: result.event,
        duplicate: result.duplicate,
        status_changed: result.statusChanged,
        environment: config.environment,
        test_data: true,
        correlation_id: cid,
      });
    } catch (error) {
      await privilegedAudit.complete(auditId, 500);
      throw error;
    }
  }

  const reconcileShipment = url.pathname.match(/^\/v1\/admin\/shipments\/([^/]+)\/reconcile$/);
  if (reconcileShipment && req.method === "POST") {
    const operator = await requireOperator(req);
    if ("response" in operator) return operator.response;
    const auditId = await privilegedAudit.start({
      actorUserId: operator.user.id,
      actorRoles: operator.authorization.roles,
      businessAccountId: operator.authorization.businessAccountId,
      method: "POST",
      path: url.pathname,
      correlationId: cid,
    });
    const result = await logistics.reconcile(reconcileShipment[1]);
    if (!result) {
      await privilegedAudit.complete(auditId, 404);
      return problem(404, "shipment-not-found");
    }
    await privilegedAudit.complete(auditId, 200);
    return json({
      reconciliation: result,
      shipment: await logistics.get(reconcileShipment[1]),
      environment: config.environment,
      test_data: true,
      correlation_id: cid,
    });
  }

  if (url.pathname === "/v1/admin/shipment-exceptions" && req.method === "GET") {
    const operator = await requireOperator(req);
    if ("response" in operator) return operator.response;
    const limit = Number.parseInt(url.searchParams.get("limit") ?? "100", 10);
    const refs = await correlation.list(1000);
    const byGroup = new Map(
      refs
        .filter((ref) => ref.medusa_order_group_id)
        .map((ref) => [ref.medusa_order_group_id!, ref]),
    );
    const exceptions = await logistics.listExceptions(
      Number.isFinite(limit) ? limit : 100,
    );
    return json({
      items: exceptions.map((shipment) => {
        const ref = byGroup.get(shipment.orderGroupId);
        return {
          ...shipment,
          ...orderDisplayForRef(
            ref,
            ref ? orderMoneySummary(ref) : null,
          ),
        };
      }),
      environment: config.environment,
      test_data: true,
      logistics_mode: "simulated",
      correlation_id: cid,
    });
  }

  const logisticsWebhook = url.pathname.match(/^\/v1\/integrations\/logistics\/webhooks\/([^/]+)$/);
  if (logisticsWebhook && req.method === "POST") {
    if (!config.logisticsWebhookSecret) {
      return problem(503, "webhook-not-configured", "Logistics webhook is not configured.");
    }
    const supplied = req.headers.get("x-logistics-webhook-secret") ?? "";
    const expected = config.logisticsWebhookSecret;
    if (
      supplied.length !== expected.length ||
      !timingSafeEqual(Buffer.from(supplied), Buffer.from(expected))
    ) {
      return problem(401, "invalid-webhook-secret", "Invalid logistics webhook secret.");
    }
    let body: {
      shipment_id?: string;
      provider_event_id?: string;
      event_type?: string;
      status?: string;
      occurred_at?: string;
      payload?: Record<string, unknown>;
      delivered_lines?: Array<{ line_key?: string; delivered_qty?: number }>;
      proof_ref?: string;
    };
    try {
      body = (await req.json()) as typeof body;
    } catch {
      return problem(400, "invalid-request-body", "Expected a JSON body.");
    }
    if (!body.shipment_id || !body.provider_event_id || !body.status) {
      return problem(400, "missing-fields", "shipment_id, provider_event_id and status are required.");
    }
    const shipment = await logistics.get(body.shipment_id);
    if (!shipment) return problem(404, "shipment-not-found");
    const status = body.status as import("./logistics/shipment-store.js").ShipmentStatus;
    if (!["booked", "picked_up", "in_transit", "delivery_failed", "out_for_delivery", "damaged", "lost", "delivered", "rto_in_transit", "rto_delivered", "cancelled"].includes(status)) {
      return problem(400, "invalid-shipment-status");
    }
    if (status === "delivered") {
      const deliveredLines = (body.delivered_lines ?? []).map((line) => ({
        lineKey: String(line.line_key ?? ""),
        deliveredQty: Number(line.delivered_qty ?? 0),
      }));
      if (
        !body.proof_ref?.trim() ||
        deliveredLines.length === 0 ||
        deliveredLines.some(
          (line) => !line.lineKey || !Number.isInteger(line.deliveredQty) || line.deliveredQty <= 0,
        )
      ) {
        return problem(
          400,
          "delivery-evidence-required",
          "Delivered status requires a proof reference and positive per-line delivered quantities.",
        );
      }
    }
    const result = await logistics.appendEvent({
      shipmentId: shipment.id,
      providerEventId: body.provider_event_id,
      eventType: body.event_type ?? "shipment.status_changed",
      status,
      occurredAt: body.occurred_at ?? new Date().toISOString(),
      payload: body.payload ?? {},
      proofRef: body.proof_ref,
      deliveredLines: (body.delivered_lines ?? []).map((line) => ({
        lineKey: String(line.line_key ?? ""),
        deliveredQty: Number(line.delivered_qty ?? 0),
      })),
    });
    if (!result.duplicate && result.statusChanged) {
      await events.append({
        event_type: "shipment.status_changed",
        aggregate_type: "order_group",
        aggregate_id: shipment.orderGroupId,
        correlation_id: cid,
        payload: { shipment_id: shipment.id, status: result.event.status, provider: logisticsWebhook[1] },
      });
    }
    return json({
      accepted: true,
      duplicate: result.duplicate,
      status_changed: result.statusChanged,
      event: result.event,
      environment: config.environment,
      test_data: true,
      correlation_id: cid,
    }, result.duplicate ? 200 : 201);
  }

  // Customer creates a Phase 1 return request. Eligibility is server-computed.
  // Owner-scoped evidence upload for a return request. Images only, 5 MB cap, private storage.
  const evidenceUpload = url.pathname.match(/^\/v1\/orders\/([^/]+)\/evidence$/);
  if (evidenceUpload && req.method === "POST") {
    const orderId = decodeURIComponent(evidenceUpload[1]);
    const authenticated = await authorizeCheckoutOwner(req, orderId);
    if ("response" in authenticated) return authenticated.response;
    const form = await req.formData().catch(() => null);
    if (!form) {
      return problem(400, "invalid-multipart", "Expected multipart form data.");
    }
    const file = form.get("file");
    const upload = file as
      | { type?: unknown; size?: unknown; arrayBuffer?: () => Promise<ArrayBuffer> }
      | null;
    if (!upload || typeof upload.arrayBuffer !== "function") {
      return problem(400, "evidence-file-required", "Attach a file in the 'file' field.");
    }
    const contentType = typeof upload.type === "string" ? upload.type : "";
    if (!isEvidenceContentType(contentType)) {
      return problem(415, "evidence-type-not-allowed", "Evidence must be a JPEG, PNG or WebP image.");
    }
    if (typeof upload.size === "number" && upload.size > EVIDENCE_MAX_BYTES) {
      return problem(413, "evidence-too-large", "Evidence must be 5 MB or smaller.");
    }
    const bytes = new Uint8Array(await upload.arrayBuffer());
    if (bytes.byteLength < 1 || bytes.byteLength > EVIDENCE_MAX_BYTES) {
      return problem(413, "evidence-too-large", "Evidence must be between 1 byte and 5 MB.");
    }
    try {
      const stored = await evidenceStore.put({
        ownerId: authenticated.user.id,
        contentType,
        bytes,
      });
      return json(
        {
          evidence: {
            line_key: null,
            object_key: stored.objectKey,
            content_type: stored.contentType,
            size_bytes: stored.sizeBytes,
            sha256: stored.sha256,
          },
          environment: config.environment,
          test_data: true,
          correlation_id: cid,
        },
        201,
      );
    } catch (error) {
      console.error("[experience-api] evidence upload failed:", (error as Error).message);
      return problem(500, "evidence-store-failed", "The evidence file could not be stored.");
    }
  }

  const createReturn = url.pathname.match(/^\/v1\/orders\/([^/]+)\/returns$/);
  if (createReturn && req.method === "POST") {
    const orderId = createReturn[1];
    const authenticated = await authorizeCheckoutOwner(req, orderId);
    if ("response" in authenticated) return authenticated.response;
    const idempotencyKey = req.headers.get("idempotency-key")?.trim();
    if (!idempotencyKey || idempotencyKey.length < 8) {
      return problem(400, "idempotency-key-required", "An Idempotency-Key header is required.");
    }
    let body: {
      resolution?: string;
      reason_code?: string;
      customer_comment?: string;
      lines?: Array<{ line_key?: string; requested_qty?: number; reason_code?: string }>;
      evidence?: Array<{
        line_key?: string;
        object_key?: string;
        content_type?: string;
        size_bytes?: number;
        sha256?: string;
      }>;
    };
    try {
      body = (await req.json()) as typeof body;
    } catch {
      return problem(400, "invalid-request-body", "Expected a JSON body.");
    }
    const resolution = body.resolution === "replacement" ? "replacement" : "refund";
    const requestedLines = (body.lines ?? []).filter(
      (line) => line.line_key && Number(line.requested_qty ?? 0) > 0,
    );
    if (requestedLines.length === 0) {
      return problem(400, "return-lines-required", "At least one return line is required.");
    }
    const ref = await correlation.get(orderId);
    if (!ref) return problem(404, "order-not-found", "No correlated order for this reference.");
    const eligibility = await orderEligibility(orderId, authenticated.user.id, ref);
    const eligibilityByLine = new Map(eligibility.map((line) => [line.line_key, line]));
    const priceByLine = new Map(
      orderLineSnapshots(ref).map((line) => [line.line_key, line.unit_price]),
    );
    const lines = [];
    for (const requested of requestedLines) {
      const line = eligibilityByLine.get(String(requested.line_key));
      if (!line || !line.eligible) {
        return problem(409, "return-line-ineligible", "A requested line is not eligible for return.", {
          correlation_id: cid,
          line_key: requested.line_key,
          reason: line?.ineligible_reason ?? "line_not_found",
        });
      }
      const reason = requested.reason_code ?? body.reason_code ?? RETURN_POLICY.reasons[0];
      if (!RETURN_POLICY.reasons.includes(reason as (typeof RETURN_POLICY.reasons)[number])) {
        return problem(400, "invalid-return-reason", "The return reason is not allowed.");
      }
      const quantity = Number(requested.requested_qty);
      if (!Number.isInteger(quantity) || quantity < 1 || quantity > line.returnable_qty) {
        return problem(409, "return-quantity-invalid", "The requested quantity exceeds the returnable quantity.", {
          correlation_id: cid,
          line_key: requested.line_key,
          returnable_qty: line.returnable_qty,
        });
      }
      lines.push({
        lineKey: line.line_key,
        sku: line.sku,
        orderedQty: line.ordered_qty,
        deliveredQty: line.delivered_qty,
        requestedQty: quantity,
        reasonCode: reason,
        unitPriceMinor: Math.max(0, Math.round(priceByLine.get(line.line_key) ?? 0)),
      });
    }
    const evidence = (body.evidence ?? [])
      .filter((item) => item.object_key && item.content_type)
      .map((item) => ({
        lineKey: item.line_key ?? null,
        objectKey: String(item.object_key),
        contentType: String(item.content_type),
        sizeBytes: Number(item.size_bytes ?? 0),
        sha256: item.sha256 ?? null,
      }));
    try {
      const result = await returns.request({
        orderId,
        orderGroupId: ref.medusa_order_group_id ?? null,
        userId: authenticated.user.id,
        idempotencyKey,
        policyVersion: RETURN_POLICY.version,
        policySnapshot: returnPolicySnapshot(eligibility),
        resolution,
        reasonCode: body.reason_code ?? lines[0].reasonCode,
        customerComment: body.customer_comment ?? null,
        lines,
        evidence,
      });
      if (!result.replayed) {
        await events.append({
          event_type: "return.requested",
          aggregate_type: "return",
          aggregate_id: result.returnCase.id,
          correlation_id: cid,
          payload: {
            return_id: result.returnCase.id,
            order_id: orderId,
            checkout_ref: orderId,
            status: result.returnCase.status,
            resolution: result.returnCase.resolution,
            money_effect: "none",
            stock_effect: "none",
          },
        });
      }
      return json({
        return: result.returnCase,
        replayed: result.replayed,
        environment: config.environment,
        test_data: true,
        correlation_id: cid,
      }, result.replayed ? 200 : 201);
    } catch (error) {
      if ((error as { code?: string }).code === "idempotency-key-reuse") {
        return problem(409, "idempotency-key-reuse", "This idempotency key was used with a different payload.");
      }
      throw error;
    }
  }

  if (url.pathname === "/v1/me/returns" && req.method === "GET") {
    const authenticated = await authenticate(req);
    if ("response" in authenticated) return authenticated.response;
    if (!hasAnyRole(authenticated.authorization, ["customer", "b2b_buyer", "b2b_account_admin"])) {
      return problem(403, "customer-role-required");
    }
    const limit = Number.parseInt(url.searchParams.get("limit") ?? "50", 10);
    return json({
      items: await returns.listForUser(authenticated.user.id, Number.isFinite(limit) ? limit : 50),
      environment: config.environment,
      test_data: true,
      correlation_id: cid,
    });
  }

  const customerReturn = url.pathname.match(/^\/v1\/returns\/([^/]+)$/);
  if (customerReturn && req.method === "GET") {
    const authenticated = await authenticate(req);
    if ("response" in authenticated) return authenticated.response;
    const record = await returns.getForUser(customerReturn[1], authenticated.user.id);
    if (!record) return problem(404, "return-not-found");
    return json({
      return: withEvidenceUrls(record),
      environment: config.environment,
      test_data: true,
      correlation_id: cid,
    });
  }

  // Signed, short-lived evidence reader. The URL carries an expiry and HMAC, never the object key.
  const evidenceRead = url.pathname.match(/^\/v1\/evidence\/([^/]+)$/);
  if (evidenceRead && (req.method === "GET" || req.method === "HEAD")) {
    const evidenceId = decodeURIComponent(evidenceRead[1]);
    const expiresAt = Number.parseInt(url.searchParams.get("exp") ?? "0", 10);
    const signature = url.searchParams.get("sig") ?? "";
    const nowSeconds = Math.floor(Date.now() / 1000);
    if (!Number.isInteger(expiresAt) || expiresAt < nowSeconds) {
      return problem(410, "evidence-url-expired", "This evidence link has expired.");
    }
    if (
      !verifyEvidenceSignature(
        config.evidenceSigningSecret,
        evidenceId,
        expiresAt,
        signature,
      )
    ) {
      return problem(403, "evidence-signature-invalid", "This evidence link is not valid.");
    }
    const record = await returns.getEvidence(evidenceId);
    if (!record) return problem(404, "evidence-not-found");
    if (record.scanStatus === "rejected") {
      return problem(410, "evidence-rejected", "This evidence file was rejected.");
    }
    const bytes = await evidenceStore.get(record.objectKey);
    if (!bytes) return problem(404, "evidence-object-missing");
    return new Response(bytes, {
      status: 200,
      headers: {
        "content-type": record.contentType,
        "content-length": String(bytes.byteLength),
        "cache-control": "private, max-age=300, no-store",
        "content-disposition": "inline",
        "x-content-type-options": "nosniff",
        "content-security-policy": "default-src 'none'; sandbox",
        "x-evidence-scan": record.scanStatus,
      },
    });
  }

  if (url.pathname === "/v1/admin/returns" && req.method === "GET") {
    const operator = await requireOperator(req);
    if ("response" in operator) return operator.response;
    const limit = Number.parseInt(url.searchParams.get("limit") ?? "100", 10);
    const records = await returns.listAll(Number.isFinite(limit) ? limit : 100);
    const refs = await correlation.list(1000);
    const byOrder = new Map(refs.map((ref) => [ref.checkout_ref, ref]));
    const byGroup = new Map(
      refs
        .filter((ref) => ref.medusa_order_group_id)
        .map((ref) => [ref.medusa_order_group_id!, ref]),
    );
    return json({
      items: records.map((record) => {
        const ref =
          byOrder.get(record.orderId) ??
          (record.orderGroupId ? byGroup.get(record.orderGroupId) : undefined);
        return {
          ...record,
          ...orderDisplayForRef(
            ref,
            ref ? orderMoneySummary(ref) : null,
          ),
        };
      }),
      environment: config.environment,
      test_data: true,
      correlation_id: cid,
    });
  }

  const adminReturnDetail = url.pathname.match(/^\/v1\/admin\/returns\/([^/]+)$/);
  if (adminReturnDetail && req.method === "GET") {
    const operator = await requireOperator(req);
    if ("response" in operator) return operator.response;
    const record = await returns.get(adminReturnDetail[1]);
    if (!record) return problem(404, "return-not-found");
    const ref =
      (await correlation.get(record.orderId)) ??
      (record.orderGroupId
        ? await correlation.getByOrderGroup(record.orderGroupId)
        : null);
    return json({
      return: {
        ...withEvidenceUrls(record),
        ...orderDisplayForRef(ref, ref ? orderMoneySummary(ref) : null),
      },
      environment: config.environment,
      test_data: true,
      correlation_id: cid,
    });
  }

  const adminReturn = url.pathname.match(/^\/v1\/admin\/returns\/([^/]+)\/(approve|reject)$/);
  if (adminReturn && req.method === "POST") {
    const operator = await requireOperator(req);
    if ("response" in operator) return operator.response;
    let body: {
      comment?: string;
      expected_version?: number;
      approved_lines?: Array<{ line_key?: string; approved_qty?: number }>;
    } = {};
    try {
      const text = await req.text();
      if (text.trim()) body = JSON.parse(text) as typeof body;
    } catch {
      return problem(400, "invalid-request-body", "Expected a JSON body when supplied.");
    }
    const auditId = await privilegedAudit.start({
      actorUserId: operator.user.id,
      actorRoles: operator.authorization.roles,
      businessAccountId: operator.authorization.businessAccountId,
      method: "POST",
      path: url.pathname,
      correlationId: cid,
    });
    try {
      const record = await returns.decide({
        id: adminReturn[1],
        decision: adminReturn[2] === "approve" ? "approved" : "rejected",
        actorId: operator.user.id,
        actorRole: operator.authorization.roles.includes("support_operator")
          ? "support_operator"
          : "marketplace_operator",
        expectedVersion: Number.isInteger(body.expected_version)
          ? Number(body.expected_version)
          : null,
        comment: body.comment ?? null,
        approvedLines: (body.approved_lines ?? []).map((line) => ({
          lineKey: String(line.line_key ?? ""),
          approvedQty: Number(line.approved_qty ?? 0),
        })),
      });
      await privilegedAudit.complete(auditId, 200);
      await events.append({
        event_type: "return.decision",
        aggregate_type: "return",
        aggregate_id: record.id,
        correlation_id: cid,
        payload: {
          return_id: record.id,
          order_id: record.orderId,
          checkout_ref: record.orderId,
          status: record.status,
          resolution: record.resolution,
          money_effect: "none",
          stock_effect: "none",
        },
      });
      return json({
        return: record,
        environment: config.environment,
        test_data: true,
        correlation_id: cid,
      });
    } catch (error) {
      const code = (error as { code?: string }).code;
      await privilegedAudit.complete(auditId, code === "return-not-found" ? 404 : 409);
      if (code === "return-not-found") return problem(404, "return-not-found");
      if (code === "return-not-decidable") return problem(409, "return-not-decidable");
      if (code === "return-version-conflict") {
        return problem(409, "return-version-conflict", (error as Error).message);
      }
      throw error;
    }
  }

  const adminReturnStatus = url.pathname.match(
    /^\/v1\/admin\/returns\/([^/]+)\/status$/,
  );
  if (adminReturnStatus && req.method === "POST") {
    const operator = await requireOperator(req);
    if ("response" in operator) return operator.response;
    let body: {
      status?: string;
      expected_version?: number;
      operation_key?: string;
      note?: string;
    };
    try {
      body = (await req.json()) as typeof body;
    } catch {
      return problem(400, "invalid-request-body", "Expected a JSON body.");
    }
    const current = await returns.get(adminReturnStatus[1]);
    if (!current) return problem(404, "return-not-found");
    if (
      !body.status ||
      !current.allowedTransitions.includes(body.status as ReturnStatus) ||
      ["approved", "rejected"].includes(body.status)
    ) {
      return problem(
        409,
        "invalid-return-transition",
        `Allowed operational transitions are ${
          current.allowedTransitions
            .filter((status) => !["approved", "rejected"].includes(status))
            .join(", ") || "none"
        }.`,
      );
    }
    if (!Number.isInteger(body.expected_version) || Number(body.expected_version) < 1) {
      return problem(
        400,
        "expected-version-required",
        "expected_version must be a positive integer.",
      );
    }
    if (!body.note?.trim()) {
      return problem(400, "reason-required", "A reason is required for a return update.");
    }
    const sellerIds = current.orderGroupId
      ? [
          ...new Set(
            (await logistics.listByOrderGroup(current.orderGroupId))
              .filter((shipment) =>
                shipment.lines.some((line) =>
                  current.lines.some((returnLine) => returnLine.lineKey === line.lineKey)
                )
              )
              .map((shipment) => shipment.sellerId),
          ),
        ]
      : [];
    const auditId = await privilegedAudit.start({
      actorUserId: operator.user.id,
      actorRoles: operator.authorization.roles,
      businessAccountId: operator.authorization.businessAccountId,
      sellerId: sellerIds.length === 1 ? sellerIds[0] : undefined,
      method: "POST",
      path: url.pathname,
      correlationId: cid,
    });
    try {
      const idempotencyKey = body.operation_key?.trim() ||
        req.headers.get("idempotency-key")?.trim() ||
        `admin-return:${randomUUID()}`;
      const transition = await returns.updateStatus({
        id: adminReturnStatus[1],
        status: body.status as ReturnStatus,
        expectedVersion: Number(body.expected_version),
        idempotencyKey,
        actorId: operator.user.id,
        actorRole: operator.authorization.roles.includes("super_admin")
          ? "super_admin"
          : "marketplace_operator",
        note: body.note.trim(),
      });
      const record = transition.returnCase;
      if (!transition.duplicate) {
        await events.append({
          event_type: "return.status_changed",
          aggregate_type: "return",
          aggregate_id: record.id,
          correlation_id: cid,
          payload: {
            return_id: record.id,
            order_id: record.orderId,
            order_group_id: record.orderGroupId,
            status: record.status,
            version: record.version,
            seller_ids: sellerIds,
            acting_for_seller_ids: sellerIds,
            source: "admin_console",
            money_effect: "none",
            stock_effect: "none",
          },
        });
      }
      await privilegedAudit.complete(auditId, 200);
      return json({
        return: record,
        environment: config.environment,
        test_data: true,
        duplicate: transition.duplicate,
        correlation_id: cid,
      });
    } catch (error) {
      const code = (error as { code?: string }).code;
      const status = code === "return-not-found"
        ? 404
        : code === "return-version-conflict" || code === "invalid-return-transition"
          ? 409
          : 400;
      await privilegedAudit.complete(auditId, status);
      return problem(status, code ?? "return-transition-failed", (error as Error).message);
    }
  }

  const adminReturnInspection = url.pathname.match(
    /^\/v1\/admin\/returns\/([^/]+)\/inspection$/,
  );
  if (adminReturnInspection && req.method === "POST") {
    const operator = await requireOperator(req);
    if ("response" in operator) return operator.response;
    let body: {
      expected_version?: number;
      lines?: Array<{
        line_key?: string;
        received_qty?: number;
        condition?: string;
        disposition?: string;
        note?: string;
      }>;
      note?: string;
    };
    try {
      body = (await req.json()) as typeof body;
    } catch {
      return problem(400, "invalid-request-body", "Expected a JSON body.");
    }
    if (!Number.isInteger(body.expected_version) || Number(body.expected_version) < 1) {
      return problem(400, "expected-version-required", "expected_version must be a positive integer.");
    }
    if (!Array.isArray(body.lines) || body.lines.length === 0) {
      return problem(400, "inspection-lines-required", "Inspection lines are required.");
    }
    const auditId = await privilegedAudit.start({
      actorUserId: operator.user.id,
      actorRoles: operator.authorization.roles,
      businessAccountId: operator.authorization.businessAccountId,
      method: "POST",
      path: url.pathname,
      correlationId: cid,
    });
    try {
      const updated = await returns.inspect({
        id: adminReturnInspection[1],
        expectedVersion: Number(body.expected_version),
        actorId: operator.user.id,
        actorRole: "marketplace_operator",
        note: body.note?.trim() || null,
        lines: body.lines.map((line) => ({
          lineKey: String(line.line_key ?? ""),
          receivedQty: Number(line.received_qty ?? 0),
          condition: String(line.condition ?? "") as ReturnCondition,
          disposition: String(line.disposition ?? "") as ReturnDisposition,
          note: line.note?.trim() || body.note?.trim() || null,
        })),
      });
      await events.append({
        event_type: "return.inspection_completed",
        aggregate_type: "return",
        aggregate_id: updated.id,
        correlation_id: cid,
        payload: {
          return_id: updated.id,
          order_id: updated.orderId,
          order_group_id: updated.orderGroupId,
          status: updated.status,
          version: updated.version,
          source: "admin_console",
          lines: updated.lines
            .filter((line) => line.inspectedAt !== null)
            .map((line) => ({
              line_key: line.lineKey,
              approved_qty: line.approvedQty,
              received_qty: line.receivedQty,
              condition: line.condition,
              disposition: line.disposition,
              note: line.inspectionNote,
            })),
          inspected_at: updated.lines.find((line) => line.inspectedAt)?.inspectedAt,
          inspected_by: operator.user.id,
          test_data: true,
          simulated: true,
          money_effect: "none",
          stock_effect: "none",
        },
      });
      await privilegedAudit.complete(auditId, 200);
      return json({
        return: updated,
        environment: config.environment,
        test_data: true,
        correlation_id: cid,
      });
    } catch (error) {
      const code = (error as { code?: string }).code;
      const status = code === "return-not-found"
        ? 404
        : code === "return-version-conflict" ||
            code === "return-not-inspectable"
          ? 409
          : 400;
      await privilegedAudit.complete(auditId, status);
      return problem(status, code ?? "return-inspection-failed", (error as Error).message);
    }
  }

  const adminReturnRefundSimulation = url.pathname.match(
    /^\/v1\/admin\/returns\/([^/]+)\/refund-simulation$/,
  );
  if (adminReturnRefundSimulation && req.method === "POST") {
    const operator = await requireOperator(req);
    if ("response" in operator) return operator.response;
    let body: {
      expected_version?: number;
      operation_key?: string;
      method?: string;
      amount_minor?: number;
      currency_code?: string;
      breakdown?: {
        item_subtotal_minor?: number;
        tax_minor?: number;
        shipping_minor?: number;
        restocking_fee_minor?: number;
        return_freight_minor?: number;
      };
    };
    try {
      body = (await req.json()) as typeof body;
    } catch {
      return problem(400, "invalid-request-body", "Expected a JSON body.");
    }
    if (!Number.isInteger(body.expected_version) || Number(body.expected_version) < 1) {
      return problem(400, "expected-version-required", "expected_version must be a positive integer.");
    }
    const operationKey = body.operation_key?.trim() ||
      req.headers.get("idempotency-key")?.trim() ||
      "";
    if (operationKey.length < 8 || operationKey.length > 200) {
      return problem(400, "operation-key-required", "An operation key between 8 and 200 characters is required.");
    }
    if (!Number.isInteger(body.amount_minor) || Number(body.amount_minor) <= 0) {
      return problem(400, "refund-amount-required", "amount_minor must be a positive integer.");
    }
    if (body.currency_code?.trim().toUpperCase() !== "INR") {
      return problem(400, "unsupported-refund-currency", "currency_code must be INR.");
    }
    if (
      body.method !== "original_method_simulation" &&
      body.method !== "cod_bank_transfer_simulation"
    ) {
      return problem(400, "invalid-refund-method", "A supported simulated refund method is required.");
    }
    const breakdown = body.breakdown;
    const breakdownValues = breakdown
      ? [
          breakdown.item_subtotal_minor,
          breakdown.tax_minor,
          breakdown.shipping_minor,
          breakdown.restocking_fee_minor,
          breakdown.return_freight_minor,
        ]
      : [];
    if (
      breakdownValues.length !== 5 ||
      breakdownValues.some((value) => !Number.isInteger(value) || Number(value) < 0)
    ) {
      return problem(
        400,
        "invalid-refund-breakdown",
        "Every refund simulation breakdown value must be a non-negative integer.",
      );
    }
    const auditId = await privilegedAudit.start({
      actorUserId: operator.user.id,
      actorRoles: operator.authorization.roles,
      businessAccountId: operator.authorization.businessAccountId,
      method: "POST",
      path: url.pathname,
      correlationId: cid,
    });
    try {
      const result = await returns.recordRefundSimulation({
        id: adminReturnRefundSimulation[1],
        expectedVersion: Number(body.expected_version),
        operationKey,
        actorId: operator.user.id,
        actorRole: "marketplace_operator",
        method: body.method,
        amountMinor: Number(body.amount_minor),
        currencyCode: body.currency_code!,
        breakdown: {
          itemSubtotalMinor: Number(breakdown!.item_subtotal_minor),
          taxMinor: Number(breakdown!.tax_minor),
          shippingMinor: Number(breakdown!.shipping_minor),
          restockingFeeMinor: Number(breakdown!.restocking_fee_minor),
          returnFreightMinor: Number(breakdown!.return_freight_minor),
        },
      });
      if (!result.duplicate) {
        const simulation = result.refundSimulation;
        await events.append({
          event_type: "return.refund_simulation_recorded",
          aggregate_type: "return",
          aggregate_id: result.returnCase.id,
          correlation_id: cid,
          payload: {
            return_id: result.returnCase.id,
            order_id: result.returnCase.orderId,
            order_group_id: result.returnCase.orderGroupId,
            return_status: result.returnCase.status,
            refund_simulation_id: simulation.id,
            status: simulation.status,
            amount: {
              amount_minor: simulation.amountMinor,
              currency_code: simulation.currencyCode,
            },
            method: simulation.method,
            simulation_reference: simulation.simulationReference,
            breakdown: {
              item_subtotal_minor: simulation.breakdown.itemSubtotalMinor,
              tax_minor: simulation.breakdown.taxMinor,
              shipping_minor: simulation.breakdown.shippingMinor,
              restocking_fee_minor: simulation.breakdown.restockingFeeMinor,
              return_freight_minor: simulation.breakdown.returnFreightMinor,
            },
            recorded_at: simulation.recordedAt,
            test_data: true,
            simulated: true,
            money_effect: "none",
            stock_effect: "none",
          },
        });
      }
      await privilegedAudit.complete(auditId, 200);
      return json({
        return: result.returnCase,
        refund_simulation: result.refundSimulation,
        duplicate: result.duplicate,
        environment: config.environment,
        test_data: true,
        correlation_id: cid,
      });
    } catch (error) {
      const code = (error as { code?: string }).code;
      const status = code === "return-not-found"
        ? 404
        : code === "return-version-conflict" ||
            code === "return-not-refundable" ||
            code === "refund-simulation-exists" ||
            code === "idempotency-key-reuse"
          ? 409
          : 400;
      await privilegedAudit.complete(auditId, status);
      return problem(status, code ?? "return-refund-simulation-failed", (error as Error).message);
    }
  }

  // GET /v1/me/notifications — durable per-user inbox. Legacy path remains a bounded alias.
  if ((url.pathname === "/v1/me/notifications" || url.pathname === "/v1/notifications") && req.method === "GET") {
    const authenticated = await authenticate(req);
    if ("response" in authenticated) return authenticated.response;
    const limit = Number.parseInt(url.searchParams.get("limit") ?? "50", 10);
    const items = await notifications.listForUser(authenticated.user.id, limit);
    const audience = authenticated.authorization.roles.some((role) => role.startsWith("b2b_")) ? "b2b" : "b2c";
    return json({
      notifications: items.map((item) => ({ ...item, audience })),
      environment: config.environment,
      test_data: true,
      correlation_id: cid,
    });
  }

  if ((url.pathname === "/v1/me/notifications" || url.pathname === "/v1/notifications") && req.method === "DELETE") {
    const authenticated = await authenticate(req);
    if ("response" in authenticated) return authenticated.response;
    const cleared = await notifications.clearAll(authenticated.user.id);
    return json({ cleared, test_data: true, correlation_id: cid });
  }

  const markNotificationRead = url.pathname.match(/^\/v1\/me\/notifications\/([^/]+)\/read$/);
  if (markNotificationRead && req.method === "POST") {
    const authenticated = await authenticate(req);
    if ("response" in authenticated) return authenticated.response;
    const updated = await notifications.markRead(authenticated.user.id, markNotificationRead[1]);
    if (!updated) return problem(404, "notification-not-found");
    return new Response(null, { status: 204 });
  }

  if (url.pathname === "/v1/me/notifications/read-all" && req.method === "POST") {
    const authenticated = await authenticate(req);
    if ("response" in authenticated) return authenticated.response;
    const updated = await notifications.markAllRead(authenticated.user.id);
    return json({ updated, test_data: true, correlation_id: cid });
  }

  if (url.pathname === "/v1/me/devices" && req.method === "POST") {
    const authenticated = await authenticate(req);
    if ("response" in authenticated) return authenticated.response;
    let body: { token?: unknown; platform?: unknown; firebase_project_id?: unknown };
    try {
      body = await req.json() as typeof body;
    } catch {
      return problem(400, "invalid-request-body", "Expected a JSON body.");
    }
    const token = typeof body.token === "string" ? body.token.trim() : "";
    if (token.length < 20 || token.length > 4096) return problem(400, "invalid-device-token");
    if (body.platform !== "android") return problem(400, "invalid-platform", "Only Android pilot devices are supported.");
    if (body.firebase_project_id !== "buildkart-staging") {
      return problem(400, "invalid-firebase-project", "Only the staging Firebase project is accepted.");
    }
    const device = await notifications.registerDevice(authenticated.user.id, token);
    return json({ ...device, platform: "android", firebase_project_id: "buildkart-staging", test_data: true }, 201);
  }

  const removeDevice = url.pathname.match(/^\/v1\/me\/devices\/([^/]+)$/);
  if (removeDevice && req.method === "DELETE") {
    const authenticated = await authenticate(req);
    if ("response" in authenticated) return authenticated.response;
    const removed = await notifications.removeDevice(authenticated.user.id, removeDevice[1]);
    if (!removed) return problem(404, "device-not-found");
    return new Response(null, { status: 204 });
  }

  if (url.pathname === "/v1/content/app-shell" && req.method === "GET") {
    const locale = (url.searchParams.get("locale") ?? "en-IN") as AppLocale;
    const placement = url.searchParams.get("placement");
    const items = placement ? resolveContent(placement, locale) : appContent.filter((c) => c.locale === locale);

    // CHG-032: the optional layout projection. Absence is not an error.
    const channelParam = url.searchParams.get("channel");
    const channel =
      channelParam === "b2c" || channelParam === "b2b" ? channelParam : null;
    const layoutResolution = channel ? await cmsContent.resolveLayout(channel, locale) : undefined;
    const layout = layoutResolution?.layout;
    const generatedAt = new Date().toISOString();
    const source = layoutResolution
      ? `${layoutResolution.source}+governed-editorial-seed`
      : "governed-editorial-seed";

    // Resolve section product references at read time. A collection that fails or is empty must not
    // fail the whole shell: the section renders with an explanation instead.
    let sections: unknown[] = layout?.sections ?? [];
    let emptyCollections: string[] = [];
    if (layout?.sections?.length) {
      try {
        const resolved = await resolveSectionProducts(layout.sections, medusa);
        sections = resolved.sections;
        emptyCollections = resolved.empty_collections;
      } catch (error) {
        console.warn(
          "[experience-api] section product resolution failed:",
          (error as Error).message,
        );
      }
    }

    return json({
      locale,
      ...(channel ? { channel } : {}),
      placement: placement ?? null,
      items,
      ...(layout
        ? {
            layout: {
              ...layout,
              // Always present so a consumer can rely on it being an array, empty when an operator has
              // not configured sections for this channel yet.
              sections,
              ...(emptyCollections.length ? { empty_collections: emptyCollections } : {}),
              generated_at: generatedAt,
              source: layoutResolution.source,
            },
          }
        : {}),
      generated_at: generatedAt,
      source,
      freshness: {
        source,
        observed_at: layoutResolution?.observedAt ?? generatedAt,
        stale: layoutResolution?.stale ?? false,
      },
    });
  }

  if (url.pathname === "/v1/content/presentation" && req.method === "GET") {
    const locale = (url.searchParams.get("locale") ?? "en-IN") as AppLocale;
    const channelParam = url.searchParams.get("channel");
    const channel: StorefrontChannel = channelParam === "b2b" ? "b2b" : "b2c";

    const bannerResolution = await cmsContent.resolveBanners(channel, locale);
    const banners = bannerResolution.items.length
      ? bannerResolution.items
      : resolveSeedBanners(channel, locale);
    const bannerSource = bannerResolution.items.length
      ? bannerResolution.source
      : "governed-editorial-seed";

    let categories: ComposedCategory[] = [];
    let categorySource = "unavailable";
    let categoryObservedAt = bannerResolution.observedAt;
    let categoryStale = bannerResolution.stale;
    try {
      const [editorialResolution, medusaCategories, categoryBanners] = await Promise.all([
        cmsContent.resolveCategoryEditorials(channel, locale),
        medusa.listProductCategories(),
        cmsContent.resolveCategoryBanners(channel, locale),
      ]);
      let roots = medusaCategories
        .filter(
          (category) =>
            !category.parent_category_id &&
            category.is_active !== false &&
            category.is_internal !== true,
        )
        .sort((left, right) => (left.rank ?? 0) - (right.rank ?? 0))
        .map((category) => ({
          id: category.id,
          name: category.name,
          handle: category.handle ?? null,
        }));

      // The catalogue owns the aisle list. A root with no products, directly or
      // through its children, is an empty aisle: it used to render as a filter
      // chip that led to zero results. Hide it, but only when the count
      // projection actually produced something, so an outage cannot blank the nav.
      try {
        const counts = await loadCatalogueCounts();
        const stocked = roots.filter(
          (category) => (counts.categories[category.id] ?? 0) > 0,
        );
        if (stocked.length > 0) roots = stocked;
      } catch {
        // Keep every root when counts are unavailable.
      }

      categories = composeStorefrontCategories(
        roots,
        editorialResolution.items,
        categoryBanners.items,
      );
      categorySource = editorialResolution.source;
      categoryObservedAt = editorialResolution.observedAt;
      categoryStale = editorialResolution.stale;
    } catch (error) {
      console.warn("[experience-api] category presentation failed:", (error as Error).message);
      categorySource = "unavailable";
      categoryStale = true;
    }

    const generatedAt = new Date().toISOString();
    // Console-managed job chips, falling back to the code defaults when nothing has been saved.
    const promptPayload = (prompt: {
      id: string;
      label: string;
      category_slug: string;
      hint: string;
      keywords: string[];
      rank: number;
    }) => ({
      id: prompt.id,
      label: prompt.label,
      category_slug: prompt.category_slug,
      hint: prompt.hint,
      keywords: prompt.keywords,
      rank: prompt.rank,
    });
    let guidedPrompts = DEFAULT_JOB_PROMPTS.map(promptPayload);
    try {
      const stored = await jobPrompts.list();
      if (stored.length > 0) guidedPrompts = stored.map(promptPayload);
    } catch (error) {
      console.warn("[experience-api] job prompts read failed:", (error as Error).message);
    }

    return json({
      locale,
      channel,
      banners,
      categories,
      guided_prompts: guidedPrompts,
      generated_at: generatedAt,
      source: `${bannerSource}+category:${categorySource}`,
      freshness: {
        banners: {
          source: bannerSource,
          observed_at: bannerResolution.observedAt,
          stale: bannerResolution.stale,
        },
        categories: {
          source: categorySource,
          observed_at: categoryObservedAt,
          stale: categoryStale,
        },
      },
      test_data: true,
      correlation_id: correlationId(req),
    });
  }

  /**
   * Job prompts for the "Start with the job" chips.
   *
   * Read returns the saved rows, the code defaults and the live aisles with their stock counts, so
   * the console can offer a picker instead of a free-text slug. Write validates before saving: an
   * aisle that does not exist, or has no products, is refused rather than stored and silently
   * falling back to the whole catalogue on the storefront.
   */
  if (url.pathname === "/v1/admin/job-prompts" && req.method === "GET") {
    const operator = await requireAnyRole(req, ["marketplace_operator"]);
    if ("response" in operator) return operator.response;
    const [stored, categories] = await Promise.all([
      jobPrompts.listAll(),
      jobPromptCategories(),
    ]);
    return json({ prompts: stored, defaults: DEFAULT_JOB_PROMPTS, categories });
  }

  if (url.pathname === "/v1/admin/job-prompts" && req.method === "POST") {
    const operator = await requireAnyRole(req, ["marketplace_operator"]);
    if ("response" in operator) return operator.response;
    let payload: unknown;
    try {
      payload = await req.json();
    } catch {
      return problem(400, "invalid-request-body", "Expected a JSON body.");
    }
    const body = (payload ?? {}) as { prompts?: unknown };
    const categories = await jobPromptCategories();
    const { prompts, errors } = validateJobPrompts(body.prompts, categories);
    if (errors.length > 0) {
      return problem(400, "invalid-job-prompts", errors.join(" "), { errors });
    }
    const actor = operator.user?.id ?? "admin_console";
    const saved = await jobPrompts.replaceAll(prompts, actor);
    return json({ prompts: saved });
  }

  if (url.pathname === "/v1/content/curated-collections" && req.method === "GET") {    const locale = (url.searchParams.get("locale") ?? "en-IN") as AppLocale;
    const channelParam = url.searchParams.get("channel");
    const channel: StorefrontChannel = channelParam === "b2b" ? "b2b" : "b2c";
    try {
      const resolution = await cmsContent.resolveCuratedCollections(channel, locale);
      return json({
        locale,
        channel,
        items: resolution.items,
        source: resolution.source,
        freshness: {
          source: resolution.source,
          observed_at: resolution.observedAt,
          stale: resolution.stale,
        },
        generated_at: new Date().toISOString(),
        test_data: true,
        correlation_id: correlationId(req),
      });
    } catch (error) {
      // An operator may not have authored these yet. The app keeps its governed
      // rule defaults, so this is an empty list, not a storefront failure.
      console.warn("[experience-api] curated collections failed:", (error as Error).message);
      return json({
        locale,
        channel,
        items: [],
        source: "unavailable",
        freshness: { source: "unavailable", observed_at: new Date().toISOString(), stale: true },
        generated_at: new Date().toISOString(),
        test_data: true,
        correlation_id: correlationId(req),
      });
    }
  }

  const cmsMediaMatch = url.pathname.match(/^\/v1\/content\/media\/(.+)$/);
  if (cmsMediaMatch && req.method === "GET") {
    try {
      return await cmsContent.readMedia(decodeURIComponent(cmsMediaMatch[1]));
    } catch {
      return problem(404, "media-not-found");
    }
  }

  // GET /v1/collections/{key} — resolve a dynamic collection
  const collectionMatch = url.pathname.match(/^\/v1\/collections\/([^/]+)$/);
  if (collectionMatch && req.method === "GET") {
    const key = collectionMatch[1];
    try {
      const result = await collections.resolve(key);
      return json({
        collection_key: result.collection.collection_key,
        // A commerce collection carries its display title; a registry key has none, and the app
        // humanises the key instead of inventing a name here.
        title: (result.collection.parameters.title as string | undefined) ?? null,
        // Present only for a commerce collection: the storefront uses it to fetch composed products
        // (best-price offer) for the same membership, rather than re-deriving it from raw items.
        collection_id: (result.collection.parameters.collection_id as string | undefined) ?? null,
        source: result.collection.source,
        status: result.collection.status,
        fallback: result.fallback,
        items: result.items,
        environment: config.environment,
        test_data: true,
        correlation_id: cid,
      });
    } catch (error) {
      if (error instanceof CollectionNotFoundError) {
        return problem(
          404,
          error.reason === "empty" ? "collection-empty" : "collection-not-found",
          error.reason === "empty"
            ? "This collection has no products available right now."
            : "No collection exists at this address.",
        );
      }
      return problem(502, "upstream-error", (error as Error).message);
    }
  }

  // POST /v1/checkouts/{checkoutId}/payment-sessions
  const paymentSessions = url.pathname.match(/^\/v1\/checkouts\/([^/]+)\/payment-sessions$/);
  if (paymentSessions && req.method === "POST") {
    const checkoutId = paymentSessions[1];
    const authenticated = await authorizeCheckoutOwner(req, checkoutId);
    if ("response" in authenticated) return authenticated.response;
    let body: { amount_minor?: number; currency_code?: string };
    try {
      body = (await req.json()) as { amount_minor?: number; currency_code?: string };
    } catch {
      return problem(400, "invalid-request-body", "Expected a JSON body.");
    }
    const amount: Money = {
      amount_minor: Number.isInteger(body.amount_minor) ? (body.amount_minor as number) : 0,
      currency_code: body.currency_code ?? "INR",
    };
    const session = await payment.createSession(checkoutId, amount);
    return json(session, 201);
  }

  // POST /v1/payments/{paymentId}/simulate
  const simulate = url.pathname.match(/^\/v1\/payments\/([^/]+)\/simulate$/);
  if (simulate && req.method === "POST") {
    const paymentId = simulate[1];
    let body: { outcome?: string };
    try {
      body = (await req.json()) as { outcome?: string };
    } catch {
      return problem(400, "invalid-request-body", "Expected a JSON body.");
    }
    const allowed: SimulatorOutcome[] = [
      "success",
      "failure",
      "pending",
      "duplicate",
      "late",
      "refund",
    ];
    if (!body.outcome || !allowed.includes(body.outcome as SimulatorOutcome)) {
      return problem(400, "invalid-outcome", "outcome must be one of " + allowed.join(", "));
    }
    try {
      const state = await payment.recordOutcome(paymentId, body.outcome as SimulatorOutcome);
      return json(state, 200);
    } catch (error) {
      return problem(404, "unknown-payment", (error as Error).message);
    }
  }

  // GET /v1/payments/{paymentId}
  const paymentState = url.pathname.match(/^\/v1\/payments\/([^/]+)$/);
  if (paymentState && req.method === "GET") {
    const state = await payment.getState(paymentState[1]);
    if (!state) {
      return problem(404, "unknown-payment");
    }
    const authenticated = await authorizeCheckoutOwner(req, state.checkout_id);
    if ("response" in authenticated) return authenticated.response;
    return json(state);
  }

  // GET /v1/carts/{cartId} — canonical cart with the promotion breakdown.
  const cartState = url.pathname.match(/^\/v1\/carts\/([^/]+)$/);
  if (cartState && req.method === "GET") {
    const cartId = cartState[1];
    const authenticated = await authorizeCheckoutOwner(req, cartId);
    if ("response" in authenticated) return authenticated.response;
    try {
      let cart = await medusa.getCart(cartId);
      // Deleting a promotion leaves a null entry on carts that applied it, and
      // Medusa keeps the old discount until the cart is recalculated. Repair on
      // read so a phantom discount is never shown or checked out.
      if ((cart.promotions ?? []).some((promotion) => !promotion)) {
        try {
          cart = await medusa.updateCartMetadata(cartId, {
            ...(cart.metadata ?? {}),
          });
        } catch {
          // Keep the readable cart even if the repair cannot run.
        }
      }
      return json({
        ...(await cartViewWithFulfilment(cart)),
        environment: config.environment,
        test_data: true,
        correlation_id: cid,
      });
    } catch (error) {
      return problem(502, "upstream-error", (error as Error).message);
    }
  }

  // POST/DELETE /v1/carts/{cartId}/promotions — apply or remove promotion codes.
  //
  // U-003 D1: exactly one offer is active per cart. Applying a code replaces the current offer and
  // a rejection restores it. Removing an offer is sticky for that cart (D2): the store-applied
  // FLAT5 never returns on a refresh, quantity change or checkout. The engine still decides
  // eligibility; the BFF only translates its answer and never advertises an ungranted discount.
  const cartPromotions = url.pathname.match(/^\/v1\/carts\/([^/]+)\/promotions$/);
  if (cartPromotions && (req.method === "POST" || req.method === "DELETE")) {
    const cartId = cartPromotions[1];
    const authenticated = await authorizeCheckoutOwner(req, cartId);
    if ("response" in authenticated) return authenticated.response;
    let body: { code?: string; codes?: string[] } = {};
    try {
      const text = await req.text();
      if (text.trim()) body = JSON.parse(text) as { code?: string; codes?: string[] };
    } catch {
      return problem(400, "invalid-request-body", "Expected a JSON body.");
    }
    const codes = [
      ...new Set(
        [
          ...(Array.isArray(body.codes) ? body.codes : []),
          ...(typeof body.code === "string" ? [body.code] : []),
        ]
          .map((code) => code.trim())
          .filter(Boolean),
      ),
    ];
    if (!codes.length) {
      return problem(400, "invalid-promotion-code", "A promotion code is required.");
    }
    if (req.method === "POST" && codes.length > 1) {
      return problem(
        400,
        "invalid-promotion-code",
        "Only one promotion code can be applied at a time.",
      );
    }

    try {
      if (req.method === "DELETE") {
        const removed: string[] = [];
        const rejected: { code: string; reason: string }[] = [];
        for (const target of codes) {
          try {
            await medusa.removePromotion(cartId, target);
            removed.push(target);
          } catch (error) {
            rejected.push({
              code: target,
              reason: promotionRejectionReason((error as Error).message),
            });
          }
        }
        const cart = await medusa.getCart(cartId);
        const metadata = offerMetadata(cart, { appliedCode: null, optedOut: true });
        try {
          await medusa.updateCartMetadata(cartId, metadata);
        } catch {
          // The removal is already true on the cart; never turn it into a failure.
        }
        if (!removed.length && rejected.length) {
          return json({
            type: "promotion-rejected",
            title: "promotion-rejected",
            status: 422,
            rejected_codes: rejected,
            environment: config.environment,
            test_data: true,
            correlation_id: cid,
          }, 422);
        }
        return json({
          ...(await cartViewWithFulfilment({ ...cart, metadata })),
          applied_codes: removed,
          rejected_codes: rejected,
          environment: config.environment,
          test_data: true,
          correlation_id: cid,
        });
      }

      const code = codes[0];
      const current = await medusa.getCart(cartId);
      const previousCodes = appliedPromotionCodes(current);
      if (
        previousCodes.length === 1 &&
        previousCodes[0].toLowerCase() === code.toLowerCase()
      ) {
        return json({
          ...(await cartViewWithFulfilment(current)),
          applied_codes: [code],
          rejected_codes: [],
          environment: config.environment,
          test_data: true,
          correlation_id: cid,
        });
      }

      for (const previous of previousCodes) {
        try {
          await medusa.removePromotion(cartId, previous);
        } catch {
          // Engine-owned automatic promotions cannot be removed; the guard below catches leftovers.
        }
      }

      let cart: StoreCart | null = null;
      let rejection: string | null = null;
      try {
        cart = await medusa.addPromotion(cartId, code);
        // Medusa can accept a code and still grant nothing (for example when no line matches the
        // promotion's target). Only a code present on the returned cart is a real application.
        if (!hasPromotionCode(cart, code)) rejection = "not_eligible";
      } catch (error) {
        rejection = promotionRejectionReason((error as Error).message);
      }

      if (!rejection && cart) {
        // One offer at a time: if the engine kept an older promotion, drop it before returning.
        const extras = appliedPromotionCodes(cart).filter(
          (appliedCode) => appliedCode.toLowerCase() !== code.toLowerCase(),
        );
        for (const extra of extras) {
          try {
            await medusa.removePromotion(cartId, extra);
          } catch {
            // fall through to the read-back check
          }
        }
        if (extras.length) {
          const refreshed = await medusa.getCart(cartId).catch(() => null);
          if (refreshed) cart = refreshed;
        }
        if (appliedPromotionCodes(cart).length > 1) {
          // The engine refuses to release an offer. Refuse the swap rather than show 15%.
          for (const appliedCode of appliedPromotionCodes(cart)) {
            try {
              await medusa.removePromotion(cartId, appliedCode);
            } catch {
              // best effort
            }
          }
          for (const previous of previousCodes) {
            try {
              await medusa.addPromotion(cartId, previous);
            } catch {
              // best effort
            }
          }
          return json({
            type: "promotion-rejected",
            title: "promotion-rejected",
            status: 422,
            rejected_codes: [{ code, reason: "not_eligible" }],
            restored_codes: previousCodes,
            environment: config.environment,
            test_data: true,
            correlation_id: cid,
          }, 422);
        }
        const metadata = offerMetadata(cart, { appliedCode: null, optedOut: true });
        try {
          await medusa.updateCartMetadata(cartId, metadata);
        } catch {
          // The applied code is already on the cart; keep the discount visible.
        }
        return json({
          ...(await cartViewWithFulfilment({ ...cart, metadata })),
          applied_codes: [code],
          rejected_codes: [],
          environment: config.environment,
          test_data: true,
          correlation_id: cid,
        });
      }

      // Rejected: keep the customer's current offer and return the engine's reason.
      for (const previous of previousCodes) {
        try {
          await medusa.addPromotion(cartId, previous);
        } catch {
          // best effort restore
        }
      }
      return json({
        type: "promotion-rejected",
        title: "promotion-rejected",
        status: 422,
        rejected_codes: [{ code, reason: rejection ?? "not_eligible" }],
        restored_codes: previousCodes,
        environment: config.environment,
        test_data: true,
        correlation_id: cid,
      }, 422);
    } catch (error) {
      return problem(502, "upstream-error", (error as Error).message);
    }
  }

  // POST /v1/checkouts/razorpay/start — create the cart and Razorpay order.
  if (url.pathname === "/v1/checkouts/razorpay/start" && req.method === "POST") {
    if (config.paymentAdapterMode !== "provider" || !config.razorpayKeySecret) {
      return problem(503, "razorpay-not-configured", "Razorpay is not enabled.");
    }
    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return problem(400, "invalid-request-body", "Expected a JSON checkout body.");
    }
    const requestedChannel = body.channel === "b2b" ? "b2b" : "b2c";
    const rawLines = Array.isArray(body.lines) ? body.lines : [];
    const lines = rawLines
      .map((line) => {
        if (!line || typeof line !== "object") return null;
        const entry = line as { offerId?: unknown; quantity?: unknown; channel?: unknown };
        const offerId = typeof entry.offerId === "string" ? entry.offerId.trim() : "";
        const quantity = Number(entry.quantity);
        if (!offerId || !Number.isInteger(quantity) || quantity < 1 || quantity > 99) {
          return null;
        }
        return {
          offerId,
          quantity,
          channel: entry.channel === "b2b" ? "b2b" : "b2c",
        };
      })
      .filter(
        (line): line is { offerId: string; quantity: number; channel: "b2c" | "b2b" } =>
          line !== null,
      );
    if (lines.length === 0) return problem(400, "empty-cart", "The cart is empty.");
    if (lines.length > 30) return problem(400, "too-many-lines", "This cart has too many lines.");
    if (new Set(lines.map((line) => line.channel)).size !== 1 || lines[0].channel !== requestedChannel) {
      return problem(400, "mixed-cart", "The cart channel does not match its items.");
    }
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    const firstName =
      typeof body.firstName === "string" ? body.firstName.trim().slice(0, 80) : "";
    const lastName =
      typeof body.lastName === "string" ? body.lastName.trim().slice(0, 80) : "";
    const address1 =
      typeof body.address1 === "string" ? body.address1.trim().slice(0, 240) : "";
    const city = typeof body.city === "string" ? body.city.trim().slice(0, 120) : "";
    const postalCode =
      typeof body.postalCode === "string"
        ? body.postalCode.replace(/\D/g, "").slice(0, 6)
        : "";
    if (!email || !firstName || !lastName || !address1 || !city || !/^\d{6}$/.test(postalCode)) {
      return problem(
        400,
        "invalid-customer-details",
        "Email, name, address, city and a six-digit postal code are required.",
      );
    }
    const token = bearerToken(req);
    let authenticated: Exclude<AuthenticationResult, { response: Response }> | null = null;
    if (token) {
      const candidate = await authenticate(req);
      if ("response" in candidate) return candidate.response;
      authenticated = candidate;
      if (!hasAnyRole(authenticated.authorization, [
        "customer",
        "b2b_buyer",
        "b2b_account_admin",
        "b2b_approver",
      ])) {
        return problem(403, "checkout-forbidden", "This account cannot check out.");
      }
    }
    if (!authenticated && requestedChannel !== "b2c") {
      return problem(403, "sign-in-required", "Sign in to place a trade order.");
    }
    if (authenticated && requestedChannel === "b2b" && !isBusinessBuyer(authenticated.authorization)) {
      return problem(403, "trade-access-required", "A trade-enabled account is required.");
    }
    const effectiveEmail = authenticated?.user.email ?? email;
    if (authenticated && email && email !== effectiveEmail.toLowerCase()) {
      return problem(403, "identity-mismatch", "Checkout email must match the signed-in account.");
    }
    const rawMobile = typeof body.mobile === "string" ? body.mobile : "";
    const mobile = rawMobile ? normalizeIndianMobile(rawMobile) : null;
    if (!authenticated && !mobile) {
      return problem(400, "mobile-required", "A valid Indian mobile number is required.");
    }
    try {
      const prepared = await prepareRazorpayCart({
        lines: lines.map((line) => ({ offerId: line.offerId, quantity: line.quantity })),
        email: effectiveEmail,
        mobile: mobile ?? undefined,
        firstName,
        lastName,
        address1,
        city,
        postalCode,
        promoCode:
          typeof body.promoCode === "string"
            ? body.promoCode.trim().slice(0, 40) || undefined
            : undefined,
        channel: requestedChannel,
        regionId: authenticated ? regionFor(authenticated.authorization) : config.medusaRegionId,
        customerEmail: authenticated?.user.email,
        businessAccountId: authenticated?.authorization.businessAccountId,
      });
      if (authenticated) {
        await correlation.link(prepared.cart.id, { ownerUserId: authenticated.user.id });
      }
      const checkoutToken =
        authenticated
          ? null
          : signCheckoutToken({
              cartId: prepared.cart.id,
              collectionId: prepared.collection.id,
              sessionId: prepared.session.id,
              email: effectiveEmail,
              mobile: mobile!,
              exp: Date.now() + 30 * 60 * 1000,
            });
      return json(
        {
          cart_id: prepared.cart.id,
          payment_collection_id: prepared.collection.id,
          payment_session_id: prepared.session.id,
          razorpay_order_id: prepared.orderId,
          razorpay_key_id: prepared.keyId,
          amount_minor: prepared.amountMinor,
          currency: prepared.currency,
          checkout_token: checkoutToken,
          test_data: prepared.keyId.startsWith("rzp_test"),
          environment: config.environment,
          correlation_id: cid,
        },
        201,
      );
    } catch (error) {
      if ((error as { code?: string }).code === "promotion-rejected") {
        return problem(400, "promotion-rejected", "That promo code is not eligible for this cart.");
      }
      const fulfilmentFailure = fulfilmentProblem(error);
      if (fulfilmentFailure) return fulfilmentFailure;
      return problem(502, "razorpay-start-failed", (error as Error).message);
    }
  }

  // POST /v1/checkouts/razorpay/confirm — verify the Razorpay signature and complete the order.
  if (url.pathname === "/v1/checkouts/razorpay/confirm" && req.method === "POST") {
    if (config.paymentAdapterMode !== "provider" || !config.razorpayKeySecret) {
      return problem(503, "razorpay-not-configured", "Razorpay is not enabled.");
    }
    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return problem(400, "invalid-request-body", "Expected a JSON confirmation body.");
    }
    const cartId = typeof body.cart_id === "string" ? body.cart_id.trim() : "";
    const collectionId =
      typeof body.payment_collection_id === "string"
        ? body.payment_collection_id.trim()
        : "";
    const sessionId =
      typeof body.payment_session_id === "string" ? body.payment_session_id.trim() : "";
    const paymentId =
      typeof body.razorpay_payment_id === "string"
        ? body.razorpay_payment_id.trim()
        : "";
    const orderId =
      typeof body.razorpay_order_id === "string" ? body.razorpay_order_id.trim() : "";
    const signature =
      typeof body.razorpay_signature === "string"
        ? body.razorpay_signature.trim()
        : "";
    if (!cartId || !collectionId || !sessionId || !paymentId || !orderId || !signature) {
      return problem(
        400,
        "invalid-razorpay-confirmation",
        "Cart, payment session, payment, order and signature are required.",
      );
    }
    const expectedSignature = createHmac("sha256", config.razorpayKeySecret)
      .update(`${orderId}|${paymentId}`)
      .digest("hex");
    if (
      expectedSignature.length !== signature.length ||
      !timingSafeEqual(Buffer.from(expectedSignature), Buffer.from(signature))
    ) {
      return problem(400, "invalid-razorpay-signature", "Razorpay signature verification failed.");
    }
    const bearer = bearerToken(req);
    let authenticated: Exclude<AuthenticationResult, { response: Response }> | null = null;
    if (bearer) {
      const candidate = await authenticate(req);
      if ("response" in candidate) return candidate.response;
      authenticated = candidate;
    }
    let guest:
      | { email: string; mobile: string }
      | undefined;
    if (!authenticated) {
      const checkoutToken =
        typeof body.checkout_token === "string" ? body.checkout_token.trim() : "";
      const payload = checkoutToken ? verifyCheckoutToken(checkoutToken) : null;
      if (
        !payload ||
        payload.cartId !== cartId ||
        payload.collectionId !== collectionId ||
        payload.sessionId !== sessionId
      ) {
        return problem(401, "checkout-token-invalid", "The guest checkout session is invalid.");
      }
      guest = { email: payload.email, mobile: payload.mobile };
    } else {
      const owner = await authorizeCheckoutOwner(req, cartId);
      if ("response" in owner) return owner.response;
    }
    const cart = await medusa.getCart(cartId);
    if (String(cart.metadata?.razorpay_order_id ?? "") !== orderId) {
      return problem(409, "razorpay-order-mismatch", "The Razorpay order does not match this cart.");
    }
    return completeCanonicalCart({
      cartId,
      regionId: authenticated
        ? regionFor(authenticated.authorization)
        : config.medusaRegionId,
      cid,
      ownerUserId: authenticated?.user.id,
      guest,
      payment: {
        collectionId,
        sessionId,
        providerId: RAZORPAY_PAYMENT_PROVIDER_ID,
        providerPaymentId: paymentId,
        providerStatus: "captured",
      },
    });
  }

  // POST /v1/checkouts/razorpay/status — fallback when Razorpay's browser callback is delayed
  // or blocked. It only completes when Razorpay reports a captured/authorized payment.
  if (url.pathname === "/v1/checkouts/razorpay/status" && req.method === "POST") {
    if (config.paymentAdapterMode !== "provider") {
      return problem(503, "razorpay-not-configured", "Razorpay is not enabled.");
    }
    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return problem(400, "invalid-request-body", "Expected a JSON status body.");
    }
    const cartId = typeof body.cart_id === "string" ? body.cart_id.trim() : "";
    const collectionId =
      typeof body.payment_collection_id === "string"
        ? body.payment_collection_id.trim()
        : "";
    const sessionId =
      typeof body.payment_session_id === "string" ? body.payment_session_id.trim() : "";
    if (!cartId || !collectionId || !sessionId) {
      return problem(400, "invalid-razorpay-status", "Cart, payment collection and session are required.");
    }
    const bearer = bearerToken(req);
    let authenticated: Exclude<AuthenticationResult, { response: Response }> | null = null;
    if (bearer) {
      const candidate = await authenticate(req);
      if ("response" in candidate) return candidate.response;
      authenticated = candidate;
    }
    let guest: { email: string; mobile: string } | undefined;
    if (!authenticated) {
      const checkoutToken =
        typeof body.checkout_token === "string" ? body.checkout_token.trim() : "";
      const payload = checkoutToken ? verifyCheckoutToken(checkoutToken) : null;
      if (
        !payload ||
        payload.cartId !== cartId ||
        payload.collectionId !== collectionId ||
        payload.sessionId !== sessionId
      ) {
        return problem(401, "checkout-token-invalid", "The guest checkout session is invalid.");
      }
      guest = { email: payload.email, mobile: payload.mobile };
    } else {
      const owner = await authorizeCheckoutOwner(req, cartId);
      if ("response" in owner) return owner.response;
    }
    const cart = await medusa.getCart(cartId);
    const orderId = String(cart.metadata?.razorpay_order_id ?? "");
    if (!orderId) {
      return problem(409, "razorpay-order-missing", "This cart has no Razorpay order.");
    }
    try {
      const captured = await razorpayCapturedPayment(orderId);
      if (!captured) return json({ status: "pending" });
      return completeCanonicalCart({
        cartId,
        regionId: authenticated
          ? regionFor(authenticated.authorization)
          : config.medusaRegionId,
        cid,
        ownerUserId: authenticated?.user.id,
        guest,
        payment: {
          collectionId,
          sessionId,
          providerId: RAZORPAY_PAYMENT_PROVIDER_ID,
          providerPaymentId: captured.id,
          providerStatus: captured.status,
        },
      });
    } catch (error) {
      return problem(502, "razorpay-status-failed", (error as Error).message);
    }
  }

  // POST /v1/checkouts/cod/place — seller-collected cash on delivery. The order is
  // confirmed with cash due; no gateway is called and no payment is captured.
  if (url.pathname === "/v1/checkouts/cod/place" && req.method === "POST") {
    if (config.paymentAdapterMode !== "provider") {
      return problem(503, "cod-not-configured", "Cash on delivery is not enabled.");
    }
    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return problem(400, "invalid-request-body", "Expected a JSON checkout body.");
    }
    const parsed = parseCheckoutFields(body);
    if (!parsed.ok) return problem(parsed.status, parsed.code, parsed.message);
    const {
      channel: requestedChannel,
      lines,
      email,
      firstName,
      lastName,
      address1,
      city,
      postalCode,
      fulfilment,
    } = parsed.fields;
    const token = bearerToken(req);
    let authenticated: Exclude<AuthenticationResult, { response: Response }> | null = null;
    if (token) {
      const candidate = await authenticate(req);
      if ("response" in candidate) return candidate.response;
      authenticated = candidate;
      if (!hasAnyRole(authenticated.authorization, [
        "customer",
        "b2b_buyer",
        "b2b_account_admin",
        "b2b_approver",
      ])) {
        return problem(403, "checkout-forbidden", "This account cannot check out.");
      }
    }
    if (!authenticated && requestedChannel !== "b2c") {
      return problem(403, "sign-in-required", "Sign in to place a trade order.");
    }
    if (authenticated && requestedChannel === "b2b" && !isBusinessBuyer(authenticated.authorization)) {
      return problem(403, "trade-access-required", "A trade-enabled account is required.");
    }
    const effectiveEmail = authenticated?.user.email ?? email;
    if (authenticated && email && email !== effectiveEmail.toLowerCase()) {
      return problem(403, "identity-mismatch", "Checkout email must match the signed-in account.");
    }
    const rawMobile = typeof body.mobile === "string" ? body.mobile : "";
    const mobile = rawMobile ? normalizeIndianMobile(rawMobile) : null;
    if (!authenticated && !mobile) {
      return problem(400, "mobile-required", "A valid Indian mobile number is required.");
    }
    const idempotencyKey = (req.headers.get("idempotency-key") ?? "").trim();
    if (idempotencyKey.length < 8 || idempotencyKey.length > 128) {
      return problem(
        400,
        "idempotency-key-required",
        "A stable idempotency-key header is required for COD placement.",
      );
    }
    const buyerScope = authenticated?.user.id ?? `guest:${effectiveEmail}`;
    const promoCode =
      typeof body.promoCode === "string"
        ? body.promoCode.trim().slice(0, 40) || undefined
        : undefined;
    const requestHash = createHash("sha256")
      .update(
        JSON.stringify({
          lines,
          email: effectiveEmail,
          mobile,
          firstName,
          lastName,
          address1,
          city,
          postalCode,
          promoCode: promoCode ?? null,
          channel: requestedChannel,
          fulfilment,
        }),
      )
      .digest("hex");
    const claim = await codStore.beginRequest(buyerScope, idempotencyKey, requestHash);
    if (claim.state === "replay") {
      return json({ ...claim.response, idempotent_replay: true }, 200);
    }
    if (claim.state === "conflict") {
      return problem(
        409,
        "idempotency-conflict",
        "This idempotency key was already used with different checkout details.",
      );
    }
    if (claim.state === "in-flight") {
      return problem(
        409,
        "checkout-in-progress",
        "This checkout is already being placed. Please wait.",
      );
    }
    try {
      const prepared = await prepareCodCart({
        lines: lines.map((line) => ({ offerId: line.offerId, quantity: line.quantity })),
        email: effectiveEmail,
        mobile: mobile ?? undefined,
        firstName,
        lastName,
        address1,
        city,
        postalCode,
        promoCode,
        channel: requestedChannel,
        regionId: authenticated ? regionFor(authenticated.authorization) : config.medusaRegionId,
        customerEmail: authenticated?.user.email,
        businessAccountId: authenticated?.authorization.businessAccountId,
        buyerScope,
        fulfilment,
      });
      if (authenticated) {
        await correlation.link(prepared.cart.id, { ownerUserId: authenticated.user.id });
      }
      const completion = await completeCanonicalCart({
        cartId: prepared.cart.id,
        regionId: authenticated
          ? regionFor(authenticated.authorization)
          : config.medusaRegionId,
        cid,
        ownerUserId: authenticated?.user.id,
        guest: authenticated
          ? undefined
          : { email: effectiveEmail, mobile: mobile! },
        payment: {
          collectionId: prepared.collection.id,
          sessionId: prepared.session.id,
          providerId: COD_PAYMENT_PROVIDER_ID,
          method: "cod",
          expectedMinor: prepared.amountMinor,
        },
      });
      if (!completion.ok) {
        await codStore.clearRequest(buyerScope, idempotencyKey);
        return completion;
      }
      const payload = (await completion.clone().json()) as Record<string, unknown>;
      const orderGroup = payload.order_group as { id?: string } | undefined;
      if (payload.type === "order_group" && orderGroup?.id) {
        await codStore.ensureCollection({
          orderGroupId: orderGroup.id,
          checkoutRef: prepared.cart.id,
          buyerScope,
          expectedMinor: prepared.amountMinor,
        });
      }
      await codStore.completeRequest(
        buyerScope,
        idempotencyKey,
        prepared.cart.id,
        payload,
      );
      return completion;
    } catch (error) {
      await codStore.clearRequest(buyerScope, idempotencyKey).catch(() => undefined);
      if ((error as { code?: string }).code === "promotion-rejected") {
        return problem(400, "promotion-rejected", "That promo code is not eligible for this cart.");
      }
      if ((error as { code?: string }).code === "cod-not-eligible") {
        return problem(400, "cod-not-eligible", (error as Error).message);
      }
      const fulfilmentFailure = fulfilmentProblem(error);
      if (fulfilmentFailure) return fulfilmentFailure;
      console.error("[cod-checkout]", error);
      return problem(502, "cod-checkout-failed", (error as Error).message);
    }
  }

  // Seller pickup queue: every pickup order of this seller, backfilled from the order snapshots.
  if (url.pathname === "/v1/seller/pickup/orders" && req.method === "GET") {
    const seller = await requireSeller(req);
    if ("response" in seller) return seller.response;
    const sellerId = seller.authorization.sellerId!;
    const records = await correlation.list(500);
    for (const record of records) {
      const seed = pickupOrderSeedFromCorrelation(record);
      if (seed && seed.sellerId === sellerId) await pickupOrderStore.ensure(seed);
    }
    const items = await pickupOrderStore.listForSeller(sellerId);
    return json({
      items,
      seller_id: sellerId,
      test_data: config.environment !== "production",
      correlation_id: cid,
    });
  }

  // Seller pickup lifecycle: ready (issue/re-issue collection code + email buyer) and collect (OTP).
  const sellerPickupAction = url.pathname.match(
    /^\/v1\/seller\/pickup\/orders\/([^/]+)\/(ready|collect)$/,
  );
  if (sellerPickupAction && req.method === "POST") {
    const seller = await requireSeller(req);
    if ("response" in seller) return seller.response;
    const sellerId = seller.authorization.sellerId!;
    const orderGroupId = decodeURIComponent(sellerPickupAction[1]);
    const action = sellerPickupAction[2] as "ready" | "collect";

    let existing = await pickupOrderStore.get(orderGroupId);
    let correlationRecord: CorrelationRecord | null = null;
    if (!existing || existing.sellerId !== sellerId) {
      // A fresh pickup order may not be in the queue yet: backfill from its correlation snapshot.
      const records = await correlation.list(500);
      correlationRecord = records.find((record) => record.medusa_order_group_id === orderGroupId) ?? null;
      const seed = correlationRecord ? pickupOrderSeedFromCorrelation(correlationRecord) : null;
      if (seed && seed.sellerId === sellerId) {
        await pickupOrderStore.ensure(seed);
        existing = await pickupOrderStore.get(orderGroupId);
      }
    }
    if (!existing || existing.sellerId !== sellerId) {
      return problem(404, "pickup-order-not-found", "Pickup order not found for this seller.");
    }

    let body: Record<string, unknown> = {};
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      body = {};
    }

    if (action === "ready") {
      const refusal = pickupActionProblem({ status: existing.status }, "ready");
      if (refusal) return problem(refusal.status, refusal.code, refusal.message);
      const otp = generatePickupOtp();
      const expiresAt = new Date(Date.now() + PICKUP_OTP_TTL_MS).toISOString();
      const updated = await pickupOrderStore.markReady({
        orderGroupId,
        sellerId,
        otpHash: hashPickupOtp(orderGroupId, otp),
        otpExpiresAt: expiresAt,
      });
      if (!updated) {
        return problem(409, "invalid-transition", "This pickup order can no longer be marked ready.");
      }
      let emailTarget = updated.buyerEmail;
      if (!emailTarget && !correlationRecord) {
        const records = await correlation.list(500);
        correlationRecord = records.find((record) => record.medusa_order_group_id === orderGroupId) ?? null;
      }
      if (!emailTarget && correlationRecord) {
        const seed = pickupOrderSeedFromCorrelation(correlationRecord);
        if (seed) emailTarget = await resolvePickupBuyerEmail(correlationRecord, seed);
      }
      const emailWarning = await sendPickupReadyEmail(
        { ...updated, buyerEmail: emailTarget },
        otp,
        expiresAt,
      );
      return json({
        order: updated,
        code_issued: true,
        code_expires_at: expiresAt,
        email_sent: emailWarning === null,
        email_warning: emailWarning,
        seller_id: sellerId,
        test_data: config.environment !== "production",
        correlation_id: cid,
      });
    }

    // action === "collect"
    const paymentMethod =
      body.payment_method === "upi" ? "upi" : body.payment_method === "cash" ? "cash" : null;
    const otp = typeof body.otp === "string" ? body.otp.replace(/\D/g, "").slice(0, 6) : "";
    const refusal = pickupActionProblem(
      {
        status: existing.status,
        otpExpiresAt: existing.otpExpiresAt,
        otpAttempts: existing.otpAttempts,
      },
      "collect",
      { paymentMethod },
    );
    if (refusal) return problem(refusal.status, refusal.code, refusal.message);
    const secret = await pickupOrderStore.getSecret(orderGroupId, sellerId);
    if (!secret?.otpHash) {
      return problem(409, "otp-missing", "No live collection code for this order. Send a new code first.");
    }
    if (!verifyPickupOtp(orderGroupId, otp, secret.otpHash)) {
      const attempts = await pickupOrderStore.recordOtpFailure(orderGroupId, sellerId);
      const left = Math.max(0, PICKUP_OTP_MAX_ATTEMPTS - attempts);
      return problem(
        400,
        "invalid-otp",
        left > 0
          ? `That code does not match. ${left} attempt${left === 1 ? "" : "s"} left.`
          : "That code does not match and this order is now locked. Send a new code to the buyer.",
      );
    }
    const collected = await pickupOrderStore.markCollected({
      orderGroupId,
      sellerId,
      method: paymentMethod!,
      collectedBy: seller.user.id ?? null,
    });
    if (!collected) {
      return problem(409, "invalid-transition", "This pickup order was already collected.");
    }

    // Record the cash/UPI collection against the COD ledger so dues and receipts stay truthful.
    let codRecorded = false;
    let codWarning: string | null = null;
    try {
      const record =
        correlationRecord ?? (await correlation.getByOrderGroup(orderGroupId));
      if (record && record.payment_evidence?.payment_mode === "cod") {
        const expectedMinor = Number(record.payment_evidence?.expected_minor ?? collected.totalMinor);
        const group = record.medusa_order_group ?? {};
        const buyerScope =
          record.owner_user_id ??
          `guest:${String((group.guest_contact as { email?: string } | undefined)?.email ?? "")}`;
        const collection = await codStore.ensureCollection({
          orderGroupId,
          checkoutRef: record.checkout_ref,
          buyerScope,
          expectedMinor,
        });
        const updatedCollection = await codStore.recordCollection({
          orderGroupId,
          status: "collected",
          collectedMinor: collected.totalMinor,
          collectorKind: "seller",
          collectorUserId: seller.user.id ?? null,
          proofRef: `pickup:${orderGroupId}`,
          reason: null,
          actorRoles: seller.authorization.roles,
          eventType: "cod.pickup_collected",
        });
        codRecorded = true;
        const policy = await codStore.getPolicy(sellerId);
        if (policy) {
          await postCodDues({
            orderGroupId,
            record,
            sellerId,
            policy,
            status: "collected",
            period: updatedCollection.collected_at ?? new Date().toISOString(),
          });
        }
        void collection;
      }
    } catch (error) {
      codWarning = (error as Error).message;
      console.error("[pickup] cod recording failed:", codWarning);
    }

    return json({
      order: collected,
      collected: true,
      payment_method: paymentMethod,
      cod_recorded: codRecorded,
      cod_warning: codWarning,
      seller_id: sellerId,
      test_data: config.environment !== "production",
      correlation_id: cid,
    });
  }

  // Seller COD cash capture. The seller records what was actually collected at delivery.
  const sellerCod = url.pathname.match(/^\/v1\/seller\/shipments\/([^/]+)\/cod$/);
  if (sellerCod) {
    const seller = await requireSeller(req);
    if ("response" in seller) return seller.response;
    const sellerId = seller.authorization.sellerId!;
    const shipment = await logistics.get(sellerCod[1]);
    if (!shipment || shipment.sellerId !== sellerId) return problem(404, "shipment-not-found");
    const record = await correlation.getByOrderGroup(shipment.orderGroupId);
    if (!record || record.payment_evidence?.payment_mode !== "cod") {
      return problem(409, "not-a-cod-order", "This shipment is not a cash-on-delivery order.");
    }
    const expectedMinor = Number(record.payment_evidence?.expected_minor ?? 0);
    const group = record.medusa_order_group ?? {};
    const buyerScope =
      record.owner_user_id ??
      `guest:${String((group.guest_contact as { email?: string } | undefined)?.email ?? "")}`;
    const collection = await codStore.ensureCollection({
      orderGroupId: shipment.orderGroupId,
      checkoutRef: record.checkout_ref,
      buyerScope,
      expectedMinor,
    });
    if (req.method === "GET") {
      const dues = await codStore.listDues({ sellerId, limit: 50 });
      const receipts = await codStore.listReceipts({ sellerId });
      const dueTotal = duesTotals(dues);
      const paid = receipts.reduce((total, receipt) => total + receipt.amount_minor, 0);
      return json({
        collection,
        events: await codStore.listEvents(shipment.orderGroupId),
        dues,
        receipts,
        dues_total_minor: dueTotal,
        dues_paid_minor: paid,
        dues_balance_minor: Math.max(0, dueTotal - paid),
        seller_id: sellerId,
        test_data: config.environment !== "production",
        correlation_id: cid,
      });
    }
    if (req.method === "POST") {
      let body: Record<string, unknown>;
      try {
        body = (await req.json()) as Record<string, unknown>;
      } catch {
        return problem(400, "invalid-request-body", "Expected a JSON body.");
      }
      const status = body.status === "short" || body.status === "refused" ? body.status : "collected";
      const amount = Math.round(Number(body.amount_minor ?? 0));
      const proof = typeof body.proof_ref === "string" ? body.proof_ref.trim().slice(0, 200) : "";
      const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 500) : "";
      if (status === "collected" && !proof) {
        return problem(400, "proof-required", "A proof reference is required for cash collection.");
      }
      if (status !== "collected" && !reason) {
        return problem(400, "reason-required", "A reason is required for a short or refused entry.");
      }
      if (collection.collected_at && (await codStore.isPeriodClosed(new Date(collection.collected_at).toISOString().slice(0, 7)))) {
        return problem(409, "period-closed", "That COD dues period is closed.");
      }
      try {
        const updated = await codStore.recordCollection({
          orderGroupId: shipment.orderGroupId,
          status,
          collectedMinor: amount,
          collectorKind: "seller",
          collectorUserId: seller.user.id,
          proofRef: proof || null,
          reason: reason || null,
          actorRoles: seller.authorization.roles,
          eventType: "cod.seller_recorded",
          expectedVersion:
            typeof body.expected_version === "number" ? body.expected_version : undefined,
        });
        const policy = await codStore.getPolicy(sellerId);
        if (policy) {
          await postCodDues({
            orderGroupId: shipment.orderGroupId,
            record,
            sellerId,
            policy,
            status,
            period: updated.collected_at,
          });
        }
        const dues = await codStore.listDues({ sellerId, limit: 50 });
        const receipts = await codStore.listReceipts({ sellerId });
        const dueTotal = duesTotals(dues);
        const paid = receipts.reduce((total, receipt) => total + receipt.amount_minor, 0);
        return json({
          collection: updated,
          events: await codStore.listEvents(shipment.orderGroupId),
          dues,
          receipts,
          dues_total_minor: dueTotal,
          dues_paid_minor: paid,
          dues_balance_minor: Math.max(0, dueTotal - paid),
          seller_id: sellerId,
          test_data: config.environment !== "production",
          correlation_id: cid,
        });
      } catch (error) {
        const code = (error as { code?: string }).code;
        if (code === "version-conflict") return problem(409, code, (error as Error).message);
        if (code === "amount-mismatch" || code === "invalid-transition" || code === "not-found") {
          return problem(400, code, (error as Error).message);
        }
        return problem(502, "cod-capture-failed", (error as Error).message);
      }
    }
  }

  // Admin COD correction and readback. Corrections always carry a reason and an audit event.
  const adminCod = url.pathname.match(/^\/v1\/admin\/orders\/([^/]+)\/cod$/);
  if (adminCod) {
    const operator = await requireAnyRole(req, ["super_admin", "finance_operator"]);
    if ("response" in operator) return operator.response;
    const orderGroupId = adminCod[1];
    const record = await correlation.getByOrderGroup(orderGroupId);
    if (!record || record.payment_evidence?.payment_mode !== "cod") {
      return problem(409, "not-a-cod-order", "This order is not cash on delivery.");
    }
    const expectedMinor = Number(record.payment_evidence?.expected_minor ?? 0);
    const group = record.medusa_order_group ?? {};
    const buyerScope =
      record.owner_user_id ??
      `guest:${String((group.guest_contact as { email?: string } | undefined)?.email ?? "")}`;
    const collection = await codStore.ensureCollection({
      orderGroupId,
      checkoutRef: record.checkout_ref,
      buyerScope,
      expectedMinor,
    });
    if (req.method === "GET") {
      return json({
        collection,
        events: await codStore.listEvents(orderGroupId),
        test_data: config.environment !== "production",
        correlation_id: cid,
      });
    }
    if (collection.collected_at && (await codStore.isPeriodClosed(new Date(collection.collected_at).toISOString().slice(0, 7)))) {
      return problem(409, "period-closed", "That COD dues period is closed.");
    }
    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return problem(400, "invalid-request-body", "Expected a JSON body.");
    }
    const status = body.status === "short" || body.status === "refused" ? body.status : "collected";
    const amount = Math.round(Number(body.amount_minor ?? 0));
    const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 500) : "";
    if (!reason) {
      return problem(400, "reason-required", "An admin COD correction requires a reason.");
    }
    if (status !== "refused" && amount > COD_CASH_APPROVAL_THRESHOLD_MINOR) {
      const approval = await codStore.createApproval({
        actionType: "cash_correction",
        orderGroupId,
        sellerId: null,
        payload: {
          status,
          amount_minor: amount,
          proof_ref: typeof body.proof_ref === "string" ? body.proof_ref.trim().slice(0, 200) : null,
          reason,
          expected_version:
            typeof body.expected_version === "number" ? body.expected_version : null,
        },
        requestedBy: operator.user.id,
      });
      return json(
        {
          approval_required: true,
          approval,
          threshold_minor: COD_CASH_APPROVAL_THRESHOLD_MINOR,
          test_data: config.environment !== "production",
          correlation_id: cid,
        },
        202,
      );
    }
    try {
      const updated = await codStore.recordCollection({
        orderGroupId,
        status,
        collectedMinor: amount,
        collectorKind: "admin",
        collectorUserId: operator.user.id,
        proofRef:
          typeof body.proof_ref === "string" ? body.proof_ref.trim().slice(0, 200) : null,
        reason,
        actorRoles: operator.authorization.roles,
        eventType: "cod.admin_corrected",
        expectedVersion:
          typeof body.expected_version === "number" ? body.expected_version : undefined,
      });
      const group = record.medusa_order_group ?? {};
      const lines = Array.isArray(group.lines)
        ? (group.lines as Array<Record<string, unknown>>)
        : [];
      const sellerIds = [
        ...new Set(
          lines
            .map((line) => (typeof line.seller_id === "string" ? line.seller_id : ""))
            .filter(Boolean),
        ),
      ];
      for (const sellerId of sellerIds) {
        const policy = await codStore.getPolicy(sellerId);
        if (!policy) continue;
        await postCodDues({
          orderGroupId,
          record,
          sellerId,
          policy,
          status: updated.status,
          period: updated.collected_at,
        });
      }
      return json({
        collection: updated,
        events: await codStore.listEvents(orderGroupId),
        test_data: config.environment !== "production",
        correlation_id: cid,
      });
    } catch (error) {
      const code = (error as { code?: string }).code;
      if (code === "version-conflict") return problem(409, code, (error as Error).message);
      if (code === "amount-mismatch" || code === "invalid-transition" || code === "not-found") {
        return problem(400, code, (error as Error).message);
      }
      return problem(502, "cod-correction-failed", (error as Error).message);
    }
  }

  // POST /v1/guest/cart-quote — public B2C quote without creating an account.
  if (url.pathname === "/v1/guest/cart-quote" && req.method === "POST") {
    let raw: unknown;
    try {
      raw = await req.json();
    } catch {
      return problem(400, "invalid-request-body", "Expected a JSON quote body.");
    }
    const parsed = parseGuestQuoteBody(raw);
    if (!parsed.ok) return problem(400, "invalid-guest-quote", parsed.error);
    try {
      const cart = await prepareGuestCart({
        lines: parsed.value.lines,
        email: `guest-quote+${randomUUID()}@bazarbee.invalid`,
        firstName: "Guest",
        lastName: "Buyer",
        address1: "Quote address",
        city: "Jaipur",
        postalCode: parsed.value.postalCode,
        promoCode: parsed.value.promoCode,
        fulfilment: parsed.value.fulfilment,
      });
      return json({
        ...(await cartViewWithFulfilment(cart)),
        item_count: cart.items?.length ?? 0,
        environment: config.environment,
        test_data: true,
        correlation_id: cid,
      });
    } catch (error) {
      if ((error as { code?: string }).code === "promotion-rejected") {
        return problem(400, "promotion-rejected", "That promo code is not eligible for this cart.");
      }
      const fulfilmentFailure = fulfilmentProblem(error);
      if (fulfilmentFailure) return fulfilmentFailure;
      return problem(502, "upstream-error", (error as Error).message);
    }
  }

  // POST /v1/guest/checkout — public B2C checkout. An account is never created; the normalized
  // mobile and email are stored on the order so delivery and support can reach the buyer.
  if (url.pathname === "/v1/guest/checkout" && req.method === "POST") {
    const requestKey = req.headers.get("idempotency-key")?.trim() ?? "";
    if (!/^[A-Za-z0-9._:-]{16,100}$/.test(requestKey)) {
      return problem(
        400,
        "idempotency-key-required",
        "A 16-100 character Idempotency-Key header is required.",
      );
    }
    let raw: unknown;
    try {
      raw = await req.json();
    } catch {
      return problem(400, "invalid-request-body", "Expected a JSON checkout body.");
    }
    const parsed = parseGuestCheckoutBody(raw);
    if (!parsed.ok) return problem(400, "invalid-guest-checkout", parsed.error);
    const requestHash = createHash("sha256")
      .update(JSON.stringify(parsed.value))
      .digest("hex");
    let reservation;
    try {
      reservation = await guestCheckout.begin(requestKey, requestHash);
    } catch (error) {
      if ((error as { code?: string }).code === "idempotency-key-reuse") {
        return problem(
          409,
          "idempotency-key-reuse",
          "This checkout key was already used for a different cart.",
        );
      }
      return problem(502, "guest-checkout-store-unavailable", (error as Error).message);
    }
    if (reservation.response) {
      return json({ ...reservation.response, idempotent_replay: true });
    }
    if (reservation.cart_id) {
      return problem(
        409,
        "guest-checkout-in-progress",
        "This checkout is already being processed. Retry shortly.",
      );
    }
    let completionBody: Record<string, unknown> | null = null;
    let cartAttached = false;
    let completionAttempted = false;
    try {
      const cart = await prepareGuestCart(
        parsed.value,
        async (cartId) => {
          const attached = await guestCheckout.attachCart(requestKey, cartId);
          if (!attached) {
            throw Object.assign(new Error("Another guest checkout attempt won the reservation."), {
              code: "guest-checkout-in-progress",
            });
          }
          cartAttached = true;
        },
      );
      completionAttempted = true;
      const response = await completeCanonicalCart({
        cartId: cart.id,
        regionId: config.medusaRegionId,
        cid,
        guest: { email: parsed.value.email, mobile: parsed.value.mobile },
      });
      if (response.status >= 400) {
        // Once a cart exists, keep the reservation. A retry must not create a second order while
        // the first attempt may still have completed in Medusa.
        if (!cartAttached) await guestCheckout.fail(requestKey);
        return response;
      }
      completionBody = (await response.clone().json()) as Record<string, unknown>;
      await guestCheckout.complete(requestKey, completionBody);
      return response;
    } catch (error) {
      const code = (error as { code?: string }).code;
      if (code !== "guest-checkout-in-progress" && !completionBody && !completionAttempted) {
        await guestCheckout.fail(requestKey).catch(() => undefined);
      }
      if (code === "promotion-rejected") {
        // No order was attempted; release the key so the buyer can retry without the code.
        await guestCheckout.fail(requestKey).catch(() => undefined);
        return problem(400, "promotion-rejected", "That promo code is not eligible for this cart.");
      }
      if (code === "guest-checkout-in-progress") {
        return problem(
          409,
          "guest-checkout-in-progress",
          "This checkout is already being processed. Retry shortly.",
        );
      }
      const fulfilmentFailure = fulfilmentProblem(error);
      if (fulfilmentFailure) return fulfilmentFailure;
      return problem(502, "upstream-error", (error as Error).message);
    }
  }

  // POST /v1/carts — create a canonical Medusa cart (Commerce)
  if (url.pathname === "/v1/carts" && req.method === "POST") {
    const authenticated = await requireAnyRole(req, ["customer", "b2b_buyer", "b2b_account_admin", "b2b_approver"]);
    if ("response" in authenticated) return authenticated.response;
    let body: { region_id?: string; currency_code?: string; channel?: string } = {};
    try {
      const text = await req.text();
      if (text.trim()) {
        body = JSON.parse(text) as { region_id?: string; currency_code?: string; channel?: string };
      }
    } catch {
      return problem(400, "invalid-request-body", "Expected a JSON body.");
    }
    // B2B vs B2C is an explicit sales channel. A missing channel defaults to B2C; B2B clients
    // must send b2b_app or b2b_web. This prevents a dual-role tester from creating a trade cart
    // through an API call that omits the channel.
    const wantsB2B = typeof body.channel === "string" && body.channel
      ? body.channel.toLowerCase().startsWith("b2b")
      : false;
    if (
      wantsB2B &&
      !hasAnyRole(authenticated.authorization, [
        "b2b_buyer",
        "b2b_account_admin",
        "b2b_approver",
      ])
    ) {
      return problem(
        403,
        "trade-access-required",
        "A trade-enabled account is required for a B2B cart.",
      );
    }
    const allowedChannels = ["b2c_app", "b2c_web", "b2b_app", "b2b_web"];
    if (typeof body.channel === "string" && body.channel && !allowedChannels.includes(body.channel)) {
      return problem(400, "invalid-channel", `channel must be one of ${allowedChannels.join(", ")}`);
    }
    const channel = wantsB2B ? "b2b" : "b2c";
    try {
      const cart = await medusa.createCart(
        // A Medusa country belongs to one operational region. The separate B2B region is a
        // read-side pricing context and has no countries, so it cannot accept an Indian address.
        // Canonical carts default to the India delivery region for both channels.
        body.region_id ?? config.medusaRegionId,
        body.currency_code ?? "inr",
        { customerEmail: authenticated.user.email },
      );
      // Medusa's store API allows only a single sales channel per publishable key, so B2B vs B2C is
      // carried as cart metadata. Cart metadata propagates to the canonical order, so the
      // marketplace admin can separate B2B from B2C on real orders.
      const metadata: Record<string, unknown> = { ...(cart.metadata ?? {}), channel };
      if (channel === "b2b" && authenticated.authorization.businessAccountId) {
        metadata.business_account_id = authenticated.authorization.businessAccountId;
      } else {
        delete metadata.business_account_id;
      }
      await medusa.updateCartMetadata(cart.id, metadata);
      await correlation.link(cart.id, { ownerUserId: authenticated.user.id });
      return json({
        ...(await cartViewWithFulfilment({ ...cart, metadata })),
        channel,
        business_account_id:
          channel === "b2b" ? authenticated.authorization.businessAccountId ?? null : null,
        environment: config.environment,
        test_data: true,
        correlation_id: cid,
      }, 201);
    } catch (error) {
      return problem(502, "upstream-error", (error as Error).message);
    }
  }

  // POST /v1/carts/{cartId}/customer-details — attach checkout contact and delivery address.
  const cartCustomerDetails = url.pathname.match(/^\/v1\/carts\/([^/]+)\/customer-details$/);
  if (cartCustomerDetails && req.method === "POST") {
    const cartId = cartCustomerDetails[1];
    const authenticated = await authorizeCheckoutOwner(req, cartId);
    if ("response" in authenticated) return authenticated.response;
    let body: {
      email?: string;
      shipping_address?: Partial<StoreAddress>;
      fulfilment?: string;
    };
    try {
      body = (await req.json()) as {
        email?: string;
        shipping_address?: Partial<StoreAddress>;
        fulfilment?: string;
      };
    } catch {
      return problem(400, "invalid-request-body", "Expected a JSON body.");
    }
    const address = body.shipping_address;
    const fulfilment: FulfilmentMode = body.fulfilment === "pickup" ? "pickup" : "delivery";
    if (
      !body.email?.trim() ||
      !address?.first_name?.trim() ||
      !address.last_name?.trim() ||
      !address.address_1?.trim() ||
      !address.city?.trim() ||
      !/^\d{6}$/.test(address.postal_code ?? "") ||
      address.country_code?.toUpperCase() !== "IN"
    ) {
      return problem(
        400,
        "invalid-customer-details",
        "email and a complete Indian shipping address with a six-digit postcode are required.",
      );
    }
    if (body.email.trim().toLowerCase() !== authenticated.user.email.toLowerCase()) {
      return problem(403, "identity-mismatch", "Checkout email must match the authenticated pilot user.");
    }
    try {
      await medusa.updateCartCustomerDetails(cartId, {
        email: body.email.trim(),
        shipping_address: {
          first_name: address.first_name.trim(),
          last_name: address.last_name.trim(),
          address_1: address.address_1.trim(),
          ...(address.address_2?.trim()
            ? { address_2: address.address_2.trim() }
            : {}),
          city: address.city.trim(),
          ...(address.province?.trim()
            ? { province: address.province.trim() }
            : {}),
          postal_code: address.postal_code!,
          country_code: "in",
          ...(address.phone?.trim() ? { phone: address.phone.trim() } : {}),
        },
      });
      // R6: the fee resolves from the home-selected address now, not at
      // checkout. Applying here keeps the cart total honest before the
      // customer visits checkout.
      const cart =
        fulfilment === "pickup"
          ? await applyPickupForCart(cartId, address.postal_code)
          : await applyDeliveryForCart(cartId);
      return json({
        ...(await cartViewWithFulfilment(cart)),
        environment: config.environment,
        test_data: true,
        correlation_id: cid,
      });
    } catch (error) {
      const fulfilmentFailure = fulfilmentProblem(error);
      if (fulfilmentFailure) return fulfilmentFailure;
      console.error("[cart-customer-details]", error);
      return problem(502, "upstream-error", (error as Error).message);
    }
  }

  // GET /v1/carts/{cartId}/shipping-options — seller-aware eligible delivery choices.
  const cartShippingOptions = url.pathname.match(/^\/v1\/carts\/([^/]+)\/shipping-options$/);
  if (cartShippingOptions && req.method === "GET") {
    const authenticated = await authorizeCheckoutOwner(req, cartShippingOptions[1]);
    if ("response" in authenticated) return authenticated.response;
    try {
      const options = await medusa.listShippingOptions(cartShippingOptions[1]);
      options.sort((a, b) => a.amount - b.amount || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
      return json({
        shipping_options: options.map((option) => ({
          ...option,
          amount: medusaToMinorOr(option.amount),
          tier: deliveryTierFor(option),
          description: option.type?.description ?? null,
          label: option.type?.label ?? null,
          currency_code: "INR",
        })),
        environment: config.environment,
        test_data: true,
        correlation_id: cid,
      });
    } catch (error) {
      return problem(502, "upstream-error", (error as Error).message);
    }
  }

  // POST /v1/carts/{cartId}/delivery — (re)resolve the single Delivery method per seller.
  // Used after an address/pincode change and whenever the cart page reloads.
  const cartDelivery = url.pathname.match(/^\/v1\/carts\/([^/]+)\/delivery$/);
  if (cartDelivery && req.method === "POST") {
    const cartId = cartDelivery[1];
    const authenticated = await authorizeCheckoutOwner(req, cartId);
    if ("response" in authenticated) return authenticated.response;
    try {
      const cart = await applyDeliveryForCart(cartId);
      return json({
        ...(await cartViewWithFulfilment(cart)),
        environment: config.environment,
        test_data: true,
        correlation_id: cid,
      });
    } catch (error) {
      const fulfilmentFailure = fulfilmentProblem(error);
      if (fulfilmentFailure) return fulfilmentFailure;
      return problem(502, "upstream-error", (error as Error).message);
    }
  }

  // GET /v1/pickup/availability?sku=..&pincode=..[&seller=..]
  // Public and read-only: the product page asks before a cart exists. Only the
  // coverage point is reported — the legacy Banswara fallback is true for every
  // pincode and would mislead buyers outside the pilot area.
  if (url.pathname === "/v1/pickup/availability" && req.method === "GET") {
    const pincode = (url.searchParams.get("pincode") ?? "").replace(/\D/g, "").slice(0, 6);
    const sku = (url.searchParams.get("sku") ?? "").trim().toUpperCase();
    const sellerParam = (url.searchParams.get("seller") ?? "").trim();
    const mode = config.pickupCoverageMode;
    const request = { sku: sku || null, customer_pincode: pincode, mode };
    if (!/^\d{6}$/.test(pincode)) {
      return problem(400, "invalid-pincode", "A six-digit pincode is required.");
    }
    if (!sku && !sellerParam) {
      return problem(400, "invalid-request", "Pass sku (and optionally seller) to check pickup.");
    }
    try {
      let sellerId = sellerParam || null;
      let offersBySku: Awaited<ReturnType<typeof medusa.listOffersBySkus>> = [];
      if (sku) {
        offersBySku = await medusa.listOffersBySkus([sku]);
        const sellers = [
          ...new Set(
            offersBySku
              .map((offer) => offer.seller_id)
              .filter((id): id is string => typeof id === "string" && id.length > 0),
          ),
        ];
        if (!sellerId) {
          if (sellers.length !== 1) {
            return json({
              ...request,
              available: false,
              reason: "seller_ambiguous",
              message:
                sellers.length === 0
                  ? "No seller currently offers this SKU."
                  : "More than one seller offers this SKU; pass seller to check pickup.",
              sellers,
            });
          }
          sellerId = sellers[0];
        } else if (!sellers.includes(sellerId)) {
          // Older catalogues can have an offer SKU that differs from the variant SKU
          // shown on the product page. Keep the coverage-only check for that case
          // rather than failing availability outright; checkout still resolves the
          // product policy from the authoritative offer behind each cart line.
          offersBySku = [];
        }
      }
      if (!sellerId) {
        return json({
          ...request,
          available: false,
          reason: "seller_missing",
          message: "A seller is required to check pickup.",
        });
      }

      // Resolve the product policy for the selected SKU + seller offer.
      let productMode: ProductFulfilmentMode = "both";
      let pinId: string | null = null;
      let productFulfilment: ReturnType<typeof publicProductFulfilment> | null = null;
      if (sku) {
        const sellerOffer =
          offersBySku.find(
            (offer) =>
              offer.seller_id === sellerId &&
              (offer.sku ?? "").toUpperCase() === sku,
          ) ?? offersBySku.find((offer) => offer.seller_id === sellerId);
        const productId = sellerOffer?.product_id ?? null;
        let product: Awaited<ReturnType<typeof medusa.getProduct>> | null = null;
        if (productId) {
          try {
            product = await medusa.getProduct(productId, salesChannelIdFor("b2c"));
          } catch {
            try {
              product = await medusa.getProduct(productId);
            } catch {
              product = null;
            }
          }
        }
        if (product) {
          const parsed = parseProductFulfilmentMetadata(product.metadata);
          productFulfilment = publicProductFulfilment(product.metadata);
          if (!parsed.ok) {
            return json({
              ...request,
              available: false,
              seller_id: sellerId,
              reason: "fulfilment_misconfigured",
              message: parsed.error,
              product_fulfilment: productFulfilment,
            });
          }
          productMode = parsed.config.mode;
          pinId = parsed.config.pickup_point_by_seller[sellerId] ?? null;
          if (productMode === "delivery_only") {
            return json({
              ...request,
              available: false,
              seller_id: sellerId,
              reason: "pickup_not_offered",
              message: "This product is available for delivery only.",
              product_fulfilment: productFulfilment,
            });
          }
        }
      }

      if (mode === "legacy") {
        return json({
          ...request,
          available: false,
          seller_id: sellerId,
          reason: "coverage_disabled",
          message:
            pinId || productMode === "pickup_only"
              ? "Pickup coverage must be enabled before this pickup point or pickup-only product can be used."
              : "Pickup coverage is not enabled for this store.",
          product_fulfilment: productFulfilment,
          pickup_point_assigned: Boolean(pinId),
        });
      }

      const resolution = await pickupStore.resolveForCart({
        sellerId,
        customerPincode: pincode,
        lines: [{ sku: sku || null }],
      });
      if (pinId && sku) {
        try {
          const routed = await pickupStore.routedSkusForSeller(sellerId, [sku]);
          if (routed.has(sku.toUpperCase())) {
            pinId = null;
          }
        } catch {
          // Keep the existing pin behaviour if routing lookup is unavailable.
        }
      }
      const pinPoint = pinId ? await pickupStore.getPointById(pinId) : null;
      const decision = decidePinnedPickup({
        coverageMode: config.pickupCoverageMode,
        sellerId,
        hasPin: Boolean(pinId),
        pinPoint,
        requiresConfiguredRoute: productMode === "pickup_only",
        resolution,
      });
      if (decision.action === "refuse") {
        return json({
          ...request,
          available: false,
          seller_id: sellerId,
          reason: decision.reason,
          fulfilment_reason: pinnedReasonToFulfilmentReason(decision.reason),
          message: decision.message,
          product_fulfilment: productFulfilment,
        });
      }
      if (decision.action === "legacy") {
        const fallback = !resolution.eligible ? resolution : null;
        return json({
          ...request,
          available: false,
          seller_id: sellerId,
          reason: fallback?.reason ?? "no_coverage",
          message: fallback?.message ?? "Pickup is not available for this pincode.",
          product_fulfilment: productFulfilment,
        });
      }
      const point = decision.point;
      return json({
        ...request,
        available: true,
        seller_id: sellerId,
        source: decision.source,
        batch_id: decision.batchId,
        product_fulfilment: productFulfilment,
        point: {
          id: point.id,
          code: point.code,
          name: point.name,
          city: point.city,
          state: point.state,
          pincode: point.pincode,
          hours: point.hours,
          phone: point.phone,
        },
      });
    } catch (error) {
      return problem(502, "upstream-error", (error as Error).message);
    }
  }

  // POST /v1/carts/{cartId}/pickup — apply the zero-fee seller-location pickup method.
  const cartPickup = url.pathname.match(/^\/v1\/carts\/([^/]+)\/pickup$/);
  if (cartPickup && req.method === "POST") {
    const cartId = cartPickup[1];
    const authenticated = await authorizeCheckoutOwner(req, cartId);
    if ("response" in authenticated) return authenticated.response;
    // The buyer pincode is the coverage key, so accept it with the request and
    // fall back to the cart's own details.
    let pickupBody: { postalCode?: string } = {};
    try {
      pickupBody = (await req.clone().json()) as { postalCode?: string };
    } catch {
      pickupBody = {};
    }
    const pickupPincode =
      pickupBody.postalCode ?? url.searchParams.get("postalCode") ?? null;
    try {
      const cart = await applyPickupForCart(cartId, pickupPincode);
      return json({
        ...(await cartViewWithFulfilment(cart)),
        environment: config.environment,
        test_data: true,
        correlation_id: cid,
      });
    } catch (error) {
      const fulfilmentFailure = fulfilmentProblem(error);
      if (fulfilmentFailure) return fulfilmentFailure;
      return problem(502, "upstream-error", (error as Error).message);
    }
  }

  // POST /v1/carts/{cartId}/delivery-tier - one cart-level Standard/Express choice.
  // Applies the matching option to every seller group atomically. If any seller
  // cannot serve the tier, the whole request is rejected rather than silently
  // mixing delivery speeds.
  const cartDeliveryTier = url.pathname.match(/^\/v1\/carts\/([^/]+)\/delivery-tier$/);
  if (cartDeliveryTier && req.method === "POST") {
    const cartId = cartDeliveryTier[1];
    const authenticated = await authorizeCheckoutOwner(req, cartId);
    if ("response" in authenticated) return authenticated.response;
    let body: { tier?: string };
    try {
      body = (await req.json()) as { tier?: string };
    } catch {
      return problem(400, "invalid-request-body", "Expected a JSON body.");
    }
    const tier = body.tier?.trim().toLowerCase();
    if (tier !== "standard" && tier !== "express") {
      return problem(400, "invalid-delivery-tier", "tier must be standard or express.");
    }
    try {
      const currentCart = await medusa.getCart(cartId);
      if (fulfilmentModeOf(currentCart) === "pickup") {
        return problem(
          409,
          "pickup-cart",
          "Switch this cart to delivery before choosing a delivery tier.",
        );
      }
      const deliveryCheck = await evaluateCartFulfilmentFor(currentCart, {
        pincode: currentCart.shipping_address?.postal_code ?? null,
      });
      const deliveryFailure = deliveryIneligibleError(deliveryCheck);
      if (deliveryFailure) {
        return problem(400, "delivery-not-eligible", deliveryFailure.message);
      }
      const result = await correlation.withCheckoutLock(cartId, async () => {
        const options = await medusa.listShippingOptions(cartId);
        const bySeller = new Map<string, StoreShippingOption[]>();
        for (const option of options) {
          const list = bySeller.get(option.seller_id) ?? [];
          list.push(option);
          bySeller.set(option.seller_id, list);
        }
        if (bySeller.size === 0) {
          return { unavailable: [{ seller_id: null, reason: "no_sellers" }], cart: null };
        }
        const selected: Array<{ seller_id: string; option: StoreShippingOption }> = [];
        const unavailable: Array<{ seller_id: string; reason: string }> = [];
        for (const [sellerId, sellerOptions] of bySeller) {
          const matches = sellerOptions
            .filter((option) => deliveryTierFor(option) === tier)
            .sort((a, b) => a.amount - b.amount || a.id.localeCompare(b.id));
          if (matches.length > 0) selected.push({ seller_id: sellerId, option: matches[0] });
          else unavailable.push({ seller_id: sellerId, reason: "no_tier_option" });
        }
        if (unavailable.length > 0) return { unavailable, cart: null };

        let cart: StoreCart | null = null;
        try {
          for (const item of selected) {
            cart = await medusa.addShippingMethod(cartId, item.option.id);
          }
        } catch (error) {
          // Best-effort rollback to Standard for every seller, so a partial
          // Express/Standard mix is not left on the cart.
          for (const [sellerId, sellerOptions] of bySeller) {
            const fallback = sellerOptions.find(
              (option) => deliveryTierFor(option) === "standard",
            );
            if (!fallback) continue;
            try {
              cart = await medusa.addShippingMethod(cartId, fallback.id);
            } catch {
              // Keep the original failure; the cart can be retried.
            }
          }
          throw error;
        }
        return {
          unavailable: [],
          cart,
          applied: selected.map((item) => ({
            seller_id: item.seller_id,
            option_id: item.option.id,
            tier,
          })),
        };
      });
      if (result.unavailable.length > 0) {
        return problem(
          409,
          "delivery-tier-unavailable",
          "The selected delivery tier is not available for every seller.",
          { unavailable: result.unavailable },
        );
      }
      if (!result.cart) {
        return problem(409, "delivery-tier-unavailable", "No delivery tier could be applied.");
      }
      return json({
        ...(await cartViewWithFulfilment(result.cart)),
        delivery_tier: tier,
        applied: "applied" in result ? result.applied : [],
        environment: config.environment,
        test_data: true,
        correlation_id: cid,
      });
    } catch (error) {
      return problem(502, "upstream-error", (error as Error).message);
    }
  }

  // POST /v1/carts/{cartId}/shipping-methods — persist the buyer's explicit seller option.
  const cartShippingMethod = url.pathname.match(/^\/v1\/carts\/([^/]+)\/shipping-methods$/);
  if (cartShippingMethod && req.method === "POST") {
    const cartId = cartShippingMethod[1];
    const authenticated = await authorizeCheckoutOwner(req, cartId);
    if ("response" in authenticated) return authenticated.response;
    let body: { option_id?: string };
    try {
      body = (await req.json()) as { option_id?: string };
    } catch {
      return problem(400, "invalid-request-body", "Expected a JSON body.");
    }
    if (!body.option_id) {
      return problem(400, "missing-shipping-option", "option_id is required.");
    }
    try {
      const eligible = await medusa.listShippingOptions(cartId);
      if (!eligible.some((option) => option.id === body.option_id)) {
        return problem(409, "ineligible-shipping-option", "The selected shipping option is not eligible for this cart.");
      }
      const cart = await medusa.addShippingMethod(cartId, body.option_id);
      return json({
        ...(await cartViewWithFulfilment(cart)),
        environment: config.environment,
        test_data: true,
        correlation_id: cid,
      });
    } catch (error) {
      return problem(502, "upstream-error", (error as Error).message);
    }
  }

  // POST /v1/carts/{cartId}/lines — add a seller offer (Marketplace) to the cart
  const cartLines = url.pathname.match(/^\/v1\/carts\/([^/]+)\/lines$/);
  if (cartLines && req.method === "POST") {
    const cartId = cartLines[1];
    const authenticated = await authorizeCheckoutOwner(req, cartId);
    if ("response" in authenticated) return authenticated.response;
    let body: { offer_id?: string; quantity?: number };
    try {
      body = (await req.json()) as { offer_id?: string; quantity?: number };
    } catch {
      return problem(400, "invalid-request-body", "Expected a JSON body.");
    }
    if (!body.offer_id || !Number.isInteger(body.quantity) || (body.quantity as number) < 1) {
      return problem(400, "invalid-line", "offer_id and a positive integer quantity are required.");
    }
    try {
      const cart = await medusa.addLineItem(cartId, body.offer_id, body.quantity as number);
      // U-003: the first line makes the cart eligible for the store-applied Flat5% offer. The cart
      // is created empty, so this is the earliest point where the engine can grant it.
      const withOffer = await applyAutomaticOffer(cartId, cart);
      return json({
        ...(await cartViewWithFulfilment(withOffer)),
        environment: config.environment,
        test_data: true,
        correlation_id: cid,
      });
    } catch (error) {
      return problem(502, "upstream-error", (error as Error).message);
    }
  }

  // POST /v1/carts/{cartId}/lines/{lineId} — update line quantity (0 = remove)
  // DELETE /v1/carts/{cartId}/lines/{lineId} — remove a line
  const cartLineItem = url.pathname.match(/^\/v1\/carts\/([^/]+)\/lines\/([^/]+)$/);
  if (cartLineItem && (req.method === "POST" || req.method === "DELETE")) {
    const cartId = cartLineItem[1];
    const lineId = cartLineItem[2];
    const authenticated = await authorizeCheckoutOwner(req, cartId);
    if ("response" in authenticated) return authenticated.response;
    try {
      let cart;
      if (req.method === "DELETE") {
        cart = await medusa.removeLineItem(cartId, lineId);
      } else {
        let body: { quantity?: number };
        try {
          body = (await req.json()) as { quantity?: number };
        } catch {
          return problem(400, "invalid-request-body", "Expected a JSON body.");
        }
        if (!Number.isInteger(body.quantity) || (body.quantity as number) < 0) {
          return problem(400, "invalid-line", "quantity must be a non-negative integer.");
        }
        cart = (body.quantity as number) === 0
          ? await medusa.removeLineItem(cartId, lineId)
          : await medusa.updateLineItem(cartId, lineId, body.quantity as number);
      }
      return json({
        ...(await cartViewWithFulfilment(cart)),
        environment: config.environment,
        test_data: true,
        correlation_id: cid,
      });
    } catch (error) {
      return problem(502, "upstream-error", (error as Error).message);
    }
  }

  // POST /v1/checkouts/{cartId}/complete - complete the cart into per-seller orders (Commerce + Marketplace)
  const complete = url.pathname.match(/^\/v1\/checkouts\/([^/]+)\/complete$/);
  if (complete && req.method === "POST") {
    const cartId = complete[1];
    const authenticated = await authorizeCheckoutOwner(req, cartId);
    if ("response" in authenticated) return authenticated.response;
    try {
      return await completeCanonicalCart({
        cartId,
        regionId: regionFor(authenticated.authorization),
        cid,
        ownerUserId: authenticated.user.id,
      });
    } catch (error) {
      return problem(502, "upstream-error", (error as Error).message);
    }
  }
  // POST /v1/internal/catalogue/readiness — server-owned Product Studio visibility diagnostics.
  if (
    url.pathname === "/v1/internal/catalogue/readiness" &&
    req.method === "POST"
  ) {
    const operator = await requireAnyRole(req, [
      "marketplace_operator",
      "super_admin",
    ]);
    if ("response" in operator) return operator.response;
    let body: { product_ids?: unknown };
    try {
      body = (await req.json()) as typeof body;
    } catch {
      return problem(400, "invalid-request-body", "Expected a JSON body.");
    }
    const productIds = Array.isArray(body.product_ids)
      ? [
          ...new Set(
            body.product_ids
              .map((value) => String(value ?? "").trim())
              .filter(Boolean),
          ),
        ].slice(0, 50)
      : [];
    if (productIds.length === 0) {
      return problem(
        400,
        "product-ids-required",
        "At least one product id is required.",
      );
    }

    const result = new Map<
      string,
      Record<"b2c" | "b2b", Record<string, unknown>>
    >(
      productIds.map((id) => [
        id,
        {
          b2c: { evaluated: false, visible: false },
          b2b: { evaluated: false, visible: false },
        },
      ]),
    );

    for (const channel of ["b2c", "b2b"] as const) {
      if (channel === "b2b" && !config.medusaB2bSalesChannelId) {
        for (const id of productIds) {
          result.get(id)!.b2b = {
            evaluated: true,
            enabled: false,
            visible: false,
            gates: {
              published_and_channel: false,
              offer: false,
              price: false,
              stock: false,
            },
            blocker: {
              code: "channel_not_enabled",
              message: "B2B sales channel is not enabled.",
            },
          };
        }
        continue;
      }
      const channelId = salesChannelIdFor(channel);
      const availableEntries = await Promise.all(
        productIds.map(async (id) => {
          try {
            return [id, await medusa.getProduct(id, channelId)] as const;
          } catch {
            return [id, null] as const;
          }
        }),
      );
      const products = availableEntries
        .map(([, product]) => product)
        .filter((product): product is StoreProduct => product !== null);
      const regionId =
        channel === "b2b"
          ? config.medusaB2bRegionId ?? config.medusaRegionId
          : config.medusaRegionId;
      const offers = await medusa.listOffersByProducts(
        products.map((product) => product.id),
        regionId,
        channelId,
      );
      const offersByProduct = new Map<string, StoreOffer[]>();
      for (const offer of offers) {
        const rows = offersByProduct.get(offer.product_id) ?? [];
        rows.push(offer);
        offersByProduct.set(offer.product_id, rows);
      }

      for (const id of productIds) {
        const product = products.find((candidate) => candidate.id === id);
        if (!product) {
          result.get(id)![channel] = {
            evaluated: true,
            enabled: true,
            visible: false,
            gates: {
              published_and_channel: false,
              offer: false,
              price: false,
              stock: false,
            },
            blocker: {
              code: "not_published_or_not_in_channel",
              message: `Product is not published in ${channel.toUpperCase()} or is not assigned to that channel.`,
            },
          };
          continue;
        }
        const productOffers = offersByProduct.get(id) ?? [];
        const readiness = productCommercialReadiness(
          product,
          productOffers,
          channel,
        );
        const priced = readiness.offerViews.filter(
          (offer) =>
            offer.unit_amount_minor !== null && offer.unit_amount_minor > 0,
        );
        const firstOffer = readiness.offerViews[0] ?? null;
        const firstPriced = priced[0] ?? null;
        const blocker = !readiness.gates.offer
          ? {
              code: "missing_offer",
              message: `No seller offer is available in ${channel.toUpperCase()}.`,
            }
          : !readiness.gates.price
            ? {
                code: "missing_price",
                message:
                  channel === "b2b"
                    ? "No active B2B price is saved for this seller offer."
                    : "No positive B2C price is saved for this seller offer.",
                variant_id: firstOffer?.variant_id ?? null,
                offer_id: firstOffer?.id ?? null,
                seller_name: firstOffer?.seller_name ?? null,
              }
            : !readiness.gates.stock
              ? {
                  code: "out_of_stock",
                  message: "Priced seller offers have no sellable stock.",
                  variant_id: firstPriced?.variant_id ?? null,
                  offer_id: firstPriced?.id ?? null,
                  seller_name: firstPriced?.seller_name ?? null,
                }
              : null;
        result.get(id)![channel] = {
          evaluated: true,
          enabled: true,
          visible: readiness.visible,
          selected_offer: readiness.selected,
          gates: readiness.gates,
          blocker,
          checked_at: new Date().toISOString(),
        };
      }
    }

    return json({
      items: productIds.map((productId) => ({
        product_id: productId,
        channels: result.get(productId),
      })),
      rule: "published + channel + positive channel price + in-stock seller offer",
      environment: config.environment,
      correlation_id: cid,
    });
  }

  // GET /v1/categories — category tree for slug resolution and counts.
  if (url.pathname === "/v1/categories" && req.method === "GET") {
    try {
      const categories = await medusa.listProductCategories(300);
      return json({
        categories: categories.map((category) => ({
          id: category.id,
          name: category.name,
          handle: category.handle,
          parent_id: category.parent_category_id ?? null,
        })),
      });
    } catch {
      return json({ detail: "Categories are temporarily unavailable." }, 502);
    }
  }

  // GET /v1/catalogue/counts — per-category product counts and brand count.
  // Composed once per minute and shared, so the homepage does not pull the
  // whole catalogue on every render.
  if (url.pathname === "/v1/catalogue/counts" && req.method === "GET") {
    try {
      return json(await loadCatalogueCounts());
    } catch {
      return json({ detail: "Counts are temporarily unavailable." }, 502);
    }
  }

  // GET /v1/cart/lines/{lineId}/related-deals — server-ranked cart merchandising.
  const relatedDealsRoute = url.pathname.match(
    /^\/v1\/cart\/lines\/([^/]+)\/related-deals$/,
  );
  if (relatedDealsRoute && req.method === "GET") {
    let lineId = relatedDealsRoute[1];
    try {
      lineId = decodeURIComponent(lineId);
    } catch {
      return problem(400, "invalid-line", "The cart line id is invalid.");
    }
    const productId = (url.searchParams.get("product_id") ?? "").trim();
    const offerId = (url.searchParams.get("offer_id") ?? "").trim();
    if (!productId) {
      return problem(400, "product-required", "product_id is required.");
    }
    const authorization = await optionalAuthorization(req);
    const regionId = regionFor(authorization);
    const channel = requestedChannel(
      url.searchParams.get("channel"),
      authorization,
    );
    const channelId = salesChannelIdFor(channel);
    try {
      const catalogue = await loadRelatedDealCatalogue(
        channel,
        regionId,
        channelId,
      );
      const lineBase = catalogue.find((item) => item.productId === productId);
      if (!lineBase) {
        return problem(
          404,
          "product-not-available",
          "The product is not available in this channel.",
        );
      }
      let line = lineBase;
      if (offerId && offerId !== lineBase.offerId) {
        const lineProduct = await medusa.getProduct(productId, channelId);
        const { offers } = await getOffersCached(
          [productId],
          `${config.medusaCountryCode}:inr:${channel}`,
          regionId,
          channelId,
        );
        const readiness = productCommercialReadiness(
          lineProduct,
          offers,
          channel,
        );
        const offer = readiness.offerViews.find(
          (candidate) => candidate.id === offerId,
        );
        if (offer && offer.unit_amount_minor != null) {
          const unit = offer.unit_amount_minor;
          const list = Math.max(offer.list_amount_minor ?? unit, unit);
          line = {
            ...lineBase,
            offerId: offer.id,
            variantId: offer.variant_id ?? lineBase.variantId,
            sku: offer.sku ?? lineBase.sku,
            seller: offer.seller_name ?? lineBase.seller,
            price: Math.round(unit / 100),
            mrp: Math.round(list / 100),
            inStock:
              offer.in_stock !== false &&
              (offer.inventory_quantity ?? 1) > 0,
          };
        }
      }
      const exclude = new Set(
        (url.searchParams.get("exclude") ?? "")
          .split(",")
          .map((value) => value.trim())
          .filter(Boolean),
      );
      const cartSizeRaw = Number(url.searchParams.get("cart_size") ?? 0);
      const limitRaw = Number(url.searchParams.get("limit") ?? 6);
      const result = buildRelatedDeals(line, catalogue, {
        lineId,
        cartSize: Number.isFinite(cartSizeRaw) ? Math.max(cartSizeRaw, 0) : 0,
        excludeProductIds: exclude,
        locale:
          url.searchParams.get("locale") === "hi-IN" ? "hi-IN" : "en-IN",
        limit: Number.isFinite(limitRaw) ? limitRaw : 6,
      });
      return json({
        ...result,
        environment: config.environment,
        test_data: true,
        correlation_id: cid,
      });
    } catch (error) {
      return problem(502, "upstream-error", (error as Error).message);
    }
  }

  // GET /v1/internal/pickup/points - seller-scoped pickup points for Product Studio/CSV.
  if (
    url.pathname === "/v1/internal/pickup/points" &&
    req.method === "GET"
  ) {
    const actor = internalPickupActor(req);
    if (!actor) {
      return problem(
        403,
        "service-auth-required",
        "Internal service authentication is required.",
      );
    }
    const querySeller = (url.searchParams.get("seller_id") ?? "").trim();
    try {
      if (actor.kind === "seller") {
        if (querySeller && querySeller !== actor.sellerId) {
          return problem(
            403,
            "seller-scope",
            "A seller-scoped request can only read its own pickup points.",
          );
        }
        return json({
          coverage_mode: config.pickupCoverageMode,
          seller_id: actor.sellerId,
          points: await pickupStore.listPointsForSeller(actor.sellerId),
        });
      }
      if (querySeller) {
        return json({
          coverage_mode: config.pickupCoverageMode,
          seller_id: querySeller,
          points: await pickupStore.listPointsForSeller(querySeller),
        });
      }
      return json({
        coverage_mode: config.pickupCoverageMode,
        points: await pickupStore.listPoints(),
      });
    } catch (error) {
      return problem(502, "pickup-register-unavailable", (error as Error).message);
    }
  }

  // POST /v1/internal/pickup/points - idempotent create of a new seller-scoped studio point.
  if (
    url.pathname === "/v1/internal/pickup/points" &&
    req.method === "POST"
  ) {
    const actor = internalPickupActor(req);
    if (!actor) {
      return problem(
        403,
        "service-auth-required",
        "Internal service authentication is required.",
      );
    }
    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return problem(400, "invalid-request-body", "Expected a JSON body.");
    }
    const requestedSeller =
      typeof body.seller_id === "string" ? body.seller_id.trim() : "";
    if (actor.kind === "seller" && requestedSeller && requestedSeller !== actor.sellerId) {
      return problem(
        403,
        "seller-scope",
        "A seller-scoped request can only create pickup points for its own seller.",
      );
    }
    const sellerId = actor.kind === "seller" ? actor.sellerId : requestedSeller;
    if (!sellerId) {
      return problem(400, "seller-id-required", "seller_id is required.");
    }
    const idempotencyKey =
      typeof body.idempotency_key === "string" ? body.idempotency_key.trim() : "";
    if (!/^[A-Za-z0-9._:-]{8,128}$/.test(idempotencyKey)) {
      return problem(
        400,
        "idempotency-key-required",
        "An 8-128 character idempotency_key is required.",
      );
    }
    const validated = validatePickupAddress({
      point_name: body.point_name ?? body.name,
      address_1: body.address_1 ?? body.address1,
      address_2: body.address_2 ?? body.address2,
      city: body.city,
      state: body.state,
      pincode: body.pincode,
      phone: body.phone,
      hours: body.hours,
    });
    if (!validated.value) {
      return problem(
        422,
        "invalid-pickup-address",
        validated.errors.join(" "),
        { errors: validated.errors },
      );
    }
    try {
      const result = await pickupStore.createStudioPoint({
        sellerId,
        idempotencyKey,
        name: validated.value.point_name,
        address1: validated.value.address_1,
        address2: validated.value.address_2,
        city: validated.value.city,
        state: validated.value.state,
        pincode: validated.value.pincode,
        phone: validated.value.phone,
        hours: validated.value.hours,
        createdBy: actor.actor,
      });
      return json(
        { point: result.point, created: result.created },
        result.created ? 201 : 200,
      );
    } catch (error) {
      if ((error as { code?: string }).code === "pickup-point-conflict") {
        return problem(409, "pickup-point-conflict", (error as Error).message);
      }
      return problem(502, "pickup-point-create-failed", (error as Error).message);
    }
  }

  // POST /v1/internal/pickup/fulfilment-check - publish readiness for product fulfilment policy.
  if (
    url.pathname === "/v1/internal/pickup/fulfilment-check" &&
    req.method === "POST"
  ) {
    const actor = internalPickupActor(req);
    if (!actor || actor.kind !== "operator") {
      return problem(
        403,
        "operator-service-required",
        "An operator service identity is required.",
      );
    }
    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return problem(400, "invalid-request-body", "Expected a JSON body.");
    }
    const modeRaw = typeof body.mode === "string" ? body.mode.trim() : "";
    if (modeRaw !== "both" && modeRaw !== "delivery_only" && modeRaw !== "pickup_only") {
      return problem(
        400,
        "invalid-fulfilment-mode",
        "mode must be both, delivery_only or pickup_only.",
      );
    }
    const pins: Record<string, string> = {};
    if (body.pickup_point_by_seller !== undefined && body.pickup_point_by_seller !== null) {
      if (
        typeof body.pickup_point_by_seller !== "object" ||
        Array.isArray(body.pickup_point_by_seller)
      ) {
        return problem(
          400,
          "invalid-pickup-points",
          "pickup_point_by_seller must be an object.",
        );
      }
      for (const [sellerId, pointId] of Object.entries(
        body.pickup_point_by_seller as Record<string, unknown>,
      )) {
        if (typeof pointId === "string" && pointId.trim()) {
          pins[sellerId] = pointId.trim();
        }
      }
    }
    const sellers: FulfilmentCheckSeller[] = [];
    if (Array.isArray(body.sellers)) {
      for (const raw of body.sellers.slice(0, 100)) {
        if (!raw || typeof raw !== "object") continue;
        const entry = raw as { seller_id?: unknown; skus?: unknown };
        const sellerId = typeof entry.seller_id === "string" ? entry.seller_id.trim() : "";
        if (!sellerId) continue;
        const skus = Array.isArray(entry.skus)
          ? entry.skus
              .slice(0, 500)
              .map((sku) => (typeof sku === "string" ? sku.trim() : ""))
              .filter(Boolean)
          : [];
        sellers.push({ seller_id: sellerId, skus });
      }
    }
    try {
      const sellerIds = [
        ...new Set([
          ...sellers.map((seller) => seller.seller_id),
          ...Object.keys(pins),
        ]),
      ];
      const [pointsBySeller, coverageBySeller] = await Promise.all([
        Promise.all(
          sellerIds.map(async (sellerId) => [
            sellerId,
            await pickupStore.listPointsForSeller(sellerId),
          ] as const),
        ),
        Promise.all(
          sellerIds.map(async (sellerId) => [
            sellerId,
            await pickupStore.listCoverageForSeller(sellerId),
          ] as const),
        ),
      ]);
      const result = checkPickupReadiness({
        coverageMode: config.pickupCoverageMode,
        mode: modeRaw as ProductFulfilmentMode,
        pickupPointBySeller: pins,
        sellers,
        points: pointsBySeller.flatMap(([, points]) => points),
        coverage: coverageBySeller.flatMap(([, rows]) => rows),
      });
      return json({
        ...result,
        mode: modeRaw,
        coverage_mode: config.pickupCoverageMode,
        pending_marker: PENDING_PICKUP_POINT,
      });
    } catch (error) {
      return problem(502, "pickup-check-unavailable", (error as Error).message);
    }
  }

  // GET /v1/internal/pickup/coverage - pickup coverage/routing rows joined with points.
  if (url.pathname === "/v1/internal/pickup/coverage" && req.method === "GET") {
    const actor = internalPickupActor(req);
    if (!actor) {
      return problem(
        403,
        "service-auth-required",
        "Internal service authentication is required.",
      );
    }
    const querySeller = (url.searchParams.get("seller_id") ?? "").trim();
    if (actor.kind === "seller" && querySeller && querySeller !== actor.sellerId) {
      return problem(
        403,
        "seller-scope",
        "A seller-scoped request can only read its own pickup routing.",
      );
    }
    const sellerId =
      actor.kind === "seller" ? actor.sellerId : querySeller || undefined;
    try {
      return json({
        coverage_mode: config.pickupCoverageMode,
        ...(sellerId ? { seller_id: sellerId } : {}),
        rows: await pickupStore.listCoverageWithPoints(sellerId),
      });
    } catch (error) {
      return problem(502, "pickup-register-unavailable", (error as Error).message);
    }
  }

  // POST /v1/internal/pickup/coverage/bulk - transactional pincode routing apply.
  // Reuses/creates seller-scoped points by normalised location, upserts per-pincode
  // and default coverage rows, and records a pickup upload batch + history snapshot.
  if (url.pathname === "/v1/internal/pickup/coverage/bulk" && req.method === "POST") {
    const actor = internalPickupActor(req);
    if (!actor || actor.kind !== "operator") {
      return problem(
        403,
        "operator-service-required",
        "An operator service identity is required.",
      );
    }
    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return problem(400, "invalid-request-body", "Expected a JSON body.");
    }
    const modeRaw =
      typeof body.mode === "string" ? body.mode.trim().toLowerCase() : "merge";
    if (modeRaw !== "merge" && modeRaw !== "replace") {
      return problem(400, "invalid-routing-mode", "mode must be merge or replace.");
    }
    const rawEntries = Array.isArray(body.entries) ? body.entries : [];
    if (rawEntries.length === 0) {
      return problem(
        400,
        "routing-entries-required",
        "entries must contain at least one routing row.",
      );
    }
    if (rawEntries.length > 2000) {
      return problem(
        422,
        "routing-entries-too-many",
        "At most 2000 routing entries can be applied at once.",
      );
    }
    const entries: BulkRoutingEntry[] = [];
    for (const raw of rawEntries) {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
        return problem(422, "invalid-routing-entry", "Each routing entry must be an object.");
      }
      const item = raw as Record<string, unknown>;
      const sellerId = typeof item.seller_id === "string" ? item.seller_id.trim() : "";
      if (!sellerId) {
        return problem(422, "invalid-routing-entry", "seller_id is required on every routing entry.");
      }
      const sku =
        typeof item.sku === "string" && item.sku.trim()
          ? item.sku.trim().toUpperCase()
          : null;
      const rawPincodes = Array.isArray(item.pincodes) ? item.pincodes : [];
      if (rawPincodes.length > 500) {
        return problem(
          422,
          "invalid-routing-entry",
          "At most 500 pincodes can be routed per entry.",
        );
      }
      const pincodes: string[] = [];
      for (const pincode of rawPincodes) {
        const value = typeof pincode === "string" ? pincode.trim() : "";
        if (!/^\d{6}$/.test(value)) {
          return problem(
            422,
            "invalid-routing-entry",
            `pickup_service_pincodes "${String(pincode)}" must be six digits.`,
          );
        }
        pincodes.push(value);
      }
      const pointId =
        typeof item.point_id === "string" && item.point_id.trim()
          ? item.point_id.trim()
          : null;
      let address: BulkRoutingEntry["address"] = null;
      if (item.address && typeof item.address === "object" && !Array.isArray(item.address)) {
        const rawAddress = item.address as Record<string, unknown>;
        const validated = validatePickupAddress({
          point_name: rawAddress.point_name ?? rawAddress.name,
          address_1: rawAddress.address_1 ?? rawAddress.address1,
          address_2: rawAddress.address_2 ?? rawAddress.address2,
          city: rawAddress.city,
          state: rawAddress.state,
          pincode: rawAddress.pincode,
          phone: rawAddress.phone,
          hours: rawAddress.hours,
        });
        if (!validated.value) {
          return problem(
            422,
            "invalid-pickup-address",
            validated.errors.join(" "),
            { errors: validated.errors },
          );
        }
        address = {
          point_name: validated.value.point_name,
          address_1: validated.value.address_1,
          address_2: validated.value.address_2,
          city: validated.value.city,
          state: validated.value.state,
          pincode: validated.value.pincode,
          phone: validated.value.phone,
          hours: validated.value.hours,
        };
      }
      if (!pointId && !address) {
        return problem(
          422,
          "invalid-routing-entry",
          "Each routing entry needs a pickup address or an existing point_id.",
        );
      }
      const pointPincode =
        typeof item.customer_pincode === "string" ? item.customer_pincode.trim() : "";
      entries.push({
        sellerId,
        sku,
        pincodes: pincodes.length > 0 ? pincodes : pointPincode ? [pointPincode] : [],
        active: item.active !== false,
        address,
        pointId,
      });
    }
    // Replace/merge scope is derived from the entries themselves; never trust a
    // caller-supplied seller list to widen a delete beyond the uploaded rows.
    const sellers = [
      ...new Set(entries.map((entry) => entry.sellerId).filter(Boolean)),
    ];
    try {
      const result = await pickupStore.bulkUpsertRouting({
        mode: modeRaw,
        sellers,
        entries,
        rowsTotal:
          typeof body.rows_total === "number" && Number.isFinite(body.rows_total)
            ? Math.max(0, Math.trunc(body.rows_total))
            : entries.length,
        rowsError:
          typeof body.rows_error === "number" && Number.isFinite(body.rows_error)
            ? Math.max(0, Math.trunc(body.rows_error))
            : 0,
        filename: typeof body.filename === "string" ? body.filename : null,
        sha256: typeof body.sha256 === "string" ? body.sha256 : null,
        uploadedBy: actor.actor,
        source: typeof body.source === "string" ? body.source : "routing_csv",
      });
      return json(
        {
          ...result,
          coverage_mode: config.pickupCoverageMode,
        },
        201,
      );
    } catch (error) {
      if ((error as { code?: string }).code === "invalid-routing-entry") {
        return problem(422, "invalid-routing-entry", (error as Error).message);
      }
      return problem(502, "pickup-routing-apply-failed", (error as Error).message);
    }
  }

  // POST /v1/internal/pickup/coverage/rollback - operator-only rollback of a
  // committed pickup routing batch (used when a combined import applies no rows).
  if (
    url.pathname === "/v1/internal/pickup/coverage/rollback" &&
    req.method === "POST"
  ) {
    const actor = internalPickupActor(req);
    if (!actor || actor.kind !== "operator") {
      return problem(
        403,
        "operator-service-required",
        "An operator service identity is required.",
      );
    }
    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return problem(400, "invalid-request-body", "Expected a JSON body.");
    }
    const batchId = typeof body.batch_id === "string" ? body.batch_id.trim() : "";
    if (!batchId) {
      return problem(400, "batch-id-required", "batch_id is required.");
    }
    try {
      const batch = await pickupStore.rollback({
        batchId,
        actor: actor.actor,
      });
      return json({ ok: true, batch });
    } catch (error) {
      return problem(409, "pickup-rollback-failed", (error as Error).message);
    }
  }

  // GET /v1/products - composed commercially-ready products.
  // `catalogue_import` is retained only as an explicit diagnostic filter for old links.
  if (url.pathname === "/v1/products" && req.method === "GET") {
    const limit = Math.min(Math.max(Number(url.searchParams.get("limit") ?? 50), 1), 250);
    const offset = Math.max(Number(url.searchParams.get("offset") ?? 0), 0);
    // A storefront layout section resolves its products from a commerce collection. The section stores
    // the reference; this resolves it here so the storefront keeps one composed-product path, with the
    // same price and offer composition it already uses.
    const collectionId = (url.searchParams.get("collection_id") ?? "").trim();
    const categoryIds = url.searchParams
      .getAll("category_id")
      .map((value) => value.trim())
      .filter(Boolean);
    const catalogueImport = (url.searchParams.get("catalogue_import") ?? "").trim();
    const authorization = await optionalAuthorization(req);
    const regionId = regionFor(authorization);
    const channel = requestedChannel(url.searchParams.get("channel"), authorization);
    try {
      const t0 = performance.now();
      const channelId = salesChannelIdFor(channel);
      // A storefront aisle is a parent category. Medusa filters exact ids, so a
      // parent-only filter returned an empty aisle; resolve the subtree first.
      let requestedCategoryIds = categoryIds;
      if (categoryIds.length > 0) {
        try {
          requestedCategoryIds = withDescendants(await loadCategoryTree(), categoryIds);
        } catch {
          requestedCategoryIds = categoryIds;
        }
      }
      // Composed products carry their aisle path so clients can filter a parent
      // aisle without guessing from titles.
      let tree: CategoryTree | null = null;
      try {
        tree = await loadCategoryTree();
      } catch {
        tree = null;
      }
      let candidates: Awaited<ReturnType<typeof medusa.listProducts>> = [];
      if (collectionId) {
        candidates = await medusa.listProductsByCollection(
          collectionId,
          Math.min(MAX_CATALOGUE_SCAN, 250),
          channelId,
        );
      } else {
        for (
          let start = 0;
          start < MAX_CATALOGUE_SCAN;
          start += CATALOGUE_SCAN_PAGE_SIZE
        ) {
          const page = await medusa.listProducts(
            CATALOGUE_SCAN_PAGE_SIZE,
            start,
            channelId,
            requestedCategoryIds.length > 0 ? requestedCategoryIds : undefined,
          );
          candidates.push(...page);
          if (page.length < CATALOGUE_SCAN_PAGE_SIZE) break;
        }
      }
      // Kept only as an explicit diagnostic filter for old links. Default visibility never depends
      // on a change-id marker; it is evaluated from commercial readiness below.
      if (catalogueImport) {
        candidates = candidates.filter(
          (product) =>
            String(product.metadata?.catalogue_import ?? "") ===
            catalogueImport,
        );
      }
      const productsMs = performance.now() - t0;

      const productIds = candidates.map((product) => product.id);
      const t1 = performance.now();
      const { offers: allOffers, cacheHit } = await getOffersCached(
        productIds,
        `${config.medusaCountryCode}:inr:${channel}`,
        regionId,
        channelId,
      );
      const offersMs = performance.now() - t1;

      const t2 = performance.now();
      const offersByProduct = new Map<string, StoreOffer[]>();
      for (const o of allOffers) {
        const list = offersByProduct.get(o.product_id) ?? [];
        list.push(o);
        offersByProduct.set(o.product_id, list);
      }
      const commerciallyReady = candidates.flatMap((p) => {
        const offers = offersByProduct.get(p.id) ?? [];
        const readiness = productCommercialReadiness(p, offers, channel);
        if (!readiness.visible) return [];
        const categoryPath = tree
          ? categoryPathFor(tree, p.categories?.[0]?.id)
          : [];
        return [{
          id: p.id,
          title: p.title,
          thumbnail: p.thumbnail,
          description: p.description,
          handle: p.handle,
          metadata: (() => {
            const safe = sanitizePublicProductMetadata(p.metadata) ?? {};
            return categoryPath.length > 0
              ? { ...safe, category_path: categoryPath }
              : Object.keys(safe).length > 0
                ? safe
                : null;
          })(),
          fulfilment: publicProductFulfilment(p.metadata),
          categories: p.categories ?? [],
          // Merchandising tags are the storefront's tile badges (Best Deal / Seasonal / Flash Deal).
          badges: (p.tags ?? []).map((tag) => tag.value),
          // Every variant carries its own sellable offer. A grouped product is one card; its SKUs
          // are the variants inside it, never extra cards.
          variants: composeVariantPrices(
            p.variants,
            offers,
            readiness.composeOptions,
          ).map((variant) => attachVariantMedia(variant, p.thumbnail)),
          best_price: readiness.selected,
          offer_count: offers.length,
          image_quality_score: imageQualityScore(p.id),
          image_quality_fixture: p.metadata?.catalogue_import === "CHG-049" ? "CHG-060" : null,
        }];
      });
      const ordered = orderByImageQuality(commerciallyReady);
      const totalCount = ordered.length;
      const composed = ordered.slice(offset, offset + limit);
      const composeMs = performance.now() - t2;

      return json({
        products: composed,
        count: totalCount,
        limit,
        offset,
        channel,
        visibility_rule: "commercial_readiness",
        legacy_filter_applied: catalogueImport || null,
        cache_hit: cacheHit,
        timing_ms: {
          products_fetch: Math.round(productsMs * 10) / 10,
          offers: Math.round(offersMs * 10) / 10,
          composition: Math.round(composeMs * 10) / 10,
        },
        environment: config.environment,
        test_data: true,
        correlation_id: cid,
      });
    } catch (error) {
      return problem(502, "upstream-error", (error as Error).message);
    }
  }

  // GET /v1/products/{productId} — composed Medusa product + Mercur offers
  const product = url.pathname.match(/^\/v1\/products\/([^/]+)$/);
  if (product && req.method === "GET") {
    const productId = product[1];
    const authorization = await optionalAuthorization(req);
    const regionId = regionFor(authorization);
    const channel = requestedChannel(url.searchParams.get("channel"), authorization);
    try {
      const context = `${config.medusaCountryCode}:inr:${channel}`;

      const t0 = performance.now();
      let p: StoreProduct;
      try {
        p = await medusa.getProduct(productId, salesChannelIdFor(channel));
      } catch {
        // Medusa hides draft/unpublished records, so an unavailable id is a normal storefront 404 —
        // never an upstream 502. This keeps archived records indistinguishable from unknown ones.
        return problem(
          404,
          "product-not-found",
          "The product is not available in this channel.",
        );
      }
      const productMs = performance.now() - t0;

      const t1 = performance.now();
      const { offers, cacheHit } = await getOffersCached(
        [productId],
        context,
        regionId,
        salesChannelIdFor(channel),
      );
      const offersMs = performance.now() - t1;

      const t2 = performance.now();
      const readiness = productCommercialReadiness(p, offers, channel);
      const composeMs = performance.now() - t2;

      if (!readiness.visible) {
        return problem(
          404,
          "product-not-commercially-ready",
          "The product is not available in this channel.",
        );
      }

      return json({
        id: p.id,
        title: p.title,
        thumbnail: p.thumbnail,
        description: p.description,
        handle: p.handle,
        metadata: sanitizePublicProductMetadata(p.metadata),
        fulfilment: publicProductFulfilment(p.metadata),
        categories: p.categories ?? [],
        badges: (p.tags ?? []).map((tag) => tag.value),
        image_quality_score: imageQualityScore(p.id),
        image_quality_fixture: p.metadata?.catalogue_import === "CHG-049" ? "CHG-060" : null,
        variants: composeVariantPrices(
          p.variants,
          offers,
          readiness.composeOptions,
        ).map((variant) => attachVariantMedia(variant, p.thumbnail)),
        offers: readiness.offerViews,
        channel,
        cache_hit: cacheHit,
        timing_ms: {
          product_fetch: Math.round(productMs * 10) / 10,
          offers: Math.round(offersMs * 10) / 10,
          composition: Math.round(composeMs * 10) / 10,
        },
        commercial: {
          selected_seller: readiness.selected,
          payment_eligibility: [config.paymentAdapterMode],
          moq: readiness.selected?.b2b_moq ?? null,
          quantity_tiers: readiness.selected?.b2b_tiers ?? null,
          visibility_rule: "commercial_readiness",
          gates: readiness.gates,
        },
        environment: config.environment,
        test_data: true,
        correlation_id: cid,
        freshness: [
          { source: "medusa", observed_at: new Date().toISOString(), stale: false },
          { source: "mercur", observed_at: new Date().toISOString(), stale: false },
        ],
      });
    } catch (error) {
      return problem(502, "upstream-error", (error as Error).message);
    }
  }

  // GET /v1/products/{productId}/bought-together - reciprocal merchandising pair.
  const boughtTogetherProduct = url.pathname.match(
    /^\/v1\/products\/([^/]+)\/bought-together$/,
  );
  if (boughtTogetherProduct && req.method === "GET") {
    const productId = boughtTogetherProduct[1];
    const authorization = await optionalAuthorization(req);
    const channel = requestedChannel(url.searchParams.get("channel"), authorization);
    if (!config.boughtTogetherEnabled) {
      return json({ pair_id: null, channel, paired: null });
    }
    const regionId = regionFor(authorization);
    try {
      const currentProduct = await withTimeout(
        medusa.getProduct(productId, salesChannelIdFor(channel)),
        5000,
      );
      const skuParam = (url.searchParams.get("sku") ?? "").trim();
      const variantParam = (url.searchParams.get("variant_id") ?? "").trim();
      const currentVariant = variantParam
        ? ((currentProduct.variants ?? []).find((variant) => variant.id === variantParam) ?? null)
        : skuParam
          ? ((currentProduct.variants ?? []).find(
              (variant) => (variant.sku ?? "").toUpperCase() === skuParam.toUpperCase(),
            ) ?? null)
          : null;
      const active = currentVariant
        ? await boughtTogether.getActiveForVariant(currentVariant.id, channel)
        : await boughtTogether.getActiveForProduct(productId, channel);
      if (!active) return json({ pair_id: null, channel, paired: null });
      const [pairedProduct, offers] = await withTimeout(
        Promise.all([
          medusa.getProduct(active.paired_product_id, salesChannelIdFor(channel)),
          medusa.listOffersByProducts(
            [productId, active.paired_product_id],
            regionId,
          ),
        ]),
        5000,
      );
      const currentOffers = offers.filter(
        (offer) =>
          offer.product_id === productId &&
          (!currentVariant || offer.variant_id === currentVariant.id),
      );
      const pairedOffers = offers.filter(
        (offer) =>
          offer.product_id === active.paired_product_id &&
          (!active.paired_variant_id || offer.variant_id === active.paired_variant_id),
      );
      const currentOptions: ComposeOptions = {
        channel,
        b2bPricing:
          channel === "b2b"
            ? ((currentProduct.metadata?.buildkart_b2b_pricing ?? {}) as Record<
                string,
                B2bPricingSnapshot
              >)
            : null,
      };
      const pairedOptions: ComposeOptions = {
        channel,
        b2bPricing:
          channel === "b2b"
            ? ((pairedProduct.metadata?.buildkart_b2b_pricing ?? {}) as Record<
                string,
                B2bPricingSnapshot
              >)
            : null,
      };
      const currentCompose = composeOffers(currentOffers, currentOptions);
      const currentReady = currentCompose.offerViews.some(
        (offer) => offer.unit_amount_minor != null,
      );
      const currentInStock = currentCompose.offerViews.some(
        (offer) => offer.in_stock !== false && offer.unit_amount_minor != null,
      );
      if (!currentReady || !currentInStock) {
        return json({ pair_id: null, channel, paired: null });
      }

      const pairedCompose = composeOffers(pairedOffers, pairedOptions);
      const pairedReady = pairedCompose.offerViews.some(
        (offer) => offer.unit_amount_minor != null,
      );
      if (!pairedReady) return json({ pair_id: null, channel, paired: null });
      const pairedInStock = pairedCompose.selected != null;
      const pairedBase = {
        id: pairedProduct.id,
        title: pairedProduct.title,
        thumbnail: pairedProduct.thumbnail ?? null,
        description: pairedProduct.description ?? "",
        handle: pairedProduct.handle ?? "",
        metadata: {
          brand: pairedProduct.metadata?.brand ?? null,
          category_l1: pairedProduct.metadata?.category_l1 ?? null,
          catalogue_import: pairedProduct.metadata?.catalogue_import ?? null,
        },
        categories: pairedProduct.categories ?? [],
        badges: (pairedProduct.tags ?? []).map((tag) => tag.value),
        offer_count: pairedOffers.length,
        image_quality_score: imageQualityScore(pairedProduct.id),
        image_quality_fixture:
          pairedProduct.metadata?.catalogue_import === "CHG-049" ? "CHG-060" : null,
      };
      return json({
        pair_id: active.pair.id,
        channel,
        variant_id: currentVariant?.id ?? null,
        paired_variant_id: active.paired_variant_id,
        paired_availability: pairedInStock ? "in_stock" : "out_of_stock",
        paired: pairedInStock
          ? {
              ...pairedBase,
              variants: composeVariantPrices(
                active.paired_variant_id
                  ? pairedProduct.variants.filter(
                      (variant) => variant.id === active.paired_variant_id,
                    )
                  : pairedProduct.variants,
                pairedOffers,
                pairedOptions,
              ).map((variant) => attachVariantMedia(variant, pairedProduct.thumbnail)),
              best_price: pairedCompose.selected,
            }
          : {
              ...pairedBase,
              variants: [],
              best_price: null,
            },
        environment: config.environment,
        test_data: true,
        correlation_id: cid,
      });
    } catch (error) {
      console.warn(
        "[experience-api] bought-together read failed:",
        (error as Error).message,
      );
      return json({ pair_id: null, channel, paired: null });
    }
  }

  // POST /v1/admin/tryton/variants — sync a Medusa variant to a Tryton product
  if (url.pathname === "/v1/admin/tryton/variants" && req.method === "POST") {
    let body: { sku?: string; name?: string; price?: number };
    try {
      body = (await req.json()) as { sku?: string; name?: string; price?: number };
    } catch {
      return problem(400, "invalid-request-body", "Expected a JSON body.");
    }
    if (!body.sku || !body.name) {
      return problem(400, "invalid-variant", "sku and name are required.");
    }
    try {
      const productId = await erp.syncVariant(body.sku, body.name, body.price ?? 0);
      return json({
        sku: body.sku,
        tryton_product_id: productId,
        environment: config.environment,
        test_data: true,
        correlation_id: cid,
      }, 201);
    } catch (error) {
      return problem(502, "tryton-error", (error as Error).message);
    }
  }

  // POST /v1/admin/inventory/available — set available quantity for a SKU (staging/test)
  if (url.pathname === "/v1/admin/inventory/available" && req.method === "POST") {
    let body: { sku?: string; available?: number };
    try {
      body = (await req.json()) as { sku?: string; available?: number };
    } catch {
      return problem(400, "invalid-request-body", "Expected a JSON body.");
    }
    if (!body.sku || !Number.isInteger(body.available) || (body.available as number) < 0) {
      return problem(400, "invalid-inventory", "sku and non-negative integer available are required.");
    }
    await reservations.setAvailable(body.sku, body.available as number);
    return json({
      sku: body.sku,
      available: body.available,
      environment: config.environment,
      test_data: true,
      correlation_id: cid,
    });
  }

  // GET /v1/admin/inventory/{sku} — read the reservation ledger for a SKU
  const inventoryLedger = url.pathname.match(/^\/v1\/admin\/inventory\/([^/]+)$/);
  if (inventoryLedger && req.method === "GET") {
    const sku = inventoryLedger[1];
    const ledger = await reservations.getLedger(sku);
    if (!ledger) {
      return problem(404, "unknown-sku", `No reservation ledger for SKU ${sku}.`);
    }
    return json({
      sku: ledger.sku,
      available: ledger.available,
      reserved: ledger.reserved,
      environment: config.environment,
      test_data: true,
      correlation_id: cid,
    });
  }

  // POST /v1/admin/inventory/expire — release reservations older than ttl_ms
  if (url.pathname === "/v1/admin/inventory/expire" && req.method === "POST") {
    let body: { ttl_ms?: number };
    try {
      body = (await req.json()) as { ttl_ms?: number };
    } catch {
      return problem(400, "invalid-request-body", "Expected a JSON body.");
    }
    const ttlMs = body.ttl_ms ?? RESERVATION_TTL_MS;
    const expired = await reservations.expireReservations(ttlMs);
    return json({
      expired,
      ttl_ms: ttlMs,
      environment: config.environment,
      test_data: true,
      correlation_id: cid,
    });
  }

  // POST /v1/checkouts/{checkoutId}/reserve — reserve inventory (atomic ATP) + Tryton move
  const reserve = url.pathname.match(/^\/v1\/checkouts\/([^/]+)\/reserve$/);
  if (reserve && req.method === "POST") {
    const checkoutId = reserve[1];
    const authenticated = await authorizeCheckoutOwner(req, checkoutId);
    if ("response" in authenticated) return authenticated.response;
    let body: { sku?: string; quantity?: number };
    try {
      body = (await req.json()) as { sku?: string; quantity?: number };
    } catch {
      return problem(400, "invalid-request-body", "Expected a JSON body.");
    }
    if (!body.sku || !Number.isInteger(body.quantity) || (body.quantity as number) < 1) {
      return problem(400, "invalid-reservation", "sku and positive integer quantity are required.");
    }

    // Idempotency: re-reserving an active checkout returns the existing reservation.
    // A released reservation may be re-opened with a new Tryton move.
    const existing = await reservations.getReservation(checkoutId);
    if (existing && existing.status !== "released") {
      return json({
        checkout_id: checkoutId,
        reservation_id: existing.move_id ? `tryton_move_${existing.move_id}` : null,
        tryton_move_id: existing.move_id,
        status: "reserved",
        idempotent: true,
        environment: config.environment,
        test_data: true,
        correlation_id: cid,
      });
    }
    const replacingReleased = existing?.status === "released";

    const quantity = body.quantity as number;
    const sku = body.sku;
    try {
      // Atomic availability check: reject if reserved + quantity would exceed available.
      const ledger = await reservations.tryReserve(sku, quantity);
      if (!ledger) {
        return problem(409, "insufficient-stock", `Insufficient stock for SKU ${sku}.`);
      }
      const moveId = await erp.reserve(checkoutId, sku, quantity);
      if (replacingReleased) {
        await reservations.replaceReservation(checkoutId, sku, quantity, moveId);
        await correlation.replaceMove(checkoutId, moveId, [
          { move_id: moveId, sku, quantity },
        ]);
      } else {
        await reservations.recordReservation(checkoutId, sku, quantity, moveId);
        await correlation.link(checkoutId, { trytonMove: moveId });
      }
      await events.append({
        event_type: "inventory.reservation_created",
        aggregate_type: "checkout",
        aggregate_id: checkoutId,
        correlation_id: cid,
        payload: { sku, quantity, tryton_move_id: moveId },
      });
      return json({
        checkout_id: checkoutId,
        reservation_id: `tryton_move_${moveId}`,
        tryton_move_id: moveId,
        status: "reserved",
        reserved_quantity: ledger.reserved,
        available_quantity: ledger.available,
        environment: config.environment,
        test_data: true,
        correlation_id: cid,
      }, 201);
    } catch (error) {
      // Roll back the ledger increment if the Tryton move failed.
      await reservations.releaseQuantity(sku, quantity).catch(() => undefined);
      return problem(502, "tryton-error", (error as Error).message);
    }
  }

  // POST /v1/checkouts/{checkoutId}/commit — commit the Tryton reservation
  const commitReservation = url.pathname.match(/^\/v1\/checkouts\/([^/]+)\/commit$/);
  if (commitReservation && req.method === "POST") {
    const checkoutId = commitReservation[1];
    const authenticated = await authorizeCheckoutOwner(req, checkoutId);
    if ("response" in authenticated) return authenticated.response;
    const ref = await correlation.get(checkoutId);
    if (!ref?.tryton_move_id) {
      return problem(409, "no-reservation", "No reservation found for this checkout.");
    }
    // Expiry competes with commit: an expired reservation cannot be committed.
    if (await reservations.isExpired(checkoutId, RESERVATION_TTL_MS)) {
      return problem(409, "reservation-expired", "Reservation expired; re-reserve before committing.");
    }
    try {
      await erp.commit(ref.tryton_move_id);
      await reservations.markCommitted(checkoutId);
      await events.append({
        event_type: "inventory.reservation_committed",
        aggregate_type: "checkout",
        aggregate_id: checkoutId,
        correlation_id: cid,
        payload: { tryton_move_id: ref.tryton_move_id },
      });
      return json({
        checkout_id: checkoutId,
        reservation_id: `tryton_move_${ref.tryton_move_id}`,
        status: "committed",
        environment: config.environment,
        test_data: true,
        correlation_id: cid,
      });
    } catch (error) {
      return problem(502, "tryton-error", (error as Error).message);
    }
  }

  // POST /v1/checkouts/{checkoutId}/release — release the Tryton reservation
  const releaseReservation = url.pathname.match(/^\/v1\/checkouts\/([^/]+)\/release$/);
  if (releaseReservation && req.method === "POST") {
    const checkoutId = releaseReservation[1];
    const authenticated = await authorizeCheckoutOwner(req, checkoutId);
    if ("response" in authenticated) return authenticated.response;
    const ref = await correlation.get(checkoutId);
    if (!ref?.tryton_move_id) {
      return problem(409, "no-reservation", "No reservation found for this checkout.");
    }
    try {
      await erp.release(ref.tryton_move_id);
      await reservations.release(checkoutId);
      await events.append({
        event_type: "inventory.reservation_released",
        aggregate_type: "checkout",
        aggregate_id: checkoutId,
        correlation_id: cid,
        payload: { tryton_move_id: ref.tryton_move_id },
      });
      return json({
        checkout_id: checkoutId,
        reservation_id: `tryton_move_${ref.tryton_move_id}`,
        status: "released",
        environment: config.environment,
        test_data: true,
        correlation_id: cid,
      });
    } catch (error) {
      return problem(502, "tryton-error", (error as Error).message);
    }
  }

  // POST /v1/admin/notifications/broadcast — governed staging trigger for the two pilot-wide templates.
  if (url.pathname === "/v1/admin/notifications/broadcast" && req.method === "POST") {
    let body: { template_key?: unknown; product_id?: unknown; product_title?: unknown };
    try {
      body = await req.json() as typeof body;
    } catch {
      return problem(400, "invalid-request-body", "Expected a JSON body.");
    }
    const templateKey = body.template_key;
    const productId = typeof body.product_id === "string" ? body.product_id.trim() : "";
    const productTitle = typeof body.product_title === "string" ? body.product_title.trim() : "";
    if ((templateKey !== "product_launch_v1" && templateKey !== "price_drop_v1") || !productId || !productTitle) {
      return problem(
        400,
        "invalid-notification-trigger",
        "template_key must be product_launch_v1 or price_drop_v1; product_id and product_title are required.",
      );
    }
    const event = await events.append({
      event_type: templateKey === "product_launch_v1" ? "catalog.product_launched" : "seller_offer.price_dropped",
      aggregate_type: "product",
      aggregate_id: productId,
      correlation_id: cid,
      payload: { product_id: productId, product_title: productTitle, test_data: true },
    });
    return json({
      event_id: event.id,
      template_key: templateKey,
      audience: "allowlisted-pilot-users",
      external_delivery_enabled: config.fcmDeliveryEnabled,
      environment: config.environment,
      test_data: true,
      correlation_id: cid,
    }, 202);
  }

  // GET /v1/admin/events — durable domain-event log (WP4)
  // Internal append point for canonical seller actions performed in the Medusa
  // admin/vendor facades. nginx blocks /v1/internal on the public hosts; the
  // service credential is the same one used by the admin console proxy.
  if (url.pathname === "/v1/internal/inventory/summary" && req.method === "POST") {
    const operator = await requireOperator(req);
    if ("response" in operator) return operator.response;
    let body: { skus?: string[] };
    try {
      body = (await req.json()) as { skus?: string[] };
    } catch {
      return problem(400, "invalid-request-body", "Expected a JSON body.");
    }
    const skus = Array.from(
      new Set(
        (body.skus ?? [])
          .map((sku) => String(sku ?? "").trim())
          .filter(Boolean),
      ),
    ).slice(0, 200);
    const items = await Promise.all(
      skus.map(async (sku) => {
        let tryton:
          | Awaited<ReturnType<typeof erp.stockSummary>>
          | { found: false; error: string };
        try {
          tryton = await erp.stockSummary(sku);
        } catch (error) {
          tryton = { found: false, error: (error as Error).message };
        }
        const ledger = await reservations.getLedger(sku);
        return {
          sku,
          tryton,
          platform: ledger
            ? {
                available: ledger.available,
                reserved: ledger.reserved,
                atp: Math.max(0, ledger.available - ledger.reserved),
                source: "reservation_ledger_fixture",
              }
            : null,
        };
      }),
    );
    return json({
      items,
      environment: config.environment,
      test_data: true,
      tryton_authoritative: true,
      correlation_id: cid,
    });
  }

  if (url.pathname === "/v1/internal/inventory/stock-flow" && req.method === "POST") {
    const operator = await requireErpOperator(req);
    if ("response" in operator) return operator.response;
    let body: {
      action?: string;
      operation_key?: string;
      sku?: string;
      quantity?: number;
      counted_quantity?: number;
      seller_id?: string | null;
      location_id?: number;
      company_name?: string;
      cost_price?: string;
      valuation?: boolean;
      origin_move_id?: number;
    } = {};
    try {
      body = (await req.json()) as typeof body;
    } catch {
      return problem(400, "invalid-request-body", "Expected a JSON body.");
    }
    const action = String(body.action ?? "").trim();
    const operationKey = String(body.operation_key ?? "").trim();
    const sku = String(body.sku ?? "").trim();
    if (!operationKey || !sku) {
      return problem(422, "invalid-stock-flow", "operation_key and sku are required.");
    }
    const flowErp = trytonCompanies.erpFor(body.company_name);
    const location =
      Number.isSafeInteger(body.location_id) && Number(body.location_id) > 0
        ? { locationId: Number(body.location_id) }
        : {};
    try {
      if (action === "ship") {
        return json({
          flow: "ship",
          result: await flowErp.shipStock({
            operationKey,
            sku,
            quantity: Number(body.quantity),
            ...(body.seller_id ? { sellerId: body.seller_id } : {}),
            ...location,
            ...(body.company_name ? { companyName: body.company_name } : {}),
            ...(body.cost_price ? { costPrice: body.cost_price } : {}),
            ...(body.valuation === true ? { valuation: true } : {}),
            ...(Number.isSafeInteger(body.origin_move_id) && Number(body.origin_move_id) > 0
              ? { originMoveId: Number(body.origin_move_id) }
              : {}),
          }),
          correlation_id: cid,
        });
      }
      if (action === "return") {
        return json({
          flow: "return",
          result: await flowErp.returnStock({
            operationKey,
            sku,
            quantity: Number(body.quantity),
            ...(body.seller_id ? { sellerId: body.seller_id } : {}),
            ...location,
            ...(body.company_name ? { companyName: body.company_name } : {}),
            ...(body.cost_price ? { costPrice: body.cost_price } : {}),
          }),
          correlation_id: cid,
        });
      }
      if (action === "count") {
        return json({
          flow: "count",
          result: await flowErp.stockCount({
            operationKey,
            sku,
            countedQuantity: Number(body.counted_quantity),
            ...(body.seller_id ? { sellerId: body.seller_id } : {}),
            ...location,
            ...(body.company_name ? { companyName: body.company_name } : {}),
            ...(body.cost_price ? { costPrice: body.cost_price } : {}),
          }),
          correlation_id: cid,
        });
      }
      if (action === "supplier-return" || action === "return-to-supplier") {
        return json({
          flow: "supplier-return",
          result: await flowErp.returnToSupplier({
            operationKey,
            sku,
            quantity: Number(body.quantity),
            ...(body.seller_id ? { sellerId: body.seller_id } : {}),
            ...location,
            ...(body.company_name ? { companyName: body.company_name } : {}),
            ...(body.cost_price ? { costPrice: body.cost_price } : {}),
            ...(body.valuation === true ? { valuation: true } : {}),
            ...(Number.isSafeInteger(body.origin_move_id) && Number(body.origin_move_id) > 0
              ? { originMoveId: Number(body.origin_move_id) }
              : {}),
          }),
          correlation_id: cid,
        });
      }
      return problem(422, "invalid-stock-flow", "action must be ship, return, count or supplier-return.");
    } catch (error) {
      return problem(422, "stock-flow-failed", (error as Error).message);
    }
  }

  if (url.pathname === "/v1/internal/inventory/count" && req.method === "POST") {
    const operator = await requireOperator(req);
    if ("response" in operator) return operator.response;
    let body: {
      sku?: string;
      counted_quantity?: number;
      reason?: string;
      seller_id?: string | null;
      location_id?: number;
      company_name?: string;
    } = {};
    try {
      body = (await req.json()) as typeof body;
    } catch {
      return problem(400, "invalid-request-body", "Expected a JSON body.");
    }
    const sku = String(body.sku ?? "").trim();
    const counted = Number(body.counted_quantity);
    const reason = String(body.reason ?? "").trim();
    if (!sku || !Number.isInteger(counted) || counted < 0 || !reason) {
      return problem(
        422,
        "invalid-stock-count",
        "sku, a non-negative integer counted_quantity and reason are required.",
      );
    }
    const companyName = String(body.company_name ?? "").trim() || "BazarBee India";
    const sellerId = body.seller_id?.trim() || null;
    const locationId =
      Number.isSafeInteger(body.location_id) && Number(body.location_id) > 0
        ? Number(body.location_id)
        : null;
    const countErp = trytonCompanies.erpFor(companyName);
    let snapshot: Awaited<ReturnType<typeof countErp.stockOnHand>>;
    try {
      snapshot = await countErp.stockOnHand({
        sku,
        ...(sellerId ? { sellerId } : {}),
        ...(locationId ? { locationId } : {}),
        companyName,
      });
    } catch (error) {
      return problem(422, "stock-count-lookup-failed", (error as Error).message);
    }
    if (!snapshot.found) {
      return problem(404, "inventory-sku-not-found", `Tryton has no product for SKU ${sku}.`);
    }
    const delta = counted - snapshot.onHand;
    const request = await inventoryRequests.create({
      sku,
      offer_id: null,
      product_id: null,
      seller_id: sellerId,
      quantity_delta: delta,
      reason,
      requested_by: operator.user.id,
      acting_for_seller_id: null,
      reference: null,
      correlation_id: cid,
      request_kind: "stock_count",
      counted_quantity: counted,
      on_hand_before: snapshot.onHand,
      company_name: companyName,
      location_id: snapshot.locationId,
    });
    await events.append({
      event_type: "inventory.stock_count_requested",
      aggregate_type: "inventory",
      aggregate_id: sku,
      correlation_id: cid,
      payload: {
        request_id: request.id,
        sku,
        request_kind: "stock_count",
        counted_quantity: counted,
        on_hand_before: snapshot.onHand,
        quantity_delta: delta,
        reason,
        seller_id: sellerId,
        company_name: companyName,
        location_id: snapshot.locationId,
        actor_user_id: operator.user.id,
        stock_effect: "none",
      },
    });
    return json(
      {
        request,
        stock_effect: "none",
        environment: config.environment,
        test_data: true,
        correlation_id: cid,
      },
      201,
    );
  }

  if (url.pathname === "/v1/internal/inventory/request" && req.method === "POST") {
    // Sellers may submit their own requests through the vendor proxy. Their seller id and actor
    // come from the signed scope; a payload naming another seller is rejected, not silently fixed.
    const sellerScope = sellerScopeOf(req);
    let operatorUserId: string;
    if (sellerScope) {
      operatorUserId = sellerScope.userId;
    } else {
      const operator = await requireOperator(req);
      if ("response" in operator) return operator.response;
      operatorUserId = operator.user.id;
    }
    let body: {
      sku?: string;
      quantity_delta?: number;
      reason?: string;
      seller_id?: string | null;
      offer_id?: string | null;
      product_id?: string | null;
      actor_role?: string;
      acting_for_seller_id?: string | null;
      reference?: string | null;
      correlation_id?: string | null;
    };
    try {
      body = (await req.json()) as typeof body;
    } catch {
      return problem(400, "invalid-request-body", "Expected a JSON body.");
    }
    const sku = String(body.sku ?? "").trim();
    const delta = Number(body.quantity_delta);
    const reason = String(body.reason ?? "").trim();
    if (!sku || !Number.isInteger(delta) || delta === 0 || !reason) {
      return problem(
        422,
        "invalid-inventory-request",
        "sku, non-zero integer quantity_delta and reason are required.",
      );
    }
    const effectiveSellerId = sellerScope ? sellerScope.sellerId : (body.seller_id ?? null);
    if (sellerScope && body.seller_id && body.seller_id !== sellerScope.sellerId) {
      return problem(
        403,
        "seller-scope-mismatch",
        "A seller can only request stock for their own offers.",
      );
    }
    const effectiveActingFor = sellerScope ? null : (body.acting_for_seller_id ?? null);
    const request = await inventoryRequests.create({
      sku,
      offer_id: body.offer_id ?? null,
      product_id: body.product_id ?? null,
      seller_id: effectiveSellerId,
      quantity_delta: delta,
      reason,
      requested_by: operatorUserId,
      acting_for_seller_id: effectiveActingFor,
      reference: body.reference ?? null,
      correlation_id: body.correlation_id ?? cid,
    });
    await events.append({
      event_type: "inventory.adjustment_requested",
      aggregate_type: "inventory",
      aggregate_id: sku,
      correlation_id: cid,
      payload: {
        request_id: request.id,
        sku,
        quantity_delta: delta,
        reason,
        seller_id: effectiveSellerId,
        offer_id: body.offer_id ?? null,
        product_id: body.product_id ?? null,
        actor_user_id: operatorUserId,
        actor_role: sellerScope ? "seller" : (body.actor_role ?? "admin"),
        acting_for_seller_id: effectiveActingFor,
        reference: body.reference ?? null,
        source: effectiveActingFor
          ? "admin_acting_for_seller"
          : effectiveSellerId
            ? "seller_portal"
            : "admin_console",
        stock_effect: "none",
      },
    });
    return json({
      request_id: request.id,
      sku,
      quantity_delta: delta,
      reason,
      status: request.status,
      stock_effect: "none",
      environment: config.environment,
      test_data: true,
      correlation_id: cid,
    });
  }

  if (url.pathname === "/v1/internal/inventory/requests" && req.method === "GET") {
    // A seller may list their own requests through the vendor proxy. The seller id comes from the
    // signed scope, so the query string cannot widen it; operators keep the seller_id filter.
    const sellerScope = sellerScopeOf(req);
    let sellerId: string | null;
    if (sellerScope) {
      sellerId = sellerScope.sellerId;
    } else {
      const operator = await requireOperator(req);
      if ("response" in operator) return operator.response;
      sellerId = url.searchParams.get("seller_id")?.trim() || null;
    }
    const status = url.searchParams.get("status")?.trim() || undefined;
    const limit = Number.parseInt(url.searchParams.get("limit") ?? "100", 10);
    return json({
      items: await inventoryRequests.list({
        status,
        sellerId,
        limit: Number.isFinite(limit) ? limit : 100,
      }),
      environment: config.environment,
      test_data: true,
      correlation_id: cid,
    });
  }

  const inventoryDecision = url.pathname.match(
    /^\/v1\/internal\/inventory\/requests\/([^/]+)\/(approve|reject)$/,
  );
  if (inventoryDecision && req.method === "POST") {
    const operator = await requireOperator(req);
    if ("response" in operator) return operator.response;
    let body: { note?: string } = {};
    try {
      const text = await req.text();
      if (text.trim()) body = JSON.parse(text) as { note?: string };
    } catch {
      return problem(400, "invalid-request-body", "Expected a JSON body.");
    }
    const existing = await inventoryRequests.get(inventoryDecision[1]);
    if (!existing) return problem(404, "inventory-request-not-found");
    if (
      inventoryDecision[2] === "approve" &&
      existing.requested_by === operator.user.id
    ) {
      return problem(
        409,
        "inventory-request-self-approval",
        "The requester cannot approve their own inventory request.",
      );
    }
    const status = inventoryDecision[2] === "approve" ? "approved" : "rejected";
    const request = await inventoryRequests.decide(
      existing.id,
      status,
      operator.user.id,
      body.note?.trim() || null,
    );
    if (!request) {
      return problem(409, "inventory-request-already-decided");
    }
    await events.append({
      event_type:
        request.request_kind === "stock_count"
          ? `inventory.stock_count_${status}`
          : `inventory.adjustment_${status}`,
      aggregate_type: "inventory",
      aggregate_id: request.sku,
      correlation_id: cid,
      payload: {
        request_id: request.id,
        request_kind: request.request_kind,
        sku: request.sku,
        counted_quantity: request.counted_quantity,
        on_hand_before: request.on_hand_before,
        quantity_delta: request.quantity_delta,
        company_name: request.company_name,
        status,
        note: request.decision_note,
        actor_user_id: operator.user.id,
        stock_effect: "none",
      },
    });
    return json({
      request,
      stock_effect: "none",
      environment: config.environment,
      test_data: true,
      correlation_id: cid,
    });
  }

  const inventoryPost = url.pathname.match(
    /^\/v1\/internal\/inventory\/requests\/([^/]+)\/post$/,
  );
  if (inventoryPost && req.method === "POST") {
    const operator = await requireErpOperator(req);
    if ("response" in operator) return operator.response;
    let body: { operation_key?: string } = {};
    try {
      const text = await req.text();
      if (text.trim()) body = JSON.parse(text) as { operation_key?: string };
    } catch {
      return problem(400, "invalid-request-body", "Expected a JSON body.");
    }
    const request = await inventoryRequests.get(inventoryPost[1]);
    if (!request) return problem(404, "inventory-request-not-found");
    if (request.status !== "approved") {
      return problem(409, "inventory-request-not-approved");
    }
    const isStockCount = request.request_kind === "stock_count";
    const flowErp = trytonCompanies.erpFor(request.company_name);
    const operationKey =
      body.operation_key?.trim() ||
      (isStockCount ? `stock-count:${request.id}` : `inventory-adjustment:${request.id}`);
    const posting = await inventoryRequests.beginPosting(
      request.id,
      operationKey,
      operator.user.id,
    );
    if (posting.status === "posted") {
      return json({ posting, idempotent: true, environment: config.environment, test_data: true, correlation_id: cid });
    }
    try {
      const result = isStockCount
        ? await flowErp.stockCount({
            operationKey,
            sku: request.sku,
            countedQuantity:
              request.counted_quantity ??
              (request.on_hand_before ?? 0) + request.quantity_delta,
            ...(request.seller_id ? { sellerId: request.seller_id } : {}),
            ...(request.location_id ? { locationId: request.location_id } : {}),
            ...(request.company_name ? { companyName: request.company_name } : {}),
          })
        : await flowErp.postStockAdjustment({
            operationKey,
            sku: request.sku,
            quantity: request.quantity_delta,
            ...(request.seller_id ? { sellerId: request.seller_id } : {}),
            ...(request.location_id ? { locationId: request.location_id } : {}),
            ...(request.company_name ? { companyName: request.company_name } : {}),
          });
      const moveId = result.moveId;
      const movementRef = moveId != null ? `tryton:stock.move:${moveId}` : null;
      const finished = await inventoryRequests.finishPosting(request.id, {
        status: "posted",
        trytonMoveId: moveId,
        movementRef,
        error: null,
        reconciliationStatus: moveId != null ? "pending" : "not_required",
      });
      await events.append({
        event_type: isStockCount
          ? "inventory.stock_count_posted"
          : "inventory.adjustment_posted",
        aggregate_type: "inventory",
        aggregate_id: request.sku,
        correlation_id: cid,
        payload: {
          request_id: request.id,
          request_kind: request.request_kind,
          operation_key: operationKey,
          counted_quantity: request.counted_quantity,
          on_hand_before: request.on_hand_before,
          quantity_delta: request.quantity_delta,
          tryton_move_id: moveId,
          movement_ref: movementRef,
          no_stock_change: moveId == null,
          actor_user_id: operator.user.id,
          stock_effect: moveId != null ? "tryton" : "none",
        },
      });
      return json({
        posting: finished,
        tryton: result,
        environment: config.environment,
        test_data: true,
        correlation_id: cid,
      });
    } catch (error) {
      const message = (error as Error).message;
      const failed = await inventoryRequests.finishPosting(request.id, {
        status: "posting_failed",
        error: message,
      });
      await events.append({
        event_type: isStockCount
          ? "inventory.stock_count_posting_failed"
          : "inventory.adjustment_posting_failed",
        aggregate_type: "inventory",
        aggregate_id: request.sku,
        correlation_id: cid,
        payload: {
          request_id: request.id,
          request_kind: request.request_kind,
          operation_key: operationKey,
          counted_quantity: request.counted_quantity,
          on_hand_before: request.on_hand_before,
          error: message,
          actor_user_id: operator.user.id,
          stock_effect: "none",
        },
      });
      return json(
        { posting: failed, error: message, environment: config.environment, test_data: true, correlation_id: cid },
        502,
      );
    }
  }

  const inventoryPosting = url.pathname.match(
    /^\/v1\/internal\/inventory\/requests\/([^/]+)\/posting$/,
  );
  if (inventoryPosting && req.method === "GET") {
    const operator = await requireErpOperator(req);
    if ("response" in operator) return operator.response;
    const request = await inventoryRequests.get(inventoryPosting[1]);
    if (!request) return problem(404, "inventory-request-not-found");
    const flowErp = trytonCompanies.erpFor(request.company_name);
    const posting = await inventoryRequests.getPosting(request.id);
    const tryton =
      posting?.tryton_move_id != null
        ? await flowErp.readStockMove(posting.tryton_move_id)
        : null;
    return json({
      request,
      posting,
      tryton,
      environment: config.environment,
      test_data: true,
      correlation_id: cid,
    });
  }

  const inventoryReconcile = url.pathname.match(
    /^\/v1\/internal\/inventory\/requests\/([^/]+)\/reconcile$/,
  );
  if (inventoryReconcile && req.method === "POST") {
    const operator = await requireErpOperator(req);
    if ("response" in operator) return operator.response;
    const request = await inventoryRequests.get(inventoryReconcile[1]);
    if (!request) return problem(404, "inventory-request-not-found");
    const flowErp = trytonCompanies.erpFor(request.company_name);
    const posting = await inventoryRequests.getPosting(request.id);
    if (!posting?.tryton_move_id) {
      if (request.request_kind === "stock_count" && request.quantity_delta === 0) {
        const reconciled = await inventoryRequests.finishPosting(request.id, {
          status: "reconciled",
          reconciliationStatus: "matched",
          error: null,
        });
        await events.append({
          event_type: "inventory.stock_count_reconciled",
          aggregate_type: "inventory",
          aggregate_id: request.sku,
          correlation_id: cid,
          payload: {
            request_id: request.id,
            counted_quantity: request.counted_quantity,
            on_hand_before: request.on_hand_before,
            no_stock_change: true,
            matches: true,
            actor_user_id: operator.user.id,
            stock_effect: "none",
          },
        });
        return json({
          posting: reconciled,
          tryton: null,
          matches: true,
          environment: config.environment,
          test_data: true,
          correlation_id: cid,
        });
      }
      return problem(409, "inventory-posting-not-found");
    }
    const move = await flowErp.readStockMove(posting.tryton_move_id);
    const expected = Math.abs(request.quantity_delta);
    const actual = Math.abs(move?.quantity ?? 0);
    const matches = Boolean(move && move.state === "done" && actual === expected);
    const reconciled = await inventoryRequests.finishPosting(request.id, {
      status: matches ? "reconciled" : "reconciliation_required",
      reconciliationStatus: matches ? "matched" : "mismatch",
      error: matches
        ? null
        : `Expected ${expected} in state done; found ${actual} in ${move?.state ?? "missing"}.`,
    });
    await events.append({
      event_type:
        request.request_kind === "stock_count"
          ? "inventory.stock_count_reconciled"
          : "inventory.adjustment_reconciled",
      aggregate_type: "inventory",
      aggregate_id: request.sku,
      correlation_id: cid,
      payload: {
        request_id: request.id,
        request_kind: request.request_kind,
        counted_quantity: request.counted_quantity,
        on_hand_before: request.on_hand_before,
        tryton_move_id: posting.tryton_move_id,
        expected,
        actual,
        matches,
        no_stock_change: false,
        actor_user_id: operator.user.id,
        stock_effect: "none",
      },
    });
    return json({
      posting: reconciled,
      tryton: move,
      matches,
      environment: config.environment,
      test_data: true,
      correlation_id: cid,
    });
  }

  if (url.pathname === "/v1/internal/seller-activity" && req.method === "POST") {
    const operator = await requireOperator(req);
    if ("response" in operator) return operator.response;
    let body: {
      event_type?: string;
      seller_id?: string;
      offer_id?: string;
      product_id?: string | null;
      actor_user_id?: string;
      actor_role?: string;
      channel?: string;
      source?: string;
      reason?: string | null;
      before?: unknown;
      after?: unknown;
      correlation_id?: string;
    };
    try {
      body = (await req.json()) as typeof body;
    } catch {
      return problem(400, "invalid-request-body", "Expected a JSON body.");
    }
    if (!body.event_type || !body.seller_id || !body.offer_id) {
      return problem(422, "invalid-seller-activity", "event_type, seller_id and offer_id are required.");
    }
    const event = await events.append({
      event_type: body.event_type,
      aggregate_type: "offer",
      aggregate_id: body.offer_id,
      correlation_id: body.correlation_id ?? cid,
      payload: {
        seller_id: body.seller_id,
        offer_id: body.offer_id,
        product_id: body.product_id ?? null,
        actor_user_id: body.actor_user_id ?? operator.user.id,
        actor_role: body.actor_role ?? "admin",
        channel: body.channel === "b2b" ? "b2b" : "b2c",
        source: body.source ?? "admin_console",
        reason: body.reason ?? null,
        before: body.before ?? null,
        after: body.after ?? null,
        environment: config.environment,
        test_data: true,
      },
    });
    return json({
      event,
      environment: config.environment,
      test_data: true,
      correlation_id: cid,
    }, 201);
  }

  if (url.pathname === "/v1/admin/seller-activity" && req.method === "GET") {
    const operator = await requireOperator(req);
    if ("response" in operator) return operator.response;
    const requestedType = url.searchParams.get("event_type")?.trim() || "seller.";
    const limit = Math.min(
      200,
      Math.max(1, Number.parseInt(url.searchParams.get("limit") ?? "100", 10) || 100),
    );
    const items = (await events.list("offer", undefined, 500))
      .filter((event) => event.event_type.startsWith(requestedType))
      .slice(0, limit);
    return json({
      items,
      environment: config.environment,
      test_data: true,
      correlation_id: cid,
    });
  }

  if (url.pathname === "/v1/admin/events" && req.method === "GET") {
    const aggregateType = url.searchParams.get("aggregate_type") ?? undefined;
    const aggregateId = url.searchParams.get("aggregate_id") ?? undefined;
    const limit = Number.parseInt(url.searchParams.get("limit") ?? "50", 10);
    const items = await events.list(aggregateType, aggregateId, limit);
    return json({ events: items, environment: config.environment, test_data: true, correlation_id: cid });
  }

  // GET /v1/admin/collections — governed collection registry (WP6)
  if (url.pathname === "/v1/admin/collections" && req.method === "GET") {
    return json({
      collections: collectionRegistry,
      environment: config.environment,
      test_data: true,
      correlation_id: cid,
    });
  }

  // GET /v1/admin/pilot-users — test-user access directory and the roles an operator can grant.
  // The environment assignment is the baseline; a database override wins until changed again.
  if (url.pathname === "/v1/admin/pilot-users" && req.method === "GET") {
    const operator = await requireAnyRole(req, ["super_admin"]);
    if ("response" in operator) return operator.response;
    const overrides = await pilotAccess.list();
    const byUser = new Map(overrides.map((assignment) => [assignment.userId, assignment]));
    const roleSet = new Set<string>(PILOT_ROLES);
    const users = pilotDirectory.users.map((user) => {
      const override = byUser.get(user.id);
      const environment = pilotAuthorizations.get(user.id);
      const assignment = override ?? environment;
      return {
        id: user.id,
        email: user.email,
        name: user.name,
        roles: (assignment?.roles ?? []).filter((role) => roleSet.has(role)),
        business_account_id: assignment?.businessAccountId ?? null,
        seller_id: assignment?.sellerId ?? null,
        source: override ? "override" : "environment",
        updated_at: override?.updatedAt ?? null,
        updated_by: override?.updatedBy ?? null,
      };
    });
    return json({
      users,
      roles: PILOT_ROLES,
      total: users.length,
      environment: config.environment,
      test_data: true,
      correlation_id: cid,
    });
  }

  // POST /v1/admin/pilot-users/grant-all — give every allowlisted tester both channels.
  // Existing seller/operator roles are preserved; a shared staging business is used when the
  // tester has no business account yet.
  if (url.pathname === "/v1/admin/pilot-users/grant-all" && req.method === "POST") {
    const operator = await requireAnyRole(req, ["super_admin"]);
    if ("response" in operator) return operator.response;
    try {
      const changed: Array<Record<string, unknown>> = [];
      for (const user of pilotDirectory.users) {
        const existing =
          (await pilotAccess.get(user.id)) ??
          pilotAuthorizations.get(user.id) ??
          ({ userId: user.id, roles: ["customer"] } as PilotAuthorization);
        const roles = [...new Set([...existing.roles, "customer", "b2b_buyer"])] as PilotRole[];
        const assignment = await pilotAccess.upsert({
          userId: user.id,
          roles,
          businessAccountId: existing.businessAccountId ?? "business_bazarbee_pilot",
          sellerId: existing.sellerId,
          updatedBy: operator.user.id,
        });
        changed.push({
          id: user.id,
          roles: assignment.roles,
          business_account_id: assignment.businessAccountId ?? null,
          seller_id: assignment.sellerId ?? null,
        });
      }
      return json({
        updated: changed.length,
        users: changed,
        environment: config.environment,
        test_data: true,
        correlation_id: cid,
      });
    } catch (error) {
      return problem(502, "pilot-access-update-failed", (error as Error).message);
    }
  }

  // PATCH /v1/admin/pilot-users/{userId} — update one tester's roles and account scope.
  const pilotUserMatch = url.pathname.match(/^\/v1\/admin\/pilot-users\/([^/]+)$/);
  if (pilotUserMatch && req.method === "PATCH") {
    const operator = await requireAnyRole(req, ["super_admin"]);
    if ("response" in operator) return operator.response;
    const userId = decodeURIComponent(pilotUserMatch[1]);
    const user = pilotDirectory.get(userId);
    if (!user) return problem(404, "pilot-user-not-found", "That pilot user is not allowlisted.");
    let body: {
      roles?: unknown;
      businessAccountId?: unknown;
      sellerId?: unknown;
    };
    try {
      body = (await req.json()) as typeof body;
    } catch {
      return problem(400, "invalid-request-body", "Expected a JSON body.");
    }
    if (!Array.isArray(body.roles) || body.roles.length < 1) {
      return problem(400, "invalid-roles", "At least one role is required.");
    }
    const roles = [...new Set(body.roles.map((role) => String(role)))] as PilotRole[];
    const unknownRole = roles.find((role) => !PILOT_ROLES.includes(role));
    if (unknownRole) {
      return problem(400, "invalid-role", `Unknown pilot role: ${unknownRole}`);
    }
    const businessAccountId =
      typeof body.businessAccountId === "string" && body.businessAccountId.trim()
        ? body.businessAccountId.trim()
        : undefined;
    const sellerId =
      typeof body.sellerId === "string" && body.sellerId.trim()
        ? body.sellerId.trim()
        : undefined;
    if (roles.some((role) => role.startsWith("b2b_")) && !businessAccountId) {
      return problem(
        400,
        "business-account-required",
        "A B2B role requires a business account id.",
      );
    }
    if (roles.some((role) => role.startsWith("seller_")) && !sellerId) {
      return problem(400, "seller-required", "A seller role requires a seller id.");
    }
    try {
      const assignment = await pilotAccess.upsert({
        userId,
        roles,
        businessAccountId,
        sellerId,
        updatedBy: operator.user.id,
      });
      return json({
        user: {
          id: user.id,
          email: user.email,
          name: user.name,
          roles: assignment.roles,
          business_account_id: assignment.businessAccountId ?? null,
          seller_id: assignment.sellerId ?? null,
          source: "override",
          updated_at: assignment.updatedAt ?? null,
          updated_by: assignment.updatedBy ?? null,
        },
        environment: config.environment,
        test_data: true,
        correlation_id: cid,
      });
    } catch (error) {
      return problem(502, "pilot-access-update-failed", (error as Error).message);
    }
  }

  // GET /v1/admin/environment — non-secret routing + provider summary for isolation verification.
  // Never exposed in production, and credentials are stripped (host:port only).
  if (url.pathname === "/v1/admin/environment" && req.method === "GET") {
    if (config.environment === "production") {
      return problem(404, "not-found");
    }
    const redact = (value: string): string => {
      try {
        const u = new URL(value);
        return `${u.hostname}${u.port ? `:${u.port}` : ""}`;
      } catch {
        return "unparsed";
      }
    };
    return json({
      environment: config.environment,
      payment_mode: config.paymentAdapterMode,
      routing: {
        medusa: redact(config.medusaBaseUrl),
        tryton: redact(config.trytonBaseUrl),
        nats: redact(config.natsUrl),
        redis: redact(config.redisUrl),
        experience_db: redact(config.experienceDatabaseUrl),
      },
      providers: {
        payment: "simulated",
        otp: "simulated",
        logistics: "simulated",
      },
      pilot_user_count: pilotDirectory.users.length,
      production_release_authorized: false,
      test_data: true,
      correlation_id: cid,
    });
  }

  // GET /v1/admin/orders/{orderId}/reconciliation — correlated owner-service references
  const reconciliation = url.pathname.match(/^\/v1\/admin\/orders\/([^/]+)\/reconciliation$/);
  if (reconciliation && req.method === "GET") {
    const orderId = reconciliation[1];
    const now = new Date().toISOString();
    const ref = await correlation.get(orderId);
    const moveRefs = ref?.tryton_moves?.length
      ? ref.tryton_moves
      : ref?.tryton_move_id
        ? [{ move_id: ref.tryton_move_id, sku: "", quantity: 0 }]
        : [];
    const trytonMove = moveRefs[0]?.move_id ?? null;
    const moveEntityId = moveRefs.length > 1
      ? `tryton_moves_${moveRefs.length}`
      : trytonMove
        ? `tryton_move_${trytonMove}`
        : null;
    const orderGroup = ref?.medusa_order_group_id ?? null;

    // Reflect every Tryton stock move, not just the first line. A multi-line order is committed
    // only when all of its moves are assigned; a cancelled line releases the projection.
    let reservationStatus: "not_started" | "reserved" | "committed" | "released" = "not_started";
    let movementStatus = "not_started";
    if (moveRefs.length > 0) {
      const states: string[] = [];
      for (const moveRef of moveRefs) {
        const [move] = await tryton
          .read("stock.move", [moveRef.move_id], ["state"])
          .catch(() => [] as Record<string, unknown>[]);
        states.push(String(move?.state ?? "missing"));
      }
      if (states.some((state) => state === "cancelled")) {
        reservationStatus = "released";
        movementStatus = "released";
      } else if (states.every((state) => state === "assigned")) {
        reservationStatus = "committed";
        movementStatus = "staging-posted";
      } else {
        reservationStatus = "reserved";
        movementStatus = "staging-pending";
      }
    }
    const reconciled = Boolean(orderGroup && reservationStatus === "committed");
    const mismatchCodes: string[] = [];
    if (!orderGroup) mismatchCodes.push("ORDER_OR_ALLOCATION_MISSING");
    if (!trytonMove) mismatchCodes.push("RESERVATION_OR_ORDER_MISSING");
    else if (reservationStatus !== "committed") mismatchCodes.push(`RESERVATION_${reservationStatus.toUpperCase()}`);
    const recoveryActions = reconciled
      ? []
      : [
          ...(orderGroup ? [] : ["complete-checkout"]),
          ...(trytonMove
            ? ["POST /v1/checkouts/{id}/reserve (re-reserve)"]
            : [`POST /v1/checkouts/${orderId}/reserve`, `POST /v1/checkouts/${orderId}/commit`]),
        ];
    return json({
      order_id: orderId,
      correlation_id: cid,
      environment: "staging",
      test_data: true,
      payment_mode: "simulated",
      checkout: { system: "commerce", entity_type: "checkout-attempt", entity_id: orderId, environment: "staging", test_data: true, status: "completed", observed_at: now },
      order: { system: "medusa", entity_type: "order", entity_id: null, environment: "staging", test_data: true, status: orderGroup ? "confirmed" : "not_started", observed_at: now },
      allocation: { system: "mercur", entity_type: "marketplace-order-allocation", entity_id: orderGroup, environment: "staging", test_data: true, status: orderGroup ? "confirmed" : "not_started", observed_at: now },
      reservation: { system: "tryton", entity_type: "inventory-reservation", entity_id: moveEntityId, environment: "staging", test_data: true, status: reservationStatus, observed_at: now },
      movement: { system: "tryton", entity_type: "stock-movement", entity_id: moveEntityId, environment: "staging", test_data: true, status: movementStatus, observed_at: now },
      accounting: { system: "tryton", entity_type: "accounting-projection", entity_id: null, environment: "staging", test_data: true, status: "test-clearing-projected", observed_at: now },
      accounting_treatment: "staging_test_clearing",
      bank_receipt_claimed: false,
      reconciled,
      mismatch_codes: mismatchCodes,
      recovery_actions: recoveryActions,
    });
  }

  // GET /v1/admin/orders — operator order queue (list correlated checkouts)
  // Bought Together merchandising: admin CRUD + product candidates.
  // The Experience API owns the pair store; Medusa proxies these calls after
  // enforcing the BuildKart merchandising permission.
  if (url.pathname === "/v1/admin/merchandising/bought-together/candidates" && req.method === "GET") {
    if (!config.boughtTogetherEnabled) return problem(404, "not-found");
    const operator = await requireAnyRole(req, ["marketplace_operator", "super_admin"]);
    if ("response" in operator) return operator.response;
    const query = (url.searchParams.get("query") ?? "").trim().toLowerCase();
    const channelParamRaw = url.searchParams.get("channel");
    const channelParam = channelParamRaw?.trim();
    if (
      channelParam !== undefined &&
      channelParam !== null &&
      !["b2c", "b2b", "both"].includes(channelParam)
    ) {
      return problem(400, "invalid-channel", "channel must be b2c, b2b or both.");
    }
    const channel = (channelParam || "b2c") as "b2c" | "b2b" | "both";
    if (
      (channel === "b2b" || channel === "both") &&
      !config.medusaB2bSalesChannelId
    ) {
      return problem(
        503,
        "b2b-channel-unavailable",
        "B2B sales channel is not configured.",
      );
    }
    const channelsToEvaluate: Array<"b2c" | "b2b"> =
      channel === "both" ? ["b2c", "b2b"] : [channel];
    const scanChannels: Array<"b2c" | "b2b"> =
      channel === "both" ? ["b2c", "b2b"] : [channel];
    try {
      const scannedProducts = new Map<string, StoreProduct>();
      const visibleProductIdsByChannel: Record<
        "b2c" | "b2b",
        Set<string> | null
      > = { b2c: null, b2b: null };
      let scanTruncated = false;
      for (const scanChannel of scanChannels) {
        const visible = new Set<string>();
        visibleProductIdsByChannel[scanChannel] = visible;
        for (let offset = 0; offset < 1000; offset += 250) {
          const page = await medusa.listProducts(
            250,
            offset,
            salesChannelIdFor(scanChannel),
          );
          for (const product of page) {
            scannedProducts.set(product.id, product);
            visible.add(product.id);
          }
          if (page.length < 250) break;
          if (offset + 250 >= 1000) scanTruncated = true;
        }
      }
      const scanned = [...scannedProducts.values()];
      const matched = scanned
        .filter((product) => {
          if (!query) return true;
          if (product.title.toLowerCase().includes(query)) return true;
          return (product.variants ?? []).some(
            (variant) =>
              (variant.sku ?? "").toLowerCase().includes(query) ||
              (variant.title ?? "").toLowerCase().includes(query),
          );
        })
        .slice(0, 20);
      const matchedIds = matched.map((product) => product.id);
      const candidateVariantIds = [
        ...new Set(
          matched.flatMap((product) =>
            (product.variants ?? []).slice(0, 10).map((variant) => variant.id),
          ),
        ),
      ];

      const activePairsByChannel: Record<
        "b2c" | "b2b",
        Map<
          string,
          { pair_id: string; paired_variant_id: string | null; paired_product_id: string }
        > | null
      > = { b2c: null, b2b: null };
      for (const candidateChannel of channelsToEvaluate) {
        try {
          activePairsByChannel[candidateChannel] =
            await boughtTogether.activePairsForVariants(
              candidateVariantIds,
              candidateChannel,
            );
        } catch (error) {
          console.warn(
            "[experience-api] bought-together conflict lookup failed:",
            (error as Error).message,
          );
          return problem(
            503,
            "pair-store-unavailable",
            "Could not check active product pairs.",
          );
        }
      }

      const offersByChannel: Record<
        "b2c" | "b2b",
        Map<string, StoreOffer[]> | null
      > = { b2c: null, b2b: null };
      for (const candidateChannel of channelsToEvaluate) {
        const regionId =
          candidateChannel === "b2b"
            ? config.medusaB2bRegionId ?? config.medusaRegionId
            : config.medusaRegionId;
        try {
          const offers = await medusa.listOffersByProducts(
            matchedIds,
            regionId,
            salesChannelIdFor(candidateChannel),
          );
          const byProduct = new Map<string, StoreOffer[]>();
          for (const offer of offers) {
            const list = byProduct.get(offer.product_id) ?? [];
            list.push(offer);
            byProduct.set(offer.product_id, list);
          }
          offersByChannel[candidateChannel] = byProduct;
        } catch (error) {
          console.warn(
            `[experience-api] bought-together offer lookup failed for ${candidateChannel}:`,
            (error as Error).message,
          );
        }
      }

      const eligibleOfferFor = (
        candidateChannel: "b2c" | "b2b",
        productId: string,
        variantId: string,
      ) => {
        const visibleIds = visibleProductIdsByChannel[candidateChannel];
        if (!visibleIds) {
          return {
            offer_id: null,
            in_stock: null,
            evaluated: false,
            visible: null,
          };
        }
        if (!visibleIds.has(productId)) {
          return {
            offer_id: null,
            in_stock: null,
            evaluated: true,
            visible: false,
          };
        }
        const byProduct = offersByChannel[candidateChannel];
        if (!byProduct) {
          return {
            offer_id: null,
            in_stock: null,
            evaluated: false,
            visible: true,
          };
        }
        const priced = (byProduct.get(productId) ?? []).filter(
          (offer) =>
            offer.variant_id === variantId &&
            (offer.calculated_price?.calculated_amount ?? 0) > 0,
        );
        const stockRank = (offer: StoreOffer) =>
          offer.in_stock === true ? 0 : offer.in_stock === false ? 2 : 1;
        priced.sort(
          (left, right) =>
            stockRank(left) - stockRank(right) ||
            (left.calculated_price?.calculated_amount ?? 0) -
              (right.calculated_price?.calculated_amount ?? 0) ||
            left.id.localeCompare(right.id),
        );
        const offer = priced[0];
        if (!offer) {
          return {
            offer_id: null,
            in_stock: null,
            evaluated: true,
            visible: true,
          };
        }
        return {
          offer_id: offer.id,
          in_stock:
            offer.in_stock === true
              ? true
              : offer.in_stock === false
                ? false
                : null,
          evaluated: true,
          visible: true,
        };
      };

      const channelReady = (
        candidateChannel: "b2c" | "b2b",
        productId: string,
      ): boolean | null => {
        const visibleIds = visibleProductIdsByChannel[candidateChannel];
        if (!visibleIds) return null;
        if (!visibleIds.has(productId)) return false;
        const byProduct = offersByChannel[candidateChannel];
        if (!byProduct) return null;
        return (byProduct.get(productId) ?? []).some(
          (offer) => (offer.calculated_price?.calculated_amount ?? 0) > 0,
        );
      };

      const items = matched.map((product) => {
        const variants = product.variants ?? [];
        const matchingVariants = query
          ? variants.filter(
              (variant) =>
                (variant.sku ?? "").toLowerCase().includes(query) ||
                (variant.title ?? "").toLowerCase().includes(query),
            )
          : variants;
        const candidateVariants =
          matchingVariants.length > 0 ? matchingVariants : variants;
        const visibleVariants = candidateVariants.slice(0, 10);
        const matchingSkus = visibleVariants.map((variant) => {
          const b2cOffer = eligibleOfferFor("b2c", product.id, variant.id);
          const b2bOffer = eligibleOfferFor("b2b", product.id, variant.id);
          const selected =
            channel === "b2c"
              ? b2cOffer
              : channel === "b2b"
                ? b2bOffer
                : null;
          return {
            variant_id: variant.id,
            variant_title: variant.title ?? "",
            sku: variant.sku ?? "",
            offer_id: selected?.offer_id ?? null,
            in_stock: selected?.in_stock ?? null,
            channels: { b2c: b2cOffer, b2b: b2bOffer },
            active_pairs: {
              b2c: activePairsByChannel.b2c?.get(variant.id) ?? null,
              b2b: activePairsByChannel.b2b?.get(variant.id) ?? null,
            },
            active_pair:
              channel === "b2c"
                ? (activePairsByChannel.b2c?.get(variant.id) ?? null)
                : channel === "b2b"
                  ? (activePairsByChannel.b2b?.get(variant.id) ?? null)
                  : null,
          };
        });
        const firstPair = matchingSkus[0]?.active_pairs ?? { b2c: null, b2b: null };
        const activePairs = {
          b2c: firstPair.b2c
            ? {
                id: firstPair.b2c.pair_id,
                paired_variant_id: firstPair.b2c.paired_variant_id,
                paired_product_id: firstPair.b2c.paired_product_id,
              }
            : null,
          b2b: firstPair.b2b
            ? {
                id: firstPair.b2b.pair_id,
                paired_variant_id: firstPair.b2b.paired_variant_id,
                paired_product_id: firstPair.b2b.paired_product_id,
              }
            : null,
        };
        const selectedActivePair =
          channel === "b2c"
            ? activePairs.b2c
            : channel === "b2b"
              ? activePairs.b2b
              : null;
        return {
          id: product.id,
          title: product.title,
          thumbnail: product.thumbnail ?? null,
          sku_count: variants.length,
          status: "published",
          channel_ready: {
            b2c: channelReady("b2c", product.id),
            b2b: channelReady("b2b", product.id),
          },
          matching_skus: matchingSkus,
          matching_sku_count: candidateVariants.length,
          matching_skus_truncated: candidateVariants.length > visibleVariants.length,
          active_pair: selectedActivePair,
          active_pairs: activePairs,
        };
      });
      return json({
        items,
        count: items.length,
        channel,
        evaluated_channels: channelsToEvaluate,
        scan_truncated: scanTruncated,
      });
    } catch (error) {
      console.warn(
        "[experience-api] bought-together candidate search failed:",
        (error as Error).message,
      );
      return problem(502, "catalogue-unavailable", "Candidate search failed.");
    }
  }

  if (url.pathname === "/v1/admin/merchandising/bought-together" && req.method === "GET") {
    if (!config.boughtTogetherEnabled) return problem(404, "not-found");
    const operator = await requireAnyRole(req, ["marketplace_operator", "super_admin"]);
    if ("response" in operator) return operator.response;
    const statusParam = url.searchParams.get("status");
    const channelParam = url.searchParams.get("channel");
    const status = ["draft", "active", "paused", "archived"].includes(statusParam ?? "")
      ? (statusParam as BoughtTogetherStatus)
      : undefined;
    const channel = ["b2c", "b2b", "both"].includes(channelParam ?? "")
      ? (channelParam as BoughtTogetherChannel)
      : undefined;
    try {
      const result = await boughtTogether.list({
        status,
        channel,
        limit: Number(url.searchParams.get("limit") ?? 50),
        offset: Number(url.searchParams.get("offset") ?? 0),
      });
      const items = await enrichBoughtTogetherPairs(result.items);
      return json({ items, count: result.count });
    } catch (error) {
      return boughtTogetherFailure(error);
    }
  }

  if (url.pathname === "/v1/admin/merchandising/bought-together" && req.method === "POST") {
    if (!config.boughtTogetherEnabled) return problem(404, "not-found");
    const operator = await requireAnyRole(req, ["marketplace_operator", "super_admin"]);
    if ("response" in operator) return operator.response;
    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return problem(400, "invalid-request-body", "Expected a JSON body.");
    }
    try {
      const input = {
        product_a_id: String(body.product_a_id ?? ""),
        product_b_id: String(body.product_b_id ?? ""),
        variant_a_id: body.variant_a_id ? String(body.variant_a_id) : null,
        variant_b_id: body.variant_b_id ? String(body.variant_b_id) : null,
        channel: body.channel as BoughtTogetherChannel,
        status: (body.status as BoughtTogetherStatus) ?? "draft",
      };
      if (input.status === "active") {
        await validateBoughtTogetherInput(input);
      }
      const pair = await boughtTogether.create(
        input,
        operator.authorization.userId,
        correlationId(req),
      );
      const [enriched] = await enrichBoughtTogetherPairs([pair]);
      return json({ pair: enriched }, 201);
    } catch (error) {
      return boughtTogetherFailure(error);
    }
  }

  const boughtTogetherAuditMatch = url.pathname.match(
    /^\/v1\/admin\/merchandising\/bought-together\/([^/]+)\/audit$/,
  );
  if (boughtTogetherAuditMatch && req.method === "GET") {
    if (!config.boughtTogetherEnabled) return problem(404, "not-found");
    const operator = await requireAnyRole(req, ["marketplace_operator", "super_admin"]);
    if ("response" in operator) return operator.response;
    try {
      return json({ items: await boughtTogether.audit(boughtTogetherAuditMatch[1]) });
    } catch (error) {
      return boughtTogetherFailure(error);
    }
  }

  const boughtTogetherMatch = url.pathname.match(
    /^\/v1\/admin\/merchandising\/bought-together\/([^/]+)$/,
  );
  if (boughtTogetherMatch && req.method === "PATCH") {
    if (!config.boughtTogetherEnabled) return problem(404, "not-found");
    const operator = await requireAnyRole(req, ["marketplace_operator", "super_admin"]);
    if ("response" in operator) return operator.response;
    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return problem(400, "invalid-request-body", "Expected a JSON body.");
    }
    const expectedVersion = Number(body.expected_version);
    if (!Number.isInteger(expectedVersion) || expectedVersion < 1) {
      return problem(400, "expected-version-required", "expected_version must be a positive integer.");
    }
    try {
      const current = await boughtTogether.get(boughtTogetherMatch[1]);
      if (!current) {
        return problem(404, "pair_not_found", "Pair not found.");
      }
      const next = {
        product_a_id: body.product_a_id
          ? String(body.product_a_id)
          : current.product_a_id,
        product_b_id: body.product_b_id
          ? String(body.product_b_id)
          : current.product_b_id,
        variant_a_id:
          body.variant_a_id !== undefined
            ? body.variant_a_id
              ? String(body.variant_a_id)
              : null
            : current.variant_a_id,
        variant_b_id:
          body.variant_b_id !== undefined
            ? body.variant_b_id
              ? String(body.variant_b_id)
              : null
            : current.variant_b_id,
        channel: body.channel
          ? (body.channel as BoughtTogetherChannel)
          : current.channel,
        status: body.status
          ? (body.status as BoughtTogetherStatus)
          : current.status,
      };
      if (next.status === "active") {
        await validateBoughtTogetherInput(next);
      }
      const pair = await boughtTogether.update(
        boughtTogetherMatch[1],
        {
          product_a_id: next.product_a_id,
          product_b_id: next.product_b_id,
          variant_a_id: next.variant_a_id,
          variant_b_id: next.variant_b_id,
          channel: next.channel,
          status: next.status,
        },
        expectedVersion,
        operator.authorization.userId,
        correlationId(req),
      );
      const [enriched] = await enrichBoughtTogetherPairs([pair]);
      return json({ pair: enriched });
    } catch (error) {
      return boughtTogetherFailure(error);
    }
  }

  if (url.pathname === "/v1/admin/orders" && req.method === "GET") {
    const rows = await correlation.list();
    return json({
      items: rows.map((r) => ({
        order_id: r.checkout_ref,
        medusa_order_group_id: r.medusa_order_group_id,
        reservation_id: r.tryton_move_id ? `tryton_move_${r.tryton_move_id}` : null,
        reconciled: Boolean(r.medusa_order_group_id && r.tryton_move_id),
        created_at: r.created_at,
        updated_at: r.updated_at,
      })),
      environment: config.environment,
      test_data: true,
      correlation_id: cid,
    });
  }

  // DELETE /v1/me - erase the signed-in customer's account.
  //
  // Personal data is replaced and the identity disabled, which also stops every
  // existing session from resolving. Order records are retained for statutory
  // accounting; the customer id stays as a pseudonymous reference.
  if (url.pathname === "/v1/me" && req.method === "DELETE") {
    const authenticated = await authenticate(req);
    if ("response" in authenticated) return authenticated.response;
    if (
      !hasAnyRole(authenticated.authorization, [
        "customer",
        "b2b_buyer",
        "b2b_account_admin",
        "b2b_approver",
      ])
    ) {
      return problem(403, "account-forbidden", "This account cannot be deleted.");
    }
    if (config.identityMode !== "directory" || !customerIdentity) {
      return problem(
        503,
        "account-delete-unavailable",
        "Account deletion is not available.",
      );
    }
    const userId = authenticated.user.id;
    try {
      await notifications.deactivateAllDevices(userId);
      await customerIdentity.anonymize(userId);
    } catch (error) {
      console.warn(
        "[experience-api] account delete failed:",
        (error as Error).message,
      );
      return problem(
        502,
        "account-delete-failed",
        "The account could not be deleted. Try again or contact support.",
      );
    }
    return json({
      deleted: true,
      retained: ["order records required by law"],
    });
  }

  // GET /v1/me/orders - API-backed customer order history.
  if (url.pathname === "/v1/me/orders" && req.method === "GET") {
    const authenticated = await authenticate(req);
    if ("response" in authenticated) return authenticated.response;
    if (!hasAnyRole(authenticated.authorization, ["customer", "b2b_buyer", "b2b_account_admin"])) {
      return problem(403, "customer-role-required");
    }
    const limit = Number.parseInt(url.searchParams.get("limit") ?? "50", 10);
    // Only completed orders belong in the buyer's order history. A correlation row also exists for
    // an in-flight cart (it owns the checkout), so listing every row produced blank "0 items" cards
    // for carts that were never completed.
    const records = (
      await correlation.listForUser(
        authenticated.user.id,
        Number.isFinite(limit) ? limit : 50,
      )
    ).filter((ref) => Boolean(ref.medusa_order_group_id));
    return json({
      items: records.map((ref) => ({
        order_id: ref.checkout_ref,
        medusa_order_group_id: ref.medusa_order_group_id,
        status: ref.medusa_order_group_id ? "confirmed" : "not_started",
        created_at: ref.created_at,
        ...orderMoneySummary(ref),
        shipping_address:
          (ref.medusa_order_group as Record<string, unknown> | null)?.shipping_address ?? null,
        fulfilment_mode:
          (ref.medusa_order_group as Record<string, unknown> | null)?.fulfilment_mode ??
          "delivery",
        pickup:
          (ref.medusa_order_group as Record<string, unknown> | null)?.pickup ?? null,
        payment_method:
          (ref.medusa_order_group as Record<string, unknown> | null)?.payment_method ?? null,
        lines: orderLineSnapshots(ref),
        payment_mode: config.paymentAdapterMode,
        test_data: true,
      })),
      environment: config.environment,
      test_data: true,
      correlation_id: cid,
    });
  }

  // GET /v1/orders/{orderId} — customer order read (correlated staging references)
  const customerOrder = url.pathname.match(/^\/v1\/orders\/([^/]+)$/);
  if (customerOrder && req.method === "GET") {
    const orderId = customerOrder[1];
    const authenticated = await authorizeCheckoutOwner(req, orderId);
    if ("response" in authenticated) return authenticated.response;
    const ref = await correlation.get(orderId);
    if (!ref) {
      return problem(404, "order-not-found", "No correlated order for this reference.");
    }
    const trytonMove = ref.tryton_move_id ?? null;
    const orderGroup = ref.medusa_order_group_id ?? null;
    const shipments = orderGroup ? await shipmentsWithEvents(orderGroup) : [];
    const eligibility = await orderEligibility(orderId, authenticated.user.id, ref);
    const relatedReturns = (await returns.listForUser(authenticated.user.id, 50))
      .filter((item) => item.orderId === orderId);
    const pickupLifecycle = await pickupLifecycleForRecord(
      ref,
      (ref.medusa_order_group as Record<string, unknown> | null) ?? null,
    );
    return json({
      order_id: orderId,
      ...pickupLifecycle,
      medusa_order_group_id: orderGroup,
      status: orderGroup ? "confirmed" : "not_started",
      ...orderMoneySummary(ref),
      shipping_address:
        (ref.medusa_order_group as Record<string, unknown> | null)?.shipping_address ?? null,
      fulfilment_mode:
        (ref.medusa_order_group as Record<string, unknown> | null)?.fulfilment_mode ??
        "delivery",
      pickup:
        (ref.medusa_order_group as Record<string, unknown> | null)?.pickup ?? null,
      payment_method:
        (ref.medusa_order_group as Record<string, unknown> | null)?.payment_method ?? null,
      payment_mode: config.paymentAdapterMode,
      environment: config.environment,
      test_data: true,
      reservation_id: trytonMove ? `tryton_move_${trytonMove}` : null,
      reservation_status: trytonMove ? "committed" : "not_started",
      reconciled: Boolean(orderGroup && trytonMove),
      lines: orderLineSnapshots(ref),
      shipments,
      return_eligibility: eligibility,
      returns: relatedReturns,
      logistics_mode: "simulated",
      correlation_id: cid,
    });
  }

  // GET /v1/ops/integration-exceptions — list failure/exception domain events
  if (url.pathname === "/v1/ops/integration-exceptions" && req.method === "GET") {
    const recent = await events.list(undefined, undefined, 200);
    const exceptions = recent.filter((e) => /(failed|exception|error)/i.test(e.event_type));
    return json({
      items: exceptions,
      environment: config.environment,
      test_data: true,
      correlation_id: cid,
    });
  }

  if (url.pathname === "/v1/ops/audit" && req.method === "GET") {
    const limit = Number.parseInt(url.searchParams.get("limit") ?? "100", 10);
    return json({
      items: await privilegedAudit.list(limit),
      environment: config.environment,
      test_data: true,
      correlation_id: cid,
    });
  }

  // Short-lived browser ticket for the workspace WebSocket. The session bearer is never placed in
  // the WebSocket URL.
  const streamTicketMatch = url.pathname.match(
    /^\/v1\/workspaces\/([^/]+)\/stream-ticket$/,
  );
  if (streamTicketMatch && req.method === "POST") {
    if (!config.workspaceServiceUrl || !config.workspaceServiceSecret) {
      return problem(503, "workspace-not-configured", "The workspace service is not configured.");
    }
    const authenticated = await authenticate(req);
    if ("response" in authenticated) return authenticated.response;
    if (
      !hasAnyRole(authenticated.authorization, [
        "b2b_buyer",
        "b2b_account_admin",
        "b2b_approver",
        "super_admin",
        "customer",
      ])
    ) {
      return problem(404, "not-found");
    }
    return json(
      signWorkspaceTicket(
        authenticated.user,
        authenticated.authorization,
        cid,
        streamTicketMatch[1],
      ),
    );
  }

  // Workspace collaboration (B2B and household) is always proxied to the internal service.
  if (
    url.pathname === "/v1/workspaces" ||
    url.pathname.startsWith("/v1/workspaces/") ||
    url.pathname === "/v1/household-projects" ||
    url.pathname === "/v1/workspace-invitations/accept" ||
    url.pathname.startsWith("/v1/channels/") ||
    url.pathname.startsWith("/v1/purchase-drafts/") ||
    url.pathname.startsWith("/v1/proposals/") ||
    url.pathname.startsWith("/v1/approval-requests/")
  ) {
    const authenticated = await authenticate(req);
    if ("response" in authenticated) return authenticated.response;
    return proxyWorkspace(
      req,
      authenticated.user,
      authenticated.authorization,
      cid,
    );
  }

  return problem(404, "not-found");
}

const server = Bun.serve({
  port: config.port,
  fetch: async (req, bunServer) => {
    const url = new URL(req.url);
    const cid = correlationId(req);
    const streamMatch = url.pathname.match(
      /^\/v1\/workspaces\/([^/]+)\/stream$/,
    );
    if (streamMatch && req.method === "GET") {
      return handleWorkspaceStream(req, bunServer, streamMatch[1], url, cid);
    }
    // Ops identity endpoints authenticate themselves: the gate with the Cloudflare assertion, the
  // TOTP forms with that assertion plus a CSRF token.
  const opsSelfAuthenticated =
    url.pathname === "/v1/ops/gate" ||
    url.pathname === "/v1/ops/totp/verify" ||
    url.pathname === "/v1/ops/totp/enroll" ||
    url.pathname === "/v1/ops/staff" ||
    url.pathname.startsWith("/v1/ops/staff/");
  const requiredRoles =
    config.pilotRoleAssignmentsJson && !opsSelfAuthenticated
      ? privilegedRoles(url.pathname)
      : null;
    const isMutation = req.method !== "GET" && req.method !== "OPTIONS";
    if (!requiredRoles || !isMutation) return handle(req, url, cid);

    const authenticated = await requireAnyRole(req, requiredRoles);
    if ("response" in authenticated) return authenticated.response;
    const consequential = /^\/v1\/admin\/(tryton|inventory)(?:\/|$)/.test(url.pathname) ||
      /^\/v1\/payments\/[^/]+\/simulate$/.test(url.pathname);
    if (consequential && authenticated.authorization.roles.every((role) => role === "super_admin")) {
      return problem(
        409,
        "independent-approval-required",
        "Super-admin consequential actions remain blocked until an independent second approval is recorded.",
      );
    }
    let auditId: string;
    try {
      auditId = await privilegedAudit.start({
        actorUserId: authenticated.user.id,
        actorRoles: authenticated.authorization.roles,
        businessAccountId: authenticated.authorization.businessAccountId,
        sellerId: authenticated.authorization.sellerId,
        method: req.method,
        path: url.pathname,
        correlationId: cid,
      });
    } catch (error) {
      console.warn("[experience-api] privileged audit start failed:", (error as Error).message);
      return problem(503, "audit-store-unavailable", "The privileged action was not executed.");
    }
    let response: Response;
    try {
      response = await handle(req, url, cid);
    } catch (error) {
      console.error("[experience-api] privileged action failed:", (error as Error).message);
      response = problem(500, "privileged-action-failed");
    }
    await privilegedAudit.complete(auditId, response.status).catch((error) => {
      console.warn("[experience-api] privileged audit completion failed:", (error as Error).message);
    });
    return response;
  },
  websocket: {
    open(ws) {
      const data = ws.data as WorkspaceStreamData;
      if (!config.workspaceServiceUrl) {
        ws.close(1011, "workspace-not-configured");
        return;
      }
      const wsBase = config.workspaceServiceUrl.replace(/^http/, "ws");
      const upstreamUrl = new URL(
        `${wsBase}/v1/workspaces/${data.workspaceId}/stream`,
      );
      upstreamUrl.searchParams.set("ticket", data.ticket);
      upstreamUrl.searchParams.set("signature", data.signature);
      upstreamUrl.searchParams.set("cursor", String(data.cursor));
      let upstream: any;
      try {
        upstream = new WebSocket(upstreamUrl.toString());
      } catch {
        ws.close(1011, "workspace-unavailable");
        return;
      }
      workspaceStreams.set(ws, upstream);
      upstream.onmessage = (event: { data: unknown }) => {
        try {
          ws.send(typeof event.data === "string" ? event.data : String(event.data));
        } catch {
          upstream.close();
        }
      };
      upstream.onclose = () => {
        workspaceStreams.delete(ws);
        try {
          ws.close();
        } catch {
          // already closed
        }
      };
      upstream.onerror = () => {
        workspaceStreams.delete(ws);
        try {
          ws.close(1011, "workspace-unavailable");
        } catch {
          // already closed
        }
      };
    },
    message(ws, message) {
      const upstream = workspaceStreams.get(ws);
      if (upstream && upstream.readyState === 1) {
        upstream.send(message);
      }
    },
    close(ws) {
      const upstream = workspaceStreams.get(ws);
      if (upstream) {
        workspaceStreams.delete(ws);
        try {
          upstream.close();
        } catch {
          // already closed
        }
      }
    },
  },
});

// Connect to NATS (best-effort) and start the outbox drain.
nats
  .connect()
  .then(() => {
    console.log("[experience-api] NATS JetStream connected");
    drainOutbox().catch(() => undefined);
    setInterval(() => drainOutbox().catch(() => undefined), 1000);
  })
  .catch((e) => {
    console.warn("[experience-api] NATS connect failed (cross-system events disabled):", (e as Error).message);
  });

console.log(
  `[experience-api] ready on http://localhost:${server.port} ` +
    `(environment=${config.environment}, payment=${config.paymentAdapterMode})`,
);
