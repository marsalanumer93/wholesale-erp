#!/usr/bin/env bash
# One-command install / update on a Debian or Ubuntu server that runs Apache.
#
#   curl -fsSL https://raw.githubusercontent.com/marsalanumer93/wholesale-erp/main/deploy/install.sh | sudo bash -s -- your.domain.com
#
# What it does:
#   1. Installs Docker (if missing) and adds swap on small servers so the build fits.
#   2. Downloads (or updates) the app into /opt/wholesale-erp.
#   3. Creates /opt/wholesale-erp/.env with random secrets (first run only).
#   4. Builds and starts the containers; loads demo data on the first run.
#   5. Adds an Apache site for your domain that forwards to the app, plus a
#      free HTTPS certificate from Let's Encrypt.
# Running it again updates the app to the latest version and keeps your data.
set -euo pipefail

# Wrapped in { } so the whole script is read before it runs (safe with curl | bash).
{

DOMAIN="${1:-}"
REPO="https://github.com/marsalanumer93/wholesale-erp.git"
DIR="/opt/wholesale-erp"
SITE="/etc/apache2/sites-available/wholesale-erp.conf"

say()  { printf '\n\033[1;32m==> %s\033[0m\n' "$*"; }
warn() { printf '\n\033[1;33m!!  %s\033[0m\n' "$*"; }
die()  { printf '\n\033[1;31mXX  %s\033[0m\n' "$*"; exit 1; }

[ "$(id -u)" -eq 0 ] || die "Run as root (put sudo in front)."
[ -n "$DOMAIN" ] || die "Give your domain, e.g.: sudo bash install.sh shop.example.com"
command -v apt-get >/dev/null || die "This script supports Debian/Ubuntu only."
command -v apache2ctl >/dev/null || die "Apache (apache2) was not found on this server."

export DEBIAN_FRONTEND=noninteractive

say "Installing required packages"
apt-get update -qq
apt-get install -y -qq git curl openssl ca-certificates >/dev/null

if ! command -v docker >/dev/null || ! docker compose version >/dev/null 2>&1; then
  say "Installing Docker"
  curl -fsSL https://get.docker.com | sh
fi
systemctl enable --now docker >/dev/null 2>&1 || true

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

FIRST_RUN=0
if [ ! -f .env ]; then
  FIRST_RUN=1
  say "Creating .env with random secrets"
  ADMIN_PW="$(openssl rand -base64 12 | tr -dc 'A-Za-z0-9' | head -c 12)Aa1!"
  umask 077
  cat > .env <<EOF
POSTGRES_PASSWORD=$(openssl rand -hex 24)
JWT_ACCESS_SECRET=$(openssl rand -hex 48)
MINIO_ROOT_PASSWORD=$(openssl rand -hex 24)
APP_URL=https://$DOMAIN
S3_PUBLIC_ENDPOINT=https://$DOMAIN
ADMIN_PASSWORD=$ADMIN_PW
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

COMPOSE=(docker compose -f docker-compose.yml -f deploy/docker-compose.server.yml)

say "Building and starting the app (first time takes 5-15 minutes)"
"${COMPOSE[@]}" up -d --build

if [ "$FIRST_RUN" -eq 1 ]; then
  say "Loading starting data (roles, chart of accounts, demo products and users)"
  "${COMPOSE[@]}" run --rm -T migrate npm run seed </dev/null
fi

say "Setting up Apache for $DOMAIN"
a2enmod -q proxy proxy_http headers rewrite ssl >/dev/null
for f in /etc/apache2/sites-enabled/*; do
  [ -e "$f" ] || continue
  case "$(readlink -f "$f")" in "$SITE"|"${SITE%.conf}-le-ssl.conf") continue ;; esac
  if grep -qiE "^\s*Server(Name|Alias)\s.*\b${DOMAIN//./\\.}\b" "$f"; then
    warn "$f already mentions $DOMAIN and may take priority. Disable it if the site doesn't appear: a2dissite $(basename "$f")"
  fi
done
cat > "$SITE" <<EOF
<VirtualHost *:80>
    ServerName $DOMAIN

    ProxyPreserveHost On
    ProxyRequests Off
    RequestHeader set X-Forwarded-Proto expr=%{REQUEST_SCHEME}
    LimitRequestBody 26214400

    # Uploaded files (product images, documents) are served by MinIO.
    ProxyPass        /wholesale/ http://127.0.0.1:9000/wholesale/
    ProxyPassReverse /wholesale/ http://127.0.0.1:9000/wholesale/

    # Everything else goes to the website (which forwards /api to the API).
    ProxyPass        / http://127.0.0.1:3000/
    ProxyPassReverse / http://127.0.0.1:3000/

    ErrorLog \${APACHE_LOG_DIR}/wholesale-erp-error.log
    CustomLog \${APACHE_LOG_DIR}/wholesale-erp-access.log combined
</VirtualHost>
EOF
a2ensite -q wholesale-erp >/dev/null
apache2ctl configtest
systemctl reload apache2

say "Getting a free HTTPS certificate"
apt-get install -y -qq certbot python3-certbot-apache >/dev/null
if certbot --apache -d "$DOMAIN" --non-interactive --agree-tos --register-unsafely-without-email --redirect </dev/null; then
  URL="https://$DOMAIN"
else
  warn "HTTPS certificate failed (is $DOMAIN's DNS pointing to this server?). The site works on http for now; run this script again to retry."
  URL="http://$DOMAIN"
fi

say "Waiting for the website to answer"
for _ in $(seq 1 60); do
  curl -fsS -o /dev/null http://127.0.0.1:3000/login && break
  sleep 5
done

echo
echo "=============================================================="
echo " Your website is ready:  $URL"
if [ "$FIRST_RUN" -eq 1 ]; then
  echo
  echo " Admin login:     admin@example.com"
  echo " Customer login:  buyer@cornermarket.example.com"
  echo " Password (both): $ADMIN_PW"
  echo
  echo " Write the password down. Change it after you sign in."
fi
echo "=============================================================="
exit 0
}
