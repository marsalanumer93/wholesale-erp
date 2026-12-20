#!/usr/bin/env bash
# Runs once when the Codespace is created: install, configure, build, migrate and load demo data.
set -euo pipefail
cd "$(dirname "$0")/.."

echo "==> Installing dependencies"
npm ci

echo "==> Writing apps/api/.env (demo settings for this Codespace only)"
if [ ! -f apps/api/.env ]; then
  cat > apps/api/.env <<ENV
NODE_ENV=development
PORT=4000
APP_URL=http://localhost:3000
DATABASE_URL=${DATABASE_URL:-postgresql://wholesale:wholesale@postgres:5432/wholesale?schema=public}
REDIS_URL=${REDIS_URL:-redis://redis:6379}
JWT_ACCESS_SECRET=$(node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))")
JWT_ACCESS_TTL=15m
JWT_REFRESH_TTL_DAYS=30
SMTP_HOST=${SMTP_HOST:-mailpit}
SMTP_PORT=${SMTP_PORT:-1025}
MAIL_FROM="Wholesale Demo <no-reply@example.com>"
ENV
fi

echo "==> Waiting for PostgreSQL"
for i in $(seq 1 60); do
  node -e "require('net').connect(5432, process.argv[1]).on('connect',()=>process.exit(0)).on('error',()=>process.exit(1))" "$(node -e "console.log(new URL(process.argv[1]).hostname)" "${DATABASE_URL:-postgresql://x@postgres:5432/x}")" && break
  sleep 2
done

echo "==> Database migrations and demo data"
(cd apps/api && npx prisma generate && npx prisma migrate deploy && npm run seed)

echo "==> Building the API and the website (production builds load fast)"
npm run build -w apps/api
npm run build -w apps/web
echo "==> Setup finished"
