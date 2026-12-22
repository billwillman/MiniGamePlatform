# Sourced by platform.sh. Public release coordinates only. Never source a dotenv file.
release_settings() {
  if [ -f "$config" ]; then
    compose config --quiet
    public=$(compose config --environment | awk -F= '
      $1 ~ /^(IMAGE_SOURCE|STAGING_TAG|IMAGE_TAG|STAGING_IP|PLAYER_HOST|GAME_HOST|TCR_REGISTRY|TCR_NAMESPACE|TCR_PRIVATE_IP)$/ { print }')
    STAGING_TAG=$(setting STAGING_TAG)
    IMAGE_TAG=$(setting IMAGE_TAG)
    STAGING_IP=$(setting STAGING_IP)
    PLAYER_HOST=$(setting PLAYER_HOST)
    GAME_HOST=$(setting GAME_HOST)
    IMAGE_SOURCE=$(setting IMAGE_SOURCE)
    TCR_REGISTRY=$(setting TCR_REGISTRY)
    TCR_NAMESPACE=$(setting TCR_NAMESPACE)
    TCR_PRIVATE_IP=$(setting TCR_PRIVATE_IP)
  fi
  if [ "$APP_ENV" = staging ]; then
    prefix=flipplay-ip
    tag=${STAGING_TAG:-local}
    target="staging|${STAGING_IP:?set STAGING_IP}||"
    services="db migrate origin realtime caddy"
    components="api realtime caddy db"
  else
    prefix=flipplay
    tag=${IMAGE_TAG:-local}
    target="production||https://${PLAYER_HOST:?set PLAYER_HOST}|https://${GAME_HOST:?set GAME_HOST}"
    services="migrate origin-a origin-b realtime caddy"
    components="api realtime caddy"
  fi
  case "$tag" in
    .*|-*|*[!a-zA-Z0-9_.-]*) fail 'Invalid release tag.' ;;
  esac
  [ "${#tag}" -le 128 ] || fail 'Invalid release tag length.'
  case "$scope" in
    optimizer) components=optimizer ;;
    core) ;;
    *) fail 'Choose core or optimizer.' ;;
  esac
  export PLATFORM_CADDY_IMAGE="$prefix-caddy:$tag"
  export PLATFORM_DB_IMAGE="$prefix-db:$tag"
  source_mode=${IMAGE_SOURCE:-build}
  case "$source_mode" in
    build|tcr|offline) ;;
    *) fail 'IMAGE_SOURCE must be build, tcr or offline.' ;;
  esac
}

setting() {
  printf '%s\n' "$public" | awk -F= -v key="$1" '$1 == key { print substr($0,length(key)+2); exit }'
}

# Keep the public origins of a prebuilt release tied to the destination before migration.
verify_images() {
  for part in $components; do
    ref="$prefix-$part:$tag"
    details=$(docker image inspect --format '{{.Os}}/{{.Architecture}} {{if .Config.Labels}}{{index .Config.Labels "io.flipplay.target"}}{{end}}' "$ref") ||
      fail "Missing $ref. Build, pull or load this release first."
    case "$details" in
      'linux/amd64 '*) ;;
      *) fail "Expected linux/amd64 for $ref." ;;
    esac
    case "$part" in
      api|realtime|optimizer)
        [ "$details" = "linux/amd64 $target" ] || fail "Wrong environment or public origins on $ref. Check the release tag." ;;
    esac
  done
}

build_images() {
  [ -f Server/deploy/Dockerfile ] || fail 'The runtime kit has no sources. Use IMAGE_SOURCE=tcr or offline.'
  export RELEASE_PREFIX="$prefix" RELEASE_TAG="$tag"
  if [ "$APP_ENV" = staging ]; then
    export STAGING_IP VITE_PLAYER_ORIGIN='' VITE_GAME_ORIGIN=''
  else
    export STAGING_IP='' VITE_PLAYER_ORIGIN="https://$PLAYER_HOST" VITE_GAME_ORIGIN="https://$GAME_HOST"
  fi
  docker buildx bake --file Server/deploy/docker-bake.hcl --load "$scope"
  for part in $components; do
    case "$part" in
      db) base=postgres:17-alpine ;;
      caddy) base=caddy:2.10.2-alpine ;;
      *) continue ;;
    esac
    if [ "$(docker image inspect --format '{{.Os}}/{{.Architecture}}' "$base" 2>/dev/null || :)" != linux/amd64 ]; then
      docker pull --platform linux/amd64 "$base"
    fi
    docker tag "$base" "$prefix-$part:$tag"
  done
  verify_images
}

