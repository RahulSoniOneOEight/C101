import { lookup as dnsLookup } from "node:dns";
import http from "node:http";
import https from "node:https";
import {
  MAX_PRODUCT_VIDEO_BYTES,
  MAX_PRODUCT_VIDEO_SECONDS,
  detectVideoMime,
  hasPlayableVideoTrack,
  parseMp4DurationSeconds,
} from "./product-image-upload";

/**
 * SSRF-safe validation for URL-supplied SKU videos.
 *
 * URL videos (seller portal and admin URL field) get the same MP4/track/duration/size
 * checks as uploaded files. The fetch is deliberately strict:
 * - only http/https, no embedded credentials;
 * - hostname DNS answers are resolved and checked before connecting; private, loopback,
 *   link-local, CGNAT, multicast and reserved addresses are rejected;
 * - the connection is pinned to a vetted resolved address (prevents DNS rebinding);
 * - redirects are limited and re-validated the same way;
 * - response is streamed with a hard byte cap (15 MB) and request timeout.
 */

export type LookupAddress = { address: string; family: number };
export type LookupAll = (hostname: string) => Promise<LookupAddress[]>;

const MAX_REDIRECTS = 3;
const REQUEST_TIMEOUT_MS = 10_000;
const SUCCESS_CACHE_MS = 2 * 60 * 1000;
const MAX_CACHE_ENTRIES = 200;

const validatedCache = new Map<string, { durationSeconds: number; expiresAt: number }>();

export function clearProductVideoUrlCache(): void {
  validatedCache.clear();
}

function cacheSuccess(url: string, durationSeconds: number): void {
  const now = Date.now();
  for (const [key, entry] of validatedCache) {
    if (entry.expiresAt <= now) validatedCache.delete(key);
  }
  while (validatedCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = validatedCache.keys().next().value;
    if (oldest === undefined) break;
    validatedCache.delete(oldest);
  }
  validatedCache.set(url, { durationSeconds, expiresAt: now + SUCCESS_CACHE_MS });
}

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), Math.max(1, ms));
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

function ipv4Blocked(octets: number[]): boolean {
  const [a, b, c] = octets;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64/10
  if (a === 169 && b === 254) return true; // link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true;
  if (a === 198 && (b === 18 || b === 19 || b === 51)) return true;
  if (a === 203 && b === 0 && c === 113) return true;
  if (a >= 224) return true; // multicast + reserved + broadcast
  return false;
}

/** True when an IP literal is loopback/private/link-local/reserved and must not be fetched. */
export function isBlockedIpAddress(address: string): boolean {
  const normalized = String(address ?? "")
    .trim()
    .replace(/^\[|\]$/g, "")
    .toLowerCase();
  if (!normalized) return true;

  const mapped = normalized.startsWith("::ffff:") ? normalized.slice(7) : normalized;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(mapped)) {
    const octets = mapped.split(".").map(Number);
    if (octets.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return true;
    return ipv4Blocked(octets);
  }

  if (normalized.includes(":")) {
    // Only global unicast 2000::/3 is allowed. Loopback (::1), unspecified (::),
    // IPv4-mapped (::ffff:*), ULA (fc00::/7), link-local (fe80::/10) and multicast
    // (ff00::/8) are all blocked. Documentation 2001:db8::/32 is blocked too.
    if (normalized.startsWith("::")) return true;
    if (normalized.startsWith("2001:db8:")) return true;
    return !(normalized.startsWith("2") || normalized.startsWith("3"));
  }
  return true;
}

function defaultLookupAll(hostname: string): Promise<LookupAddress[]> {
  return new Promise((resolve, reject) => {
    dnsLookup(hostname, { all: true, verbatim: true }, (error, addresses) => {
      if (error) reject(error);
      else resolve((addresses ?? []) as LookupAddress[]);
    });
  });
}

/** Resolves a hostname and rejects when any answer is a blocked/private address. */
export async function resolveSafeAddresses(
  hostname: string,
  lookupAll: LookupAll = defaultLookupAll,
): Promise<LookupAddress[]> {
  const host = hostname.replace(/^\[|\]$/g, "");
  if (!host) throw new Error("Video URL is missing a hostname.");
  let addresses: LookupAddress[];
  try {
    addresses = await lookupAll(host);
  } catch {
    throw new Error("Video URL host could not be resolved.");
  }
  if (!addresses || addresses.length === 0) {
    throw new Error("Video URL host could not be resolved.");
  }
  if (addresses.some((entry) => isBlockedIpAddress(entry.address))) {
    throw new Error("Video URL host resolves to a private or blocked address.");
  }
  return addresses;
}

/** Validates a downloaded buffer as a short MP4 with a video track. */
export function validateRemoteVideoBuffer(buffer: Buffer): { durationSeconds: number } {
  if (!buffer || buffer.length === 0) {
    throw new Error("Video URL returned an empty response.");
  }
  if (buffer.length > MAX_PRODUCT_VIDEO_BYTES) {
    throw new Error("Video URL must be 15 MB or smaller.");
  }
  if (!detectVideoMime(buffer)) {
    throw new Error("Video URL must point to an MP4 video file.");
  }
  if (!hasPlayableVideoTrack(buffer)) {
    throw new Error("Video URL MP4 must contain a video track.");
  }
  const durationSeconds = parseMp4DurationSeconds(buffer);
  if (durationSeconds === null) {
    throw new Error("Could not read the video duration from the URL. Use a standard MP4 file.");
  }
  if (durationSeconds > MAX_PRODUCT_VIDEO_SECONDS) {
    throw new Error(
      `Video URL must be 5 seconds or shorter (this file is ${durationSeconds.toFixed(1)}s).`,
    );
  }
  return { durationSeconds };
}

