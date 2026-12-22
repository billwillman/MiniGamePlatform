#!/bin/sh
# Run from the deployment root. Also works with earlier IP staging kits.
set -eu
umask 077
fail() { printf '%s\n' "$1" >&2; exit 1; }
file=Server/deploy/.env.staging
manifest=Server/deploy/compose.staging.yaml
[ -f "$file" ] && [ ! -L "$file" ] && [ -f "$manifest" ] ||
  fail '请在内测部署根目录运行，找不到内测配置。'
[ "${APP_ENV:-staging}" = staging ] && grep -qx 'APP_ENV=staging' "$file" ||
  fail '只支持 staging 内测。'
[ -z "${STAGING_ADMIN_IP+x}" ] || fail '请先取消环境变量 STAGING_ADMIN_IP，避免覆盖文件设置。'
[ "$#" = 1 ] || fail '用法：sh Server/deploy/admin-ip.sh 管理员出口IPv4'
valid_ip() {
  case "$1" in ''|*[!0-9.]*) return 1 ;; esac
  printf '%s\n' "$1" | awk -F. '
    NF != 4 || $1 == 0 || $1 == 127 || $1 >= 224 { exit 1 }
    { for (i=1; i<=4; i++) if ($i !~ /^(0|[1-9][0-9]?[0-9]?)$/ || $i > 255) exit 1 }'
}
ip=$1
valid_ip "$ip" || fail '请输入单个有效的出口 IPv4，不能填端口或网段。'
old=$(sed -n 's/^STAGING_ADMIN_IP=//p' "$file")
valid_ip "$old" || fail '原管理员 IP 未配置或重复，未修改。'
tag=$(sed -n 's/^STAGING_TAG=//p' "$file")
export PLATFORM_CADDY_IMAGE="flipplay-ip-caddy:${tag:-local}"
compose() { docker compose --env-file "$file" -f "$manifest" "$@"; }
compose config --quiet
current=$(compose ps -q caddy)
[ -n "$current" ] || fail '内测网关未运行。请先检查部署状态。'
# Reuse the exact image already installed, even with an offline or TCR release.
PLATFORM_CADDY_IMAGE=$(docker inspect --format '{{.Config.Image}}' "$current")
[ -n "$PLATFORM_CADDY_IMAGE" ] || fail '无法确认当前网关镜像。'
printf '内测后台 6501 的管理员出口 IP 将从 %s 改为 %s。\n' "$old" "$ip"
printf '原地址将失去后台访问权限，四站网关会短暂重启。确认这是你的出口 IP？[y/N] '
read -r answer
case "$answer" in y|Y) ;; *) fail '已取消，未修改。' ;; esac

work=$(mktemp -d "$file.update.XXXXXX")
cleanup() { rm -f "$work/original" "$work/new"; rmdir "$work"; }
trap cleanup EXIT
cp -p "$file" "$work/original"
[ "$(sed -n 's/^STAGING_ADMIN_IP=//p' "$work/original")" = "$old" ] ||
  fail '配置已变化，请重新核对。'
cp -p "$work/original" "$work/new"
sed "s/^STAGING_ADMIN_IP=.*/STAGING_ADMIN_IP=$ip/" "$work/original" > "$work/new"
chmod 600 "$work/new"
apply_gateway() {
  docker compose --env-file "$1" -f "$manifest" up -d --no-deps --no-build --pull never \
    --force-recreate --wait --wait-timeout 45 caddy &&
  docker compose --env-file "$1" -f "$manifest" exec -T caddy caddy validate --config /etc/caddy/Caddyfile
}
cmp -s "$file" "$work/original" || fail '配置已变化，请重试。'
if apply_gateway "$work/new" && cmp -s "$file" "$work/original" && mv -f "$work/new" "$file"; then
  printf '更新成功。请在管理员浏览器刷新 http://%s:6501/\n' "$(sed -n 's/^STAGING_IP=//p' "$file")"
else
  apply_gateway "$file" || fail '更新失败，网关恢复失败，请检查 Caddy 日志。'
  fail '更新失败，已按原配置恢复网关。'
fi
