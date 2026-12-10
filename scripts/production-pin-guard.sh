#!/usr/bin/env bash
# Production pin guard.
#
# The production stack is deployed by pinning an image tag in
# /opt/bazarbee-production/.env. Tags are "<commit>-<label>". Two sessions
# deploying at once can pin an image built from an older commit and silently
# roll back the other session's work. That happened on 2026-12-07: a storefront
# fix was overwritten for about 75 seconds by a build from its parent commit.
#
# Run this before changing a PROD_*_IMAGE pin. It refuses when the tag's commit
# is not on the branch, and warns when it is behind the branch head.

set -euo pipefail

tag="${1:?usage: production-pin-guard.sh <image:tag> [branch]}"
branch="${2:-feat/product-media-upload}"
repo="${BUILDKART_REPO:-/opt/buildkart}"

image="${tag%%:*}"
sha="${tag##*:}"
sha="${sha%%-*}"

if [ "$image" = "$tag" ] || [ -z "$sha" ]; then
  echo "REFUSE: tag must look like name:<commit>-<label>, got '$tag'" >&2
  exit 2
fi
case "$sha" in
  [0-9a-f][0-9a-f][0-9a-f][0-9a-f]*) ;;
  *)
    echo "REFUSE: '$sha' is not a hex commit" >&2
    exit 2
    ;;
esac

cd "$repo"
git fetch -q origin "$branch"
head="$(git rev-parse FETCH_HEAD)"

if ! git cat-file -e "${sha}^{commit}" 2>/dev/null; then
  echo "REFUSE: commit $sha is not in $repo (fetch the branch first)" >&2
  exit 2
fi
# Tags carry the short hash; compare full hashes or every tag looks "behind".
sha="$(git rev-parse "${sha}^{commit}")"
if ! git merge-base --is-ancestor "$sha" "$head"; then
  echo "REFUSE: $tag is not on $branch ($head); deploying it would drop newer commits" >&2
  exit 3
fi
if [ "$sha" != "$head" ]; then
  behind="$(git rev-list --count "$sha..$head")"
  echo "WARNING: $tag is $behind commit(s) behind $branch ($head)" >&2
fi
echo "OK: $tag is on $branch ($head)"
