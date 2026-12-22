#!/bin/sh
# Linux, local Docker daemon, Compose v2, OpenSSL and curl. Run from the repository root.
set -eu
. Server/tests/deployment/setup.sh
cleanup() {
  dc down -v --remove-orphans || :
  for image in api realtime optimizer; do
    docker image rm "flipplay-$image:$IMAGE_TAG" >/dev/null 2>&1 || :
  done
  rm -f "$DEPLOY_TEST_DIR/db.key" "$DEPLOY_TEST_DIR/db.crt" "$DEPLOY_TEST_DIR/root.crt" \
    "$DEPLOY_TEST_DIR/headers" "$DEPLOY_TEST_DIR/upgrade" "$DEPLOY_TEST_DIR/body"
  rmdir "$DEPLOY_TEST_DIR"
}
trap cleanup EXIT
dc build origin-a realtime optimizer
. Server/tests/deployment/verify.sh
