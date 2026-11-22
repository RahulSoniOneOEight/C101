import { loadEnv } from '@medusajs/framework/utils'
import { withMercur } from '@mercurjs/core'
import fs from 'fs'
import path from 'path'
import { resolvePaymentRuntime } from './src/config/payment-runtime'

loadEnv(process.env.NODE_ENV || 'development', process.cwd())

const paymentRuntime = resolvePaymentRuntime(process.env)

// Product images must be publicly readable, while uploads stay authenticated.
// The S3 provider is enabled only when the complete R2/S3 configuration is
// present, so development and existing staging keep the local provider.
const s3FileConfig = {
  file_url: process.env.S3_FILE_URL,
  bucket: process.env.S3_BUCKET,
  endpoint: process.env.S3_ENDPOINT,
  access_key_id: process.env.S3_ACCESS_KEY_ID,
  secret_access_key: process.env.S3_SECRET_ACCESS_KEY,
}
const s3FileEnabled = Object.values(s3FileConfig).every(
  (value) => typeof value === 'string' && value.trim().length > 0,
)

const fileProvider = s3FileEnabled
  ? {
      resolve: '@medusajs/medusa/file-s3',
      id: 's3',
      options: {
        ...s3FileConfig,
        region: process.env.S3_REGION || 'auto',
        prefix: process.env.S3_PREFIX || 'product-images',
        cache_control: 'public, max-age=31536000, immutable',
        // Cloudflare R2 has no object ACLs; the public custom domain grants
        // read access. Omitting the ACL header is required there.
        acl: false,
        additional_client_config: {
          forcePathStyle: true,
          // The current AWS SDK sends checksum headers R2 rejects. Only send
          // them when an operation actually requires one.
          requestChecksumCalculation: 'WHEN_REQUIRED',
          responseChecksumValidation: 'WHEN_REQUIRED',
        },
      },
    }
  : {
      resolve: '@medusajs/medusa/file-local',
      id: 'local',
      options: {
        // The local provider bakes this into every uploaded file URL.
        // It must be the publicly reachable origin in production, or
        // images resolve to localhost and render broken.
        backend_url: process.env.FILE_BACKEND_URL || 'http://localhost:9000/static',
      },
    }

// Resolves where a dashboard app lives:
// - in the source tree (development): ../../apps/<name>
// - in the production build artifact: hosts that deploy only `.medusa/server` (for example
//   Medusa Cloud) get the panels bundled into ./dashboards/<name> by
//   scripts/bundle-dashboards.mjs during `build`. The compiled config runs from the
//   artifact root, so __dirname points there.
const dashboardAppDir = (name: string) => {
  const source = path.resolve(process.cwd(), `../../apps/${name}`)
  const bundled = path.join(process.cwd(), '.medusa', 'server', 'dashboards', name)
  // Prefer workspace source even when a stale build artifact exists. Artifact-only hosts do not
  // contain ../../apps, so they still fall back to the bundled dashboards.
  return fs.existsSync(source) ? source : bundled
}

module.exports = withMercur({
  projectConfig: {
    databaseUrl: process.env.DATABASE_URL,
    redisUrl: process.env.REDIS_URL,
    workerMode: (process.env.MEDUSA_WORKER_MODE || 'shared') as 'shared' | 'worker' | 'server',
    http: {
      storeCors: process.env.STORE_CORS!,
      adminCors: process.env.ADMIN_CORS!,
      vendorCors: process.env.VENDOR_CORS!,
      authCors: process.env.AUTH_CORS!,
      jwtSecret: process.env.JWT_SECRET || "supersecret",
      cookieSecret: process.env.COOKIE_SECRET || "supersecret",
    }
  },
  admin: {
    disable: process.env.DISABLE_MEDUSA_ADMIN === 'true',
  },
  featureFlags: {
    seller_registration: true
  },
  modules: [
    {
      resolve: '@medusajs/medusa/event-bus-redis',
      options: { redisUrl: process.env.REDIS_URL, workerOptions: { concurrency: 1 } },
    },
    {
      resolve: '@medusajs/medusa/workflow-engine-redis',
      options: { redis: { url: process.env.REDIS_URL } },
    },
    {
      resolve: '@medusajs/medusa/locking',
      options: {
        providers: [
          {
            id: 'locking-redis',
            resolve: '@medusajs/medusa/locking-redis',
            is_default: true,
            options: { redisUrl: process.env.REDIS_URL },
          },
        ],
      },
    },
    ...(paymentRuntime.simulatedProviderEnabled ? [{
      resolve: '@medusajs/medusa/payment',
      options: {
        providers: [
          {
            resolve: './src/modules/simulated-payment',
            id: 'simulated',
            options: {},
          },
        ],
      },
    }] : paymentRuntime.codOnlyEnabled ? [{
      resolve: '@medusajs/medusa/payment',
      options: {
        providers: [
          {
            resolve: './src/modules/cod-payment',
            id: 'cod',
            options: {
              testData: process.env.BUILDKART_ENVIRONMENT !== 'production',
            },
          },
        ],
      },
    }] : paymentRuntime.providerEnabled ? [{
      resolve: '@medusajs/medusa/payment',
      options: {
        providers: [
          {
            resolve: './src/modules/razorpay-payment',
            id: 'razorpay',
            options: {
              keyId: process.env.RAZORPAY_KEY_ID,
              keySecret: process.env.RAZORPAY_KEY_SECRET,
              webhookSecret: process.env.RAZORPAY_WEBHOOK_SECRET,
            },
          },
          {
            resolve: './src/modules/cod-payment',
            id: 'cod',
            options: {
              testData: process.env.BUILDKART_ENVIRONMENT !== 'production',
            },
          },
        ],
      },
    }] : []),
    {
      resolve: './src/modules/marketplace-settlement',
    },
    {
      resolve: './src/modules/delivery-rates',
    },
    {
      resolve: '@medusajs/medusa/fulfillment',
      options: {
        providers: [
          {
            resolve: '@medusajs/medusa/fulfillment-manual',
            id: 'manual',
            options: {},
          },
          {
            resolve: './src/modules/delivery-rates/provider',
            id: 'pincode',
            options: {},
          },
        ],
      },
    },
    {
      resolve: '@mercurjs/core/modules/admin-ui',
      options: {
        appDir: dashboardAppDir('admin'),
        path: '/dashboard',
      }
    },
    {
      resolve: '@mercurjs/core/modules/vendor-ui',
      options: {
        appDir: dashboardAppDir('vendor'),
        path: '/seller',
      }
    },
    {
      resolve: '@medusajs/medusa/file',
      options: {
        providers: [fileProvider],
      },
    },
  ],
})
