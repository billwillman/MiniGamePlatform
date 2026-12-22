#!/bin/sh
# Run from the repository root. The selected manifest pins the same mode in each container.
set -eu
fail() {
  printf '%s\n' "$1" >&2
  exit 2
}
action=${1:-up}
case "${APP_ENV:-}" in
  development)
    case "$action" in
      up) exec pnpm run p50 ;;
      build) exec pnpm run build:p50 ;;
      start) exec pnpm run start:p50 ;;
      *) fail 'Development supports up, build and start.' ;;
    esac ;;
  staging)
    manifest=Server/deploy/compose.staging.yaml
    config=Server/deploy/.env.staging
    api=origin ;;
  production)
    manifest=Server/deploy/compose.yaml
    config=Server/deploy/.env
    api=origin-a ;;
  *) fail 'Set APP_ENV to development, staging or production.' ;;
esac
if [ "$action" = init ]; then
  [ "$APP_ENV" = staging ] && [ "$#" = 4 ] || fail 'Use staging init SERVER_IP TESTER_IP ADMIN_IP.'
  [ ! -e "$config" ] || fail 'Staging settings already exist. Edit the existing file.'
  for address in "$2" "$3" "$4"; do
    printf '%s\n' "$address" | awk -F. '
      NF != 4 || NR != 1 || $1 == 0 || $1 == 127 || $1 >= 224 { exit 1 }
      { for (i=1; i<=4; i++) if ($i !~ /^(0|[1-9][0-9]?[0-9]?)$/ || $i>255) exit 1 }
    ' || fail 'Use individual IPv4 addresses, without ports or CIDR.'
  done
  umask 077
  db_password=$(openssl rand -hex 32)
  operator_key=$(openssl rand -hex 32)
  set -C
  printf '%s\n' 'APP_ENV=staging' "STAGING_IP=$2" "STAGING_CLIENT_IP=$3" "STAGING_ADMIN_IP=$4" \
    "STAGING_DB_PASSWORD=$db_password" "STAGING_OPERATOR_KEY=$operator_key" 'STAGING_TAG=local' > "$config"
  echo "Created $config"
  exit 0
fi
[ -f "$config" ] || fail "Missing $config"
if grep -q '^APP_ENV=' "$config"; then
  grep -qx "APP_ENV=$APP_ENV" "$config" || fail 'APP_ENV conflicts with the selected environment file.'
fi
compose() {
  docker compose --env-file "$config" -f "$manifest" "$@"
}
case "$action" in
  check) compose config --quiet ;;
  build|up)
    compose config --quiet
    compose build "$api"
    compose build realtime optimizer
    if [ "$action" = up ]; then
      compose up -d --no-build --wait --wait-timeout 240
    fi ;;
  start) compose up -d --no-build --wait --wait-timeout 240 ;;
  ps) compose ps -a ;;
  logs) shift; compose logs --tail=80 "$@" ;;
  stop) compose stop ;;
  *) fail 'Use init, check, build, start, up, ps, logs or stop.' ;;
esac
