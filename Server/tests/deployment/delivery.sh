#!/bin/sh
# Use a disposable Linux Docker host with the P54 staging settings only.
# This script checks an already running core. It never publishes or deletes images.
set -eu
export APP_ENV=staging
p() { sh Server/deploy/platform.sh "$@"; }
dc() { docker compose --profile optimizer --env-file Server/deploy/.env.staging -f Server/deploy/compose.staging.yaml "$@"; }
grep -qx 'STAGING_IP=192.0.2.40' Server/deploy/.env.staging
[ "${STAGING_IP:-192.0.2.40}" = 192.0.2.40 ]
sites() {
  for port in 6500 6501 6502 6503; do
    curl --max-time 10 -fsS --noproxy '*' --interface 192.0.2.42 "http://192.0.2.40:$port/readyz" | grep -q '"ready":true'
  done
  echo 'PASS four staging origins'
}
ids() {
  dc ps -q db origin realtime caddy | sort
}
sites
case "${1:-core}" in
  core)
    [ -z "$(dc ps -q --status running optimizer)" ]
    before=$(ids)
    [ "$(printf '%s\n' "$before" | wc -l)" -eq 4 ]
    if TCR_REGISTRY=127.0.0.1:5000 TCR_NAMESPACE=local TCR_PRIVATE_IP=10.0.0.1 IMAGE_SOURCE=tcr p check; then exit 1; fi
    if STAGING_IP=192.0.2.44 p start; then exit 1; fi
    if STAGING_TAG=missing-test-image IMAGE_SOURCE=offline p up optimizer; then exit 1; fi
    [ "$before" = "$(ids)" ]
    sites
    echo 'PASS wrong registry endpoint, wrong origin and missing optimizer leave the core running' ;;
  optimizer)
    before=$(ids)
    p start optimizer
    [ -n "$(dc ps -q --status running optimizer)" ]
    sites
    p stop optimizer
    [ -z "$(dc ps -q --status running optimizer)" ]
    [ "$before" = "$(ids)" ]
    sites
    echo 'PASS independent optimizer start/stop without replacing the four core containers' ;;
  archive)
    # Only small, invalid fixtures are passed to the checksum gate.
    tmp=$(mktemp -d)
    trap 'rm -f "$tmp/core.tar" "$tmp/core.tar.manifest"; rmdir "$tmp"' EXIT
    cp "$2.manifest" "$tmp/core.tar.manifest"
    printf 'truncated' > "$tmp/core.tar"
    if p load core "$tmp/core.tar"; then exit 1; fi
    if p load optimizer "$2"; then exit 1; fi
    sites
    echo 'PASS truncated archive and scope mismatch rejected' ;;
  *) exit 2 ;;
esac
