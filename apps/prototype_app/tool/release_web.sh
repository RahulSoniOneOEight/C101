#!/usr/bin/env bash
#
# Build a release Flutter web bundle with an auditable manifest.
#
# Usage (from anywhere):
#   apps/prototype_app/tool/release_web.sh --environment staging
#   apps/prototype_app/tool/release_web.sh --environment production
#
# Production refuses to build from a dirty worktree. Use a clean release
# worktree (git worktree add ...) and tag the commit you are shipping.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
ROOT_DIR="$(git -C "$APP_DIR" rev-parse --show-toplevel)"

ENVIRONMENT="staging"
API_BASE=""
BUILD_ID=""
ALLOW_DIRTY=0
OUTPUT=""

usage() {
  cat <<'EOF'
Build a release Flutter web bundle.

Options:
  --environment staging|production  Target (default: staging)
  --api-base URL                    Experience API base URL
  --build-id ID                     Build identifier (default: git short SHA)
  --allow-dirty                     Permit uncommitted files (staging only)
  --output FILE                     Output tar.gz path
  -h, --help                        Show this help
EOF
}

while [ $# -gt 0 ]; do
  case "$1" in
    --environment) ENVIRONMENT="${2:?missing value for --environment}"; shift 2 ;;
    --api-base) API_BASE="${2:?missing value for --api-base}"; shift 2 ;;
    --build-id) BUILD_ID="${2:?missing value for --build-id}"; shift 2 ;;
    --allow-dirty) ALLOW_DIRTY=1; shift ;;
    --output) OUTPUT="${2:?missing value for --output}"; shift 2 ;;
    -h|--help) usage; exit 0 ;;
    *) echo "error: unknown argument: $1" >&2; usage >&2; exit 2 ;;
  esac
done

case "$ENVIRONMENT" in
  staging)
    : "${API_BASE:=https://api-staging.pinakaplay.cloud}"
    ;;
  production)
    : "${API_BASE:=https://api.gobazarbee.com}"
    ;;
  *)
    echo "error: --environment must be staging or production" >&2
    exit 2
    ;;
esac

if [ "$ENVIRONMENT" = "production" ] && [ "$ALLOW_DIRTY" -eq 1 ]; then
  echo "error: --allow-dirty is not permitted for production" >&2
  exit 2
fi

if [ "$ENVIRONMENT" = "production" ] \
  && [ -n "$(git -C "$ROOT_DIR" status --porcelain)" ]; then
  echo "error: production builds require a clean git worktree" >&2
  git -C "$ROOT_DIR" status --short >&2
  echo "hint: build from a clean release worktree, not a dirty one" >&2
  exit 1
fi

COMMIT="$(git -C "$ROOT_DIR" rev-parse HEAD)"
if [ -z "$BUILD_ID" ]; then
  BUILD_ID="$(git -C "$ROOT_DIR" rev-parse --short HEAD)"
fi
BUILT_AT="$(date -u +%Y-%m-%dT%H:%M:%SZ)"

cd "$APP_DIR"
echo "environment : $ENVIRONMENT"
echo "commit      : $COMMIT"
echo "build id    : $BUILD_ID"
echo "api base    : $API_BASE"

flutter pub get
flutter build web --release \
  --dart-define=BUILDKART_ENVIRONMENT="$ENVIRONMENT" \
  --dart-define=EXPERIENCE_API_BASE_URL="$API_BASE" \
  --dart-define=MEDUSA_BASE_URL="$API_BASE" \
  --dart-define=BUILD_ID="$BUILD_ID"

WEB_DIR="$APP_DIR/build/web"
MAIN_JS="$WEB_DIR/main.dart.js"
test -f "$MAIN_JS" || {
  echo "error: $MAIN_JS was not produced" >&2
  exit 1
}

hash_file() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | cut -d' ' -f1
  else
    shasum -a 256 "$1" | cut -d' ' -f1
  fi
}

MAIN_SHA="$(hash_file "$MAIN_JS")"
MAIN_BYTES="$(wc -c < "$MAIN_JS" | tr -d ' ')"

cat > "$WEB_DIR/version.json" <<JSON
{
  "environment": "$ENVIRONMENT",
  "build_id": "$BUILD_ID",
  "commit": "$COMMIT",
  "built_at": "$BUILT_AT",
  "experience_api_base_url": "$API_BASE",
  "main_js_sha256": "$MAIN_SHA",
  "main_js_bytes": $MAIN_BYTES
}
JSON

if [ -z "$OUTPUT" ]; then
  OUTPUT="$APP_DIR/build/bazarbee-web-$ENVIRONMENT-$BUILD_ID.tar.gz"
else
  case "$OUTPUT" in
    /*|[A-Za-z]:*) ;;
    *) OUTPUT="$APP_DIR/$OUTPUT" ;;
  esac
fi

OUT_DIR="$(dirname "$OUTPUT")"
OUT_NAME="$(basename "$OUTPUT")"
mkdir -p "$OUT_DIR"
(cd "$WEB_DIR" && tar -czf "$OUT_DIR/$OUT_NAME" .)

echo
echo "manifest    : $WEB_DIR/version.json"
cat "$WEB_DIR/version.json"
echo
echo "bundle      : $OUTPUT"
echo "bundle sha  : $(hash_file "$OUTPUT")"
echo "bundle size : $(wc -c < "$OUTPUT" | tr -d ' ') bytes"
