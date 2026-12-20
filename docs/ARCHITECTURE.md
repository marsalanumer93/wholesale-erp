# Architecture

## Shape of the system

```
Browser ──► Next.js (apps/web, :3000) ──/api/v1/* rewrite──► NestJS API (apps/api, :4000)
                                                                 │
                    ┌───────────────┬───────────────┬────────────┼─────────────┬──────────────┐
               PostgreSQL         Redis       Disk/NAS or S3   Stripe         SMTP
        (all business data,  (cache, BullMQ   (presigned    (PaymentIntents (transactional
         ledgers, triggers)   email + jobs)    up/download)  + webhook)      email)
```

- **Modular monolith.** One deployable API. Each business area is a Nest module with its own controller, services and DTOs, and modules call each other only through injected services. Areas that grow can be split out later along these lines.
- **One origin for the browser.** Next.js proxies `/api/v1/*` to the API, so there is no CORS in normal use and the API can stay on a private network. The API trusts private-network proxy hops (`TRUST_PROXY`) so rate limits and audit IPs see the real client.
- **Stateless API.** JWT access tokens (15 min) plus opaque rotating refresh tokens. Only refresh-token hashes are stored; reusing a rotated token revokes the whole token family. Several API instances can run behind a load balancer.

## API modules (`apps/api/src/modules`)

| Module | Responsibility |
|---|---|
| `auth` | Login, refresh rotation, logout, password reset, B2B self-registration (customer created as *pending approval*) |
| `admin` | Users, employees, roles and permissions (with escalation guards), audit log, login history, company settings, tax rates, notifications |
| `catalog` | Categories, brands, units, products, variants, pack units, bundles, barcodes, images, CSV import/export |
| `pricing` | Price resolution, quantity tiers, customer contract prices and history, customer groups, group prices, discounts |
| `customers` | Customers, addresses, contacts, credit limit/terms/hold, approval, credit position, statements |
| `inventory` | Warehouses and bins, the stock ledger, reservations, adjustments with approval, cycle counts, batches/expiry, valuation, ledger integrity check |
| `purchasing` | Suppliers and price lists, purchase orders and approval, goods receipts (accepted/damaged/rejected, freight), supplier bills, payments, returns |
| `sales` | Sales orders and status machine, approval rules, shipments (pick/pack/dispatch/deliver), invoicing, returns and credit notes |
| `payments` | Customer payments and allocation, credit-note application, refunds, Stripe PaymentIntents and webhook |
| `accounting` | Chart of accounts, PostingService, manual journals and reversals, expenses, financial statements |
| `reports` | Tabular reports with Excel (exceljs) and PDF (pdfkit) export |
| `dashboard` | KPI and chart queries (cached in Redis for 60 s) |
| `storefront` | Public catalog with per-customer prices, cart, checkout, order lists, the customer's own orders, invoices, statement and returns |
| `documents` | PDFs: invoice, packing slip, pick list, delivery note, purchase order, statement, payment receipt |
| `files` | Signed upload/download URLs to a local folder/NAS share (served by the API, HMAC-signed) or an S3 bucket (presigned); product images are publicly readable at `/files/public/:id` |
| `notifications` | In-app notifications and queued email (BullMQ); daily low-stock scan and overdue-invoice marking |

Cross-cutting code in `src/common`:
- **auth**: the global `AuthGuard`. `@RequirePermissions(...)` requires *all* listed permissions; `@Public()` opts out.
- **audit**: `AuditService.log` inside the same transaction as the change.
- **money**: `decimal.js`, with money rounded to 2 dp and unit prices to 4 dp.
- **sequence**: gap-free document numbers via `INSERT … ON CONFLICT … RETURNING`.
- **errors**: `BusinessRuleError` returns HTTP 422 with a stable `code`.
- **prisma.run**: a serializable-safe transaction helper.

## Data rules enforced by the database

