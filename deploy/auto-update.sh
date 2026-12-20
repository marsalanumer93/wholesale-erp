#!/usr/bin/env bash
# Run by the wholesale-erp-update systemd timer (set up by install.sh).
# If GitHub's main branch has new commits, re-runs install.sh, which updates the
# code, rebuilds, applies database migrations and restarts. Data is kept.
# Log: /var/log/wholesale-erp-update.log
set -euo pipefail
DIR="/opt/wholesale-erp"
cd "$DIR"

exec 9>/run/wholesale-erp-update.lock
flock -n 9 || exit 0

git fetch -q origin main
[ "$(git rev-parse HEAD)" = "$(git rev-parse origin/main)" ] && exit 0

DOMAIN="$(grep -E '^APP_URL=' .env | cut -d= -f2- | sed -E 's#^https?://##; s#/.*$##')"
echo "$(date -Is) updating $(git rev-parse --short HEAD) -> $(git rev-parse --short origin/main)"
git show origin/main:deploy/install.sh > /tmp/wholesale-erp-install.sh
bash /tmp/wholesale-erp-install.sh "$DOMAIN"
echo "$(date -Is) update finished"
