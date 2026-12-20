/**
 * Modular monolith: each bounded context is a Nest module with explicit
 * imports/exports. Dependency direction (no cycles):
 *
 *   Accounting ← Inventory ← Purchasing
 *        ↑           ↑
 *   Pricing, Credit ← Sales ← Customers / PricingAdmin / Payments ← Storefront
 */
import { Module } from '@nestjs/common';
import { MailService } from './notifications/mail.service';
import { NotificationsService } from './notifications/notifications.service';
import { PostingService } from './accounting/posting.service';
import { LedgerReportsService } from './accounting/ledger-reports.service';
import { AccountingController } from './accounting/accounting.controller';
import { InventoryLedgerService } from './inventory/ledger.service';
import { ReservationService } from './inventory/reservation.service';
import { InventoryService } from './inventory/inventory.service';
import { InventoryController } from './inventory/inventory.controller';
import { PdfService } from './documents/pdf.service';
import { PricingService } from './pricing/pricing.service';
import { PricingController } from './pricing/pricing.controller';
import { CreditService } from './customers/credit.service';
import { CustomersController } from './customers/customers.controller';
import { OrdersService } from './sales/orders.service';
import { BillingService } from './sales/billing.service';
import { FulfillmentService } from './sales/fulfillment.service';
import { ReturnsService } from './sales/returns.service';
import { SalesController } from './sales/sales.controller';
import { PurchasingService } from './purchasing/purchasing.service';
import { PurchasingController } from './purchasing/purchasing.controller';
import { CatalogService } from './catalog/catalog.service';
import { CatalogController } from './catalog/catalog.controller';
import { StripeService } from './payments/stripe.service';
import { PaymentsController } from './payments/payments.controller';
import { StorefrontController } from './storefront/storefront.controller';
import { ReportsService } from './reports/reports.service';
import { ReportsController } from './reports/reports.controller';
import { DashboardController } from './dashboard/dashboard.controller';
import { AuthService } from './auth/auth.service';
import { AuthController } from './auth/auth.controller';
import { AdminController } from './admin/admin.controller';
import { FilesController } from './files/files.controller';
import { StorageService } from './files/storage.service';

@Module({ providers: [MailService, NotificationsService], exports: [MailService, NotificationsService] })
export class NotificationsModule {}

@Module({ providers: [PostingService, LedgerReportsService], controllers: [AccountingController], exports: [PostingService, LedgerReportsService] })
export class AccountingModule {}

@Module({ imports: [AccountingModule], providers: [InventoryLedgerService, ReservationService, InventoryService], controllers: [InventoryController], exports: [InventoryLedgerService, ReservationService, InventoryService] })
export class InventoryModule {}

@Module({ providers: [PdfService], exports: [PdfService] })
export class DocumentsModule {}

@Module({ providers: [PricingService], exports: [PricingService] })
export class PricingModule {}

@Module({ providers: [CreditService], exports: [CreditService] })
export class CreditModule {}

@Module({ providers: [CatalogService], controllers: [CatalogController], exports: [CatalogService] })
export class CatalogModule {}

@Module({ imports: [InventoryModule, AccountingModule, DocumentsModule], providers: [PurchasingService], controllers: [PurchasingController] })
export class PurchasingModule {}

@Module({
  imports: [PricingModule, CreditModule, InventoryModule, AccountingModule, DocumentsModule, NotificationsModule],
  providers: [OrdersService, BillingService, FulfillmentService, ReturnsService], controllers: [SalesController],
  exports: [OrdersService, BillingService, FulfillmentService, ReturnsService],
})
export class SalesModule {}

@Module({ imports: [SalesModule, CreditModule, NotificationsModule], controllers: [CustomersController] })
export class CustomersModule {}

@Module({ imports: [PricingModule, SalesModule], controllers: [PricingController] })
export class PricingAdminModule {}

@Module({ imports: [SalesModule, CreditModule, DocumentsModule], providers: [StripeService], controllers: [PaymentsController], exports: [StripeService] })
export class PaymentsModule {}

@Module({ imports: [PricingModule, SalesModule, CreditModule, PaymentsModule, DocumentsModule, NotificationsModule], controllers: [StorefrontController] })
export class StorefrontModule {}

@Module({ imports: [AccountingModule], providers: [ReportsService], controllers: [ReportsController, DashboardController] })
export class ReportsModule {}

@Module({ imports: [NotificationsModule], providers: [AuthService], controllers: [AuthController], exports: [AuthService] })
export class AuthModule {}

@Module({ imports: [AuthModule], providers: [StorageService], controllers: [AdminController, FilesController] })
export class AdminModule {}

export const FEATURE_MODULES = [
  NotificationsModule, AccountingModule, InventoryModule, DocumentsModule, PricingModule, CreditModule, CatalogModule, PurchasingModule,
  SalesModule, CustomersModule, PricingAdminModule, PaymentsModule, StorefrontModule, ReportsModule, AuthModule, AdminModule,
];
