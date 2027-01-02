import { app, BrowserWindow, ipcMain, dialog } from 'electron'
import { autoUpdater } from 'electron-updater'
import { join } from 'path'
import fs from 'fs'
import os from 'os'
import Database from 'better-sqlite3'

// Initialize SQLite database with unified userData across dev and production
const unifiedUserData = join(app.getPath('appData'), 'novafreshmart-pos');
if (!fs.existsSync(unifiedUserData)) {
  try { fs.mkdirSync(unifiedUserData, { recursive: true }); } catch (_) {}
}
try { app.setPath('userData', unifiedUserData); } catch (_) {}

const dbPath = join(unifiedUserData, 'novafreshmart.db');
const oldDbPath = join(unifiedUserData, 'lunibee.db');
if (!fs.existsSync(dbPath)) {
  const candidates = [
    join(app.getPath('appData'), 'Nova FreshMart', 'novafreshmart.db'),
    join(app.getPath('appData'), 'Electron', 'novafreshmart.db'),
    oldDbPath,
    join(app.getPath('appData'), 'lunibee-pos', 'lunibee.db')
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) {
      try {
        fs.copyFileSync(c, dbPath);
        console.log(`[Database Init] Migrated database from ${c} to ${dbPath}`);
        break;
      } catch (err) {
        console.warn(`[Database Init] Failed to copy from ${c}:`, err);
      }
    }
  }
}
let db = new Database(dbPath, { verbose: console.log })

import { initLocalSchema, startAutoSync, runFullSync, getTerminalConfig, setTerminalConfig, createBranch, createTerminal, updateTerminal, deleteTerminal, getBackofficeOverview, logTerminalActivity, pushUnsyncedData, pullLatestData, pullEmployeesOnly, getRecentSyncLogs, recoverMissingShiftsFromSales } from './syncService'
import { getRemoteStatus, getRemotePool, checkRemoteConnection } from './remoteDb'
import { getSriLankaNowString, toSriLankaYMD } from './dateUtils'
import { initErrorLogger, recordAppError, getAppErrorLogs, clearAppErrorLogs, getLogFilePath, verifyDevPassword } from './errorLogger'

// Initialize error logger immediately to capture any startup or runtime errors
initErrorLogger()

// Initialize offline-first tables & auto-sync
initLocalSchema(db)

function ensureAllSchemaColumns(database: any) {
  const addCol = (table: string, column: string, def: string) => {
    try {
      const info = database.pragma(`table_info(${table})`) as Array<{ name: string }>;
      if (info && info.length > 0 && !info.some((c: any) => c.name.toLowerCase() === column.toLowerCase())) {
        database.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${def};`);
        console.log(`[Schema Migration] Added column ${column} to table ${table}`);
      }
    } catch (e: any) {
      console.warn(`[Schema Migration] Could not add ${column} to ${table}:`, e?.message || e);
    }
  };

  // 1. held_bills
  try {
    database.exec(`
      CREATE TABLE IF NOT EXISTS held_bills (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        cart_data TEXT,
        customer_id INTEGER,
        customer_name TEXT,
        items_json TEXT,
        total REAL DEFAULT 0,
        customer_data TEXT,
        branch_id TEXT DEFAULT 'BR-MAIN',
        terminal_id TEXT DEFAULT 'TERM-01',
        bill_reference TEXT,
        order_type TEXT DEFAULT 'retail',
        table_no TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
    `);
  } catch (_) {}
  addCol('held_bills', 'cart_data', 'TEXT');
  addCol('held_bills', 'customer_id', 'INTEGER');
  addCol('held_bills', 'customer_name', 'TEXT');
  addCol('held_bills', 'items_json', 'TEXT');
  addCol('held_bills', 'total', 'REAL DEFAULT 0');
  addCol('held_bills', 'customer_data', 'TEXT');
  addCol('held_bills', 'branch_id', 'TEXT DEFAULT "BR-MAIN"');
  addCol('held_bills', 'terminal_id', 'TEXT DEFAULT "TERM-01"');
  addCol('held_bills', 'bill_reference', 'TEXT');
  addCol('held_bills', 'order_type', 'TEXT DEFAULT "retail"');
  addCol('held_bills', 'table_no', 'TEXT');
  addCol('held_bills', 'created_at', 'DATETIME DEFAULT CURRENT_TIMESTAMP');

  // 2. invoices
  addCol('invoices', 'items', 'TEXT');
  addCol('invoices', 'discount', 'REAL DEFAULT 0');
  addCol('invoices', 'customer_id', 'INTEGER');
  addCol('invoices', 'sale_type', 'TEXT DEFAULT "SALE"');
  addCol('invoices', 'parent_invoice_id', 'INTEGER');
  addCol('invoices', 'is_refunded', 'INTEGER DEFAULT 0');
  addCol('invoices', 'amount_paid', 'REAL DEFAULT 0');
  addCol('invoices', 'branch_id', 'TEXT DEFAULT "BR-MAIN"');
  addCol('invoices', 'terminal_id', 'TEXT DEFAULT "TERM-01"');
  addCol('invoices', 'order_type', 'TEXT DEFAULT "retail"');
  addCol('invoices', 'table_no', 'TEXT');
  addCol('invoices', 'pricing_type', 'TEXT DEFAULT "retail"');
  addCol('invoices', 'cash_paid', 'REAL DEFAULT 0');
  addCol('invoices', 'card_paid', 'REAL DEFAULT 0');
  addCol('invoices', 'other_paid', 'REAL DEFAULT 0');
  addCol('invoices', 'balance_due', 'REAL DEFAULT 0');
  addCol('invoices', 'change_returned', 'REAL DEFAULT 0');
  addCol('invoices', 'cashier', 'TEXT DEFAULT "Cashier"');
  addCol('invoices', 'customer_name', 'TEXT');
  addCol('invoices', 'customer_phone', 'TEXT');
  addCol('invoices', 'subtotal', 'REAL DEFAULT 0');
  addCol('invoices', 'synced', 'INTEGER DEFAULT 0');

  // 3. invoice_items
  addCol('invoice_items', 'unit', 'TEXT DEFAULT "pc"');
  addCol('invoice_items', 'discount', 'REAL DEFAULT 0');
  addCol('invoice_items', 'variant_id', 'INTEGER');

  // 4. products
  addCol('products', 'category_id', 'INTEGER');
  addCol('products', 'barcode', 'TEXT');
  addCol('products', 'attributes', 'TEXT');
  addCol('products', 'item_code', 'TEXT');
  addCol('products', 'cost_price', 'REAL DEFAULT 0');
  addCol('products', 'wholesale_price', 'REAL DEFAULT 0');
  addCol('products', 'low_stock_alert', 'INTEGER DEFAULT 5');
  addCol('products', 'supplier_id', 'INTEGER');
  addCol('products', 'brand_id', 'INTEGER');
  addCol('products', 'image_data', 'TEXT');
  addCol('products', 'branch_id', 'TEXT DEFAULT "ALL"');
  addCol('products', 'unit', 'TEXT DEFAULT "pc"');
  addCol('products', 'is_scale_item', 'INTEGER DEFAULT 0');
  addCol('products', 'plu', 'TEXT');
  addCol('products', 'quarantine_stock', 'INTEGER DEFAULT 0');
  addCol('products', 'has_variants', 'BOOLEAN DEFAULT 0');
  addCol('products', 'requires_batch', 'BOOLEAN DEFAULT 0');
  addCol('products', 'size', 'TEXT');
  addCol('products', 'color', 'TEXT');
  addCol('products', 'expiry_date', 'TEXT');
  addCol('products', 'synced', 'INTEGER DEFAULT 1');

  try {
    // Clean up products where wholesale_price was incorrectly copied from retail price by legacy sync bug
    database.exec('UPDATE products SET wholesale_price = 0 WHERE wholesale_price = price;');
  } catch (_) {}

  // 5. customers
  try {
    database.exec(`
      CREATE TABLE IF NOT EXISTS customers (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        phone TEXT,
        points INTEGER DEFAULT 0,
        credit_balance REAL DEFAULT 0,
        barcode TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
    `);
  } catch (_) {}
  addCol('customers', 'phone', 'TEXT');
  addCol('customers', 'barcode', 'TEXT');
  addCol('customers', 'points', 'INTEGER DEFAULT 0');
  addCol('customers', 'credit_balance', 'REAL DEFAULT 0');
  addCol('customers', 'created_at', 'DATETIME DEFAULT CURRENT_TIMESTAMP');

  // 6. sessions
  addCol('sessions', 'branch_id', 'TEXT DEFAULT "BR-MAIN"');
  addCol('sessions', 'terminal_id', 'TEXT DEFAULT "TERM-01"');
  addCol('sessions', 'username', 'TEXT');
  addCol('sessions', 'cash_sales', 'REAL DEFAULT 0');
  addCol('sessions', 'card_sales', 'REAL DEFAULT 0');
  addCol('sessions', 'other_sales', 'REAL DEFAULT 0');
  addCol('sessions', 'total_sales', 'REAL DEFAULT 0');
  addCol('sessions', 'total_refunds', 'REAL DEFAULT 0');
  addCol('sessions', 'cash_in', 'REAL DEFAULT 0');
  addCol('sessions', 'cash_out', 'REAL DEFAULT 0');
  addCol('sessions', 'discrepancy', 'REAL DEFAULT 0');
  addCol('sessions', 'actual_cash', 'REAL DEFAULT 0');
  addCol('sessions', 'closing_cash', 'REAL DEFAULT 0');
  addCol('sessions', 'notes', 'TEXT');
  addCol('sessions', 'is_audited', 'INTEGER DEFAULT 0');
  addCol('sessions', 'synced', 'INTEGER DEFAULT 0');
  addCol('sessions', 'remote_id', 'TEXT');

  // Processed database reset events (prevents re-executing or resurrecting wiped data)
  try {
    database.exec(`
      CREATE TABLE IF NOT EXISTS reset_events_processed (
        event_id BIGINT PRIMARY KEY,
        section TEXT NOT NULL,
        processed_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
    `);
  } catch (_) {}

  // 7. shift_handovers
  try {
    database.exec(`
      CREATE TABLE IF NOT EXISTS shift_handovers (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id INTEGER NOT NULL,
        branch_id TEXT DEFAULT 'BR-MAIN',
        terminal_id TEXT DEFAULT 'TERM-01',
        outgoing_cashier TEXT NOT NULL,
        incoming_cashier TEXT NOT NULL,
        shift_started_at DATETIME,
        handover_time DATETIME DEFAULT CURRENT_TIMESTAMP,
        bills_count INTEGER DEFAULT 0,
        cash_sales REAL DEFAULT 0,
        card_sales REAL DEFAULT 0,
        other_sales REAL DEFAULT 0,
        total_sales REAL DEFAULT 0,
        opening_float REAL DEFAULT 0,
        expected_drawer_cash REAL DEFAULT 0,
        counted_cash REAL DEFAULT 0,
        cash_variance REAL DEFAULT 0,
        handover_notes TEXT,
        synced INTEGER DEFAULT 0
      );
    `);
  } catch (_) {}
  addCol('shift_handovers', 'branch_id', 'TEXT DEFAULT "BR-MAIN"');
  addCol('shift_handovers', 'terminal_id', 'TEXT DEFAULT "TERM-01"');
  addCol('shift_handovers', 'synced', 'INTEGER DEFAULT 0');

  // 8. custom_bill_items
  try {
    database.exec(`
      CREATE TABLE IF NOT EXISTS custom_bill_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        invoice_id INTEGER,
        branch_id TEXT DEFAULT 'BR-MAIN',
        terminal_id TEXT DEFAULT 'TERM-01',
        cashier TEXT DEFAULT 'Cashier',
        item_name TEXT NOT NULL,
        quantity REAL NOT NULL DEFAULT 1,
        unit TEXT DEFAULT 'pc',
        unit_price REAL NOT NULL DEFAULT 0,
        total_price REAL NOT NULL DEFAULT 0,
        notes TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
    `);
  } catch (_) {}
  addCol('custom_bill_items', 'branch_id', 'TEXT DEFAULT "BR-MAIN"');
  addCol('custom_bill_items', 'terminal_id', 'TEXT DEFAULT "TERM-01"');
  addCol('custom_bill_items', 'synced', 'INTEGER DEFAULT 0');
  addCol('custom_bill_items', 'remote_id', 'INTEGER');
  try {
    database.exec('DELETE FROM custom_bill_items WHERE invoice_id IS NOT NULL AND invoice_id NOT IN (SELECT id FROM invoices)');
  } catch (_) {}

  // 9. users
  addCol('users', 'pin', 'TEXT');
  addCol('users', 'role', 'TEXT DEFAULT "Cashier"');
  addCol('users', 'permissions', 'TEXT');
  addCol('users', 'branch_id', 'TEXT DEFAULT "ALL"');
  addCol('users', 'phone', 'TEXT');
  addCol('users', 'nic', 'TEXT');
  addCol('users', 'address', 'TEXT');
  addCol('users', 'salary', 'REAL DEFAULT 0');
  addCol('users', 'bank_account', 'TEXT');
  addCol('users', 'allowed_terminals', 'TEXT DEFAULT "ALL"');

  // 10. promotions
  addCol('promotions', 'status', 'TEXT DEFAULT "ACTIVE"');
  addCol('promotions', 'start_date', 'TEXT');
  addCol('promotions', 'end_date', 'TEXT');
  addCol('promotions', 'discount_type', 'TEXT');
  addCol('promotions', 'discount_value', 'REAL DEFAULT 0');

  // 11. vouchers
  addCol('vouchers', 'name', 'TEXT');
  addCol('vouchers', 'claimed_amount', 'REAL DEFAULT 0');
  addCol('vouchers', 'type', 'TEXT DEFAULT "FIXED"');
  addCol('vouchers', 'synced', 'INTEGER DEFAULT 0');
  addCol('vouchers', 'remote_id', 'TEXT');
  addCol('vouchers', 'branch_id', 'TEXT DEFAULT "ALL"');

  // 12. suppliers
  addCol('suppliers', 'contact', 'TEXT');
  addCol('suppliers', 'contact_person', 'TEXT');
  addCol('suppliers', 'phone', 'TEXT');
  addCol('suppliers', 'email', 'TEXT');
  addCol('suppliers', 'address', 'TEXT');
  addCol('suppliers', 'opening_balance', 'REAL DEFAULT 0');
  addCol('suppliers', 'current_balance', 'REAL DEFAULT 0');
  addCol('suppliers', 'synced', 'INTEGER DEFAULT 0');
  addCol('suppliers', 'remote_id', 'TEXT');

  try {
    database.exec(`
      CREATE TABLE IF NOT EXISTS pending_deleted_records (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        table_name TEXT NOT NULL,
        record_id TEXT NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(table_name, record_id)
      );
    `);
  } catch (_) {}

  // 13. purchase_orders & items
  addCol('purchase_orders', 'version', 'INTEGER DEFAULT 1');
  addCol('purchase_orders', 'expected_delivery_date', 'DATETIME');
  addCol('purchase_orders', 'created_by', 'TEXT');
  addCol('purchase_orders', 'approved_by', 'TEXT');
  addCol('purchase_orders', 'supplier_invoice_no', 'TEXT');
  addCol('purchase_orders', 'total_cost', 'REAL DEFAULT 0');
  addCol('purchase_orders', 'total_amount', 'REAL DEFAULT 0');
  addCol('purchase_orders', 'synced', 'INTEGER DEFAULT 0');
  addCol('purchase_orders', 'remote_id', 'TEXT');
  addCol('purchase_order_items', 'synced', 'INTEGER DEFAULT 0');

  // 14. grn & grn_items
  addCol('grn', 'po_id', 'INTEGER');
  addCol('grn', 'supplier_id', 'INTEGER');
  addCol('grn', 'grn_no', 'TEXT');
  addCol('grn', 'grn_number', 'TEXT');
  addCol('grn', 'supplier_invoice_no', 'TEXT');
  addCol('grn', 'received_date', 'TEXT');
  addCol('grn', 'received_at', 'TEXT');
  addCol('grn', 'created_at', 'TEXT');
  addCol('grn', 'status', 'TEXT DEFAULT "RECEIVED"');
  addCol('grn', 'total_amount', 'REAL DEFAULT 0');
  addCol('grn', 'total_cost', 'REAL DEFAULT 0');
  addCol('grn', 'notes', 'TEXT');
  addCol('grn', 'received_by', 'TEXT');
  addCol('grn', 'approved_by', 'TEXT');
  addCol('grn', 'items_json', 'TEXT');
  addCol('grn', 'synced', 'INTEGER DEFAULT 0');
  addCol('grn', 'remote_id', 'TEXT');
  addCol('grn_items', 'variant_id', 'INTEGER');
  addCol('grn_items', 'free_qty', 'INTEGER DEFAULT 0');
  addCol('grn_items', 'effective_cost', 'REAL DEFAULT 0');
  addCol('grn_items', 'new_sale_price', 'REAL');
  addCol('grn_items', 'new_wholesale_price', 'REAL DEFAULT 0');
  addCol('grn_items', 'synced', 'INTEGER DEFAULT 0');
  addCol('grn_items', 'remote_id', 'TEXT');
  addCol('grn_items', 'expiry_date', 'TEXT');
  addCol('grn_items', 'batch_no', 'TEXT');

  // 14b. supplier_payments & product_batches
  addCol('supplier_payments', 'grn_id', 'INTEGER');
  addCol('supplier_payments', 'notes', 'TEXT');
  addCol('supplier_payments', 'created_by', 'TEXT');
  addCol('supplier_payments', 'synced', 'INTEGER DEFAULT 0');
  addCol('supplier_payments', 'remote_id', 'TEXT');
  addCol('supplier_payments', 'updated_at', 'TEXT');

  addCol('product_batches', 'price', 'REAL DEFAULT 0');
  addCol('product_batches', 'wholesale_price', 'REAL DEFAULT 0');
  addCol('product_batches', 'grn_id', 'INTEGER');
  addCol('product_batches', 'created_at', 'DATETIME DEFAULT CURRENT_TIMESTAMP');
  addCol('product_batches', 'synced', 'INTEGER DEFAULT 0');
  addCol('product_batches', 'remote_id', 'TEXT');

  // 15. product_variants
  addCol('product_variants', 'item_code', 'TEXT');
  addCol('product_variants', 'image_data', 'TEXT');
  addCol('product_variants', 'barcode', 'TEXT');
  addCol('product_variants', 'attributes', 'TEXT');
  addCol('product_variants', 'expiry_date', 'TEXT');

  // 16. credit_accounts & credit_transactions
  try {
    database.exec(`
      CREATE TABLE IF NOT EXISTS credit_accounts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        customer_id INTEGER NOT NULL UNIQUE,
        credit_limit REAL DEFAULT 0,
        balance REAL DEFAULT 0,
        status TEXT DEFAULT 'ACTIVE',
        synced INTEGER DEFAULT 0,
        remote_id TEXT
      );
    `);
  } catch (_) {}
  addCol('credit_accounts', 'credit_limit', 'REAL DEFAULT 0');
  addCol('credit_accounts', 'balance', 'REAL DEFAULT 0');
  addCol('credit_accounts', 'status', 'TEXT DEFAULT "ACTIVE"');
  addCol('credit_accounts', 'synced', 'INTEGER DEFAULT 0');
  addCol('credit_accounts', 'remote_id', 'TEXT');

  try {
    database.exec(`
      CREATE TABLE IF NOT EXISTS credit_transactions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        account_id INTEGER NOT NULL,
        type TEXT NOT NULL,
        amount REAL NOT NULL,
        reference_id INTEGER,
        notes TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        synced INTEGER DEFAULT 0,
        remote_id TEXT
      );
    `);
  } catch (_) {}
  addCol('credit_transactions', 'reference_id', 'INTEGER');
  addCol('credit_transactions', 'notes', 'TEXT');
  addCol('credit_transactions', 'synced', 'INTEGER DEFAULT 0');
  addCol('credit_transactions', 'remote_id', 'TEXT');

  // 17. session_transactions
  try {
    database.exec(`
      CREATE TABLE IF NOT EXISTS session_transactions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id INTEGER,
        shift_id TEXT,
        terminal_id TEXT,
        type TEXT NOT NULL,
        amount REAL NOT NULL,
        notes TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        synced INTEGER DEFAULT 0,
        remote_id TEXT
      );
    `);
  } catch (_) {}
  addCol('session_transactions', 'shift_id', 'TEXT');
  addCol('session_transactions', 'terminal_id', 'TEXT');
  addCol('session_transactions', 'synced', 'INTEGER DEFAULT 0');
  addCol('session_transactions', 'remote_id', 'TEXT');
  addCol('sessions', 'cash_in', 'REAL DEFAULT 0');
  addCol('sessions', 'cash_out', 'REAL DEFAULT 0');
  addCol('sessions', 'remote_id', 'TEXT');
}

// NOTE: ensureAllSchemaColumns(db) is called AFTER all table creation below
try { db.exec('ALTER TABLE grn_items ADD COLUMN new_wholesale_price REAL DEFAULT 0'); } catch(e) {}
startAutoSync(db, 30000)

// Setup some basic tables if they don't exist
db.exec(`
  CREATE TABLE IF NOT EXISTS categories (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE
  );
`);

// Ensure fresh supermarket categories and purge old baby shop categories
try {
  const babyCategories = ['Feeding', 'Diapers', 'Baby Clothing', 'Baby Care', 'Toys', 'Nursery', 'Bath', 'Accessories', 'Footwear', 'Gifts'];
  for (const b of babyCategories) {
    db.prepare('DELETE FROM categories WHERE name = ?').run(b);
  }
  const supermarketCategories = [
    'Fruits & Vegetables',
    'Dairy & Chilled',
    'Bakery & Bread',
    'Meat & Seafood',
    'Rice, Grains & Pulses',
    'Spices & Seasonings',
    'Beverages & Drinks',
    'Cooking Oil & Ghee',
    'Snacks & Biscuits',
    'Canned & Packaged',
    'Frozen Foods',
    'Household & Cleaning',
    'Personal Care'
  ];
  for (const name of supermarketCategories) {
    db.prepare('INSERT OR IGNORE INTO categories (name) VALUES (?)').run(name);
  }
} catch (e) {
  console.warn('Supermarket categories seeding error:', e);
}

db.exec(`
  CREATE TABLE IF NOT EXISTS products (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    price REAL NOT NULL,
    stock INTEGER NOT NULL DEFAULT 0,
    category_id INTEGER,
    FOREIGN KEY(category_id) REFERENCES categories(id)
  );

  CREATE TABLE IF NOT EXISTS sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    opened_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    closed_at DATETIME,
    opening_cash REAL DEFAULT 0,
    expected_cash REAL,
    actual_cash REAL,
    status TEXT DEFAULT 'OPEN'
  );

  CREATE TABLE IF NOT EXISTS invoices (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id INTEGER,
    total REAL NOT NULL,
    payment_method TEXT NOT NULL,
    customer_id INTEGER,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(session_id) REFERENCES sessions(id)
  );

  CREATE TABLE IF NOT EXISTS invoice_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    invoice_id INTEGER NOT NULL,
    product_id INTEGER NOT NULL,
    variant_id INTEGER,
    quantity INTEGER NOT NULL,
    price REAL NOT NULL,
    discount REAL DEFAULT 0,
    FOREIGN KEY(invoice_id) REFERENCES invoices(id)
  );

  CREATE TABLE IF NOT EXISTS stock_movements (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    product_id INTEGER NOT NULL,
    variant_id INTEGER,
    quantity INTEGER NOT NULL,
    type TEXT NOT NULL,
    reference_id INTEGER,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS suppliers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    contact TEXT
  );

  CREATE TABLE IF NOT EXISTS purchase_orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    supplier_id INTEGER,
    status TEXT DEFAULT 'DRAFT',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(supplier_id) REFERENCES suppliers(id)
  );

  CREATE TABLE IF NOT EXISTS purchase_order_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    po_id INTEGER NOT NULL,
    product_id INTEGER NOT NULL,
    qty_ordered INTEGER NOT NULL DEFAULT 0,
    unit_cost REAL NOT NULL DEFAULT 0,
    FOREIGN KEY(po_id) REFERENCES purchase_orders(id),
    FOREIGN KEY(product_id) REFERENCES products(id)
  );
  CREATE TABLE IF NOT EXISTS grn (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    po_id INTEGER,
    total_cost REAL NOT NULL,
    received_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(po_id) REFERENCES purchase_orders(id)
  );
  CREATE TABLE IF NOT EXISTS grn_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    grn_id INTEGER NOT NULL,
    product_id INTEGER NOT NULL,
    qty_received INTEGER NOT NULL DEFAULT 0,
    free_qty INTEGER NOT NULL DEFAULT 0,
    unit_cost REAL NOT NULL DEFAULT 0,
    new_sale_price REAL,
    FOREIGN KEY(grn_id) REFERENCES grn(id),
    FOREIGN KEY(product_id) REFERENCES products(id)
  );

  CREATE TABLE IF NOT EXISTS promotions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    status TEXT DEFAULT 'ACTIVE',
    start_date TEXT,
    end_date TEXT,
    discount_type TEXT,
    discount_value REAL
  );

  CREATE TABLE IF NOT EXISTS variants (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    product_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    stock INTEGER NOT NULL DEFAULT 0,
    FOREIGN KEY(product_id) REFERENCES products(id)
  );
`)

// Database Migrations

  try { db.exec('ALTER TABLE vouchers ADD COLUMN claimed_amount REAL DEFAULT 0') } catch(e) {}
  try { db.exec('ALTER TABLE vouchers ADD COLUMN type TEXT DEFAULT "FIXED"') } catch(e) {}
  try { db.exec('ALTER TABLE invoices ADD COLUMN items TEXT') } catch(e) {}
  try { db.exec('ALTER TABLE invoices ADD COLUMN discount REAL DEFAULT 0') } catch(e) {}
  try { db.exec('ALTER TABLE users ADD COLUMN phone TEXT') } catch(e) {}
  try { db.exec('ALTER TABLE users ADD COLUMN nic TEXT') } catch(e) {}
  try { db.exec('ALTER TABLE products ADD COLUMN branch_id TEXT DEFAULT "ALL"') } catch(e) {}
  try { db.exec('ALTER TABLE products ADD COLUMN wholesale_price REAL DEFAULT 0') } catch(e) {}
  try { db.exec('ALTER TABLE products ADD COLUMN unit TEXT DEFAULT "pc"') } catch(e) {}
  try { db.exec('ALTER TABLE products ADD COLUMN is_scale_item INTEGER DEFAULT 0') } catch(e) {}
  try { db.exec('ALTER TABLE products ADD COLUMN plu TEXT') } catch(e) {}
  try { db.exec('ALTER TABLE products ADD COLUMN allow_price_override INTEGER DEFAULT 1') } catch(e) {}
  try { db.exec('ALTER TABLE invoice_items ADD COLUMN unit TEXT DEFAULT "pc"') } catch(e) {}
  try { db.exec('ALTER TABLE users ADD COLUMN address TEXT') } catch(e) {}
  try { db.exec('ALTER TABLE users ADD COLUMN salary REAL DEFAULT 0') } catch(e) {}
  try { db.exec('ALTER TABLE users ADD COLUMN bank_account TEXT') } catch(e) {}
  try { db.exec('ALTER TABLE users ADD COLUMN allowed_terminals TEXT DEFAULT "ALL"') } catch(e) {}
  try { db.exec('ALTER TABLE users ADD COLUMN branch_id TEXT DEFAULT "ALL"') } catch(e) {}
  try { db.exec('ALTER TABLE users ADD COLUMN updated_at DATETIME') } catch(e) {}
  try { db.exec('ALTER TABLE terminals ADD COLUMN is_active INTEGER DEFAULT 1') } catch(e) {}
  try { db.exec("UPDATE products SET unit = 'pc' WHERE unit IS NULL OR unit = '' OR unit GLOB '[0-9]*'") } catch(e) {}
  try { db.exec("UPDATE invoice_items SET unit = 'pc' WHERE unit IS NULL OR unit = '' OR unit GLOB '[0-9]*'") } catch(e) {}
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS user_roles (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT UNIQUE NOT NULL,
        permissions TEXT NOT NULL,
        description TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
    `);
  } catch(e) {}
  try {
    const rolesCount = (db.prepare('SELECT COUNT(*) as count FROM user_roles').get() as any)?.count || 0;
    if (rolesCount === 0) {
      const defaultRoles = [
        {
          name: 'Admin',
          permissions: JSON.stringify(['POS', 'Inventory', 'GRN', 'Reports', 'Customers', 'Suppliers', 'Vouchers', 'Promotions', 'Expenses', 'Branches', 'Settings', 'Users', 'Refunds', 'Discounts', 'Delete Invoice', 'View Invoices', 'Edit Invoices', 'Custom Items', 'Backup Hub']),
          description: 'Full system administrator with unrestricted privileges'
        },
        {
          name: 'Manager',
          permissions: JSON.stringify(['POS', 'Inventory', 'GRN', 'Reports', 'Customers', 'Suppliers', 'Vouchers', 'Promotions', 'Expenses', 'Refunds', 'Discounts', 'View Invoices', 'Edit Invoices', 'Custom Items', 'Backup Hub']),
          description: 'Store manager with operational and reporting authorization'
        },
        {
          name: 'Supervisor',
          permissions: JSON.stringify(['POS', 'Reports', 'Customers', 'Vouchers', 'Promotions', 'Refunds', 'Discounts', 'View Invoices', 'Custom Items']),
          description: 'Shift supervisor with discount and refund approval'
        },
        {
          name: 'Cashier',
          permissions: JSON.stringify(['POS']),
          description: 'Front-desk cashier limited to checkout & billing'
        },
        {
          name: 'Stock Keeper',
          permissions: JSON.stringify(['Inventory', 'Suppliers', 'GRN']),
          description: 'Inventory warehouse staff handling GRN and stock checks'
        }
      ];
      const insertStmt = db.prepare('INSERT OR IGNORE INTO user_roles (name, permissions, description) VALUES (?, ?, ?)');
      for (const r of defaultRoles) {
        insertStmt.run(r.name, r.permissions, r.description);
      }
    }
  } catch(e) {}
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS custom_bill_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        invoice_id INTEGER,
        branch_id TEXT DEFAULT 'BR-MAIN',
        terminal_id TEXT DEFAULT 'TERM-01',
        cashier TEXT DEFAULT 'Cashier',
        item_name TEXT NOT NULL,
        quantity REAL NOT NULL DEFAULT 1,
        unit TEXT DEFAULT 'pc',
        unit_price REAL NOT NULL DEFAULT 0,
        total_price REAL NOT NULL DEFAULT 0,
        notes TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
    `);
  } catch(e) {}
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS shift_handovers (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id INTEGER NOT NULL,
        branch_id TEXT DEFAULT 'BR-MAIN',
        terminal_id TEXT DEFAULT 'TERM-01',
        outgoing_cashier TEXT NOT NULL,
        incoming_cashier TEXT NOT NULL,
        shift_started_at DATETIME,
        handover_time DATETIME DEFAULT CURRENT_TIMESTAMP,
        bills_count INTEGER DEFAULT 0,
        cash_sales REAL DEFAULT 0,
        card_sales REAL DEFAULT 0,
        other_sales REAL DEFAULT 0,
        total_sales REAL DEFAULT 0,
        opening_float REAL DEFAULT 0,
        expected_drawer_cash REAL DEFAULT 0,
        counted_cash REAL DEFAULT 0,
        cash_variance REAL DEFAULT 0,
        handover_notes TEXT,
        synced INTEGER DEFAULT 0
      );
    `);
  } catch(e) {}
  
  db.exec(`
    CREATE TABLE IF NOT EXISTS voucher_restrictions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      voucher_id INTEGER NOT NULL,
      type TEXT NOT NULL, -- 'CATEGORY', 'BRAND', 'PRODUCT'
      target_id INTEGER NOT NULL,
      FOREIGN KEY(voucher_id) REFERENCES vouchers(id)
    )
  `);
    try { db.exec('ALTER TABLE promotions ADD COLUMN status TEXT DEFAULT "ACTIVE"') } catch(e) {}
  try { db.exec('ALTER TABLE promotions ADD COLUMN start_date TEXT') } catch(e) {}
  try { db.exec('ALTER TABLE promotions ADD COLUMN end_date TEXT') } catch(e) {}
  try { db.exec('ALTER TABLE promotions ADD COLUMN discount_type TEXT') } catch(e) {}
  try { db.exec('ALTER TABLE promotions ADD COLUMN discount_value REAL') } catch(e) {}

try {
  db.exec(`
    CREATE TABLE IF NOT EXISTS customers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      phone TEXT,
      points INTEGER DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `)
} catch (e) {}

try {
  db.exec(`
    CREATE TABLE IF NOT EXISTS batches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      product_id INTEGER NOT NULL,
      batch_no TEXT NOT NULL,
      expiry_date DATE NOT NULL,
      quantity INTEGER NOT NULL DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(product_id) REFERENCES products(id)
    );
  `)
} catch (e) {}

try { db.exec('ALTER TABLE products ADD COLUMN category_id INTEGER') } catch (e) {}
try { db.exec('ALTER TABLE products ADD COLUMN barcode TEXT') } catch (e) {}
try { db.exec('ALTER TABLE products ADD COLUMN attributes TEXT') } catch (e) {}
try { db.exec('ALTER TABLE products ADD COLUMN item_code TEXT') } catch (e) {}
try { db.exec('ALTER TABLE products ADD COLUMN cost_price REAL DEFAULT 0') } catch (e) {}
try { db.exec('ALTER TABLE products ADD COLUMN low_stock_alert INTEGER DEFAULT 5') } catch (e) {}
try { db.exec('ALTER TABLE products ADD COLUMN supplier_id INTEGER') } catch (e) {}
try { db.exec('ALTER TABLE products ADD COLUMN image_data TEXT') } catch (e) {}
try { db.exec('ALTER TABLE product_variants ADD COLUMN item_code TEXT') } catch (e) {}
try { db.exec('ALTER TABLE product_variants ADD COLUMN image_data TEXT') } catch (e) {}
try { db.exec('ALTER TABLE purchase_orders ADD COLUMN version INTEGER DEFAULT 1') } catch (e) {}
try { db.exec('ALTER TABLE purchase_orders ADD COLUMN expected_delivery_date DATETIME') } catch (e) {}
try { db.exec('ALTER TABLE purchase_orders ADD COLUMN created_by TEXT') } catch (e) {}
try { db.exec('ALTER TABLE purchase_orders ADD COLUMN approved_by TEXT') } catch (e) {}
try { db.exec('ALTER TABLE purchase_orders ADD COLUMN supplier_invoice_no TEXT') } catch (e) {}


  
  // Supplier Payments & Payables
  db.exec(`
    CREATE TABLE IF NOT EXISTS supplier_payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      supplier_id INTEGER NOT NULL,
      method TEXT NOT NULL, -- CASH, BANK, CHEQUE
      amount REAL NOT NULL,
      reference_no TEXT,
      cheque_date DATE,
      status TEXT DEFAULT 'CLEARED', -- PENDING, CLEARED, BOUNCED
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(supplier_id) REFERENCES suppliers(id)
    )
  `)
  try { db.exec('ALTER TABLE suppliers ADD COLUMN opening_balance REAL DEFAULT 0') } catch (e) {}
  try { db.exec('ALTER TABLE suppliers ADD COLUMN email TEXT') } catch (e) {}
  try { db.exec('ALTER TABLE suppliers ADD COLUMN address TEXT') } catch (e) {}
  try { db.exec('ALTER TABLE grn ADD COLUMN supplier_id INTEGER') } catch (e) {}

  
  // Baby Retail Specifics: Variants and Batches
  try { db.exec('ALTER TABLE products ADD COLUMN has_variants BOOLEAN DEFAULT 0') } catch (e) {}
  try { db.exec('ALTER TABLE products ADD COLUMN requires_batch BOOLEAN DEFAULT 0') } catch (e) {}
  try { db.exec('ALTER TABLE products ADD COLUMN size TEXT') } catch (e) {}
  try { db.exec('ALTER TABLE products ADD COLUMN color TEXT') } catch (e) {}
  try { db.exec('ALTER TABLE products ADD COLUMN expiry_date TEXT') } catch (e) {}
  
  db.exec(`
    CREATE TABLE IF NOT EXISTS product_variants (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      product_id INTEGER NOT NULL,
      sku TEXT UNIQUE,
      barcode TEXT UNIQUE,
      size TEXT,
      color TEXT,
      stock INTEGER DEFAULT 0,
      cost_price REAL NOT NULL,
      price REAL NOT NULL,
      expiry_date TEXT,
      FOREIGN KEY(product_id) REFERENCES products(id) ON DELETE CASCADE
    )
  `)

  db.exec(`
    CREATE TABLE IF NOT EXISTS expenses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      amount REAL NOT NULL,
      category TEXT NOT NULL,
      description TEXT,
      date DATETIME DEFAULT CURRENT_TIMESTAMP,
      created_by TEXT
    )
  `)
  try { db.exec('ALTER TABLE expenses ADD COLUMN branch_id TEXT DEFAULT "BR-MAIN";'); } catch (_) {}
  try { db.exec('ALTER TABLE expenses ADD COLUMN terminal_id TEXT DEFAULT "TERM-01";'); } catch (_) {}
  try { db.exec('ALTER TABLE expenses ADD COLUMN synced INTEGER DEFAULT 0;'); } catch (_) {}
  try { db.exec('ALTER TABLE expenses ADD COLUMN remote_id TEXT;'); } catch (_) {}
  
  db.exec(`
    CREATE TABLE IF NOT EXISTS product_batches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      product_id INTEGER NOT NULL,
      variant_id INTEGER,
      batch_no TEXT NOT NULL,
      mfg_date DATE,
      expiry_date DATE NOT NULL,
      stock INTEGER DEFAULT 0,
      cost_price REAL NOT NULL,
      supplier_id INTEGER,
      FOREIGN KEY(product_id) REFERENCES products(id) ON DELETE CASCADE,
      FOREIGN KEY(variant_id) REFERENCES product_variants(id) ON DELETE CASCADE
    )
  `)

  
  db.exec(`
    CREATE TABLE IF NOT EXISTS held_bills (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      cart_data TEXT NOT NULL,
      customer_id INTEGER,
      customer_name TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `)
  try { db.exec('ALTER TABLE held_bills ADD COLUMN items_json TEXT;'); } catch (_) {}
  try { db.exec('ALTER TABLE held_bills ADD COLUMN total REAL DEFAULT 0;'); } catch (_) {}
  try { db.exec('ALTER TABLE held_bills ADD COLUMN customer_data TEXT;'); } catch (_) {}
  try { db.exec('ALTER TABLE held_bills ADD COLUMN branch_id TEXT DEFAULT "BR-MAIN";'); } catch (_) {}
  try { db.exec('ALTER TABLE held_bills ADD COLUMN terminal_id TEXT DEFAULT "TERM-01";'); } catch (_) {}
  try { db.exec('ALTER TABLE held_bills ADD COLUMN bill_reference TEXT;'); } catch (_) {}
  try { db.exec('ALTER TABLE held_bills ADD COLUMN order_type TEXT DEFAULT "retail";'); } catch (_) {}
  try { db.exec("UPDATE held_bills SET id = 'HOLD-' || rowid WHERE id IS NULL OR id = '';"); } catch (_) {}
  db.exec(`
    CREATE TABLE IF NOT EXISTS vouchers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT UNIQUE NOT NULL,
      amount REAL NOT NULL,
      status TEXT DEFAULT 'ACTIVE',
      expiry_date DATE
    )
  `)

  // Session Transactions
  db.exec(`
    CREATE TABLE IF NOT EXISTS session_transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id INTEGER NOT NULL,
      type TEXT NOT NULL,
      amount REAL NOT NULL,
      notes TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(session_id) REFERENCES sessions(id)
    )
  `)

  // Credit & Settings
  db.exec(`
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    )
  `)
  db.exec(`
    CREATE TABLE IF NOT EXISTS credit_accounts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      customer_id INTEGER NOT NULL UNIQUE,
      credit_limit REAL DEFAULT 0,
      balance REAL DEFAULT 0,
      status TEXT DEFAULT 'ACTIVE',
      FOREIGN KEY(customer_id) REFERENCES customers(id)
    )
  `)
  db.exec(`
    CREATE TABLE IF NOT EXISTS credit_transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      account_id INTEGER NOT NULL,
      type TEXT NOT NULL,
      amount REAL NOT NULL,
      reference_id INTEGER,
      notes TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(account_id) REFERENCES credit_accounts(id)
    )
  `)

  
  // Promotions Engine
  db.exec(`
    CREATE TABLE IF NOT EXISTS promotions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      start_date DATE NOT NULL,
      end_date DATE NOT NULL,
      discount_type TEXT NOT NULL, -- PERCENT, FLAT
      discount_value REAL NOT NULL,
      status TEXT DEFAULT 'ACTIVE'
    )
  `)
  db.exec(`
    CREATE TABLE IF NOT EXISTS promotion_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      promotion_id INTEGER NOT NULL,
      product_id INTEGER NOT NULL,
      required_qty INTEGER DEFAULT 1,
      FOREIGN KEY(promotion_id) REFERENCES promotions(id),
      FOREIGN KEY(product_id) REFERENCES products(id)
    )
  `)

  
  // GRN & 3-Way Matching
  db.exec(`
    CREATE TABLE IF NOT EXISTS grn (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      po_id INTEGER NOT NULL,
      supplier_id INTEGER NOT NULL,
      grn_no TEXT UNIQUE,
      supplier_invoice_no TEXT,
      received_date DATETIME DEFAULT CURRENT_TIMESTAMP,
      status TEXT DEFAULT 'RECEIVED',
      total_amount REAL,
      FOREIGN KEY(po_id) REFERENCES purchase_orders(id),
      FOREIGN KEY(supplier_id) REFERENCES suppliers(id)
    )
  `)
  db.exec(`
    CREATE TABLE IF NOT EXISTS grn_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      grn_id INTEGER NOT NULL,
      product_id INTEGER NOT NULL,
      variant_id INTEGER,
      expected_qty INTEGER,
      received_qty INTEGER NOT NULL,
      cost_price REAL NOT NULL,
      free_qty INTEGER DEFAULT 0,
      FOREIGN KEY(grn_id) REFERENCES grn(id),
      FOREIGN KEY(product_id) REFERENCES products(id)
    )
  `)

  // Enterprise Stock Ledger
db.exec(`
  CREATE TABLE IF NOT EXISTS inventory_ledger (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    product_id INTEGER NOT NULL,
    transaction_type TEXT NOT NULL,
    reference_id INTEGER,
    qty_change INTEGER NOT NULL,
    balance_after INTEGER NOT NULL,
    unit_cost REAL,
    notes TEXT,
    created_by TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(product_id) REFERENCES products(id)
  )
`)

try { db.exec('ALTER TABLE products ADD COLUMN quarantine_stock INTEGER DEFAULT 0') } catch (e) {}
try { db.exec('ALTER TABLE variants ADD COLUMN barcode TEXT') } catch (e) {}
try { db.exec('ALTER TABLE variants ADD COLUMN attributes TEXT') } catch (e) {}

try { db.exec('ALTER TABLE invoices ADD COLUMN customer_id INTEGER') } catch (e) {}
try { db.exec('ALTER TABLE invoices ADD COLUMN sale_type TEXT DEFAULT "SALE"') } catch (e) {}

try { db.exec('ALTER TABLE invoices ADD COLUMN parent_invoice_id INTEGER') } catch (e) {}
try { db.exec('ALTER TABLE invoices ADD COLUMN is_refunded INTEGER DEFAULT 0') } catch (e) {}
try { db.exec('ALTER TABLE credit_transactions ADD COLUMN reference_id INTEGER') } catch (e) {}
try { db.exec('ALTER TABLE vouchers ADD COLUMN name TEXT') } catch (e) {}
  try { db.exec('ALTER TABLE customers ADD COLUMN barcode TEXT') } catch (e) {}

try { db.exec("UPDATE invoices SET sale_type = 'REFUND' WHERE total < 0 AND (sale_type IS NULL OR sale_type = 'SALE')") } catch (e) {}



  
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT NOT NULL UNIQUE,
        pin TEXT NOT NULL,
        role TEXT NOT NULL,
        permissions TEXT NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
      CREATE TABLE IF NOT EXISTS employees (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        nic TEXT,
        phone TEXT,
        basic_salary REAL DEFAULT 0,
        status TEXT DEFAULT 'Active',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
    `);
    
    const adminCheck = db.prepare('SELECT count(*) as count FROM users').get() as any;
    if (adminCheck.count === 0) {
      db.prepare('INSERT INTO users (username, pin, role, permissions) VALUES (?, ?, ?, ?)').run('Admin', 'Kosala70100@', 'Admin', JSON.stringify(['POS', 'Inventory', 'Reports', 'Settings', 'Users']));
    }
  } catch (e) {
    console.error('Users table error', e);
  }


    // Brands & Sub-categories
  db.exec(`
    CREATE TABLE IF NOT EXISTS brands (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE
    )
  `)
  try { db.exec('ALTER TABLE categories ADD COLUMN parent_id INTEGER REFERENCES categories(id)') } catch (e) {}
  try { db.exec('ALTER TABLE products ADD COLUMN brand_id INTEGER REFERENCES brands(id)') } catch (e) {}
  try { db.exec('ALTER TABLE products ADD COLUMN supplier_id INTEGER REFERENCES suppliers(id)') } catch (e) {}
  try { db.exec('ALTER TABLE products ADD COLUMN item_code TEXT UNIQUE') } catch (e) {}
  try { db.exec('ALTER TABLE product_variants ADD COLUMN expiry_date TEXT') } catch (e) {}
  try { 
    db.exec(`
      INSERT INTO inventory_ledger (product_id, transaction_type, qty_change, balance_after, notes, created_by, created_at, synced)
      SELECT id, 'ADJUSTMENT', stock, stock, 'Opening Stock (Backfill)', 'System', '${getSriLankaNowString()}', 0
      FROM products
      WHERE stock > 0 AND id NOT IN (SELECT DISTINCT product_id FROM inventory_ledger)
    `);
  } catch (e) {}

  // Seed basic categories if empty
const catCount = db.prepare('SELECT COUNT(*) as count FROM categories').get() as {count: number}
if (catCount.count === 0) {
  const insertCat = db.prepare('INSERT INTO categories (name) VALUES (?)')
  const cats = ['Feeding', 'Diapers', 'Baby Clothing', 'Baby Care', 'Toys', 'Nursery', 'Bath', 'Accessories', 'Footwear', 'Gifts']
  db.transaction(() => {
    for (const cat of cats) insertCat.run(cat)
  })()
}

// ============================================================
// FINAL SCHEMA MIGRATION - runs AFTER all CREATE TABLE blocks
// This ensures all columns exist on EXISTING databases too
// ============================================================
ensureAllSchemaColumns(db);

// Extra explicit migrations that ensureAllSchemaColumns might miss on old DBs
try { db.exec('ALTER TABLE invoices ADD COLUMN branch_id TEXT DEFAULT "BR-MAIN"') } catch(e) {}
try { db.exec('ALTER TABLE invoices ADD COLUMN terminal_id TEXT DEFAULT "TERM-01"') } catch(e) {}
try { db.exec('ALTER TABLE invoices ADD COLUMN remote_id TEXT') } catch(e) {}
try { db.exec('ALTER TABLE invoices ADD COLUMN invoice_no TEXT') } catch(e) {}
try { db.exec('ALTER TABLE invoices ADD COLUMN order_type TEXT DEFAULT "takeaway"') } catch(e) {}
try { db.exec('ALTER TABLE invoices ADD COLUMN table_no TEXT') } catch(e) {}
try { db.exec('ALTER TABLE invoices ADD COLUMN pricing_type TEXT DEFAULT "retail"') } catch(e) {}
try { db.exec('ALTER TABLE invoices ADD COLUMN subtotal REAL DEFAULT 0') } catch(e) {}
try { db.exec('ALTER TABLE invoices ADD COLUMN cash_paid REAL DEFAULT 0') } catch(e) {}
try { db.exec('ALTER TABLE invoices ADD COLUMN card_paid REAL DEFAULT 0') } catch(e) {}
try { db.exec('ALTER TABLE invoices ADD COLUMN other_paid REAL DEFAULT 0') } catch(e) {}
try { db.exec('ALTER TABLE invoices ADD COLUMN balance_due REAL DEFAULT 0') } catch(e) {}
try { db.exec('ALTER TABLE invoices ADD COLUMN change_returned REAL DEFAULT 0') } catch(e) {}
try { db.exec('ALTER TABLE invoices ADD COLUMN cashier TEXT DEFAULT "Cashier"') } catch(e) {}
try { db.exec('ALTER TABLE invoices ADD COLUMN customer_name TEXT') } catch(e) {}
try { db.exec('ALTER TABLE invoices ADD COLUMN customer_phone TEXT') } catch(e) {}
try { db.exec('ALTER TABLE invoices ADD COLUMN amount_paid REAL DEFAULT 0') } catch(e) {}
try { db.exec('ALTER TABLE invoices ADD COLUMN synced INTEGER DEFAULT 0') } catch(e) {}

try { db.exec('ALTER TABLE sessions ADD COLUMN branch_id TEXT DEFAULT "BR-MAIN"') } catch(e) {}
try { db.exec('ALTER TABLE sessions ADD COLUMN terminal_id TEXT DEFAULT "TERM-01"') } catch(e) {}
try { db.exec('ALTER TABLE sessions ADD COLUMN username TEXT') } catch(e) {}
try { db.exec('ALTER TABLE sessions ADD COLUMN cash_sales REAL DEFAULT 0') } catch(e) {}
try { db.exec('ALTER TABLE sessions ADD COLUMN card_sales REAL DEFAULT 0') } catch(e) {}
try { db.exec('ALTER TABLE sessions ADD COLUMN other_sales REAL DEFAULT 0') } catch(e) {}
try { db.exec('ALTER TABLE sessions ADD COLUMN total_sales REAL DEFAULT 0') } catch(e) {}
try { db.exec('ALTER TABLE sessions ADD COLUMN total_refunds REAL DEFAULT 0') } catch(e) {}
try { db.exec('ALTER TABLE sessions ADD COLUMN cash_in REAL DEFAULT 0') } catch(e) {}
try { db.exec('ALTER TABLE sessions ADD COLUMN cash_out REAL DEFAULT 0') } catch(e) {}
try { db.exec('ALTER TABLE sessions ADD COLUMN discrepancy REAL DEFAULT 0') } catch(e) {}
try { db.exec('ALTER TABLE sessions ADD COLUMN synced INTEGER DEFAULT 0') } catch(e) {}
try { db.exec('ALTER TABLE sessions ADD COLUMN opened_at DATETIME DEFAULT CURRENT_TIMESTAMP') } catch(e) {}

try { db.exec('ALTER TABLE products ADD COLUMN synced INTEGER DEFAULT 1') } catch(e) {}
try { db.exec('ALTER TABLE products ADD COLUMN allow_price_override INTEGER DEFAULT 1') } catch(e) {}

try { db.exec('ALTER TABLE customers ADD COLUMN synced INTEGER DEFAULT 0') } catch(e) {}
try { db.exec('ALTER TABLE customers ADD COLUMN remote_id TEXT') } catch(e) {}
try { db.exec('ALTER TABLE customers ADD COLUMN credit_balance REAL DEFAULT 0') } catch(e) {}

try { db.exec('ALTER TABLE vouchers ADD COLUMN synced INTEGER DEFAULT 0') } catch(e) {}
try { db.exec('ALTER TABLE vouchers ADD COLUMN remote_id TEXT') } catch(e) {}
try { db.exec('ALTER TABLE vouchers ADD COLUMN branch_id TEXT DEFAULT "ALL"') } catch(e) {}

try { db.exec('ALTER TABLE categories ADD COLUMN synced INTEGER DEFAULT 0') } catch(e) {}
try { db.exec('ALTER TABLE categories ADD COLUMN color TEXT DEFAULT "#059669"') } catch(e) {}
try { db.exec('ALTER TABLE categories ADD COLUMN icon TEXT DEFAULT "Folder"') } catch(e) {}

try { db.exec('ALTER TABLE shift_handovers ADD COLUMN synced INTEGER DEFAULT 0') } catch(e) {}
try { db.exec('ALTER TABLE shift_handovers ADD COLUMN branch_id TEXT DEFAULT "BR-MAIN"') } catch(e) {}
try { db.exec('ALTER TABLE shift_handovers ADD COLUMN terminal_id TEXT DEFAULT "TERM-01"') } catch(e) {}

// Self-healing for 0-total invoices and sessions in local SQLite
function healZeroInvoicesAndSessions(database: any) {
  try {
    const zeroRows = database.prepare(`
      SELECT id, invoice_no, session_id, total, subtotal, discount, items, payment_method, cash_paid, sale_type
      FROM invoices
      WHERE (total = 0 OR total IS NULL) AND items IS NOT NULL AND items != ''
    `).all();

    if (zeroRows.length > 0) {
      console.log(`[Self-Healing] Found ${zeroRows.length} zero-total invoices in local SQLite. Healing...`);
      const affectedSessionIds = new Set<number>();

      for (const inv of zeroRows) {
        let items: any[] = [];
        try { items = typeof inv.items === 'string' ? JSON.parse(inv.items) : (inv.items || []); } catch (_) {}
        if (!Array.isArray(items) || items.length === 0) continue;

        let itemsSum = 0;
        let itemsDiscount = 0;
        for (const it of items) {
          itemsSum += Number(it.price || 0) * Number(it.quantity || 1);
          itemsDiscount += Number(it.discount || 0);
        }
        const totalDiscount = Number(inv.discount || 0) + itemsDiscount;
        const newTotal = Math.max(0, itemsSum - totalDiscount);

        if (newTotal > 0 && String(inv.sale_type).toUpperCase() !== 'REFUND') {
          console.log(`[Self-Healing] Healing invoice #${inv.id} (${inv.invoice_no}) to Rs. ${newTotal}`);
          database.prepare(`
            UPDATE invoices 
            SET total = ?, 
                subtotal = ?, 
                cash_paid = CASE WHEN UPPER(payment_method) = 'CASH' AND (cash_paid = 0 OR cash_paid IS NULL) THEN ? ELSE cash_paid END,
                synced = 0 
            WHERE id = ?
          `).run(newTotal, itemsSum, newTotal, inv.id);

          if (inv.session_id) affectedSessionIds.add(Number(inv.session_id));
        }
      }

      // Recompute shift session sales for affected sessions
      for (const sId of affectedSessionIds) {
        try {
          database.prepare(`
            UPDATE sessions SET
              total_sales = (SELECT COALESCE(SUM(total), 0) FROM invoices WHERE session_id = ? AND (sale_type = 'SALE' OR sale_type = 'sale' OR total > 0)),
              cash_sales = (SELECT COALESCE(SUM(CASE WHEN UPPER(payment_method) = 'CASH' THEN (CASE WHEN total > 0 THEN total ELSE cash_paid END) ELSE 0 END), 0) FROM invoices WHERE session_id = ?),
              card_sales = (SELECT COALESCE(SUM(CASE WHEN UPPER(payment_method) = 'CARD' THEN (CASE WHEN total > 0 THEN total ELSE card_paid END) ELSE 0 END), 0) FROM invoices WHERE session_id = ?),
              other_sales = (SELECT COALESCE(SUM(CASE WHEN UPPER(payment_method) NOT IN ('CASH', 'CARD') THEN (CASE WHEN total > 0 THEN total ELSE other_paid END) ELSE 0 END), 0) FROM invoices WHERE session_id = ?),
              expected_cash = opening_cash + (SELECT COALESCE(SUM(CASE WHEN UPPER(payment_method) = 'CASH' THEN (CASE WHEN total > 0 THEN total ELSE cash_paid END) ELSE 0 END), 0) FROM invoices WHERE session_id = ?) + COALESCE(cash_in, 0) - COALESCE(cash_out, 0),
              synced = 0
            WHERE id = ?
          `).run(sId, sId, sId, sId, sId, sId);
          console.log(`[Self-Healing] Recomputed local session #${sId} totals.`);
        } catch (err) {
          console.warn(`[Self-Healing] Failed to recompute session #${sId}:`, err);
        }
      }
    }
  } catch (err: any) {
    console.warn('[Self-Healing] healZeroInvoicesAndSessions error:', err?.message || err);
  }
}
healZeroInvoicesAndSessions(db);

try {
  db.exec(`
    CREATE TABLE IF NOT EXISTS branches (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      code TEXT,
      address TEXT,
      phone TEXT,
      is_active INTEGER DEFAULT 1,
      updated_at TEXT
    );
    CREATE TABLE IF NOT EXISTS terminals (
      id TEXT PRIMARY KEY,
      branch_id TEXT NOT NULL,
      name TEXT NOT NULL,
      device_info TEXT,
      last_active TEXT,
      current_user TEXT,
      status TEXT DEFAULT 'offline'
    );
    CREATE TABLE IF NOT EXISTS terminal_config (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);
} catch(e) {}
try { db.exec('ALTER TABLE terminals ADD COLUMN is_active INTEGER DEFAULT 1') } catch(e) {}

// IPC Handlers
ipcMain.handle('get-printers', async (event) => {
  return await event.sender.getPrintersAsync();
});

ipcMain.handle('print-silent', async (event, printerName) => {
  return new Promise((resolve, reject) => {
    event.sender.print({
      silent: !!printerName,
      deviceName: printerName || undefined,
      margins: { marginType: 'none' }
    }, (success, failureReason) => {
      if (!success) reject(new Error(failureReason));
      else resolve(true);
    });
  });
});

ipcMain.handle('print-invoice', async (_, { printerName, html, styles }) => {
  return new Promise((resolve, reject) => {
    let printWindow: BrowserWindow | null = new BrowserWindow({
      show: false,
      webPreferences: { nodeIntegration: false, contextIsolation: true }
    });

    const htmlContent = `
      <!DOCTYPE html>
      <html>
        <head>
          <meta charset="UTF-8">
          ${styles || ''}
          <style>
            @page { margin: 0; size: 80mm auto; }
            body { 
              margin: 0; padding: 0; 
              width: 80mm; 
              font-family: monospace; 
              color: black;
              background: white;
            }
          </style>
        </head>
        <body>${html}</body>
      </html>
    `;

    printWindow.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(htmlContent));

    printWindow.webContents.on('did-finish-load', () => {
      printWindow!.webContents.print({
        silent: !!printerName,
        deviceName: printerName || undefined,
        margins: { marginType: 'none' },
        pageSize: { width: 80000, height: 297000 } // Micro-meters, width is ~80mm
      }, (success, errorType) => {
        if (!success) reject(new Error(errorType));
        else resolve(true);
        printWindow?.close();
        printWindow = null;
      });
    });
  });
});

ipcMain.handle('get-categories', async () => {
  try {
    const isOnline = await checkRemoteConnection(1500);
    if (isOnline) {
      const pool = getRemotePool();
      const [remoteCats]: any = await pool.query('SELECT * FROM novafreshmart_categories ORDER BY CAST(id AS UNSIGNED), id ASC');
      if (Array.isArray(remoteCats) && remoteCats.length > 0) {
        // Deduplicate remote categories by name to ensure no duplicate names can ever be returned
        const catMap = new Map<string, any>();
        for (const rc of remoteCats) {
          if (!rc.name || !rc.name.trim()) continue;
          const key = rc.name.trim().toLowerCase();
          if (!catMap.has(key)) {
            catMap.set(key, rc);
          }
        }
        const deduped = Array.from(catMap.values());

        // Sync deduplicated categories into local SQLite safely
        try {
          db.transaction(() => {
            for (const rc of deduped) {
              const numId = Number(rc.id);
              const cleanName = rc.name.trim();
              if (!isNaN(numId) && numId > 0) {
                const existingByName: any = db.prepare('SELECT id FROM categories WHERE LOWER(TRIM(name)) = LOWER(?)').get(cleanName);
                if (existingByName) {
                  db.prepare('UPDATE categories SET color = ?, icon = ?, remote_id = ? WHERE id = ?').run(rc.color || '', rc.icon || '', String(rc.id), existingByName.id);
                } else {
                  db.prepare('INSERT OR IGNORE INTO categories (id, name, color, icon, remote_id) VALUES (?, ?, ?, ?, ?)').run(numId, cleanName, rc.color || '', rc.icon || '', String(rc.id));
                }
              }
            }
          })();
        } catch (_) {}

        // Return clean categories mapped to valid local SQLite IDs
        return deduped.map((c: any) => {
          const localCat: any = db.prepare('SELECT id FROM categories WHERE LOWER(TRIM(name)) = LOWER(?)').get(c.name.trim());
          return {
            id: localCat ? localCat.id : (Number(c.id) || c.id),
            name: c.name.trim(),
            color: c.color || '',
            icon: c.icon || ''
          };
        });
      }
    }
  } catch (err: any) {
    console.warn('[get-categories] Remote fallback to local:', err.message);
  }
  return db.prepare('SELECT * FROM categories ORDER BY name ASC').all();
})
  ipcMain.handle('add-category', async (_, { name, parent_id }) => {
    const res = db.prepare('INSERT INTO categories (name, parent_id) VALUES (?, ?)').run(name, parent_id || null);
    try {
      const isOnline = await checkRemoteConnection(2000);
      if (isOnline) {
        const pool = getRemotePool();
        await pool.query('INSERT INTO novafreshmart_categories (id, name, color, icon, updated_at) VALUES (?, ?, "", "", NOW()) ON DUPLICATE KEY UPDATE name = VALUES(name), updated_at = NOW()', [String(res.lastInsertRowid), name]);
        await pool.query('INSERT INTO novafreshmart_settings (key_name, value_text, updated_at) VALUES (\'catalog_last_updated\', NOW(), NOW()) ON DUPLICATE KEY UPDATE value_text = NOW(), updated_at = NOW()').catch(() => {});
      }
    } catch (e: any) {
      console.warn('[add-category] Remote push error:', e.message);
    }
    broadcastCatalogUpdated();
    return res;
  })
  ipcMain.handle('delete-category', async (_, id) => {
    const res = db.prepare('DELETE FROM categories WHERE id = ?').run(id);
    try {
      const isOnline = await checkRemoteConnection(2000);
      if (isOnline) {
        const pool = getRemotePool();
        await pool.query('DELETE FROM novafreshmart_categories WHERE id = ?', [String(id)]);
        await pool.query('INSERT INTO novafreshmart_settings (key_name, value_text, updated_at) VALUES (\'catalog_last_updated\', NOW(), NOW()) ON DUPLICATE KEY UPDATE value_text = NOW(), updated_at = NOW()').catch(() => {});
      }
    } catch (e: any) {
      console.warn('[delete-category] Remote delete error:', e.message);
    }
    broadcastCatalogUpdated();
    return res;
  })

  ipcMain.handle('get-invoice-by-id', (_, rawId) => {
    const str = String(rawId || '').trim();
    const num = parseInt(str.replace(/^(INV-?|REF-?|EXC-?|0+)/i, ''), 10);
    return db.prepare(`
      SELECT * FROM invoices 
      WHERE id = ? 
         OR invoice_no = ? 
         OR remote_id = ? 
         OR invoice_no = ? 
         OR remote_id = ?
      ORDER BY id DESC LIMIT 1
    `).get(isNaN(num) ? -1 : num, str, str, `INV-${str}`, `INV-${num}`);
  })

  ipcMain.handle('process-refund', async (_, { invoiceId, refundAmount, items }) => {
    const addProd = db.prepare('UPDATE products SET stock = stock + @qty WHERE id = @id');
    const addVar = db.prepare('UPDATE product_variants SET stock = stock + @qty WHERE id = @vid');
    
    db.transaction(() => {
      // Restore stock for refunded items (only if not damaged)
      for (const item of items) {
        if (!item.is_damaged && item.return_condition !== 'damage') {
          addProd.run({ qty: item.qtyToRefund, id: item.id });
          if (item.variantId) addVar.run({ qty: item.qtyToRefund, vid: item.variantId });
        }
      }
      
      db.prepare('UPDATE invoices SET total = total - ?, amount_paid = amount_paid - ? WHERE id = ?').run(refundAmount, refundAmount, invoiceId);
    })();

    try {
      const isOnline = await checkRemoteConnection(2000);
      if (isOnline) {
        const pool = getRemotePool();
        const nowSriLanka = getSriLankaNowString();
        for (const item of items) {
          if (!item.is_damaged && item.return_condition !== 'damage' && item.qtyToRefund > 0) {
            await pool.query('UPDATE novafreshmart_products SET stock = stock + ?, updated_at = NOW() WHERE id = ?', [Number(item.qtyToRefund), String(item.id)]).catch(() => {});
            await pool.query(`
              INSERT INTO novafreshmart_inventory_ledger 
                (product_id, transaction_type, reference_id, qty_change, balance_after, unit_cost, notes, created_by, created_at)
              VALUES (?, 'REFUND', ?, ?, (SELECT stock FROM novafreshmart_products WHERE id = ?), NULL, ?, 'Supervisor', ?)
            `, [String(item.id), `INV-${invoiceId}`, Number(item.qtyToRefund), String(item.id), `Direct Refund for INV-${invoiceId}`, nowSriLanka]).catch(() => {});
          } else if (item.is_damaged || item.return_condition === 'damage') {
            await pool.query(`
              INSERT INTO novafreshmart_inventory_ledger 
                (product_id, transaction_type, reference_id, qty_change, balance_after, unit_cost, notes, created_by, created_at)
              VALUES (?, 'DAMAGE', ?, 0, (SELECT stock FROM novafreshmart_products WHERE id = ?), NULL, ?, 'Supervisor', ?)
            `, [String(item.id), `INV-${invoiceId}`, `Damaged Return for INV-${invoiceId}`, nowSriLanka]).catch(() => {});
          }
        }
        await pool.query("INSERT INTO novafreshmart_settings (key_name, value_text, updated_at) VALUES ('catalog_last_updated', NOW(), NOW()) ON DUPLICATE KEY UPDATE value_text = NOW(), updated_at = NOW()").catch(() => {});
      }
    } catch (_) {}

    broadcastCatalogUpdated();
    return true;
  })
  ipcMain.handle('delete-invoice', async (_, payload) => {
    const id = typeof payload === 'object' ? payload.id : payload;
    const restoreStock = typeof payload === 'object' ? payload.restoreStock : true;
    try {
      let invToDelete: any = null;
      try {
        invToDelete = db.prepare('SELECT * FROM invoices WHERE id = ? OR remote_id = ? OR invoice_no = ?').get(id, id, id);
      } catch (_) {}

      const pool = getRemotePool();
      let shiftIdToRecalc: string | null = null;
      let branchIdForShift: string = 'BR-MAIN';
      let terminalIdForShift: string = 'TERM-01';
      let remoteSaleIdToDelete: string | null = null;
      let invoiceNoToDelete: string | null = null;

      if (invToDelete) {
        const config = getTerminalConfig(db);
        const bId = invToDelete?.branch_id || config.current_branch_id || 'BR-MAIN';
        const tId = invToDelete?.terminal_id || config.current_terminal_id || 'TERM-01';
        remoteSaleIdToDelete = invToDelete?.remote_id || `INV-${bId}-${tId}-${invToDelete.id}`;
        invoiceNoToDelete = invToDelete?.invoice_no || null;
        shiftIdToRecalc = invToDelete.session_id ? String(invToDelete.session_id) : null;
        branchIdForShift = bId;
        terminalIdForShift = tId;

        db.transaction(() => {
          if (restoreStock && invToDelete.items) {
            try {
              const items = typeof invToDelete.items === 'string' ? JSON.parse(invToDelete.items) : (invToDelete.items || []);
              for (const item of items) {
                try { db.prepare('UPDATE products SET stock = stock + ? WHERE id = ?').run(item.quantity || item.qty || 1, item.id); } catch(e) {}
                try { if (item.variantId) db.prepare('UPDATE product_variants SET stock = stock + ? WHERE id = ?').run(item.quantity || item.qty || 1, item.variantId); } catch(e) {}
              }
            } catch(e) {}
          }

          try { db.prepare('DELETE FROM inventory_ledger WHERE reference_id = ?').run(invToDelete.id); } catch(e) {}
          try { db.prepare('DELETE FROM custom_bill_items WHERE invoice_id = ?').run(invToDelete.id); } catch(e) {}

          // Reverse any credit charge linked to this deleted invoice
          try {
            const invNoLike = invoiceNoToDelete ? `%${invoiceNoToDelete}%` : '';
            const txRows: any[] = db.prepare(`
              SELECT id, account_id, amount, type, remote_id
              FROM credit_transactions
              WHERE reference_id = ?
                 OR notes = ?
                 OR notes = ?
                 ${invNoLike ? 'OR notes LIKE ?' : ''}
            `).all(...(invNoLike
              ? [invToDelete.id, `Credit Sale INV-${invToDelete.id}`, `Credit Sale ${invToDelete.invoice_no}`, invNoLike]
              : [invToDelete.id, `Credit Sale INV-${invToDelete.id}`, `Credit Sale ${invToDelete.invoice_no}`]
            ));

            if (txRows.length > 0) {
              for (const tx of txRows) {
                const amt = Number(tx.amount || 0);
                if (String(tx.type || '').toUpperCase() === 'CHARGE' && amt > 0) {
                  db.prepare('UPDATE credit_accounts SET balance = MAX(0, balance - ?), synced = 0 WHERE id = ?').run(amt, tx.account_id);
                } else if (String(tx.type || '').toUpperCase() === 'REFUND' && amt > 0) {
                  db.prepare('UPDATE credit_accounts SET balance = balance + ?, synced = 0 WHERE id = ?').run(amt, tx.account_id);
                }
                db.prepare('DELETE FROM credit_transactions WHERE id = ?').run(tx.id);
              }
            } else if (String(invToDelete.payment_method || '').toUpperCase() === 'CREDIT' && invToDelete.customer_id) {
              const acct: any = db.prepare('SELECT id FROM credit_accounts WHERE customer_id = ?').get(invToDelete.customer_id);
              if (acct) {
                const amt = Math.abs(Number(invToDelete.total || 0));
                if (amt > 0) {
                  db.prepare('UPDATE credit_accounts SET balance = MAX(0, balance - ?), synced = 0 WHERE id = ?').run(amt, acct.id);
                }
              }
            }
          } catch (credErr: any) {
            console.warn('[Delete Invoice] Credit reversal warning:', credErr?.message);
          }

          db.prepare('DELETE FROM invoices WHERE id = ?').run(invToDelete.id);

          // Adjust local session sales totals
          if (invToDelete.session_id) {
            try {
              const t = Number(invToDelete.total || 0);
              const cp = Number(invToDelete.cash_paid || (invToDelete.payment_method === 'Cash' ? t : 0));
              db.prepare(`
                UPDATE sessions 
                SET total_sales = MAX(0, COALESCE(total_sales, 0) - ?),
                    expected_cash = MAX(0, COALESCE(expected_cash, opening_cash) - ?),
                    synced = 0
                WHERE id = ?
              `).run(t, cp, invToDelete.session_id);
            } catch (_) {}
          }
        })();

        // Clean remote MariaDB
        try {
          await pool.query('DELETE FROM novafreshmart_custom_bill_items WHERE invoice_id = ? OR invoice_id = ?', [String(invToDelete.id), remoteSaleIdToDelete]);
          await pool.query('DELETE FROM novafreshmart_sale_items WHERE sale_id = ? OR sale_id = ?', [remoteSaleIdToDelete, invoiceNoToDelete || remoteSaleIdToDelete]);
          await pool.query('DELETE FROM novafreshmart_sales WHERE id = ? OR invoice_no = ?', [remoteSaleIdToDelete, invoiceNoToDelete || remoteSaleIdToDelete]);
          await pool.query('INSERT INTO novafreshmart_deleted_records (table_name, record_id) VALUES (?, ?)', ['invoices', remoteSaleIdToDelete]);
          if (invoiceNoToDelete && invoiceNoToDelete !== remoteSaleIdToDelete) {
            await pool.query('INSERT INTO novafreshmart_deleted_records (table_name, record_id) VALUES (?, ?)', ['invoices', invoiceNoToDelete]);
          }
          // Best-effort remote credit reversal
          try {
            const [remTxs]: any = await pool.query(
              'SELECT id, account_id, amount, type FROM novafreshmart_credit_transactions WHERE reference_id = ? OR notes LIKE ? OR notes LIKE ?',
              [String(invToDelete.id), `%INV-${invToDelete.id}%`, invoiceNoToDelete ? `%${invoiceNoToDelete}%` : `%INV-${invToDelete.id}%`]
            );
            if (Array.isArray(remTxs)) {
              for (const rtx of remTxs) {
                const amt = Number(rtx.amount || 0);
                if (String(rtx.type || '').toUpperCase() === 'CHARGE' && amt > 0) {
                  await pool.query('UPDATE novafreshmart_credit_accounts SET balance = GREATEST(0, balance - ?) WHERE id = ?', [amt, rtx.account_id]).catch(() => {});
                }
                await pool.query('DELETE FROM novafreshmart_credit_transactions WHERE id = ?', [rtx.id]).catch(() => {});
              }
            }
          } catch (_) {}
          if (restoreStock && invToDelete.items) {
            try {
              const items = typeof invToDelete.items === 'string' ? JSON.parse(invToDelete.items) : (invToDelete.items || []);
              for (const item of items) {
                const qty = Number(item.quantity || item.qty || 1);
                if (qty > 0 && (item.id || item.barcode)) {
                  await pool.query('UPDATE novafreshmart_products SET stock = stock + ?, updated_at = NOW() WHERE id = ? OR (barcode = ? AND barcode IS NOT NULL AND barcode != "")', [qty, String(item.id || ''), String(item.barcode || '')]).catch(() => {});
                }
              }
              await pool.query("INSERT INTO novafreshmart_settings (key_name, value_text, updated_at) VALUES ('catalog_last_updated', NOW(), NOW()) ON DUPLICATE KEY UPDATE value_text = NOW(), updated_at = NOW()").catch(() => {});
            } catch (_) {}
          }
        } catch (remErr: any) {
          console.warn('[Delete Invoice] Remote delete error:', remErr?.message);
        }
      } else {
        // Not in local SQLite: find and delete from MariaDB directly
        try {
          const [remSales]: any = await pool.query('SELECT * FROM novafreshmart_sales WHERE id = ? OR invoice_no = ?', [String(id), String(id)]);
          if (remSales && remSales.length > 0) {
            const rs = remSales[0];
            shiftIdToRecalc = rs.shift_id ? String(rs.shift_id) : null;
            branchIdForShift = rs.branch_id || 'BR-MAIN';
            terminalIdForShift = rs.terminal_id || 'TERM-01';
            remoteSaleIdToDelete = rs.id;

            await pool.query('DELETE FROM novafreshmart_custom_bill_items WHERE invoice_id = ? OR invoice_id = ?', [rs.id, rs.invoice_no]);
            await pool.query('DELETE FROM novafreshmart_sale_items WHERE sale_id = ?', [rs.id]);
            await pool.query('DELETE FROM novafreshmart_sales WHERE id = ?', [rs.id]);
            await pool.query('INSERT INTO novafreshmart_deleted_records (table_name, record_id) VALUES (?, ?)', ['invoices', rs.id]);

            // Best-effort remote credit reversal
            try {
              const [remTxs]: any = await pool.query(
                'SELECT id, account_id, amount, type FROM novafreshmart_credit_transactions WHERE reference_id = ? OR notes LIKE ?',
                [String(rs.id), rs.invoice_no ? `%${rs.invoice_no}%` : `%${rs.id}%`]
              );
              if (Array.isArray(remTxs)) {
                for (const rtx of remTxs) {
                  const amt = Number(rtx.amount || 0);
                  if (String(rtx.type || '').toUpperCase() === 'CHARGE' && amt > 0) {
                    await pool.query('UPDATE novafreshmart_credit_accounts SET balance = GREATEST(0, balance - ?) WHERE id = ?', [amt, rtx.account_id]).catch(() => {});
                  }
                  await pool.query('DELETE FROM novafreshmart_credit_transactions WHERE id = ?', [rtx.id]).catch(() => {});
                }
              }
            } catch (_) {}
          }
        } catch (remErr: any) {
          console.warn('[Delete Invoice] Direct remote delete error:', remErr?.message);
        }
      }

      // Recompute remote shift sales totals if shift exists
      if (shiftIdToRecalc) {
        try {
          const [shiftSums]: any = await pool.query(`
            SELECT 
              COUNT(*) as bill_count,
              COALESCE(SUM(total), 0) as total_sales,
              COALESCE(SUM(cash_paid), 0) as cash_sales,
              COALESCE(SUM(card_paid), 0) as card_sales
            FROM novafreshmart_sales
            WHERE shift_id = ?
          `, [shiftIdToRecalc]);
          if (shiftSums && shiftSums.length > 0) {
            await pool.query(`
              UPDATE novafreshmart_terminal_shifts SET
                total_sales = ?,
                cash_sales = ?,
                card_sales = ?,
                expected_cash = opening_cash + ? + COALESCE(cash_in, 0) - COALESCE(cash_out, 0)
              WHERE id = ? OR id = ?
            `, [
              shiftSums[0].total_sales,
              shiftSums[0].cash_sales,
              shiftSums[0].card_sales,
              shiftSums[0].cash_sales,
              shiftIdToRecalc,
              `SH-${branchIdForShift}-${terminalIdForShift}-${shiftIdToRecalc}`
            ]);
          }
        } catch (sErr: any) {
          console.warn('[Delete Invoice] Could not recompute remote shift:', sErr?.message);
        }
      }

      try {
        BrowserWindow.getAllWindows().forEach(w => {
          w.webContents.send('invoice-deleted', { id, remoteId: remoteSaleIdToDelete });
          w.webContents.send('sync-data-updated');
        });
      } catch (_) {}

      return { success: true };
    } catch(e) {
      console.error('delete-invoice error:', e);
      throw e;
    }
  });

  ipcMain.handle('update-invoice', async (_, payload: {
    id: number | string;
    items?: any[];
    payment_method?: string;
    customer_name?: string;
    customer_phone?: string;
    cashier?: string;
    pricing_type?: string;
    discount?: number;
    subtotal?: number;
    total?: number;
    notes?: string;
  }) => {
    try {
      let inv: any = null;
      try {
        inv = db.prepare('SELECT * FROM invoices WHERE id = ? OR remote_id = ? OR invoice_no = ?').get(payload.id, payload.id, payload.id);
      } catch (_) {}

      const pool = getRemotePool();
      let remoteSuccess = false;

      // Case 1: Invoice exists only in central MariaDB (e.g. Backoffice/Server terminal editing another terminal's bill)
      if (!inv) {
        let remoteSale: any = null;
        try {
          const [rows]: any = await pool.query('SELECT * FROM novafreshmart_sales WHERE id = ? OR invoice_no = ?', [String(payload.id), String(payload.id)]);
          if (rows && rows.length > 0) {
            remoteSale = rows[0];
          }
        } catch (remErr: any) {
          console.warn('[update-invoice] Failed to query remote sale:', remErr?.message);
        }

        if (!remoteSale) {
          throw new Error('Invoice not found locally or in cloud database');
        }

        const payment_method = payload.payment_method !== undefined ? payload.payment_method : remoteSale.payment_method;
        const customer_name = payload.customer_name !== undefined ? payload.customer_name : remoteSale.customer_name;
        const customer_phone = payload.customer_phone !== undefined ? payload.customer_phone : remoteSale.customer_phone;
        const cashier = payload.cashier !== undefined ? payload.cashier : remoteSale.cashier;
        const pricing_type = payload.pricing_type !== undefined ? payload.pricing_type : remoteSale.pricing_type;
        const discount = payload.discount !== undefined ? Number(payload.discount) : Number(remoteSale.discount || 0);
        const total = payload.total !== undefined ? Number(payload.total) : Number(remoteSale.total || 0);
        const subtotal = payload.subtotal !== undefined ? Number(payload.subtotal) : Number(remoteSale.subtotal || total);
        const itemsJson = Array.isArray(payload.items) ? JSON.stringify(payload.items) : (remoteSale.items_json || '[]');

        const upperPmRemote = String(payment_method || '').trim().toUpperCase();
        const isSplitRemote = upperPmRemote.includes('SPLIT');
        const nextCashPaid = isSplitRemote ? Number(remoteSale.cash_paid || 0) : (upperPmRemote === 'CASH' ? total : 0);
        const nextCardPaid = isSplitRemote ? Number(remoteSale.card_paid || 0) : (upperPmRemote === 'CARD' ? total : 0);
        const nextOtherPaid = isSplitRemote ? Number(remoteSale.other_paid || 0) : (upperPmRemote !== 'CASH' && upperPmRemote !== 'CARD' ? total : 0);
        const nextChangeReturned = isSplitRemote ? Number(remoteSale.change_returned || 0) : 0;
        const nextBalanceDue = isSplitRemote ? Number(remoteSale.balance_due || 0) : (upperPmRemote === 'CREDIT' ? total : 0);

        await pool.query(`
          UPDATE novafreshmart_sales SET
            items_json = ?,
            payment_method = ?,
            customer_name = ?,
            customer_phone = ?,
            cashier = ?,
            pricing_type = ?,
            discount = ?,
            subtotal = ?,
            total = ?,
            cash_paid = ?,
            card_paid = ?,
            other_paid = ?,
            change_returned = ?,
            balance_due = ?,
            synced_at = CURRENT_TIMESTAMP
          WHERE id = ? OR invoice_no = ?
        `, [
          itemsJson, payment_method, customer_name, customer_phone, cashier, pricing_type, discount, subtotal, total,
          nextCashPaid, nextCardPaid, nextOtherPaid, nextChangeReturned, nextBalanceDue,
          remoteSale.id, remoteSale.invoice_no
        ]);

        // Recompute remote shift sales totals if shift_id is present
        if (remoteSale.shift_id) {
          try {
            const [shiftSums]: any = await pool.query(`
              SELECT 
                COUNT(*) as bill_count,
                COALESCE(SUM(total), 0) as total_sales,
                COALESCE(SUM(cash_paid), 0) as cash_sales,
                COALESCE(SUM(card_paid), 0) as card_sales
              FROM novafreshmart_sales
              WHERE shift_id = ?
            `, [remoteSale.shift_id]);
            if (shiftSums && shiftSums.length > 0) {
              await pool.query(`
                UPDATE novafreshmart_terminal_shifts SET
                  total_sales = ?,
                  cash_sales = ?,
                  card_sales = ?,
                  expected_cash = opening_cash + ? + COALESCE(cash_in, 0) - COALESCE(cash_out, 0)
                WHERE id = ? OR id = ?
              `, [
                shiftSums[0].total_sales,
                shiftSums[0].cash_sales,
                shiftSums[0].card_sales,
                shiftSums[0].cash_sales,
                remoteSale.shift_id,
                `SH-${remoteSale.branch_id || 'BR-MAIN'}-${remoteSale.terminal_id || 'TERM-01'}-${remoteSale.shift_id}`
              ]);
            }
          } catch (shiftErr: any) {
            console.warn('[update-invoice] Could not recompute remote shift:', shiftErr?.message);
          }
        }

        remoteSuccess = true;

        try {
          BrowserWindow.getAllWindows().forEach(w => {
            w.webContents.send('invoice-updated', { id: remoteSale.id, invoice_no: remoteSale.invoice_no });
            w.webContents.send('sync-data-updated');
          });
        } catch (_) {}

        return { success: true, remoteSuccess: true };
      }

      // Case 2: Invoice exists in local SQLite
      const payment_method = payload.payment_method !== undefined ? payload.payment_method : inv.payment_method;
      const customer_name = payload.customer_name !== undefined ? payload.customer_name : inv.customer_name;
      const customer_phone = payload.customer_phone !== undefined ? payload.customer_phone : inv.customer_phone;
      const cashier = payload.cashier !== undefined ? payload.cashier : inv.cashier;
      const pricing_type = payload.pricing_type !== undefined ? payload.pricing_type : inv.pricing_type;
      const discount = payload.discount !== undefined ? Number(payload.discount) : Number(inv.discount || 0);
      const total = payload.total !== undefined ? Number(payload.total) : Number(inv.total || 0);
      const subtotal = payload.subtotal !== undefined ? Number(payload.subtotal) : Number(inv.subtotal || total);

      let itemsJson = inv.items;

      // Handle item updates and inventory stock adjustments
      if (Array.isArray(payload.items)) {
        itemsJson = JSON.stringify(payload.items);
        let oldItems: any[] = [];
        try {
          oldItems = typeof inv.items === 'string' ? JSON.parse(inv.items || '[]') : (inv.items || []);
        } catch (_) {}

        // Map product old quantities
        const oldQtyMap = new Map<string, { qty: number; id: number; variantId?: number; name: string }>();
        for (const it of oldItems) {
          const pid = Number(it.id || it.product_id || 0);
          const vid = Number(it.variantId || it.variant_id || 0);
          const key = `${pid}_${vid}`;
          const cur = oldQtyMap.get(key) || { qty: 0, id: pid, variantId: vid, name: it.name || it.product_name || 'Item' };
          cur.qty += Number(it.quantity || it.qty || 0);
          oldQtyMap.set(key, cur);
        }

        // Map product new quantities
        const newQtyMap = new Map<string, { qty: number; id: number; variantId?: number; name: string }>();
        for (const it of payload.items) {
          const pid = Number(it.id || it.product_id || 0);
          const vid = Number(it.variantId || it.variant_id || 0);
          const key = `${pid}_${vid}`;
          const cur = newQtyMap.get(key) || { qty: 0, id: pid, variantId: vid, name: it.name || it.product_name || 'Item' };
          cur.qty += Number(it.quantity || it.qty || 0);
          newQtyMap.set(key, cur);
        }

        const allKeys = new Set([...oldQtyMap.keys(), ...newQtyMap.keys()]);
        const nowSriLanka = getSriLankaNowString();
        const ledgerStmt = db.prepare('INSERT INTO inventory_ledger (product_id, transaction_type, reference_id, qty_change, balance_after, unit_cost, notes, created_by, created_at, synced) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)');

        for (const key of allKeys) {
          const oldInfo = oldQtyMap.get(key) || { qty: 0, id: 0, variantId: 0, name: '' };
          const newInfo = newQtyMap.get(key) || { qty: 0, id: 0, variantId: 0, name: '' };
          const pid = oldInfo.id || newInfo.id;
          const vid = oldInfo.variantId || newInfo.variantId;
          const diff = oldInfo.qty - newInfo.qty; // diff > 0 => items removed, restore stock. diff < 0 => items added, deduct stock.

          if (diff !== 0 && pid > 0) {
            try {
              if (vid) {
                db.prepare('UPDATE product_variants SET stock = stock + ? WHERE id = ?').run(diff, vid);
                db.prepare('UPDATE products SET stock = stock + ? WHERE id = ?').run(diff, pid);
              } else {
                db.prepare('UPDATE products SET stock = stock + ? WHERE id = ?').run(diff, pid);
              }
              const p: any = db.prepare('SELECT stock, cost_price FROM products WHERE id = ?').get(pid);
              ledgerStmt.run(
                pid,
                diff > 0 ? 'ADJUSTMENT_IN' : 'ADJUSTMENT_OUT',
                inv.id,
                diff,
                p?.stock || 0,
                p?.cost_price || 0,
                `Invoice #${inv.invoice_no || inv.id} edited (${oldInfo.name}): Qty ${oldInfo.qty} -> ${newInfo.qty}`,
                cashier || 'Admin',
                nowSriLanka
              );
            } catch (stockErr) {
              console.warn('[update-invoice] Stock adjustment error:', stockErr);
            }
          }
        }
      }

      const upperPmLocal = String(payment_method || '').trim().toUpperCase();
      const prevUpperPmLocal = String(inv.payment_method || '').trim().toUpperCase();
      const isSplitLocal = upperPmLocal.includes('SPLIT');
      const oldCashPaid = Number(inv.cash_paid || (prevUpperPmLocal === 'CASH' ? Number(inv.total || 0) : 0));
      const nextCashPaidLocal = isSplitLocal ? Number(inv.cash_paid || 0) : (upperPmLocal === 'CASH' ? total : 0);
      const nextCardPaidLocal = isSplitLocal ? Number(inv.card_paid || 0) : (upperPmLocal === 'CARD' ? total : 0);
      const nextOtherPaidLocal = isSplitLocal ? Number(inv.other_paid || 0) : (upperPmLocal !== 'CASH' && upperPmLocal !== 'CARD' ? total : 0);
      const nextChangeReturnedLocal = isSplitLocal ? Number(inv.change_returned || 0) : 0;
      const nextBalanceDueLocal = isSplitLocal ? Number(inv.balance_due || 0) : (upperPmLocal === 'CREDIT' ? total : 0);

      db.prepare(`
        UPDATE invoices SET
          items = ?,
          payment_method = ?,
          customer_name = ?,
          customer_phone = ?,
          cashier = ?,
          pricing_type = ?,
          discount = ?,
          subtotal = ?,
          total = ?,
          cash_paid = ?,
          card_paid = ?,
          other_paid = ?,
          change_returned = ?,
          balance_due = ?,
          synced = 0
        WHERE id = ?
      `).run(
        itemsJson, payment_method, customer_name, customer_phone, cashier, pricing_type, discount, subtotal, total,
        nextCashPaidLocal, nextCardPaidLocal, nextOtherPaidLocal, nextChangeReturnedLocal, nextBalanceDueLocal,
        inv.id
      );

      // If changed FROM Credit to a non-Credit payment method, reverse the credit charge
      if (prevUpperPmLocal === 'CREDIT' && upperPmLocal !== 'CREDIT') {
        try {
          const invNoLike = inv.invoice_no ? `%${inv.invoice_no}%` : '';
          const txRows: any[] = db.prepare(`
            SELECT id, account_id, amount, type
            FROM credit_transactions
            WHERE reference_id = ?
               OR notes = ?
               ${invNoLike ? 'OR notes LIKE ?' : ''}
          `).all(...(invNoLike ? [inv.id, `Credit Sale INV-${inv.id}`, invNoLike] : [inv.id, `Credit Sale INV-${inv.id}`]));
          for (const tx of txRows) {
            const amt = Number(tx.amount || 0);
            if (String(tx.type || '').toUpperCase() === 'CHARGE' && amt > 0) {
              db.prepare('UPDATE credit_accounts SET balance = MAX(0, balance - ?), synced = 0 WHERE id = ?').run(amt, tx.account_id);
            }
            db.prepare('DELETE FROM credit_transactions WHERE id = ?').run(tx.id);
          }
        } catch (credErr: any) {
          console.warn('[update-invoice] Credit reversal warning:', credErr?.message);
        }
      }

      // Adjust session totals if total or cash_paid changed
      const totalDelta = total - Number(inv.total || 0);
      const cashDelta = nextCashPaidLocal - oldCashPaid;
      if (inv.session_id && (Math.abs(totalDelta) > 0.001 || Math.abs(cashDelta) > 0.001)) {
        try {
          db.prepare(`
            UPDATE sessions 
            SET total_sales = MAX(0, COALESCE(total_sales, 0) + ?),
                expected_cash = MAX(0, COALESCE(expected_cash, opening_cash) + ?),
                synced = 0
            WHERE id = ?
          `).run(totalDelta, cashDelta, inv.session_id);
        } catch (_) {}
      }

      // Also update remote MariaDB if online
      try {
        const remoteId = inv.remote_id;
        const invoiceNo = inv.invoice_no;

        if (remoteId || invoiceNo) {
          await pool.query(`
            UPDATE novafreshmart_sales SET
              items_json = ?,
              payment_method = ?,
              customer_name = ?,
              customer_phone = ?,
              cashier = ?,
              pricing_type = ?,
              discount = ?,
              subtotal = ?,
              total = ?,
              cash_paid = ?,
              card_paid = ?,
              other_paid = ?,
              change_returned = ?,
              balance_due = ?,
              synced_at = CURRENT_TIMESTAMP
            WHERE id = ? OR invoice_no = ?
          `, [
            itemsJson, payment_method, customer_name, customer_phone, cashier, pricing_type, discount, subtotal, total,
            nextCashPaidLocal, nextCardPaidLocal, nextOtherPaidLocal, nextChangeReturnedLocal, nextBalanceDueLocal,
            remoteId || '', invoiceNo || ''
          ]);

          db.prepare('UPDATE invoices SET synced = 1 WHERE id = ?').run(inv.id);
          remoteSuccess = true;

          // Recompute shift totals in MariaDB if session_id exists
          if (inv.session_id) {
            try {
              const [shiftSums]: any = await pool.query(`
                SELECT 
                  COUNT(*) as bill_count,
                  COALESCE(SUM(total), 0) as total_sales,
                  COALESCE(SUM(cash_paid), 0) as cash_sales,
                  COALESCE(SUM(card_paid), 0) as card_sales
                FROM novafreshmart_sales
                WHERE shift_id = ?
              `, [String(inv.session_id)]);
              if (shiftSums && shiftSums.length > 0) {
                const config = getTerminalConfig(db);
                const bId = inv.branch_id || config.current_branch_id || 'BR-MAIN';
                const tId = inv.terminal_id || config.current_terminal_id || 'TERM-01';
                await pool.query(`
                  UPDATE novafreshmart_terminal_shifts SET
                    total_sales = ?,
                    cash_sales = ?,
                    card_sales = ?,
                    expected_cash = opening_cash + ? + COALESCE(cash_in, 0) - COALESCE(cash_out, 0)
                  WHERE id = ? OR id = ?
                `, [
                  shiftSums[0].total_sales,
                  shiftSums[0].cash_sales,
                  shiftSums[0].card_sales,
                  shiftSums[0].cash_sales,
                  String(inv.session_id),
                  `SH-${bId}-${tId}-${inv.session_id}`
                ]);
              }
            } catch (sErr: any) {
              console.warn('[update-invoice] Could not recompute remote shift:', sErr?.message);
            }
          }
        }
      } catch (remErr: any) {
        console.warn('[Update Invoice] Remote update failed or offline:', remErr.message);
      }

      try {
        BrowserWindow.getAllWindows().forEach(w => {
          w.webContents.send('invoice-updated', { id: inv.id, invoice_no: inv.invoice_no });
          w.webContents.send('sync-data-updated');
        });
      } catch (_) {}

      return { success: true, remoteSuccess };
    } catch (err: any) {
      console.error('update-invoice error:', err);
      return { success: false, error: err.message };
    }
  });
  ipcMain.handle('get-brands', async () => {
    try {
      const isOnline = await checkRemoteConnection(1500);
      if (isOnline) {
        const pool = getRemotePool();
        const [remoteBrands]: any = await pool.query('SELECT * FROM novafreshmart_brands ORDER BY name ASC');
        if (Array.isArray(remoteBrands) && remoteBrands.length > 0) {
          setTimeout(() => {
            try {
              const insBrand = db.prepare('INSERT INTO brands (id, name) VALUES (@id, @name) ON CONFLICT(id) DO UPDATE SET name = excluded.name');
              db.transaction(() => {
                for (const rb of remoteBrands) {
                  const numId = Number(rb.id);
                  if (!isNaN(numId) && numId > 0) insBrand.run({ id: numId, name: rb.name });
                }
              })();
            } catch (_) {}
          }, 10);
          return remoteBrands.map((b: any) => ({
            id: Number(b.id) || b.id,
            name: b.name
          }));
        }
      }
    } catch (err: any) {
      console.warn('[get-brands] Remote fallback to local:', err.message);
    }
    return db.prepare('SELECT * FROM brands').all()
  })
  ipcMain.handle('add-brand', async (_, name) => {
    const res = db.prepare('INSERT INTO brands (name) VALUES (?)').run(name);
    try {
      const isOnline = await checkRemoteConnection(2000);
      if (isOnline) {
        const pool = getRemotePool();
        await pool.query('INSERT INTO novafreshmart_brands (id, name, updated_at) VALUES (?, ?, NOW()) ON DUPLICATE KEY UPDATE name = VALUES(name), updated_at = NOW()', [String(res.lastInsertRowid), name]);
        await pool.query("INSERT INTO novafreshmart_settings (key_name, value_text, updated_at) VALUES ('catalog_last_updated', NOW(), NOW()) ON DUPLICATE KEY UPDATE value_text = NOW(), updated_at = NOW()").catch(() => {});
      }
    } catch (e: any) {
      console.warn('[add-brand] Remote push error:', e.message);
    }
    broadcastCatalogUpdated();
    return res;
  })
  ipcMain.handle('delete-brand', async (_, id) => {
    const res = db.prepare('DELETE FROM brands WHERE id = ?').run(id);
    try {
      const isOnline = await checkRemoteConnection(2000);
      if (isOnline) {
        const pool = getRemotePool();
        await pool.query('DELETE FROM novafreshmart_brands WHERE id = ?', [String(id)]);
        await pool.query('INSERT INTO novafreshmart_deleted_records (table_name, record_id) VALUES (?, ?)', ['brands', String(id)]).catch(() => {});
        await pool.query("INSERT INTO novafreshmart_settings (key_name, value_text, updated_at) VALUES ('catalog_last_updated', NOW(), NOW()) ON DUPLICATE KEY UPDATE value_text = NOW(), updated_at = NOW()").catch(() => {});
      }
    } catch (e: any) {
      console.warn('[delete-brand] Remote delete error:', e.message);
    }
    broadcastCatalogUpdated();
    return res;
  })

  ipcMain.on('window-min', () => mainWindow?.minimize())
  ipcMain.on('window-max', () => {
    if (mainWindow?.isMaximized()) mainWindow.unmaximize()
    else mainWindow?.maximize()
  })
  ipcMain.on('window-close', () => mainWindow?.close())



  ipcMain.handle('get-products-advanced', async () => {
    try {
      let products: any[] = db.prepare("SELECT p.*, COALESCE(c.name, 'General') as category_name FROM products p LEFT JOIN categories c ON p.category_id = c.id ORDER BY p.name ASC").all();

      // If local cache is empty (e.g. brand new installation), pull from cloud once
      if (products.length === 0) {
        try {
          const isOnline = await checkRemoteConnection(2000);
          if (isOnline) {
            await pullLatestData(db);
            products = db.prepare("SELECT p.*, COALESCE(c.name, 'General') as category_name FROM products p LEFT JOIN categories c ON p.category_id = c.id ORDER BY p.name ASC").all();
          }
        } catch (_) {}
      }

      let variants: any[] = [];
      try { variants = db.prepare('SELECT * FROM product_variants').all() as any[]; } catch (_) {}
      let batches: any[] = [];
      try {
        batches = db.prepare(`
          SELECT * FROM product_batches
          ORDER BY CASE WHEN expiry_date IS NULL OR TRIM(expiry_date) = '' THEN 1 ELSE 0 END, expiry_date ASC, id ASC
        `).all() as any[];
      } catch (_) {}

      const variantMap = new Map<number, any[]>()
      for (const v of variants as any[]) {
        const arr = variantMap.get(v.product_id) || []
        arr.push(v)
        variantMap.set(v.product_id, arr)
      }

      const batchMap = new Map<number, any[]>()
      for (const b of batches as any[]) {
        const arr = batchMap.get(b.product_id) || []
        arr.push(b)
        batchMap.set(b.product_id, arr)
      }
      
      return products.map((p: any) => ({
        ...p,
        variants: variantMap.get(p.id) || [],
        batches: batchMap.get(p.id) || []
      }))
    } catch (e) {
      console.error('GET_PRODUCTS_ERROR:', e)
      throw e;
    }
  })

  let catalogBroadcastTimer: NodeJS.Timeout | null = null;
  function broadcastCatalogUpdated() {
    if (catalogBroadcastTimer) clearTimeout(catalogBroadcastTimer);
    catalogBroadcastTimer = setTimeout(() => {
      catalogBroadcastTimer = null;
      try {
        BrowserWindow.getAllWindows().forEach(w => {
          if (!w.isDestroyed()) {
            w.webContents.send('products-updated');
            w.webContents.send('sync-data-updated');
          }
        });
      } catch (_) {}
    }, 250);
  }

  function getEarliestActiveBatchExpiry(productId: number): string | null {
    try {
      const row: any = db.prepare(`
        SELECT expiry_date FROM product_batches
        WHERE product_id = ? AND stock > 0 AND expiry_date IS NOT NULL AND TRIM(expiry_date) != ''
        ORDER BY expiry_date ASC, id ASC LIMIT 1
      `).get(productId);
      return row?.expiry_date || null;
    } catch (_) {
      return null;
    }
  }

  async function pushBatchRowToRemote(batchId: number) {
    try {
      const isOnline = await checkRemoteConnection(2000);
      if (!isOnline) return;
      const b: any = db.prepare('SELECT * FROM product_batches WHERE id = ?').get(batchId);
      if (!b) return;
      const pool = getRemotePool();
      const batchRemoteId = b.remote_id || `BATCH-${b.product_id}-${b.id}`;
      await pool.query(`
        INSERT INTO novafreshmart_product_batches (
          id, product_id, variant_id, batch_no, mfg_date, expiry_date, stock, cost_price, price, wholesale_price, supplier_id, grn_id, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())
        ON DUPLICATE KEY UPDATE
          stock = VALUES(stock),
          cost_price = VALUES(cost_price),
          price = VALUES(price),
          wholesale_price = VALUES(wholesale_price),
          expiry_date = VALUES(expiry_date),
          updated_at = NOW()
      `, [
        batchRemoteId,
        String(b.product_id),
        b.variant_id ? String(b.variant_id) : null,
        b.batch_no || 'BATCH',
        b.mfg_date || null,
        b.expiry_date || null,
        Number(b.stock || 0),
        Number(b.cost_price || 0),
        Number(b.price || 0),
        Number(b.wholesale_price || 0),
        b.supplier_id ? `SUP-${b.supplier_id}` : null,
        b.grn_id ? `GRN-${b.grn_id}` : null,
        b.created_at || getSriLankaNowString()
      ]);
      db.prepare('UPDATE product_batches SET synced = 1, remote_id = ? WHERE id = ?').run(batchRemoteId, b.id);
    } catch (_) {}
  }

  ipcMain.handle('update-product', async (_, product) => {
    const safeUnit = (product.unit && !/^\d+$/.test(String(product.unit).trim())) ? product.unit : 'pc';
    const allowOverride = product.allow_price_override !== 0 && product.allow_price_override !== false ? 1 : 0;
    const lowStockAlert = (product.low_stock_alert !== undefined && product.low_stock_alert !== null && product.low_stock_alert !== '') ? Number(product.low_stock_alert) : 2;
    let safeCategoryId: number = 1;
    let catName = 'General';

    if (product.category_id) {
      const catById: any = db.prepare('SELECT id, name FROM categories WHERE id = ?').get(product.category_id);
      if (catById) {
        safeCategoryId = Number(catById.id);
        catName = catById.name;
      }
    }

    if (safeCategoryId === 1 && (product.category || product.category_name)) {
      const targetName = String(product.category || product.category_name).trim();
      const catByName: any = db.prepare('SELECT id, name FROM categories WHERE LOWER(TRIM(name)) = LOWER(?)').get(targetName);
      if (catByName) {
        safeCategoryId = Number(catByName.id);
        catName = catByName.name;
      }
    }

    const verifyCat: any = db.prepare('SELECT id, name FROM categories WHERE id = ?').get(safeCategoryId);
    if (!verifyCat) {
      const fallbackCat: any = db.prepare('SELECT id, name FROM categories ORDER BY id ASC LIMIT 1').get();
      if (fallbackCat) {
        safeCategoryId = Number(fallbackCat.id);
        catName = fallbackCat.name;
      } else {
        const ins = db.prepare('INSERT INTO categories (name) VALUES ("General")').run();
        safeCategoryId = Number(ins.lastInsertRowid);
        catName = 'General';
      }
    }

    const existingProduct: any = db.prepare('SELECT stock FROM products WHERE id = ?').get(product.id);
    const oldStock = Number(existingProduct?.stock || 0);
    const newStock = (product.stock !== undefined && product.stock !== null && product.stock !== '') ? Number(product.stock) : oldStock;
    const stockDiff = newStock - oldStock;

    const safePrice = Number(product.price || 0);
    const safeWholesale = Number(product.wholesale_price || 0);
    const safeCost = Number(product.cost_price || 0);
    const safeBarcode = product.barcode ? String(product.barcode).trim() : null;

    const res = db.prepare('UPDATE products SET name = ?, price = ?, cost_price = ?, stock = ?, barcode = ?, item_code = ?, low_stock_alert = ?, category_id = ?, brand_id = ?, supplier_id = ?, has_variants = ?, requires_batch = ?, image_data = ?, size = ?, color = ?, expiry_date = ?, branch_id = ?, wholesale_price = ?, unit = ?, is_scale_item = ?, plu = ?, allow_price_override = ?, synced = 0 WHERE id = ?')
      .run(product.name, safePrice, safeCost, newStock, safeBarcode, product.item_code || null, lowStockAlert, safeCategoryId, product.brand_id || null, product.supplier_id || null, product.has_variants ? 1 : 0, product.requires_batch ? 1 : 0, product.image_data || null, product.size || null, product.color || null, product.expiry_date || null, product.branch_id || 'ALL', safeWholesale, safeUnit, product.is_scale_item ? 1 : 0, product.plu || null, allowOverride, product.id);

    const updatedBatchIds: number[] = [];
    if (Math.abs(stockDiff) > 0.0001) {
      try {
        const existingBatches: any[] = db.prepare(`
          SELECT * FROM product_batches WHERE product_id = ?
          ORDER BY CASE WHEN expiry_date IS NULL OR TRIM(expiry_date) = '' THEN 1 ELSE 0 END, expiry_date ASC, id ASC
        `).all(product.id);
        if (existingBatches.length > 0) {
          if (stockDiff > 0) {
            const latest = existingBatches[existingBatches.length - 1];
            db.prepare('UPDATE product_batches SET stock = stock + ?, synced = 0 WHERE id = ?').run(stockDiff, latest.id);
            updatedBatchIds.push(latest.id);
          } else {
            let rem = Math.abs(stockDiff);
            for (const b of existingBatches) {
              if (rem <= 0) break;
              const bStock = Number(b.stock || 0);
              if (bStock <= 0) continue;
              const take = Math.min(rem, bStock);
              db.prepare('UPDATE product_batches SET stock = MAX(0, stock - ?), synced = 0 WHERE id = ?').run(take, b.id);
              updatedBatchIds.push(b.id);
              rem -= take;
            }
          }
        }
      } catch (_) {}
    }

    const nowSriLanka = getSriLankaNowString();
    if (Math.abs(stockDiff) > 0.0001) {
      try {
        db.prepare('INSERT INTO inventory_ledger (product_id, transaction_type, qty_change, balance_after, notes, created_by, created_at, synced) VALUES (?, ?, ?, ?, ?, ?, ?, 0)')
          .run(product.id, 'ADJUSTMENT', stockDiff, newStock, 'Manual Product Edit Stock Adjustment', 'Admin', nowSriLanka);
      } catch (ledgerErr) {
        console.warn('[update-product] Local ledger insert warning:', ledgerErr);
      }
    }

    broadcastCatalogUpdated();

    // Push to remote MariaDB in the background so the UI never freezes on slow/offline networks.
    // synced remains 0 until MariaDB confirms the write, so edits never revert.
    void (async () => {
      try {
        const isOnline = await checkRemoteConnection(3000);
        if (isOnline) {
          const pool = getRemotePool();
          await pool.query(`
            INSERT INTO novafreshmart_products (id, branch_id, barcode, name, category, category_id, price, wholesale_price, cost_price, stock, unit, is_scale_item, plu, allow_price_override, expiry_date, is_active, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, NOW())
            ON DUPLICATE KEY UPDATE
              branch_id = VALUES(branch_id),
              barcode = VALUES(barcode),
              name = VALUES(name),
              category = VALUES(category),
              category_id = VALUES(category_id),
              price = VALUES(price),
              wholesale_price = VALUES(wholesale_price),
              cost_price = VALUES(cost_price),
              stock = VALUES(stock),
              unit = VALUES(unit),
              is_scale_item = VALUES(is_scale_item),
              plu = VALUES(plu),
              allow_price_override = VALUES(allow_price_override),
              expiry_date = VALUES(expiry_date),
              is_active = 1,
              updated_at = NOW()
          `, [
            String(product.id),
            product.branch_id || 'ALL',
            safeBarcode || '',
            product.name,
            catName,
            String(safeCategoryId),
            safePrice,
            safeWholesale,
            safeCost,
            newStock,
            safeUnit,
            product.is_scale_item ? 1 : 0,
            product.plu || null,
            allowOverride,
            product.expiry_date || null
          ]);

          if (safeBarcode) {
            await pool.query(`
              UPDATE novafreshmart_products
              SET branch_id = ?, name = ?, category = ?, category_id = ?, price = ?, wholesale_price = ?, cost_price = ?,
                  unit = ?, is_scale_item = ?, plu = ?, allow_price_override = ?, expiry_date = ?, updated_at = NOW()
              WHERE TRIM(barcode) = ? AND id != ? AND is_active = 1
            `, [
              product.branch_id || 'ALL',
              product.name,
              catName,
              String(safeCategoryId),
              safePrice,
              safeWholesale,
              safeCost,
              safeUnit,
              product.is_scale_item ? 1 : 0,
              product.plu || null,
              allowOverride,
              product.expiry_date || null,
              safeBarcode,
              String(product.id)
            ]).catch(() => {});
          }

          if (Math.abs(stockDiff) > 0.0001) {
            await pool.query(`
              INSERT INTO novafreshmart_inventory_ledger (product_id, transaction_type, qty_change, balance_after, notes, created_by, created_at)
              VALUES (?, ?, ?, ?, ?, ?, NOW())
            `, [String(product.id), 'ADJUSTMENT', stockDiff, newStock, 'Manual Product Edit Stock Adjustment', 'Admin']).catch(() => {});
          }

          const CHUNK = 10;
          for (let i = 0; i < updatedBatchIds.length; i += CHUNK) {
            await Promise.all(updatedBatchIds.slice(i, i + CHUNK).map(bid => pushBatchRowToRemote(bid).catch(() => {})));
          }

          // Only mark synced=1 AFTER confirmed remote write
          db.prepare('UPDATE products SET synced = 1 WHERE id = ?').run(product.id);
          await pool.query("INSERT INTO novafreshmart_settings (key_name, value_text, updated_at) VALUES ('catalog_last_updated', NOW(), NOW()) ON DUPLICATE KEY UPDATE value_text = NOW(), updated_at = NOW()").catch(() => {});
        } else {
          console.warn('[update-product] Offline - product edit queued for next sync, id:', product.id);
        }
      } catch (e: any) {
        console.warn('[update-product] Remote push error, will retry on next sync:', e.message);
        recordAppError('update-product', e?.message || String(e), e?.stack);
      }
    })();

    return res;
  })

  ipcMain.handle('delete-product', async (_, id) => {
    const batchRows: any[] = db.prepare('SELECT id, remote_id FROM product_batches WHERE product_id = ?').all(id);
    const res = db.transaction(() => {
      // First delete associated variants, batches, and ledger entries
      db.prepare('DELETE FROM product_variants WHERE product_id = ?').run(id);
      db.prepare('DELETE FROM product_batches WHERE product_id = ?').run(id);
      db.prepare('DELETE FROM inventory_ledger WHERE product_id = ?').run(id);
      // Then delete product
      return db.prepare('DELETE FROM products WHERE id = ?').run(id);
    })();

    // Deactivate on cloud MariaDB so sync pull never resurrects it
    try {
      const isOnline = await checkRemoteConnection(2000);
      if (isOnline) {
        const pool = getRemotePool();
        await pool.query('UPDATE novafreshmart_products SET is_active = 0, updated_at = NOW() WHERE id = ?', [String(id)]);
        await pool.query('DELETE FROM novafreshmart_product_batches WHERE product_id = ?', [String(id)]).catch(() => {});
        for (const b of batchRows) {
          const rid = b.remote_id || `BATCH-${id}-${b.id}`;
          await pool.query('INSERT INTO novafreshmart_deleted_records (table_name, record_id) VALUES (?, ?)', ['product_batches', rid]).catch(() => {});
        }
        await pool.query('INSERT INTO novafreshmart_deleted_records (table_name, record_id) VALUES (?, ?)', ['products', String(id)]);
        await pool.query('INSERT INTO novafreshmart_settings (key_name, value_text, updated_at) VALUES (\'catalog_last_updated\', NOW(), NOW()) ON DUPLICATE KEY UPDATE value_text = NOW(), updated_at = NOW()').catch(() => {});
      }
    } catch (e: any) {
      console.warn('[delete-product] Remote delete failed:', e.message);
    }

    broadcastCatalogUpdated();
    return res;
  })

  ipcMain.handle('add-variant', (_, { product_id, sku, barcode, size, color, stock, cost_price, price, item_code, image_data, expiry_date }) => {
    return db.prepare('INSERT INTO product_variants (product_id, sku, barcode, size, color, stock, cost_price, price, item_code, image_data, expiry_date) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(product_id, sku, barcode, size, color, stock, cost_price, price, item_code || null, image_data || null, expiry_date || null)
  })

  ipcMain.handle('add-batch', async (_, { product_id, variant_id, batch_no, mfg_date, expiry_date, stock, cost_price, price, wholesale_price, supplier_id }) => {
    const config = getTerminalConfig(db);
    const termId = config.current_terminal_id || 'TERM-01';
    const prod: any = db.prepare('SELECT * FROM products WHERE id = ?').get(product_id);
    if (!prod) throw new Error('Product not found');

    const batchStock = Number(stock || 0);
    const batchCost = Number(cost_price ?? prod.cost_price ?? 0);
    const batchPrice = Number(price ?? prod.price ?? 0);
    const batchWs = Number(wholesale_price ?? prod.wholesale_price ?? 0);
    const expStr = expiry_date ? String(expiry_date) : '';
    const batchCode = (batch_no || '').trim() || `B-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${Math.floor(Math.random() * 900 + 100)}`;
    const nowSriLanka = getSriLankaNowString();

    const newBatchId = db.transaction(() => {
      // Preserve any existing unbatched rack stock as OLD-STOCK batch first
      const existingSumRow: any = db.prepare('SELECT COALESCE(SUM(stock), 0) as s FROM product_batches WHERE product_id = ? AND stock > 0').get(product_id);
      const unbatched = Math.max(0, Number(prod.stock || 0) - Number(existingSumRow?.s || 0));
      if (unbatched > 0.0001) {
        const oldRid = `BATCH-${termId}-${product_id}-OLD-${Date.now()}`;
        db.prepare(`
          INSERT INTO product_batches (product_id, variant_id, batch_no, expiry_date, stock, cost_price, price, wholesale_price, supplier_id, created_at, synced, remote_id)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
        `).run(product_id, variant_id || null, 'OLD-STOCK', prod.expiry_date || '', unbatched, Number(prod.cost_price || 0), Number(prod.price || 0), Number(prod.wholesale_price || 0), prod.supplier_id || null, nowSriLanka, oldRid);
      }

      const rid = `BATCH-${termId}-${product_id}-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
      const ins = db.prepare(`
        INSERT INTO product_batches (product_id, variant_id, batch_no, mfg_date, expiry_date, stock, cost_price, price, wholesale_price, supplier_id, created_at, synced, remote_id)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
      `).run(product_id, variant_id || null, batchCode, mfg_date || null, expStr, batchStock, batchCost, batchPrice, batchWs, supplier_id || null, nowSriLanka, rid);

      const newTotalStock = Number(prod.stock || 0) + batchStock;
      const earliestExp = getEarliestActiveBatchExpiry(product_id) || prod.expiry_date || null;
      db.prepare('UPDATE products SET stock = ?, expiry_date = ?, synced = 0 WHERE id = ?').run(newTotalStock, earliestExp, product_id);

      return Number(ins.lastInsertRowid);
    })();

    broadcastCatalogUpdated();
    void (async () => {
      try {
        const isOnline = await checkRemoteConnection(2000);
        if (isOnline) {
          const pool = getRemotePool();
          const allLocalBatches: any[] = db.prepare('SELECT id FROM product_batches WHERE product_id = ? AND synced = 0').all(product_id);
          const CHUNK = 10;
          for (let i = 0; i < allLocalBatches.length; i += CHUNK) {
            await Promise.all(allLocalBatches.slice(i, i + CHUNK).map(b => pushBatchRowToRemote(b.id).catch(() => {})));
          }
          const updatedProd: any = db.prepare('SELECT * FROM products WHERE id = ?').get(product_id);
          if (updatedProd) {
            await pool.query('UPDATE novafreshmart_products SET stock = ?, expiry_date = ?, updated_at = NOW() WHERE id = ?', [updatedProd.stock, updatedProd.expiry_date || null, String(product_id)]).catch(() => {});
            db.prepare('UPDATE products SET synced = 1 WHERE id = ?').run(product_id);
          }
          await pool.query("INSERT INTO novafreshmart_settings (key_name, value_text, updated_at) VALUES ('catalog_last_updated', NOW(), NOW()) ON DUPLICATE KEY UPDATE value_text = NOW(), updated_at = NOW()").catch(() => {});
        }
      } catch (_) {}
    })();

    return { id: newBatchId };
  });

  ipcMain.handle('update-batch', async (_, batch: any) => {
    const existing: any = db.prepare('SELECT * FROM product_batches WHERE id = ?').get(batch.id);
    if (!existing) throw new Error('Batch not found');

    const newStock = Number(batch.stock ?? existing.stock ?? 0);
    const newCost = Number(batch.cost_price ?? existing.cost_price ?? 0);
    const newPrice = Number(batch.price ?? existing.price ?? 0);
    const newWs = Number(batch.wholesale_price ?? existing.wholesale_price ?? 0);
    const newExp = batch.expiry_date !== undefined ? (batch.expiry_date || '') : (existing.expiry_date || '');
    const newBatchNo = (batch.batch_no || existing.batch_no || 'BATCH').trim();
    const diff = newStock - Number(existing.stock || 0);

    db.transaction(() => {
      db.prepare(`
        UPDATE product_batches
        SET batch_no = ?, expiry_date = ?, stock = ?, cost_price = ?, price = ?, wholesale_price = ?, synced = 0
        WHERE id = ?
      `).run(newBatchNo, newExp, newStock, newCost, newPrice, newWs, existing.id);

      const prod: any = db.prepare('SELECT * FROM products WHERE id = ?').get(existing.product_id);
      if (prod) {
        const updatedStock = Math.max(0, Number(prod.stock || 0) + diff);
        const earliestExp = getEarliestActiveBatchExpiry(existing.product_id) || prod.expiry_date || null;
        db.prepare('UPDATE products SET stock = ?, expiry_date = ?, synced = 0 WHERE id = ?').run(updatedStock, earliestExp, existing.product_id);
      }
    })();

    broadcastCatalogUpdated();
    void (async () => {
      try {
        const isOnline = await checkRemoteConnection(2000);
        if (isOnline) {
          const pool = getRemotePool();
          await pushBatchRowToRemote(existing.id).catch(() => {});
          const prod: any = db.prepare('SELECT * FROM products WHERE id = ?').get(existing.product_id);
          if (prod) {
            await pool.query('UPDATE novafreshmart_products SET stock = ?, expiry_date = ?, updated_at = NOW() WHERE id = ?', [prod.stock, prod.expiry_date || null, String(prod.id)]).catch(() => {});
            db.prepare('UPDATE products SET synced = 1 WHERE id = ?').run(prod.id);
          }
          await pool.query("INSERT INTO novafreshmart_settings (key_name, value_text, updated_at) VALUES ('catalog_last_updated', NOW(), NOW()) ON DUPLICATE KEY UPDATE value_text = NOW(), updated_at = NOW()").catch(() => {});
        }
      } catch (_) {}
    })();

    return { success: true };
  });

  ipcMain.handle('delete-batch', async (_, batchId: number) => {
    const existing: any = db.prepare('SELECT * FROM product_batches WHERE id = ?').get(batchId);
    if (!existing) return { success: true };
    const remoteId = existing.remote_id || `BATCH-${existing.product_id}-${existing.id}`;

    db.transaction(() => {
      db.prepare('DELETE FROM product_batches WHERE id = ?').run(batchId);
      const prod: any = db.prepare('SELECT * FROM products WHERE id = ?').get(existing.product_id);
      if (prod) {
        const updatedStock = Math.max(0, Number(prod.stock || 0) - Number(existing.stock || 0));
        const earliestExp = getEarliestActiveBatchExpiry(existing.product_id);
        db.prepare('UPDATE products SET stock = ?, expiry_date = ?, synced = 0 WHERE id = ?').run(updatedStock, earliestExp, existing.product_id);
      }
    })();

    broadcastCatalogUpdated();
    void (async () => {
      try {
        const isOnline = await checkRemoteConnection(2000);
        if (isOnline) {
          const pool = getRemotePool();
          await pool.query('DELETE FROM novafreshmart_product_batches WHERE id = ?', [remoteId]).catch(() => {});
          await pool.query('INSERT INTO novafreshmart_deleted_records (table_name, record_id) VALUES (?, ?)', ['product_batches', remoteId]).catch(() => {});
          const prod: any = db.prepare('SELECT * FROM products WHERE id = ?').get(existing.product_id);
          if (prod) {
            await pool.query('UPDATE novafreshmart_products SET stock = ?, expiry_date = ?, updated_at = NOW() WHERE id = ?', [prod.stock, prod.expiry_date || null, String(prod.id)]).catch(() => {});
            db.prepare('UPDATE products SET synced = 1 WHERE id = ?').run(prod.id);
          }
          await pool.query("INSERT INTO novafreshmart_settings (key_name, value_text, updated_at) VALUES ('catalog_last_updated', NOW(), NOW()) ON DUPLICATE KEY UPDATE value_text = NOW(), updated_at = NOW()").catch(() => {});
        }
      } catch (_) {}
    })();

    return { success: true };
  });

  ipcMain.on('show-alert', (event, msg) => {
  const { dialog } = require('electron');
  dialog.showMessageBoxSync({ type: 'warning', message: String(msg) });
  event.returnValue = null;
});

ipcMain.on('show-confirm', (event, msg) => {
  const { dialog } = require('electron');
  const result = dialog.showMessageBoxSync({
    type: 'question',
    buttons: ['OK', 'Cancel'],
    defaultId: 0,
    cancelId: 1,
    message: String(msg)
  });
  event.returnValue = result === 0;
});

ipcMain.handle('get-products', async () => {
  try {
    let products: any[] = db.prepare("SELECT p.*, COALESCE(c.name, 'General') as category_name FROM products p LEFT JOIN categories c ON p.category_id = c.id ORDER BY p.name ASC").all();
    if (products.length === 0) {
      try {
        const isOnline = await checkRemoteConnection(2000);
        if (isOnline) {
          await pullLatestData(db);
          products = db.prepare("SELECT p.*, COALESCE(c.name, 'General') as category_name FROM products p LEFT JOIN categories c ON p.category_id = c.id ORDER BY p.name ASC").all();
        }
      } catch (_) {}
    }
    return products;
  } catch (err) {
    console.error('get-products error:', err);
    return [];
  }
});

  ipcMain.handle('add-product', async (_, product) => {
    let productId: any = null;
    let barcode = product.barcode;
    let itemCode = product.item_code;
    const safeUnit = (product.unit && !/^\d+$/.test(String(product.unit).trim())) ? product.unit : 'pc';
    const allowOverride = product.allow_price_override !== 0 && product.allow_price_override !== false ? 1 : 0;
    const lowStockAlert = (product.low_stock_alert !== undefined && product.low_stock_alert !== null && product.low_stock_alert !== '') ? Number(product.low_stock_alert) : 2;
    let safeCategoryId: number = 1;
    let catName = 'General';

    if (product.category_id) {
      const catById: any = db.prepare('SELECT id, name FROM categories WHERE id = ?').get(product.category_id);
      if (catById) {
        safeCategoryId = Number(catById.id);
        catName = catById.name;
      }
    }

    if (safeCategoryId === 1 && (product.category || product.category_name)) {
      const targetName = String(product.category || product.category_name).trim();
      const catByName: any = db.prepare('SELECT id, name FROM categories WHERE LOWER(TRIM(name)) = LOWER(?)').get(targetName);
      if (catByName) {
        safeCategoryId = Number(catByName.id);
        catName = catByName.name;
      }
    }

    // Verify safeCategoryId actually exists in SQLite categories table so FOREIGN KEY constraint can never fail
    const verifyCat: any = db.prepare('SELECT id, name FROM categories WHERE id = ?').get(safeCategoryId);
    if (!verifyCat) {
      const fallbackCat: any = db.prepare('SELECT id, name FROM categories ORDER BY id ASC LIMIT 1').get();
      if (fallbackCat) {
        safeCategoryId = Number(fallbackCat.id);
        catName = fallbackCat.name;
      } else {
        const ins = db.prepare('INSERT INTO categories (name) VALUES ("General")').run();
        safeCategoryId = Number(ins.lastInsertRowid);
        catName = 'General';
      }
    }

    // 1. Determine safe Next Product ID across local SQLite and remote MariaDB to avoid ID collisions
    let safeNextId: number | null = null;
    try {
      const localMaxRow: any = db.prepare('SELECT MAX(id) as max_id FROM products').get();
      const localMax = Number(localMaxRow?.max_id || 0);
      let remoteMax = 0;
      try {
        const isOnline = await checkRemoteConnection(1500);
        if (isOnline) {
          const pool = getRemotePool();
          const [maxRows]: any = await pool.query('SELECT MAX(CAST(id AS UNSIGNED)) as max_id FROM novafreshmart_products');
          remoteMax = Number(maxRows?.[0]?.max_id || 0);
        }
      } catch (_) {}

      safeNextId = Math.max(localMax, remoteMax) + 1;
    } catch (_) {}

    db.transaction(() => {
      if (safeNextId && safeNextId > 0) {
        const insertProductWithId = db.prepare('INSERT INTO products (id, name, price, cost_price, stock, barcode, item_code, low_stock_alert, category_id, brand_id, supplier_id, has_variants, requires_batch, image_data, size, color, expiry_date, branch_id, wholesale_price, unit, is_scale_item, plu, allow_price_override, synced) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)');
        insertProductWithId.run(safeNextId, product.name, product.price, product.cost_price, product.stock, barcode || null, itemCode || null, lowStockAlert, safeCategoryId, product.brand_id || null, product.supplier_id || null, product.has_variants ? 1 : 0, product.requires_batch ? 1 : 0, product.image_data || null, product.size || null, product.color || null, product.expiry_date || null, product.branch_id || 'ALL', product.wholesale_price || 0, safeUnit, product.is_scale_item ? 1 : 0, product.plu || null, allowOverride);
        productId = safeNextId;
        try {
          db.prepare("INSERT INTO sqlite_sequence (name, seq) VALUES ('products', ?) ON CONFLICT(name) DO UPDATE SET seq = MAX(seq, excluded.seq)").run(safeNextId);
        } catch (_) {}
      } else {
        const insertProduct = db.prepare('INSERT INTO products (name, price, cost_price, stock, barcode, item_code, low_stock_alert, category_id, brand_id, supplier_id, has_variants, requires_batch, image_data, size, color, expiry_date, branch_id, wholesale_price, unit, is_scale_item, plu, allow_price_override, synced) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)');
        const info = insertProduct.run(product.name, product.price, product.cost_price, product.stock, barcode || null, itemCode || null, lowStockAlert, safeCategoryId, product.brand_id || null, product.supplier_id || null, product.has_variants ? 1 : 0, product.requires_batch ? 1 : 0, product.image_data || null, product.size || null, product.color || null, product.expiry_date || null, product.branch_id || 'ALL', product.wholesale_price || 0, safeUnit, product.is_scale_item ? 1 : 0, product.plu || null, allowOverride);
        productId = info.lastInsertRowid;
      }
      
      // Post-insert generation using the new row ID if they were empty
      if (!barcode || !itemCode) {
        if (!barcode) barcode = String(1000000 + productId);
        if (!itemCode) itemCode = 'ITEM-' + String(productId).padStart(5, '0');
        db.prepare('UPDATE products SET barcode = ?, item_code = ? WHERE id = ?').run(barcode, itemCode, productId);
      }

      const nowSriLanka = getSriLankaNowString();
      if (product.stock > 0) {
        db.prepare('INSERT INTO inventory_ledger (product_id, transaction_type, qty_change, balance_after, notes, created_by, created_at, synced) VALUES (?, ?, ?, ?, ?, ?, ?, 0)').run(productId, 'ADJUSTMENT', product.stock, product.stock, 'Opening Stock', 'System', nowSriLanka);
      }
    })();

    // Synchronize to remote MariaDB and wait so cloud has it immediately
    try {
      const isOnline = await checkRemoteConnection(2000);
      if (isOnline) {
        const pool = getRemotePool();
        const nowSriLanka = getSriLankaNowString();
        await pool.query(`
          INSERT INTO novafreshmart_products (id, branch_id, barcode, name, category, category_id, price, wholesale_price, cost_price, stock, unit, is_scale_item, plu, allow_price_override, expiry_date, is_active, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, NOW())
          ON DUPLICATE KEY UPDATE
            branch_id = VALUES(branch_id),
            barcode = VALUES(barcode),
            name = VALUES(name),
            category = VALUES(category),
            category_id = VALUES(category_id),
            price = VALUES(price),
            wholesale_price = VALUES(wholesale_price),
            cost_price = VALUES(cost_price),
            stock = VALUES(stock),
            unit = VALUES(unit),
            is_scale_item = VALUES(is_scale_item),
            plu = VALUES(plu),
            allow_price_override = VALUES(allow_price_override),
            expiry_date = VALUES(expiry_date),
            is_active = 1,
            updated_at = NOW()
        `, [
          String(productId),
          product.branch_id || 'ALL',
          barcode || '',
          product.name,
          catName,
          String(safeCategoryId),
          product.price,
          product.wholesale_price || 0,
          product.cost_price || 0,
          product.stock || 0,
          safeUnit,
          product.is_scale_item ? 1 : 0,
          product.plu || null,
          allowOverride,
          product.expiry_date || null
        ]);

        if (product.stock > 0) {
          await pool.query(`
            INSERT INTO novafreshmart_inventory_ledger 
              (product_id, transaction_type, reference_id, qty_change, balance_after, unit_cost, notes, created_by, created_at)
            VALUES (?, 'ADJUSTMENT', NULL, ?, ?, ?, 'Opening Stock', 'System', ?)
          `, [String(productId), product.stock, product.stock, product.cost_price || 0, nowSriLanka]).catch(() => {});
          try {
            db.prepare("UPDATE inventory_ledger SET synced = 1 WHERE product_id = ? AND notes = 'Opening Stock'").run(productId);
          } catch (_) {}
        }

        // Only mark synced=1 AFTER confirmed remote write
        db.prepare('UPDATE products SET synced = 1 WHERE id = ?').run(productId);
        await pool.query("INSERT INTO novafreshmart_settings (key_name, value_text, updated_at) VALUES ('catalog_last_updated', NOW(), NOW()) ON DUPLICATE KEY UPDATE value_text = NOW(), updated_at = NOW()").catch(() => {});
      } else {
        // Offline: keep synced=0 so next sync cycle pushes it
        console.warn('[add-product] Offline - product queued for next sync cycle, id:', productId);
      }
    } catch (e: any) {
      console.warn('[add-product] Remote push error, product will retry on next sync:', e.message);
      // Do NOT mark synced=1 on failure - leave synced=0 so pushUnsyncedData retries it
    }

    broadcastCatalogUpdated();
    setTimeout(() => runFullSync(db), 100);
    return productId;
  })


  const ensureHeldBillLogTable = () => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS held_bill_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        bill_reference TEXT,
        action TEXT NOT NULL,
        cashier TEXT,
        customer_name TEXT,
        item_count INTEGER DEFAULT 0,
        total REAL DEFAULT 0,
        branch_id TEXT DEFAULT 'BR-MAIN',
        terminal_id TEXT DEFAULT 'TERM-01',
        items_json TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
    `);
  };

  ipcMain.handle('hold-bill', (_, data) => {
    try {
      db.exec(`
        CREATE TABLE IF NOT EXISTS held_bills (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          cart_data TEXT,
          customer_id INTEGER,
          customer_name TEXT,
          items_json TEXT,
          total REAL DEFAULT 0,
          customer_data TEXT,
          branch_id TEXT DEFAULT 'BR-MAIN',
          terminal_id TEXT DEFAULT 'TERM-01',
          bill_reference TEXT,
          order_type TEXT DEFAULT 'retail',
          table_no TEXT,
          held_by TEXT,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );
      `);
      try { db.exec('ALTER TABLE held_bills ADD COLUMN cart_data TEXT;'); } catch (_) {}
      try { db.exec('ALTER TABLE held_bills ADD COLUMN customer_id INTEGER;'); } catch (_) {}
      try { db.exec('ALTER TABLE held_bills ADD COLUMN customer_name TEXT;'); } catch (_) {}
      try { db.exec('ALTER TABLE held_bills ADD COLUMN items_json TEXT;'); } catch (_) {}
      try { db.exec('ALTER TABLE held_bills ADD COLUMN total REAL DEFAULT 0;'); } catch (_) {}
      try { db.exec('ALTER TABLE held_bills ADD COLUMN customer_data TEXT;'); } catch (_) {}
      try { db.exec('ALTER TABLE held_bills ADD COLUMN branch_id TEXT DEFAULT "BR-MAIN";'); } catch (_) {}
      try { db.exec('ALTER TABLE held_bills ADD COLUMN terminal_id TEXT DEFAULT "TERM-01";'); } catch (_) {}
      try { db.exec('ALTER TABLE held_bills ADD COLUMN order_type TEXT DEFAULT "retail";'); } catch (_) {}
      try { db.exec('ALTER TABLE held_bills ADD COLUMN bill_reference TEXT;'); } catch (_) {}
      try { db.exec('ALTER TABLE held_bills ADD COLUMN held_by TEXT;'); } catch (_) {}
      ensureHeldBillLogTable();

      const config = getTerminalConfig(db);
      const items = data.items || [];
      const itemsJson = JSON.stringify(items);
      const customerId = data.customerId || null;
      const customerName = data.customerName || 'Walk-in';
      const cashierName = String(data.cashier || data.heldBy || 'Cashier').trim() || 'Cashier';
      const total = items.reduce((sum: number, it: any) => sum + (Number(it.price || 0) * Number(it.quantity || 1)), 0);
      const customerData = JSON.stringify({ id: customerId, name: customerName });
      const billRef = `HOLD-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
      const branchId = config.current_branch_id || 'BR-MAIN';
      const terminalId = config.current_terminal_id || 'TERM-01';
      const nowSL = getSriLankaNowString();

      // Check if id column is INTEGER or TEXT
      const tableCols: any[] = db.prepare("PRAGMA table_info(held_bills)").all();
      const idCol = tableCols.find((c: any) => c.name === 'id');
      const isIntegerPk = idCol && idCol.type && idCol.type.toUpperCase().includes('INT');

      let res;
      if (isIntegerPk) {
        const stmt = db.prepare(`
          INSERT INTO held_bills (
            cart_data, customer_id, customer_name, items_json, total, customer_data, branch_id, terminal_id, bill_reference, order_type, held_by, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        res = stmt.run(itemsJson, customerId, customerName, itemsJson, total, customerData, branchId, terminalId, billRef, data.orderType || 'retail', cashierName, nowSL);
      } else {
        const stmt = db.prepare(`
          INSERT INTO held_bills (
            id, cart_data, customer_id, customer_name, items_json, total, customer_data, branch_id, terminal_id, bill_reference, order_type, held_by, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        res = stmt.run(billRef, itemsJson, customerId, customerName, itemsJson, total, customerData, branchId, terminalId, billRef, data.orderType || 'retail', cashierName, nowSL);
      }

      try {
        db.prepare(`
          INSERT INTO held_bill_logs (
            bill_reference, action, cashier, customer_name, item_count, total, branch_id, terminal_id, items_json, created_at
          ) VALUES (?, 'HOLD', ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(billRef, cashierName, customerName, items.length, total, branchId, terminalId, itemsJson, nowSL);
      } catch (logErr) {
        console.warn('[hold-bill] log insert warning:', logErr);
      }

      return res;
    } catch (err: any) {
      console.error('[hold-bill error]:', err);
      throw err;
    }
  })

  ipcMain.handle('get-held-bills', () => {
    try {
      const rows = db.prepare('SELECT rowid as fallback_id, * FROM held_bills ORDER BY created_at DESC').all();
      return rows.map((r: any) => {
        let items: any[] = [];
        try {
          const raw = r.cart_data || r.items_json;
          items = typeof raw === 'string' ? JSON.parse(raw) : (raw || []);
        } catch (_) {
          items = [];
        }
        let custName = r.customer_name;
        if (!custName && r.customer_data) {
          try { custName = JSON.parse(r.customer_data)?.name || 'Walk-in'; } catch (_) { custName = 'Walk-in'; }
        }
        const effectiveId = r.bill_reference || r.id || r.fallback_id;
        return {
          ...r,
          id: effectiveId,
          cart_data: JSON.stringify(items),
          items_json: JSON.stringify(items),
          customer_name: custName || 'Walk-in',
          held_by: r.held_by || 'Cashier',
          total: Number(r.total || items.reduce((sum: number, it: any) => sum + (Number(it.price || 0) * Number(it.quantity || 1)), 0))
        };
      });
    } catch (err) {
      console.error('[get-held-bills error]:', err);
      return [];
    }
  })

  ipcMain.handle('delete-held-bill', (_, payload) => {
    try {
      const isObj = payload && typeof payload === 'object';
      const id = isObj ? payload.id : payload;
      const action = isObj && payload.action ? String(payload.action).toUpperCase() : 'DELETE';
      const actorCashier = isObj && payload.cashier ? String(payload.cashier).trim() : 'Cashier';
      if (id === undefined || id === null) return { changes: 0 };
      const num = Number(id);
      const str = String(id);

      let existing: any = null;
      try {
        if (!isNaN(num)) {
          existing = db.prepare('SELECT * FROM held_bills WHERE id = ? OR id = ? OR rowid = ? OR bill_reference = ? LIMIT 1').get(num, str, num, str);
        } else {
          existing = db.prepare('SELECT * FROM held_bills WHERE id = ? OR bill_reference = ? LIMIT 1').get(str, str);
        }
      } catch (_) {}

      let res;
      if (!isNaN(num)) {
        res = db.prepare('DELETE FROM held_bills WHERE id = ? OR id = ? OR rowid = ? OR bill_reference = ?').run(num, str, num, str);
      } else {
        res = db.prepare('DELETE FROM held_bills WHERE id = ? OR bill_reference = ?').run(str, str);
      }

      if (existing && (res?.changes || 0) > 0) {
        try {
          ensureHeldBillLogTable();
          const raw = existing.cart_data || existing.items_json;
          let items: any[] = [];
          try { items = typeof raw === 'string' ? JSON.parse(raw) : (raw || []); } catch (_) {}
          const billRef = existing.bill_reference || String(existing.id || str);
          db.prepare(`
            INSERT INTO held_bill_logs (
              bill_reference, action, cashier, customer_name, item_count, total, branch_id, terminal_id, items_json, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `).run(
            billRef,
            action === 'RETRIEVE' ? 'RETRIEVE' : 'DELETE',
            actorCashier || existing.held_by || 'Cashier',
            existing.customer_name || 'Walk-in',
            items.length,
            Number(existing.total || 0),
            existing.branch_id || 'BR-MAIN',
            existing.terminal_id || 'TERM-01',
            JSON.stringify(items),
            getSriLankaNowString()
          );
        } catch (logErr) {
          console.warn('[delete-held-bill] log insert warning:', logErr);
        }
      }
      return res;
    } catch (err) {
      console.error('[delete-held-bill error]:', err);
      return { changes: 0 };
    }
  })

  ipcMain.handle('clear-all-held-bills', () => {
    try {
      return db.prepare('DELETE FROM held_bills').run();
    } catch (err) {
      console.error('[clear-all-held-bills error]:', err);
      return { changes: 0 };
    }
  })

  ipcMain.handle('get-held-bill-logs', () => {
    try {
      ensureHeldBillLogTable();
      try { db.exec('ALTER TABLE held_bills ADD COLUMN held_by TEXT;'); } catch (_) {}

      const nowMs = Date.now();
      const parseAgeHours = (rawDate: any) => {
        if (!rawDate) return 0;
        const s = String(rawDate).trim();
        let ms = NaN;
        if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}$/.test(s)) {
          ms = Date.parse(s.replace(' ', 'T') + '+05:30');
        } else {
          ms = Date.parse(s);
        }
        if (isNaN(ms)) return 0;
        return Math.max(0, (nowMs - ms) / (1000 * 60 * 60));
      };

      const activeRows: any[] = db.prepare('SELECT rowid as fallback_id, * FROM held_bills ORDER BY created_at ASC').all();
      const activeHeldBills = activeRows.map((r: any) => {
        let items: any[] = [];
        try {
          const raw = r.cart_data || r.items_json;
          items = typeof raw === 'string' ? JSON.parse(raw) : (raw || []);
        } catch (_) {}
        const ageHours = parseAgeHours(r.created_at);
        return {
          id: r.bill_reference || r.id || r.fallback_id,
          bill_reference: r.bill_reference || `HOLD-${r.id || r.fallback_id}`,
          held_by: r.held_by || 'Unknown Cashier',
          customer_name: r.customer_name || 'Walk-in',
          item_count: items.length,
          total: Number(r.total || items.reduce((sum: number, it: any) => sum + (Number(it.price || 0) * Number(it.quantity || 1)), 0)),
          branch_id: r.branch_id || 'BR-MAIN',
          terminal_id: r.terminal_id || 'TERM-01',
          created_at: r.created_at,
          age_hours: Number(ageHours.toFixed(1)),
          is_overdue: ageHours >= 24
        };
      });

      const overdueHeldBills = activeHeldBills.filter(b => b.is_overdue);
      const logs: any[] = db.prepare('SELECT * FROM held_bill_logs ORDER BY id DESC LIMIT 200').all();

      return { activeHeldBills, overdueHeldBills, logs };
    } catch (err) {
      console.error('[get-held-bill-logs error]:', err);
      return { activeHeldBills: [], overdueHeldBills: [], logs: [] };
    }
  });



ipcMain.handle('get-active-session', async (_, customTerminalId) => {
  const config = getTerminalConfig(db);
  const terminalId = customTerminalId || config.current_terminal_id || 'TERM-01';
  let isBackofficeServer = false;
  try {
    const tcRow = db.prepare("SELECT value FROM terminal_config WHERE key = 'device_mode'").get() as any;
    isBackofficeServer = String(tcRow?.value || '').toLowerCase() === 'server';
  } catch (_) {}

  let sess: any = db.prepare("SELECT * FROM sessions WHERE (status = 'OPEN' OR status = 'open') AND terminal_id = ? ORDER BY id DESC LIMIT 1").get(terminalId);
  if (!sess && !customTerminalId && !isBackofficeServer) {
    sess = db.prepare("SELECT * FROM sessions WHERE (status = 'OPEN' OR status = 'open') ORDER BY id DESC LIMIT 1").get();
    if (sess && !sess.terminal_id) {
      db.prepare("UPDATE sessions SET terminal_id = ? WHERE id = ?").run(terminalId, sess.id);
      sess.terminal_id = terminalId;
    }
  }

  // If online, reconcile with live remote shift status so Backoffice/Admin or multi-PC terminals never show ended shifts as still active or miss open shifts
  try {
    const isOnline = await checkRemoteConnection(1500);
    if (isOnline) {
      const pool = getRemotePool();
      const [remoteOpen]: any = await pool.query(`
        SELECT * FROM novafreshmart_terminal_shifts
        WHERE terminal_id = ? AND LOWER(status) = 'open' AND closed_at IS NULL
        ORDER BY opened_at DESC LIMIT 1
      `, [terminalId]);

      if (sess) {
        if (sess.synced === 0 && !isBackofficeServer) {
          // Local POS just opened this session offline/pending push — keep local authoritative
          return sess;
        }
        const remoteMatchId = sess.remote_id || `SH-${sess.branch_id || config.current_branch_id || 'BR-MAIN'}-${sess.terminal_id || terminalId}-${sess.id}`;
        const [remoteExact]: any = await pool.query(
          "SELECT id, status, closed_at FROM novafreshmart_terminal_shifts WHERE id = ? LIMIT 1",
          [remoteMatchId]
        );
        if (Array.isArray(remoteExact) && remoteExact.length > 0) {
          const r = remoteExact[0];
          if ((r.status || '').toLowerCase() === 'closed' || r.closed_at) {
            db.prepare("UPDATE sessions SET status = 'CLOSED', closed_at = COALESCE(closed_at, ?), synced = 1 WHERE id = ?")
              .run(r.closed_at || getSriLankaNowString(), sess.id);
            sess = null;
          }
        } else if (isBackofficeServer) {
          sess = null;
        }
      }

      if (!sess && Array.isArray(remoteOpen) && remoteOpen.length > 0) {
        // Check that this POS didn't just close this exact remote shift locally offline
        const r = remoteOpen[0];
        const localClosedBlock: any = !isBackofficeServer ? db.prepare(`
          SELECT id FROM sessions
          WHERE terminal_id = ? AND UPPER(status) = 'CLOSED' AND synced = 0 AND (remote_id = ? OR closed_at >= ?)
          LIMIT 1
        `).get(terminalId, r.id, typeof r.opened_at === 'string' ? r.opened_at.replace('T', ' ').slice(0, 19) : '') : null;

        if (!localClosedBlock) {
          if (!isBackofficeServer) {
            let localAdopted: any = db.prepare(
              "SELECT * FROM sessions WHERE remote_id = ? AND terminal_id = ? ORDER BY id DESC LIMIT 1"
            ).get(r.id, terminalId);
            if (!localAdopted) {
              const insRes = db.prepare(`
                INSERT INTO sessions (opening_cash, branch_id, terminal_id, username, status, synced, remote_id, opened_at)
                VALUES (?, ?, ?, ?, 'OPEN', 1, ?, ?)
              `).run(
                Number(r.opening_cash || 0),
                r.branch_id || config.current_branch_id || 'BR-MAIN',
                terminalId,
                r.username || 'Cashier',
                r.id,
                r.opened_at || getSriLankaNowString()
              );
              localAdopted = db.prepare("SELECT * FROM sessions WHERE id = ?").get(insRes.lastInsertRowid);
            } else if ((localAdopted.status || '').toUpperCase() !== 'OPEN') {
              db.prepare("UPDATE sessions SET status = 'OPEN', closed_at = NULL, synced = 1 WHERE id = ?").run(localAdopted.id);
              localAdopted = db.prepare("SELECT * FROM sessions WHERE id = ?").get(localAdopted.id);
            }
            return localAdopted;
          }
          return {
            ...r,
            status: 'OPEN'
          };
        }
      }
    }
  } catch (_) {}

  return sess || null;
})

ipcMain.handle('get-all-sessions', async (_, filter?: { startDate?: string; endDate?: string; terminalId?: string; limit?: number }) => {
  const limit = filter?.limit || 250;
  try {
    const isOnline = await checkRemoteConnection();
    if (isOnline) {
      try {
        const pool = getRemotePool();
        let remoteSql = "SELECT * FROM novafreshmart_terminal_shifts WHERE 1=1";
        const rParams: any[] = [];
        if (filter?.terminalId && filter.terminalId !== 'ALL') {
          remoteSql += " AND (terminal_id = ? OR terminal_id LIKE ?)";
          rParams.push(filter.terminalId, `%${filter.terminalId}%`);
        }
        if (filter?.startDate) {
          remoteSql += " AND opened_at >= ?";
          rParams.push(filter.startDate + ' 00:00:00');
        }
        if (filter?.endDate) {
          remoteSql += " AND opened_at <= ?";
          rParams.push(filter.endDate + ' 23:59:59');
        }
        remoteSql += " ORDER BY opened_at DESC LIMIT " + limit;

        const [rawRemoteShifts]: any = await pool.query(remoteSql, rParams);
        const remoteShifts: any[] = Array.isArray(rawRemoteShifts) ? [...rawRemoteShifts] : [];
        const recoveredRemoteShifts = await recoverMissingShiftsFromSales(pool, remoteShifts, {
          terminalId: filter?.terminalId,
          startDate: filter?.startDate,
          endDate: filter?.endDate
        });
        if (recoveredRemoteShifts.length > 0) {
          remoteShifts.push(...recoveredRemoteShifts);
          remoteShifts.sort((a: any, b: any) => String(b.opened_at || '').localeCompare(String(a.opened_at || '')));
        }
        if (remoteShifts.length > 0) {
          // Enrich remote shifts with live sales and cash movements from MariaDB
          const shiftSalesMap = new Map<string, { count: number; revenue: number; cash: number; card: number; other: number }>();
          const shiftTxMap = new Map<string, { cash_in: number; cash_out: number }>();
          try {
            const [salesAgg]: any = await pool.query(`
              SELECT 
                shift_id,
                terminal_id,
                COUNT(*) as bill_count,
                COALESCE(SUM(total), 0) as shift_revenue,
                COALESCE(SUM(CASE
                  WHEN UPPER(payment_method) = 'CASH' AND COALESCE(card_paid, 0) = 0 AND COALESCE(other_paid, 0) = 0 THEN total
                  WHEN cash_paid != 0 THEN (cash_paid - COALESCE(change_returned, 0))
                  ELSE 0
                END), 0) as shift_cash,
                COALESCE(SUM(CASE
                  WHEN UPPER(payment_method) = 'CARD' AND COALESCE(cash_paid, 0) = 0 AND COALESCE(other_paid, 0) = 0 THEN total
                  ELSE COALESCE(card_paid, 0)
                END), 0) as shift_card,
                COALESCE(SUM(CASE
                  WHEN UPPER(payment_method) NOT IN ('CASH', 'CARD') AND UPPER(payment_method) NOT LIKE 'SPLIT%' AND COALESCE(cash_paid, 0) = 0 AND COALESCE(card_paid, 0) = 0 THEN total
                  ELSE COALESCE(other_paid, 0)
                END), 0) as shift_other
              FROM novafreshmart_sales
              GROUP BY shift_id, terminal_id
            `);
            if (Array.isArray(salesAgg)) {
              for (const ss of salesAgg) {
                const val = {
                  count: Number(ss.bill_count || 0),
                  revenue: Number(ss.shift_revenue || 0),
                  cash: Number(ss.shift_cash || 0),
                  card: Number(ss.shift_card || 0),
                  other: Number(ss.shift_other || 0)
                };
                if (ss.shift_id) {
                  shiftSalesMap.set(String(ss.shift_id), val);
                  if (ss.terminal_id) shiftSalesMap.set(`${ss.terminal_id}::${ss.shift_id}`, val);
                }
              }
            }

            const [txAgg]: any = await pool.query(`
              SELECT
                shift_id,
                terminal_id,
                COALESCE(SUM(CASE WHEN UPPER(type) = 'CASH_IN' THEN amount ELSE 0 END), 0) as cash_in,
                COALESCE(SUM(CASE WHEN UPPER(type) IN ('CASH_OUT', 'EXPENSE') THEN amount ELSE 0 END), 0) as cash_out
              FROM novafreshmart_session_transactions
              GROUP BY shift_id, terminal_id
            `);
            if (Array.isArray(txAgg)) {
              for (const stx of txAgg) {
                const val = { cash_in: Number(stx.cash_in || 0), cash_out: Number(stx.cash_out || 0) };
                if (stx.shift_id) {
                  shiftTxMap.set(String(stx.shift_id), val);
                  if (stx.terminal_id) shiftTxMap.set(`${stx.terminal_id}::${stx.shift_id}`, val);
                }
              }
            }
          } catch (_) {}

          let localSql = "SELECT * FROM sessions WHERE 1=1";
          const lParams: any[] = [];
          if (filter?.terminalId && filter.terminalId !== 'ALL') {
            localSql += " AND (terminal_id = ? OR terminal_id LIKE ?)";
            lParams.push(filter.terminalId, `%${filter.terminalId}%`);
          }
          if (filter?.startDate) {
            localSql += " AND opened_at >= ?";
            lParams.push(filter.startDate + ' 00:00:00');
          }
          if (filter?.endDate) {
            localSql += " AND opened_at <= ?";
            lParams.push(filter.endDate + ' 23:59:59');
          }
          localSql += " ORDER BY id DESC LIMIT " + limit;

          const localSessions = db.prepare(localSql).all(...lParams) as any[];
          const localByKey = new Map<string, any>();
          for (const ls of localSessions) {
            if (ls.remote_id) localByKey.set(String(ls.remote_id), ls);
            const fallbackRemote = `SH-${ls.branch_id || 'BR-MAIN'}-${ls.terminal_id || 'TERM-01'}-${ls.id}`;
            localByKey.set(fallbackRemote, ls);
          }

          const remoteIds = new Set(remoteShifts.map((r: any) => String(r.id)));
          const result = remoteShifts.map((r: any) => {
            const shiftIdStr = String(r.id);
            const numSuffix = shiftIdStr.split('-').pop() || shiftIdStr;
            const sm = shiftSalesMap.get(shiftIdStr) || shiftSalesMap.get(`${r.terminal_id}::${numSuffix}`);
            const tx = shiftTxMap.get(shiftIdStr) || shiftTxMap.get(`${r.terminal_id}::${numSuffix}`);
            const totalSales = sm ? sm.revenue : Number(r.total_sales || 0);
            const cashSales = sm ? sm.cash : Number(r.cash_sales || 0);
            const cardSales = sm ? sm.card : Number(r.card_sales || 0);
            const otherSales = sm ? sm.other : Number(r.other_sales || 0);
            const cashIn = tx ? tx.cash_in : Number(r.cash_in || 0);
            const cashOut = tx ? tx.cash_out : Number(r.cash_out || 0);
            const expectedCash = Number(r.opening_cash || 0) + cashSales + cashIn - cashOut;

            // If local terminal has fresher unsynced changes for this exact shift, prefer local status/totals
            const localMatch = localByKey.get(shiftIdStr);
            const useLocalOverride = localMatch && localMatch.synced === 0;

            return {
              ...r,
              total_sales: useLocalOverride ? Number(localMatch.total_sales || totalSales) : totalSales,
              cash_sales: useLocalOverride ? Number(localMatch.cash_sales || cashSales) : cashSales,
              card_sales: useLocalOverride ? Number(localMatch.card_sales || cardSales) : cardSales,
              other_sales: useLocalOverride ? Number(localMatch.other_sales || otherSales) : otherSales,
              cash_in: useLocalOverride ? Number(localMatch.cash_in || cashIn) : cashIn,
              cash_out: useLocalOverride ? Number(localMatch.cash_out || cashOut) : cashOut,
              expected_cash: useLocalOverride ? Number(localMatch.expected_cash || expectedCash) : expectedCash,
              status: useLocalOverride ? localMatch.status : r.status,
              closed_at: useLocalOverride ? localMatch.closed_at : r.closed_at,
              bill_count: sm ? sm.count : (Number(totalSales) > 0 ? 1 : 0),
              actual_cash: r.actual_cash != null ? Number(r.actual_cash) : (r.closing_cash != null ? Number(r.closing_cash) : null),
              closing_cash: r.closing_cash != null ? Number(r.closing_cash) : (r.actual_cash != null ? Number(r.actual_cash) : null)
            };
          });
          for (const ls of localSessions) {
            const fallbackRemote = `SH-${ls.branch_id || 'BR-MAIN'}-${ls.terminal_id || 'TERM-01'}-${ls.id}`;
            if (!remoteIds.has(String(ls.remote_id || '')) && !remoteIds.has(String(ls.id)) && !remoteIds.has(fallbackRemote)) {
              result.push({
                ...ls,
                actual_cash: ls.actual_cash != null ? Number(ls.actual_cash) : (ls.closing_cash != null ? Number(ls.closing_cash) : null),
                closing_cash: ls.closing_cash != null ? Number(ls.closing_cash) : (ls.actual_cash != null ? Number(ls.actual_cash) : null)
              });
            }
          }
          return result;
        }
      } catch (e) {
        console.warn('Failed to fetch remote shifts for get-all-sessions:', e);
      }
    }
  } catch (_) {}

  let fallbackSql = "SELECT * FROM sessions WHERE 1=1";
  const fParams: any[] = [];
  if (filter?.terminalId && filter.terminalId !== 'ALL') {
    fallbackSql += " AND (terminal_id = ? OR terminal_id LIKE ?)";
    fParams.push(filter.terminalId, `%${filter.terminalId}%`);
  }
  if (filter?.startDate) {
    fallbackSql += " AND opened_at >= ?";
    fParams.push(filter.startDate + ' 00:00:00');
  }
  if (filter?.endDate) {
    fallbackSql += " AND opened_at <= ?";
    fParams.push(filter.endDate + ' 23:59:59');
  }
  fallbackSql += " ORDER BY id DESC LIMIT " + limit;
  const localRows = db.prepare(fallbackSql).all(...fParams) as any[];
  return localRows.map((ls: any) => ({
    ...ls,
    actual_cash: ls.actual_cash != null ? Number(ls.actual_cash) : (ls.closing_cash != null ? Number(ls.closing_cash) : null),
    closing_cash: ls.closing_cash != null ? Number(ls.closing_cash) : (ls.actual_cash != null ? Number(ls.actual_cash) : null)
  }));
})

let isOpeningSession = false;

ipcMain.handle('delete-session', async (_, id) => {
  const idStr = String(id ?? '').trim();
  if (!idStr) return { success: false, error: 'Missing session ID' };

  const sess = db.prepare('SELECT id, remote_id, branch_id, terminal_id FROM sessions WHERE id = ? OR remote_id = ? LIMIT 1').get(id, idStr) as any;
  if (sess) {
    db.transaction(() => {
      db.prepare('DELETE FROM session_transactions WHERE session_id = ?').run(sess.id);
      db.prepare('DELETE FROM sessions WHERE id = ?').run(sess.id);
    })();
  } else {
    try { db.prepare('DELETE FROM session_transactions WHERE session_id = ?').run(id); } catch (_) {}
    try { db.prepare('DELETE FROM sessions WHERE id = ? OR remote_id = ?').run(id, idStr); } catch (_) {}
  }

  const branchId = sess?.branch_id || 'BR-MAIN';
  const terminalId = sess?.terminal_id || 'TERM-01';
  const remoteId = sess?.remote_id || (idStr.startsWith('SH-') ? idStr : `SH-${branchId}-${terminalId}-${idStr}`);
  try {
    const isOnline = await checkRemoteConnection(2000);
    if (isOnline) {
      const pool = getRemotePool();
      await pool.query('DELETE FROM novafreshmart_terminal_shifts WHERE id = ? OR id = ?', [remoteId, idStr]);
      await pool.query('INSERT INTO novafreshmart_deleted_records (table_name, record_id) VALUES (?, ?)', ['sessions', remoteId]).catch(() => {});
    }
  } catch (e: any) {
    console.warn('[delete-session] remote delete warning:', e?.message);
  }

  BrowserWindow.getAllWindows().forEach(w => {
    if (!w.isDestroyed()) w.webContents.send('sync-data-updated');
  });
  return { success: true };
})

ipcMain.handle('open-session', async (_, payload) => {
  if (isOpeningSession) {
    throw new Error('A session is already being opened. Please wait a moment.');
  }
  isOpeningSession = true;
  try {
    const openingCash = typeof payload === 'object' ? payload.openingCash : payload;
    const username = typeof payload === 'object' ? payload.username : null;
    const config = getTerminalConfig(db);
    const branchId = config.current_branch_id || 'BR-MAIN';
    const terminalId = (typeof payload === 'object' && payload.terminalId) || config.current_terminal_id || 'TERM-01';
    const nowStr = getSriLankaNowString();

    // Atomically close any old orphan sessions and create the new session in SQLite first
    // so rapid double-clicks cannot create duplicate OPEN sessions.
    const newSessionId = db.transaction(() => {
      db.prepare(`
        UPDATE sessions 
        SET status = 'CLOSED', closed_at = COALESCE(closed_at, ?), synced = 0 
        WHERE terminal_id = ? AND (status = 'OPEN' OR status = 'open')
      `).run(nowStr, terminalId);

      const stmt = db.prepare("INSERT INTO sessions (opening_cash, branch_id, terminal_id, username, status, synced, opened_at) VALUES (?, ?, ?, ?, 'OPEN', 0, ?)");
      const res = stmt.run(Number(openingCash || 0), branchId, terminalId, username || 'Cashier', nowStr);
      return res.lastInsertRowid;
    })();

    const shiftRemoteId = `SH-${branchId}-${terminalId}-${newSessionId}`;

    try {
      const isOnline = await checkRemoteConnection(2500);
      if (isOnline) {
        const pool = getRemotePool();
        await pool.query(`
          UPDATE novafreshmart_terminal_shifts 
          SET status = 'closed', closed_at = COALESCE(closed_at, ?) 
          WHERE terminal_id = ? AND (status = 'open' OR status = 'OPEN')
        `, [nowStr, terminalId]);

        await pool.query(`
          INSERT INTO novafreshmart_terminal_shifts (
            id, branch_id, terminal_id, username, opened_at,
            opening_cash, expected_cash, closing_cash,
            cash_sales, card_sales, other_sales, total_sales,
            total_refunds, cash_in, cash_out, discrepancy, status
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, 0, 0, 0, 0, 0, 0, 0, 'open')
          ON DUPLICATE KEY UPDATE
            status = 'open',
            closed_at = NULL,
            synced_at = CURRENT_TIMESTAMP
        `, [
          shiftRemoteId,
          branchId,
          terminalId,
          username || 'Cashier',
          nowStr,
          Number(openingCash || 0),
          Number(openingCash || 0)
        ]);
        db.prepare('UPDATE sessions SET synced = 1, remote_id = ? WHERE id = ?').run(shiftRemoteId, newSessionId);
      }
    } catch (remErr: any) {
      console.warn('[open-session] remote sync warning:', remErr?.message);
    }

    BrowserWindow.getAllWindows().forEach(w => {
      if (!w.isDestroyed()) w.webContents.send('sync-data-updated');
    });
    setTimeout(() => runFullSync(db), 500);
    return { success: true, id: newSessionId };
  } finally {
    isOpeningSession = false;
  }
});

ipcMain.handle('close-session', async (_, { sessionId, actualCash, expectedCash, totalSales, cashSales, cardSales, otherSales, totalRefunds, cashIn, cashOut }: any = {}) => {
  try {
    const config = getTerminalConfig(db);
    const actual = Number(actualCash || 0);
    const expected = Number(expectedCash || 0);
    const discrepancy = actual - expected;
    const branchId = config.current_branch_id || 'BR-MAIN';
    const terminalId = config.current_terminal_id || 'TERM-01';
    const closedAt = getSriLankaNowString();
    const sessionIdStr = String(sessionId ?? '');

    const targetSess: any = db.prepare(`
      SELECT *
      FROM sessions
      WHERE id = ? OR remote_id = ? OR (terminal_id = ? AND LOWER(status) = 'open')
      ORDER BY id DESC LIMIT 1
    `).get(sessionId, sessionIdStr, terminalId);

    const targetTerm = targetSess?.terminal_id || terminalId;
    const targetBranch = targetSess?.branch_id || branchId;
    const targetRemoteId = targetSess?.remote_id || (sessionIdStr.startsWith('SH-') ? sessionIdStr : `SH-${targetBranch}-${targetTerm}-${targetSess?.id || sessionId}`);

    const stmt = db.prepare(`
      UPDATE sessions 
      SET status = 'CLOSED', closed_at = ?, actual_cash = ?, expected_cash = ?,
          total_sales = ?, cash_sales = ?, card_sales = ?, other_sales = ?,
          total_refunds = ?, cash_in = ?, cash_out = ?, discrepancy = ?, synced = 0
      WHERE id = ? OR remote_id = ? OR (terminal_id = ? AND LOWER(status) = 'open')
    `);
    stmt.run(
      closedAt,
      actual,
      expected,
      Number(totalSales || 0),
      Number(cashSales || 0),
      Number(cardSales || 0),
      Number(otherSales || 0),
      Number(totalRefunds || 0),
      Number(cashIn || 0),
      Number(cashOut || 0),
      discrepancy,
      sessionId,
      sessionIdStr,
      targetTerm
    );

    // Immediately close this terminal's open shifts in remote MariaDB as well
    let remoteUpdated = false;
    try {
      const isOnline = await checkRemoteConnection(2500);
      if (isOnline) {
        const pool = getRemotePool();
        const [updRes]: any = await pool.query(`
          UPDATE novafreshmart_terminal_shifts
          SET status = 'closed', closed_at = ?,
              closing_cash = ?, expected_cash = ?, cash_sales = ?,
              card_sales = ?, other_sales = ?, total_sales = ?,
              cash_in = ?, cash_out = ?, discrepancy = ?,
              synced_at = CURRENT_TIMESTAMP
          WHERE id = ? OR id = ? OR id = ? OR (terminal_id = ? AND LOWER(status) = 'open')
        `, [
          closedAt,
          actual, expected, Number(cashSales || 0),
          Number(cardSales || 0), Number(otherSales || 0), Number(totalSales || 0),
          Number(cashIn || 0), Number(cashOut || 0), discrepancy,
          sessionIdStr, targetRemoteId, `SH-${targetBranch}-${targetTerm}-${sessionId}`,
          targetTerm
        ]);
        if (updRes && Number(updRes.affectedRows || 0) > 0) {
          remoteUpdated = true;
        } else {
          await pool.query(`
            INSERT INTO novafreshmart_terminal_shifts (
              id, branch_id, terminal_id, username, opened_at, closed_at,
              opening_cash, expected_cash, closing_cash,
              cash_sales, card_sales, other_sales, total_sales,
              total_refunds, cash_in, cash_out, discrepancy, status
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'closed')
            ON DUPLICATE KEY UPDATE
              status = 'closed', closed_at = VALUES(closed_at),
              closing_cash = VALUES(closing_cash), expected_cash = VALUES(expected_cash),
              cash_sales = VALUES(cash_sales), card_sales = VALUES(card_sales),
              other_sales = VALUES(other_sales), total_sales = VALUES(total_sales),
              cash_in = VALUES(cash_in), cash_out = VALUES(cash_out),
              discrepancy = VALUES(discrepancy), synced_at = CURRENT_TIMESTAMP
          `, [
            targetRemoteId,
            targetBranch,
            targetTerm,
            targetSess?.username || 'Cashier',
            targetSess?.opened_at || closedAt,
            closedAt,
            Number(targetSess?.opening_cash || 0),
            expected,
            actual,
            Number(cashSales || 0),
            Number(cardSales || 0),
            Number(otherSales || 0),
            Number(totalSales || 0),
            Number(totalRefunds || 0),
            Number(cashIn || 0),
            Number(cashOut || 0),
            discrepancy
          ]);
          remoteUpdated = true;
        }
      }
    } catch (err: any) {
      console.warn('[close-session] Could not update remote shift immediately:', err);
      recordAppError('close-session-remote', err?.message || String(err), err?.stack);
    }

    if (remoteUpdated) {
      try {
        db.prepare('UPDATE sessions SET synced = 1, remote_id = COALESCE(remote_id, ?) WHERE id = ?').run(targetRemoteId, targetSess?.id || sessionId);
      } catch (_) {}
    }

    BrowserWindow.getAllWindows().forEach(w => {
      if (!w.isDestroyed()) w.webContents.send('sync-data-updated');
    });

    setTimeout(() => runFullSync(db), 500);
    setTimeout(async () => {
      try {
        await performLocalSnapshot({ label: 'ShiftEnd_Auto', notes: 'Automated shift-end snapshot' });
      } catch(e: any) {
        console.warn('Shift end auto-backup error:', e);
      }
    }, 1500);
    return { success: true, sessionId };
  } catch (closeErr: any) {
    console.error('[close-session] Fatal close-session error:', closeErr);
    recordAppError('close-session', closeErr?.message || String(closeErr), closeErr?.stack);
    throw closeErr;
  }
});

ipcMain.handle('force-reset-terminal-session', async (_, customTerminalId) => {
  const config = getTerminalConfig(db);
  const terminalId = customTerminalId || config.current_terminal_id || 'TERM-01';
  const nowCloseStr = getSriLankaNowString();
  db.prepare(`
    UPDATE sessions 
    SET status = 'CLOSED', closed_at = ?, synced = 0 
    WHERE terminal_id = ? AND (status = 'OPEN' OR status = 'open')
  `).run(nowCloseStr, terminalId);

  try {
    const isOnline = await checkRemoteConnection(2500);
    if (isOnline) {
      const pool = getRemotePool();
      const [updReset]: any = await pool.query(`
        UPDATE novafreshmart_terminal_shifts 
        SET status = 'closed', closed_at = ? 
        WHERE terminal_id = ? AND (status = 'open' OR status = 'OPEN')
      `, [nowCloseStr, terminalId]);

      if (!updReset || Number(updReset.affectedRows || 0) === 0) {
        const [existingTermShifts]: any = await pool.query(
          'SELECT id, terminal_id, opened_at, status, closed_at FROM novafreshmart_terminal_shifts WHERE terminal_id = ? ORDER BY opened_at DESC LIMIT 20',
          [terminalId]
        );
        const recOpen = (await recoverMissingShiftsFromSales(pool, existingTermShifts || [], { terminalId }))
          .filter((r: any) => (r.status || '').toLowerCase() === 'open');
        for (const r of recOpen) {
          await pool.query(`
            INSERT INTO novafreshmart_terminal_shifts (
              id, branch_id, terminal_id, username, opened_at, closed_at,
              opening_cash, expected_cash, closing_cash,
              cash_sales, card_sales, other_sales, total_sales, status
            ) VALUES (?, ?, ?, ?, ?, ?, 0, ?, 0, ?, ?, ?, ?, 'closed')
            ON DUPLICATE KEY UPDATE status = 'closed', closed_at = VALUES(closed_at)
          `, [
            r.id, r.branch_id || config.current_branch_id || 'BR-MAIN', terminalId, r.username || 'Cashier',
            r.opened_at || nowCloseStr, nowCloseStr, Number(r.expected_cash || 0),
            Number(r.cash_sales || 0), Number(r.card_sales || 0), Number(r.other_sales || 0), Number(r.total_sales || 0)
          ]);
        }
      }

      try {
        await pool.query(`
          INSERT INTO novafreshmart_terminal_logs (branch_id, terminal_id, username, action_type, details)
          VALUES (?, ?, ?, 'FORCE_RESET_SESSION', ?)
        `, [
          config.current_branch_id || 'BR-MAIN',
          terminalId,
          config.current_terminal_name || config.current_terminal_id || 'Admin',
          `Force closed/reset open session on ${terminalId} from ${config.current_terminal_id || 'local'} at ${nowCloseStr}`
        ]);
      } catch (_) {}
    }
  } catch (_) {}

  BrowserWindow.getAllWindows().forEach(w => {
    if (!w.isDestroyed()) w.webContents.send('sync-data-updated');
  });
  setTimeout(() => runFullSync(db), 500);
  return { success: true };
});

ipcMain.handle('get-session-details', async (_, sessionIdArg) => {
  const isObj = sessionIdArg && typeof sessionIdArg === 'object';
  const sessionId = isObj ? (sessionIdArg.remote_id || sessionIdArg.id || sessionIdArg.sessionId || '') : sessionIdArg;
  const argRemoteId = isObj && sessionIdArg.remote_id ? String(sessionIdArg.remote_id) : null;
  const argLocalId = isObj && sessionIdArg.id != null ? Number(sessionIdArg.id) : null;
  const argTerminalId = isObj && sessionIdArg.terminal_id ? String(sessionIdArg.terminal_id) : null;

  const rawId = String(sessionId || '').trim();
  const lookupKey = argRemoteId || rawId;
  const isCloudShiftId = /^SH-/i.test(lookupKey) || /^SH-/i.test(rawId);
  const numericMatch = rawId.match(/(\d+)$/);
  const numericId = (argLocalId != null && Number.isFinite(argLocalId))
    ? argLocalId
    : (numericMatch ? Number(numericMatch[1]) : (!isNaN(Number(rawId)) && rawId !== '' ? Number(rawId) : null));

  let session: any = null;
  let fromCloudShift = false;

  if (isCloudShiftId) {
    // Cloud shift ID (e.g. SH-BR-MAIN-TERM-01-54): match strictly by exact remote_id locally,
    // NEVER by bare auto-increment local sessions.id across terminals.
    session = db.prepare('SELECT * FROM sessions WHERE remote_id = ? ORDER BY id DESC LIMIT 1').get(lookupKey);
  } else {
    session = db.prepare(`
      SELECT * FROM sessions 
      WHERE (id = ? OR remote_id = ?) AND (? IS NULL OR terminal_id = ?)
      ORDER BY id DESC LIMIT 1
    `).get(numericId ?? rawId, lookupKey, argTerminalId, argTerminalId);
    if (!session && numericId != null && !argTerminalId) {
      session = db.prepare('SELECT * FROM sessions WHERE id = ? OR remote_id = ? ORDER BY id DESC LIMIT 1').get(numericId, lookupKey);
    }
  }

  // Always check live MariaDB first for cloud shift IDs (or when missing locally) so Backoffice shows the authoritative count/audit/cashier
  try {
    const isOnline = await checkRemoteConnection(1500);
    if (isOnline && (isCloudShiftId || !session)) {
      const pool = getRemotePool();
      const [remoteShifts]: any = isCloudShiftId
        ? await pool.query('SELECT * FROM novafreshmart_terminal_shifts WHERE id = ? LIMIT 1', [lookupKey])
        : await pool.query(
            'SELECT * FROM novafreshmart_terminal_shifts WHERE id = ? OR (id LIKE ? AND (? IS NULL OR terminal_id = ?)) LIMIT 1',
            [lookupKey, `%-${rawId}`, argTerminalId, argTerminalId]
          );

      if (Array.isArray(remoteShifts) && remoteShifts.length > 0) {
        const rs = remoteShifts[0];
        if (!session || session.synced !== 0) {
          session = rs;
          fromCloudShift = true;
        }
      } else if (!session) {
        const recoveredList = await recoverMissingShiftsFromSales(pool, [], { terminalId: argTerminalId || undefined });
        const matchedRec = recoveredList.find((r: any) => {
          const rSuffix = String(r.id || '').split('-').pop();
          return r.id === lookupKey || r.id === rawId || (numericId != null && Number(rSuffix) === Number(numericId) && (!argTerminalId || r.terminal_id === argTerminalId));
        });
        if (matchedRec) {
          session = matchedRec;
          fromCloudShift = true;
        }
      }
    }
  } catch (e: any) {
    console.warn('[get-session-details] pre-fetch cloud shift error:', e?.message || e);
  }

  let transactions: any[] = [];
  let invoices: any[] = [];

  if (session && !fromCloudShift) {
    const shiftId = session.remote_id || session.id;
    transactions = db.prepare(`
      SELECT * FROM session_transactions 
      WHERE session_id = ? OR shift_id = ? OR (shift_id IS NOT NULL AND session_id = ?)
         OR (terminal_id = ? AND created_at >= ? AND (created_at <= ? OR ? IS NULL))
      ORDER BY created_at ASC, id ASC
    `).all(session.id, shiftId, lookupKey, session.terminal_id, session.opened_at, session.closed_at, session.closed_at);
    invoices = db.prepare('SELECT * FROM invoices WHERE session_id = ? ORDER BY id ASC').all(session.id);

    // If no direct session_id match (e.g. from cloud pull or legacy records), look up by shift time window & terminal
    if (invoices.length === 0 && session.opened_at && typeof session.id === 'number') {
      try {
        invoices = db.prepare(`
          SELECT * FROM invoices 
          WHERE (terminal_id = ? OR ? IS NULL)
            AND created_at >= ?
            AND (created_at <= ? OR ? IS NULL)
          ORDER BY id ASC
        `).all(session.terminal_id, session.terminal_id, session.opened_at, session.closed_at, session.closed_at);

        if (invoices.length > 0) {
          db.prepare(`
            UPDATE invoices SET session_id = ? 
            WHERE (terminal_id = ? OR ? IS NULL)
              AND created_at >= ?
              AND (created_at <= ? OR ? IS NULL)
          `).run(session.id, session.terminal_id, session.terminal_id, session.opened_at, session.closed_at, session.closed_at);
        }
      } catch (_) {}
    }
  }

  // If invoices or transactions not found locally (or shift came directly from cloud), query remote MariaDB
  if (session && (invoices.length === 0 || transactions.length === 0)) {
    try {
      const isOnline = await checkRemoteConnection(1500);
      if (isOnline) {
        const pool = getRemotePool();

        if (invoices.length === 0) {
          const shiftId = session.remote_id || session.id;
          const numIdStr = numericId != null ? String(numericId) : (String(shiftId).match(/(\d+)$/)?.[1] || String(shiftId));
          const [remoteSales]: any = await pool.query(
            "SELECT * FROM novafreshmart_sales WHERE terminal_id = ? AND (shift_id = ? OR shift_id = ? OR (created_at >= ? AND (created_at <= ? OR ? IS NULL))) ORDER BY created_at ASC",
            [session.terminal_id, shiftId, numIdStr, session.opened_at, session.closed_at, session.closed_at]
          );
          if (Array.isArray(remoteSales) && remoteSales.length > 0) {
            invoices = remoteSales.map((s: any) => ({
              id: s.id,
              invoice_no: s.invoice_no,
              invoice_number: s.invoice_no,
              total: Number(s.total || 0),
              subtotal: Number(s.subtotal || 0),
              discount: Number(s.discount || 0),
              payment_method: s.payment_method || 'CASH',
              cash_paid: Number(s.cash_paid || (s.payment_method === 'CASH' ? s.total : 0)),
              card_paid: Number(s.card_paid || (s.payment_method === 'CARD' ? s.total : 0)),
              other_paid: Number(s.other_paid || 0),
              balance_due: Number(s.balance_due || 0),
              change_returned: Number(s.change_returned || 0),
              created_at: s.created_at,
              cashier: s.cashier || session.username || 'Cashier',
              status: s.status || 'PAID',
              sale_type: s.sale_type || 'NORMAL',
              items: s.items_json || '[]'
            }));
          }
        }

        if (session && transactions.length === 0) {
          const shiftId = session.remote_id || session.id;
          const numIdStr = numericId ? String(numericId) : (String(shiftId).match(/(\d+)$/)?.[1] || String(shiftId));
          const [remoteTxs]: any = await pool.query(
            "SELECT * FROM novafreshmart_session_transactions WHERE shift_id = ? OR shift_id = ? OR shift_id LIKE ? OR session_id = ? OR (terminal_id = ? AND created_at >= ? AND (created_at <= ? OR ? IS NULL)) ORDER BY created_at ASC",
            [shiftId, numIdStr, `%-${sessionId}`, numIdStr, session.terminal_id, session.opened_at, session.closed_at, session.closed_at]
          );
          if (Array.isArray(remoteTxs) && remoteTxs.length > 0) {
            transactions = remoteTxs.map((t: any) => ({
              id: t.id,
              session_id: session.id,
              shift_id: t.shift_id,
              terminal_id: t.terminal_id,
              type: t.type,
              amount: Number(t.amount || 0),
              notes: t.notes,
              created_at: t.created_at
            }));
          }
        }
      }
    } catch (e: any) {
      console.warn('[get-session-details] remote fetch error:', e.message);
    }
  }

  if (!session) return null;
  session = {
    ...session,
    actual_cash: session.actual_cash != null ? Number(session.actual_cash) : (session.closing_cash != null ? Number(session.closing_cash) : 0),
    closing_cash: session.closing_cash != null ? Number(session.closing_cash) : (session.actual_cash != null ? Number(session.actual_cash) : 0)
  };
  return { session, transactions, invoices };
});

ipcMain.handle('audit-shift-actual-cash', async (_, { sessionId, shiftId, actualCash, notes, auditedBy = 'Admin' }: any) => {
  const actual = Number(actualCash || 0);
  const targetId = String(shiftId || sessionId || '').trim();
  const isCloudShiftTarget = /^SH-/i.test(targetId) || /^SH-/i.test(String(sessionId || ''));
  console.log(`[audit-shift-actual-cash] Auditing shift ${targetId} with actual cash Rs. ${actual}`);

  // 1. Fetch current session data from local SQLite (strictly by remote_id for SH- cloud IDs)
  let sess: any = isCloudShiftTarget
    ? db.prepare('SELECT * FROM sessions WHERE remote_id = ? LIMIT 1').get(targetId)
    : db.prepare('SELECT * FROM sessions WHERE id = ? OR remote_id = ? LIMIT 1').get(sessionId, targetId);

  // If online, also fetch from MariaDB (authoritative for multi-terminal shifts)
  let remoteShift: any = null;
  try {
    const isOnline = await checkRemoteConnection(2000);
    if (isOnline) {
      const pool = getRemotePool();
      const [rows]: any = isCloudShiftTarget
        ? await pool.query('SELECT * FROM novafreshmart_terminal_shifts WHERE id = ? LIMIT 1', [targetId])
        : await pool.query('SELECT * FROM novafreshmart_terminal_shifts WHERE id = ? OR id LIKE ? LIMIT 1', [targetId, `%-${sessionId}`]);
      if (Array.isArray(rows) && rows.length > 0) {
        remoteShift = rows[0];
      }
    }
  } catch (err: any) {
    console.warn('[audit-shift-actual-cash] Error querying remote shift:', err.message);
  }

  const openingCash = Number(remoteShift?.opening_cash ?? sess?.opening_cash ?? 0);
  const cashSales = Number(remoteShift?.cash_sales ?? sess?.cash_sales ?? 0);
  const cashIn = Number(remoteShift?.cash_in ?? sess?.cash_in ?? 0);
  const cashOut = Number(remoteShift?.cash_out ?? sess?.cash_out ?? 0);

  // Expected Cash = Opening Balance + Net Cash Sales + Cash In - Cash Out
  const expectedCash = openingCash + cashSales + cashIn - cashOut;
  const discrepancy = actual - expectedCash;
  const auditNote = `Audited by ${auditedBy}${notes ? ': ' + notes : ''}`;

  // 2. Update local SQLite if session exists
  if (sess) {
    db.prepare(`
      UPDATE sessions SET
        actual_cash = ?,
        closing_cash = ?,
        expected_cash = ?,
        discrepancy = ?,
        notes = CASE WHEN notes IS NULL OR notes = '' THEN ? ELSE notes || ' | ' || ? END,
        synced = 0
      WHERE id = ?
    `).run(actual, actual, expectedCash, discrepancy, auditNote, auditNote, sess.id);
  }

  // 3. Update remote MariaDB
  try {
    const isOnline = await checkRemoteConnection(2000);
    if (isOnline) {
      const pool = getRemotePool();
      if (isCloudShiftTarget) {
        await pool.query(`
          UPDATE novafreshmart_terminal_shifts SET
            closing_cash = ?,
            expected_cash = ?,
            discrepancy = ?,
            notes = CONCAT(COALESCE(notes, ''), ' | ', ?),
            synced_at = CURRENT_TIMESTAMP
          WHERE id = ?
        `, [actual, expectedCash, discrepancy, auditNote, targetId]);
      } else {
        await pool.query(`
          UPDATE novafreshmart_terminal_shifts SET
            closing_cash = ?,
            expected_cash = ?,
            discrepancy = ?,
            notes = CONCAT(COALESCE(notes, ''), ' | ', ?),
            synced_at = CURRENT_TIMESTAMP
          WHERE id = ? OR id LIKE ?
        `, [actual, expectedCash, discrepancy, auditNote, targetId, `%-${sessionId}`]);
      }

      // Also log audit activity
      const branchId = sess?.branch_id || remoteShift?.branch_id || 'BR-MAIN';
      const terminalId = sess?.terminal_id || remoteShift?.terminal_id || 'TERM-01';
      await pool.query(`
        INSERT INTO novafreshmart_terminal_logs (branch_id, terminal_id, username, action_type, details)
        VALUES (?, ?, ?, 'SHIFT_AUDIT', ?)
      `, [branchId, terminalId, auditedBy, `Shift #${targetId} actual cash counted as Rs. ${actual.toFixed(2)}, variance: Rs. ${discrepancy.toFixed(2)} (${auditNote})`]);
    }
  } catch (err: any) {
    console.warn('[audit-shift-actual-cash] Error updating remote shift:', err.message);
  }

  return {
    success: true,
    actual_cash: actual,
    expected_cash: expectedCash,
    discrepancy,
    notes: auditNote
  };
});

let lastCheckoutSignature = '';
let lastCheckoutTime = 0;
let lastCheckoutInvoiceId = 0;

ipcMain.handle('checkout', async (_, { 
  items, total, subtotal: passedSubtotal, discount = 0, method, sessionId, customerId, saleType, parentInvoiceId, markRefundedId, claimedPoints,
  orderType = 'takeaway', tableNo = null, customerName = null, customerPhone = null, pricingType = 'retail',
  cashPaid = 0, cardPaid = 0, otherPaid = 0, balanceDue = 0, changeReturned = 0, cashier = 'Cashier'
}: any) => {
  const cartItems = Array.isArray(items) ? items : [];
  if (!cartItems || cartItems.length === 0) {
    throw new Error('Cannot complete checkout: Cart is empty.');
  }

  if (!saleType) {
    const allNeg = cartItems.length > 0 && cartItems.every((i: any) => Number(i.quantity || 0) < 0);
    const someNeg = cartItems.some((i: any) => Number(i.quantity || 0) < 0);
    saleType = allNeg ? 'REFUND' : (someNeg ? 'EXCHANGE' : 'SALE');
  }

  // Calculate items subtotal and total discount to prevent 0-total bugs
  let calculatedSubtotal = 0;
  let itemsDiscount = 0;
  for (const it of cartItems) {
    const p = Number(it.price || 0);
    const q = Number(it.quantity || 1);
    calculatedSubtotal += p * q;
    itemsDiscount += Number(it.discount || 0);
  }
  const totalDiscount = Number(discount || 0) + itemsDiscount;

  let finalSubtotal = Number(passedSubtotal != null && Number(passedSubtotal) > 0 ? passedSubtotal : calculatedSubtotal);
  let finalTotal = Number(total);

  // Safeguard: If finalTotal is 0 but items have positive sum, correct finalTotal
  if ((!finalTotal || finalTotal === 0 || isNaN(finalTotal)) && calculatedSubtotal > 0 && String(saleType).toUpperCase() !== 'REFUND') {
    finalTotal = Math.max(0, calculatedSubtotal - totalDiscount);
    if (finalTotal === 0 && calculatedSubtotal > 0 && totalDiscount < calculatedSubtotal) {
      finalTotal = calculatedSubtotal;
    }
    console.log(`[checkout] Auto-corrected total from 0 to ${finalTotal} (items subtotal: ${calculatedSubtotal})`);
  } else if (String(saleType).toUpperCase() === 'REFUND' && calculatedSubtotal < 0 && (!finalTotal || finalTotal === 0)) {
    finalTotal = calculatedSubtotal;
  }
  if (!finalSubtotal || finalSubtotal === 0 || isNaN(finalSubtotal)) {
    finalSubtotal = calculatedSubtotal !== 0 ? calculatedSubtotal : finalTotal;
  }

  const config = getTerminalConfig(db);
  const branchId = config.current_branch_id || 'BR-MAIN';
  const terminalId = config.current_terminal_id || 'TERM-01';

  // STRICT SESSION ENFORCEMENT: Terminal must have an open cash register session
  let activeSession: any = null;
  if (sessionId) {
    activeSession = db.prepare("SELECT * FROM sessions WHERE (id = ? OR remote_id = ?) AND (status = 'OPEN' OR status = 'open') AND terminal_id = ?").get(sessionId, String(sessionId), terminalId);
  }
  if (!activeSession) {
    activeSession = db.prepare("SELECT * FROM sessions WHERE terminal_id = ? AND (status = 'OPEN' OR status = 'open') ORDER BY id DESC LIMIT 1").get(terminalId);
  }
  if (!activeSession) {
    throw new Error(`Billing is blocked: No active cash register session is OPEN for this terminal (${terminalId}). Please open a session before billing.`);
  }
  const resolvedSessionId = activeSession.id;

  // Deduplicate rapid accidental double-submissions (e.g. double click or rapid F10 keypress)
  const cartSig = `${resolvedSessionId}_${cartItems.map((i: any) => `${i.id || i.name}:${i.quantity}:${i.price}`).join('|')}_${method}_${finalTotal}`;
  const nowMs = Date.now();
  if (cartSig === lastCheckoutSignature && (nowMs - lastCheckoutTime) < 2500 && lastCheckoutInvoiceId > 0) {
    console.warn(`[checkout] Blocked rapid duplicate checkout (${nowMs - lastCheckoutTime}ms gap). Returning existing invoice #${lastCheckoutInvoiceId}`);
    return lastCheckoutInvoiceId;
  }

  const deductProductStmt = db.prepare('UPDATE products SET stock = stock - @quantity WHERE id = @id');
  const deductVariantStmt = db.prepare('UPDATE product_variants SET stock = stock - @quantity WHERE id = @variantId');
  const nowStr = getSriLankaNowString();
  const invoiceStmt = db.prepare(`
    INSERT INTO invoices (
      session_id, total, subtotal, discount, items, payment_method, customer_id, customer_name, customer_phone, sale_type, parent_invoice_id,
      branch_id, terminal_id, order_type, table_no, pricing_type,
      cash_paid, card_paid, other_paid, balance_due, change_returned, cashier, synced, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
  `);
  const ledgerStmt = db.prepare('INSERT INTO inventory_ledger (product_id, transaction_type, reference_id, qty_change, balance_after, unit_cost, notes, created_by, created_at, synced) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)');

  let invoiceId = 0;

  const upperMethod = String(method || '').toUpperCase();
  const isSplitMethod = upperMethod.startsWith('SPLIT');
  const hasExplicitTenders = Number(cashPaid || 0) !== 0 || Number(cardPaid || 0) !== 0 || Number(otherPaid || 0) !== 0;
  const cPaid = hasExplicitTenders
    ? Number(cashPaid || 0)
    : (!isSplitMethod && upperMethod === 'CASH' ? finalTotal : 0);
  const cdPaid = hasExplicitTenders
    ? Number(cardPaid || 0)
    : (!isSplitMethod && upperMethod === 'CARD' ? finalTotal : 0);
  const oPaid = hasExplicitTenders
    ? Number(otherPaid || 0)
    : (!isSplitMethod && upperMethod !== 'CASH' && upperMethod !== 'CARD' ? finalTotal : 0);
  const chgRet = Number(changeReturned || 0);
  const netCashReceived = (!hasExplicitTenders && upperMethod === 'CASH')
    ? Number(finalTotal || 0)
    : (cPaid !== 0 ? ((cPaid + cdPaid + oPaid) > (finalTotal + 0.01) ? (cPaid - chgRet) : cPaid) : 0);
  const modifiedBatchIds: number[] = [];

  const transaction = db.transaction((cartItemsToSave) => {
    const info = invoiceStmt.run(
      resolvedSessionId, finalTotal, finalSubtotal, totalDiscount, JSON.stringify(cartItemsToSave), method,
      customerId || null, customerName || null, customerPhone || null, saleType, parentInvoiceId || null,
      branchId, terminalId, orderType, tableNo, pricingType,
      cPaid,
      cdPaid,
      oPaid,
      Number(balanceDue || 0),
      Number(changeReturned || 0),
      cashier,
      nowStr
    );
    invoiceId = info.lastInsertRowid;
    lastCheckoutSignature = cartSig;
    lastCheckoutTime = Date.now();
    lastCheckoutInvoiceId = invoiceId;
    try {
      db.prepare('UPDATE invoices SET invoice_no = ? WHERE id = ?').run(`INV-${invoiceId}`, invoiceId);
    } catch (_) {}

    // Update active session sales totals in local SQLite using netCashReceived (excluding change returned)
    if (resolvedSessionId) {
      try {
        const isRef = (Number(finalTotal || 0) < 0) || String(saleType).toUpperCase() === 'REFUND';
        const returnItemsSum = cartItemsToSave.filter((i: any) => Number(i.quantity || 0) < 0 || i.is_return)
          .reduce((sum: number, it: any) => sum + Math.abs(Number(it.price || 0) * Number(it.quantity || 0)), 0);
        const refAmt = (isRef ? Math.abs(Number(finalTotal || 0)) : 0) + returnItemsSum;

        db.prepare(`
          UPDATE sessions 
          SET total_sales = COALESCE(total_sales, 0) + ?,
              cash_sales = COALESCE(cash_sales, 0) + ?,
              card_sales = COALESCE(card_sales, 0) + ?,
              other_sales = COALESCE(other_sales, 0) + ?,
              total_refunds = COALESCE(total_refunds, 0) + ?,
              expected_cash = COALESCE(opening_cash, 0) + (COALESCE(cash_sales, 0) + ?) + COALESCE(cash_in, 0) - COALESCE(cash_out, 0),
              synced = 0
          WHERE id = ?
        `).run(Number(finalTotal || 0), netCashReceived, cdPaid, oPaid, refAmt, netCashReceived, resolvedSessionId);
      } catch (err) {
        console.warn('Could not update session sales in checkout:', err);
      }
    }
    
    if (markRefundedId) {
      db.prepare('UPDATE invoices SET is_refunded = 1 WHERE id = ?').run(markRefundedId);
    }
    
    // Credit Sale Processing
    if (method === 'Credit' && customerId && finalTotal > 0) {
      const acct = db.prepare('SELECT id FROM credit_accounts WHERE customer_id = ?').get(customerId) as any;
      if (acct) {
        db.prepare('UPDATE credit_accounts SET balance = balance + ? WHERE id = ?').run(finalTotal, acct.id);
        db.prepare('INSERT INTO credit_transactions (account_id, type, amount, reference_id, notes) VALUES (?, ?, ?, ?, ?)').run(acct.id, 'CHARGE', finalTotal, invoiceId, 'Credit Sale INV-'+invoiceId);
      } else {
        const newAcct = db.prepare('INSERT INTO credit_accounts (customer_id, balance, credit_limit) VALUES (?, ?, 0)').run(customerId, finalTotal);
        db.prepare('INSERT INTO credit_transactions (account_id, type, amount, reference_id, notes) VALUES (?, ?, ?, ?, ?)').run(newAcct.lastInsertRowid, 'CHARGE', finalTotal, invoiceId, 'Credit Sale INV-'+invoiceId);
      }
    }
    // Handle Credit Refund
    if (method === 'Credit' && customerId && finalTotal < 0) {
      const acct = db.prepare('SELECT id FROM credit_accounts WHERE customer_id = ?').get(customerId) as any;
      if (acct) {
        db.prepare('UPDATE credit_accounts SET balance = balance + ? WHERE id = ?').run(finalTotal, acct.id);
        db.prepare('INSERT INTO credit_transactions (account_id, type, amount, reference_id, notes) VALUES (?, ?, ?, ?, ?)').run(acct.id, 'REFUND', Math.abs(finalTotal), invoiceId, 'Credit Refund REF-'+invoiceId);
      }
    }

    // Loyalty Points (Configurable Points per Rs. 100 spent & Points Redemption)
    if (customerId) {
      try {
        const settings = db.prepare("SELECT * FROM settings").all().reduce((acc: any, s: any) => { 
          try { acc[s.key] = JSON.parse(s.value); } catch(e) { acc[s.key] = s.value; }
          return acc; 
        }, {});

        const loyaltyEnabled = settings.loyalty_enabled !== false && settings.loyalty_enabled !== 'false';
        if (loyaltyEnabled) {
          const pointsPer100 = Number(settings.loyalty_points_per_100) > 0 ? Number(settings.loyalty_points_per_100) : 1;
          let pointsEarned = 0;
          if (total > 0) {
            pointsEarned = Math.floor((total / 100) * pointsPer100);
          }
          const pointsClaimed = Math.max(0, Number(claimedPoints) || 0);
          const finalPointsChange = pointsEarned - pointsClaimed;

          if (finalPointsChange !== 0) {
            db.prepare('UPDATE customers SET points = MAX(0, points + ?) WHERE id = ?').run(finalPointsChange, customerId);

            // Sync updated points to central MariaDB
            try {
              const updatedCust: any = db.prepare('SELECT * FROM customers WHERE id = ?').get(customerId);
              if (updatedCust) {
                const pool = getRemotePool();
                pool.query(`
                  INSERT INTO novafreshmart_customers (id, branch_id, name, phone, points, credit_balance)
                  VALUES (?, ?, ?, ?, ?, ?)
                  ON DUPLICATE KEY UPDATE points = VALUES(points)
                `, [
                  `CUST-${updatedCust.id}`,
                  branchId,
                  updatedCust.name,
                  updatedCust.phone || '',
                  updatedCust.points || 0,
                  0
                ]).catch(() => {});
              }
            } catch(e) {}
          }
        }
      } catch(err) {
        console.warn('Error updating loyalty points:', err);
      }
    }

    for (const item of cartItems) {
      // Custom/open items: log into custom_bill_items audit trail and skip stock deduction
      if ((item.is_custom || item.id < 0) && !item.is_return && item.quantity > 0) {
        try {
          db.prepare(`
            INSERT INTO custom_bill_items (
              invoice_id, branch_id, terminal_id, cashier, item_name, quantity, unit, unit_price, total_price, notes, synced
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
          `).run(
            invoiceId,
            branchId,
            terminalId,
            cashier,
            item.name,
            Number(item.quantity || 1),
            item.unit || 'pc',
            Number(item.price || 0),
            Number(item.price || 0) * Number(item.quantity || 1),
            item.custom_notes || ''
          );
        } catch (e) {
          console.warn('Error recording custom bill item:', e);
        }
        continue;
      }

      // Catalog products (both normal sales and returned items for refund/exchange)
      if (item.id && item.id > 0) {
        const isReturn = Number(item.quantity || 0) < 0;
        const isDamaged = Boolean(item.is_damaged || item.return_condition === 'damage');
        const isExchange = String(saleType).toUpperCase() === 'EXCHANGE';

        let type = 'SALE';
        let change = -Number(item.quantity || 0);
        let notes = `Invoice #${invoiceId}`;
        let usedCostPrice: number | null = null;

        if (isReturn) {
          if (isDamaged) {
            type = 'DAMAGE';
            change = 0; // Damaged items are not restored into salable stock
            notes = `Invoice #${invoiceId} (Damaged Return - Not Restocked)`;
          } else {
            type = isExchange ? 'EXCHANGE' : 'REFUND';
            change = Math.abs(Number(item.quantity || 0));
            notes = `Invoice #${invoiceId} (${type} Restocked to Inventory)`;
            if (item.variantId) {
              deductVariantStmt.run({ quantity: item.quantity, variantId: item.variantId });
              deductProductStmt.run({ quantity: item.quantity, id: item.id });
            } else {
              deductProductStmt.run({ quantity: item.quantity, id: item.id });
            }
            // Restore stock to batch if product uses batches
            try {
              if (item.batchId) {
                db.prepare('UPDATE product_batches SET stock = stock + ?, synced = 0 WHERE id = ?').run(change, item.batchId);
                modifiedBatchIds.push(Number(item.batchId));
              } else {
                const latestBatch: any = db.prepare('SELECT id FROM product_batches WHERE product_id = ? ORDER BY id DESC LIMIT 1').get(item.id);
                if (latestBatch) {
                  db.prepare('UPDATE product_batches SET stock = stock + ?, synced = 0 WHERE id = ?').run(change, latestBatch.id);
                  modifiedBatchIds.push(Number(latestBatch.id));
                }
              }
            } catch (_) {}
          }
        } else {
          // Normal sale or exchange new item
          notes = `Invoice #${invoiceId}${isExchange ? ' (Exchange Purchase)' : ''}${item.batchNo ? ` [Batch: ${item.batchNo}]` : ''}`;
          if (item.variantId) {
            deductVariantStmt.run({ quantity: item.quantity, variantId: item.variantId });
            deductProductStmt.run({ quantity: item.quantity, id: item.id });
          } else {
            deductProductStmt.run({ quantity: item.quantity, id: item.id });
          }

          // Deduct from specific batch if chosen, or FEFO across active batches
          try {
            let rem = Number(item.quantity || 0);
            if (item.batchId) {
              const targetBatch: any = db.prepare('SELECT * FROM product_batches WHERE id = ?').get(item.batchId);
              if (targetBatch) {
                usedCostPrice = Number(targetBatch.cost_price || 0);
                const avail = Math.max(0, Number(targetBatch.stock || 0));
                const take = Math.min(rem, avail);
                if (take > 0) {
                  db.prepare('UPDATE product_batches SET stock = MAX(0, stock - ?), synced = 0 WHERE id = ?').run(take, targetBatch.id);
                  modifiedBatchIds.push(Number(targetBatch.id));
                  rem -= take;
                }
              }
            }
            if (rem > 0) {
              const fefoBatches: any[] = db.prepare(`
                SELECT * FROM product_batches
                WHERE product_id = ? AND stock > 0
                ORDER BY CASE WHEN expiry_date IS NULL OR TRIM(expiry_date) = '' THEN 1 ELSE 0 END, expiry_date ASC, id ASC
              `).all(item.id);
              for (const b of fefoBatches) {
                if (rem <= 0) break;
                if (usedCostPrice === null) usedCostPrice = Number(b.cost_price || 0);
                const take = Math.min(rem, Number(b.stock || 0));
                if (take > 0) {
                  db.prepare('UPDATE product_batches SET stock = MAX(0, stock - ?), synced = 0 WHERE id = ?').run(take, b.id);
                  modifiedBatchIds.push(Number(b.id));
                  rem -= take;
                }
              }
            }
            // Keep product's primary expiry_date aligned with earliest remaining active batch
            const earliestExp = getEarliestActiveBatchExpiry(item.id);
            if (earliestExp) {
              db.prepare('UPDATE products SET expiry_date = ? WHERE id = ?').run(earliestExp, item.id);
            }
          } catch (_) {}
        }

        const p = db.prepare('SELECT stock, cost_price FROM products WHERE id = ?').get(item.id) as any;
        const ledgerCost = usedCostPrice !== null ? usedCostPrice : (Number(item.cost_price || p?.cost_price || 0));
        ledgerStmt.run(item.id, type, invoiceId, change, p?.stock || 0, ledgerCost, notes, cashier, nowStr);
      }
    }
  })
  
  transaction(items)

  // Broadcast local stock/session update immediately so POS UI, drawer, and receipt print in <50ms
  broadcastCatalogUpdated();

  // Push to MariaDB asynchronously in background (batched & parallelized) so large 50+ item bills never block checkout/printing
  const cartItemsCopy = cartItems.map((it: any) => ({ ...it }));
  const uniqueBatchIds = Array.from(new Set(modifiedBatchIds));
  void (async () => {
    try {
      const isOnline = await checkRemoteConnection(3000);
      if (isOnline && invoiceId) {
        const pool = getRemotePool();
        const remoteSaleId = `INV-${branchId}-${terminalId}-${invoiceId}`;
        const invoiceNumber = `INV-${invoiceId}`;

        // 1. Insert into novafreshmart_sales
        await pool.query(`
          INSERT INTO novafreshmart_sales (
            id, branch_id, terminal_id, shift_id, invoice_no, cashier, order_type, table_no,
            customer_name, customer_phone, pricing_type, subtotal, discount, tax, total,
            payment_method, cash_paid, card_paid, other_paid, balance_due, change_returned,
            status, created_at, items_json, sale_type, parent_invoice_id
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, 'completed', ?, ?, ?, ?)
          ON DUPLICATE KEY UPDATE
            total = VALUES(total),
            payment_method = VALUES(payment_method),
            cash_paid = VALUES(cash_paid),
            card_paid = VALUES(card_paid),
            other_paid = VALUES(other_paid),
            status = 'completed'
        `, [
          remoteSaleId, branchId, terminalId, resolvedSessionId ? String(resolvedSessionId) : null,
          invoiceNumber, cashier, orderType, tableNo,
          customerName || null, customerPhone || null, pricingType,
          finalSubtotal, totalDiscount, finalTotal,
          method, cPaid, cdPaid, oPaid,
          Number(balanceDue || 0), Number(changeReturned || 0),
          nowStr, JSON.stringify(cartItemsCopy),
          saleType || 'SALE', parentInvoiceId ? String(parentInvoiceId) : null
        ]);

        if (resolvedSessionId) {
          try {
            const stubShiftId = `SH-${branchId}-${terminalId}-${resolvedSessionId}`;
            await pool.query(`
              INSERT IGNORE INTO novafreshmart_terminal_shifts (
                id, branch_id, terminal_id, username, opened_at, status
              ) VALUES (?, ?, ?, ?, ?, 'open')
            `, [stubShiftId, branchId, terminalId, cashier || 'Cashier', nowStr]);
          } catch (_) {}
        }

        // 2. Prepare batched sale_items, ledger rows, and stock updates
        const saleItemRows: any[][] = [];
        const ledgerRows: any[][] = [];
        const catalogItems = cartItemsCopy.filter((item: any) => item.id && item.id > 0);
        const isExchange = String(saleType).toUpperCase() === 'EXCHANGE';

        for (const item of catalogItems) {
          const rawQty = Number(item.quantity || 1);
          const isReturn = rawQty < 0;
          const isDamaged = Boolean(item.is_damaged || item.return_condition === 'damage');

          saleItemRows.push([
            remoteSaleId,
            String(item.id),
            item.name || 'Item',
            Number(item.price || 0),
            rawQty,
            Number(item.discount || 0),
            Number((item.price || 0) * rawQty),
            item.unit || 'pcs'
          ]);

          const localProd: any = db.prepare('SELECT stock, cost_price FROM products WHERE id = ?').get(item.id);
          const currentBalance = localProd ? Number(localProd.stock || 0) : 0;
          const unitCost = localProd ? Number(localProd.cost_price || 0) : 0;

          let ledgerType = 'SALE';
          let ledgerChange = -rawQty;
          let ledgerNotes = `Invoice #${invoiceId}`;

          if (isReturn) {
            if (isDamaged) {
              ledgerType = 'DAMAGE';
              ledgerChange = 0;
              ledgerNotes = `Invoice #${invoiceId} (Damaged Return - Not Restocked)`;
            } else {
              ledgerType = isExchange ? 'EXCHANGE' : 'REFUND';
              ledgerChange = Math.abs(rawQty);
              ledgerNotes = `Invoice #${invoiceId} (${ledgerType} Restocked to Inventory)`;
            }
          } else if (isExchange) {
            ledgerNotes = `Invoice #${invoiceId} (Exchange Purchase)`;
          }

          ledgerRows.push([
            String(item.id),
            ledgerType,
            remoteSaleId,
            ledgerChange,
            currentBalance,
            unitCost,
            ledgerNotes,
            cashier,
            nowStr
          ]);
        }

        // Bulk-insert sale_items & ledger in chunks of 50
        for (let i = 0; i < saleItemRows.length; i += 50) {
          const chunk = saleItemRows.slice(i, i + 50);
          await pool.query(
            'INSERT INTO novafreshmart_sale_items (sale_id, product_id, name, price, quantity, discount, subtotal, unit) VALUES ?',
            [chunk]
          ).catch(() => {});
        }
        for (let i = 0; i < ledgerRows.length; i += 50) {
          const chunk = ledgerRows.slice(i, i + 50);
          await pool.query(
            'INSERT INTO novafreshmart_inventory_ledger (product_id, transaction_type, reference_id, qty_change, balance_after, unit_cost, notes, created_by, created_at) VALUES ?',
            [chunk]
          ).catch(() => {});
        }

        // Update remote product stock & expiry concurrently in chunks of 10
        for (let i = 0; i < catalogItems.length; i += 10) {
          const chunk = catalogItems.slice(i, i + 10);
          await Promise.all(chunk.map(async (item: any) => {
            const rawQty = Number(item.quantity || 1);
            const isDamaged = Boolean(item.is_damaged || item.return_condition === 'damage');
            const stockDelta = (rawQty > 0 || !isDamaged) ? rawQty : 0;
            const earliestExp = getEarliestActiveBatchExpiry(item.id);

            if (stockDelta !== 0) {
              await pool.query(`
                UPDATE novafreshmart_products
                SET stock = GREATEST(0, stock - ?), expiry_date = COALESCE(?, expiry_date), updated_at = NOW()
                WHERE id = ? OR (barcode = ? AND barcode IS NOT NULL AND barcode != '')
              `, [stockDelta, earliestExp, String(item.id), String(item.barcode || '')]).catch(() => {});
            } else if (earliestExp) {
              await pool.query('UPDATE novafreshmart_products SET expiry_date = ? WHERE id = ?', [earliestExp, String(item.id)]).catch(() => {});
            }
            try {
              db.prepare('UPDATE inventory_ledger SET synced = 1 WHERE reference_id = ? AND product_id = ?').run(invoiceId, item.id);
            } catch (_) {}
          }));
        }

        // 3. Push modified batch stocks concurrently in chunks of 10
        for (let i = 0; i < uniqueBatchIds.length; i += 10) {
          const chunk = uniqueBatchIds.slice(i, i + 10);
          await Promise.all(chunk.map((bid) => pushBatchRowToRemote(bid)));
        }

        // 4. Mark local invoice as synced
        db.prepare('UPDATE invoices SET synced = 1, remote_id = ?, invoice_no = ? WHERE id = ?').run(remoteSaleId, invoiceNumber, invoiceId);

        // 5. Bump catalog_last_updated so all other devices immediately pull live stock
        await pool.query("INSERT INTO novafreshmart_settings (key_name, value_text, updated_at) VALUES ('catalog_last_updated', NOW(), NOW()) ON DUPLICATE KEY UPDATE value_text = NOW(), updated_at = NOW()").catch(() => {});
      }
    } catch (e: any) {
      console.warn('[checkout] Remote realtime push error (queued for sync):', e.message);
    } finally {
      setTimeout(() => {
        runFullSync(db).catch(err => console.warn('Background sync on sale failed:', err.message));
      }, 150);
    }
  })();

  return invoiceId
})

// Branch, Terminal & Sync IPC Handlers
ipcMain.handle('get-device-mode', () => {
  try {
    const row = db.prepare("SELECT value FROM terminal_config WHERE key='device_mode'").get() as any;
    return row?.value || 'pos';
  } catch { return 'pos'; }
});

ipcMain.handle('set-device-mode', (_e, mode: string) => {
  db.prepare("INSERT OR REPLACE INTO terminal_config (key, value) VALUES ('device_mode', ?)").run(mode);
  return { success: true };
});

ipcMain.handle('get-server-stats', async () => {
  const os = require('os');
  const isOnline = await checkRemoteConnection();

  // Local DB counts
  const localInvoices   = (db.prepare('SELECT COUNT(*) as c FROM invoices').get() as any)?.c || 0;
  const localProducts   = (db.prepare('SELECT COUNT(*) as c FROM products').get() as any)?.c || 0;
  const localSessions   = (db.prepare('SELECT COUNT(*) as c FROM sessions').get() as any)?.c || 0;
  const localCustomers  = (db.prepare('SELECT COUNT(*) as c FROM customers').get() as any)?.c || 0;
  const localUsers      = (db.prepare('SELECT COUNT(*) as c FROM users').get() as any)?.c || 0;
  const localExpenses   = (db.prepare("SELECT COUNT(*) as c FROM expenses").get() as any)?.c || 0;

  // Unsynced (pending push)
  const pendingInvoices = (db.prepare('SELECT COUNT(*) as c FROM invoices WHERE synced=0').get() as any)?.c || 0;
  const pendingLedger   = (db.prepare('SELECT COUNT(*) as c FROM inventory_ledger WHERE synced=0').get() as any)?.c || 0;
  const pendingSessions = (db.prepare("SELECT COUNT(*) as c FROM sessions WHERE synced=0").get() as any)?.c || 0;
  const totalPending    = pendingInvoices + pendingLedger + pendingSessions;

  // Already synced
  const syncedInvoices  = (db.prepare('SELECT COUNT(*) as c FROM invoices WHERE synced=1').get() as any)?.c || 0;

  // DB file size
  const dbStat = require('fs').existsSync(dbPath) ? require('fs').statSync(dbPath) : { size: 0 };
  const dbSizeMB = (dbStat.size / (1024 * 1024)).toFixed(2);

  // Last sync time from terminal_config
  const lastSyncRow = (db.prepare("SELECT value FROM terminal_config WHERE key='last_sync_time'").get() as any);
  const lastSyncTime = lastSyncRow?.value || null;

  // Backup count
  const backupDir = getBackupDirectory();
  let backupCount = 0;
  let lastBackupTime: string | null = null;
  try {
    const files = require('fs').readdirSync(backupDir).filter((f: string) => f.endsWith('.db'));
    backupCount = files.length;
    if (files.length > 0) {
      const sorted = files.map((f: string) => {
        const fp = require('path').join(backupDir, f);
        return { f, mtime: require('fs').statSync(fp).mtime };
      }).sort((a: any, b: any) => b.mtime - a.mtime);
      lastBackupTime = sorted[0].mtime.toISOString();
    }
  } catch (_) {}

  // Remote counts (if online)
  let remoteInvoices = null, remoteProducts = null, remoteSessions = null;
  if (isOnline) {
    try {
      const pool = getRemotePool();
      const [[ri]]: any = await pool.query('SELECT COUNT(*) as c FROM novafreshmart_sales');
      const [[rp]]: any = await pool.query('SELECT COUNT(*) as c FROM novafreshmart_products WHERE is_active=1');
      const [[rs]]: any = await pool.query('SELECT COUNT(*) as c FROM novafreshmart_sessions');
      remoteInvoices = ri?.c ?? null;
      remoteProducts = rp?.c ?? null;
      remoteSessions = rs?.c ?? null;
    } catch (_) {}
  }

  // System info
  const uptime = os.uptime(); // seconds
  const uptimeH = Math.floor(uptime / 3600);
  const uptimeM = Math.floor((uptime % 3600) / 60);
  const totalRam = os.totalmem();
  const freeRam  = os.freemem();
  const usedRamGB = ((totalRam - freeRam) / (1024**3)).toFixed(1);
  const totalRamGB = (totalRam / (1024**3)).toFixed(1);
  const ramPct = Math.round(((totalRam - freeRam) / totalRam) * 100);

  return {
    isOnline,
    local: { invoices: localInvoices, products: localProducts, sessions: localSessions, customers: localCustomers, users: localUsers, expenses: localExpenses },
    pending: { invoices: pendingInvoices, ledger: pendingLedger, sessions: pendingSessions, total: totalPending },
    synced: { invoices: syncedInvoices },
    remote: { invoices: remoteInvoices, products: remoteProducts, sessions: remoteSessions },
    db: { sizeMB: dbSizeMB, path: dbPath },
    backup: { count: backupCount, lastBackupTime },
    lastSyncTime,
    system: { uptimeH, uptimeM, usedRamGB, totalRamGB, ramPct, hostname: os.hostname(), platform: os.platform() }
  };
});

ipcMain.handle('get-sync-status', async () => {
  const isOnline = await checkRemoteConnection();
  const status = getRemoteStatus();
  const unsyncedCount: any = db.prepare('SELECT COUNT(*) as cnt FROM invoices WHERE synced = 0').get();
  const config = getTerminalConfig(db);
  return {
    ...status,
    online: isOnline,
    isOnline: isOnline,
    pendingCount: unsyncedCount ? unsyncedCount.cnt : 0,
    config
  };
});

ipcMain.handle('trigger-sync', async (_, force?: boolean) => {
  return await runFullSync(db, force !== false);
});

ipcMain.handle('get-sync-logs', () => {
  return getRecentSyncLogs();
});

ipcMain.handle('verify-dev-password', (_, password: string) => {
  return { success: verifyDevPassword(password) };
});

ipcMain.handle('get-error-logs', (_, password?: string) => {
  if (password && !verifyDevPassword(password)) {
    return { success: false, error: 'Unauthorized', logs: [] };
  }
  return {
    success: true,
    logs: getAppErrorLogs(),
    filePath: getLogFilePath()
  };
});

ipcMain.handle('clear-error-logs', (_, password: string) => {
  if (!verifyDevPassword(password)) {
    return { success: false, error: 'Unauthorized' };
  }
  clearAppErrorLogs();
  return { success: true };
});

ipcMain.handle('log-renderer-error', (_, { source, message, stack }: any) => {
  recordAppError(source || 'Renderer UI', message, stack);
  return { success: true };
});

ipcMain.handle('get-error-log-path', () => {
  return { filePath: getLogFilePath() };
});

ipcMain.handle('get-terminal-config', () => {
  return getTerminalConfig(db);
});

ipcMain.handle('set-terminal-config', (_, payload: any) => {
  if (payload && payload.key) {
    setTerminalConfig(db, payload.key, payload.value);
  } else if (payload && typeof payload === 'object') {
    for (const [k, v] of Object.entries(payload)) {
      setTerminalConfig(db, k, String(v));
    }
  }
  return getTerminalConfig(db);
});

ipcMain.handle('get-branches', () => {
  return db.prepare('SELECT * FROM branches WHERE is_active = 1 ORDER BY name ASC').all();
});

ipcMain.handle('create-branch', async (_, branch) => {
  return await createBranch(db, branch);
});

ipcMain.handle('get-terminals', async (_, branchId) => {
  // If remote is available, pull fresh terminal telemetry
  try {
    const isOnline = await checkRemoteConnection();
    if (isOnline) {
      const pool = getRemotePool();
      const [remoteTerms]: any = await pool.query(`
        SELECT *, TIMESTAMPDIFF(SECOND, last_active_at, NOW()) as last_seen_sec 
        FROM novafreshmart_terminals
        WHERE (is_active = 1 OR is_active IS NULL)
      `);
      if (Array.isArray(remoteTerms) && remoteTerms.length > 0) {
        let deletedTermIds = new Set<string>();
        try {
          deletedTermIds = new Set(
            db.prepare("SELECT record_id FROM deleted_records_processed WHERE table_name = 'terminals'").all().map((r: any) => String(r.record_id))
          );
        } catch (_) {}

        const config = getTerminalConfig(db);
        const upsertTerm = db.prepare(`
          INSERT INTO terminals (id, branch_id, name, status, last_active)
          VALUES (?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            branch_id = excluded.branch_id,
            name = excluded.name,
            status = excluded.status,
            last_active = excluded.last_active
        `);
        db.transaction(() => {
          for (const rt of remoteTerms) {
            if (deletedTermIds.has(String(rt.id))) continue;
            const isCurrent = rt.id === config.current_terminal_id;
            const isRecentlyActive = (rt.last_seen_sec != null && rt.last_seen_sec >= -60 && rt.last_seen_sec < 300);
            const dynamicStatus = (isCurrent || isRecentlyActive) ? 'online' : 'offline';
            upsertTerm.run(rt.id, rt.branch_id, rt.name, dynamicStatus, rt.last_active_at ? String(rt.last_active_at) : null);
          }
        })();
      }
    }
  } catch (e) {}

  let deletedTermIds = new Set<string>();
  try {
    deletedTermIds = new Set(
      db.prepare("SELECT record_id FROM deleted_records_processed WHERE table_name = 'terminals'").all().map((r: any) => String(r.record_id))
    );
  } catch (_) {}

  const config = getTerminalConfig(db);
  const rows: any[] = branchId 
    ? db.prepare('SELECT * FROM terminals WHERE branch_id = ?').all(branchId)
    : db.prepare('SELECT * FROM terminals').all();

  return rows
    .filter((t: any) => !deletedTermIds.has(String(t.id)))
    .map((t: any) => {
      const isCurrent = t.id === config.current_terminal_id;
      const isOnline = isCurrent || t.status === 'online';
      return {
        ...t,
        status: isOnline ? 'online' : 'offline',
        is_current: isCurrent,
        last_active: t.last_active
      };
    });
});

ipcMain.handle('create-terminal', async (_, term) => {
  return await createTerminal(db, term);
});

ipcMain.handle('update-terminal', async (_, term) => {
  return await updateTerminal(db, term);
});

ipcMain.handle('delete-terminal', async (_, terminalId) => {
  return await deleteTerminal(db, terminalId);
});

ipcMain.handle('get-backoffice-overview', async () => {
  return await getBackofficeOverview(db);
});

ipcMain.handle('log-terminal-activity', async (_, data) => {
  return await logTerminalActivity(db, data);
});

ipcMain.handle('get-terminal-details', async (_, terminalId) => {
  try {
    const isOnline = await checkRemoteConnection();
    if (isOnline) {
      try {
        const pool = getRemotePool();
        // 1. Terminal metadata
        const [remoteTerms]: any = await pool.query(`
          SELECT t.*, b.name as branch_name 
          FROM novafreshmart_terminals t 
          LEFT JOIN novafreshmart_branches b ON t.branch_id = b.id 
          WHERE t.id = ?
        `, [terminalId]);

        const terminal = (remoteTerms && remoteTerms[0]) || db.prepare(`
          SELECT t.*, b.name as branch_name 
          FROM terminals t 
          LEFT JOIN branches b ON t.branch_id = b.id 
          WHERE t.id = ?
        `).get(terminalId);

        // 2. Active open shift on this terminal from Cloud
        const [remoteActiveShifts]: any = await pool.query(`
          SELECT s.*, b.name as branch_name, t.name as terminal_name
          FROM novafreshmart_terminal_shifts s
          LEFT JOIN novafreshmart_branches b ON s.branch_id = b.id
          LEFT JOIN novafreshmart_terminals t ON s.terminal_id = t.id
          WHERE s.terminal_id = ? AND LOWER(s.status) = 'open' AND (s.closed_at IS NULL OR s.closed_at = '')
          ORDER BY s.opened_at DESC LIMIT 1
        `, [terminalId]);

        let activeSession: any = null;
        if (remoteActiveShifts && remoteActiveShifts.length > 0) {
          const rawShift = remoteActiveShifts[0];
          const numSuffix = String(rawShift.id || '').split('-').pop() || String(rawShift.id || '');
          // Real-time sales during this active shift (split-safe payment breakdown)
          const [salesStats]: any = await pool.query(`
            SELECT 
              COUNT(*) as total_bills,
              COALESCE(SUM(total), 0) as gross_sales,
              COALESCE(SUM(CASE WHEN UPPER(payment_method) = 'CASH' AND COALESCE(card_paid, 0) = 0 AND COALESCE(other_paid, 0) = 0 THEN total WHEN cash_paid != 0 THEN CASE WHEN (COALESCE(cash_paid, 0) + COALESCE(card_paid, 0) + COALESCE(other_paid, 0)) > (total + 0.01) THEN (cash_paid - COALESCE(change_returned, 0)) ELSE cash_paid END ELSE 0 END), 0) as cash_sales,
              COALESCE(SUM(CASE WHEN UPPER(payment_method) = 'CARD' AND COALESCE(cash_paid, 0) = 0 AND COALESCE(other_paid, 0) = 0 THEN total ELSE COALESCE(card_paid, 0) END), 0) as card_sales,
              COALESCE(SUM(CASE WHEN UPPER(payment_method) NOT IN ('CASH', 'CARD') AND UPPER(payment_method) NOT LIKE 'SPLIT%' AND COALESCE(cash_paid, 0) = 0 AND COALESCE(card_paid, 0) = 0 THEN total ELSE COALESCE(other_paid, 0) END), 0) as other_sales
            FROM novafreshmart_sales
            WHERE terminal_id = ? 
              AND (shift_id = ? OR shift_id = ? OR (created_at >= ? AND (created_at <= ? OR ? IS NULL)))
          `, [
            terminalId,
            rawShift.id,
            numSuffix,
            rawShift.opened_at,
            rawShift.closed_at,
            rawShift.closed_at
          ]);

          const [txStats]: any = await pool.query(`
            SELECT
              COALESCE(SUM(CASE WHEN UPPER(type) = 'CASH_IN' THEN amount ELSE 0 END), 0) as cash_in,
              COALESCE(SUM(CASE WHEN UPPER(type) IN ('CASH_OUT', 'EXPENSE') THEN amount ELSE 0 END), 0) as cash_out
            FROM novafreshmart_session_transactions
            WHERE shift_id = ? OR shift_id = ? OR (terminal_id = ? AND created_at >= ? AND (created_at <= ? OR ? IS NULL))
          `, [rawShift.id, numSuffix, terminalId, rawShift.opened_at, rawShift.closed_at, rawShift.closed_at]).catch(() => [[]]);

          const ss = (salesStats && salesStats[0]) || {};
          const tx = (txStats && txStats[0]) || {};
          const liveBills = Number(ss.total_bills || 0);
          const liveSales = liveBills > 0 ? Number(ss.gross_sales || 0) : Number(rawShift.total_sales || 0);
          const liveCash = liveBills > 0 ? Number(ss.cash_sales || 0) : Number(rawShift.cash_sales || 0);
          const liveCard = liveBills > 0 ? Number(ss.card_sales || 0) : Number(rawShift.card_sales || 0);
          const liveOther = liveBills > 0 ? Number(ss.other_sales || 0) : Number(rawShift.other_sales || 0);
          const liveCashIn = Number(tx.cash_in || 0) > 0 ? Number(tx.cash_in) : Number(rawShift.cash_in || 0);
          const liveCashOut = Number(tx.cash_out || 0) > 0 ? Number(tx.cash_out) : Number(rawShift.cash_out || 0);
          const openCash = Number(rawShift.opening_cash || 0);
          const expectedCash = openCash + liveCash + liveCashIn - liveCashOut;

          activeSession = {
            ...rawShift,
            total_sales: liveSales,
            cash_sales: liveCash,
            card_sales: liveCard,
            other_sales: liveOther,
            cash_in: liveCashIn,
            cash_out: liveCashOut,
            live_sales: liveSales,
            live_bills: liveBills,
            live_cash: liveCash,
            expected_cash: expectedCash,
            is_online_live: true
          };
        }

        // 3. Latest shifts (plus any unpushed shifts recovered from synced novafreshmart_sales)
        const [rawLatestShifts]: any = await pool.query(`
          SELECT s.*, b.name as branch_name, t.name as terminal_name
          FROM novafreshmart_terminal_shifts s
          LEFT JOIN novafreshmart_branches b ON s.branch_id = b.id
          LEFT JOIN novafreshmart_terminals t ON s.terminal_id = t.id
          WHERE s.terminal_id = ?
          ORDER BY s.opened_at DESC LIMIT 20
        `, [terminalId]);
        const latestShifts: any[] = Array.isArray(rawLatestShifts) ? [...rawLatestShifts] : [];
        const recTermShifts = await recoverMissingShiftsFromSales(pool, latestShifts, { terminalId });
        if (recTermShifts.length > 0) {
          latestShifts.push(...recTermShifts);
          latestShifts.sort((a: any, b: any) => String(b.opened_at || '').localeCompare(String(a.opened_at || '')));
        }

        if (!activeSession) {
          const recOpen = recTermShifts.find((r: any) => (r.status || '').toLowerCase() === 'open' && !r.closed_at);
          if (recOpen) {
            activeSession = {
              ...recOpen,
              is_online_live: true
            };
          }
        }

        if (!activeSession) {
          // Only close a local open session if remote explicitly shows that exact shift was closed;
          // otherwise preserve an unsynced newly opened local session.
          try {
            const localOpen: any = db.prepare(`
              SELECT * FROM sessions
              WHERE terminal_id = ? AND (status = 'OPEN' OR status = 'open')
              ORDER BY id DESC LIMIT 1
            `).get(terminalId);
            if (localOpen) {
              const matchingClosed = latestShifts.find((rs: any) =>
                (rs.id === localOpen.remote_id || rs.id === `SH-${localOpen.branch_id || 'BR-MAIN'}-${terminalId}-${localOpen.id}`) &&
                ((rs.status || '').toLowerCase() === 'closed' || Boolean(rs.closed_at))
              );
              if (matchingClosed) {
                db.prepare(`
                  UPDATE sessions SET status = 'CLOSED', closed_at = COALESCE(closed_at, ?)
                  WHERE id = ?
                `).run(matchingClosed.closed_at || getSriLankaNowString(), localOpen.id);
              } else {
                const openCash = Number(localOpen.opening_cash || 0);
                const liveCash = Number(localOpen.cash_sales || 0);
                const liveIn = Number(localOpen.cash_in || 0);
                const liveOut = Number(localOpen.cash_out || 0);
                activeSession = {
                  ...localOpen,
                  live_sales: Number(localOpen.total_sales || 0),
                  live_cash: liveCash,
                  expected_cash: openCash + liveCash + liveIn - liveOut
                };
              }
            }
          } catch (_) {}
        }

        // 4. Latest invoices
        const [remoteSales]: any = await pool.query(`
          SELECT s.*, b.name as branch_name, t.name as terminal_name
          FROM novafreshmart_sales s
          LEFT JOIN novafreshmart_branches b ON s.branch_id = b.id
          LEFT JOIN novafreshmart_terminals t ON s.terminal_id = t.id
          WHERE s.terminal_id = ?
          ORDER BY s.created_at DESC LIMIT 100
        `, [terminalId]);

        // 5. Total Terminal stats
        const [remoteStats]: any = await pool.query(`
          SELECT 
            COUNT(*) as total_bills,
            COALESCE(SUM(total), 0) as gross_revenue,
            COALESCE(SUM(CASE WHEN UPPER(payment_method) = 'CASH' AND COALESCE(card_paid, 0) = 0 AND COALESCE(other_paid, 0) = 0 THEN total WHEN cash_paid != 0 THEN (cash_paid - COALESCE(change_returned, 0)) ELSE 0 END), 0) as cash_revenue,
            COALESCE(SUM(CASE WHEN UPPER(payment_method) = 'CARD' AND COALESCE(cash_paid, 0) = 0 AND COALESCE(other_paid, 0) = 0 THEN total ELSE COALESCE(card_paid, 0) END), 0) as card_revenue
          FROM novafreshmart_sales 
          WHERE terminal_id = ?
        `, [terminalId]);

        return {
          terminal,
          activeSession,
          latestSessions: (latestShifts || []).map((s: any) => {
            const openCash = Number(s.opening_cash || 0);
            const cashSales = Number(s.cash_sales || 0);
            const cashIn = Number(s.cash_in || 0);
            const cashOut = Number(s.cash_out || 0);
            const refunds = Number(s.total_refunds || 0);
            const computedExpected = openCash + cashSales + cashIn - cashOut;
            const expectedCash = computedExpected;
            const rawActual = s.actual_cash != null ? Number(s.actual_cash) : (s.closing_cash != null ? Number(s.closing_cash) : null);
            const isClosed = s.status === 'CLOSED' || s.status === 'closed' || Boolean(s.closed_at);
            const isAudited = Boolean(s.is_audited || (s.notes && s.notes.includes('Audit')));
            const isUncounted = isClosed && (rawActual === null || rawActual === 0) && !isAudited;
            const discrepancy = isUncounted || !isClosed ? 0 : (Number(rawActual || 0) - expectedCash);

            return {
              ...s,
              opening_cash: openCash,
              cash_sales: cashSales,
              card_sales: Number(s.card_sales || 0),
              other_sales: Number(s.other_sales || 0),
              total_sales: Number(s.total_sales || 0),
              cash_in: cashIn,
              cash_out: cashOut,
              total_refunds: refunds,
              expected_cash: expectedCash,
              actual_cash: rawActual,
              closing_cash: rawActual,
              discrepancy,
              is_uncounted: isUncounted,
              is_audited: isAudited
            };
          }),
          invoices: (remoteSales || []).map((s: any) => ({
            ...s,
            items: s.items_json
          })),
          stats: (remoteStats && remoteStats[0]) || {},
          is_cloud_live: true
        };
      } catch (remoteErr: any) {
        console.warn('[get-terminal-details] Remote query error, falling back to local SQLite:', remoteErr?.message);
      }
    }

    // Offline Local SQLite Fallback
    const terminal = db.prepare(`
      SELECT t.*, b.name as branch_name 
      FROM terminals t 
      LEFT JOIN branches b ON t.branch_id = b.id 
      WHERE t.id = ?
    `).get(terminalId);

    const activeSession: any = db.prepare(`
      SELECT s.*, b.name as branch_name, t.name as terminal_name
      FROM sessions s
      LEFT JOIN branches b ON s.branch_id = b.id
      LEFT JOIN terminals t ON s.terminal_id = t.id
      WHERE s.terminal_id = ? AND (s.status = 'OPEN' OR s.status = 'open') AND s.closed_at IS NULL
      ORDER BY s.id DESC LIMIT 1
    `).get(terminalId);

    const latestSessions = db.prepare(`
      SELECT s.*, b.name as branch_name, t.name as terminal_name
      FROM sessions s
      LEFT JOIN branches b ON s.branch_id = b.id
      LEFT JOIN terminals t ON s.terminal_id = t.id
      WHERE s.terminal_id = ?
      ORDER BY s.opened_at DESC LIMIT 20
    `).all(terminalId);

    const invoices = db.prepare(`
      SELECT i.*, b.name as branch_name, t.name as terminal_name
      FROM invoices i
      LEFT JOIN branches b ON i.branch_id = b.id
      LEFT JOIN terminals t ON i.terminal_id = t.id
      WHERE i.terminal_id = ?
      ORDER BY i.id DESC LIMIT 100
    `).all(terminalId);

    const stats: any = db.prepare(`
      SELECT 
        COUNT(*) as total_bills,
        COALESCE(SUM(total), 0) as gross_revenue,
        COALESCE(SUM(CASE WHEN UPPER(payment_method) = 'CASH' AND COALESCE(card_paid, 0) = 0 AND COALESCE(other_paid, 0) = 0 THEN total WHEN cash_paid != 0 THEN CASE WHEN (COALESCE(cash_paid, 0) + COALESCE(card_paid, 0) + COALESCE(other_paid, 0)) > (total + 0.01) THEN (cash_paid - COALESCE(change_returned, 0)) ELSE cash_paid END ELSE 0 END), 0) as cash_revenue,
        COALESCE(SUM(CASE WHEN UPPER(payment_method) = 'CARD' AND COALESCE(cash_paid, 0) = 0 AND COALESCE(other_paid, 0) = 0 THEN total ELSE COALESCE(card_paid, 0) END), 0) as card_revenue
      FROM invoices 
      WHERE terminal_id = ?
    `).get(terminalId);

    let activeSessionSales = 0;
    let activeSessionBills = 0;
    let activeSessionCash = 0;
    let activeSessionCard = 0;
    let activeSessionOther = 0;
    if (activeSession) {
      const sessStats: any = db.prepare(`
        SELECT 
          COUNT(*) as cnt, 
          COALESCE(SUM(total), 0) as total_sum,
          COALESCE(SUM(CASE WHEN UPPER(payment_method) = 'CASH' AND COALESCE(card_paid, 0) = 0 AND COALESCE(other_paid, 0) = 0 THEN total WHEN cash_paid != 0 THEN CASE WHEN (COALESCE(cash_paid, 0) + COALESCE(card_paid, 0) + COALESCE(other_paid, 0)) > (total + 0.01) THEN (cash_paid - COALESCE(change_returned, 0)) ELSE cash_paid END ELSE 0 END), 0) as cash_sum,
          COALESCE(SUM(CASE WHEN UPPER(payment_method) = 'CARD' AND COALESCE(cash_paid, 0) = 0 AND COALESCE(other_paid, 0) = 0 THEN total ELSE COALESCE(card_paid, 0) END), 0) as card_sum,
          COALESCE(SUM(CASE WHEN UPPER(payment_method) NOT IN ('CASH', 'CARD') AND UPPER(payment_method) NOT LIKE 'SPLIT%' AND COALESCE(cash_paid, 0) = 0 AND COALESCE(card_paid, 0) = 0 THEN total ELSE COALESCE(other_paid, 0) END), 0) as other_sum
        FROM invoices 
        WHERE terminal_id = ? 
          AND (session_id = ? OR (session_id IS NULL AND created_at >= ? AND (created_at <= ? OR ? IS NULL)))
      `).get(
        activeSession.terminal_id || terminalId,
        activeSession.id,
        activeSession.opened_at,
        activeSession.closed_at,
        activeSession.closed_at
      );
      if (sessStats) {
        activeSessionBills = sessStats.cnt || 0;
        activeSessionSales = sessStats.total_sum || 0;
        activeSessionCash = sessStats.cash_sum || 0;
        activeSessionCard = sessStats.card_sum || 0;
        activeSessionOther = sessStats.other_sum || 0;
      }
    }

    // Fetch cash in/out for this session
    let activeSessionCashIn = 0;
    let activeSessionCashOut = 0;
    if (activeSession) {
      try {
        const txStats2: any = db.prepare(`
          SELECT
            COALESCE(SUM(CASE WHEN type = 'CASH_IN' THEN amount ELSE 0 END), 0) as cash_in,
            COALESCE(SUM(CASE WHEN type = 'CASH_OUT' OR type = 'EXPENSE' THEN amount ELSE 0 END), 0) as cash_out
          FROM session_transactions WHERE session_id = ? OR shift_id = ?
        `).get(activeSession.id, activeSession.remote_id || `SH-${activeSession.branch_id || 'BR-MAIN'}-${terminalId}-${activeSession.id}`);
        activeSessionCashIn = Number(txStats2?.cash_in || 0);
        activeSessionCashOut = Number(txStats2?.cash_out || 0);
      } catch (_) {}
    }

    const expectedCash = activeSession 
      ? Number(activeSession.opening_cash || 0) + activeSessionCash + activeSessionCashIn - activeSessionCashOut
      : 0;

    return {
      terminal,
      activeSession: activeSession ? { 
        ...activeSession, 
        cash_sales: activeSessionCash,
        card_sales: activeSessionCard,
        other_sales: activeSessionOther,
        live_sales: activeSessionSales, 
        live_bills: activeSessionBills,
        live_cash: activeSessionCash,
        cash_in: activeSessionCashIn,
        cash_out: activeSessionCashOut,
        expected_cash: expectedCash,
        is_online_live: false
      } : null,
      latestSessions: (latestSessions || []).map((s: any) => {
        const openCash = Number(s.opening_cash || 0);
        const cashSales = Number(s.cash_sales || 0);
        const cashIn = Number(s.cash_in || 0);
        const cashOut = Number(s.cash_out || 0);
        const refunds = Number(s.total_refunds || 0);
        const computedExpected = openCash + cashSales + cashIn - cashOut;
        const expectedCash = computedExpected;
        const rawActual = s.actual_cash != null ? Number(s.actual_cash) : (s.closing_cash != null ? Number(s.closing_cash) : null);
        const isClosed = s.status === 'CLOSED' || s.status === 'closed' || Boolean(s.closed_at);
        const isAudited = Boolean(s.is_audited || (s.notes && s.notes.includes('Audit')));
        const isUncounted = isClosed && (rawActual === null || rawActual === 0) && !isAudited;
        const discrepancy = isUncounted || !isClosed ? 0 : (Number(rawActual || 0) - expectedCash);

        return {
          ...s,
          opening_cash: openCash,
          cash_sales: cashSales,
          card_sales: Number(s.card_sales || 0),
          other_sales: Number(s.other_sales || 0),
          total_sales: Number(s.total_sales || 0),
          cash_in: cashIn,
          cash_out: cashOut,
          total_refunds: refunds,
          expected_cash: expectedCash,
          actual_cash: rawActual,
          closing_cash: rawActual,
          discrepancy,
          is_uncounted: isUncounted,
          is_audited: isAudited
        };
      }),
      invoices,
      stats,
      is_cloud_live: false
    };
  } catch (err: any) {
    console.error('get-terminal-details error:', err);
    return { error: err.message };
  }
});

ipcMain.handle('get-terminal-invoices', (_, { terminalId, branchId, limit = 100 } = {}) => {
  try {
    let query = `
      SELECT i.*, b.name as branch_name, t.name as terminal_name
      FROM invoices i
      LEFT JOIN branches b ON i.branch_id = b.id
      LEFT JOIN terminals t ON i.terminal_id = t.id
    `;
    const params: any[] = [];
    const conditions: string[] = [];

    if (terminalId && terminalId !== 'ALL') {
      conditions.push('i.terminal_id = ?');
      params.push(terminalId);
    }
    if (branchId && branchId !== 'ALL') {
      conditions.push('i.branch_id = ?');
      params.push(branchId);
    }

    if (conditions.length > 0) {
      query += ' WHERE ' + conditions.join(' AND ');
    }
    query += ' ORDER BY i.id DESC LIMIT ?';
    params.push(limit);

    return db.prepare(query).all(...params);
  } catch (err: any) {
    console.error('get-terminal-invoices error:', err);
    return [];
  }
});

// ==========================================
// CASHIER LOCK & SHIFT HANDOVER ENGINE
// ==========================================

ipcMain.handle('verify-pin', (_, { pin, username }: any = {}) => {
  try {
    const p = (pin || '').toString().trim();
    const pNoSpaces = p.replace(/\s+/g, '');
    let user: any = null;

    if (username) {
      const u = (username || '').toString().trim();
      user = db.prepare("SELECT id, username, role, permissions, branch_id FROM users WHERE username = ? COLLATE NOCASE AND (pin = ? OR pin = ? OR replace(pin, ' ', '') = ?)").get(u, pin, p, pNoSpaces);
    } else {
      user = db.prepare("SELECT id, username, role, permissions, branch_id FROM users WHERE pin = ? OR pin = ? OR replace(pin, ' ', '') = ? LIMIT 1").get(pin, p, pNoSpaces);
    }

    if (user) {
      return { success: true, user };
    }
    return { success: false, error: 'Invalid PIN entered.' };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle('record-shift-handover', async (_, data: any) => {
  try {
    const config = getTerminalConfig(db);
    const branchId = data.branchId || config.current_branch_id || 'BR-MAIN';
    const terminalId = data.terminalId || config.current_terminal_id || 'TERM-01';

    const nowHandoverStr = getSriLankaNowString();
    const stmt = db.prepare(`
      INSERT INTO shift_handovers (
        session_id, branch_id, terminal_id, outgoing_cashier, incoming_cashier,
        shift_started_at, handover_time, bills_count, cash_sales, card_sales, other_sales,
        total_sales, opening_float, expected_drawer_cash, counted_cash, cash_variance,
        handover_notes, synced
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
    `);

    const res = stmt.run(
      data.sessionId,
      branchId,
      terminalId,
      data.outgoingCashier || 'Cashier',
      data.incomingCashier || 'Cashier',
      data.shiftStartedAt || nowHandoverStr,
      nowHandoverStr,
      Number(data.billsCount || 0),
      Number(data.cashSales || 0),
      Number(data.cardSales || 0),
      Number(data.otherSales || 0),
      Number(data.totalSales || 0),
      Number(data.openingFloat || 0),
      Number(data.expectedDrawerCash || 0),
      Number(data.countedCash || 0),
      Number(data.cashVariance || 0),
      data.handoverNotes || ''
    );

    // Update active session username to incoming cashier so terminal displays new cashier
    try {
      db.prepare("UPDATE sessions SET username = ?, synced = 0 WHERE id = ?").run(data.incomingCashier, data.sessionId);
    } catch (err) {}

    // Immediately sync updated cashier username to remote open shift if online
    try {
      const isOnline = await checkRemoteConnection(1500);
      if (isOnline) {
        const pool = getRemotePool();
        const remoteId = `SH-${branchId}-${terminalId}-${data.sessionId}`;
        await pool.query(
          "UPDATE novafreshmart_terminal_shifts SET username = ?, synced_at = CURRENT_TIMESTAMP WHERE id = ? OR (terminal_id = ? AND LOWER(status) = 'open')",
          [data.incomingCashier, remoteId, terminalId]
        );
      }
    } catch (_) {}

    // Log terminal activity
    logTerminalActivity(db, {
      branchId,
      terminalId,
      cashier: data.outgoingCashier,
      action: 'SHIFT_HANDOVER',
      details: `Shift handover: ${data.outgoingCashier} -> ${data.incomingCashier}. Counted: Rs. ${Number(data.countedCash || 0).toFixed(2)}, Variance: Rs. ${Number(data.cashVariance || 0).toFixed(2)}.`
    }).catch(() => {});

    setTimeout(() => runFullSync(db).catch(() => {}), 500);
    return { success: true, id: res.lastInsertRowid };
  } catch (err: any) {
    console.error('record-shift-handover error:', err);
    throw err;
  }
});

ipcMain.handle('get-shift-handovers', (_, { terminalId, branchId, sessionId, limit = 50 } = {}) => {
  try {
    let query = `
      SELECT h.*, b.name as branch_name, t.name as terminal_name
      FROM shift_handovers h
      LEFT JOIN branches b ON h.branch_id = b.id
      LEFT JOIN terminals t ON h.terminal_id = t.id
    `;
    const conditions: string[] = [];
    const params: any[] = [];

    if (terminalId && terminalId !== 'ALL') {
      conditions.push('h.terminal_id = ?');
      params.push(terminalId);
    }
    if (branchId && branchId !== 'ALL') {
      conditions.push('h.branch_id = ?');
      params.push(branchId);
    }
    if (sessionId) {
      conditions.push('h.session_id = ?');
      params.push(sessionId);
    }

    if (conditions.length > 0) {
      query += ' WHERE ' + conditions.join(' AND ');
    }
    query += ' ORDER BY h.id DESC LIMIT ?';
    params.push(limit);

    return db.prepare(query).all(...params);
  } catch (err: any) {
    console.error('get-shift-handovers error:', err);
    return [];
  }
});

ipcMain.handle('get-cashier-shift-summary', (_, { sessionId, cashier, terminalId }: any = {}) => {
  try {
    const session: any = db.prepare('SELECT * FROM sessions WHERE id = ?').get(sessionId);
    if (!session) {
      return {
        sessionId,
        cashier,
        shiftStartTime: getSriLankaNowString(),
        openingFloat: 0,
        billsCount: 0,
        totalSales: 0,
        cashSales: 0,
        cardSales: 0,
        otherSales: 0,
        expectedDrawerCash: 0
      };
    }

    // Find previous handover in this session where incoming_cashier was this cashier
    const prevHandover: any = db.prepare(`
      SELECT * FROM shift_handovers 
      WHERE session_id = ? AND incoming_cashier = ? 
      ORDER BY id DESC LIMIT 1
    `).get(sessionId, cashier);

    const shiftStartTime = prevHandover ? prevHandover.handover_time : session.opened_at;
    const openingFloat = prevHandover ? Number(prevHandover.counted_cash || 0) : Number(session.opening_cash || 0);

    let invQuery = `
      SELECT 
        COUNT(*) as bills_count,
        COALESCE(SUM(total), 0) as total_sales,
        COALESCE(SUM(CASE 
          WHEN UPPER(payment_method) = 'CASH' AND COALESCE(card_paid, 0) = 0 AND COALESCE(other_paid, 0) = 0 THEN total
          WHEN cash_paid != 0 THEN CASE WHEN (COALESCE(cash_paid, 0) + COALESCE(card_paid, 0) + COALESCE(other_paid, 0)) > (total + 0.01) THEN MAX(0, cash_paid - COALESCE(change_returned, 0)) ELSE cash_paid END
          ELSE 0 
        END), 0) as cash_sales,
        COALESCE(SUM(CASE WHEN UPPER(payment_method) = 'CARD' AND COALESCE(cash_paid, 0) = 0 AND COALESCE(other_paid, 0) = 0 THEN total ELSE COALESCE(card_paid, 0) END), 0) as card_sales,
        COALESCE(SUM(CASE WHEN UPPER(payment_method) NOT IN ('CASH', 'CARD') AND UPPER(payment_method) NOT LIKE 'SPLIT%' AND COALESCE(cash_paid, 0) = 0 AND COALESCE(card_paid, 0) = 0 THEN total ELSE COALESCE(other_paid, 0) END), 0) as other_sales,
        COALESCE(SUM(CASE WHEN total < 0 OR sale_type = 'REFUND' THEN ABS(total) ELSE 0 END), 0) as total_refunds,
        COALESCE(SUM(CASE WHEN (total < 0 OR sale_type = 'REFUND') AND UPPER(payment_method) = 'CASH' THEN ABS(total) ELSE 0 END), 0) as cash_refunds
      FROM invoices 
      WHERE session_id = ? AND cashier = ?
    `;
    const params: any[] = [sessionId, cashier];
    if (shiftStartTime && prevHandover) {
      invQuery += ' AND created_at >= ?';
      params.push(shiftStartTime);
    }

    const stats: any = db.prepare(invQuery).get(...params);
    const billsCount = stats?.bills_count || 0;
    const totalSales = Number(stats?.total_sales || 0);
    const totalRefunds = Number(stats?.total_refunds || 0);
    const cashRefunds = Number(stats?.cash_refunds || 0);
    const grossSales = totalSales + totalRefunds;
    const cashSales = Number(stats?.cash_sales || 0);
    const cardSales = Number(stats?.card_sales || 0);
    const otherSales = Number(stats?.other_sales || 0);

    // Fetch cash in and cash out transactions for this session/shift
    let txQuery = `
      SELECT
        COALESCE(SUM(CASE WHEN type = 'CASH_IN' THEN amount ELSE 0 END), 0) as cash_in,
        COALESCE(SUM(CASE WHEN type = 'CASH_OUT' OR type = 'EXPENSE' THEN amount ELSE 0 END), 0) as cash_out
      FROM session_transactions
      WHERE session_id = ?
    `;
    const txParams: any[] = [sessionId];
    if (shiftStartTime && prevHandover) {
      txQuery += ' AND created_at >= ?';
      txParams.push(shiftStartTime);
    }
    const txStats: any = db.prepare(txQuery).get(...txParams);
    const cashIn = Number(txStats?.cash_in || 0);
    const cashOut = Number(txStats?.cash_out || 0);

    // Opening Balance + Cash Sales + Cash In - Cash Out = Expected Drawer Cash
    const expectedDrawerCash = openingFloat + cashSales + cashIn - cashOut;

    return {
      sessionId,
      cashier,
      shiftStartTime: shiftStartTime || session.opened_at,
      openingFloat,
      billsCount,
      grossSales,
      totalSales,
      totalRefunds,
      cashRefunds,
      cashSales,
      cardSales,
      otherSales,
      cashIn,
      cashOut,
      expectedDrawerCash
    };
  } catch (err: any) {
    console.error('get-cashier-shift-summary error:', err);
    return {
      sessionId,
      cashier,
      shiftStartTime: getSriLankaNowString(),
      openingFloat: 0,
      billsCount: 0,
      totalSales: 0,
      cashSales: 0,
      cardSales: 0,
      otherSales: 0,
      cashIn: 0,
      cashOut: 0,
      expectedDrawerCash: 0
    };
  }
});

// ==========================================
// MASTER SERVER & OFFLINE DATA BACKUP ENGINE
// Designed for High-Performance Manager Hub (i5 12th Gen â€¢ 16GB DDR5 â€¢ Dual NVMe)
// ==========================================

function getBackupDirectory(): string {
  try {
    const setting: any = db.prepare("SELECT value FROM settings WHERE key = 'backup_directory'").get();
    if (setting && setting.value && fs.existsSync(setting.value)) {
      return setting.value;
    }
  } catch (e) {}
  const def = join(app.getPath('userData'), 'offline_backups');
  if (!fs.existsSync(def)) fs.mkdirSync(def, { recursive: true });
  return def;
}

async function performLocalSnapshot(options: { label?: string; notes?: string; isSafety?: boolean } = {}) {
  const dir = getBackupDirectory();
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  
  const now = new Date();
  const timestamp = now.toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const prefix = options.isSafety ? 'Safety_PreRestore' : (options.label ? options.label.replace(/[^a-zA-Z0-9_-]/g, '_') : 'MasterBackup');
  const filename = `NovaFreshMart_${prefix}_${timestamp}.db`;
  const backupFilePath = join(dir, filename);
  
  await db.backup(backupFilePath);
  
  const stats = fs.statSync(backupFilePath);
  const invoicesCount = (db.prepare('SELECT COUNT(*) as cnt FROM invoices').get() as any)?.cnt || 0;
  const productsCount = (db.prepare('SELECT COUNT(*) as cnt FROM products').get() as any)?.cnt || 0;
  const customersCount = (db.prepare('SELECT COUNT(*) as cnt FROM customers').get() as any)?.cnt || 0;
  const sessionsCount = (db.prepare('SELECT COUNT(*) as cnt FROM sessions').get() as any)?.cnt || 0;
  const customItemsCount = (db.prepare('SELECT COUNT(*) as cnt FROM custom_bill_items').get() as any)?.cnt || 0;

  const meta = {
    filename,
    backupFilePath,
    sizeBytes: stats.size,
    sizeMB: (stats.size / (1024 * 1024)).toFixed(2),
    createdAt: now.toISOString(),
    label: options.label || 'Offline Snapshot',
    notes: options.notes || '',
    isSafety: !!options.isSafety,
    counts: {
      invoices: invoicesCount,
      products: productsCount,
      customers: customersCount,
      sessions: sessionsCount,
      customItems: customItemsCount
    },
    systemSpecs: `${os.cpus()?.[0]?.model || 'Intel Core i5 (12th Gen)'} | ${Math.round(os.totalmem() / 1e9)}GB DDR5 | Dual NVMe Architecture`
  };

  fs.writeFileSync(join(dir, `${filename}.meta.json`), JSON.stringify(meta, null, 2), 'utf8');
  return meta;
}

ipcMain.handle('get-backup-hub-info', async () => {
  const dir = getBackupDirectory();
  const dbStat = fs.existsSync(dbPath) ? fs.statSync(dbPath) : { size: 0 };
  const invoicesCount = (db.prepare('SELECT COUNT(*) as cnt FROM invoices').get() as any)?.cnt || 0;
  const productsCount = (db.prepare('SELECT COUNT(*) as cnt FROM products').get() as any)?.cnt || 0;
  const customersCount = (db.prepare('SELECT COUNT(*) as cnt FROM customers').get() as any)?.cnt || 0;
  const sessionsCount = (db.prepare('SELECT COUNT(*) as cnt FROM sessions').get() as any)?.cnt || 0;
  const customItemsCount = (db.prepare('SELECT COUNT(*) as cnt FROM custom_bill_items').get() as any)?.cnt || 0;

  return {
    machineName: os.hostname(),
    platform: `${os.platform()} (${os.arch()})`,
    cpuModel: os.cpus()?.[0]?.model || 'Intel 12th Gen Core i5-12400 / Pro',
    totalRamGB: Math.round(os.totalmem() / (1024 * 1024 * 1024)),
    freeRamGB: (os.freemem() / (1024 * 1024 * 1024)).toFixed(1),
    databasePath: dbPath,
    databaseSizeBytes: dbStat.size,
    databaseSizeMB: (dbStat.size / (1024 * 1024)).toFixed(2),
    backupDirectory: dir,
    counts: {
      invoices: invoicesCount,
      products: productsCount,
      customers: customersCount,
      sessions: sessionsCount,
      customItems: customItemsCount
    }
  };
});

ipcMain.handle('create-local-backup', async (_, options) => {
  return await performLocalSnapshot(options || {});
});

ipcMain.handle('get-local-backups', async () => {
  const dir = getBackupDirectory();
  if (!fs.existsSync(dir)) return [];
  const files = fs.readdirSync(dir).filter(f => f.endsWith('.db'));
  const backups = [];

  for (const f of files) {
    const fullPath = join(dir, f);
    const metaPath = join(dir, `${f}.meta.json`);
    let meta: any = null;
    if (fs.existsSync(metaPath)) {
      try {
        meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
      } catch (e) {}
    }

    const stat = fs.statSync(fullPath);
    backups.push({
      filename: f,
      fullPath,
      sizeBytes: stat.size,
      sizeMB: (stat.size / (1024 * 1024)).toFixed(2),
      createdAt: meta?.createdAt || stat.mtime.toISOString(),
      label: meta?.label || (f.includes('Safety') ? 'Pre-Restore Safety Snapshot' : (f.includes('ShiftEnd') ? 'Shift-End Auto Snapshot' : 'Manual Master Snapshot')),
      notes: meta?.notes || '',
      isSafety: !!meta?.isSafety || f.includes('Safety'),
      counts: meta?.counts || null,
      systemSpecs: meta?.systemSpecs || ''
    });
  }

  backups.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  return backups;
});

ipcMain.handle('restore-local-backup', async (_, backupFilePath) => {
  if (!backupFilePath || !fs.existsSync(backupFilePath)) {
    throw new Error('Backup file not found on disk: ' + backupFilePath);
  }

  // 1. Take safety pre-restore snapshot
  try {
    await performLocalSnapshot({ isSafety: true, label: 'PreRestoreSafety', notes: 'Pre-restore automatic safety checkpoint' });
  } catch (err) {
    console.warn('Pre-restore safety backup notice:', err);
  }

  // 2. Safely close db
  db.close();

  // 3. Overwrite db file with selected backup
  fs.copyFileSync(backupFilePath, dbPath);

  // 4. Re-open db
  db = new Database(dbPath, { verbose: console.log });
  initLocalSchema(db);

  return { success: true, message: 'Database restored successfully from backup file' };
});

ipcMain.handle('delete-local-backup', async (_, backupFilePath) => {
  if (fs.existsSync(backupFilePath)) {
    fs.unlinkSync(backupFilePath);
    const meta = `${backupFilePath}.meta.json`;
    if (fs.existsSync(meta)) fs.unlinkSync(meta);
  }
  return { success: true };
});

// Granular Database Maintenance & Cloud Reset Handlers
ipcMain.handle('get-database-section-counts', () => {
  try {
    const getCount = (tbl: string) => {
      try {
        const r: any = db.prepare(`SELECT COUNT(*) as c FROM ${tbl}`).get();
        return Number(r?.c || 0);
      } catch (_) { return 0; }
    };

    return {
      sales_invoices: getCount('invoices') + getCount('custom_bill_items'),
      sessions_shifts: getCount('sessions') + getCount('shift_handovers'),
      inventory_ledger: getCount('inventory_ledger'),
      customers_credit: getCount('customers') + getCount('credit_transactions'),
      suppliers_purchases: getCount('suppliers') + getCount('purchase_orders') + getCount('grn'),
      vouchers_promotions: getCount('vouchers') + getCount('promotions'),
      products_catalog: getCount('products')
    };
  } catch (err: any) {
    console.error('get-database-section-counts error:', err);
    return {};
  }
});

ipcMain.handle('reset-database-section', async (_, { section, pin, adminUsername, reason }: any = {}) => {
  // Always require PIN for reset authorization
  if (!pin) {
    throw new Error('Admin PIN is required to authorize database reset.');
  }
  const pinStr = String(pin).trim();
  const adminUser = db.prepare("SELECT * FROM users WHERE (UPPER(role) = 'ADMIN' OR UPPER(role) = 'MANAGER') AND (pin = ? OR replace(pin, ' ', '') = ?)").get(pinStr, pinStr.replace(/\s+/g, ''));
  if (!adminUser) {
    throw new Error('Invalid PIN. Database reset authorization rejected. Only valid Admin or Manager PIN is authorized.');
  }

  // 1. Take safety snapshot before wiping
  try {
    await performLocalSnapshot({ isSafety: true, label: `PreReset_${section}`, notes: `Safety snapshot before resetting ${section}` });
  } catch (_) {}

  // 2. Local SQLite Transactional Wipe
  db.transaction(() => {
    switch (section) {
      case 'sales_invoices':
        try { db.prepare('DELETE FROM invoices').run(); } catch (_) {}
        try { db.prepare('DELETE FROM custom_bill_items').run(); } catch (_) {}
        try { db.prepare('DELETE FROM held_bills').run(); } catch (_) {}
        break;

      case 'sessions_shifts':
        try { db.prepare('DELETE FROM sessions').run(); } catch (_) {}
        try { db.prepare('DELETE FROM session_transactions').run(); } catch (_) {}
        try { db.prepare('DELETE FROM shift_handovers').run(); } catch (_) {}
        break;

      case 'inventory_ledger':
        try { db.prepare('DELETE FROM inventory_ledger').run(); } catch (_) {}
        break;

      case 'customers_credit':
        try { db.prepare('DELETE FROM credit_transactions').run(); } catch (_) {}
        try { db.prepare('DELETE FROM credit_accounts').run(); } catch (_) {}
        try { db.prepare('DELETE FROM customers').run(); } catch (_) {}
        break;

      case 'suppliers_purchases':
        try { db.prepare('DELETE FROM grn_items').run(); } catch (_) {}
        try { db.prepare('DELETE FROM grn').run(); } catch (_) {}
        try { db.prepare('DELETE FROM purchase_order_items').run(); } catch (_) {}
        try { db.prepare('DELETE FROM purchase_orders').run(); } catch (_) {}
        try { db.prepare('DELETE FROM supplier_payments').run(); } catch (_) {}
        try { db.prepare('DELETE FROM suppliers').run(); } catch (_) {}
        break;

      case 'vouchers_promotions':
        try { db.prepare('DELETE FROM voucher_restrictions').run(); } catch (_) {}
        try { db.prepare('DELETE FROM vouchers').run(); } catch (_) {}
        try { db.prepare('DELETE FROM promotions').run(); } catch (_) {}
        try { db.prepare('DELETE FROM promotion_items').run(); } catch (_) {}
        break;

      case 'all_transactional':
        try { db.prepare('DELETE FROM invoices').run(); } catch (_) {}
        try { db.prepare('DELETE FROM custom_bill_items').run(); } catch (_) {}
        try { db.prepare('DELETE FROM held_bills').run(); } catch (_) {}
        try { db.prepare('DELETE FROM sessions').run(); } catch (_) {}
        try { db.prepare('DELETE FROM session_transactions').run(); } catch (_) {}
        try { db.prepare('DELETE FROM shift_handovers').run(); } catch (_) {}
        try { db.prepare('DELETE FROM inventory_ledger').run(); } catch (_) {}
        break;

      case 'full_factory_reset':
        try { db.prepare('DELETE FROM invoices').run(); } catch (_) {}
        try { db.prepare('DELETE FROM custom_bill_items').run(); } catch (_) {}
        try { db.prepare('DELETE FROM held_bills').run(); } catch (_) {}
        try { db.prepare('DELETE FROM sessions').run(); } catch (_) {}
        try { db.prepare('DELETE FROM session_transactions').run(); } catch (_) {}
        try { db.prepare('DELETE FROM shift_handovers').run(); } catch (_) {}
        try { db.prepare('DELETE FROM inventory_ledger').run(); } catch (_) {}
        try { db.prepare('DELETE FROM credit_transactions').run(); } catch (_) {}
        try { db.prepare('DELETE FROM credit_accounts').run(); } catch (_) {}
        try { db.prepare('DELETE FROM customers').run(); } catch (_) {}
        try { db.prepare('DELETE FROM grn_items').run(); } catch (_) {}
        try { db.prepare('DELETE FROM grn').run(); } catch (_) {}
        try { db.prepare('DELETE FROM purchase_order_items').run(); } catch (_) {}
        try { db.prepare('DELETE FROM purchase_orders').run(); } catch (_) {}
        try { db.prepare('DELETE FROM supplier_payments').run(); } catch (_) {}
        try { db.prepare('DELETE FROM suppliers').run(); } catch (_) {}
        try { db.prepare('DELETE FROM voucher_restrictions').run(); } catch (_) {}
        try { db.prepare('DELETE FROM vouchers').run(); } catch (_) {}
        try { db.prepare('DELETE FROM promotions').run(); } catch (_) {}
        try { db.prepare('DELETE FROM promotion_items').run(); } catch (_) {}
        break;

      default:
        throw new Error(`Unknown reset section: ${section}`);
    }
  })();

  // 3. Remote MariaDB Simultaneous Wipe & Event Broadcast
  let remoteSuccess = false;
  try {
    const pool = getRemotePool();
    switch (section) {
      case 'sales_invoices':
        try { await pool.query('DELETE FROM novafreshmart_sale_items'); } catch (_) {}
        try { await pool.query('DELETE FROM novafreshmart_sales'); } catch (_) {}
        try { await pool.query('DELETE FROM novafreshmart_custom_bill_items'); } catch (_) {}
        try { await pool.query('DELETE FROM novafreshmart_held_bills'); } catch (_) {}
        break;

      case 'sessions_shifts':
        try { await pool.query('DELETE FROM novafreshmart_terminal_shifts'); } catch (_) {}
        try { await pool.query('DELETE FROM novafreshmart_shift_handovers'); } catch (_) {}
        try { await pool.query('DELETE FROM novafreshmart_terminal_logs'); } catch (_) {}
        break;

      case 'inventory_ledger':
        try { await pool.query('DELETE FROM novafreshmart_inventory_ledger'); } catch (_) {}
        break;

      case 'customers_credit':
        try { await pool.query('DELETE FROM novafreshmart_credit_transactions'); } catch (_) {}
        try { await pool.query('DELETE FROM novafreshmart_credit_accounts'); } catch (_) {}
        try { await pool.query('DELETE FROM novafreshmart_customers'); } catch (_) {}
        break;

      case 'suppliers_purchases':
        try { await pool.query('DELETE FROM novafreshmart_grn_items'); } catch (_) {}
        try { await pool.query('DELETE FROM novafreshmart_grn'); } catch (_) {}
        try { await pool.query('DELETE FROM novafreshmart_purchase_order_items'); } catch (_) {}
        try { await pool.query('DELETE FROM novafreshmart_purchase_orders'); } catch (_) {}
        try { await pool.query('DELETE FROM novafreshmart_suppliers'); } catch (_) {}
        break;

      case 'vouchers_promotions':
        try { await pool.query('DELETE FROM novafreshmart_voucher_restrictions'); } catch (_) {}
        try { await pool.query('DELETE FROM novafreshmart_vouchers'); } catch (_) {}
        try { await pool.query('DELETE FROM novafreshmart_promotion_items'); } catch (_) {}
        try { await pool.query('DELETE FROM novafreshmart_promotions'); } catch (_) {}
        break;

      case 'all_transactional':
        try { await pool.query('DELETE FROM novafreshmart_sale_items'); } catch (_) {}
        try { await pool.query('DELETE FROM novafreshmart_sales'); } catch (_) {}
        try { await pool.query('DELETE FROM novafreshmart_custom_bill_items'); } catch (_) {}
        try { await pool.query('DELETE FROM novafreshmart_held_bills'); } catch (_) {}
        try { await pool.query('DELETE FROM novafreshmart_terminal_shifts'); } catch (_) {}
        try { await pool.query('DELETE FROM novafreshmart_shift_handovers'); } catch (_) {}
        try { await pool.query('DELETE FROM novafreshmart_terminal_logs'); } catch (_) {}
        try { await pool.query('DELETE FROM novafreshmart_inventory_ledger'); } catch (_) {}
        break;

      case 'full_factory_reset':
        try { await pool.query('DELETE FROM novafreshmart_sale_items'); } catch (_) {}
        try { await pool.query('DELETE FROM novafreshmart_sales'); } catch (_) {}
        try { await pool.query('DELETE FROM novafreshmart_custom_bill_items'); } catch (_) {}
        try { await pool.query('DELETE FROM novafreshmart_held_bills'); } catch (_) {}
        try { await pool.query('DELETE FROM novafreshmart_terminal_shifts'); } catch (_) {}
        try { await pool.query('DELETE FROM novafreshmart_shift_handovers'); } catch (_) {}
        try { await pool.query('DELETE FROM novafreshmart_terminal_logs'); } catch (_) {}
        try { await pool.query('DELETE FROM novafreshmart_inventory_ledger'); } catch (_) {}
        try { await pool.query('DELETE FROM novafreshmart_credit_transactions'); } catch (_) {}
        try { await pool.query('DELETE FROM novafreshmart_credit_accounts'); } catch (_) {}
        try { await pool.query('DELETE FROM novafreshmart_customers'); } catch (_) {}
        try { await pool.query('DELETE FROM novafreshmart_grn_items'); } catch (_) {}
        try { await pool.query('DELETE FROM novafreshmart_grn'); } catch (_) {}
        try { await pool.query('DELETE FROM novafreshmart_purchase_order_items'); } catch (_) {}
        try { await pool.query('DELETE FROM novafreshmart_purchase_orders'); } catch (_) {}
        try { await pool.query('DELETE FROM novafreshmart_suppliers'); } catch (_) {}
        try { await pool.query('DELETE FROM novafreshmart_voucher_restrictions'); } catch (_) {}
        try { await pool.query('DELETE FROM novafreshmart_vouchers'); } catch (_) {}
        try { await pool.query('DELETE FROM novafreshmart_promotion_items'); } catch (_) {}
        try { await pool.query('DELETE FROM novafreshmart_promotions'); } catch (_) {}
        break;
    }

    // Broadcast reset event so all other devices will wipe their local copy on next sync
    const [evtResult]: any = await pool.query(`
      INSERT INTO novafreshmart_reset_events (section, reset_by, reason)
      VALUES (?, ?, ?)
    `, [section, adminUsername || 'Admin', reason || 'Granular database section reset']);

    if (evtResult?.insertId) {
      db.prepare('INSERT OR IGNORE INTO reset_events_processed (event_id, section) VALUES (?, ?)').run(evtResult.insertId, section);
    }
    remoteSuccess = true;
  } catch (err: any) {
    console.warn('[Database Reset] Remote wipe failed or offline:', err.message);
  }

  // Notify all open renderer windows
  try {
    BrowserWindow.getAllWindows().forEach(w => {
      w.webContents.send('database-section-reset', { section });
      w.webContents.send('sync-data-updated');
    });
  } catch (_) {}

  return {
    success: true,
    section,
    remoteSuccess,
    message: remoteSuccess 
      ? `Section '${section}' was wiped locally and from the cloud database. It will not resurrect on any device.`
      : `Section '${section}' was wiped locally. Remote wipe will be re-attempted once connected.`
  };
});

ipcMain.handle('choose-backup-directory', async (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  const res = await dialog.showOpenDialog(win || BrowserWindow.getFocusedWindow()!, {
    title: 'Select Backup Storage Location (e.g. Secondary NVMe Drive)',
    properties: ['openDirectory', 'createDirectory']
  });
  if (!res.canceled && res.filePaths?.[0]) {
    const chosen = res.filePaths[0];
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('backup_directory', ?)").run(chosen);
    return chosen;
  }
  return null;
});

ipcMain.handle('choose-backup-file-to-restore', async (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  const res = await dialog.showOpenDialog(win || BrowserWindow.getFocusedWindow()!, {
    title: 'Select Backup File to Restore',
    filters: [
      { name: 'Nova POS SQLite Backup (*.db, *.bak)', extensions: ['db', 'bak', 'sqlite'] }
    ],
    properties: ['openFile']
  });
  if (!res.canceled && res.filePaths?.[0]) {
    return res.filePaths[0];
  }
  return null;
});

// ==========================================
// AUTOMATED LOCAL BACKUP ENGINE & SCHEDULER
// ==========================================

let autoBackupTimer: NodeJS.Timeout | null = null;
let nextAutoBackupTime: Date | null = null;

function setupAutoBackupScheduler(dbInstance: any) {
  if (autoBackupTimer) {
    clearInterval(autoBackupTimer);
    autoBackupTimer = null;
  }

  try {
    const enabledSetting: any = dbInstance.prepare("SELECT value FROM settings WHERE key = 'auto_backup_enabled'").get();
    const isEnabled = enabledSetting ? enabledSetting.value === '1' : true;

    if (!isEnabled) {
      nextAutoBackupTime = null;
      console.log('Automated local backup scheduler is disabled.');
      return;
    }

    const intervalSetting: any = dbInstance.prepare("SELECT value FROM settings WHERE key = 'auto_backup_interval_minutes'").get();
    const intervalMinutes = intervalSetting ? (parseInt(intervalSetting.value, 10) || 30) : 30;
    const intervalMs = Math.max(1, intervalMinutes) * 60 * 1000;

    nextAutoBackupTime = new Date(Date.now() + intervalMs);
    console.log(`Auto-backup scheduler active: every ${intervalMinutes} minutes. Next run: ${nextAutoBackupTime.toLocaleTimeString()}`);

    autoBackupTimer = setInterval(async () => {
      try {
        console.log('Running automated background database snapshot...');
        await performLocalSnapshot({
          label: 'ScheduledAuto',
          notes: `Automatic background backup (every ${intervalMinutes} min)`
        });

        const nowIso = new Date().toISOString();
        dbInstance.prepare("INSERT INTO settings (key, value) VALUES ('last_auto_backup_time', ?) ON CONFLICT(key) DO UPDATE SET value = ?").run(nowIso, nowIso);

        nextAutoBackupTime = new Date(Date.now() + intervalMs);
        pruneOldBackups(dbInstance);
      } catch (err) {
        console.warn('Auto-backup execution notice:', err);
      }
    }, intervalMs);
  } catch (err) {
    console.error('Failed to initialize auto-backup scheduler:', err);
  }
}

function pruneOldBackups(dbInstance: any) {
  try {
    const retSetting: any = dbInstance.prepare("SELECT value FROM settings WHERE key = 'auto_backup_retention'").get();
    const maxKeep = retSetting ? (parseInt(retSetting.value, 10) || 30) : 30;

    const dir = getBackupDirectory();
    if (!fs.existsSync(dir)) return;

    const files = fs.readdirSync(dir)
      .filter(f => f.endsWith('.db'))
      .map(f => ({
        filename: f,
        filePath: join(dir, f),
        mtime: fs.statSync(join(dir, f)).mtimeMs
      }))
      .sort((a, b) => b.mtime - a.mtime);

    if (files.length > maxKeep) {
      const toDelete = files.slice(maxKeep);
      for (const item of toDelete) {
        try {
          fs.unlinkSync(item.filePath);
          const metaPath = `${item.filePath}.meta.json`;
          if (fs.existsSync(metaPath)) fs.unlinkSync(metaPath);
          console.log('Pruned oldest auto-backup to preserve storage:', item.filename);
        } catch (e) {}
      }
    }
  } catch (e) {
    console.warn('Prune backups error:', e);
  }
}

ipcMain.handle('get-auto-backup-config', () => {
  try {
    const enabledSetting: any = db.prepare("SELECT value FROM settings WHERE key = 'auto_backup_enabled'").get();
    const intervalSetting: any = db.prepare("SELECT value FROM settings WHERE key = 'auto_backup_interval_minutes'").get();
    const retentionSetting: any = db.prepare("SELECT value FROM settings WHERE key = 'auto_backup_retention'").get();
    const lastTimeSetting: any = db.prepare("SELECT value FROM settings WHERE key = 'last_auto_backup_time'").get();
    const dir = getBackupDirectory();

    return {
      enabled: enabledSetting ? enabledSetting.value === '1' : true,
      intervalMinutes: intervalSetting ? (parseInt(intervalSetting.value, 10) || 30) : 30,
      retention: retentionSetting ? (parseInt(retentionSetting.value, 10) || 30) : 30,
      backupDirectory: dir,
      lastBackupTime: lastTimeSetting ? lastTimeSetting.value : null,
      nextBackupTime: nextAutoBackupTime ? nextAutoBackupTime.toISOString() : null
    };
  } catch (err: any) {
    return {
      enabled: true,
      intervalMinutes: 30,
      retention: 30,
      backupDirectory: getBackupDirectory(),
      lastBackupTime: null,
      nextBackupTime: null
    };
  }
});

ipcMain.handle('set-auto-backup-config', (_, { enabled, intervalMinutes, retention, backupDirectory }: any) => {
  try {
    const enVal = enabled ? '1' : '0';
    db.prepare("INSERT INTO settings (key, value) VALUES ('auto_backup_enabled', ?) ON CONFLICT(key) DO UPDATE SET value = ?").run(enVal, enVal);

    if (intervalMinutes) {
      const intVal = String(intervalMinutes);
      db.prepare("INSERT INTO settings (key, value) VALUES ('auto_backup_interval_minutes', ?) ON CONFLICT(key) DO UPDATE SET value = ?").run(intVal, intVal);
    }

    if (retention) {
      const retVal = String(retention);
      db.prepare("INSERT INTO settings (key, value) VALUES ('auto_backup_retention', ?) ON CONFLICT(key) DO UPDATE SET value = ?").run(retVal, retVal);
    }

    if (backupDirectory && fs.existsSync(backupDirectory)) {
      db.prepare("INSERT INTO settings (key, value) VALUES ('backup_directory', ?) ON CONFLICT(key) DO UPDATE SET value = ?").run(backupDirectory, backupDirectory);
    }

    setupAutoBackupScheduler(db);

    return { success: true };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
});

// Self-Service & Admin PIN Management
ipcMain.handle('change-own-pin', async (_, { userId, currentPin, newPin }: any) => {
  try {
    const user: any = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
    if (!user) return { success: false, error: 'User not found.' };

    const cPin = (currentPin || '').toString().trim();
    const isDirectMatch = user.pin === cPin || user.pin === currentPin;
    const isNoSpacesMatch = user.pin.replace(/\s+/g, '') === cPin.replace(/\s+/g, '');

    if (!isDirectMatch && !isNoSpacesMatch) {
      return { success: false, error: 'Current PIN is incorrect.' };
    }

    const nPin = (newPin || '').toString().trim();
    if (!nPin || nPin.length < 3) {
      return { success: false, error: 'New PIN must be at least 3 digits or characters.' };
    }

    db.prepare('UPDATE users SET pin = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(nPin, userId);

    try {
      const pool = getRemotePool();
      // Update by username or id in remote database
      await pool.query(`
        UPDATE novafreshmart_employees 
        SET pin = ?, updated_at = NOW() 
        WHERE username = ? OR id = ?
      `, [nPin, user.username, `EMP-${userId}`]);

      // Also upsert in case the employee record wasn't created on remote yet
      await pool.query(`
        INSERT INTO novafreshmart_employees (id, branch_id, username, pin, role, name, phone, permissions, allowed_terminals, is_active, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, NOW())
        ON DUPLICATE KEY UPDATE pin = VALUES(pin), updated_at = NOW()
      `, [
        `EMP-${userId}`,
        user.branch_id || 'ALL',
        user.username,
        nPin,
        user.role || 'Cashier',
        user.username,
        user.phone || '',
        user.permissions || '[]',
        user.allowed_terminals || 'ALL'
      ]);
    } catch (e) {}

    setTimeout(() => runFullSync(db), 100);
    return { success: true, message: 'Your PIN has been changed successfully!' };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle('admin-reset-user-pin', async (_, { targetUserId, newPin }: any) => {
  try {
    const nPin = (newPin || '').toString().trim();
    if (!nPin || nPin.length < 3) {
      return { success: false, error: 'New PIN must be at least 3 digits or characters.' };
    }
    const targetUser: any = db.prepare('SELECT * FROM users WHERE id = ?').get(targetUserId);
    if (!targetUser) return { success: false, error: 'User not found.' };

    db.prepare('UPDATE users SET pin = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(nPin, targetUserId);

    try {
      const pool = getRemotePool();
      await pool.query(`
        UPDATE novafreshmart_employees 
        SET pin = ?, updated_at = NOW() 
        WHERE username = ? OR id = ?
      `, [nPin, targetUser.username, `EMP-${targetUserId}`]);

      await pool.query(`
        INSERT INTO novafreshmart_employees (id, branch_id, username, pin, role, name, phone, permissions, allowed_terminals, is_active, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, NOW())
        ON DUPLICATE KEY UPDATE pin = VALUES(pin), updated_at = NOW()
      `, [
        `EMP-${targetUserId}`,
        targetUser.branch_id || 'ALL',
        targetUser.username,
        nPin,
        targetUser.role || 'Cashier',
        targetUser.username,
        targetUser.phone || '',
        targetUser.permissions || '[]',
        targetUser.allowed_terminals || 'ALL'
      ]);
    } catch (e) {}

    setTimeout(() => runFullSync(db), 100);
    return { success: true, message: 'User PIN has been reset successfully.' };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
});


ipcMain.handle('get-custom-bill-items', async () => {
  try {
    // Exclude orphaned custom items whose invoices were deleted and deduplicate identical records
    return db.prepare(`
      SELECT c.* 
      FROM custom_bill_items c
      LEFT JOIN invoices i ON c.invoice_id = i.id
      WHERE c.invoice_id IS NULL OR i.id IS NOT NULL
      GROUP BY c.invoice_id, c.item_name, c.total_price, c.created_at
      ORDER BY c.created_at DESC 
      LIMIT 500
    `).all();
  } catch (e) {
    return [];
  }
});

function normalizePrefixedId(rawId: any, prefix: string): number {
  const s = String(rawId || '').trim();
  if (!s) return 0;
  const stripped = s.startsWith(prefix) ? s.slice(prefix.length) : s;
  const n = Number(stripped);
  if (!isNaN(n) && n > 0) return n;
  let h = 0;
  for (let i = 0; i < s.length; i++) {
    h = ((h << 5) - h) + s.charCodeAt(i);
    h |= 0;
  }
  return Math.abs(h) || 1;
}

function resolveLocalSupplierId(rawId: any): number | null {
  if (rawId === null || rawId === undefined || rawId === '') return null;
  const s = String(rawId).trim();
  const num = normalizePrefixedId(s, 'SUP-');
  const row: any = db.prepare('SELECT id FROM suppliers WHERE id = ? OR remote_id = ? OR remote_id = ? LIMIT 1')
    .get(num, s, `SUP-${num}`);
  if (row) return Number(row.id);
  return num > 0 ? num : null;
}

function recalculateSupplierBalance(supplierId: number): number {
  try {
    const supp: any = db.prepare('SELECT id, opening_balance FROM suppliers WHERE id = ?').get(supplierId);
    if (!supp) return 0;
    const poRow: any = db.prepare(`
      SELECT COALESCE(SUM(
        CASE
          WHEN COALESCE(NULLIF(po.total_amount, 0), po.total_cost, 0) > 0 THEN COALESCE(NULLIF(po.total_amount, 0), po.total_cost, 0)
          ELSE COALESCE((SELECT SUM(COALESCE(NULLIF(g.total_amount, 0), g.total_cost, 0)) FROM grn g WHERE g.po_id = po.id AND g.status = 'APPROVED'), 0)
        END
      ), 0) as total
      FROM purchase_orders po
      WHERE po.supplier_id = ? AND po.status NOT IN ('DRAFT', 'REJECTED', 'CANCELLED')
    `).get(supplierId);
    const directGrnRow: any = db.prepare(`
      SELECT COALESCE(SUM(COALESCE(NULLIF(total_amount, 0), total_cost, 0)), 0) as total
      FROM grn
      WHERE supplier_id = ? AND (po_id IS NULL OR po_id = 0) AND status = 'APPROVED'
    `).get(supplierId);
    const payRow: any = db.prepare(`
      SELECT COALESCE(SUM(amount), 0) as total
      FROM supplier_payments
      WHERE supplier_id = ? AND COALESCE(status, 'CLEARED') != 'BOUNCED'
    `).get(supplierId);

    const balance = Number(supp.opening_balance || 0) + Number(poRow?.total || 0) + Number(directGrnRow?.total || 0) - Number(payRow?.total || 0);
    db.prepare('UPDATE suppliers SET current_balance = ?, synced = 0 WHERE id = ?').run(balance, supplierId);
    return balance;
  } catch (_) {
    return 0;
  }
}

ipcMain.handle('get-suppliers', async () => {
  const pendingDeleteSet = new Set<string>();
  try {
    const pendRows: any[] = db.prepare("SELECT record_id FROM pending_deleted_records WHERE table_name = 'suppliers'").all();
    for (const r of pendRows) pendingDeleteSet.add(String(r.record_id));
  } catch (_) {}

  try {
    const isOnline = await checkRemoteConnection(1500);
    if (isOnline) {
      const pool = getRemotePool();
      if (pendingDeleteSet.size > 0) {
        for (const delId of pendingDeleteSet) {
          try {
            await pool.query('DELETE FROM novafreshmart_suppliers WHERE id = ?', [delId]);
            await pool.query('INSERT INTO novafreshmart_deleted_records (table_name, record_id) VALUES (?, ?)', ['suppliers', delId]).catch(() => {});
            db.prepare("DELETE FROM pending_deleted_records WHERE table_name = 'suppliers' AND record_id = ?").run(delId);
          } catch (_) {}
        }
      }
      const [remoteSupps]: any = await pool.query('SELECT * FROM novafreshmart_suppliers ORDER BY name ASC');
      if (Array.isArray(remoteSupps)) {
        const visibleRemote = remoteSupps.filter((rs: any) => {
          const rid = String(rs.id);
          const numId = normalizePrefixedId(rid, 'SUP-');
          return !pendingDeleteSet.has(rid) && !pendingDeleteSet.has(`SUP-${numId}`);
        });

        const insSupp = db.prepare(`
          INSERT INTO suppliers (id, name, contact, contact_person, phone, email, address, opening_balance, current_balance, synced, remote_id)
          VALUES (@id, @name, @contact, @contact_person, @phone, @email, @address, @opening_balance, @current_balance, 1, @remote_id)
          ON CONFLICT(id) DO UPDATE SET
            name = excluded.name,
            contact = excluded.contact,
            contact_person = excluded.contact_person,
            phone = excluded.phone,
            email = excluded.email,
            address = excluded.address,
            opening_balance = excluded.opening_balance,
            current_balance = excluded.current_balance,
            remote_id = excluded.remote_id,
            synced = 1
        `);
        try {
          db.transaction(() => {
            for (const rs of visibleRemote) {
              const numId = normalizePrefixedId(rs.id, 'SUP-');
              if (numId > 0) {
                insSupp.run({
                  id: numId,
                  name: rs.name,
                  contact: rs.phone || rs.contact_person || '',
                  contact_person: rs.contact_person || '',
                  phone: rs.phone || '',
                  email: rs.email || '',
                  address: rs.address || '',
                  opening_balance: Number(rs.opening_balance || 0),
                  current_balance: Number(rs.current_balance || 0),
                  remote_id: String(rs.id)
                });
              }
            }
          })();
        } catch (_) {}

        const remoteMapped = visibleRemote.map((s: any) => ({
          id: normalizePrefixedId(s.id, 'SUP-'),
          remote_id: String(s.id),
          name: s.name,
          contact: s.phone || s.contact_person || '',
          contact_person: s.contact_person || '',
          phone: s.phone || '',
          email: s.email || '',
          address: s.address || '',
          opening_balance: Number(s.opening_balance || 0),
          current_balance: Number(s.current_balance || 0)
        }));

        // Also include any locally created offline suppliers not yet pushed remotely
        try {
          const seenIds = new Set(remoteMapped.map((s: any) => Number(s.id)));
          const localUnsynced: any[] = db.prepare('SELECT * FROM suppliers WHERE synced = 0 OR synced IS NULL ORDER BY name ASC').all();
          for (const ls of localUnsynced) {
            if (!seenIds.has(Number(ls.id))) {
              remoteMapped.push(ls);
            }
          }
        } catch (_) {}

        return remoteMapped;
      }
    }
  } catch (err: any) {
    console.warn('[get-suppliers] Remote fallback to local:', err.message);
  }
  return db.prepare('SELECT * FROM suppliers ORDER BY name ASC').all()
})

ipcMain.handle('add-supplier', async (_, supplier: any = {}) => {
  const name = (supplier.name || '').trim();
  const contact = supplier.contact || supplier.phone || supplier.contact_person || '';
  const contactPerson = supplier.contact_person || supplier.contact || '';
  const phone = supplier.phone || supplier.contact || '';
  const email = supplier.email || '';
  const address = supplier.address || '';
  const openingBalance = Number(supplier.opening_balance) || 0;
  const currentBalance = Number(supplier.current_balance ?? supplier.opening_balance) || 0;

  const stmt = db.prepare(`
    INSERT INTO suppliers (
      name, contact, contact_person, phone, email, address, opening_balance, current_balance, synced
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)
  `);
  const res = stmt.run(name, contact, contactPerson, phone, email, address, openingBalance, currentBalance);
  const suppRemoteId = `SUP-${res.lastInsertRowid}`;
  try {
    db.prepare("DELETE FROM pending_deleted_records WHERE table_name = 'suppliers' AND record_id = ?").run(suppRemoteId);
  } catch (_) {}

  try {
    const isOnline = await checkRemoteConnection(2000);
    if (isOnline) {
      const pool = getRemotePool();
      await pool.query(`
        INSERT INTO novafreshmart_suppliers 
          (id, name, contact_person, phone, email, address, opening_balance, current_balance, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, NOW())
        ON DUPLICATE KEY UPDATE
          name = VALUES(name),
          contact_person = VALUES(contact_person),
          phone = VALUES(phone),
          email = VALUES(email),
          address = VALUES(address),
          opening_balance = VALUES(opening_balance),
          current_balance = VALUES(current_balance),
          updated_at = NOW()
      `, [suppRemoteId, name, contactPerson, phone, email, address, openingBalance, currentBalance]);
      db.prepare('UPDATE suppliers SET synced = 1, remote_id = ? WHERE id = ?').run(suppRemoteId, res.lastInsertRowid);
      await pool.query("INSERT INTO novafreshmart_settings (key_name, value_text, updated_at) VALUES ('catalog_last_updated', NOW(), NOW()) ON DUPLICATE KEY UPDATE value_text = NOW(), updated_at = NOW()").catch(() => {});
    }
  } catch (e: any) {
    console.warn('[add-supplier] Remote push error:', e.message);
  }

  broadcastCatalogUpdated();
  setTimeout(() => runFullSync(db), 100);
  return res;
});

ipcMain.handle('update-supplier', async (_, supplier: any = {}) => {
  const id = supplier.id;
  const name = (supplier.name || '').trim();
  const contact = supplier.contact || supplier.phone || supplier.contact_person || '';
  const contactPerson = supplier.contact_person || supplier.contact || '';
  const phone = supplier.phone || supplier.contact || '';
  const email = supplier.email || '';
  const address = supplier.address || '';
  const openingBalance = Number(supplier.opening_balance) || 0;

  const res = db.prepare(`
    UPDATE suppliers SET 
      name = ?, 
      contact = ?, 
      contact_person = ?, 
      phone = ?, 
      email = ?, 
      address = ?, 
      opening_balance = ?, 
      synced = 0 
    WHERE id = ?
  `).run(name, contact, contactPerson, phone, email, address, openingBalance, id);

  const suppRow: any = db.prepare('SELECT remote_id FROM suppliers WHERE id = ?').get(id);
  const suppRemoteId = suppRow?.remote_id || `SUP-${id}`;

  try {
    const isOnline = await checkRemoteConnection(2000);
    if (isOnline) {
      const pool = getRemotePool();
      await pool.query(`
        INSERT INTO novafreshmart_suppliers 
          (id, name, contact_person, phone, email, address, opening_balance, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, NOW())
        ON DUPLICATE KEY UPDATE
          name = VALUES(name),
          contact_person = VALUES(contact_person),
          phone = VALUES(phone),
          email = VALUES(email),
          address = VALUES(address),
          opening_balance = VALUES(opening_balance),
          updated_at = NOW()
      `, [suppRemoteId, name, contactPerson, phone, email, address, openingBalance]);
      db.prepare('UPDATE suppliers SET synced = 1 WHERE id = ?').run(id);
      await pool.query("INSERT INTO novafreshmart_settings (key_name, value_text, updated_at) VALUES ('catalog_last_updated', NOW(), NOW()) ON DUPLICATE KEY UPDATE value_text = NOW(), updated_at = NOW()").catch(() => {});
    }
  } catch (e: any) {
    console.warn('[update-supplier] Remote push error:', e.message);
  }

  broadcastCatalogUpdated();
  setTimeout(() => runFullSync(db), 100);
  return res;
});

ipcMain.handle('delete-supplier', async (_, rawId) => {
  const rawStr = String(rawId ?? '').trim();
  const parsedId = normalizePrefixedId(rawStr, 'SUP-');
  const supp: any = db.prepare('SELECT id, remote_id FROM suppliers WHERE id = ? OR remote_id = ? OR remote_id = ? LIMIT 1')
    .get(parsedId || rawId, rawStr, parsedId > 0 ? `SUP-${parsedId}` : rawStr);
  const localId = supp ? Number(supp.id) : (parsedId > 0 ? parsedId : Number(rawId) || 0);

  const remoteCandidates = Array.from(new Set([
    supp?.remote_id ? String(supp.remote_id) : '',
    localId > 0 ? `SUP-${localId}` : '',
    rawStr.startsWith('SUP-') ? rawStr : ''
  ].filter(Boolean)));

  const res = db.transaction(() => {
    const idCandidates = Array.from(new Set([localId, Number(rawId)].filter(n => Number.isFinite(n) && n > 0)));
    for (const lid of idCandidates) {
      db.prepare('DELETE FROM supplier_payments WHERE supplier_id = ?').run(lid);
      db.prepare('UPDATE purchase_orders SET supplier_id = NULL WHERE supplier_id = ?').run(lid);
      db.prepare('UPDATE grn SET supplier_id = NULL WHERE supplier_id = ?').run(lid);
      db.prepare('UPDATE products SET supplier_id = NULL WHERE supplier_id = ?').run(lid);
      try { db.prepare('UPDATE product_batches SET supplier_id = NULL WHERE supplier_id = ?').run(lid); } catch (_) {}
    }

    for (const rId of remoteCandidates) {
      try {
        db.prepare('INSERT OR IGNORE INTO pending_deleted_records (table_name, record_id) VALUES (?, ?)').run('suppliers', rId);
      } catch (_) {}
    }

    if (supp?.id) {
      return db.prepare('DELETE FROM suppliers WHERE id = ?').run(supp.id);
    }
    return db.prepare('DELETE FROM suppliers WHERE id = ? OR remote_id = ?').run(localId || rawId, rawStr);
  })();

  if (remoteCandidates.length > 0) {
    try {
      const isOnline = await checkRemoteConnection(2000);
      if (isOnline) {
        const pool = getRemotePool();
        for (const rId of remoteCandidates) {
          await pool.query('DELETE FROM novafreshmart_suppliers WHERE id = ?', [rId]);
          await pool.query('INSERT INTO novafreshmart_deleted_records (table_name, record_id) VALUES (?, ?)', ['suppliers', rId]).catch(() => {});
          try {
            db.prepare("DELETE FROM pending_deleted_records WHERE table_name = 'suppliers' AND record_id = ?").run(rId);
          } catch (_) {}
        }
        await pool.query("INSERT INTO novafreshmart_settings (key_name, value_text, updated_at) VALUES ('catalog_last_updated', NOW(), NOW()) ON DUPLICATE KEY UPDATE value_text = NOW(), updated_at = NOW()").catch(() => {});
      }
    } catch (e: any) {
      console.warn('[delete-supplier] Remote delete deferred to pending queue:', e?.message || e);
    }
  }

  broadcastCatalogUpdated();
  return res;
});

ipcMain.handle('update-po-status', async (_, { id, status, approvedBy, rejectionReason }: any = {}) => {
  let query = 'UPDATE purchase_orders SET status = ?, synced = 0'
  const params: any[] = [status]
  if (approvedBy !== undefined) {
    query += ', approved_by = ?'
    params.push(approvedBy)
  }
  if (rejectionReason !== undefined) {
    query += ', rejection_reason = ?'
    params.push(rejectionReason)
  }
  query += ' WHERE id = ?'
  params.push(id)
  const res = db.prepare(query).run(...params)

  try {
    const isOnline = await checkRemoteConnection(2000);
    if (isOnline) {
      const pool = getRemotePool();
      const poRow: any = db.prepare('SELECT * FROM purchase_orders WHERE id = ?').get(id);
      const poRemoteId = poRow?.remote_id || `PO-${id}`;
      await pool.query(
        'UPDATE novafreshmart_purchase_orders SET status = ?, approved_by = ?, updated_at = NOW() WHERE id = ?',
        [status, approvedBy || null, poRemoteId]
      );
      await pool.query("INSERT INTO novafreshmart_settings (key_name, value_text, updated_at) VALUES ('catalog_last_updated', NOW(), NOW()) ON DUPLICATE KEY UPDATE value_text = NOW(), updated_at = NOW()").catch(() => {});
      db.prepare('UPDATE purchase_orders SET synced = 1 WHERE id = ?').run(id);
    }
  } catch (e: any) {
    console.warn('[update-po-status] Remote push error:', e.message);
  }

  broadcastCatalogUpdated();
  setTimeout(() => runFullSync(db), 100);
  return res;
})

  ipcMain.handle('get-po-items', async (_, poId) => {
    try {
      const isOnline = await checkRemoteConnection(1500);
      if (isOnline) {
        const pool = getRemotePool();
        const remoteId = String(poId).startsWith('PO-') ? String(poId) : `PO-${poId}`;
        const [remoteItems]: any = await pool.query(`
          SELECT poi.*, p.name, p.unit, p.is_scale_item, p.item_code, p.barcode, p.price, p.wholesale_price
          FROM novafreshmart_purchase_order_items poi
          LEFT JOIN novafreshmart_products p ON p.id = poi.product_id
          WHERE poi.po_id = ? OR poi.po_id = ?
        `, [remoteId, String(poId)]);
        if (Array.isArray(remoteItems) && remoteItems.length > 0) {
          return remoteItems.map((poi: any) => ({
            ...poi,
            qty_ordered: Number(poi.qty_ordered || 0),
            unit_cost: Number(poi.unit_cost || 0),
            price: Number(poi.price || 0),
            wholesale_price: Number(poi.wholesale_price || 0)
          }));
        }
      }
    } catch (err: any) {
      console.warn('[get-po-items] Remote fallback to local:', err.message);
    }
    return db.prepare(`
      SELECT p.name, p.unit, p.is_scale_item, p.item_code, p.barcode, p.price, p.wholesale_price, poi.* 
      FROM purchase_order_items poi 
      LEFT JOIN products p ON p.id = poi.product_id 
      WHERE poi.po_id = ?
    `).all(poId);
  })

  ipcMain.handle('get-inventory-ledger', async (_, productId) => {
    try {
      const isOnline = await checkRemoteConnection(3000);
      if (isOnline) {
        const pool = getRemotePool();
        let sql = `
          SELECT il.*, COALESCE(p.name, il.product_id) as product_name
          FROM novafreshmart_inventory_ledger il
          LEFT JOIN novafreshmart_products p ON p.id = il.product_id OR (p.barcode = il.product_id AND p.barcode != '')
        `;
        const params: any[] = [];
        if (productId) {
          sql += ' WHERE il.product_id = ? OR (p.id = ?)';
          params.push(String(productId), String(productId));
        }
        sql += ' ORDER BY il.id DESC LIMIT 150';
        const [rows]: any = await pool.query(sql, params);
        if (Array.isArray(rows) && rows.length > 0) {
          // Cache rows into local SQLite inventory_ledger table for instant local availability
          try {
            const insLedger = db.prepare(`
              INSERT OR IGNORE INTO inventory_ledger 
                (product_id, transaction_type, reference_id, qty_change, balance_after, unit_cost, notes, created_by, created_at, synced, remote_id)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
            `);
            const findProd = db.prepare('SELECT id FROM products WHERE id = ? OR barcode = ? LIMIT 1');
            db.transaction(() => {
              for (const r of rows) {
                const prod = findProd.get(Number(r.product_id) || 0, String(r.product_id));
                const localProdId = prod ? prod.id : (Number(r.product_id) || r.product_id);
                const refId = r.reference_id ? (Number(String(r.reference_id).replace(/[^0-9]/g, '')) || null) : null;
                const createdAtStr = r.created_at ? String(r.created_at).replace('T', ' ').slice(0, 19) : getSriLankaNowString();
                insLedger.run(
                  localProdId,
                  r.transaction_type,
                  refId,
                  Number(r.qty_change || 0),
                  Number(r.balance_after || 0),
                  r.unit_cost != null ? Number(r.unit_cost) : null,
                  r.notes || null,
                  r.created_by || 'System',
                  createdAtStr,
                  String(r.id)
                );
              }
            })();
          } catch (_) {}

          return rows.map((r: any) => ({
            id: r.id,
            product_id: r.product_id,
            product_name: r.product_name || `Product #${r.product_id}`,
            transaction_type: r.transaction_type,
            reference_id: r.reference_id,
            qty_change: Number(r.qty_change || 0),
            balance_after: Number(r.balance_after || 0),
            unit_cost: r.unit_cost != null ? Number(r.unit_cost) : null,
            notes: r.notes,
            created_by: r.created_by,
            created_at: r.created_at
          }));
        }
      }
    } catch (err: any) {
      console.warn('[get-inventory-ledger] Remote fetch fallback to local:', err.message);
    }

    if (productId) {
      return db.prepare('SELECT il.*, COALESCE(p.name, il.product_id) as product_name FROM inventory_ledger il LEFT JOIN products p ON p.id = il.product_id WHERE il.product_id = ? ORDER BY il.created_at DESC').all(productId);
    }
    return db.prepare('SELECT il.*, COALESCE(p.name, il.product_id) as product_name FROM inventory_ledger il LEFT JOIN products p ON p.id = il.product_id ORDER BY il.created_at DESC LIMIT 150').all();
  })

  ipcMain.handle('get-inventory-movements', async (_, { startDate, endDate, productId }: any = {}) => {
    try {
      const isOnline = await checkRemoteConnection(1500);
      if (isOnline) {
        const pool = getRemotePool();
        let query = `
          SELECT il.*, p.name as product_name, p.barcode, p.stock as current_stock, p.unit, p.cost_price, p.price, c.name as category_name
          FROM novafreshmart_inventory_ledger il
          LEFT JOIN novafreshmart_products p ON p.id = il.product_id OR (p.barcode = il.product_id AND p.barcode != '')
          LEFT JOIN novafreshmart_categories c ON p.category_id = c.id
        `;
        const params: any[] = [];
        const conditions: string[] = [];
        if (productId) {
          conditions.push('(il.product_id = ? OR p.id = ?)');
          params.push(String(productId), String(productId));
        }
        if (startDate && endDate) {
          conditions.push('il.created_at >= ? AND il.created_at <= ?');
          params.push(startDate, endDate);
        }
        if (conditions.length > 0) {
          query += ' WHERE ' + conditions.join(' AND ');
        }
        query += ' ORDER BY il.id DESC LIMIT 500';
        const [rows]: any = await pool.query(query, params);
        if (Array.isArray(rows) && rows.length > 0) {
          return rows.map((r: any) => ({
            id: r.id,
            product_id: r.product_id,
            product_name: r.product_name || `Product #${r.product_id}`,
            barcode: r.barcode || '',
            current_stock: Number(r.current_stock || 0),
            unit: r.unit || 'pc',
            cost_price: Number(r.cost_price || 0),
            price: Number(r.price || 0),
            category_name: r.category_name || 'General',
            transaction_type: r.transaction_type,
            reference_id: r.reference_id,
            qty_change: Number(r.qty_change || 0),
            balance_after: Number(r.balance_after || 0),
            unit_cost: r.unit_cost != null ? Number(r.unit_cost) : null,
            notes: r.notes,
            created_by: r.created_by,
            created_at: r.created_at
          }));
        }
      }
    } catch (e: any) {
      console.warn('[get-inventory-movements] Remote fetch error, fallback to local:', e.message);
    }

    let query = `
      SELECT il.*, p.name as product_name, p.barcode, p.item_code, p.stock as current_stock, p.unit, p.cost_price, p.price, c.name as category_name
      FROM inventory_ledger il
      LEFT JOIN products p ON p.id = il.product_id
      LEFT JOIN categories c ON p.category_id = c.id
    `;
    const params: any[] = [];
    const conditions: string[] = [];

    if (productId) {
      conditions.push('il.product_id = ?');
      params.push(productId);
    }
    if (startDate && endDate) {
      const sIso = String(startDate);
      const eIso = String(endDate);
      const sSpace = sIso.replace('T', ' ').replace(/\..+$/, '');
      const eSpace = eIso.replace('T', ' ').replace(/\..+$/, '');
      conditions.push('((il.created_at >= ? AND il.created_at <= ?) OR (il.created_at >= ? AND il.created_at <= ?))');
      params.push(sIso, eIso, sSpace, eSpace);
    }

    if (conditions.length > 0) {
      query += ' WHERE ' + conditions.join(' AND ');
    }
    query += ' ORDER BY il.created_at DESC';

    return db.prepare(query).all(...params);
  })

  ipcMain.handle('delete-ledger', async (_, id) => {
    db.prepare('DELETE FROM inventory_ledger WHERE id = ?').run(id);
    try {
      const pool = getRemotePool();
      await pool.query('DELETE FROM novafreshmart_inventory_ledger WHERE id = ?', [String(id)]);
      await pool.query('INSERT INTO novafreshmart_deleted_records (table_name, record_id) VALUES (?, ?)', ['inventory_ledger', String(id)]);
    } catch (e) {}
    return { success: true };
  })

  ipcMain.handle('adjust-stock', async (_, { productId, type, qty, reason, user }) => {
    let finalStock = 0;
    const res = db.transaction(() => {
      const product = db.prepare('SELECT stock FROM products WHERE id = ?').get(productId) as any;
      if (!product) throw new Error('Product not found');
      
      finalStock = Number(product.stock || 0) + Number(qty || 0);
      db.prepare('UPDATE products SET stock = ?, synced = 0 WHERE id = ?').run(finalStock, productId);
      
      const nowSriLanka = getSriLankaNowString();
      db.prepare('INSERT INTO inventory_ledger (product_id, transaction_type, qty_change, balance_after, notes, created_by, created_at, synced) VALUES (?, ?, ?, ?, ?, ?, ?, 0)').run(productId, type, qty, finalStock, reason, user, nowSriLanka);
      return { success: true, newStock: finalStock };
    })();

    try {
      const isOnline = await checkRemoteConnection(2000);
      if (isOnline) {
        const pool = getRemotePool();
        const nowSriLanka = getSriLankaNowString();
        await pool.query('UPDATE novafreshmart_products SET stock = ?, updated_at = NOW() WHERE id = ?', [finalStock, String(productId)]);
        await pool.query(`
          INSERT INTO novafreshmart_inventory_ledger 
            (product_id, transaction_type, reference_id, qty_change, balance_after, unit_cost, notes, created_by, created_at)
          VALUES (?, ?, NULL, ?, ?, NULL, ?, ?, ?)
        `, [String(productId), type, qty, finalStock, reason || null, user || 'System', nowSriLanka]).catch(() => {});
        try {
          db.prepare("UPDATE inventory_ledger SET synced = 1 WHERE product_id = ? AND notes = ?").run(productId, reason);
        } catch (_) {}
        await pool.query("INSERT INTO novafreshmart_settings (key_name, value_text, updated_at) VALUES ('catalog_last_updated', NOW(), NOW()) ON DUPLICATE KEY UPDATE value_text = NOW(), updated_at = NOW()").catch(() => {});
        db.prepare('UPDATE products SET synced = 1 WHERE id = ?').run(productId);
      }
    } catch (e: any) {
      console.warn('[adjust-stock] Remote stock push error:', e.message);
    }

    broadcastCatalogUpdated();
    setTimeout(() => runFullSync(db), 100);
    return res;
  })

  
  ipcMain.handle('get-reorder-suggestions', () => {
    // Basic logic: find products where stock <= low_stock_alert
    const products = db.prepare('SELECT p.*, s.name as supplier_name FROM products p LEFT JOIN suppliers s ON p.supplier_id = s.id WHERE p.stock <= p.low_stock_alert AND p.has_variants = 0').all();
    const variants = db.prepare('SELECT v.*, p.name as product_name, p.low_stock_alert, s.name as supplier_name, p.supplier_id FROM product_variants v JOIN products p ON v.product_id = p.id LEFT JOIN suppliers s ON p.supplier_id = s.id WHERE v.stock <= p.low_stock_alert').all();
    return { products, variants };
  })

  ipcMain.handle('get-pos', async () => {
    try {
      const isOnline = await checkRemoteConnection(1500);
      if (isOnline) {
        const pool = getRemotePool();
        const [remotePOs]: any = await pool.query(`
          SELECT po.*, s.name as supplier_name,
                 COALESCE(NULLIF(po.total_amount, 0), (SELECT MAX(g.total_cost) FROM novafreshmart_grn g WHERE g.po_id = po.id), 0) as resolved_total
          FROM novafreshmart_purchase_orders po
          LEFT JOIN novafreshmart_suppliers s ON s.id = po.supplier_id
          ORDER BY po.created_at DESC LIMIT 100
        `);
        if (Array.isArray(remotePOs) && remotePOs.length > 0) {
          return remotePOs.map((po: any) => ({
            ...po,
            id: normalizePrefixedId(po.id, 'PO-'),
            supplier_id: po.supplier_id ? normalizePrefixedId(po.supplier_id, 'SUP-') : null,
            remote_id: String(po.id),
            total_cost: Number(po.resolved_total || po.total_cost || po.total_amount || 0),
            total_amount: Number(po.resolved_total || po.total_amount || po.total_cost || 0)
          }));
        }
      }
    } catch (err: any) {
      console.warn('[get-pos] Remote fallback to local:', err.message);
    }

    return db.prepare('SELECT po.*, s.name as supplier_name FROM purchase_orders po LEFT JOIN suppliers s ON po.supplier_id = s.id ORDER BY po.id DESC').all();
  })

ipcMain.handle('delete-po', async (_, id) => {
  const po = db.prepare('SELECT remote_id FROM purchase_orders WHERE id = ?').get(id) as any;
  db.transaction(() => {
    db.prepare('DELETE FROM purchase_order_items WHERE po_id = ?').run(id);
    db.prepare('DELETE FROM purchase_orders WHERE id = ?').run(id);
  })();
  const remoteId = po?.remote_id || `PO-${id}`;
  try {
    const pool = getRemotePool();
    await pool.query('DELETE FROM novafreshmart_purchase_order_items WHERE po_id = ?', [remoteId]);
    await pool.query('DELETE FROM novafreshmart_purchase_orders WHERE id = ?', [remoteId]);
    await pool.query('INSERT INTO novafreshmart_deleted_records (table_name, record_id) VALUES (?, ?)', ['purchase_orders', remoteId]);
  } catch (e) {}
  return { success: true };
})

ipcMain.handle('get-grns', async () => {
  try {
    const isOnline = await checkRemoteConnection(1500);
    if (isOnline) {
      const pool = getRemotePool();
      const [remoteGRNs]: any = await pool.query(`
        SELECT g.*, COALESCE(g.total_cost, 0) as display_total, s.name as supplier_name
        FROM novafreshmart_grn g
        LEFT JOIN novafreshmart_suppliers s ON s.id = g.supplier_id
        ORDER BY g.received_at DESC LIMIT 100
      `);
      if (Array.isArray(remoteGRNs) && remoteGRNs.length > 0) {
        return remoteGRNs.map((g: any) => ({
          ...g,
          id: normalizePrefixedId(g.id, 'GRN-'),
          po_id: g.po_id ? normalizePrefixedId(g.po_id, 'PO-') : null,
          supplier_id: g.supplier_id ? normalizePrefixedId(g.supplier_id, 'SUP-') : null,
          remote_id: String(g.id),
          total_cost: Number(g.total_cost || 0),
          total_amount: Number(g.total_cost || 0),
          display_total: Number(g.display_total || g.total_cost || 0),
          received_date: g.received_at,
          created_at: g.received_at
        }));
      }
    }
  } catch (err: any) {
    console.warn('[get-grns] Remote fallback to local:', err.message);
  }

  try {
    return db.prepare('SELECT g.*, COALESCE(NULLIF(g.total_amount, 0), g.total_cost, 0) as display_total, s.name as supplier_name FROM grn g LEFT JOIN suppliers s ON g.supplier_id = s.id ORDER BY g.id DESC').all();
  } catch(e) {
    return db.prepare('SELECT g.*, 0 as display_total FROM grn g ORDER BY g.id DESC').all();
  }
})

ipcMain.handle('delete-grn', async (_, id) => {
  const grn = db.prepare('SELECT remote_id FROM grn WHERE id = ?').get(id) as any;
  db.transaction(() => {
    db.prepare('DELETE FROM grn_items WHERE grn_id = ?').run(id);
    db.prepare('DELETE FROM grn WHERE id = ?').run(id);
  })();
  const remoteId = grn?.remote_id || `GRN-${id}`;
  try {
    const pool = getRemotePool();
    await pool.query('DELETE FROM novafreshmart_grn_items WHERE grn_id = ?', [remoteId]);
    await pool.query('DELETE FROM novafreshmart_grn WHERE id = ?', [remoteId]);
    await pool.query('INSERT INTO novafreshmart_deleted_records (table_name, record_id) VALUES (?, ?)', ['grn', remoteId]);
  } catch (e) {}
  return { success: true };
})

ipcMain.handle('create-po', async (_, data) => {
  const res = db.transaction(() => {
    const initialStatus = data.status || 'DRAFT';
    const stmt = db.prepare('INSERT INTO purchase_orders (supplier_id, expected_delivery_date, created_by, approved_by, status, synced) VALUES (?, ?, ?, ?, ?, 0)')
    const poRes = stmt.run(data.supplier_id, data.expected_delivery_date, data.created_by, data.approved_by || null, initialStatus)
    const poId = poRes.lastInsertRowid
    
    if (data.items && data.items.length > 0) {
      const itemStmt = db.prepare('INSERT INTO purchase_order_items (po_id, product_id, qty_ordered, unit_cost, synced) VALUES (?, ?, ?, ?, 0)')
      for (const item of data.items) {
        itemStmt.run(poId, item.product_id, item.qty_ordered, item.unit_cost)
      }
    }
    return { id: poId }
  })()

  try {
    const isOnline = await checkRemoteConnection(2000);
    if (isOnline && res?.id) {
      const pool = getRemotePool();
      const poRemoteId = `PO-${res.id}`;
      await pool.query(`
        INSERT INTO novafreshmart_purchase_orders (
          id, supplier_id, status, total_amount, expected_delivery_date, created_by, approved_by, supplier_invoice_no, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NOW(), NOW())
        ON DUPLICATE KEY UPDATE status = VALUES(status), total_amount = VALUES(total_amount), updated_at = NOW()
      `, [
        poRemoteId,
        data.supplier_id ? `SUP-${data.supplier_id}` : null,
        data.status || 'DRAFT',
        Number(data.total_amount || 0),
        data.expected_delivery_date || null,
        data.created_by || 'Admin',
        data.approved_by || null,
        data.supplier_invoice_no || null
      ]);

      if (data.items && data.items.length > 0) {
        await pool.query('DELETE FROM novafreshmart_purchase_order_items WHERE po_id = ?', [poRemoteId]);
        for (const item of data.items) {
          await pool.query(`
            INSERT INTO novafreshmart_purchase_order_items (po_id, product_id, qty_ordered, unit_cost)
            VALUES (?, ?, ?, ?)
          `, [poRemoteId, String(item.product_id), Number(item.qty_ordered || 0), Number(item.unit_cost || 0)]);
        }
      }
      db.prepare('UPDATE purchase_orders SET synced = 1, remote_id = ? WHERE id = ?').run(poRemoteId, res.id);
      db.prepare('UPDATE purchase_order_items SET synced = 1 WHERE po_id = ?').run(res.id);
      await pool.query("INSERT INTO novafreshmart_settings (key_name, value_text, updated_at) VALUES ('catalog_last_updated', NOW(), NOW()) ON DUPLICATE KEY UPDATE value_text = NOW(), updated_at = NOW()").catch(() => {});
    }
  } catch (e: any) {
    console.warn('[create-po] Remote push error:', e.message);
  }

  broadcastCatalogUpdated();
  setTimeout(() => runFullSync(db), 100);
  return res;
})

ipcMain.handle('get-grn-items', async (_, grnId) => {
  try {
    const isOnline = await checkRemoteConnection(1500);
    if (isOnline) {
      const pool = getRemotePool();
      const remoteId = String(grnId).startsWith('GRN-') ? String(grnId) : `GRN-${grnId}`;
      const [remoteItems]: any = await pool.query(`
        SELECT gi.*, p.name as product_name, p.unit, p.is_scale_item, p.barcode, p.price as sale_price
        FROM novafreshmart_grn_items gi
        LEFT JOIN novafreshmart_products p ON p.id = gi.product_id
        WHERE gi.grn_id = ? OR gi.grn_id = ?
      `, [remoteId, String(grnId)]);
      if (Array.isArray(remoteItems) && remoteItems.length > 0) {
        return remoteItems.map((gi: any) => ({
          ...gi,
          qty_received: Number(gi.qty_received || 0),
          free_qty: Number(gi.free_qty || 0),
          unit_cost: Number(gi.unit_cost || 0),
          effective_cost: Number(gi.effective_cost || gi.unit_cost || 0),
          new_sale_price: Number(gi.new_sale_price || 0),
          new_wholesale_price: Number(gi.new_wholesale_price || 0)
        }));
      }

      // If novafreshmart_grn_items is empty, try items_json from novafreshmart_grn
      const [grnRows]: any = await pool.query('SELECT items_json FROM novafreshmart_grn WHERE id = ? OR id = ?', [remoteId, String(grnId)]);
      if (grnRows && grnRows[0] && grnRows[0].items_json) {
        try {
          const parsed = JSON.parse(grnRows[0].items_json);
          if (Array.isArray(parsed) && parsed.length > 0) {
            return parsed.map((it: any) => ({
              product_id: it.productId || it.product_id,
              product_name: it.productName || it.name || `Product #${it.productId || it.product_id}`,
              qty_received: Number(it.qtyReceived || it.qty_received || 0),
              free_qty: Number(it.freeQty || it.free_qty || 0),
              unit_cost: Number(it.unitCost || it.unit_cost || 0),
              effective_cost: Number(it.effectiveCost || it.effective_cost || it.unitCost || 0),
              new_sale_price: Number(it.newSalePrice || it.new_sale_price || 0),
              new_wholesale_price: Number(it.newWholesalePrice || it.new_wholesale_price || 0)
            }));
          }
        } catch (_) {}
      }
    }
  } catch (e: any) {
    console.warn('[get-grn-items] Remote fallback to local:', e.message);
  }

  try {
    let items = db.prepare(`
      SELECT gi.*, p.name as product_name, p.unit, p.is_scale_item, p.barcode, p.item_code
      FROM grn_items gi
      LEFT JOIN products p ON gi.product_id = p.id
      WHERE gi.grn_id = ?
    `).all(grnId);

    // Fallback: If grn_items is empty but grn has po_id, load from PO items
    if (items.length === 0) {
      const grn: any = db.prepare('SELECT po_id FROM grn WHERE id = ?').get(grnId);
      if (grn && grn.po_id) {
        items = db.prepare(`
          SELECT poi.product_id, poi.qty_ordered as qty_received, 0 as free_qty, poi.unit_cost, poi.unit_cost as effective_cost, 0 as new_sale_price, 0 as new_wholesale_price,
                 p.name as product_name, p.unit, p.is_scale_item, p.barcode, p.item_code
          FROM purchase_order_items poi
          LEFT JOIN products p ON poi.product_id = p.id
          WHERE poi.po_id = ?
        `).all(grn.po_id);
      }
    }
    return items;
  } catch (e) {
    return [];
  }
})

function recordGrnBatchForItem(params: {
  productId: number;
  variantId?: number | null;
  totalQty: number;
  costToApply: number;
  newSalePrice: number;
  newWholesalePrice: number;
  expiryDate?: string | null;
  batchNo?: string | null;
  supplierId?: number | null;
  grnId: number;
  termId: string;
  nowSriLanka: string;
}): number[] {
  const createdBatchIds: number[] = [];
  if (params.variantId || params.totalQty <= 0) return createdBatchIds;

  const oldProd: any = db.prepare('SELECT * FROM products WHERE id = ?').get(params.productId);
  if (!oldProd) return createdBatchIds;

  const existingBatches: any[] = db.prepare('SELECT * FROM product_batches WHERE product_id = ?').all(params.productId);
  const activeBatchSum = existingBatches
    .filter((b: any) => Number(b.stock || 0) > 0)
    .reduce((sum: number, b: any) => sum + Number(b.stock || 0), 0);
  const unbatchedStock = Math.max(0, Number(oldProd.stock || 0) - activeBatchSum);

  const finalSalePrice = params.newSalePrice > 0 ? params.newSalePrice : Number(oldProd.price || 0);
  const finalWsPrice = params.newWholesalePrice > 0 ? params.newWholesalePrice : Number(oldProd.wholesale_price || 0);
  const expStr = params.expiryDate ? String(params.expiryDate).trim() : '';
  const oldExpStr = oldProd.expiry_date ? String(oldProd.expiry_date).trim() : '';
  const batchNoClean = params.batchNo ? String(params.batchNo).trim() : '';

  const priceOrExpDiffers =
    Math.abs(finalSalePrice - Number(oldProd.price || 0)) > 0.01 ||
    Math.abs(params.costToApply - Number(oldProd.cost_price || 0)) > 0.01 ||
    Math.abs(finalWsPrice - Number(oldProd.wholesale_price || 0)) > 0.01 ||
    (expStr !== '' && expStr !== oldExpStr);

  if (existingBatches.length > 0 || priceOrExpDiffers || expStr !== '' || batchNoClean !== '') {
    // Preserve remaining rack stock as an explicit OLD-STOCK batch so old price/expiry stays billable
    if (unbatchedStock > 0.0001) {
      const oldRemoteId = `BATCH-${params.termId}-${params.productId}-OLD-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
      const oldIns = db.prepare(`
        INSERT INTO product_batches (product_id, variant_id, batch_no, expiry_date, stock, cost_price, price, wholesale_price, supplier_id, grn_id, created_at, synced, remote_id)
        VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, NULL, ?, 0, ?)
      `).run(
        params.productId,
        'OLD-STOCK',
        oldExpStr,
        unbatchedStock,
        Number(oldProd.cost_price || 0),
        Number(oldProd.price || 0),
        Number(oldProd.wholesale_price || 0),
        oldProd.supplier_id || null,
        params.nowSriLanka,
        oldRemoteId
      );
      createdBatchIds.push(Number(oldIns.lastInsertRowid));
    }

    const newBatchCode = batchNoClean || `B-${params.nowSriLanka.slice(0, 10).replace(/-/g, '')}-G${params.grnId}`;
    const newRemoteId = `BATCH-${params.termId}-${params.productId}-G${params.grnId}-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const newIns = db.prepare(`
      INSERT INTO product_batches (product_id, variant_id, batch_no, expiry_date, stock, cost_price, price, wholesale_price, supplier_id, grn_id, created_at, synced, remote_id)
      VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
    `).run(
      params.productId,
      newBatchCode,
      expStr,
      params.totalQty,
      params.costToApply,
      finalSalePrice,
      finalWsPrice,
      params.supplierId || null,
      params.grnId,
      params.nowSriLanka,
      newRemoteId
    );
    createdBatchIds.push(Number(newIns.lastInsertRowid));
  }

  return createdBatchIds;
}

ipcMain.handle('process-grn', async (_, { poId, supplierId, totalCost, items, invoiceNo, receivedBy, approvedBy, status }: any = {}) => {
  const isApproved = status !== 'PENDING_APPROVAL';
  const grnStatus = isApproved ? 'APPROVED' : 'PENDING_APPROVAL';
  const resolvedSupplierId = resolveLocalSupplierId(supplierId);
  const config = getTerminalConfig(db);
  const termId = config.current_terminal_id || 'TERM-01';
  const createdBatchIds: number[] = [];

  const grnId = db.transaction(() => {
    // 1. Create local GRN cache
    const nowGrnLocal = getSriLankaNowString();
    const grnRes = db.prepare(`
      INSERT INTO grn (po_id, supplier_id, supplier_invoice_no, total_cost, total_amount, received_by, approved_by, status, received_at, items_json, synced) 
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
    `).run(
      poId || null, 
      resolvedSupplierId || null, 
      invoiceNo || null, 
      totalCost, 
      totalCost, 
      receivedBy || 'Staff', 
      isApproved ? (approvedBy || 'Admin') : null, 
      grnStatus,
      nowGrnLocal,
      JSON.stringify(items || [])
    )
    const newGrnId = Number(grnRes.lastInsertRowid);

    // 2. Insert items and update products if approved
    const updateProduct = db.prepare(`
      UPDATE products SET 
        stock = stock + @totalQty, 
        cost_price = CASE WHEN @unitCost > 0 THEN @unitCost ELSE cost_price END, 
        price = CASE WHEN @newSalePrice > 0 THEN @newSalePrice ELSE price END,
        wholesale_price = CASE WHEN @newWholesalePrice > 0 THEN @newWholesalePrice ELSE wholesale_price END,
        synced = 0
      WHERE id = @productId
    `)
    const updateVariant = db.prepare(`
      UPDATE product_variants SET 
        stock = stock + @totalQty, 
        cost_price = CASE WHEN @unitCost > 0 THEN @unitCost ELSE cost_price END, 
        price = CASE WHEN @newSalePrice > 0 THEN @newSalePrice ELSE price END 
      WHERE id = @variantId
    `)

    const nowSriLanka = getSriLankaNowString();
    for (const item of items) {
      const qtyReceived = Number(item.qtyReceived) || 0
      const freeQty = Number(item.freeQty) || 0
      const totalQty = qtyReceived + freeQty
      const rawCost = Number(item.unitCost) || 0
      const effectiveCost = totalQty > 0 && qtyReceived > 0 
        ? Number(((qtyReceived * rawCost) / totalQty).toFixed(2)) 
        : rawCost
      const costToApply = effectiveCost > 0 ? effectiveCost : rawCost
      const newWholesalePrice = Number(item.newWholesalePrice) || 0

      try {
        db.prepare(`
          INSERT INTO grn_items (grn_id, product_id, variant_id, qty_received, free_qty, unit_cost, effective_cost, new_sale_price, new_wholesale_price, expiry_date, batch_no, synced)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
        `).run(
          newGrnId, item.productId, item.variantId || null, qtyReceived, freeQty, rawCost, effectiveCost, item.newSalePrice, newWholesalePrice, item.expiryDate || null, item.batchNo || null
        )
      } catch(e: any) {
        console.error('Failed to insert grn_item:', e?.message || e);
      }
      
      // Increment local inventory if approved
      if (isApproved) {
        if (item.variantId) {
          updateVariant.run({
              totalQty,
              unitCost: costToApply,
              newSalePrice: Number(item.newSalePrice) || 0,
              variantId: item.variantId
          })
          if (item.expiryDate) {
            try { db.prepare('UPDATE product_variants SET expiry_date = ? WHERE id = ?').run(item.expiryDate, item.variantId) } catch(e){}
          }
          try {
            db.prepare('UPDATE products SET stock = stock + ?, synced = 0 WHERE id = ?').run(totalQty, item.productId);
          } catch(e) {}
        } else {
          // Record batch BEFORE incrementing products.stock so existing rack stock is preserved accurately
          const newBIds = recordGrnBatchForItem({
            productId: Number(item.productId),
            variantId: null,
            totalQty,
            costToApply,
            newSalePrice: Number(item.newSalePrice) || 0,
            newWholesalePrice,
            expiryDate: item.expiryDate || null,
            batchNo: item.batchNo || null,
            supplierId: resolvedSupplierId,
            grnId: newGrnId,
            termId,
            nowSriLanka
          });
          createdBatchIds.push(...newBIds);

          updateProduct.run({
              totalQty,
              unitCost: costToApply,
              newSalePrice: Number(item.newSalePrice) || 0,
              newWholesalePrice,
              productId: item.productId
          })
          const earliestExp = getEarliestActiveBatchExpiry(Number(item.productId)) || item.expiryDate || null;
          if (earliestExp) {
            try { db.prepare('UPDATE products SET expiry_date = ? WHERE id = ?').run(earliestExp, item.productId) } catch(e){}
          }
        }

        const afterStock = db.prepare('SELECT stock FROM products WHERE id = ?').get(item.productId) as any
        db.prepare('INSERT INTO inventory_ledger (product_id, transaction_type, reference_id, qty_change, balance_after, unit_cost, notes, created_by, created_at, synced) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)').run(
          item.productId,
          'GRN',
          poId || newGrnId,
          totalQty,
          afterStock?.stock || 0,
          costToApply,
          'GRN received for PO-' + String(poId || 0).padStart(4, '0') + (freeQty > 0 ? ` (+${freeQty} Free Bonus)` : ''),
          approvedBy || 'Admin Manager',
          nowSriLanka
        )
      }
    }

    // 3. Update local PO status if poId exists
    if (poId) {
      const targetPoStatus = isApproved ? 'RECEIVED' : 'PENDING_APPROVAL';
      db.prepare('UPDATE purchase_orders SET status = ?, total_amount = ?, total_cost = ?, synced = 0 WHERE id = ?').run(targetPoStatus, totalCost, totalCost, poId)
    }

    if (isApproved && resolvedSupplierId) {
      recalculateSupplierBalance(resolvedSupplierId);
    }

    return newGrnId
  })()

  broadcastCatalogUpdated();

  // Real-time direct push to online MariaDB in the background so GRN UI never freezes
  const grnRemoteId = `GRN-${grnId}`;
  void (async () => {
    try {
      const isOnline = await checkRemoteConnection(3000);
      if (isOnline && grnId) {
        const pool = getRemotePool();
        const grnReceivedAtStr = getSriLankaNowString();
        // 1. Push GRN header directly to MariaDB
        await pool.query(`
          INSERT INTO novafreshmart_grn (id, po_id, supplier_id, total_cost, received_at, status, approved_by, supplier_invoice_no, received_by, items_json)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON DUPLICATE KEY UPDATE
            po_id = VALUES(po_id),
            supplier_id = VALUES(supplier_id),
            total_cost = VALUES(total_cost),
            status = VALUES(status),
            approved_by = VALUES(approved_by),
            supplier_invoice_no = VALUES(supplier_invoice_no),
            received_by = VALUES(received_by),
            items_json = VALUES(items_json)
        `, [
          grnRemoteId,
          poId ? `PO-${poId}` : null,
          resolvedSupplierId ? `SUP-${resolvedSupplierId}` : null,
          Number(totalCost || 0),
          grnReceivedAtStr,
          grnStatus,
          isApproved ? (approvedBy || 'Admin') : null,
          invoiceNo || null,
          receivedBy || 'Staff',
          JSON.stringify(items || [])
        ]);

        // 2. Push grn items concurrently in chunks of 10
        await pool.query('DELETE FROM novafreshmart_grn_items WHERE grn_id = ?', [grnRemoteId]).catch(() => {});
        const grnItemsArr = items || [];
        const CHUNK = 10;
        for (let i = 0; i < grnItemsArr.length; i += CHUNK) {
          await Promise.all(grnItemsArr.slice(i, i + CHUNK).map(async (item: any) => {
            const qtyReceived = Number(item.qtyReceived) || 0;
            const freeQty = Number(item.freeQty) || 0;
            const totalQty = qtyReceived + freeQty;
            const rawCost = Number(item.unitCost) || 0;
            const effectiveCost = totalQty > 0 && qtyReceived > 0 
              ? Number(((qtyReceived * rawCost) / totalQty).toFixed(2)) 
              : rawCost;
            const costToApply = effectiveCost > 0 ? effectiveCost : rawCost;
            const newSalePrice = Number(item.newSalePrice) || 0;
            const newWholesalePrice = Number(item.newWholesalePrice) || 0;

            await pool.query(`
              INSERT INTO novafreshmart_grn_items (grn_id, product_id, variant_id, qty_received, free_qty, unit_cost, effective_cost, new_sale_price, new_wholesale_price, expiry_date, batch_no)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `, [
              grnRemoteId,
              String(item.productId),
              item.variantId ? String(item.variantId) : null,
              qtyReceived,
              freeQty,
              rawCost,
              costToApply,
              newSalePrice,
              newWholesalePrice,
              item.expiryDate || null,
              item.batchNo || null
            ]).catch(() => {});

            if (isApproved) {
              const prod: any = db.prepare('SELECT * FROM products WHERE id = ?').get(item.productId);
              const currentStock = prod ? Number(prod.stock || 0) : 0;
              await pool.query(`
                UPDATE novafreshmart_products 
                SET stock = ?, 
                    cost_price = CASE WHEN ? > 0 THEN ? ELSE cost_price END,
                    price = CASE WHEN ? > 0 THEN ? ELSE price END,
                    wholesale_price = CASE WHEN ? > 0 THEN ? ELSE wholesale_price END,
                    expiry_date = COALESCE(?, expiry_date),
                    updated_at = NOW()
                WHERE id = ? OR (barcode = ? AND barcode IS NOT NULL AND barcode != '')
              `, [
                currentStock,
                costToApply, costToApply,
                newSalePrice, newSalePrice,
                newWholesalePrice, newWholesalePrice,
                prod?.expiry_date || null,
                String(item.productId),
                prod?.barcode || ''
              ]).catch(() => {});

              const nowSriLanka = getSriLankaNowString();
              await pool.query(`
                INSERT INTO novafreshmart_inventory_ledger 
                  (product_id, transaction_type, reference_id, qty_change, balance_after, unit_cost, notes, created_by, created_at)
                VALUES (?, 'GRN', ?, ?, ?, ?, ?, ?, ?)
              `, [
                String(item.productId),
                grnRemoteId,
                totalQty,
                currentStock,
                costToApply,
                'GRN received for PO-' + String(poId || 0).padStart(4, '0') + (freeQty > 0 ? ` (+${freeQty} Free Bonus)` : ''),
                approvedBy || 'Admin Manager',
                nowSriLanka
              ]).catch(() => {});
              try {
                db.prepare('UPDATE inventory_ledger SET synced = 1 WHERE reference_id = ? AND product_id = ?').run(poId || grnId, item.productId);
              } catch (_) {}

              try { db.prepare('UPDATE products SET synced = 1 WHERE id = ?').run(item.productId); } catch(_) {}
            }
          }));
        }

        // Push created batches concurrently in chunks of 10
        for (let i = 0; i < createdBatchIds.length; i += CHUNK) {
          await Promise.all(createdBatchIds.slice(i, i + CHUNK).map(bid => pushBatchRowToRemote(bid).catch(() => {})));
        }

        // 3. Update PO on MariaDB if linked
        if (poId) {
          const targetPoStatus = isApproved ? 'RECEIVED' : 'PENDING_APPROVAL';
          const poRemoteId = `PO-${poId}`;
          await pool.query(`
            UPDATE novafreshmart_purchase_orders 
            SET status = ?, total_amount = ?, updated_at = NOW() 
            WHERE id = ?
          `, [targetPoStatus, Number(totalCost || 0), poRemoteId]).catch(() => {});
          try { db.prepare('UPDATE purchase_orders SET synced = 1 WHERE id = ?').run(poId); } catch(_) {}
        }

        // 4. Mark local GRN as synced
        try {
          db.prepare('UPDATE grn SET synced = 1, remote_id = ? WHERE id = ?').run(grnRemoteId, grnId);
          db.prepare('UPDATE grn_items SET synced = 1 WHERE grn_id = ?').run(grnId);
        } catch (_) {}

        // 5. Notify all other devices by bumping catalog_last_updated
        await pool.query("INSERT INTO novafreshmart_settings (key_name, value_text, updated_at) VALUES ('catalog_last_updated', NOW(), NOW()) ON DUPLICATE KEY UPDATE value_text = NOW(), updated_at = NOW()").catch(() => {});
        console.log(`[process-grn] Realtime synced GRN #${grnId} (${grnRemoteId}) to MariaDB`);
      }
    } catch (e: any) {
      console.warn('[process-grn] Remote push warning (queued for offline sync):', e.message);
    } finally {
      setTimeout(() => runFullSync(db), 100);
    }
  })();

  return grnId;
})

ipcMain.handle('approve-grn', async (_, { grnId, approvedBy }: any = {}) => {
  try {
    let itemsToSync: any[] = [];
    const createdBatchIds: number[] = [];
    const config = getTerminalConfig(db);
    const termId = config.current_terminal_id || 'TERM-01';

    const result = db.transaction(() => {
      const grn: any = db.prepare('SELECT * FROM grn WHERE id = ?').get(grnId);
      if (!grn) throw new Error(`GRN record #${grnId} not found`);
      if (grn.status === 'APPROVED') return { success: true, message: 'Already approved' };

      let items: any[] = db.prepare('SELECT * FROM grn_items WHERE grn_id = ?').all(grnId);

      // Auto-recovery if grn_items was empty
      if (items.length === 0 && grn.po_id) {
        const poItems: any[] = db.prepare('SELECT * FROM purchase_order_items WHERE po_id = ?').all(grn.po_id);
        for (const pi of poItems) {
          const piQty = Number(pi.qty_ordered) || 0;
          const piCost = Number(pi.unit_cost) || 0;
          db.prepare(`
            INSERT INTO grn_items (grn_id, product_id, variant_id, qty_received, free_qty, unit_cost, effective_cost, new_sale_price, new_wholesale_price, synced)
            VALUES (?, ?, ?, ?, 0, ?, ?, 0, 0, 0)
          `).run(grnId, pi.product_id, pi.variant_id || null, piQty, piCost, piCost);
        }
        items = db.prepare('SELECT * FROM grn_items WHERE grn_id = ?').all(grnId);
      }

      itemsToSync = items;
      const nowSriLanka = getSriLankaNowString();

      for (const item of items) {
        const qtyReceived = Number(item.qty_received) || 0;
        const freeQty = Number(item.free_qty) || 0;
        const totalQty = qtyReceived + freeQty;
        const rawCost = Number(item.unit_cost) || 0;
        const effectiveCost = (totalQty > 0 && qtyReceived > 0)
          ? Number(((qtyReceived * rawCost) / totalQty).toFixed(2))
          : (Number(item.effective_cost) || rawCost);
        const costToApply = effectiveCost > 0 ? effectiveCost : rawCost;
        const salePrice = Number(item.new_sale_price) || 0;
        const wsPrice = Number(item.new_wholesale_price) || 0;

        if (item.variant_id) {
          db.prepare(`
            UPDATE product_variants SET
              stock = stock + ?,
              cost_price = CASE WHEN ? > 0 THEN ? ELSE cost_price END,
              price = CASE WHEN ? > 0 THEN ? ELSE price END
            WHERE id = ?
          `).run(totalQty, costToApply, costToApply, salePrice, salePrice, item.variant_id);
          try {
            db.prepare('UPDATE products SET stock = stock + ?, synced = 0 WHERE id = ?').run(totalQty, item.product_id);
          } catch(e) {}
        } else {
          const newBIds = recordGrnBatchForItem({
            productId: Number(item.product_id),
            variantId: null,
            totalQty,
            costToApply,
            newSalePrice: salePrice,
            newWholesalePrice: wsPrice,
            expiryDate: item.expiry_date || null,
            batchNo: item.batch_no || null,
            supplierId: grn.supplier_id || null,
            grnId: Number(grnId),
            termId,
            nowSriLanka
          });
          createdBatchIds.push(...newBIds);

          db.prepare(`
            UPDATE products SET
              stock = stock + ?,
              cost_price = CASE WHEN ? > 0 THEN ? ELSE cost_price END,
              price = CASE WHEN ? > 0 THEN ? ELSE price END,
              wholesale_price = CASE WHEN ? > 0 THEN ? ELSE wholesale_price END,
              synced = 0
            WHERE id = ?
          `).run(totalQty, costToApply, costToApply, salePrice, salePrice, wsPrice, wsPrice, item.product_id);
          const earliestExp = getEarliestActiveBatchExpiry(Number(item.product_id)) || item.expiry_date || null;
          if (earliestExp) {
            try { db.prepare('UPDATE products SET expiry_date = ? WHERE id = ?').run(earliestExp, item.product_id); } catch (_) {}
          }
        }

        const afterStock: any = db.prepare('SELECT stock FROM products WHERE id = ?').get(item.product_id);
        db.prepare('INSERT INTO inventory_ledger (product_id, transaction_type, reference_id, qty_change, balance_after, unit_cost, notes, created_by, created_at, synced) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)').run(
          item.product_id, 'GRN', grn.po_id || grnId, totalQty, afterStock?.stock || 0, costToApply, `GRN-${grnId} Approved by ${approvedBy || 'Admin'}${freeQty > 0 ? ` (+${freeQty} Free Bonus)` : ''}`, approvedBy || 'Admin', nowSriLanka
        );
      }

      db.prepare('UPDATE grn SET status = "APPROVED", approved_by = ?, synced = 0 WHERE id = ?').run(approvedBy || 'Admin', grnId);
      if (grn.po_id) {
        db.prepare('UPDATE purchase_orders SET status = "RECEIVED", synced = 0 WHERE id = ?').run(grn.po_id);
      }
      if (grn.supplier_id) {
        recalculateSupplierBalance(Number(grn.supplier_id));
      }
      return { success: true };
    })();

    broadcastCatalogUpdated();

    // Push approved GRN stock/batches/ledger to remote MariaDB in the background so UI never freezes
    void (async () => {
      try {
        const isOnline = await checkRemoteConnection(3000);
        if (isOnline) {
          const pool = getRemotePool();
          const grnRow: any = db.prepare('SELECT * FROM grn WHERE id = ?').get(grnId);
          const grnRemoteId = grnRow?.remote_id || `GRN-${grnId}`;
          const CHUNK = 10;

          for (let i = 0; i < itemsToSync.length; i += CHUNK) {
            await Promise.all(itemsToSync.slice(i, i + CHUNK).map(async (item: any) => {
              const prod: any = db.prepare('SELECT * FROM products WHERE id = ?').get(item.product_id);
              if (!prod) return;
              await pool.query(
                `UPDATE novafreshmart_products 
                 SET stock=?, cost_price=CASE WHEN ?>0 THEN ? ELSE cost_price END, price=CASE WHEN ?>0 THEN ? ELSE price END, wholesale_price=CASE WHEN ?>0 THEN ? ELSE wholesale_price END, expiry_date=COALESCE(?, expiry_date), updated_at=NOW() 
                 WHERE id=? OR (barcode=? AND barcode IS NOT NULL AND barcode!='')`,
                [prod.stock, prod.cost_price || 0, prod.cost_price || 0, prod.price || 0, prod.price || 0, prod.wholesale_price || 0, prod.wholesale_price || 0, prod.expiry_date || null, String(prod.id), prod.barcode || '']
              ).catch(() => {});
              db.prepare('UPDATE products SET synced = 1 WHERE id = ?').run(item.product_id);

              const totalQty = (Number(item.qty_received) || 0) + (Number(item.free_qty) || 0);
              const cost = Number(item.effective_cost || item.unit_cost || 0);
              const nowSriLanka = getSriLankaNowString();
              await pool.query(`
                INSERT INTO novafreshmart_inventory_ledger 
                  (product_id, transaction_type, reference_id, qty_change, balance_after, unit_cost, notes, created_by, created_at)
                VALUES (?, 'GRN', ?, ?, ?, ?, ?, ?, ?)
              `, [
                String(item.product_id),
                grnRemoteId,
                totalQty,
                Number(prod.stock || 0),
                cost,
                `GRN-${grnId} Approved by ${approvedBy || 'Admin'}${item.free_qty > 0 ? ` (+${item.free_qty} Free Bonus)` : ''}`,
                approvedBy || 'Admin',
                nowSriLanka
              ]).catch((e: any) => console.warn('[approve-grn] ledger insert error:', e.message));
              try {
                db.prepare('UPDATE inventory_ledger SET synced = 1 WHERE reference_id = ? AND product_id = ?').run(grnRow?.po_id || grnId, item.product_id);
              } catch (_) {}
            }));
          }

          for (let i = 0; i < createdBatchIds.length; i += CHUNK) {
            await Promise.all(createdBatchIds.slice(i, i + CHUNK).map(bid => pushBatchRowToRemote(bid).catch(() => {})));
          }

          if (grnRow) {
            await pool.query(
              `INSERT INTO novafreshmart_grn (id, po_id, supplier_id, total_cost, received_at, status, approved_by, supplier_invoice_no, received_by, items_json)
               VALUES (?, ?, ?, ?, ?, 'APPROVED', ?, ?, ?, ?)
               ON DUPLICATE KEY UPDATE status = 'APPROVED', approved_by = VALUES(approved_by), total_cost = VALUES(total_cost)`,
              [
                grnRemoteId,
                grnRow.po_id ? `PO-${grnRow.po_id}` : null,
                grnRow.supplier_id ? `SUP-${grnRow.supplier_id}` : null,
                Number(grnRow.total_cost || grnRow.total_amount || 0),
                grnRow.received_at || new Date().toISOString().slice(0, 19).replace('T', ' '),
                approvedBy || 'Admin',
                grnRow.supplier_invoice_no || null,
                grnRow.received_by || null,
                grnRow.items_json || null
              ]
            ).catch(() => {});
            db.prepare('UPDATE grn SET synced = 1, remote_id = ? WHERE id = ?').run(grnRemoteId, grnId);
          }

          if (grnRow?.po_id) {
            await pool.query('UPDATE novafreshmart_purchase_orders SET status = "RECEIVED", updated_at = NOW() WHERE id = ?', [`PO-${grnRow.po_id}`]).catch(() => {});
            db.prepare('UPDATE purchase_orders SET synced = 1 WHERE id = ?').run(grnRow.po_id);
          }

          await pool.query("INSERT INTO novafreshmart_settings (key_name, value_text, updated_at) VALUES ('catalog_last_updated', NOW(), NOW()) ON DUPLICATE KEY UPDATE value_text = NOW(), updated_at = NOW()").catch(() => {});
          console.log(`[approve-grn] Realtime pushed GRN #${grnId} and updated stock/ledger to MariaDB`);
        }
      } catch (e: any) {
        console.warn('[approve-grn] Remote push warning (queued for offline sync):', e.message);
      } finally {
        setTimeout(() => runFullSync(db), 100);
      }
    })();

    return result;
  } catch (err: any) {
    console.error('Error in approve-grn:', err);
    return { success: false, error: err?.message || String(err) };
  }
})

ipcMain.handle('reject-grn', async (_, { grnId, rejectionReason, rejectedBy }: any = {}) => {
  db.prepare('UPDATE grn SET status = "REJECTED", rejection_reason = ?, synced = 0 WHERE id = ?').run(rejectionReason || 'Rejected by Admin', grnId);
  try {
    const isOnline = await checkRemoteConnection(2000);
    if (isOnline) {
      const pool = getRemotePool();
      const grnRow: any = db.prepare('SELECT remote_id FROM grn WHERE id = ?').get(grnId);
      const grnRemoteId = grnRow?.remote_id || `GRN-${grnId}`;
      await pool.query('UPDATE novafreshmart_grn SET status = "REJECTED" WHERE id = ?', [grnRemoteId]);
      await pool.query("INSERT INTO novafreshmart_settings (key_name, value_text, updated_at) VALUES ('catalog_last_updated', NOW(), NOW()) ON DUPLICATE KEY UPDATE value_text = NOW(), updated_at = NOW()").catch(() => {});
      db.prepare('UPDATE grn SET synced = 1 WHERE id = ?').run(grnId);
    }
  } catch (e: any) {
    console.warn('[reject-grn] Remote push error:', e.message);
  }
  broadcastCatalogUpdated();
  setTimeout(() => runFullSync(db), 100);
  return { success: true };
})


  ipcMain.handle('get-promotions-advanced', (_, showAll: boolean = false) => {
    try {
      const query = showAll
        ? "SELECT * FROM promotions WHERE UPPER(COALESCE(status, 'ACTIVE')) != 'DELETED' ORDER BY id DESC"
        : "SELECT * FROM promotions WHERE UPPER(COALESCE(status, 'ACTIVE')) = 'ACTIVE' ORDER BY id DESC";
      const promos = db.prepare(query).all()
      let items: any[] = [];
      try {
        items = db.prepare("SELECT pi.*, COALESCE(p.name, 'Product #' || pi.product_id) as product_name, p.barcode FROM promotion_items pi LEFT JOIN products p ON p.id = pi.product_id").all()
      } catch (err) {
        try {
          items = db.prepare('SELECT * FROM promotion_items').all();
        } catch {
          items = [];
        }
      }
      
      return promos.map((p: any) => ({
        ...p,
        items: items.filter((i: any) => i.promotion_id === p.id)
      }))
    } catch (err) {
      console.error('get-promotions-advanced failed:', err);
      return [];
    }
  })

  ipcMain.handle('add-promotion-advanced', async (_, { name, start_date, end_date, discount_type, discount_value, items }) => {
    try {
      const cleanName = (name || '').trim();
      const cleanType = discount_type === 'FLAT' ? 'FLAT' : 'PERCENT';
      const cleanVal = Number(discount_value) || 0;
      const sDate = start_date || '';
      const eDate = end_date || '';

      const promoId = db.transaction(() => {
        let info;
        try {
          info = db.prepare("INSERT INTO promotions (name, start_date, end_date, discount_type, discount_value, status, type, value, synced) VALUES (?, ?, ?, ?, ?, 'ACTIVE', 'LEGACY', 0, 0)").run(cleanName, sDate, eDate, cleanType, cleanVal);
        } catch {
          info = db.prepare("INSERT INTO promotions (name, start_date, end_date, discount_type, discount_value, status, synced) VALUES (?, ?, ?, ?, ?, 'ACTIVE', 0)").run(cleanName, sDate, eDate, cleanType, cleanVal);
        }
        const pId = Number(info.lastInsertRowid);
        
        if (Array.isArray(items) && items.length > 0) {
          for (const item of items) {
            const pIdNum = Number(item.product_id);
            if (!pIdNum) continue;
            let bc = item.barcode || '';
            try {
              const prod: any = db.prepare('SELECT barcode FROM products WHERE id = ?').get(pIdNum);
              if (prod?.barcode) bc = prod.barcode;
            } catch {}
            try {
              db.prepare('INSERT INTO promotion_items (promotion_id, product_id, barcode, required_qty) VALUES (?, ?, ?, ?)').run(pId, pIdNum, bc, Number(item.required_qty) || 1);
            } catch {
              db.prepare('INSERT INTO promotion_items (promotion_id, product_id, required_qty) VALUES (?, ?, ?)').run(pId, pIdNum, Number(item.required_qty) || 1);
            }
          }
        }
        return pId;
      })();

      // Instantly push new promotion to remote cloud so all cashier terminals receive it
      pushUnsyncedData(db).catch(err => console.warn('[Promotion] Background push failed:', err));
      return { success: true, id: promoId };
    } catch (err: any) {
      console.error('[Promotion] Failed to add promotion:', err);
      return { success: false, error: err?.message || String(err) };
    }
  })

  ipcMain.handle('update-promotion-advanced', async (_, { id, name, start_date, end_date, discount_type, discount_value, items }) => {
    try {
      const cleanName = (name || '').trim();
      const cleanType = discount_type === 'FLAT' ? 'FLAT' : 'PERCENT';
      const cleanVal = Number(discount_value) || 0;
      const sDate = start_date || '';
      const eDate = end_date || '';

      db.transaction(() => {
        db.prepare("UPDATE promotions SET name=?, start_date=?, end_date=?, discount_type=?, discount_value=?, status='ACTIVE', synced=0 WHERE id=?").run(cleanName, sDate, eDate, cleanType, cleanVal, id);
        
        db.prepare('DELETE FROM promotion_items WHERE promotion_id = ?').run(id);
        if (Array.isArray(items) && items.length > 0) {
          for (const item of items) {
            const pIdNum = Number(item.product_id);
            if (!pIdNum) continue;
            let bc = item.barcode || '';
            try {
              const prod: any = db.prepare('SELECT barcode FROM products WHERE id = ?').get(pIdNum);
              if (prod?.barcode) bc = prod.barcode;
            } catch {}
            try {
              db.prepare('INSERT INTO promotion_items (promotion_id, product_id, barcode, required_qty) VALUES (?, ?, ?, ?)').run(id, pIdNum, bc, Number(item.required_qty) || 1);
            } catch {
              db.prepare('INSERT INTO promotion_items (promotion_id, product_id, required_qty) VALUES (?, ?, ?)').run(id, pIdNum, Number(item.required_qty) || 1);
            }
          }
        }
      })();

      pushUnsyncedData(db).catch(err => console.warn('[Promotion] Background push failed:', err));
      return { success: true, id };
    } catch (err: any) {
      console.error('[Promotion] Failed to update promotion:', err);
      return { success: false, error: err?.message || String(err) };
    }
  })

  ipcMain.handle('delete-promotion', async (_, id) => {
    const promo: any = db.prepare('SELECT remote_id FROM promotions WHERE id = ?').get(id);
    if (promo?.remote_id) {
      try {
        const isOnline = await checkRemoteConnection();
        if (isOnline) {
          const pool = getRemotePool();
          await pool.query('DELETE FROM novafreshmart_promotion_items WHERE promotion_id = ?', [promo.remote_id]);
          await pool.query("UPDATE novafreshmart_promotions SET status = 'DELETED' WHERE id = ?", [promo.remote_id]);
        }
      } catch (e) {
        console.warn('Failed to delete remote promotion:', e);
      }
    }

    return db.transaction(() => {
      db.prepare('DELETE FROM promotion_items WHERE promotion_id = ?').run(id)
      db.prepare('DELETE FROM promotions WHERE id = ?').run(id)
    })()
  })

  ipcMain.handle('update-promotion-status', async (_, { id, status }: any) => {
    const res = db.prepare('UPDATE promotions SET status = ?, synced = 0 WHERE id = ?').run(status, id);
    pushUnsyncedData(db).catch(err => console.warn('[Promotion] Status push failed:', err));
    return res;
  })

  ipcMain.handle('get-promotions', () => {
    try {
      return db.prepare("SELECT * FROM promotions WHERE status = 'ACTIVE' OR status IS NULL").all()
    } catch {
      return db.prepare('SELECT * FROM promotions').all()
    }
  })

ipcMain.handle('add-promotion', (_, promo) => {
  const stmt = db.prepare('INSERT INTO promotions (name, type, value) VALUES (@name, @type, @value)')
  return stmt.run(promo)
})

  
  ipcMain.handle('add-session-transaction', async (_, { session_id, type, amount, notes, terminal_id, shift_id }: any) => {
    try {
      const numAmount = Number(amount) || 0;
      const cleanType = String(type || 'CASH_IN').toUpperCase();

      // Find the session to know its shift_id and terminal_id
      const sess: any = db.prepare('SELECT id, branch_id, terminal_id, remote_id FROM sessions WHERE id = ? OR remote_id = ?').get(session_id, session_id);
      const resolvedSessionId = sess ? sess.id : session_id;
      const branchRow: any = db.prepare("SELECT value FROM settings WHERE key = 'branch_id'").get();
      const termRow: any = db.prepare("SELECT value FROM settings WHERE key = 'terminal_id'").get();
      const branch = sess?.branch_id || branchRow?.value || 'BR-MAIN';
      const term = terminal_id || sess?.terminal_id || termRow?.value || 'TERM-01';
      const resolvedShiftId = shift_id || sess?.remote_id || `SH-${branch}-${term}-${resolvedSessionId}`;

      const txRemoteId = `STX-${term}-${Date.now()}-${Math.floor(Math.random() * 1000)}`;

      const res = db.prepare(`
        INSERT INTO session_transactions (session_id, shift_id, terminal_id, type, amount, notes, synced, remote_id)
        VALUES (?, ?, ?, ?, ?, ?, 0, ?)
      `).run(resolvedSessionId, resolvedShiftId, term, cleanType, numAmount, notes || null, txRemoteId);

      // Update cumulative cash_in and cash_out on local session
      if (sess) {
        const stats: any = db.prepare(`
          SELECT
            COALESCE(SUM(CASE WHEN type = 'CASH_IN' THEN amount ELSE 0 END), 0) as cash_in,
            COALESCE(SUM(CASE WHEN type = 'CASH_OUT' OR type = 'EXPENSE' THEN amount ELSE 0 END), 0) as cash_out
          FROM session_transactions
          WHERE session_id = ? OR shift_id = ?
        `).get(sess.id, resolvedShiftId);

        const cashInVal = Number(stats?.cash_in || 0);
        const cashOutVal = Number(stats?.cash_out || 0);
        db.prepare(`
          UPDATE sessions
          SET cash_in = ?, cash_out = ?,
              expected_cash = COALESCE(opening_cash, 0) + COALESCE(cash_sales, 0) + ? - ?,
              synced = 0
          WHERE id = ?
        `).run(cashInVal, cashOutVal, cashInVal, cashOutVal, sess.id);
      }

      // Try immediate cloud push if online
      try {
        const isOnline = await checkRemoteConnection(1500);
        if (isOnline) {
          const pool = getRemotePool();
          await pool.query(`
            INSERT INTO novafreshmart_session_transactions (id, shift_id, session_id, terminal_id, type, amount, notes)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            ON DUPLICATE KEY UPDATE type = VALUES(type), amount = VALUES(amount), notes = VALUES(notes)
          `, [txRemoteId, resolvedShiftId, resolvedSessionId, term, cleanType, numAmount, notes || null]);

          // Recalculate and update remote shift cash_in/cash_out
          const [sumRows]: any = await pool.query(`
            SELECT
              COALESCE(SUM(CASE WHEN type = 'CASH_IN' THEN amount ELSE 0 END), 0) as cash_in,
              COALESCE(SUM(CASE WHEN type = 'CASH_OUT' OR type = 'EXPENSE' THEN amount ELSE 0 END), 0) as cash_out
            FROM novafreshmart_session_transactions
            WHERE shift_id = ?
          `, [resolvedShiftId]);
          if (Array.isArray(sumRows) && sumRows.length > 0) {
            await pool.query(`
              UPDATE novafreshmart_terminal_shifts
              SET cash_in = ?, cash_out = ?,
                  expected_cash = opening_cash + cash_sales + ? - ?
              WHERE id = ?
            `, [Number(sumRows[0].cash_in), Number(sumRows[0].cash_out), Number(sumRows[0].cash_in), Number(sumRows[0].cash_out), resolvedShiftId]);
          }

          db.prepare('UPDATE session_transactions SET synced = 1 WHERE id = ?').run(res.lastInsertRowid);
        }
      } catch (e: any) {
        console.warn('[add-session-transaction] Remote push deferred to syncService:', e.message);
      }

      // Broadcast update to all open windows
      BrowserWindow.getAllWindows().forEach(win => {
        if (!win.isDestroyed()) win.webContents.send('sync-data-updated');
      });

      return res;
    } catch (err: any) {
      console.error('[add-session-transaction] Error:', err);
      throw err;
    }
  })

  // Helper: sync updated supplier balance to MariaDB
  const syncSupplierBalanceToRemote = async (localSupplierId: number, balance: number) => {
    try {
      const isOnline = await checkRemoteConnection(1200);
      if (!isOnline) return;
      const supp: any = db.prepare('SELECT id, remote_id FROM suppliers WHERE id = ?').get(localSupplierId);
      if (!supp) return;
      const remoteSupId = supp.remote_id || `SUP-${supp.id}`;
      const pool = getRemotePool();
      await pool.query('UPDATE novafreshmart_suppliers SET current_balance = ? WHERE id = ?', [balance, remoteSupId]);
      db.prepare('UPDATE suppliers SET synced = 1 WHERE id = ?').run(localSupplierId);
    } catch (_) {}
  };

  // Helper: pull latest supplier payments from remote MariaDB when online
  const pullRemoteSupplierPayments = async (resolvedSuppId: number | null) => {
    try {
      const isOnline = await checkRemoteConnection(1500);
      if (!isOnline) return;
      const pool = getRemotePool();
      const remoteFilterId = resolvedSuppId ? (db.prepare('SELECT remote_id FROM suppliers WHERE id = ?').get(resolvedSuppId) as any)?.remote_id || `SUP-${resolvedSuppId}` : null;
      const [remotePays]: any = remoteFilterId
        ? await pool.query('SELECT * FROM novafreshmart_supplier_payments WHERE supplier_id = ? OR supplier_id = ? ORDER BY created_at DESC LIMIT 250', [remoteFilterId, String(resolvedSuppId)])
        : await pool.query('SELECT * FROM novafreshmart_supplier_payments ORDER BY created_at DESC LIMIT 250');
      if (Array.isArray(remotePays) && remotePays.length > 0) {
        const findPay = db.prepare('SELECT id, synced FROM supplier_payments WHERE remote_id = ? LIMIT 1');
        const insPay = db.prepare(`
          INSERT INTO supplier_payments (supplier_id, grn_id, method, amount, reference_no, cheque_date, notes, status, created_by, created_at, synced, remote_id)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
        `);
        const updPay = db.prepare(`
          UPDATE supplier_payments SET supplier_id = ?, method = ?, amount = ?, reference_no = ?, cheque_date = ?, notes = ?, status = ?, synced = 1
          WHERE id = ? AND (synced = 1 OR synced IS NULL)
        `);
        db.transaction(() => {
          for (const sp of remotePays) {
            const locSup = resolvedSuppId || resolveLocalSupplierId(sp.supplier_id);
            if (!locSup) continue;
            const grnNum = sp.grn_id ? (normalizePrefixedId(sp.grn_id, 'GRN-') || null) : null;
            const createdAtStr = sp.created_at ? String(sp.created_at).replace('T', ' ').slice(0, 19) : getSriLankaNowString();
            const existing: any = findPay.get(sp.id);
            if (existing) {
              if (existing.synced !== 0) {
                updPay.run(locSup, sp.method || 'CASH', Number(sp.amount || 0), sp.reference_no || null, sp.cheque_date || null, sp.notes || null, sp.status || 'CLEARED', existing.id);
              }
            } else {
              insPay.run(locSup, grnNum, sp.method || 'CASH', Number(sp.amount || 0), sp.reference_no || null, sp.cheque_date || null, sp.notes || null, sp.status || 'CLEARED', sp.created_by || 'Admin', createdAtStr, sp.id);
            }
          }
        })();
      }
    } catch (_) {}
  };

  ipcMain.handle('get-supplier-payments', async (_, supplier_id) => {
    const resolvedSuppId = supplier_id ? resolveLocalSupplierId(supplier_id) : null;
    await pullRemoteSupplierPayments(resolvedSuppId);

    if (resolvedSuppId) {
      return db.prepare(`
        SELECT sp.*, s.name as supplier_name
        FROM supplier_payments sp
        LEFT JOIN suppliers s ON sp.supplier_id = s.id
        WHERE sp.supplier_id = ?
        ORDER BY sp.created_at DESC, sp.id DESC
      `).all(resolvedSuppId);
    }
    return db.prepare(`
      SELECT sp.*, s.name as supplier_name
      FROM supplier_payments sp
      LEFT JOIN suppliers s ON sp.supplier_id = s.id
      ORDER BY sp.created_at DESC, sp.id DESC
    `).all();
  })

  ipcMain.handle('add-supplier-payment', async (_, { supplier_id, method, amount, reference_no, cheque_date, grn_id, notes, created_by }) => {
    const resolvedSuppId = resolveLocalSupplierId(supplier_id);
    if (!resolvedSuppId) throw new Error('Invalid supplier');
    const numAmount = Number(amount || 0);
    if (!Number.isFinite(numAmount) || numAmount <= 0) throw new Error('Payment amount must be greater than zero');

    const cleanMethod = String(method || 'CASH').toUpperCase();
    const status = cleanMethod === 'CHEQUE' ? 'PENDING' : 'CLEARED';
    const nowSriLanka = getSriLankaNowString();
    const termRow: any = db.prepare("SELECT value FROM settings WHERE key = 'terminal_id'").get();
    const terminalId = termRow?.value || 'TERM-01';
    const grnNum = grn_id ? normalizePrefixedId(grn_id, 'GRN-') : null;

    const info = db.prepare(`
      INSERT INTO supplier_payments (supplier_id, grn_id, method, amount, reference_no, cheque_date, notes, status, created_by, created_at, synced)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
    `).run(
      resolvedSuppId,
      grnNum,
      cleanMethod,
      numAmount,
      reference_no || null,
      cheque_date || null,
      notes || null,
      status,
      created_by || 'Admin',
      nowSriLanka
    );

    const newPayId = Number(info.lastInsertRowid);
    const payRemoteId = `SPAY-${terminalId}-${newPayId}`;
    db.prepare('UPDATE supplier_payments SET remote_id = ? WHERE id = ?').run(payRemoteId, newPayId);

    const updatedBalance = recalculateSupplierBalance(resolvedSuppId);

    try {
      const isOnline = await checkRemoteConnection(1500);
      if (isOnline) {
        const supp: any = db.prepare('SELECT remote_id FROM suppliers WHERE id = ?').get(resolvedSuppId);
        const suppRemoteId = supp?.remote_id || `SUP-${resolvedSuppId}`;
        const pool = getRemotePool();
        await pool.query(`
          INSERT INTO novafreshmart_supplier_payments (
            id, supplier_id, grn_id, method, amount, reference_no, cheque_date, notes, status, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())
          ON DUPLICATE KEY UPDATE
            status = VALUES(status),
            amount = VALUES(amount),
            reference_no = VALUES(reference_no),
            cheque_date = VALUES(cheque_date),
            notes = VALUES(notes),
            updated_at = NOW()
        `, [
          payRemoteId,
          suppRemoteId,
          grnNum ? `GRN-${grnNum}` : null,
          cleanMethod,
          numAmount,
          reference_no || null,
          cheque_date || null,
          notes || null,
          status,
          created_by || 'Admin',
          nowSriLanka
        ]);
        await pool.query('UPDATE novafreshmart_suppliers SET current_balance = ? WHERE id = ?', [updatedBalance, suppRemoteId]);
        db.prepare('UPDATE supplier_payments SET synced = 1 WHERE id = ?').run(newPayId);
        db.prepare('UPDATE suppliers SET synced = 1 WHERE id = ?').run(resolvedSuppId);
      }
    } catch (e: any) {
      console.warn('[add-supplier-payment] Remote sync deferred:', e.message);
    }

    BrowserWindow.getAllWindows().forEach(win => {
      if (!win.isDestroyed()) win.webContents.send('sync-data-updated');
    });

    return { success: true, id: newPayId, remote_id: payRemoteId, current_balance: updatedBalance };
  })

  ipcMain.handle('update-cheque-status', async (_, { payment_id, status }) => {
    const cleanStatus = String(status || 'CLEARED').toUpperCase();
    const existing: any = db.prepare('SELECT * FROM supplier_payments WHERE id = ? OR remote_id = ?').get(payment_id, payment_id);
    if (!existing) return { success: false, error: 'Payment not found' };

    db.prepare('UPDATE supplier_payments SET status = ?, synced = 0 WHERE id = ?').run(cleanStatus, existing.id);
    const updatedBalance = recalculateSupplierBalance(Number(existing.supplier_id));

    try {
      const isOnline = await checkRemoteConnection(1500);
      if (isOnline) {
        const pool = getRemotePool();
        const remoteId = existing.remote_id;
        if (remoteId) {
          await pool.query('UPDATE novafreshmart_supplier_payments SET status = ?, updated_at = NOW() WHERE id = ?', [cleanStatus, remoteId]);
          db.prepare('UPDATE supplier_payments SET synced = 1 WHERE id = ?').run(existing.id);
        }
        await syncSupplierBalanceToRemote(Number(existing.supplier_id), updatedBalance);
      }
    } catch (e: any) {
      console.warn('[update-cheque-status] Remote sync deferred:', e.message);
    }

    BrowserWindow.getAllWindows().forEach(win => {
      if (!win.isDestroyed()) win.webContents.send('sync-data-updated');
    });

    return { success: true, current_balance: updatedBalance };
  })

  ipcMain.handle('delete-supplier-payment', async (_, paymentId) => {
    const existing: any = db.prepare('SELECT * FROM supplier_payments WHERE id = ? OR remote_id = ?').get(paymentId, paymentId);
    if (!existing) return { success: true };

    db.prepare('DELETE FROM supplier_payments WHERE id = ?').run(existing.id);
    const updatedBalance = recalculateSupplierBalance(Number(existing.supplier_id));

    try {
      const isOnline = await checkRemoteConnection(1500);
      if (isOnline) {
        const pool = getRemotePool();
        const remoteId = existing.remote_id || String(existing.id);
        await pool.query('DELETE FROM novafreshmart_supplier_payments WHERE id = ?', [remoteId]);
        await pool.query('INSERT INTO novafreshmart_deleted_records (table_name, record_id) VALUES (?, ?)', ['supplier_payments', remoteId]).catch(() => {});
        await syncSupplierBalanceToRemote(Number(existing.supplier_id), updatedBalance);
      }
    } catch (e: any) {
      console.warn('[delete-supplier-payment] Remote sync deferred:', e.message);
    }

    BrowserWindow.getAllWindows().forEach(win => {
      if (!win.isDestroyed()) win.webContents.send('sync-data-updated');
    });

    return { success: true, current_balance: updatedBalance };
  })

  ipcMain.handle('get-supplier-ledger', async (_, supplier_id) => {
    const resolvedSuppId = resolveLocalSupplierId(supplier_id);
    if (!resolvedSuppId) return [];

    // Pull latest supplier payments from remote when online so ledger is up to date across terminals
    await pullRemoteSupplierPayments(resolvedSuppId);

    recalculateSupplierBalance(resolvedSuppId);

    const pos = db.prepare(`
      SELECT po.id, po.created_at as date, 'PURCHASE_ORDER' as type,
             CASE
               WHEN COALESCE(NULLIF(po.total_amount, 0), po.total_cost, 0) > 0 THEN COALESCE(NULLIF(po.total_amount, 0), po.total_cost, 0)
               ELSE COALESCE((SELECT SUM(COALESCE(NULLIF(g.total_amount, 0), g.total_cost, 0)) FROM grn g WHERE g.po_id = po.id AND g.status = 'APPROVED'), 0)
             END as amount,
             po.status, po.supplier_invoice_no as ref, NULL as cheque_date, NULL as notes
      FROM purchase_orders po
      WHERE po.supplier_id = ? AND po.status NOT IN ('DRAFT', 'REJECTED', 'CANCELLED')
    `).all(resolvedSuppId);

    const directGrns = db.prepare(`
      SELECT g.id, COALESCE(g.received_date, g.received_at, g.created_at) as date, 'DIRECT_GRN' as type,
             COALESCE(NULLIF(g.total_amount, 0), g.total_cost, 0) as amount,
             g.status, COALESCE(g.supplier_invoice_no, g.grn_number, g.grn_no, 'GRN-' || g.id) as ref,
             NULL as cheque_date, g.notes
      FROM grn g
      WHERE g.supplier_id = ? AND (g.po_id IS NULL OR g.po_id = 0) AND g.status = 'APPROVED'
    `).all(resolvedSuppId);

    const payments = db.prepare(`
      SELECT id, created_at as date, 'PAYMENT_' || method as type, amount, status,
             reference_no as ref, cheque_date, notes, method, created_by
      FROM supplier_payments
      WHERE supplier_id = ?
    `).all(resolvedSuppId);

    const ledger = [...pos, ...directGrns, ...payments].sort((a: any, b: any) =>
      new Date(a.date || 0).getTime() - new Date(b.date || 0).getTime()
    );
    return ledger;
  })

  ipcMain.handle('get-session-transactions', async (_, sessionId) => {
    try {
      const isAll = !sessionId || sessionId === 'ALL';
      let txs: any[] = [];

      if (isAll) {
        txs = db.prepare(`
          SELECT st.*, s.username as cashier, s.terminal_id
          FROM session_transactions st
          LEFT JOIN sessions s ON st.session_id = s.id
          ORDER BY st.created_at DESC, st.id DESC LIMIT 300
        `).all();
      } else {
        txs = db.prepare(`
          SELECT st.*, s.username as cashier, s.terminal_id
          FROM session_transactions st
          LEFT JOIN sessions s ON st.session_id = s.id
          WHERE st.session_id = ? OR st.shift_id = ? OR st.session_id = (SELECT id FROM sessions WHERE remote_id = ? LIMIT 1)
          ORDER BY st.created_at DESC, st.id DESC
        `).all(sessionId, sessionId, sessionId);
      }

      // If local has no records or querying all, attempt syncing with remote MariaDB
      try {
        const isOnline = await checkRemoteConnection(1500);
        if (isOnline) {
          const pool = getRemotePool();
          let remoteTxs: any[] = [];

          if (isAll) {
            const [rows]: any = await pool.query(`
              SELECT * FROM novafreshmart_session_transactions
              ORDER BY created_at DESC LIMIT 300
            `);
            remoteTxs = rows || [];
          } else {
            const sess: any = db.prepare('SELECT id, remote_id FROM sessions WHERE id = ? OR remote_id = ?').get(sessionId, sessionId);
            const shiftId = sess?.remote_id || sessionId;
            const [rows]: any = await pool.query(`
              SELECT * FROM novafreshmart_session_transactions
              WHERE shift_id = ? OR shift_id LIKE ? OR session_id = ?
              ORDER BY created_at DESC
            `, [shiftId, `%-${sessionId}`, sessionId]);
            remoteTxs = rows || [];
          }

          if (Array.isArray(remoteTxs) && remoteTxs.length > 0) {
            const insertStmt = db.prepare(`
              INSERT OR REPLACE INTO session_transactions (id, session_id, shift_id, terminal_id, type, amount, notes, created_at, synced, remote_id)
              VALUES (
                COALESCE((SELECT id FROM session_transactions WHERE remote_id = @id), NULL),
                @session_id, @shift_id, @terminal_id, @type, @amount, @notes, @created_at, 1, @id
              )
            `);
            db.transaction(() => {
              for (const r of remoteTxs) {
                insertStmt.run({
                  id: r.id,
                  session_id: r.session_id || (isAll ? null : sessionId),
                  shift_id: r.shift_id,
                  terminal_id: r.terminal_id,
                  type: r.type,
                  amount: Number(r.amount || 0),
                  notes: r.notes || null,
                  created_at: r.created_at ? (typeof r.created_at === 'string' ? r.created_at.replace('T', ' ').slice(0, 19) : getSriLankaNowString(r.created_at)) : getSriLankaNowString()
                });
              }
            })();

            if (isAll) {
              txs = db.prepare(`
                SELECT st.*, s.username as cashier, s.terminal_id
                FROM session_transactions st
                LEFT JOIN sessions s ON st.session_id = s.id
                ORDER BY st.created_at DESC, st.id DESC LIMIT 300
              `).all();
            } else {
              const sess: any = db.prepare('SELECT id, remote_id FROM sessions WHERE id = ? OR remote_id = ?').get(sessionId, sessionId);
              const shiftId = sess?.remote_id || sessionId;
              txs = db.prepare(`
                SELECT st.*, s.username as cashier, s.terminal_id
                FROM session_transactions st
                LEFT JOIN sessions s ON st.session_id = s.id
                WHERE st.session_id = ? OR st.shift_id = ?
                ORDER BY st.created_at DESC, st.id DESC
              `).all(sess?.id || sessionId, shiftId);
            }
          }
        }
      } catch (err: any) {
        console.warn('[get-session-transactions] Remote fetch error:', err.message);
      }

      return txs;
    } catch (err: any) {
      console.error('[get-session-transactions] Error:', err);
      return [];
    }
  });

  ipcMain.handle('delete-session-transaction', async (_, txId) => {
    try {
      const tx: any = db.prepare('SELECT * FROM session_transactions WHERE id = ? OR remote_id = ?').get(txId, txId);
      if (!tx) return { success: true };

      db.prepare('DELETE FROM session_transactions WHERE id = ?').run(tx.id);

      // Recalculate local session cash_in / cash_out
      if (tx.session_id) {
        const stats: any = db.prepare(`
          SELECT
            COALESCE(SUM(CASE WHEN type = 'CASH_IN' THEN amount ELSE 0 END), 0) as cash_in,
            COALESCE(SUM(CASE WHEN type = 'CASH_OUT' OR type = 'EXPENSE' THEN amount ELSE 0 END), 0) as cash_out
          FROM session_transactions
          WHERE session_id = ? OR (shift_id IS NOT NULL AND shift_id = ?)
        `).get(tx.session_id, tx.shift_id);

        const cashInVal = Number(stats?.cash_in || 0);
        const cashOutVal = Number(stats?.cash_out || 0);
        db.prepare(`
          UPDATE sessions
          SET cash_in = ?, cash_out = ?,
              expected_cash = COALESCE(opening_cash, 0) + COALESCE(cash_sales, 0) + ? - ?,
              synced = 0
          WHERE id = ?
        `).run(cashInVal, cashOutVal, cashInVal, cashOutVal, tx.session_id);
      }

      // Remote delete if online
      try {
        const isOnline = await checkRemoteConnection(1500);
        if (isOnline) {
          const pool = getRemotePool();
          const remoteTxId = tx.remote_id || `STX-${tx.terminal_id}-${tx.id}`;
          await pool.query('DELETE FROM novafreshmart_session_transactions WHERE id = ? OR (shift_id = ? AND session_id = ? AND amount = ?)',
            [remoteTxId, tx.shift_id, tx.session_id, tx.amount]
          );
          if (tx.shift_id) {
            const [sumRows]: any = await pool.query(`
              SELECT
                COALESCE(SUM(CASE WHEN type = 'CASH_IN' THEN amount ELSE 0 END), 0) as cash_in,
                COALESCE(SUM(CASE WHEN type = 'CASH_OUT' OR type = 'EXPENSE' THEN amount ELSE 0 END), 0) as cash_out
              FROM novafreshmart_session_transactions
              WHERE shift_id = ?
            `, [tx.shift_id]);
            if (Array.isArray(sumRows) && sumRows.length > 0) {
              await pool.query(`
                UPDATE novafreshmart_terminal_shifts
                SET cash_in = ?, cash_out = ?,
                    expected_cash = opening_cash + cash_sales + ? - ?
                WHERE id = ?
              `, [Number(sumRows[0].cash_in), Number(sumRows[0].cash_out), Number(sumRows[0].cash_in), Number(sumRows[0].cash_out), tx.shift_id]);
            }
          }
        }
      } catch (_) {}

      BrowserWindow.getAllWindows().forEach(win => {
        if (!win.isDestroyed()) win.webContents.send('sync-data-updated');
      });

      return { success: true };
    } catch (err: any) {
      console.error('[delete-session-transaction] Error:', err);
      throw err;
    }
  })

  ipcMain.handle('get-settings', () => {
    try {
      const rows = db.prepare('SELECT * FROM settings').all() as any[];
      const acc: any = {};
      for (const row of rows) {
        try {
          acc[row.key] = JSON.parse(row.value);
        } catch {
          acc[row.key] = row.value;
        }
      }
      if (!acc.storeName) acc.storeName = 'Nova FreshMart';
      if (!acc.phone || acc.phone.trim() === '') acc.phone = '045 2286041';
      if (!acc.tagline || acc.tagline.includes('Baby Street')) acc.tagline = 'Main FreshMart Store';
      return acc;
    } catch (e) {
      console.error('get-settings error:', e);
      return {};
    }
  })

  ipcMain.handle('save-settings', async (_, settings) => {
    const stmt = db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)');
    db.transaction(() => {
      for (const [key, value] of Object.entries(settings)) {
        stmt.run(key, JSON.stringify(value));
      }
    })();

    // Push store-wide settings immediately to remote MariaDB
    const STORE_WIDE_KEYS = [
      'storeName', 'tagline', 'phone', 'taxRate', 'taxInclusive',
      'loyalty_enabled', 'loyalty_points_per_100', 'loyalty_point_value_rs',
      'loyalty_min_redeem_points', 'footerMsg', 'receiptLanguage',
      'invoiceLogo', 'always_prompt_quantity_modal'
    ];

    try {
      const isOnline = await checkRemoteConnection(3000);
      if (isOnline) {
        const pool = getRemotePool();
        for (const key of STORE_WIDE_KEYS) {
          if (settings[key] !== undefined) {
            const valStr = typeof settings[key] === 'string' ? settings[key] : JSON.stringify(settings[key]);
            await pool.query(`
              INSERT INTO novafreshmart_settings (key_name, value_text, updated_at)
              VALUES (?, ?, NOW())
              ON DUPLICATE KEY UPDATE
                value_text = VALUES(value_text),
                updated_at = NOW()
            `, [key, valStr]);
          }
        }
      }
    } catch (err) {
      console.warn('Could not push settings to remote MariaDB:', err);
    }

    return { success: true };
  })

  ipcMain.handle('get-credit-accounts', () => {
    return db.prepare('SELECT ca.*, c.name as customer_name, c.phone FROM credit_accounts ca JOIN customers c ON c.id = ca.customer_id').all()
  })

  ipcMain.handle('create-credit-account', (_, { customer_id, credit_limit }) => {
    try {
      const res = db.prepare('INSERT INTO credit_accounts (customer_id, credit_limit, balance, synced) VALUES (?, ?, 0, 0)').run(customer_id, credit_limit);
      setTimeout(() => runFullSync(db), 100);
      return res;
    } catch (e: any) {
      if (e.message && e.message.includes('UNIQUE')) throw new Error('Customer already has a credit account');
      throw e;
    }
  })

  ipcMain.handle('settle-credit', (_, { account_id, amount, notes }) => {
    const res = db.transaction(() => {
      const acct = db.prepare('SELECT balance FROM credit_accounts WHERE id = ?').get(account_id)
      if (!acct) throw new Error('Account not found')
      
      db.prepare('UPDATE credit_accounts SET balance = MAX(0, balance - ?), synced = 0 WHERE id = ?').run(amount, account_id)
      return db.prepare('INSERT INTO credit_transactions (account_id, type, amount, notes, synced) VALUES (?, ?, ?, ?, 0)').run(account_id, 'SETTLEMENT', amount, notes)
    })()
    setTimeout(() => runFullSync(db), 100);
    return res;
  })

  ipcMain.handle('get-credit-account-details', async (_, { account_id }: { account_id: number }) => {
    const acct: any = db.prepare('SELECT ca.*, c.name as customer_name, c.phone FROM credit_accounts ca JOIN customers c ON c.id = ca.customer_id WHERE ca.id = ?').get(account_id);
    if (!acct) throw new Error('Account not found');

    const txs: any[] = db.prepare('SELECT * FROM credit_transactions WHERE account_id = ? ORDER BY created_at DESC, id DESC').all(account_id);
    const enriched: any[] = [];

    for (const tx of txs) {
      let inv: any = null;
      let items: any[] = [];
      let invoiceDeleted = false;
      const isCharge = String(tx.type || '').toUpperCase() === 'CHARGE';

      if (tx.reference_id) {
        inv = db.prepare('SELECT * FROM invoices WHERE id = ? OR remote_id = ? OR invoice_no = ?').get(tx.reference_id, String(tx.reference_id), String(tx.reference_id));
      }
      if (!inv && tx.notes) {
        const m = String(tx.notes).match(/INV[- ]?([A-Za-z0-9_-]+)/i);
        if (m && m[1]) {
          inv = db.prepare('SELECT * FROM invoices WHERE id = ? OR invoice_no = ? OR remote_id = ?').get(m[1], m[1], m[1]);
        }
      }

      if (inv) {
        try {
          items = typeof inv.items === 'string' ? JSON.parse(inv.items || '[]') : (inv.items || []);
        } catch (_) {
          items = [];
        }
      } else if (isCharge) {
        invoiceDeleted = true;
      }

      enriched.push({
        ...tx,
        invoice_deleted: invoiceDeleted,
        invoice: inv ? {
          id: inv.id,
          invoice_no: inv.invoice_no || `INV-${inv.id}`,
          total: inv.total,
          subtotal: inv.subtotal,
          discount: inv.discount,
          payment_method: inv.payment_method,
          cashier: inv.cashier,
          created_at: inv.created_at,
          items
        } : null
      });
    }

    // Also include any Credit invoices for this customer not yet linked in credit_transactions
    const linkedInvIds = new Set(enriched.filter(t => t.invoice).map(t => Number(t.invoice.id)));
    const unlinkedInvoices: any[] = db.prepare(`
      SELECT * FROM invoices
      WHERE customer_id = ? AND UPPER(payment_method) = 'CREDIT'
      ORDER BY created_at DESC, id DESC
    `).all(acct.customer_id);

    for (const uInv of unlinkedInvoices) {
      if (linkedInvIds.has(Number(uInv.id))) continue;
      let items: any[] = [];
      try { items = typeof uInv.items === 'string' ? JSON.parse(uInv.items || '[]') : (uInv.items || []); } catch (_) {}
      enriched.push({
        id: `inv-${uInv.id}`,
        account_id: acct.id,
        type: 'CHARGE',
        amount: uInv.total,
        reference_id: uInv.id,
        notes: `Credit Sale ${uInv.invoice_no || 'INV-' + uInv.id}`,
        created_at: uInv.created_at,
        invoice_deleted: false,
        unlinked: true,
        invoice: {
          id: uInv.id,
          invoice_no: uInv.invoice_no || `INV-${uInv.id}`,
          total: uInv.total,
          subtotal: uInv.subtotal,
          discount: uInv.discount,
          payment_method: uInv.payment_method,
          cashier: uInv.cashier,
          created_at: uInv.created_at,
          items
        }
      });
    }

    return { account: acct, transactions: enriched };
  });

  ipcMain.handle('delete-credit-transaction', async (_, { transaction_id }: { transaction_id: number }) => {
    const res = db.transaction(() => {
      const tx: any = db.prepare('SELECT * FROM credit_transactions WHERE id = ?').get(transaction_id);
      if (!tx) throw new Error('Credit transaction not found');
      const amt = Number(tx.amount || 0);
      const tType = String(tx.type || '').toUpperCase();
      if (tType === 'CHARGE' && amt > 0) {
        db.prepare('UPDATE credit_accounts SET balance = MAX(0, balance - ?), synced = 0 WHERE id = ?').run(amt, tx.account_id);
      } else if (tType === 'SETTLEMENT' && amt > 0) {
        db.prepare('UPDATE credit_accounts SET balance = balance + ?, synced = 0 WHERE id = ?').run(amt, tx.account_id);
      } else if (tType === 'REFUND' && amt > 0) {
        db.prepare('UPDATE credit_accounts SET balance = balance + ?, synced = 0 WHERE id = ?').run(amt, tx.account_id);
      }
      db.prepare('DELETE FROM credit_transactions WHERE id = ?').run(transaction_id);
      const updatedAcct: any = db.prepare('SELECT balance FROM credit_accounts WHERE id = ?').get(tx.account_id);
      return { success: true, newBalance: updatedAcct?.balance ?? 0 };
    })();
    try {
      BrowserWindow.getAllWindows().forEach(w => {
        w.webContents.send('sync-data-updated');
      });
    } catch (_) {}
    setTimeout(() => runFullSync(db), 100);
    return res;
  });

  ipcMain.handle('adjust-credit-balance', (_, { account_id, new_balance }: { account_id: number; new_balance: number }) => {
    const safeBalance = Math.max(0, Number(new_balance || 0));
    db.prepare('UPDATE credit_accounts SET balance = ?, synced = 0 WHERE id = ?').run(safeBalance, account_id);
    try {
      BrowserWindow.getAllWindows().forEach(w => w.webContents.send('sync-data-updated'));
    } catch (_) {}
    setTimeout(() => runFullSync(db), 100);
    return { success: true, balance: safeBalance };
  });

  
  ipcMain.handle('get-baby-analytics', (_, { startDate, endDate }: any = {}) => {
    const products: any[] = db.prepare('SELECT p.id, p.name, p.stock, p.cost_price, p.price, p.has_variants, p.requires_batch, c.name as category_name FROM products p LEFT JOIN categories c ON p.category_id = c.id').all();
    
    let invoices: any[] = [];
    if (startDate && endDate) {
      const sIso = String(startDate);
      const eIso = String(endDate);
      const sSpace = sIso.replace('T', ' ').replace(/\..+$/, '');
      const eSpace = eIso.replace('T', ' ').replace(/\..+$/, '');
      invoices = db.prepare(`
        SELECT * FROM invoices 
        WHERE ((created_at >= ? AND created_at <= ?) OR (created_at >= ? AND created_at <= ?))
      `).all(sIso, eIso, sSpace, eSpace);
    } else {
      invoices = db.prepare("SELECT * FROM invoices WHERE created_at >= date('now', '-90 days')").all();
    }
    
    // Inventory aggregates (clamping anomalies > 50000)
    let totalStockUnits = 0;
    let inventoryCostValue = 0;
    let inventoryRetailValue = 0;
    let activeSkus = 0;
    const totalSkus = products.length;

    const prodMap = new Map<any, any>();
    for (const p of products) {
      const safeStock = Number(p.stock || 0) > 50000 ? 0 : Math.max(0, Number(p.stock || 0));
      const cost = Number(p.cost_price || 0);
      const price = Number(p.price || 0);

      prodMap.set(p.id, { ...p, safeStock, cost, price });
      prodMap.set(String(p.id), { ...p, safeStock, cost, price });

      if (safeStock > 0) {
        activeSkus++;
        totalStockUnits += safeStock;
        inventoryCostValue += (safeStock * cost);
        inventoryRetailValue += (safeStock * price);
      }
    }

    const potentialProfit = Math.max(0, inventoryRetailValue - inventoryCostValue);
    const potentialMargin = inventoryRetailValue > 0 ? (potentialProfit / inventoryRetailValue) * 100 : 0;

    // Sales, COGS & Performance Rankings
    const soldProductIds = new Set();
    const productStats = new Map<any, any>();
    let totalRevenue = 0;
    let totalCogs = 0;

    for (const inv of invoices) {
      let items: any[] = [];
      try { items = JSON.parse(inv.items || '[]'); } catch(_) { items = []; }
      for (const item of items) {
        const pid = item.id;
        soldProductIds.add(pid);
        soldProductIds.add(String(pid));

        const qty = Number(item.quantity ?? item.qty ?? 1);
        const prod = prodMap.get(pid);
        const price = Number(item.price ?? prod?.price ?? 0);
        const cost = Number(item.cost_price ?? prod?.cost ?? (price * 0.7));

        const lineRev = price * qty;
        const lineCogs = cost * qty;
        const lineProfit = lineRev - lineCogs;

        totalRevenue += lineRev;
        totalCogs += lineCogs;

        const statKey = prod?.id || pid;
        const stat = productStats.get(statKey) || {
          id: statKey,
          name: prod?.name || item.name || `Product #${statKey}`,
          category: prod?.category_name || 'General',
          unitsSold: 0,
          revenue: 0,
          cogs: 0,
          profit: 0,
          stock: prod?.safeStock ?? 0,
          price: price,
          cost: cost
        };
        stat.unitsSold += qty;
        stat.revenue += lineRev;
        stat.cogs += lineCogs;
        stat.profit += lineProfit;
        productStats.set(statKey, stat);
      }
    }

    // Top Most Fast Moving Products
    const fastMoving = Array.from(productStats.values())
      .sort((a, b) => b.unitsSold - a.unitsSold)
      .slice(0, 10);

    // Top Most Profitable Products
    const mostProfitable = Array.from(productStats.values())
      .sort((a, b) => b.profit - a.profit)
      .slice(0, 10)
      .map(p => ({
        ...p,
        marginPercent: p.revenue > 0 ? (p.profit / p.revenue) * 100 : 0
      }));

    // Realized Gross Profit
    const grossProfit = totalRevenue - totalCogs;
    const grossMarginPercent = totalRevenue > 0 ? (grossProfit / totalRevenue) * 100 : 0;

    // Expenses
    let totalExpenses = 0;
    try {
      if (startDate && endDate) {
        const sIso = String(startDate);
        const eIso = String(endDate);
        const sSpace = sIso.replace('T', ' ').replace(/\..+$/, '');
        const eSpace = eIso.replace('T', ' ').replace(/\..+$/, '');
        const expRow: any = db.prepare(`
          SELECT COALESCE(SUM(amount), 0) as tot FROM expenses 
          WHERE ((date >= ? AND date <= ?) OR (date >= ? AND date <= ?))
        `).get(sIso, eIso, sSpace, eSpace);
        totalExpenses = Number(expRow?.tot || 0);
      } else {
        const expRow: any = db.prepare("SELECT COALESCE(SUM(amount), 0) as tot FROM expenses WHERE date >= date('now', '-90 days')").get();
        totalExpenses = Number(expRow?.tot || 0);
      }
    } catch (_) {}

    const netProfit = grossProfit - totalExpenses;
    const netMarginPercent = totalRevenue > 0 ? (netProfit / totalRevenue) * 100 : 0;

    // Dead stock with sanitized values (< 50000)
    const deadStock = products
      .filter((p: any) => !soldProductIds.has(p.id) && !soldProductIds.has(String(p.id)) && p.stock > 0 && p.stock < 50000)
      .map((p: any) => ({
        ...p,
        cost_price: Number(p.cost_price || 0),
        price: Number(p.price || 0),
        stock: Number(p.stock || 0)
      }));

    const marginProducts = products
      .map((p: any) => {
        const price = Number(p.price || 0);
        const cost = Number(p.cost_price || 0);
        const margin = price - cost;
        const marginPercent = price > 0 ? (margin / price) * 100 : 0;
        return { ...p, cost_price: cost, price, margin, marginPercent };
      })
      .filter((p: any) => p.marginPercent < 20 && p.price > 0);

    return {
      inventory: {
        totalSkus,
        activeSkus,
        totalStockUnits,
        inventoryCostValue,
        inventoryRetailValue,
        potentialProfit,
        potentialMargin
      },
      salesAnalytics: {
        totalRevenue,
        totalCogs,
        grossProfit,
        grossMarginPercent,
        totalExpenses,
        netProfit,
        netMarginPercent
      },
      fastMoving,
      mostProfitable,
      deadStock,
      marginProducts,
      totalRevenue,
      totalCogs
    };
  })

  ipcMain.handle('get-invoices', (_, opts?: { limit?: number }) => {
    const limitVal = opts?.limit && Number(opts.limit) > 0 ? Math.min(5000, Math.floor(Number(opts.limit))) : 0;
    const sql = `
      SELECT i.*, COALESCE(b.name, i.branch_id) as branch_name, COALESCE(t.name, i.terminal_id) as terminal_name 
      FROM invoices i
      LEFT JOIN branches b ON i.branch_id = b.id
      LEFT JOIN terminals t ON i.terminal_id = t.id
      ORDER BY i.created_at DESC
      ${limitVal > 0 ? `LIMIT ${limitVal}` : ''}
    `;
    return db.prepare(sql).all();
  })

ipcMain.handle('get-variants', (_, productId) => {
  return db.prepare('SELECT * FROM product_variants WHERE product_id = ?').all(productId)
})

ipcMain.handle('update-variant-stock', (_, { id, productId, newStock, oldStock }) => {
  const diff = newStock - oldStock
  const stmt = db.prepare('UPDATE product_variants SET stock = ? WHERE id = ?')
  stmt.run(newStock, id)
  // Update parent product
  db.prepare('UPDATE products SET stock = stock + ? WHERE id = ?').run(diff, productId)
  return true
})

ipcMain.handle('get-customers', () => {
  return db.prepare('SELECT * FROM customers ORDER BY created_at DESC').all()
})

ipcMain.handle('add-customer', (_, customer: any = {}) => {
  const name = (customer.name || '').trim();
  const phone = (customer.phone || '').trim();
  const stmt = db.prepare('INSERT INTO customers (name, phone, points, synced) VALUES (?, ?, 0, 0)');
  const res = stmt.run(name, phone);
  setTimeout(() => runFullSync(db), 100);
  return res;
});

ipcMain.handle('update-customer', (_, customer: any = {}) => {
  const id = customer.id;
  const name = (customer.name || '').trim();
  const phone = (customer.phone || '').trim();
  const res = db.prepare('UPDATE customers SET name = ?, phone = ?, synced = 0 WHERE id = ?').run(name, phone, id);
  setTimeout(() => runFullSync(db), 100);
  return res;
});

ipcMain.handle('get-customer-by-barcode', (_, barcode) => {
  return db.prepare('SELECT * FROM customers WHERE barcode = ?').get(barcode) || null
})

ipcMain.handle('delete-customer', async (_, id) => {
  const cust = db.prepare('SELECT remote_id FROM customers WHERE id = ?').get(id) as any;
  const acct = db.prepare('SELECT id, remote_id FROM credit_accounts WHERE customer_id = ?').get(id) as any;
  const res = db.transaction(() => {
    db.prepare('UPDATE invoices SET customer_id = NULL WHERE customer_id = ?').run(id);
    if (acct) {
      db.prepare('DELETE FROM credit_transactions WHERE account_id = ?').run(acct.id);
      db.prepare('DELETE FROM credit_accounts WHERE id = ?').run(acct.id);
    }
    return db.prepare('DELETE FROM customers WHERE id = ?').run(id);
  })();
  const remoteId = cust?.remote_id || `CUST-${id}`;
  try {
    const pool = getRemotePool();
    if (acct) {
      const acctRemoteId = acct.remote_id || `CRED-${acct.id}`;
      await pool.query('DELETE FROM novafreshmart_credit_transactions WHERE account_id = ?', [acctRemoteId]);
      await pool.query('DELETE FROM novafreshmart_credit_accounts WHERE id = ?', [acctRemoteId]);
      await pool.query('INSERT INTO novafreshmart_deleted_records (table_name, record_id) VALUES (?, ?)', ['credit_accounts', acctRemoteId]);
    }
    await pool.query('DELETE FROM novafreshmart_customers WHERE id = ?', [remoteId]);
    await pool.query('INSERT INTO novafreshmart_deleted_records (table_name, record_id) VALUES (?, ?)', ['customers', remoteId]);
  } catch (e) {}
  return res;
})

ipcMain.handle('get-batches', () => {
  return db.prepare('SELECT b.*, p.name as product_name FROM batches b LEFT JOIN products p ON b.product_id = p.id ORDER BY b.expiry_date ASC').all()
})



let mainWindow: BrowserWindow | null = null



ipcMain.handle('get-vouchers-full', () => {
  const vouchers = db.prepare('SELECT * FROM vouchers').all();
  const restrictions = db.prepare('SELECT * FROM voucher_restrictions').all();
  
  return vouchers.map(v => ({
    ...v,
    restrictions: restrictions.filter(r => r.voucher_id === v.id)
  }));
});

ipcMain.handle('create-voucher-full', (_, data) => {
  const newId = db.transaction(() => {
    const stmt = db.prepare('INSERT INTO vouchers (code, amount, status, expiry_date, type, name, branch_id, synced) VALUES (?, ?, ?, ?, ?, ?, ?, 0)');
    const info = stmt.run(data.code, data.amount, 'ACTIVE', data.expiry_date || null, data.type || 'FIXED', data.name || null, data.branch_id || 'ALL');
    
    if (data.restrictions && data.restrictions.length > 0) {
      const restStmt = db.prepare('INSERT INTO voucher_restrictions (voucher_id, type, target_id) VALUES (?, ?, ?)');
      for (const r of data.restrictions) {
        restStmt.run(info.lastInsertRowid, r.type, r.target_id);
      }
    }
    return info.lastInsertRowid;
  })();
  setTimeout(() => runFullSync(db), 100);
  return newId;
});

ipcMain.handle('update-voucher-status', (_, { id, status }) => {
  db.prepare('UPDATE vouchers SET status = ?, synced = 0 WHERE id = ?').run(status, id);
  setTimeout(() => runFullSync(db), 100);
});

ipcMain.handle('update-voucher-full', (_, data) => {
  db.transaction(() => {
    db.prepare('UPDATE vouchers SET code = ?, amount = ?, expiry_date = ?, type = ?, name = ?, branch_id = ?, synced = 0 WHERE id = ?').run(data.code, data.amount, data.expiry_date || null, data.type || 'FIXED', data.name || null, data.branch_id || 'ALL', data.id);
    db.prepare('DELETE FROM voucher_restrictions WHERE voucher_id = ?').run(data.id);
    if (data.restrictions && data.restrictions.length > 0) {
      const restStmt = db.prepare('INSERT INTO voucher_restrictions (voucher_id, type, target_id) VALUES (?, ?, ?)');
      for (const r of data.restrictions) {
        restStmt.run(data.id, r.type, r.target_id);
      }
    }
  })();
  setTimeout(() => runFullSync(db), 100);
});

ipcMain.handle('delete-voucher', (_, id) => {
  const v = db.prepare('SELECT remote_id, code FROM vouchers WHERE id = ?').get(id) as any;
  db.transaction(() => {
    db.prepare('DELETE FROM voucher_restrictions WHERE voucher_id = ?').run(id);
    db.prepare('DELETE FROM vouchers WHERE id = ?').run(id);
  })();
  if (v?.remote_id || v?.code) {
    (async () => {
      try {
        const pool = getRemotePool();
        if (v.remote_id) {
          await pool.query('UPDATE novafreshmart_vouchers SET status = "DELETED", updated_at = NOW() WHERE id = ?', [v.remote_id]);
        } else {
          await pool.query('UPDATE novafreshmart_vouchers SET status = "DELETED", updated_at = NOW() WHERE UPPER(TRIM(code)) = UPPER(?)', [v.code]);
        }
      } catch (e) {}
    })();
  }
  return true;
});


ipcMain.handle('validate-voucher', async (_, { code, cartItems = [] }) => {
  const cleanCode = (code || '').trim();
  if (!cleanCode) return { valid: false, message: 'Please enter a voucher code.' };

  let voucher = db.prepare("SELECT * FROM vouchers WHERE UPPER(TRIM(code)) = UPPER(?)").get(cleanCode) as any;
  
  // If not found locally, query remote MariaDB on-demand in case it was created recently on another terminal
  if (!voucher) {
    try {
      const pool = getRemotePool();
      const queryPromise = pool.query('SELECT * FROM novafreshmart_vouchers WHERE UPPER(TRIM(code)) = UPPER(?)', [cleanCode]);
      const timeoutPromise = new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 1500));
      const [vRows] = (await Promise.race([queryPromise, timeoutPromise])) as any[];
      if (vRows && vRows.length > 0) {
        const rv = vRows[0];
        const expiryStr = rv.expiry_date ? (rv.expiry_date.toISOString ? rv.expiry_date.toISOString().split('T')[0] : String(rv.expiry_date).split('T')[0]) : null;
        db.prepare(`
          INSERT OR REPLACE INTO vouchers (code, name, type, amount, claimed_amount, status, expiry_date, branch_id, synced, remote_id)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
        `).run(rv.code, rv.name || '', rv.type || 'FIXED', Number(rv.amount) || 0, Number(rv.claimed_amount) || 0, rv.status || 'ACTIVE', expiryStr, rv.branch_id || 'ALL', String(rv.id));

        voucher = db.prepare("SELECT * FROM vouchers WHERE UPPER(TRIM(code)) = UPPER(?)").get(cleanCode) as any;

        // Also fetch any restrictions
        try {
          const [restrs] = await pool.query('SELECT * FROM novafreshmart_voucher_restrictions WHERE voucher_id = ?', [rv.id]) as any[];
          if (restrs && restrs.length > 0 && voucher) {
            const insRes = db.prepare('INSERT OR IGNORE INTO voucher_restrictions (voucher_id, type, target_id) VALUES (?, ?, ?)');
            for (const r of restrs) {
              insRes.run(voucher.id, r.restriction_type || r.type || 'CATEGORY', r.target_id);
            }
          }
        } catch (e) {}
      }
    } catch (err) {
      console.warn('[Voucher] Remote on-demand lookup skipped/failed (offline mode active):', err);
    }
  }

  if (!voucher) return { valid: false, message: `Voucher code '${cleanCode}' was not found.` };

  if (voucher.status === 'INACTIVE') {
    return { valid: false, message: `Voucher '${voucher.code}' is currently inactive.` };
  }

  const remainingValue = Number(voucher.amount) - Number(voucher.claimed_amount || 0);
  if (voucher.status === 'CLAIMED' || remainingValue <= 0.001) {
    return { valid: false, message: `Voucher '${voucher.code}' has already been fully redeemed.` };
  }

  // Check expiry date
  if (voucher.expiry_date) {
    const today = new Date().toISOString().split('T')[0];
    if (voucher.expiry_date < today) {
      return { valid: false, message: `Voucher '${voucher.code}' expired on ${voucher.expiry_date}.` };
    }
  }

  if (!cartItems || cartItems.length === 0) {
    return { valid: false, message: 'Cart is empty. Please add products to cart first.' };
  }

  const restrictions = db.prepare('SELECT * FROM voucher_restrictions WHERE voucher_id = ?').all(voucher.id) as any[];
  let maxAllowed = 0;

  if (restrictions.length === 0) {
    for (const item of cartItems) {
      const q = Number(item.quantity ?? item.qty ?? 1);
      const p = Number(item.price ?? 0);
      const disc = Number(item.discount ?? 0);
      const line = Number(item.total ?? (p * q - disc) ?? (p * q));
      maxAllowed += line > 0 ? line : 0;
    }
  } else {
    const allowedCatIds = restrictions
      .filter((r: any) => (r.type || r.restriction_type) === 'CATEGORY')
      .map((r: any) => String(r.target_id));
    const allowedProductIds = restrictions
      .filter((r: any) => (r.type || r.restriction_type) === 'PRODUCT')
      .map((r: any) => String(r.target_id));

    for (const item of cartItems) {
      const itemCatId = String(item.category_id || '');
      const itemId = String(item.id || item.product_id || '');
      const isEligible = 
        (allowedCatIds.length > 0 && allowedCatIds.includes(itemCatId)) ||
        (allowedProductIds.length > 0 && allowedProductIds.includes(itemId)) ||
        (allowedCatIds.length === 0 && allowedProductIds.length === 0);

      if (isEligible) {
        const q = Number(item.quantity ?? item.qty ?? 1);
        const p = Number(item.price ?? 0);
        const disc = Number(item.discount ?? 0);
        const line = Number(item.total ?? (p * q - disc) ?? (p * q));
        maxAllowed += line > 0 ? line : 0;
      }
    }
  }

  if (maxAllowed <= 0) {
    return { valid: false, message: 'None of the items in the cart are eligible for this voucher.' };
  }

  const isCartSufficient = maxAllowed >= remainingValue;
  const deficit = Math.max(0, remainingValue - maxAllowed);
  const applicableValue = Math.min(maxAllowed, remainingValue);

  return {
    valid: true,
    voucherId: voucher.id,
    code: voucher.code,
    name: voucher.name || '',
    type: voucher.type || 'FIXED',
    originalAmount: voucher.amount,
    claimedAmount: voucher.claimed_amount || 0,
    remainingValue,
    cartTotal: maxAllowed,
    isCartSufficient,
    deficit,
    applicableValue,
    voucher
  };
});

ipcMain.handle('claim-voucher', async (_, { voucherId, amount, forceFullClaim }) => {
  const v = db.prepare('SELECT id, code, amount, claimed_amount, remote_id FROM vouchers WHERE id = ?').get(voucherId) as any;
  if (!v) return;
  const addAmt = Number(amount || 0);
  const newClaimed = forceFullClaim ? v.amount : Math.min(v.amount, (v.claimed_amount || 0) + addAmt);
  const status = (forceFullClaim || newClaimed >= v.amount) ? 'CLAIMED' : 'ACTIVE';
  db.prepare('UPDATE vouchers SET claimed_amount = ?, status = ?, synced = 0 WHERE id = ?').run(newClaimed, status, voucherId);

  // Sync to remote in background (FIRE-AND-FORGET) so checkout is 100% offline safe and never hangs!
  (async () => {
    try {
      const pool = getRemotePool();
      if (v.remote_id) {
        await pool.query('UPDATE novafreshmart_vouchers SET claimed_amount = ?, status = ?, updated_at = NOW() WHERE id = ?', [newClaimed, status, v.remote_id]);
        db.prepare('UPDATE vouchers SET synced = 1 WHERE id = ?').run(voucherId);
      } else {
        await pool.query('UPDATE novafreshmart_vouchers SET claimed_amount = ?, status = ?, updated_at = NOW() WHERE UPPER(TRIM(code)) = UPPER(?)', [newClaimed, status, v.code]);
        db.prepare('UPDATE vouchers SET synced = 1 WHERE id = ?').run(voucherId);
      }
    } catch (e) {
      console.warn('[Voucher] Immediate remote claim sync deferred to syncService:', e);
    }
  })();
  return { success: true, claimed_amount: newClaimed, status };
});

// Analytics by Date
ipcMain.handle('get-analytics-by-date', async (_, { startDate, endDate, branchId, terminalId }: any = {}) => {
  const isAll = !startDate || startDate === 'ALL' || startDate === 'all' || startDate === '1970-01-01T00:00:00.000Z';
  const sDate = !isAll ? String(startDate).slice(0, 10) : '';
  const eDate = (!isAll && endDate) ? String(endDate).slice(0, 10) : '2099-12-31';

  try {
    const isOnline = await checkRemoteConnection();
    if (isOnline) {
      const pool = getRemotePool();
      let remoteQuery = `
        SELECT 
          s.id,
          s.id as remote_id,
          s.invoice_no,
          s.branch_id,
          s.terminal_id,
          s.shift_id as session_id,
          s.cashier,
          s.order_type,
          s.table_no,
          s.customer_name,
          s.customer_phone,
          s.pricing_type,
          s.subtotal,
          s.discount,
          s.tax,
          s.total,
          s.payment_method,
          s.cash_paid,
          s.card_paid,
          s.other_paid,
          s.balance_due,
          s.change_returned,
          s.status,
          s.created_at,
          s.items_json as items,
          s.sale_type,
          s.parent_invoice_id,
          b.name as branch_name,
          t.name as terminal_name
        FROM novafreshmart_sales s
        LEFT JOIN novafreshmart_branches b ON s.branch_id = b.id
        LEFT JOIN novafreshmart_terminals t ON s.terminal_id = t.id
      `;
      const rWhere: string[] = [];
      const rParams: any[] = [];

      if (!isAll) {
        rWhere.push('(DATE(s.created_at) >= ? AND DATE(s.created_at) <= ?)');
        rParams.push(sDate, eDate);
      }
      if (branchId && branchId !== 'ALL') {
        rWhere.push('(s.branch_id = ? OR b.name = ?)');
        rParams.push(branchId, branchId);
      }
      if (terminalId && terminalId !== 'ALL') {
        rWhere.push('(s.terminal_id = ? OR t.name = ?)');
        rParams.push(terminalId, terminalId);
      }

      if (rWhere.length > 0) {
        remoteQuery += ' WHERE ' + rWhere.join(' AND ');
      }
      remoteQuery += ' ORDER BY s.created_at DESC';

      const [remoteInvoices]: any = await pool.query(remoteQuery, rParams);
      if (Array.isArray(remoteInvoices)) {
        let tx: any[] = [];
        try {
          if (isAll) {
            tx = db.prepare('SELECT * FROM session_transactions ORDER BY created_at DESC').all();
          } else {
            tx = db.prepare('SELECT * FROM session_transactions WHERE date(created_at) >= date(?) AND date(created_at) <= date(?)').all(sDate, eDate);
          }
        } catch (_) {}

        return { invoices: remoteInvoices, transactions: tx };
      }
    }
  } catch (remoteErr) {
    console.warn('[Analytics] Remote query failed, falling back to local SQLite:', remoteErr);
  }

  // Local SQLite fallback
  let query = `
    SELECT i.*, COALESCE(b.name, i.branch_id) as branch_name, COALESCE(t.name, i.terminal_id) as terminal_name 
    FROM invoices i
    LEFT JOIN branches b ON i.branch_id = b.id
    LEFT JOIN terminals t ON i.terminal_id = t.id
  `;
  const params: any[] = [];
  const whereClauses: string[] = [];

  if (!isAll) {
    whereClauses.push('(date(i.created_at) >= date(?) AND date(i.created_at) <= date(?))');
    params.push(sDate, eDate);
  }

  if (branchId && branchId !== 'ALL') {
    whereClauses.push('(i.branch_id = ? OR b.name = ?)');
    params.push(branchId, branchId);
  }
  if (terminalId && terminalId !== 'ALL') {
    whereClauses.push('(i.terminal_id = ? OR t.name = ?)');
    params.push(terminalId, terminalId);
  }

  if (whereClauses.length > 0) {
    query += ' WHERE ' + whereClauses.join(' AND ');
  }
  query += ' ORDER BY i.created_at DESC';

  const invoices = db.prepare(query).all(...params);

  let tx: any[] = [];
  try {
    if (isAll) {
      tx = db.prepare('SELECT * FROM session_transactions ORDER BY created_at DESC').all();
    } else {
      tx = db.prepare('SELECT * FROM session_transactions WHERE date(created_at) >= date(?) AND date(created_at) <= date(?)').all(sDate, eDate);
    }
  } catch (_) {}

  return { invoices, transactions: tx };
});


// User Management
ipcMain.handle('login', async (e, { username, password }) => {
  const u = (username || '').trim();
  const p = (password || '').trim();

  const parseUserPerms = (usr: any) => {
    if (!usr) return usr;
    if (typeof usr.permissions === 'string') {
      try {
        usr.permissions = JSON.parse(usr.permissions);
      } catch (err) {
        usr.permissions = usr.permissions.split(',').map((x: string) => x.trim()).filter(Boolean);
      }
    }
    return usr;
  };

  const triggerSyncAndNotify = () => {
    setTimeout(async () => {
      try {
        await runFullSync(db);
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('sync-completed', { success: true });
        }
      } catch (err: any) {
        console.warn('Sync post-login error:', err.message);
      }
    }, 50);
  };

  const pNoSpaces = p.replace(/\s+/g, '');

  // 1. Authoritative cloud check first if online (prevents old stale PINs on other terminals from succeeding)
  try {
    const isOnline = await checkRemoteConnection(2500);
    if (isOnline) {
      const pool = getRemotePool();
      const [remoteRows]: any = await pool.query(
        'SELECT * FROM novafreshmart_employees WHERE username = ? AND is_active = 1',
        [u]
      );
      if (Array.isArray(remoteRows) && remoteRows.length > 0) {
        const emp = remoteRows[0];
        // Upsert into local users table with latest cloud PIN & role
        db.prepare(`
          INSERT INTO users (username, pin, role, permissions, branch_id, allowed_terminals, phone, nic, address, salary, bank_account, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(username) DO UPDATE SET
            pin = excluded.pin,
            role = excluded.role,
            permissions = excluded.permissions,
            branch_id = excluded.branch_id,
            allowed_terminals = excluded.allowed_terminals,
            phone = COALESCE(excluded.phone, users.phone),
            nic = COALESCE(excluded.nic, users.nic),
            address = COALESCE(excluded.address, users.address),
            salary = COALESCE(excluded.salary, users.salary),
            bank_account = COALESCE(excluded.bank_account, users.bank_account),
            updated_at = excluded.updated_at
        `).run(
          emp.username,
          emp.pin,
          emp.role || 'Cashier',
          typeof emp.permissions === 'string' ? emp.permissions : JSON.stringify(emp.permissions || ['POS']),
          emp.branch_id || 'ALL',
          emp.allowed_terminals || 'ALL',
          emp.phone || null,
          emp.nic || null,
          emp.address || null,
          Number(emp.salary || 0),
          emp.bank_account || null,
          emp.updated_at ? String(emp.updated_at) : null
        );

        // Verify if entered PIN matches the authoritative cloud PIN
        const rPin = (emp.pin || '').toString().trim();
        const rPinNoSpaces = rPin.replace(/\s+/g, '');
        if (rPin === password || rPin === p || rPinNoSpaces === pNoSpaces) {
          triggerSyncAndNotify();
          const freshUser = db.prepare('SELECT * FROM users WHERE username = ? COLLATE NOCASE').get(u);
          return parseUserPerms(freshUser);
        } else {
          // Password did NOT match current cloud PIN - reject! Do NOT allow outdated local PIN to bypass
          return null;
        }
      }
    }
  } catch (remoteErr) {
    console.warn('Remote login check error, falling back to local SQLite:', remoteErr);
  }

  // 2. Offline fallback (or if user is not in remote database)
  let user = db.prepare('SELECT * FROM users WHERE username = ? COLLATE NOCASE AND (pin = ? OR pin = ?)').get(u, password, p) as any;
  if (user) {
    triggerSyncAndNotify();
    return parseUserPerms(user);
  }

  user = db.prepare("SELECT * FROM users WHERE username = ? COLLATE NOCASE AND replace(pin, ' ', '') = ?").get(u, pNoSpaces) as any;
  if (user) {
    triggerSyncAndNotify();
    return parseUserPerms(user);
  }

  return null;
});
ipcMain.handle('get-expenses', (_, { startDate, endDate }) => {
    if (startDate && endDate) {
      return db.prepare("SELECT * FROM expenses WHERE date >= ? AND date <= ? ORDER BY date DESC").all(startDate, endDate);
    }
    return db.prepare("SELECT * FROM expenses ORDER BY date DESC LIMIT 100").all();
  });
  
  ipcMain.handle('add-expense', async (_, { amount, category, description, created_by }) => {
    const config = getTerminalConfig(db);
    const branchId = config.current_branch_id || 'BR-MAIN';
    const terminalId = config.current_terminal_id || 'TERM-01';
    const nowSriLanka = getSriLankaNowString();
    const res = db.prepare("INSERT INTO expenses (amount, category, description, created_by, branch_id, terminal_id, date, synced) VALUES (?, ?, ?, ?, ?, ?, ?, 0)").run(amount, category, description, created_by, branchId, terminalId, nowSriLanka);
    const expenseId = res.lastInsertRowid;
    const remoteId = `EXP-${branchId}-${terminalId}-${expenseId}`;
    db.prepare("UPDATE expenses SET remote_id = ? WHERE id = ?").run(remoteId, expenseId);

    // Sync immediately to MariaDB in background
    (async () => {
      try {
        const pool = getRemotePool();
        if (pool) {
          await pool.query(`
            INSERT INTO novafreshmart_expenses (id, branch_id, terminal_id, amount, category, description, created_by, date)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            ON DUPLICATE KEY UPDATE
              amount = VALUES(amount),
              category = VALUES(category),
              description = VALUES(description),
              updated_at = NOW()
          `, [remoteId, branchId, terminalId, Number(amount || 0), category || 'General', description || '', created_by || 'Cashier', nowSriLanka]);
          db.prepare("UPDATE expenses SET synced = 1 WHERE id = ?").run(expenseId);
        }
      } catch (e) {
        console.warn('[add-expense] Cloud sync deferred:', e);
      }
    })();

    return res;
  });

  ipcMain.handle('delete-expense', async (_, id) => {
    const exp: any = db.prepare("SELECT * FROM expenses WHERE id = ?").get(id);
    const res = db.prepare("DELETE FROM expenses WHERE id = ?").run(id);
    if (exp) {
      (async () => {
        try {
          const pool = getRemotePool();
          if (pool) {
            const rId = exp.remote_id || `EXP-${exp.id}`;
            await pool.query('DELETE FROM novafreshmart_expenses WHERE id = ?', [rId]);
            await pool.query('INSERT INTO novafreshmart_deleted_records (table_name, record_id) VALUES (?, ?)', ['expenses', rId]);
          }
        } catch (e) {}
      })();
    }
    return res;
  });

  ipcMain.handle('update-expense', async (_, { id, amount, category, description }) => {
    const res = db.prepare("UPDATE expenses SET amount = ?, category = ?, description = ?, synced = 0 WHERE id = ?").run(amount, category, description, id);
    const exp: any = db.prepare("SELECT * FROM expenses WHERE id = ?").get(id);
    if (exp) {
      (async () => {
        try {
          const pool = getRemotePool();
          if (pool) {
            const rId = exp.remote_id || `EXP-${exp.id}`;
            await pool.query(`
              UPDATE novafreshmart_expenses SET amount = ?, category = ?, description = ?, updated_at = NOW() WHERE id = ?
            `, [Number(amount || 0), category, description, rId]);
            db.prepare("UPDATE expenses SET synced = 1 WHERE id = ?").run(id);
          }
        } catch (e) {}
      })();
    }
    return res;
  });

  function broadcastUsersUpdated() {
    try {
      BrowserWindow.getAllWindows().forEach(w => {
        if (!w.isDestroyed()) {
          w.webContents.send('users-updated');
          w.webContents.send('sync-data-updated');
          w.webContents.send('sync-completed', { success: true });
        }
      });
    } catch (_) {}
  }

  ipcMain.handle('get-users', async () => {
    try { await pullEmployeesOnly(db); } catch (_) {}
    try { return db.prepare('SELECT * FROM users').all(); } catch (_) { return []; }
  });
  ipcMain.handle('add-user', async (e, user) => {
    const branchId = user.branch_id || 'ALL';
    const allowedTerminals = user.allowed_terminals || 'ALL';
    const cleanUsername = String(user.username || '').trim();
    const empRemoteId = `EMP-${cleanUsername.toLowerCase().replace(/[^a-z0-9]/g, '')}`;

    // Remove any previous tombstones for this username
    try {
      db.prepare("DELETE FROM deleted_records_processed WHERE table_name = 'users' AND (record_id = ? OR record_id = ?)").run(empRemoteId, cleanUsername);
    } catch (_) {}

    const stmt = db.prepare('INSERT INTO users (username, pin, role, permissions, phone, nic, address, salary, bank_account, branch_id, allowed_terminals, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)');
    const info = stmt.run(cleanUsername, user.pin, user.role, JSON.stringify(user.permissions || []), user.phone, user.nic, user.address, user.salary, user.bank_account, branchId, allowedTerminals);
    const userId = info.lastInsertRowid;

    try {
      const isOnline = await checkRemoteConnection(2000);
      if (isOnline) {
        const pool = getRemotePool();
        try {
          await pool.query("DELETE FROM novafreshmart_deleted_records WHERE table_name = 'users' AND (record_id = ? OR record_id = ?)", [empRemoteId, cleanUsername]);
        } catch (_) {}

        await pool.query(`
          INSERT INTO novafreshmart_employees (id, branch_id, username, pin, role, name, phone, permissions, allowed_terminals, nic, address, salary, bank_account, is_active, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, NOW())
          ON DUPLICATE KEY UPDATE
            branch_id = VALUES(branch_id),
            pin = VALUES(pin),
            role = VALUES(role),
            name = VALUES(name),
            phone = VALUES(phone),
            permissions = VALUES(permissions),
            allowed_terminals = VALUES(allowed_terminals),
            nic = VALUES(nic),
            address = VALUES(address),
            salary = VALUES(salary),
            bank_account = VALUES(bank_account),
            is_active = 1,
            updated_at = NOW()
        `, [
          empRemoteId,
          branchId,
          cleanUsername,
          user.pin,
          user.role || 'Cashier',
          cleanUsername,
          user.phone || '',
          JSON.stringify(user.permissions || []),
          allowedTerminals,
          user.nic || null,
          user.address || null,
          Number(user.salary || 0),
          user.bank_account || null
        ]);
      }
    } catch(err: any) {
      console.warn('[add-user] Remote employee push error:', err?.message || err);
    }

    broadcastUsersUpdated();
    setTimeout(() => runFullSync(db), 100);
    return userId;
  });
  ipcMain.handle('update-user', async (e, user) => {
    const branchId = user.branch_id || 'ALL';
    const allowedTerminals = user.allowed_terminals || 'ALL';
    const cleanUsername = String(user.username || '').trim();
    const empRemoteId = `EMP-${cleanUsername.toLowerCase().replace(/[^a-z0-9]/g, '')}`;

    const stmt = db.prepare('UPDATE users SET username = ?, pin = ?, role = ?, permissions = ?, phone = ?, nic = ?, address = ?, salary = ?, bank_account = ?, branch_id = ?, allowed_terminals = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?');
    stmt.run(cleanUsername, user.pin, user.role, JSON.stringify(user.permissions || []), user.phone, user.nic, user.address, user.salary, user.bank_account, branchId, allowedTerminals, user.id);

    try {
      const isOnline = await checkRemoteConnection(2000);
      if (isOnline) {
        const pool = getRemotePool();
        await pool.query(`
          INSERT INTO novafreshmart_employees (id, branch_id, username, pin, role, name, phone, permissions, allowed_terminals, nic, address, salary, bank_account, is_active, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, NOW())
          ON DUPLICATE KEY UPDATE
            branch_id = VALUES(branch_id),
            pin = VALUES(pin),
            role = VALUES(role),
            name = VALUES(name),
            phone = VALUES(phone),
            permissions = VALUES(permissions),
            allowed_terminals = VALUES(allowed_terminals),
            nic = VALUES(nic),
            address = VALUES(address),
            salary = VALUES(salary),
            bank_account = VALUES(bank_account),
            updated_at = NOW(),
            is_active = 1
        `, [
          empRemoteId,
          branchId,
          cleanUsername,
          user.pin,
          user.role || 'Cashier',
          cleanUsername,
          user.phone || '',
          JSON.stringify(user.permissions || []),
          allowedTerminals,
          user.nic || null,
          user.address || null,
          Number(user.salary || 0),
          user.bank_account || null
        ]);
      }
    } catch(err: any) {
      console.warn('[update-user] Remote employee update error:', err?.message || err);
    }

    broadcastUsersUpdated();
    setTimeout(() => runFullSync(db), 100);
  });
  ipcMain.handle('delete-user', async (e, id) => {
    const user: any = db.prepare('SELECT id, username, remote_id FROM users WHERE id = ?').get(id);
    if (!user) return { success: false };
    const cleanUsername = String(user.username || '').trim();
    if (cleanUsername.toLowerCase() === 'admin') return { success: false, error: 'Cannot delete Admin account' };

    const slug = cleanUsername.toLowerCase().replace(/[^a-z0-9]/g, '');
    const empRemoteId = user.remote_id || `EMP-${slug}`;
    const staffRows: any[] = db.prepare('SELECT id, name FROM employees WHERE LOWER(TRIM(name)) = LOWER(?) OR LOWER(REPLACE(name, " ", "")) = ?').all(cleanUsername, slug);

    const res = db.transaction(() => {
      const r = db.prepare("DELETE FROM users WHERE id = ? AND LOWER(username) != 'admin'").run(id);
      for (const st of staffRows) {
        db.prepare('DELETE FROM employees WHERE id = ?').run(st.id);
      }
      try {
        const markDel = db.prepare('INSERT OR IGNORE INTO deleted_records_processed (table_name, record_id) VALUES (?, ?)');
        markDel.run('users', empRemoteId);
        markDel.run('users', cleanUsername);
        markDel.run('users', cleanUsername.toLowerCase());
        for (const st of staffRows) {
          markDel.run('employees', `STAFF-${st.id}`);
          markDel.run('users', `STAFF-${st.id}`);
        }
      } catch (_) {}
      try {
        const queueDel = db.prepare('INSERT OR IGNORE INTO pending_deleted_records (table_name, record_id) VALUES (?, ?)');
        queueDel.run('users', empRemoteId);
        queueDel.run('users', cleanUsername);
        for (const st of staffRows) {
          queueDel.run('employees', `STAFF-${st.id}`);
        }
      } catch (_) {}
      return r;
    })();

    if (res.changes > 0) {
      try {
        const isOnline = await checkRemoteConnection(2500);
        if (isOnline) {
          const pool = getRemotePool();
          const idsToDeactivate = [empRemoteId, ...staffRows.map(s => `STAFF-${s.id}`)];
          await pool.query(
            'UPDATE novafreshmart_employees SET is_active = 0, updated_at = NOW() WHERE id IN (?) OR LOWER(username) = LOWER(?) OR LOWER(name) = LOWER(?)',
            [idsToDeactivate, cleanUsername, cleanUsername]
          );
          await pool.query('INSERT INTO novafreshmart_deleted_records (table_name, record_id) VALUES (?, ?)', ['users', empRemoteId]);
          await pool.query('INSERT INTO novafreshmart_deleted_records (table_name, record_id) VALUES (?, ?)', ['users', cleanUsername]);
          for (const st of staffRows) {
            await pool.query('INSERT INTO novafreshmart_deleted_records (table_name, record_id) VALUES (?, ?)', ['employees', `STAFF-${st.id}`]);
          }
          try {
            db.prepare("DELETE FROM pending_deleted_records WHERE (table_name = 'users' OR table_name = 'employees') AND (LOWER(record_id) = LOWER(?) OR LOWER(record_id) = LOWER(?))").run(empRemoteId, cleanUsername);
            for (const st of staffRows) {
              db.prepare("DELETE FROM pending_deleted_records WHERE table_name = 'employees' AND record_id = ?").run(`STAFF-${st.id}`);
            }
          } catch (_) {}
        }
      } catch (err: any) {
        console.warn('[delete-user] Remote employee delete error (queued for sync):', err?.message || err);
      }
      broadcastUsersUpdated();
      setTimeout(() => runFullSync(db), 100);
    }
    return { success: true };
  });

  // User Roles IPC Handlers
  ipcMain.handle('get-user-roles', () => {
    return db.prepare('SELECT * FROM user_roles ORDER BY id ASC').all();
  });
  ipcMain.handle('add-user-role', (_, role) => {
    const stmt = db.prepare('INSERT INTO user_roles (name, permissions, description) VALUES (?, ?, ?)');
    return stmt.run(role.name, JSON.stringify(role.permissions || []), role.description || '');
  });
  ipcMain.handle('update-user-role', (_, role) => {
    const stmt = db.prepare('UPDATE user_roles SET name = ?, permissions = ?, description = ? WHERE id = ?');
    return stmt.run(role.name, JSON.stringify(role.permissions || []), role.description || '', role.id);
  });
  ipcMain.handle('delete-user-role', (_, id) => {
    return db.prepare("DELETE FROM user_roles WHERE id = ? AND name != 'Admin'").run(id);
  });

ipcMain.handle('get-employees', () => db.prepare('SELECT * FROM employees').all());
ipcMain.handle('add-employee', async (e, emp) => {
  const res = db.prepare('INSERT INTO employees (name, nic, phone, basic_salary) VALUES (?, ?, ?, ?)').run(emp.name, emp.nic, emp.phone, emp.basic_salary);
  try {
    const pool = getRemotePool();
    await pool.query(`
      INSERT INTO novafreshmart_employees (id, branch_id, username, pin, role, name, phone, permissions, allowed_terminals, nic, salary, is_active)
      VALUES (?, 'ALL', ?, '1234', 'Cashier', ?, ?, '["POS"]', 'ALL', ?, ?, 1)
      ON DUPLICATE KEY UPDATE name=VALUES(name), phone=VALUES(phone), nic=VALUES(nic), salary=VALUES(salary), is_active=1
    `, [`STAFF-${res.lastInsertRowid}`, emp.name.toLowerCase().replace(/[^a-z0-9]/g, '') || `staff${res.lastInsertRowid}`, emp.name, emp.phone || '', emp.nic || '', Number(emp.basic_salary || 0)]);
  } catch (_) {}
  return res;
});
ipcMain.handle('delete-employee', async (e, id) => {
  const st: any = db.prepare('SELECT id, name FROM employees WHERE id = ?').get(id);
  const staffRemoteId = `STAFF-${id}`;
  const cleanName = String(st?.name || '').trim();
  const slug = cleanName.toLowerCase().replace(/[^a-z0-9]/g, '');
  const res = db.transaction(() => {
    const r = db.prepare('DELETE FROM employees WHERE id = ?').run(id);
    if (cleanName && cleanName.toLowerCase() !== 'admin') {
      db.prepare("DELETE FROM users WHERE (LOWER(TRIM(username)) = LOWER(?) OR LOWER(REPLACE(username, ' ', '')) = ?) AND LOWER(username) != 'admin'").run(cleanName, slug);
    }
    try {
      const markDel = db.prepare('INSERT OR IGNORE INTO deleted_records_processed (table_name, record_id) VALUES (?, ?)');
      markDel.run('employees', staffRemoteId);
      markDel.run('users', staffRemoteId);
      if (cleanName && cleanName.toLowerCase() !== 'admin') {
        markDel.run('users', cleanName);
        markDel.run('users', `EMP-${slug}`);
      }
      const queueDel = db.prepare('INSERT OR IGNORE INTO pending_deleted_records (table_name, record_id) VALUES (?, ?)');
      queueDel.run('employees', staffRemoteId);
      if (cleanName && cleanName.toLowerCase() !== 'admin') {
        queueDel.run('users', cleanName);
      }
    } catch (_) {}
    return r;
  })();
  try {
    const isOnline = await checkRemoteConnection(2500);
    if (isOnline) {
      const pool = getRemotePool();
      await pool.query(
        'UPDATE novafreshmart_employees SET is_active = 0, updated_at = NOW() WHERE id = ? OR (LOWER(name) = LOWER(?) AND ? != "") OR (LOWER(username) = LOWER(?) AND ? != "")',
        [staffRemoteId, cleanName, cleanName, cleanName, cleanName]
      );
      await pool.query('INSERT INTO novafreshmart_deleted_records (table_name, record_id) VALUES (?, ?)', ['employees', staffRemoteId]);
      if (cleanName && cleanName.toLowerCase() !== 'admin') {
        await pool.query('INSERT INTO novafreshmart_deleted_records (table_name, record_id) VALUES (?, ?)', ['users', cleanName]);
      }
      try {
        db.prepare("DELETE FROM pending_deleted_records WHERE (table_name = 'employees' AND record_id = ?) OR (table_name = 'users' AND LOWER(record_id) = LOWER(?))").run(staffRemoteId, cleanName);
      } catch (_) {}
    }
  } catch (err: any) {
    console.warn('[delete-employee] Remote delete warning (queued for sync):', err?.message || err);
  }
  broadcastUsersUpdated();
  setTimeout(() => runFullSync(db), 100);
  return res;
});
ipcMain.handle('update-employee', async (e, emp) => {
  const res = db.prepare('UPDATE employees SET name=?, nic=?, phone=?, basic_salary=? WHERE id=?').run(emp.name, emp.nic, emp.phone, emp.basic_salary, emp.id);
  try {
    const pool = getRemotePool();
    await pool.query(`
      UPDATE novafreshmart_employees SET name=?, phone=?, nic=?, salary=? WHERE id=?
    `, [emp.name, emp.phone || '', emp.nic || '', Number(emp.basic_salary || 0), `STAFF-${emp.id}`]);
  } catch (_) {}
  return res;
});


function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    title: "Nova FreshMart",
    icon: join(process.env.VITE_DEV_SERVER_URL ? join(__dirname, '../../public') : join(__dirname, '../dist'), 'novafreshmart-exe-icon.png'),
    frame: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
    },
  })

  // F12 shortcut to toggle Developer Tools for diagnostics
  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (input.key === 'F12' && input.type === 'keyDown') {
      mainWindow?.webContents.toggleDevTools();
      event.preventDefault();
    }
  });

  mainWindow.webContents.on('did-finish-load', () => {
    mainWindow?.webContents.send('main-process-message', (new Date).toLocaleString())
  })

  mainWindow.webContents.on('console-message', (_, level, message, line, sourceId) => {
    if (level >= 2) {
      console.warn(`[Renderer] ${message} (${sourceId}:${line})`);
    }
  });

  mainWindow.webContents.on('render-process-gone', (_e, details) => {
    console.error('[Renderer Crash]', details);
    // Auto-recover: reload after 1.5s so white screen self-heals
    setTimeout(() => {
      if (!mainWindow) return;
      if (process.env.VITE_DEV_SERVER_URL) {
        mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL);
      } else {
        mainWindow.loadFile(join(__dirname, '../dist/index.html'));
      }
    }, 1500);
  });

  mainWindow.webContents.on('did-fail-load', (_e, errorCode) => {
    if (errorCode === -3) return; // aborted/navigation, ignore
    setTimeout(() => {
      if (!mainWindow) return;
      if (process.env.VITE_DEV_SERVER_URL) {
        mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL);
      } else {
        mainWindow.loadFile(join(__dirname, '../dist/index.html'));
      }
    }, 2000);
  });

  if (process.env.VITE_DEV_SERVER_URL) {
    mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL)
  } else {
    mainWindow.loadFile(join(__dirname, '../dist/index.html'))
  }
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
    mainWindow = null
  }
})

const { spawn } = require('child_process')
const path = require('path')

function getPrintAgentCandidates(): string[] {
  return [
    path.join(process.resourcesPath, 'LunaPOSPrintAgent.exe'),
    path.join(app.getAppPath(), 'PrintAgentSource', 'Output', 'Release', 'LunaPOSPrintAgent.exe'),
    path.join(process.cwd(), 'PrintAgentSource', 'Output', 'Release', 'LunaPOSPrintAgent.exe'),
    path.join(__dirname, '../../PrintAgentSource/Output/Release/LunaPOSPrintAgent.exe'),
    path.join(__dirname, '../PrintAgentSource/Output/Release/LunaPOSPrintAgent.exe'),
    'C:\\Program Files\\LunaPOS Print Agent\\LunaPOSPrintAgent.exe'
  ];
}

function launchPrintAgent(): { ok: boolean; path?: string; error?: string } {
  try {
    const candidates = getPrintAgentCandidates();
    let agentPath = '';
    for (const c of candidates) {
      if (fs.existsSync(c)) {
        agentPath = c;
        break;
      }
    }

    if (!agentPath) {
      console.warn('LunaPOSPrintAgent.exe not found in candidate locations.');
      return { ok: false, error: 'LunaPOSPrintAgent.exe not found on disk.' };
    }

    console.log('Spawning Print Agent from:', agentPath);
    const agentProcess = spawn(agentPath, [], { detached: true, stdio: 'ignore' });
    agentProcess.unref();
    return { ok: true, path: agentPath };
  } catch (err: any) {
    console.error('Failed to spawn Print Agent:', err);
    return { ok: false, error: err.message || String(err) };
  }
}

ipcMain.handle('launch-print-agent', () => {
  return launchPrintAgent();
});

app.whenReady().then(() => {
  setupAutoBackupScheduler(db);
  launchPrintAgent();
  createWindow();
  // Immediate initial sync on application boot
  runFullSync(db).catch(err => console.warn('[AppReady] Initial sync warning:', err.message));

  // Auto-updater setup (production only)
  if (!process.env.VITE_DEV_SERVER_URL) {
    autoUpdater.autoDownload = true;
    autoUpdater.autoInstallOnAppQuit = true;

    autoUpdater.on('update-available', (info: any) => {
      BrowserWindow.getAllWindows().forEach(w => {
        if (!w.isDestroyed()) w.webContents.send('update-available', { version: info.version });
      });
    });

    autoUpdater.on('download-progress', (progress: any) => {
      BrowserWindow.getAllWindows().forEach(w => {
        if (!w.isDestroyed()) w.webContents.send('update-download-progress', { percent: Math.round(progress.percent) });
      });
    });

    autoUpdater.on('update-downloaded', (info: any) => {
      BrowserWindow.getAllWindows().forEach(w => {
        if (!w.isDestroyed()) w.webContents.send('update-downloaded', { version: info.version });
      });
    });

    autoUpdater.on('update-not-available', () => {
      BrowserWindow.getAllWindows().forEach(w => {
        if (!w.isDestroyed()) w.webContents.send('update-not-available');
      });
    });

    autoUpdater.on('error', (err: any) => {
      const msg = String(err?.message || '');
      const isNotFoundOrNoVersion =
        msg.includes('404') ||
        msg.toLowerCase().includes('releases.atom') ||
        msg.toLowerCase().includes('no published version') ||
        msg.toLowerCase().includes('cannot find latest');

      BrowserWindow.getAllWindows().forEach(w => {
        if (!w.isDestroyed()) {
          if (isNotFoundOrNoVersion) {
            // Treat 404 or missing release as already on latest version
            w.webContents.send('update-not-available');
          } else if (msg.toLowerCase().includes('download')) {
            w.webContents.send('update-error', { message: 'Update server is preparing files. Please try again shortly.' });
          } else {
            w.webContents.send('update-error', { message: 'Unable to check for updates. Please check your internet connection.' });
          }
        }
      });
    });

    // Auto-check 15s after launch, then every 4 hours
    setTimeout(() => autoUpdater.checkForUpdates().catch(() => {}), 15000);
    setInterval(() => autoUpdater.checkForUpdates().catch(() => {}), 4 * 60 * 60 * 1000);
  }

  ipcMain.handle('check-for-updates', async () => {
    if (process.env.VITE_DEV_SERVER_URL) return { checking: false };
    try { await autoUpdater.checkForUpdates(); } catch (_) {}
    return { checking: true };
  });

  ipcMain.handle('install-update-now', () => {
    // isSilent: true (no external installer wizard/prompts), isForceRunAfter: true (restart immediately)
    autoUpdater.quitAndInstall(true, true);
  });

  ipcMain.handle('get-app-version', () => {
    return app.getVersion();
  });

  ipcMain.handle('verify-admin-auth', async (_, { pin, password, username }: any = {}) => {
    try {
      const secret = (pin || password || '').toString().trim();
      if (!secret) return { success: false, error: 'PIN or Password is required.' };
      const secretNoSpaces = secret.replace(/\s+/g, '');

      // 1. Check local SQLite users table
      let user: any = null;
      if (username) {
        user = db.prepare("SELECT id, username, role, permissions FROM users WHERE username = ? COLLATE NOCASE AND (pin = ? OR replace(pin, ' ', '') = ?)").get(username.trim(), secret, secretNoSpaces);
      } else {
        user = db.prepare("SELECT id, username, role, permissions FROM users WHERE (LOWER(role) = 'admin' OR LOWER(role) = 'manager' OR LOWER(username) = 'admin') AND (pin = ? OR replace(pin, ' ', '') = ?) LIMIT 1").get(secret, secretNoSpaces);
        if (!user) {
          const anyUser: any = db.prepare("SELECT id, username, role, permissions FROM users WHERE pin = ? OR replace(pin, ' ', '') = ? LIMIT 1").get(secret, secretNoSpaces);
          if (anyUser && (anyUser.role?.toLowerCase() === 'admin' || anyUser.role?.toLowerCase() === 'manager' || anyUser.username?.toLowerCase() === 'admin')) {
            user = anyUser;
          }
        }
      }

      // 2. Fallback to remote cloud employee if online
      if (!user) {
        try {
          const isOnline = await checkRemoteConnection(1500);
          if (isOnline) {
            const pool = getRemotePool();
            const [remoteRows]: any = await pool.query(
              "SELECT * FROM novafreshmart_employees WHERE (LOWER(role) = 'admin' OR LOWER(role) = 'manager' OR LOWER(username) = 'admin') AND (pin = ? OR replace(pin, ' ', '') = ?) AND is_active = 1 LIMIT 1",
              [secret, secretNoSpaces]
            );
            if (Array.isArray(remoteRows) && remoteRows.length > 0) {
              user = remoteRows[0];
            }
          }
        } catch (_) {}
      }

      if (user) {
        const role = (user.role || '').toLowerCase();
        const uName = (user.username || '').toLowerCase();
        if (role === 'admin' || role === 'manager' || uName === 'admin') {
          return { success: true, user: { id: user.id, username: user.username, role: user.role } };
        }
        return { success: false, error: 'Access Denied: Entered PIN belongs to a cashier. Admin or Manager authorization is required.' };
      }

      return { success: false, error: 'Incorrect Admin PIN / Password.' };
    } catch (err: any) {
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('verify-void-auth', async (_, { pin, password }: any = {}) => {
    try {
      const secret = (pin || password || '').toString().trim();
      if (!secret) return { success: false, error: 'PIN is required.' };
      const secretNoSpaces = secret.replace(/\s+/g, '');

      const hasVoidAuth = (u: any) => {
        if (!u) return false;
        const role = String(u.role || '').toLowerCase();
        const uName = String(u.username || '').toLowerCase();
        if (['admin', 'manager', 'supervisor'].includes(role) || uName === 'admin') return true;
        let perms: string[] = [];
        if (Array.isArray(u.permissions)) {
          perms = u.permissions;
        } else if (typeof u.permissions === 'string') {
          try {
            const parsed = JSON.parse(u.permissions);
            perms = Array.isArray(parsed) ? parsed : u.permissions.split(',');
          } catch {
            perms = u.permissions.split(',');
          }
        }
        const lowerPerms = perms.map(p => String(p || '').trim().toLowerCase());
        return lowerPerms.some(p => ['void cart', 'void_cart', 'void', 'delete invoice', 'delete_invoice', 'all'].includes(p));
      };

      // 1. Check all local SQLite users matching this PIN
      const localMatches: any[] = db.prepare(
        "SELECT id, username, role, permissions FROM users WHERE pin = ? OR replace(pin, ' ', '') = ?"
      ).all(secret, secretNoSpaces);
      const authorizedLocal = localMatches.find(hasVoidAuth);
      if (authorizedLocal) {
        return { success: true, user: { id: authorizedLocal.id, username: authorizedLocal.username, role: authorizedLocal.role } };
      }

      // 2. Fallback to remote cloud employees if online
      try {
        const isOnline = await checkRemoteConnection(1500);
        if (isOnline) {
          const pool = getRemotePool();
          const [remoteRows]: any = await pool.query(
            "SELECT * FROM novafreshmart_employees WHERE (pin = ? OR replace(pin, ' ', '') = ?) AND is_active = 1",
            [secret, secretNoSpaces]
          );
          if (Array.isArray(remoteRows)) {
            const authorizedRemote = remoteRows.find(hasVoidAuth);
            if (authorizedRemote) {
              return { success: true, user: { id: authorizedRemote.id, username: authorizedRemote.username, role: authorizedRemote.role } };
            }
            if (remoteRows.length > 0) {
              return { success: false, error: 'Access Denied: Entered user does not have Void permission (Admin, Manager, Supervisor, or Void Cart permission required).' };
            }
          }
        }
      } catch (_) {}

      if (localMatches.length > 0) {
        return { success: false, error: 'Access Denied: Entered user does not have Void permission (Admin, Manager, Supervisor, or Void Cart permission required).' };
      }

      return { success: false, error: 'Incorrect PIN.' };
    } catch (err: any) {
      return { success: false, error: err.message };
    }
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});
