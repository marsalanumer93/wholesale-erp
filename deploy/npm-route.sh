#!/usr/bin/env bash
# Point a domain at this app in Nginx Proxy Manager (NPM), from the command line.
# Useful when NPM's admin page (port 81) can't be opened from your browser.
#
#   sudo bash /opt/wholesale-erp/deploy/npm-route.sh your.domain.com [npm-container-name]
#
# Asks for your NPM login in the terminal (it is not stored or shown), then creates
# or updates the NPM proxy host for the domain so it forwards to the app's gateway.
# The API calls run inside the NPM container, which already has Node.js.
set -euo pipefail

{
DOMAIN="${1:-}"
NPM="${2:-npm}"
DIR="${WHOLESALE_DIR:-/opt/wholesale-erp}"

die() { printf '\n\033[1;31mXX  %s\033[0m\n' "$*"; exit 1; }
[ -n "$DOMAIN" ] || die "Give the domain, e.g.: sudo bash npm-route.sh shop.example.com"
docker inspect "$NPM" >/dev/null 2>&1 || die "No container named '$NPM'. Give its name as the second argument (see: docker ps)."

PORT="$(grep -E '^GATEWAY_PORT=' "$DIR/.env" 2>/dev/null | cut -d= -f2)"
TARGET="$(grep -E '^DOCKER_BRIDGE_IP=' "$DIR/.env" 2>/dev/null | cut -d= -f2)"
PORT="${PORT:-8095}"
TARGET="${TARGET:-172.17.0.1}"

docker exec "$NPM" sh -c "curl -fsS -o /dev/null http://$TARGET:$PORT/login" \
  || die "NPM can't reach the app at http://$TARGET:$PORT. Is it running? (cd $DIR && docker compose ps)"

if [ -z "${NPM_EMAIL:-}" ]; then
  printf 'Nginx Proxy Manager login email: '
  read -r NPM_EMAIL </dev/tty
fi
if [ -z "${NPM_PASS:-}" ]; then
  printf 'Nginx Proxy Manager password (hidden): '
  read -rs NPM_PASS </dev/tty
  echo
fi

docker exec -i \
  -e NPM_EMAIL="$NPM_EMAIL" -e NPM_PASS="$NPM_PASS" \
  -e DOMAIN="$DOMAIN" -e TARGET="$TARGET" -e PORT="$PORT" \
  "$NPM" node - <<'JS'
const api = 'http://127.0.0.1:81/api';
const { NPM_EMAIL, NPM_PASS, DOMAIN, TARGET, PORT } = process.env;
const call = async (method, path, token, body) => {
  const r = await fetch(api + path, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  let data; try { data = JSON.parse(text); } catch { data = text; }
  if (!r.ok) throw new Error(`${method} ${path} failed (${r.status}): ${data?.error?.message || text}`);
  return data;
};
(async () => {
  const { token } = await call('POST', '/tokens', null, { identity: NPM_EMAIL, secret: NPM_PASS });
  const hosts = await call('GET', '/nginx/proxy-hosts', token);
  const host = hosts.find((h) => (h.domain_names || []).map((d) => d.toLowerCase()).includes(DOMAIN.toLowerCase()));
  const forward = { forward_scheme: 'http', forward_host: TARGET, forward_port: Number(PORT) };
  if (host) {
    console.log(`Found proxy host #${host.id}: ${host.forward_scheme}://${host.forward_host}:${host.forward_port}`);
    await call('PUT', `/nginx/proxy-hosts/${host.id}`, token, { ...forward, allow_websocket_upgrade: true });
    console.log(`Updated: ${DOMAIN} -> http://${TARGET}:${PORT}`);
  } else {
    const created = await call('POST', '/nginx/proxy-hosts', token, {
      domain_names: [DOMAIN], ...forward, block_exploits: true, allow_websocket_upgrade: true,
      access_list_id: 0, certificate_id: 0, meta: {}, advanced_config: '', locations: [],
      caching_enabled: false, http2_support: false, hsts_enabled: false, hsts_subdomains: false, ssl_forced: false,
    });
    console.log(`Created proxy host #${created.id}: ${DOMAIN} -> http://${TARGET}:${PORT}`);
  }
})().catch((e) => { console.error('XX  ' + e.message); process.exit(1); });
JS

echo
echo "Done. Open https://$DOMAIN (press Ctrl+F5 to skip the cached page)."
exit 0
}