The schema has 80 Prisma models in one migration. Beyond Prisma's constraints, the migration installs triggers that keep the books trustworthy even if application code is wrong:

| Trigger | Effect |
|---|---|
| `inventory_transactions_append_only` | Stock ledger rows can never be updated or deleted |
| `inventory_cost_records_append_only` | Cost history (WAC before/after for every inflow) is permanent |
| `journal_lines_append_only`, `journal_entries_guard` | Posted journals are immutable; corrections are reversing entries |
| `journal_lines_balanced` (deferred constraint trigger) | Every journal entry must balance (debits = credits) at commit |
| `price_history_append_only` | Every customer-price change is kept |
| `audit_logs_append_only` | The audit log cannot be edited |

Stock balances (`inventory_balances`) are a cached projection of the ledger. They change only in the same transaction that writes a ledger row, and *Inventory → Ledger check* recomputes them from the ledger to prove they agree.

## Inventory and costing

- Quantities are stored in the product's **base unit**. Pack units (case, pallet, …) carry a conversion factor, and every document line stores the unit, the factor and the base quantity.
- Buckets per variant, location and batch: **on hand**, **reserved** (confirmed orders), **damaged** (quarantined, not sellable), and **incoming** (open PO quantities). Available = on hand − reserved.
- **Moving weighted-average cost** per variant, across all locations: `new avg = (qty × avg + qty_in × unit_cost_in) / (qty + qty_in)`. It is recomputed on every inflow (goods receipt, positive adjustment, restocked return). Outflows (shipments, write-offs, supplier returns) leave at the current average, which is snapshotted on the shipment line as the COGS basis. Returns come back at their original cost.
- **Freight**: freight on a goods receipt is allocated across accepted lines (by value, quantity or weight) and capitalised into WAC when *capitalize inbound freight* is on; otherwise it posts to Freight-In expense.
- **Receiving**: only *accepted* quantities enter on-hand stock. *Damaged* goes to the damaged bucket at cost, and *rejected* never enters stock. Inventory increases only on accepted receipt.
- **Picking** suggests batches first-expiry-first-out (FEFO). Expiring stock is listed under *Inventory → Expiring*.
- **Adjustments** are created and then approved by a different user, and post their value difference to *Inventory Adjustments & Shrinkage*. **Counts** freeze expected quantities, take counted quantities, and reconcile through the same adjustment path.

## Pricing resolution

For a customer, variant, unit and quantity, the first match wins:

1. **Customer contract price** valid today with the highest `minQuantity` at or below the order quantity (a unit-specific price beats a base-unit price).
2. **Customer group price**, by the same rule.
3. **Quantity tier** on the variant, with the customer's or group's discount % applied.
4. **Standard wholesale price**, with that same discount applied.

The result includes the source, the list price, any minimum order quantity and the next price break. Order lines snapshot `listUnitPrice`, `unitPrice`, the discount and the price-rule ID, so later price changes never alter historical orders. A manual override needs a reason, and an override deeper than the employee's `priceOverrideMaxPct` sends the order to manager approval.

## Credit

```
exposure  = open invoice balances + uninvoiced value of open on-account orders − unapplied payments and credit notes
available = credit limit − exposure
```

An order goes to *pending approval* when it would exceed available credit, when the customer has overdue invoices or is on credit hold, when its total is above the configured approval threshold, or when it carries an unauthorised price override. Prepaid orders are excluded from exposure.

## Accounting postings

`PostingService.post` takes accounts by system key (or ID), rounds to cents and writes one balanced journal entry inside the business transaction. Each source document links to its journal.

