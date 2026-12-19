/**
 * Single source of truth for granular permissions. Seeded into `permissions`
 * and mapped to default roles below. Roles are editable at runtime; these are
 * only the defaults.
 */
export const PERMISSIONS = {
  // dashboard / reports
  'dashboard.view': 'View dashboard KPIs',
  'reports.sales': 'View sales reports',
  'reports.inventory': 'View inventory reports',
  'reports.purchasing': 'View purchasing reports',
  'reports.financial': 'View financial reports (P&L, AR/AP, tax)',
  'reports.export': 'Export reports to Excel/PDF',
  // catalog
  'product.view': 'View products', 'product.create': 'Create products', 'product.update': 'Edit products',
  'product.archive': 'Archive products', 'product.import': 'Bulk import/export products',
  'product.view_cost': 'See product cost and margin',
  // pricing
  'pricing.view': 'View price lists', 'pricing.manage': 'Manage standard / tier / group prices',
  'pricing.customer_manage': 'Manage customer-specific prices', 'pricing.override': 'Override price on an order line',
  'discount.manage': 'Manage discounts',
  // inventory
  'inventory.view': 'View stock levels and movements', 'inventory.adjust': 'Create stock adjustments',
  'inventory.adjust_approve': 'Approve stock adjustments', 'inventory.count': 'Perform stock counts',
  'inventory.reconcile': 'Reconcile stock counts', 'warehouse.manage': 'Manage warehouses and bin locations',
  // purchasing
  'supplier.view': 'View suppliers', 'supplier.manage': 'Manage suppliers',
  'po.view': 'View purchase orders', 'po.create': 'Create/edit purchase orders', 'po.approve': 'Approve purchase orders',
  'po.receive': 'Receive goods', 'po.return': 'Purchase returns',
  'supplier_invoice.manage': 'Enter supplier bills', 'supplier_payment.manage': 'Pay suppliers',
  // customers
  'customer.view': 'View customers', 'customer.manage': 'Create/edit customers', 'customer.approve': 'Approve business accounts',
  'customer.credit': 'Manage credit limits, terms and holds', 'customer.view_all': 'View all customers (not only assigned)',
  // sales
  'order.view': 'View sales orders', 'order.create': 'Create/edit sales orders', 'order.approve': 'Approve orders',
  'order.cancel': 'Cancel orders', 'order.fulfil': 'Pick / pack / ship', 'invoice.view': 'View invoices',
  'invoice.manage': 'Create/void invoices',
  // shipping
  'shipment.view': 'View shipments', 'shipment.manage': 'Create/dispatch shipments', 'shipment.deliver': 'Confirm delivery',
  // payments
  'payment.view': 'View payments', 'payment.record': 'Record payments', 'payment.refund': 'Issue refunds',
  // returns
  'return.view': 'View returns', 'return.manage': 'Create/inspect returns', 'return.approve': 'Authorize returns',
  // accounting
  'accounting.view': 'View chart of accounts and journals', 'accounting.manage': 'Manual journals, accounts',
  'expense.manage': 'Record expenses',
  // admin
  'user.manage': 'Manage employees and users', 'role.manage': 'Manage roles and permissions',
  'settings.manage': 'Company settings', 'audit.view': 'View audit log',
  // storefront (customer users)
  'store.shop': 'Browse prices and place online orders', 'store.account': 'View own orders, invoices, statements',
} as const;

export type PermissionKey = keyof typeof PERMISSIONS;
const ALL = Object.keys(PERMISSIONS) as PermissionKey[];
const pick = (prefixes: string[], extra: PermissionKey[] = [], exclude: PermissionKey[] = []) =>
  [...new Set([...ALL.filter((p) => prefixes.some((x) => p.startsWith(x))), ...extra])].filter((p) => !exclude.includes(p));

export const DEFAULT_ROLES: Record<string, { name: string; permissions: PermissionKey[] }> = {
  SUPER_ADMIN: { name: 'Super Admin', permissions: ALL.filter((p) => !p.startsWith('store.')) },
  BUSINESS_OWNER: { name: 'Business Owner', permissions: ALL.filter((p) => !p.startsWith('store.') && p !== 'role.manage') },
  OPERATIONS_MANAGER: {
    name: 'Operations Manager',
    permissions: pick(['dashboard.', 'product.', 'inventory.', 'warehouse.', 'po.', 'supplier.', 'order.', 'shipment.', 'return.', 'customer.view', 'invoice.view', 'pricing.view'],
      ['reports.sales', 'reports.inventory', 'reports.purchasing', 'reports.export', 'audit.view'], ['po.approve']),
  },
  SALES_MANAGER: {
    name: 'Sales Manager',
    permissions: pick(['dashboard.', 'customer.', 'pricing.', 'discount.', 'order.', 'invoice.view', 'return.', 'payment.view', 'shipment.view'],
      ['product.view', 'product.view_cost', 'inventory.view', 'reports.sales', 'reports.export']),
  },
  SALES_REP: {
    name: 'Sales Representative',
    permissions: ['dashboard.view', 'customer.view', 'customer.manage', 'pricing.view', 'pricing.override', 'order.view', 'order.create', 'invoice.view',
      'product.view', 'inventory.view', 'return.view', 'return.manage', 'shipment.view', 'payment.view'],
  },
  INVENTORY_MANAGER: {
    name: 'Inventory Manager',
    permissions: pick(['product.', 'inventory.', 'warehouse.', 'shipment.'], ['dashboard.view', 'po.view', 'po.receive', 'order.view', 'order.fulfil', 'return.view', 'return.manage', 'reports.inventory', 'reports.export', 'supplier.view']),
  },
  WAREHOUSE_STAFF: {
    name: 'Warehouse Staff',
    permissions: ['product.view', 'inventory.view', 'inventory.count', 'po.view', 'po.receive', 'order.view', 'order.fulfil', 'shipment.view', 'shipment.manage', 'shipment.deliver', 'return.view'],
  },
  PURCHASING_MANAGER: {
    name: 'Purchasing Manager',
    permissions: pick(['supplier.', 'po.', 'supplier_invoice.'], ['dashboard.view', 'product.view', 'product.view_cost', 'inventory.view', 'reports.purchasing', 'reports.inventory', 'reports.export']),
  },
  ACCOUNTANT: {
    name: 'Accountant',
    permissions: pick(['accounting.', 'expense.', 'payment.', 'invoice.', 'supplier_invoice.', 'supplier_payment.', 'reports.'],
      ['dashboard.view', 'customer.view', 'customer.view_all', 'customer.credit', 'supplier.view', 'po.view', 'order.view', 'return.view', 'product.view', 'product.view_cost', 'inventory.view', 'audit.view']),
  },
  CUSTOMER: { name: 'Customer', permissions: ['store.shop', 'store.account'] },
};