type FetchResult = {
  status: number;
  headers: http.IncomingHttpHeaders;
  buffer: Buffer;
};

function fetchOnce(
  url: URL,
  addresses: LookupAddress[],
  timeoutMs: number,
): Promise<FetchResult> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      fn();
    };
    const client = url.protocol === "https:" ? https : http;
    const request = client.request(
      {
        protocol: url.protocol,
        hostname: url.hostname.replace(/^\[|\]$/g, ""),
        port: url.port ? Number(url.port) : undefined,
        path: `${url.pathname}${url.search}`,
        method: "GET",
        headers: {
          "User-Agent": "BazarbeeMediaValidator/1.0",
          Accept: "video/mp4,video/*;q=0.9,*/*;q=0.1",
          "Accept-Encoding": "identity",
        },
        // Pin the connection to a vetted address from resolveSafeAddresses.
        lookup: ((_hostname: string, options: { all?: boolean }, callback: any) => {
          if (options?.all) {
            callback(null, addresses);
            return;
          }
          const chosen = addresses.find((entry) => entry.family === 4) ?? addresses[0];
          if (!chosen || isBlockedIpAddress(chosen.address)) {
            callback(new Error("Video URL host resolves to a private or blocked address."));
            return;
          }
          callback(null, chosen.address, chosen.family);
        }) as never,
      },
      (response) => {
        const status = response.statusCode ?? 0;
        if (status >= 300 && status < 400) {
          response.resume();
          finish(() => resolve({ status, headers: response.headers, buffer: Buffer.alloc(0) }));
          return;
        }
        if (status !== 200) {
          response.resume();
          finish(() => reject(new Error(`Video URL could not be fetched (HTTP ${status}).`)));
          return;
        }
        const lengthHeader = response.headers["content-length"];
        const declared = Number(Array.isArray(lengthHeader) ? lengthHeader[0] : lengthHeader);
        if (Number.isFinite(declared) && declared > MAX_PRODUCT_VIDEO_BYTES) {
          response.destroy();
          request.destroy();
          finish(() => reject(new Error("Video URL must be 15 MB or smaller.")));
          return;
        }
        const chunks: Buffer[] = [];
        let total = 0;
        response.on("data", (chunk: Buffer) => {
          total += chunk.length;
          if (total > MAX_PRODUCT_VIDEO_BYTES) {
            response.destroy();
            request.destroy();
            finish(() => reject(new Error("Video URL must be 15 MB or smaller.")));
            return;
          }
          chunks.push(chunk);
        });
        response.on("end", () => {
          finish(() => resolve({ status, headers: response.headers, buffer: Buffer.concat(chunks) }));
        });
        response.on("error", (error) => finish(() => reject(error)));
      },
    );
    request.setTimeout(timeoutMs, () => {
      request.destroy(new Error("Video URL request timed out."));
    });
    request.on("error", (error) => finish(() => reject(error)));
    request.end();
  });
}

/**
 * Fetches and validates a remote MP4 video URL without allowing SSRF or unbounded reads.
 * Returns the server-verified duration; callers must store that instead of trusting client input.
 */
export async function validateProductVideoUrl(
  rawUrl: string,
  options: { timeoutMs?: number; lookupAll?: LookupAll } = {},
): Promise<{ url: string; durationSeconds: number }> {
  const trimmed = String(rawUrl ?? "").trim();
  if (!trimmed) throw new Error("Video URL is required.");
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new Error("Video URL must be a valid http(s) URL.");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("Video URL must start with http:// or https://.");
  }
  if (url.username || url.password) {
    throw new Error("Video URL must not contain embedded credentials.");
  }

  const cached = validatedCache.get(trimmed);
  if (cached && cached.expiresAt > Date.now()) {
    return { url: trimmed, durationSeconds: cached.durationSeconds };
  }

  const timeoutMs = options.timeoutMs ?? REQUEST_TIMEOUT_MS;
  const lookupAll = options.lookupAll ?? defaultLookupAll;
  // One overall deadline covers DNS + every redirect hop, not just each socket.
  const deadline = Date.now() + timeoutMs * (MAX_REDIRECTS + 1);
  let current = url;
  for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects += 1) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new Error("Video URL request timed out.");
    const addresses = await withTimeout(
      resolveSafeAddresses(current.hostname, lookupAll),
      remaining,
      "Video URL request timed out.",
    );
    const result = await fetchOnce(
      current,
      addresses,
      Math.max(1, Math.min(timeoutMs, deadline - Date.now())),
    );
    if (result.status >= 300 && result.status < 400) {
      const location = result.headers.location;
      if (!location) {
        throw new Error(`Video URL returned HTTP ${result.status} without a redirect target.`);
      }
      if (redirects === MAX_REDIRECTS) {
        throw new Error("Video URL redirected too many times.");
      }
      let next: URL;
      try {
        next = new URL(Array.isArray(location) ? location[0] : location, current);
      } catch {
        throw new Error("Video URL redirected to an invalid address.");
      }
      if (next.protocol !== "http:" && next.protocol !== "https:") {
        throw new Error("Video URL redirected to an unsupported protocol.");
      }
      if (next.username || next.password) {
        throw new Error("Video URL redirected to an address with embedded credentials.");
      }
      current = next;
      continue;
    }
    const { durationSeconds } = validateRemoteVideoBuffer(result.buffer);
    cacheSuccess(trimmed, durationSeconds);
    return { url: trimmed, durationSeconds };
  }
  throw new Error("Video URL redirected too many times.");
}