| Event | Debit | Credit |
|---|---|---|
| Goods receipt (accepted + damaged) | Inventory 1300 (and Freight-In 5200 if freight is expensed) | Goods Received Not Invoiced 2010 |
| Supplier bill | GRNI 2010; Purchase Price Variance 5300 for the billed-vs-received difference; expense lines | Accounts Payable 2000 |
| Supplier payment | Accounts Payable 2000 | Bank/cash account |
| Return to supplier | Supplier Credits Receivable 1350 | Inventory 1300 |
| Shipment dispatched | Cost of Goods Sold 5000 | Inventory 1300 |
| Sales invoice | Accounts Receivable 1200 | Sales 4000, Shipping Income 4100, Sales Tax Payable 2200 |
| Customer payment | Bank / Undeposited Funds / Stripe Clearing (fees to 6200) | Customer Deposits & Unapplied Credits 2300 |
| Payment allocated to invoice | Customer Credits 2300 | Accounts Receivable 1200 |
| Return received (restocked) | Inventory 1300 | Cost of Goods Sold 5000 |
| Credit note | Sales Returns 4500, Sales Tax Payable 2200 | Restocking Fee Income 4600, Customer Credits 2300 |
| Credit note applied to invoice | Customer Credits 2300 | Accounts Receivable 1200 |
| Refund | Customer Credits 2300 | Bank / Stripe Clearing |
| Stock adjustment / count variance | Inventory 1300 or Shrinkage 5100 | Shrinkage 5100 or Inventory 1300 |
| Expense | Expense account | Bank (if paid) or Accounts Payable |
| Manual journal | as entered (must balance) | |

Payments land in *Customer Deposits & Unapplied Credits* first and move to AR when allocated. Unapplied money and prepayments are therefore always visible as a liability, never netted silently.

## Security model

- **RBAC**: 10 roles over 62 permissions (`area.action`); the catalog is in `src/common/auth/permissions.ts`. Permissions are cached per user and invalidated on role changes. A customer whose account is not ACTIVE loses `store.shop` (no prices, no cart).
- **Escalation guards**: only a Super Admin can grant Super Admin or change a Super Admin's account. Anyone else can grant only roles and permissions they hold themselves. Customer logins can hold only the Customer role.
- **Input**: every request body is a class-validator DTO with `whitelist: true`, so fields not in the DTO (for example `status` or `apBalance`) are stripped rather than written.
- **Data scoping**:
  - Customers see only their own orders, invoices, statements and returns; checks run in the services, not only in the controllers.
  - Sales reps without `customer.view_all` see only their own accounts.
  - Cost and valuation data are returned only with `product.view_cost`.
  - Storefront responses omit cost, internal notes and override details.
- **Abuse limits**: login and registration rate limits, a global throttle, helmet headers, and security headers on the web app.
- **Production boot check**: the API refuses to start with a placeholder or short `JWT_ACCESS_SECRET`.

## Web app (`apps/web`)

- All pages are client components that talk to the API through `lib/api.ts`. It stores tokens in `localStorage` and does one shared refresh on 401; SWR handles caching.
- `app/admin`: the back office. Navigation and action buttons are filtered by permission, and the API enforces the same rules.
- `app/(store)`: the storefront and account area. Prices come from the API already resolved for the signed-in customer, and nothing is computed client-side except previews.
- Charts are hand-built SVG (`components/charts.tsx`) with a hover tooltip and a table view.

## Extending

- **More warehouses**: warehouse and location IDs are already on balances, ledger rows, reservations, receipts and shipments. The remaining work is a warehouse picker on orders and POs, and transfer documents (a pair of ledger movements).
- **QuickBooks**: `externalRef` exists on accounts and journals, plus `syncedAt` on journals. A sync worker can push posted journals and record the QuickBooks IDs; customers and suppliers would need the same two columns.
- **More customer groups and price lists**: groups and group prices already participate in resolution. Time-boxed promotions can use `discounts` with `startsAt`/`endsAt`.

## Known schema drift

The init migration adds a `pg_trgm` GIN index on `products.name` for fast search. Prisma's schema language cannot express it, so `prisma migrate dev` will offer to drop it. Keep it: create new migrations with `--create-only` and remove the `DROP INDEX "products_name_trgm"` line.
