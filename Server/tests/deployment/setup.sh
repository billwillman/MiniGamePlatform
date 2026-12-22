#!/bin/sh
# Source from the repository root in an isolated shell. Do not inherit production settings.
set -eu
umask 077
export DEPLOY_TEST_DIR="$(mktemp -d)"
export TEST_PASSWORD="$(openssl rand -hex 24)"
export P9_DATABASE_URL="postgresql://postgres:$TEST_PASSWORD@db:5432/postgres"
export PLAYER_HOST=play.localhost ADMIN_HOST=admin.localhost GAME_HOST=games.localhost CREATOR_HOST=creator.localhost
export P9_OPERATOR_KEY="$(openssl rand -hex 32)" P27_STAFF=''
export P9_R2_ACCOUNT="$(openssl rand -hex 16)" P9_R2_BUCKET=deployment-smoke
export P9_R2_ACCESS_KEY=unused P9_R2_SECRET_KEY=unused P9_RESEND_KEY=unused P9_MAIL_FROM=smoke@example.invalid
export P9_POOL=8 P9_MAX_ACTIVE=128 P9_MAIL_PER_MINUTE=20
export IMAGE_TAG="test-$(openssl rand -hex 6)"
dc() {
  docker compose --profile optimizer --env-file /dev/null -p "flipplay-$IMAGE_TAG" \
    -f Server/deploy/compose.yaml -f Server/tests/deployment/compose.test.yaml "$@"
}
openssl req -x509 -newkey rsa:2048 -nodes -keyout "$DEPLOY_TEST_DIR/db.key" -out "$DEPLOY_TEST_DIR/db.crt" \
  -days 2 -subj /CN=db -addext subjectAltName=DNS:db
chmod 644 "$DEPLOY_TEST_DIR/db.crt"
# The official alpine image runs PostgreSQL as uid 70.
docker run --rm -v "$DEPLOY_TEST_DIR:/test" --entrypoint sh postgres:17-alpine \
  -c 'chown postgres:postgres /test/db.key && chmod 600 /test/db.key'
dc config --quiet