registry_check() {
  registry=${TCR_REGISTRY:-}
  namespace=${TCR_NAMESPACE:-}
  case "$registry" in
    ''|[-.:]*|*[!a-z0-9.:-]*) fail 'Set TCR_REGISTRY to the registry host, without scheme or path.' ;;
  esac
  case "$registry" in
    *.*|localhost:*) ;;
    *) fail 'Use a fully qualified registry hostname.' ;;
  esac
  case "$namespace" in
    ''|[-._]*|*[!a-z0-9_.-]*) fail 'Set TCR_NAMESPACE to one repository namespace.' ;;
  esac
  if [ "$1" = pull ]; then
    address=${TCR_PRIVATE_IP:-}
    case "$address" in
      ''|*[!0-9.]*) fail 'TCR_PRIVATE_IP must be the TCR VPC endpoint IPv4.' ;;
    esac
    # Require a VPC address. Loopback is reserved for a local registry rehearsal.
    printf '%s\n' "$address" | awk -F. '
      NF != 4 {exit 1}
      {for (i=1;i<=4;i++) if ($i !~ /^(0|[1-9][0-9]?[0-9]?)$/ || $i>255) exit 1}
      $1 != 10 && $1 != 127 && !($1==172 && $2>=16 && $2<=31) && !($1==192 && $2==168) {exit 1}
    ' || fail 'Expected a private TCR endpoint address.'
    resolved=$(getent hosts "${registry%%:*}") || fail 'Cannot resolve the TCR VPC endpoint.'
    printf '%s\n' "$resolved" | awk -v ip="$address" '$1 != ip {exit 1} END {if (!NR) exit 1}' ||
      fail 'TCR DNS does not match TCR_PRIVATE_IP. Check the VPC link and private DNS.'
  fi
}

registry_images() {
  registry_check "$1"
  if [ "$1" = push ]; then verify_images; fi
  for part in $components; do
    ref="$prefix-$part:$tag"
    remote="$registry/$namespace/$ref"
    if [ "$1" = push ]; then
      docker tag "$ref" "$remote"
      docker push "$remote"
    else
      docker pull --platform linux/amd64 "$remote"
    fi
  done
  if [ "$1" = pull ]; then
    for part in $components; do
      ref="$prefix-$part:$tag"
      docker tag "$registry/$namespace/$ref" "$ref"
    done
    verify_images
  fi
}

image_manifest() {
  printf 'flipplay-v1 %s %s %s\n' "$scope" "$tag" "$target"
  for part in $components; do
    ref="$prefix-$part:$tag"
    id=$(docker image inspect -f '{{.Id}}' "$ref") || return 1
    printf '%s %s\n' "$ref" "$id"
  done
}

save_images() (
  verify_images
  file=$1
  [ ! -e "$file" ] && [ ! -e "$file.manifest" ] || fail 'Output exists. Choose a new archive name.'
  tmp=$(mktemp -d "$file.tmp.XXXXXX")
  trap 'rm -f "$tmp/images.tar" "$tmp/images.gz" "$tmp/manifest"; rmdir "$tmp"' EXIT
  set --
  for part in $components; do set -- "$@" "$prefix-$part:$tag"; done
  docker image save -o "$tmp/images.tar" "$@"
  case "$file" in
    *.tar.gz) gzip -1 -c "$tmp/images.tar" > "$tmp/images.gz"; output="$tmp/images.gz" ;;
    *) output="$tmp/images.tar" ;;
  esac
  sum=$(sha256sum "$output")
  { image_manifest; printf '%s\n' "${sum%% *}"; } > "$tmp/manifest"
  mv "$output" "$file"
  mv "$tmp/manifest" "$file.manifest"
  echo "Saved $file and $file.manifest. Transfer both via a trusted channel."
)

load_images() {
  file=$1
  [ -f "$file" ] && [ -f "$file.manifest" ] || fail 'Provide the image archive and matching .manifest.'
  [ "$(head -n 1 "$file.manifest")" = "flipplay-v1 $scope $tag $target" ] ||
    fail 'Archive environment, tag, public origins or scope mismatch.'
  sum=$(sha256sum "$file")
  [ "$(tail -n 1 "$file.manifest")" = "${sum%% *}" ] || fail 'Invalid archive checksum.'
  docker image load -i "$file"
  verify_images
  expected=$(image_manifest)
  [ "$(sed '$d' "$file.manifest")" = "$expected" ] || fail 'Imported image IDs do not match the release.'
}
