#!/bin/sh
# Prints the image tags and labels for the Docker Publish workflow (GitHub Actions output format), without any
# network call. Usage: sh scripts/image-tags.sh "<image name suffix, e.g. -backend>" >> "$GITHUB_OUTPUT"
# Tags: :latest on the default branch, and :sha-<full commit> always (same as docker/metadata-action gave).
set -eu
image="ghcr.io/$(printf '%s' "$GITHUB_REPOSITORY" | tr '[:upper:]' '[:lower:]')${1:-}"
echo 'tags<<EOF'
if [ "$GITHUB_REF" = "refs/heads/${DEFAULT_BRANCH:-main}" ]; then echo "$image:latest"; fi
echo "$image:sha-$GITHUB_SHA"
echo 'EOF'
echo 'labels<<EOF'
echo "org.opencontainers.image.source=$GITHUB_SERVER_URL/$GITHUB_REPOSITORY"
echo "org.opencontainers.image.revision=$GITHUB_SHA"
echo 'EOF'
