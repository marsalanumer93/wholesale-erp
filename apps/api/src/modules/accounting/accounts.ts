import { AccountType } from '@prisma/client';

/** Default chart of accounts. `key` is the stable systemKey used by posting rules. */
export const SYSTEM_ACCOUNTS = {
  CASH:                { code: '1000', name: 'Cash on Hand', type: AccountType.ASSET, subtype: 'CASH' },
  BANK:                { code: '1010', name: 'Operating Bank Account', type: AccountType.ASSET, subtype: 'BANK' },
  UNDEPOSITED_FUNDS:   { code: '1020', name: 'Undeposited Funds (checks)', type: AccountType.ASSET, subtype: 'BANK' },
  GATEWAY_CLEARING:    { code: '1030', name: 'Payment Gateway Clearing (Stripe)', type: AccountType.ASSET, subtype: 'BANK' },
  AR:                  { code: '1200', name: 'Accounts Receivable', type: AccountType.ASSET, subtype: 'AR' },
  INVENTORY:           { code: '1300', name: 'Inventory Asset', type: AccountType.ASSET, subtype: 'INVENTORY' },
  SUPPLIER_CREDITS:    { code: '1350', name: 'Supplier Credits Receivable', type: AccountType.ASSET, subtype: 'OTHER_CURRENT' },
  AP:                  { code: '2000', name: 'Accounts Payable', type: AccountType.LIABILITY, subtype: 'AP' },
  GRNI:                { code: '2010', name: 'Goods Received Not Invoiced', type: AccountType.LIABILITY, subtype: 'ACCRUAL' },
  SALES_TAX_PAYABLE:   { code: '2200', name: 'Sales Tax Payable', type: AccountType.LIABILITY, subtype: 'TAX' },
  CUSTOMER_CREDITS:    { code: '2300', name: 'Customer Deposits & Unapplied Credits', type: AccountType.LIABILITY, subtype: 'OTHER_CURRENT' },
  OWNER_EQUITY:        { code: '3000', name: "Owner's Equity", type: AccountType.EQUITY, subtype: 'EQUITY' },
  OPENING_BALANCE:     { code: '3900', name: 'Opening Balance Equity', type: AccountType.EQUITY, subtype: 'EQUITY' },
  RETAINED_EARNINGS:   { code: '3950', name: 'Retained Earnings', type: AccountType.EQUITY, subtype: 'EQUITY' },
  SALES:               { code: '4000', name: 'Sales Revenue', type: AccountType.REVENUE, subtype: 'SALES' },
  SHIPPING_INCOME:     { code: '4100', name: 'Shipping & Delivery Income', type: AccountType.REVENUE, subtype: 'SALES' },
  SALES_RETURNS:       { code: '4500', name: 'Sales Returns & Allowances', type: AccountType.REVENUE, subtype: 'CONTRA' },
  RESTOCKING_FEES:     { code: '4600', name: 'Restocking Fee Income', type: AccountType.REVENUE, subtype: 'OTHER' },
  COGS:                { code: '5000', name: 'Cost of Goods Sold', type: AccountType.COST_OF_GOODS_SOLD, subtype: 'COGS' },
  INVENTORY_SHRINKAGE: { code: '5100', name: 'Inventory Adjustments & Shrinkage', type: AccountType.COST_OF_GOODS_SOLD, subtype: 'COGS' },
  FREIGHT_IN:          { code: '5200', name: 'Freight-In (expensed)', type: AccountType.COST_OF_GOODS_SOLD, subtype: 'COGS' },
  PURCHASE_VARIANCE:   { code: '5300', name: 'Purchase Price Variance', type: AccountType.COST_OF_GOODS_SOLD, subtype: 'COGS' },
  OPERATING_EXPENSES:  { code: '6000', name: 'Operating Expenses', type: AccountType.EXPENSE, subtype: 'OPEX' },
  FREIGHT_OUT:         { code: '6100', name: 'Freight & Delivery Expense', type: AccountType.EXPENSE, subtype: 'OPEX' },
  PAYMENT_FEES:        { code: '6200', name: 'Payment Processing Fees', type: AccountType.EXPENSE, subtype: 'OPEX' },
  RENT:                { code: '6300', name: 'Rent', type: AccountType.EXPENSE, subtype: 'OPEX' },
  PAYROLL:             { code: '6400', name: 'Payroll', type: AccountType.EXPENSE, subtype: 'OPEX' },
  UTILITIES:           { code: '6500', name: 'Utilities', type: AccountType.EXPENSE, subtype: 'OPEX' },
  BAD_DEBT:            { code: '6900', name: 'Bad Debt Expense', type: AccountType.EXPENSE, subtype: 'OPEX' },
} as const;
export type SystemAccount = keyof typeof SYSTEM_ACCOUNTS;

/** Where a received payment lands, by method. */
export const DEPOSIT_ACCOUNT: Record<string, SystemAccount> = {
  CARD: 'GATEWAY_CLEARING', ONLINE_GATEWAY: 'GATEWAY_CLEARING', ACH: 'BANK', BANK_TRANSFER: 'BANK',
  CHECK: 'UNDEPOSITED_FUNDS', CASH: 'CASH', CUSTOMER_CREDIT: 'CUSTOMER_CREDITS',
};
