#!/usr/bin/env bash
# Build and publish the COD-only production image set, then write a digest manifest.
#
# Required:
#   REGISTRY   e.g. ghcr.io/rahulsonioneoeight/bazarbee
#   TAG        e.g. bazarbee-prod-candidate-20261122
#
# Optional:
#   PLATFORM   default linux/amd64
#   MANIFEST   output path (default: release-manifest-<TAG>.yaml in the repo root)
#   FLUTTER_ARTIFACT  path to the approved Flutter Web artifact; hashed when supplied
#   PROD_POSTGRES_IMAGE, PROD_REDIS_IMAGE, PROD_NATS_IMAGE, PROD_NGINX_IMAGE,
#   PROD_CLOUDFLARED_IMAGE  base image digests recorded in the manifest
#
# This script does not deploy anything. It fails unless REGISTRY and TAG are set.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
REGISTRY="${REGISTRY:-}"
TAG="${TAG:-}"
PLATFORM="${PLATFORM:-linux/amd64}"
MANIFEST="${MANIFEST:-$ROOT/release-manifest-${TAG:-unset}.yaml}"

if [ -z "$REGISTRY" ] || [ -z "$TAG" ]; then
  cat >&2 <<'EOF'
REGISTRY and TAG are required.

Example:
  REGISTRY=ghcr.io/your-org/bazarbee \
  TAG=bazarbee-prod-candidate-20261122 \
  ./services/hosted/scripts/build-production-release.sh

Log in to the registry first with `docker login`.
EOF
  exit 2
fi

if ! docker buildx version >/dev/null 2>&1; then
  echo "docker buildx is required." >&2
  exit 3
fi

if ! docker info >/dev/null 2>&1; then
  echo "Docker daemon is not reachable." >&2
  exit 4
fi

image_ref() { printf '%s/%s:%s' "$REGISTRY" "$1" "$TAG"; }

build() {
  local name="$1" context="$2" dockerfile="$3"
  shift 3
  local ref
  ref="$(image_ref "$name")"
  echo "==> building $ref"
  docker buildx build \
    --platform "$PLATFORM" \
    --file "$dockerfile" \
    --tag "$ref" \
    --push \
    "$@" \
    "$context" >&2
  local digest
  digest="$(docker buildx imagetools inspect "$ref" --format '{{json .Manifest.Digest}}' | tr -d '"')"
  if [ -z "$digest" ]; then
    echo "No registry digest returned for $ref" >&2
    exit 5
  fi
  printf '%s' "$digest"
}

BACKEND_DIGEST="$(build medusa \
  "$ROOT/services/backend" \
  "$ROOT/services/backend/Dockerfile" \
  --build-arg BUILDKART_ENVIRONMENT=production \
  --build-arg PAYMENT_ADAPTER_MODE=cod \
  --build-arg ALLOW_COD_ONLY_PRODUCTION=true \
  --build-arg MERCUR_BACKEND_URL=https://api.gobazarbee.com)"

EXPERIENCE_DIGEST="$(build experience-api \
  "$ROOT/services/experience-api" \
  "$ROOT/services/experience-api/Dockerfile")"

WEB_DIGEST="$(build web \
  "$ROOT/apps/web" \
  "$ROOT/apps/web/Dockerfile")"

WORKSPACE_DIGEST="$(build workspace \
  "$ROOT/services/workspace" \
  "$ROOT/services/workspace/Dockerfile")"

CMS_DIGEST="$(build cms \
  "$ROOT/services/cms" \
  "$ROOT/services/cms/Dockerfile")"

TRYTON_DIGEST="$(build tryton \
  "$ROOT/services/tryton" \
  "$ROOT/services/tryton/Dockerfile")"

FLUTTER_SHA=""
if [ -n "${FLUTTER_ARTIFACT:-}" ]; then
  if [ ! -d "$FLUTTER_ARTIFACT" ]; then
    echo "FLUTTER_ARTIFACT is not a directory: $FLUTTER_ARTIFACT" >&2
    exit 6
  fi
  FLUTTER_SHA="$(cd "$FLUTTER_ARTIFACT" && find . -type f -print0 | sort -z | xargs -0 sha256sum | sha256sum | awk '{print $1}')"
fi

cat > "$MANIFEST" <<EOF
tag: $TAG
registry: $REGISTRY
platform: $PLATFORM
commit: $(git -C "$ROOT" rev-parse HEAD)
created_at: $(date -u +%Y-%m-%dT%H:%M:%SZ)
images:
  medusa: "$REGISTRY/medusa@$BACKEND_DIGEST"
  experience-api: "$REGISTRY/experience-api@$EXPERIENCE_DIGEST"
  web: "$REGISTRY/web@$WEB_DIGEST"
  workspace: "$REGISTRY/workspace@$WORKSPACE_DIGEST"
  cms: "$REGISTRY/cms@$CMS_DIGEST"
  tryton: "$REGISTRY/tryton@$TRYTON_DIGEST"
base_images:
  postgres: "${PROD_POSTGRES_IMAGE:-}"
  redis: "${PROD_REDIS_IMAGE:-}"
  nats: "${PROD_NATS_IMAGE:-}"
  nginx: "${PROD_NGINX_IMAGE:-}"
  cloudflared: "${PROD_CLOUDFLARED_IMAGE:-}"
flutter_sha256: "${FLUTTER_SHA}"
payment_mode: cod
cod_only: true
EOF

echo
echo "Manifest written: $MANIFEST"
cat "$MANIFEST"
