#!/bin/sh
# Invoked only from smoke.sh, against its random test project.
case "$IMAGE_TAG" in test-????????????) ;; *) exit 2 ;; esac
dc up -d --no-build --pull never --wait --wait-timeout 240 db migrate origin-a origin-b realtime caddy
[ -z "$(dc ps -q optimizer)" ]
before=$(dc ps -q origin-a origin-b realtime caddy | sort)
dc up -d --no-deps --no-build --pull never --wait --wait-timeout 240 optimizer
[ "$before" = "$(dc ps -q origin-a origin-b realtime caddy | sort)" ]
echo 'Core started before optimizer and retained its containers'
dc ps -a
[ "$(dc exec -T db psql -U postgres -Atc 'SELECT count(*) FROM platform_migrations')" = 26 ]
dc run --rm -T --no-deps migrate </dev/null
[ "$(dc exec -T db psql -U postgres -Atc 'SELECT count(*) FROM platform_migrations')" = 26 ]
echo '26 migrations, repeat migration OK'
dc exec -T optimizer node -e 'if (!process.getuid() || process.env.P9_OPERATOR_KEY || process.env.P9_RESEND_KEY) process.exit(1)'
dc exec -T origin-a node -e 'if (!process.getuid() || process.env.PLAYWRIGHT_BROWSERS_PATH) process.exit(1)'
address="$(dc port caddy 443)"
case "$address" in 127.0.0.1:*) ;; *) exit 2 ;; esac
docker cp "$(dc ps -q caddy):/data/caddy/pki/authorities/local/root.crt" "$DEPLOY_TEST_DIR/root.crt"
get() {
  curl --noproxy '*' -fsS --connect-to "::$address" --cacert "$DEPLOY_TEST_DIR/root.crt" \
    --max-time 12 --retry 5 --retry-delay 2 "$@"
}
check_pair() {
  site="$1"
  : > "$DEPLOY_TEST_DIR/headers"
  for n in 1 2 3 4; do
    get -D - "https://$site/readyz" >> "$DEPLOY_TEST_DIR/headers"
  done
  for node in origin-a origin-b; do
    grep -qi "x-flipplay-instance: $node" "$DEPLOY_TEST_DIR/headers"
  done
  echo "$site ready on both origins"
}
for site in "$PLAYER_HOST" "$ADMIN_HOST" "$GAME_HOST" "$CREATOR_HOST"; do
  check_pair "$site"
done
# Read each response fully so an early grep match cannot hide a failed transfer.
check_page() {
  get -o "$DEPLOY_TEST_DIR/body" "$1"
  grep -Fq "$2" "$DEPLOY_TEST_DIR/body"
}
check_page "https://$PLAYER_HOST/" '即刻开玩'
check_page "https://$ADMIN_HOST/" '发行工作台'
check_page "https://$CREATOR_HOST/" '创作者中心'
check_page "https://$GAME_HOST/healthz" '"alive":true'
for shard in 0 1; do
  # Only exercise the upgrade. No ticket is redeemed, so the server closes the idle socket.
  curl --noproxy '*' --http1.1 --silent --connect-to "::$address" --cacert "$DEPLOY_TEST_DIR/root.crt" \
    --max-time 4 -D "$DEPLOY_TEST_DIR/upgrade" -o /dev/null -H 'Connection: Upgrade' \
    -H 'Upgrade: websocket' -H "Origin: https://$PLAYER_HOST" -H 'Sec-WebSocket-Version: 13' \
    -H "Sec-WebSocket-Key: $(openssl rand -base64 16)" \
    "https://$PLAYER_HOST/api/v1/player/rooms/realtime?shard=$shard" || :
  grep -q '^HTTP/1.1 101 ' "$DEPLOY_TEST_DIR/upgrade"
  echo "WSS shard $shard OK"
done
dc stop origin-a
sleep 12
for site in "$PLAYER_HOST" "$ADMIN_HOST" "$GAME_HOST" "$CREATOR_HOST"; do
  get -D "$DEPLOY_TEST_DIR/headers" -o /dev/null "https://$site/readyz"
  grep -qi 'x-flipplay-instance: origin-b' "$DEPLOY_TEST_DIR/headers"
done
echo 'Four sites served by origin-b during origin-a outage'
dc up -d --no-build --wait --wait-timeout 180 --no-deps origin-a
sleep 6
check_pair "$PLAYER_HOST"
echo 'Deployment smoke passed'
