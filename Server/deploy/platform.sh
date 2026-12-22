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
  [ "$APP_ENV" = staging ] && [ "$#" -ge 2 ] && [ "$#" -le 4 ] || fail 'Use staging init SERVER_IP.'
  if [ "$#" -gt 2 ]; then
    echo 'Legacy tester IP arguments ignored. All four staging sites accept any client IP.' >&2
  fi
  [ ! -e "$config" ] || fail 'Staging settings already exist. Edit the existing file.'
  printf '%s\n' "$2" | awk -F. '
    NF != 4 || NR != 1 || $1 == 0 || $1 == 127 || $1 >= 224 { exit 1 }
    { for (i=1; i<=4; i++) if ($i !~ /^(0|[1-9][0-9]?[0-9]?)$/ || $i>255) exit 1 }
  ' || fail 'Use a public server IPv4 address, without port or CIDR.'
  default_source=build
  if [ ! -f Server/deploy/Dockerfile ]; then default_source=offline; fi
  umask 077
  db_password=$(openssl rand -hex 32)
  operator_key=$(openssl rand -hex 32)
  set -C
  printf '%s\n' 'APP_ENV=staging' "STAGING_IP=$2" \
    "STAGING_DB_PASSWORD=$db_password" "STAGING_OPERATOR_KEY=$operator_key" 'STAGING_TAG=local' \
    "IMAGE_SOURCE=$default_source" 'TCR_REGISTRY=' 'TCR_NAMESPACE=' 'TCR_PRIVATE_IP=' > "$config"
  echo "Created $config"
  exit 0
fi

if [ "$action" = kit ]; then
  dest=${2:?Specify the output .tar.gz path}
  [ ! -e "$dest" ] || fail 'Runtime kit already exists.'
  tar -czf "$dest" Server/deploy/platform.sh Server/deploy/images.sh \
    Server/deploy/compose.yaml Server/deploy/compose.staging.yaml \
    Server/deploy/Caddyfile Server/deploy/Caddyfile.staging \
    Server/deploy/compose.env.example Server/deploy/staging.env.example \
    Server/deploy/worker/seccomp.json Server/deploy/worker/LICENSE Server/deploy/worker/NOTICE.md
  exit 0
fi
if [ -f "$config" ]; then
  if grep -q '^APP_ENV=' "$config"; then
    grep -qx "APP_ENV=$APP_ENV" "$config" || fail 'APP_ENV conflicts with the selected environment file.'
  fi
else
  case "$action" in
    build|push|save) ;; # CI supplies just public build coordinates.
    *) fail "Missing $config" ;;
  esac
fi
compose() {
  docker compose --env-file "$config" -f "$manifest" "$@"
}
scope=${2:-core}
case "$action" in
  ps) compose --profile optimizer ps -a; exit ;;
  logs) shift; compose --profile optimizer logs --tail=80 "$@"; exit ;;
  stop)
    case "${2:-all}" in
      all) compose --profile optimizer stop ;;
      optimizer) compose --profile optimizer stop optimizer ;;
      *) fail 'Use stop for the entire deployment or stop optimizer.' ;;
    esac
    exit ;;
esac
. ./Server/deploy/images.sh
if [ "$APP_ENV" = staging ]; then
  # A checked-out bind mount can still point at the old file after a git pull.
  # Update the service label so Compose recreates Caddy when its config changes.
  revision=$(cksum Server/deploy/Caddyfile.staging)
  export STAGING_GATEWAY_REVISION="${revision%% *}"
fi
release_settings
case "$action" in
  gateway)
    [ "$APP_ENV" = staging ] || fail 'The gateway action is for staging only.'
    # Apply a staging gateway update without touching the running apps or the database.
    compose up -d --no-deps --no-build --pull never --wait --wait-timeout 60 caddy ;;
  check)
    if [ "$source_mode" = tcr ]; then registry_check pull; fi
    if [ "$source_mode" = build ] && [ ! -f Server/deploy/Dockerfile ]; then fail 'Set IMAGE_SOURCE=tcr or offline in the runtime kit.'; fi
    echo "Validated $APP_ENV / $tag / $source_mode" ;;
  build) build_images ;;
  push|pull) registry_images "$action" ;;
  save|load)
    file=${3:?Specify core or optimizer followed by the archive path}
    case "$file" in
      -*) fail 'Specify a filesystem path.' ;;
      *.tar|*.tar.gz) ;;
      *) fail 'Use .tar or .tar.gz.' ;;
    esac
    if [ "$action" = save ]; then save_images "$file"; else load_images "$file"; fi ;;
  up|start)
    if [ "$action" = up ]; then
      case "$source_mode" in
        build) build_images ;;
        tcr) registry_images pull ;;
        offline) verify_images ;;
      esac
    else
      verify_images
    fi
    if [ "$scope" = optimizer ]; then
      running=$(compose ps --status running --services)
      for required in caddy "$api"; do
        printf '%s\n' "$running" | grep -qx "$required" || fail 'Start the core services first.'
      done
      compose --profile optimizer up -d --no-deps --no-build --pull never --wait --wait-timeout 240 optimizer
    else
      # An explicit list also keeps COMPOSE_PROFILES from enabling the worker.
      compose up -d --no-build --pull never --wait --wait-timeout 240 $services
    fi ;;
  *) fail 'Use init, check, kit, build, push, pull, save, load, up, start, gateway, ps, logs or stop.' ;;
esac
