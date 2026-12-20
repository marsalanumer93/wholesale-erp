# Wholesale ERP

[![Open in GitHub Codespaces](https://github.com/codespaces/badge.svg)](https://codespaces.new/marsalanumer93/wholesale-erp?quickstart=1)

Web-based wholesale e-commerce and inventory system for a small distribution business. It combines:

- a back office for sales, purchasing, warehouse, inventory, accounting and administration;
- a B2B storefront where approved trade customers order at their own contract prices on credit terms or by card/ACH.

| Part | Stack |
|---|---|
| `apps/api` | NestJS 11 (REST + Swagger), Prisma 6, PostgreSQL 16, Redis/BullMQ, S3-compatible storage, Stripe, SMTP |
| `apps/web` | Next.js 15 (App Router), React 19, TypeScript, Tailwind CSS, SWR |

It is a modular monolith: one API process with one module per business area, and one PostgreSQL database. See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the design, data rules and accounting postings.

## What it does

- **Dashboard**: sales, profit, open orders, receivables, payables and stock value; a 30-day sales trend, best sellers, low-stock and out-of-stock lists, recent transactions.
- **Products**: variants, units with conversions (piece → case → pallet), bundles/kits, barcodes (EAN-13 generation and PNG), images, quantity-break pricing, and CSV import with a dry run, plus CSV export.
- **Inventory**: on hand, reserved, available, incoming and damaged per bin. A permanent, append-only stock ledger with no direct balance edits. Approved adjustments, cycle counts, batch/expiry tracking with FEFO picking, valuation at moving weighted-average cost, and a ledger integrity check.
- **Purchasing**: suppliers and their price lists. Purchase orders with an approval limit, partial receipts with accepted/damaged/rejected quantities, landed freight, supplier bills, supplier payments and returns to supplier. Stock increases only on accepted receipt.
- **Customers**: approval of storefront registrations, credit limits and terms, credit hold, addresses and contacts, statements with aging.
- **Customer pricing**: contract prices per customer with quantity breaks, minimum order quantity and effective dates; group prices and group discounts; full price history. Price overrides need a reason, and large ones need approval. Each order line keeps the price it was sold at.
- **Sales**: draft → pending approval → confirmed → picking → packed → shipped → delivered, plus cancel and return. Reservations, backorders and partial shipments. Invoices are issued for shipped quantities.
- **Storefront**: catalog search and filters. Prices are hidden from guests when configured. Case and pallet pricing, the next volume break, cart warnings, checkout on account or by Stripe card/ACH, reorder, order lists, invoices (PDF), statement and return requests.
- **Payments and credit**: available credit = limit − (open invoices + uninvoiced open orders − unapplied credits). Payments allocate automatically (oldest first) or manually. Credit notes, refunds and receipts.
- **Shipping**: local delivery by driver or third-party carrier with tracking; pick lists, packing slips and delivery notes; proof of delivery.
- **Returns**: request, authorize with a restocking fee, inspect each line (restock, damaged or scrap), then a credit note or refund.
- **Accounting**: double-entry general ledger posted automatically by every business event, manual journals with reversal, expenses, trial balance, profit & loss, balance sheet, AR/AP aging, sales tax and general ledger by account.
- **Reports**: sales, profit, inventory, purchasing, aging, expenses, returns and tax, each with Excel and PDF export.
- **Security**: 10 roles built from 62 granular permissions, rotating refresh tokens, login history, and an append-only audit log of every change.

## Try it in your browser (GitHub Codespaces)

No installation needed. Codespaces runs the whole system on a cloud computer linked to your GitHub account.

1. Click **Open in GitHub Codespaces** above (or **Code → Codespaces → Create codespace on main** on the repository page).
2. Wait for the first setup to finish, about 5–10 minutes. It installs everything, creates the database, loads demo data and builds the site. Progress shows in the terminal.
3. The website opens in a new tab. If it doesn't, open the **PORTS** tab at the bottom and click the globe icon next to port **3000 (Website)**.
4. Sign in with one of the demo logins below. Port **8025 (Emails)** shows the emails the system sends.

Later visits start in under a minute: open the repository, **Code → Codespaces**, and pick your existing codespace. GitHub's free plan includes 60 hours a month on this machine size. Codespaces stop after 30 minutes of inactivity, and you can delete them from https://github.com/codespaces.

If the site isn't running, open a terminal in the codespace and run:

```bash
bash .devcontainer/start.sh
```

## Put it on your own server (your own web address)

On a Debian or Ubuntu server, sign in over SSH and run one command (replace the domain with yours):

```bash
curl -fsSL https://raw.githubusercontent.com/marsalanumer93/wholesale-erp/main/deploy/install.sh | sudo bash -s -- shop.example.com
```

The script installs Docker if needed, downloads the app to `/opt/wholesale-erp`, creates random secrets, starts everything and loads starting data. The whole app answers on one local port (8095, or the next free one); no other port is opened and other sites on the server are left alone.

- If Apache is installed, the script adds a site for your domain with a free HTTPS certificate.
- Otherwise, point your domain at the port in whatever routes your domains (Cloudflare Tunnel, Nginx Proxy Manager or nginx). The script prints the exact values.

It prints the admin password at the end. Running it again updates the app and keeps your data. The server needs at least 2 GB of memory and 10 GB of free disk; the script adds swap on smaller servers.

## Quick start (local development)

Requirements: Node 22, PostgreSQL 16 and Redis 7. S3-compatible storage and an SMTP server are optional; without them, image uploads and email are disabled.

Install dependencies:

```bash
npm install
```

Create the API's environment file, then edit `DATABASE_URL` and the secrets in it:

```bash
cp apps/api/.env.example apps/api/.env
```

Apply the database migrations:

```bash
npm run db:migrate
```

Load the demo data (optional):

```bash
npm run db:seed
```

Start the API on :4000 (Swagger UI at http://localhost:4000/api/docs):

```bash
npm run dev:api
```

In another terminal, start the web app on :3000:

```bash
npm run dev:web
```

The web app proxies `/api/v1/*` to `API_INTERNAL_URL` (default `http://localhost:4000`), so the browser only ever talks to one origin.

### Demo logins

The seed creates these users. The password is `ChangeMe123!`, or the value of `ADMIN_PASSWORD` if set when seeding.

| Role | Email |
|---|---|
| Super Admin | admin@example.com |
| Business Owner | owner@example.com |
| Operations Manager | ops@example.com |
| Sales Manager | salesmgr@example.com |
| Sales Rep | rep@example.com |
| Inventory Manager | inventory@example.com |
| Warehouse Staff (driver) | warehouse@example.com |
| Purchasing Manager | purchasing@example.com |
| Accountant | accounting@example.com |
| Customer (Net 30, contract prices) | buyer@cornermarket.example.com |
| Customer (Net 15) | orders@downtowndeli.example.com |

**Change or remove these accounts before going live.**

## Running with Docker

`docker-compose.yml` runs PostgreSQL, Redis, SeaweedFS (S3-compatible file storage), Mailpit, a one-shot migration job, the API, the web app and an nginx gateway. The gateway serves the site and uploaded files on one port (3000), so browsers never talk to the storage server directly.

Create the environment file, then set every value marked `CHANGE_ME` in it:

```bash
cp .env.docker.example .env
```

Build and start the stack:

```bash
docker compose up -d --build
```

Load the demo data (optional):

```bash
docker compose run --rm migrate npm run seed
```

- Storefront and back office: http://localhost:3000
- Mail catcher: http://localhost:8025

Compose refuses to start until the required secrets are set, and in production the API refuses to boot with a placeholder or short `JWT_ACCESS_SECRET`. `API_INTERNAL_URL` and `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` are compiled into the web build, so rebuild the `web` image after changing them.

For production, put a TLS-terminating reverse proxy in front of the gateway (port 3000) and set `APP_URL` to the public URL (`S3_PUBLIC_ENDPOINT` defaults to it), and use a managed PostgreSQL with backups.

## Stripe

Card and ACH checkout appear only when all of these are set:
- `STRIPE_SECRET_KEY` on the API;
- `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` at web build time.

Point a Stripe webhook at `https://<your-domain>/api/v1/webhooks/stripe` with the events `payment_intent.succeeded`, `payment_intent.payment_failed` and `payment_intent.canceled`, and set `STRIPE_WEBHOOK_SECRET`. Payments are recorded from the webhook, never from the browser. Refunds are issued from the back office (Payments → Refund).

## Tests and checks

Run the API test suite. It covers unit tests for weighted-average costing, plus a full end-to-end business flow and security regressions against a real database (it recreates `wholesale_test`):

```bash
npm test
```

Type-check the API:

```bash
npm run lint -w apps/api
```

Type-check the web app:

```bash
npm run lint -w apps/web
```

Build both apps for production:

```bash
npm run build
```

The e2e suite uses `TEST_DATABASE_URL`, which defaults to `postgresql://postgres@localhost:5432/wholesale_test`.

## Project layout

```
apps/api/
  prisma/schema.prisma        80 models; migrations include DB triggers for the immutable ledgers
  prisma/seed.ts              chart of accounts, roles/permissions, demo catalog, customers, suppliers
  src/common/                 auth (JWT, RBAC guard), audit, money/decimal helpers, sequences, errors
  src/modules/<area>/         one Nest module per business area (see docs/ARCHITECTURE.md)
  test/full-flow.e2e-spec.ts  end-to-end flow: purchase → receive → sell → ship → invoice → pay → return
apps/web/
  src/app/admin/              back office (permission-aware navigation)
  src/app/(store)/            B2B storefront and customer account
  src/app/(auth)/             sign in, registration, password reset
  src/components/             UI kit, pickers, charts, statement, Stripe payment
```

## Known limitations

- **Freight costing**: the specification was cut off at "Handle purchase freight". Freight entered on a goods receipt is treated as landed cost. It is allocated across the received lines (by value, quantity or weight; see Settings) and added to weighted-average cost. A setting expenses it to Freight-In instead. Confirm this matches how you want freight costed.
- **Single currency (USD)** and one tax rate per order line. The data model has warehouse and location IDs everywhere for multi-warehouse use, but the UI assumes one active warehouse.
- **QuickBooks**: accounts and journals carry `externalRef` and `syncedAt` for a future sync. No connector is included.
- **Storefront price sorting** sorts within the current page of results, because prices are resolved per customer after the query.
- **Draft orders** cannot be edited after saving; cancel and re-create them, or use *Buy again*.
- The UI is light-mode only, and English/US formats only.
- Stripe, S3 uploads and SMTP delivery are implemented but were not exercised against live services in this build; the e2e suite runs with those integrations disabled.
