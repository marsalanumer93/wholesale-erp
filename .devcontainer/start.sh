#!/usr/bin/env bash
# Runs every time the Codespace starts: launches the API (:4000), the website (:3000) and the email inbox (:8025).
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
LOGS=/tmp/wholesale-logs; mkdir -p "$LOGS"

# The website is a Next.js standalone build; it needs its static files next to the server.
WEB="$ROOT/apps/web/.next/standalone/apps/web"
if [ ! -f "$WEB/server.js" ]; then echo "Website not built yet: run  bash .devcontainer/setup.sh"; exit 0; fi
rm -rf "$WEB/.next/static" "$WEB/public"; mkdir -p "$WEB/.next"
cp -r "$ROOT/apps/web/.next/static" "$WEB/.next/static"
[ -d "$ROOT/apps/web/public" ] && cp -r "$ROOT/apps/web/public" "$WEB/public"

# Stop anything left from a previous start and wait for the ports to free up.
pkill -f "$ROOT/apps/api/dist/main.js"; pkill -f "$WEB/server.js"; pkill -f "wholesale-mail-forward"
free() { ! (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; }
for i in $(seq 1 30); do free 3000 && free 4000 && free 8025 && break; sleep 0.5; done

# Fully detached (setsid -f), so neither this script nor Codespaces waits on them.
(cd "$ROOT/apps/api" && exec setsid -f nohup node "$ROOT/apps/api/dist/main.js" </dev/null >"$LOGS/api.log" 2>&1)
(cd "$ROOT" && PORT=3000 HOSTNAME=0.0.0.0 exec setsid -f nohup node "$WEB/server.js" </dev/null >"$LOGS/web.log" 2>&1)
# Mailpit runs in its own container; forward its inbox to this container's port 8025 so Codespaces can show it.
setsid -f nohup node -e "
  // wholesale-mail-forward
  const net = require('net');
  net.createServer((c) => { const u = net.connect(8025, 'mailpit'); c.pipe(u).pipe(c); u.on('error', () => c.destroy()); c.on('error', () => u.destroy()); }).listen(8025);
" </dev/null >"$LOGS/mail.log" 2>&1

for i in $(seq 1 60); do curl -sf -o /dev/null http://localhost:4000/health && curl -sf -o /dev/null http://localhost:3000/login && break; sleep 1; done
if curl -sf -o /dev/null http://localhost:3000/login; then
  echo "Website is running. Open the PORTS tab and click the globe icon next to port 3000."
else
  echo "Website did not start; see $LOGS/web.log and $LOGS/api.log"
fi
