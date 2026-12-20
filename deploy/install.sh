#!/usr/bin/env bash
# One-command install / update on a Debian or Ubuntu server.
#
#   curl -fsSL https://raw.githubusercontent.com/marsalanumer93/wholesale-erp/main/deploy/install.sh | sudo bash -s -- your.domain.com
#
# What it does:
#   1. Installs Docker if missing (adds swap on small servers so the build fits).
#   2. Downloads (or updates) the app into /opt/wholesale-erp.
#   3. Creates /opt/wholesale-erp/.env with random secrets (first run only).
#   4. Builds and starts the containers; loads starting data on the first run.
#      The whole app is reachable on ONE local port (the "gateway", default 8095);
#      no other port is opened and other sites on the server are not touched.
#   5. If Apache is installed on the server, adds an Apache site for the domain
#      with a free HTTPS certificate. Otherwise it prints how to point your
#      existing proxy (Cloudflare Tunnel, Nginx Proxy Manager, nginx) at the port.
# Running it again updates the app to the latest version and keeps your data.
# It also turns on automatic updates: a systemd timer checks GitHub every 5 minutes
# and runs deploy/auto-update.sh when main has new commits.
set -euo pipefail

# Wrapped in { } so the whole script is read before it runs (safe with curl | bash).
{
DOMAIN="${1:-}"
REPO="https://github.com/marsalanumer93/wholesale-erp.git"
DIR="/opt/wholesale-erp"

say()  { printf '\n\033[1;32m==> %s\033[0m\n' "$*"; }
warn() { printf '\n\033[1;33m!!  %s\033[0m\n' "$*"; }
die()  { printf '\n\033[1;31mXX  %s\033[0m\n' "$*"; exit 1; }
port_free() { ! grep -qE "[:.]$1\$" <<< "$(ss -ltnH 2>/dev/null | awk '{print $4}')"; }

[ "$(id -u)" -eq 0 ] || die "Run as root (put sudo in front)."
[ -n "$DOMAIN" ] || die "Give your domain, e.g.: sudo bash install.sh shop.example.com"
command -v apt-get >/dev/null || die "This script supports Debian/Ubuntu only."

export DEBIAN_FRONTEND=noninteractive

say "Installing required packages"
apt-get update -qq
apt-get install -y -qq git curl openssl ca-certificates iproute2 >/dev/null

if ! command -v docker >/dev/null || ! docker compose version >/dev/null 2>&1; then
  say "Installing Docker"
  curl -fsSL https://get.docker.com | sh
fi
systemctl enable --now docker >/dev/null 2>&1 || true
CV="$(docker compose version --short 2>/dev/null | sed 's/^v//')"
if [ "$(printf '%s\n' "2.24.4" "$CV" | sort -V | head -1)" != "2.24.4" ]; then
  die "Docker Compose $CV is too old (need 2.24.4 or newer). Update it with: apt-get install -y docker-compose-plugin"
fi

# Building the app needs about 3 GB of memory; add swap on small servers.
MEM_MB=$(awk '/MemTotal/ {print int($2/1024)}' /proc/meminfo)
SWAP_MB=$(awk '/SwapTotal/ {print int($2/1024)}' /proc/meminfo)
if [ $((MEM_MB + SWAP_MB)) -lt 3500 ] && [ ! -f /swapfile-wholesale ]; then
  say "Adding 4 GB of swap (server has ${MEM_MB} MB memory)"
  fallocate -l 4G /swapfile-wholesale || dd if=/dev/zero of=/swapfile-wholesale bs=1M count=4096
  chmod 600 /swapfile-wholesale
  mkswap /swapfile-wholesale >/dev/null
  swapon /swapfile-wholesale
  echo '/swapfile-wholesale none swap sw 0 0' >> /etc/fstab
fi

say "Downloading the app into $DIR"
if [ -d "$DIR/.git" ]; then
  git -C "$DIR" fetch -q origin main
  git -C "$DIR" reset -q --hard origin/main
else
  git clone -q "$REPO" "$DIR"
fi
cd "$DIR"

if [ ! -f .env ]; then
  say "Creating .env with random secrets"
  PORT=8095
  while ! port_free "$PORT"; do PORT=$((PORT + 1)); done
  BRIDGE_IP="$(ip -4 -o addr show docker0 2>/dev/null | awk '{print $4}' | cut -d/ -f1)"
  ADMIN_PW="$(openssl rand -hex 6)Aa1!"
  umask 077
  cat > .env <<EOF
POSTGRES_PASSWORD=$(openssl rand -hex 24)
JWT_ACCESS_SECRET=$(openssl rand -hex 48)
STORAGE_SECRET_KEY=$(openssl rand -hex 24)
APP_URL=https://$DOMAIN
S3_PUBLIC_ENDPOINT=https://$DOMAIN
ADMIN_PASSWORD=$ADMIN_PW
GATEWAY_PORT=$PORT
DOCKER_BRIDGE_IP=${BRIDGE_IP:-172.17.0.1}
STRIPE_SECRET_KEY=
STRIPE_WEBHOOK_SECRET=
NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY=
SMTP_HOST=
SMTP_PORT=
SMTP_USER=
SMTP_PASS=
MAIL_FROM=
EOF
  umask 022
fi
# Older installs used MinIO; give them the storage secret the current setup expects.
if ! grep -q '^STORAGE_SECRET_KEY=' .env; then
  echo "STORAGE_SECRET_KEY=$(openssl rand -hex 24)" >> .env
fi
PORT="$(grep -E '^GATEWAY_PORT=' .env | cut -d= -f2)"
PORT="${PORT:-8095}"
BRIDGE_IP="$(grep -E '^DOCKER_BRIDGE_IP=' .env | cut -d= -f2)"

COMPOSE=(docker compose -f docker-compose.yml -f deploy/docker-compose.server.yml)

say "Building and starting the app (first time takes 5-15 minutes)"
"${COMPOSE[@]}" up -d --build </dev/null

SEEDED=0
if [ ! -f .seeded ]; then
  say "Loading starting data (roles, chart of accounts, demo products and users)"
  "${COMPOSE[@]}" run --rm -T migrate npm run seed </dev/null
  touch .seeded
  SEEDED=1
fi

say "Waiting for the website to answer on port $PORT"
OK=0
for _ in $(seq 1 60); do
  if curl -fsS -o /dev/null "http://127.0.0.1:$PORT/login"; then OK=1; break; fi
  sleep 5
done
[ "$OK" -eq 1 ] || die "The app did not start. Send the output of: cd $DIR && docker compose -f docker-compose.yml -f deploy/docker-compose.server.yml logs --tail=50"

say "Turning on automatic updates (checks GitHub every 5 minutes)"
cat > /etc/systemd/system/wholesale-erp-update.service <<EOF
[Unit]
Description=Update Wholesale ERP from GitHub when there are new changes
After=docker.service network-online.target
Wants=network-online.target

[Service]
Type=oneshot
ExecStart=/bin/bash $DIR/deploy/auto-update.sh
StandardOutput=append:/var/log/wholesale-erp-update.log
StandardError=append:/var/log/wholesale-erp-update.log
EOF
cat > /etc/systemd/system/wholesale-erp-update.timer <<EOF
[Unit]
Description=Check GitHub for Wholesale ERP updates every 5 minutes

[Timer]
OnBootSec=2min
OnUnitActiveSec=5min

[Install]
WantedBy=timers.target
EOF
systemctl daemon-reload
systemctl enable --now wholesale-erp-update.timer >/dev/null 2>&1

URL=""
if command -v apache2ctl >/dev/null; then
  SITE="/etc/apache2/sites-available/wholesale-erp.conf"
  say "Setting up Apache for $DOMAIN"
  a2enmod -q proxy proxy_http headers ssl >/dev/null
  cat > "$SITE" <<EOF
<VirtualHost *:80>
    ServerName $DOMAIN
    ProxyPreserveHost On
    ProxyRequests Off
    RequestHeader set X-Forwarded-Proto expr=%{REQUEST_SCHEME}
    LimitRequestBody 26214400
    ProxyPass        / http://127.0.0.1:$PORT/
    ProxyPassReverse / http://127.0.0.1:$PORT/
    ErrorLog \${APACHE_LOG_DIR}/wholesale-erp-error.log
    CustomLog \${APACHE_LOG_DIR}/wholesale-erp-access.log combined
</VirtualHost>
EOF
  a2ensite -q wholesale-erp >/dev/null
  apache2ctl configtest
  systemctl reload apache2
  apt-get install -y -qq certbot python3-certbot-apache >/dev/null
  if certbot --apache -d "$DOMAIN" --non-interactive --agree-tos --register-unsafely-without-email --redirect </dev/null; then
    URL="https://$DOMAIN"
  else
    warn "HTTPS certificate failed (is $DOMAIN's DNS pointing to this server?). Run this script again to retry."
    URL="http://$DOMAIN"
  fi
fi

echo
echo "=============================================================="
echo " The app is running on this server at:  http://127.0.0.1:$PORT"
if [ -n "$URL" ]; then
  echo " Your website:  $URL"
else
  echo
  echo " Last step: point $DOMAIN at it in the tool that routes your domains:"
  echo "   - Cloudflare Tunnel (Zero Trust > Networks > Tunnels > Public hostname):"
  echo "       service  http://localhost:$PORT   (or http://${BRIDGE_IP}:$PORT if cloudflared runs in Docker)"
  echo "   - Nginx Proxy Manager (Proxy Hosts):"
  echo "       scheme http, host ${BRIDGE_IP}, port $PORT"
  echo "   - nginx on this server:  proxy_pass http://127.0.0.1:$PORT;"
fi
if [ "$SEEDED" -eq 1 ]; then
  ADMIN_PW="$(grep -E '^ADMIN_PASSWORD=' .env | cut -d= -f2-)"
  echo
  echo " Admin login:     admin@example.com"
  echo " Customer login:  buyer@cornermarket.example.com"
  echo " Password (both): $ADMIN_PW"
  echo " Write the password down. Change it after you sign in."
fi
echo "=============================================================="

echo
echo "== How $DOMAIN is routed on this server (send this part to your helper)"
systemctl is-active cloudflared 2>/dev/null | sed 's/^/cloudflared service: /' || true
docker ps --format '{{.Names}} {{.Image}}' | grep -iE 'cloudflared|tunnel' | sed 's/^/tunnel container: /' || true
ls /etc/cloudflared /root/.cloudflared 2>/dev/null | sed 's/^/cloudflared file: /' || true
grep -rlis "$DOMAIN" /etc/nginx /etc/cloudflared /root/.cloudflared 2>/dev/null | sed 's/^/mentions domain: /' || true
exit 0
}
