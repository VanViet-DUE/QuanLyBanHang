import pg from 'pg';
import type {
  AddBatchInput,
  CreateInvoiceInput,
  CreateProductInput,
  CreateReturnInput,
  Invoice,
  InvoiceItem,
  InvoiceItemBatchAllocation,
  Product,
  ProductBatch,
  ProductUnit,
  ProductUnitInput,
  ReturnRecord,
  UpdateBatchInput,
  UpdateProductInput,
} from '../../shared/types.js';
import { getDefaultAdminCredentials, hashPassword } from '../services/auth.js';
import {
  buildProductSummary,
  formatDateISO,
  generateBatchCode,
  generateInvoiceCode,
  generateReturnCode,
} from './helpers.js';
import type { DbRepository, StoredUser } from './interface.js';

const { Pool } = pg;

function toNum(val: unknown): number {
  if (val === null || val === undefined) return 0;
  const n = Number(val);
  return Number.isFinite(n) ? n : 0;
}

function toDateOnly(val: unknown): string {
  if (!val) return formatDateISO();
  if (val instanceof Date) return formatDateISO(val);
  return String(val).slice(0, 10);
}

export class PostgresRepository implements DbRepository {
  public readonly mode = 'neon' as const;
  private pool: pg.Pool;

  constructor(connectionString: string) {
    const isLocal =
      connectionString.includes('localhost') || connectionString.includes('127.0.0.1');

    // Clean optional params that can cause issues with node-postgres on serverless Linux
    let cleanedUrl = connectionString;
    try {
      const u = new URL(connectionString);
      u.searchParams.delete('channel_binding');
      if (!isLocal && u.searchParams.get('sslmode') === 'require') {
        u.searchParams.set('uselibpqcompat', 'true');
      }
      cleanedUrl = u.toString();
    } catch {
      // Keep original string if URL parsing fails
    }

    this.pool = new Pool({
      connectionString: cleanedUrl,
      ssl: isLocal ? false : { rejectUnauthorized: false },
      max: process.env.VERCEL ? 3 : 10,
      idleTimeoutMillis: 15000,
      connectionTimeoutMillis: 10000,
    });
  }

  async init(): Promise<void> {
    // Fast-path check on serverless cold starts: skip DDL if all tables & columns exist
    try {
      const check = await this.pool.query(
        `SELECT to_regclass('public.products') AS p,
                to_regclass('public.product_units') AS pu,
                to_regclass('public.return_items') AS r,
                to_regclass('public.users') AS u,
                EXISTS (
                  SELECT 1 FROM information_schema.columns
                  WHERE table_schema = 'public' AND table_name = 'invoice_items' AND column_name = 'conversion_qty'
                ) AS has_conv`,
      );
      if (
        check.rows[0]?.p &&
        check.rows[0]?.pu &&
        check.rows[0]?.r &&
        check.rows[0]?.u &&
        check.rows[0]?.has_conv
      ) {
        return;
      }
    } catch {
      // Proceed to full table initialization
    }

    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS users (
        id SERIAL PRIMARY KEY,
        username VARCHAR(64) UNIQUE NOT NULL,
        password_hash TEXT NOT NULL,
        full_name VARCHAR(120) NOT NULL DEFAULT 'Chủ cửa hàng',
        role VARCHAR(32) NOT NULL DEFAULT 'admin',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS products (
        id SERIAL PRIMARY KEY,
        barcode VARCHAR(64) UNIQUE NOT NULL,
        name VARCHAR(255) NOT NULL,
        unit VARCHAR(50) NOT NULL DEFAULT 'Cái',
        sell_price NUMERIC(14,2) NOT NULL CHECK (sell_price >= 0),
        low_stock_threshold INTEGER NOT NULL DEFAULT 5,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS product_units (
        id SERIAL PRIMARY KEY,
        product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
        unit_name VARCHAR(50) NOT NULL,
        conversion_qty INTEGER NOT NULL CHECK (conversion_qty > 1),
        sell_price NUMERIC(14,2) NOT NULL CHECK (sell_price >= 0),
        barcode VARCHAR(64) NOT NULL DEFAULT ''
      );

      CREATE INDEX IF NOT EXISTS idx_product_units_product
        ON product_units(product_id);

      CREATE TABLE IF NOT EXISTS inventory_batches (
        id SERIAL PRIMARY KEY,
        product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
        batch_code VARCHAR(64) NOT NULL,
        import_date DATE NOT NULL,
        import_price NUMERIC(14,2) NOT NULL CHECK (import_price >= 0),
        initial_qty INTEGER NOT NULL CHECK (initial_qty >= 0),
        remaining_qty INTEGER NOT NULL CHECK (remaining_qty >= 0),
        note TEXT NOT NULL DEFAULT '',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE INDEX IF NOT EXISTS idx_batches_product_fifo
        ON inventory_batches(product_id, import_date ASC, id ASC);

      CREATE TABLE IF NOT EXISTS invoices (
        id SERIAL PRIMARY KEY,
        invoice_code VARCHAR(64) UNIQUE NOT NULL,
        subtotal NUMERIC(14,2) NOT NULL,
        discount_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
        total_amount NUMERIC(14,2) NOT NULL,
        total_cost NUMERIC(14,2) NOT NULL,
        refunded_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
        restored_cost NUMERIC(14,2) NOT NULL DEFAULT 0,
        payment_method VARCHAR(20) NOT NULL DEFAULT 'cash',
        cash_received NUMERIC(14,2),
        status VARCHAR(20) NOT NULL DEFAULT 'completed',
        note TEXT NOT NULL DEFAULT '',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE INDEX IF NOT EXISTS idx_invoices_created_at
        ON invoices(created_at DESC);

      CREATE TABLE IF NOT EXISTS invoice_items (
        id SERIAL PRIMARY KEY,
        invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
        product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,
        barcode VARCHAR(64) NOT NULL,
        product_name VARCHAR(255) NOT NULL,
        unit VARCHAR(50) NOT NULL DEFAULT 'Cái',
        conversion_qty INTEGER NOT NULL DEFAULT 1,
        qty INTEGER NOT NULL CHECK (qty > 0),
        returned_qty INTEGER NOT NULL DEFAULT 0 CHECK (returned_qty >= 0),
        unit_price NUMERIC(14,2) NOT NULL,
        unit_cost_avg NUMERIC(14,2) NOT NULL,
        line_total NUMERIC(14,2) NOT NULL
      );

      ALTER TABLE invoice_items
        ADD COLUMN IF NOT EXISTS conversion_qty INTEGER NOT NULL DEFAULT 1;

      CREATE TABLE IF NOT EXISTS invoice_item_batches (
        id SERIAL PRIMARY KEY,
        invoice_item_id INTEGER NOT NULL REFERENCES invoice_items(id) ON DELETE CASCADE,
        batch_id INTEGER REFERENCES inventory_batches(id) ON DELETE SET NULL,
        batch_code VARCHAR(64) NOT NULL,
        import_date DATE NOT NULL,
        qty INTEGER NOT NULL CHECK (qty > 0),
        returned_qty INTEGER NOT NULL DEFAULT 0 CHECK (returned_qty >= 0),
        unit_cost NUMERIC(14,2) NOT NULL
      );

      CREATE TABLE IF NOT EXISTS returns (
        id SERIAL PRIMARY KEY,
        invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
        return_code VARCHAR(64) UNIQUE NOT NULL,
        reason TEXT NOT NULL DEFAULT '',
        refund_amount NUMERIC(14,2) NOT NULL,
        restored_cost NUMERIC(14,2) NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS return_items (
        id SERIAL PRIMARY KEY,
        return_id INTEGER NOT NULL REFERENCES returns(id) ON DELETE CASCADE,
        invoice_item_id INTEGER NOT NULL REFERENCES invoice_items(id) ON DELETE CASCADE,
        product_name VARCHAR(255) NOT NULL,
        barcode VARCHAR(64) NOT NULL,
        qty INTEGER NOT NULL CHECK (qty > 0),
        refund_subtotal NUMERIC(14,2) NOT NULL
      );
    `);

    // Ensure at least one default admin account exists
    const userCountRes = await this.pool.query(`SELECT COUNT(*)::int AS cnt FROM users`);
    if (toNum(userCountRes.rows[0]?.cnt) === 0) {
      const { username, password } = getDefaultAdminCredentials();
      await this.pool.query(
        `INSERT INTO users (username, password_hash, full_name, role)
         VALUES ($1, $2, 'Chủ cửa hàng', 'admin')
         ON CONFLICT (username) DO NOTHING`,
        [username, hashPassword(password)],
      );
    }
  }

  async findUserByUsername(username: string): Promise<StoredUser | null> {
    const res = await this.pool.query(`SELECT * FROM users WHERE LOWER(username) = LOWER($1)`, [
      username.trim(),
    ]);
    if (res.rows.length === 0) return null;
    const r = res.rows[0];
    return {
      id: toNum(r.id),
      username: String(r.username),
      fullName: String(r.full_name || 'Chủ cửa hàng'),
      role: String(r.role || 'admin'),
      passwordHash: String(r.password_hash),
    };
  }

  async findUserById(id: number): Promise<StoredUser | null> {
    const res = await this.pool.query(`SELECT * FROM users WHERE id = $1`, [id]);
    if (res.rows.length === 0) return null;
    const r = res.rows[0];
    return {
      id: toNum(r.id),
      username: String(r.username),
      fullName: String(r.full_name || 'Chủ cửa hàng'),
      role: String(r.role || 'admin'),
      passwordHash: String(r.password_hash),
    };
  }

  async updateUserPassword(id: number, newPasswordHash: string): Promise<void> {
    await this.pool.query(`UPDATE users SET password_hash = $1 WHERE id = $2`, [
      newPasswordHash,
      id,
    ]);
  }

  private mapBatch(row: Record<string, unknown>): ProductBatch {
    return {
      id: toNum(row.id),
      productId: toNum(row.product_id),
      batchCode: String(row.batch_code),
      importDate: toDateOnly(row.import_date),
      importPrice: toNum(row.import_price),
      initialQty: toNum(row.initial_qty),
      remainingQty: toNum(row.remaining_qty),
      note: String(row.note || ''),
      createdAt: new Date(String(row.created_at)).toISOString(),
    };
  }

  private mapUnit(row: Record<string, unknown>): ProductUnit {
    return {
      id: toNum(row.id),
      productId: toNum(row.product_id),
      unitName: String(row.unit_name),
      conversionQty: toNum(row.conversion_qty),
      sellPrice: toNum(row.sell_price),
      barcode: String(row.barcode || ''),
    };
  }

  private async attachBatches(productRows: Record<string, unknown>[]): Promise<Product[]> {
    if (productRows.length === 0) return [];
    const ids = productRows.map((r) => toNum(r.id));
    const [batchRes, unitRes] = await Promise.all([
      this.pool.query(
        `SELECT * FROM inventory_batches WHERE product_id = ANY($1::int[]) ORDER BY import_date ASC, id ASC`,
        [ids],
      ),
      this.pool.query(
        `SELECT * FROM product_units WHERE product_id = ANY($1::int[]) ORDER BY conversion_qty ASC, id ASC`,
        [ids],
      ),
    ]);

    const byProduct = new Map<number, ProductBatch[]>();
    for (const row of batchRes.rows) {
      const b = this.mapBatch(row);
      const list = byProduct.get(b.productId) || [];
      list.push(b);
      byProduct.set(b.productId, list);
    }

    const unitsByProduct = new Map<number, ProductUnit[]>();
    for (const row of unitRes.rows) {
      const u = this.mapUnit(row);
      const list = unitsByProduct.get(u.productId) || [];
      list.push(u);
      unitsByProduct.set(u.productId, list);
    }

    return productRows.map((r) =>
      buildProductSummary(
        {
          id: toNum(r.id),
          barcode: String(r.barcode),
          name: String(r.name),
          unit: String(r.unit || 'Cái'),
          sellPrice: toNum(r.sell_price),
          lowStockThreshold: toNum(r.low_stock_threshold ?? 5),
          createdAt: new Date(String(r.created_at)).toISOString(),
          updatedAt: new Date(String(r.updated_at)).toISOString(),
        },
        byProduct.get(toNum(r.id)) || [],
        unitsByProduct.get(toNum(r.id)) || [],
      ),
    );
  }

  private async replaceProductUnits(
    client: pg.PoolClient,
    productId: number,
    units?: ProductUnitInput[],
  ): Promise<void> {
    if (!units) return;
    await client.query(`DELETE FROM product_units WHERE product_id = $1`, [productId]);
    for (const u of units) {
      const unitName = String(u.unitName || '').trim();
      const conversionQty = Math.floor(Number(u.conversionQty || 0));
      const sellPrice = Number(u.sellPrice || 0);
      const barcode = String(u.barcode || '').trim();
      if (!unitName || conversionQty <= 1 || sellPrice < 0) continue;
      await client.query(
        `INSERT INTO product_units (product_id, unit_name, conversion_qty, sell_price, barcode)
         VALUES ($1, $2, $3, $4, $5)`,
        [productId, unitName, conversionQty, sellPrice, barcode],
      );
    }
  }

  async listProducts(search?: string): Promise<Product[]> {
    const q = search?.trim();
    const res = q
      ? await this.pool.query(
          `SELECT * FROM products
           WHERE LOWER(name) LIKE $1 OR LOWER(barcode) LIKE $1
           ORDER BY updated_at DESC, id DESC`,
          [`%${q.toLowerCase()}%`],
        )
      : await this.pool.query(`SELECT * FROM products ORDER BY updated_at DESC, id DESC`);
    return this.attachBatches(res.rows);
  }

  async getProductById(id: number): Promise<Product | null> {
    const res = await this.pool.query(`SELECT * FROM products WHERE id = $1`, [id]);
    if (res.rows.length === 0) return null;
    const products = await this.attachBatches(res.rows);
    return products[0];
  }

  async getProductByBarcode(barcode: string): Promise<Product | null> {
    const code = barcode.trim();
    const res = await this.pool.query(
      `SELECT p.* FROM products p
       LEFT JOIN product_units pu ON pu.product_id = p.id
       WHERE p.barcode = $1 OR (pu.barcode <> '' AND pu.barcode = $1)
       LIMIT 1`,
      [code],
    );
    if (res.rows.length === 0) return null;
    const products = await this.attachBatches(res.rows);
    return products[0];
  }

  async createProduct(input: CreateProductInput): Promise<Product> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const barcode = input.barcode.trim();
      const existing = await client.query(`SELECT id FROM products WHERE barcode = $1`, [barcode]);
      if (existing.rows.length > 0) {
        throw new Error(`Mã sản phẩm "${barcode}" đã tồn tại. Hãy dùng chức năng Nhập thêm hàng.`);
      }

      const prodRes = await client.query(
        `INSERT INTO products (barcode, name, unit, sell_price, low_stock_threshold)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING *`,
        [
          barcode,
          input.name.trim(),
          (input.unit || 'Cái').trim() || 'Cái',
          input.sellPrice,
          input.lowStockThreshold ?? 5,
        ],
      );
      const productId = toNum(prodRes.rows[0].id);

      if (input.units && input.units.length > 0) {
        await this.replaceProductUnits(client, productId, input.units);
      }

      if (input.initialQty > 0) {
        const importDate = input.importDate || formatDateISO();
        const batchCode = input.batchCode?.trim() || generateBatchCode(importDate);
        await client.query(
          `INSERT INTO inventory_batches (product_id, batch_code, import_date, import_price, initial_qty, remaining_qty, note)
           VALUES ($1, $2, $3, $4, $5, $5, $6)`,
          [productId, batchCode, importDate, input.importPrice, input.initialQty, input.note || ''],
        );
      }

      await client.query('COMMIT');
      const created = await this.getProductById(productId);
      if (!created) throw new Error('Không tìm thấy sản phẩm vừa tạo');
      return created;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async updateProduct(id: number, input: UpdateProductInput): Promise<Product> {
    const current = await this.getProductById(id);
    if (!current) throw new Error('Không tìm thấy sản phẩm');

    const barcode = input.barcode !== undefined ? input.barcode.trim() : current.barcode;
    const name = input.name !== undefined ? input.name.trim() : current.name;
    const unit = input.unit !== undefined ? input.unit.trim() || 'Cái' : current.unit;
    const sellPrice = input.sellPrice !== undefined ? input.sellPrice : current.sellPrice;
    const lowStockThreshold =
      input.lowStockThreshold !== undefined ? input.lowStockThreshold : current.lowStockThreshold;

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `UPDATE products
         SET barcode = $1, name = $2, unit = $3, sell_price = $4, low_stock_threshold = $5, updated_at = NOW()
         WHERE id = $6`,
        [barcode, name, unit, sellPrice, lowStockThreshold, id],
      );
      if (input.units !== undefined) {
        await this.replaceProductUnits(client, id, input.units);
      }
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }

    const updated = await this.getProductById(id);
    if (!updated) throw new Error('Không tìm thấy sản phẩm');
    return updated;
  }

  async deleteProduct(id: number): Promise<void> {
    await this.pool.query(`DELETE FROM products WHERE id = $1`, [id]);
  }

  async addBatch(productId: number, input: AddBatchInput): Promise<Product> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const prodRes = await client.query(`SELECT id FROM products WHERE id = $1 FOR UPDATE`, [
        productId,
      ]);
      if (prodRes.rows.length === 0) throw new Error('Không tìm thấy sản phẩm');

      const importDate = input.importDate || formatDateISO();
      const batchCode = input.batchCode?.trim() || generateBatchCode(importDate);

      await client.query(
        `INSERT INTO inventory_batches (product_id, batch_code, import_date, import_price, initial_qty, remaining_qty, note)
         VALUES ($1, $2, $3, $4, $5, $5, $6)`,
        [productId, batchCode, importDate, input.importPrice, input.qty, input.note || ''],
      );

      if (input.newSellPrice !== undefined && input.newSellPrice >= 0) {
        await client.query(`UPDATE products SET sell_price = $1, updated_at = NOW() WHERE id = $2`, [
          input.newSellPrice,
          productId,
        ]);
      } else {
        await client.query(`UPDATE products SET updated_at = NOW() WHERE id = $1`, [productId]);
      }

      await client.query('COMMIT');
      const updated = await this.getProductById(productId);
      if (!updated) throw new Error('Không tìm thấy sản phẩm');
      return updated;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async updateBatch(batchId: number, input: UpdateBatchInput): Promise<Product> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const curRes = await client.query(
        `SELECT * FROM inventory_batches WHERE id = $1 FOR UPDATE`,
        [batchId],
      );
      if (curRes.rows.length === 0) throw new Error('Không tìm thấy lô hàng cần sửa');
      const cur = curRes.rows[0];
      const productId = toNum(cur.product_id);

      const batchCode =
        input.batchCode !== undefined && input.batchCode.trim()
          ? input.batchCode.trim()
          : String(cur.batch_code);
      const importDate =
        input.importDate !== undefined && input.importDate.trim()
          ? input.importDate.trim()
          : toDateOnly(cur.import_date);
      const importPrice =
        input.importPrice !== undefined ? input.importPrice : toNum(cur.import_price);
      const remainingQty =
        input.remainingQty !== undefined
          ? Math.floor(input.remainingQty)
          : toNum(cur.remaining_qty);
      let initialQty =
        input.initialQty !== undefined ? Math.floor(input.initialQty) : toNum(cur.initial_qty);
      if (remainingQty > initialQty) {
        initialQty = remainingQty;
      }
      const note = input.note !== undefined ? input.note.trim() : String(cur.note || '');

      if (importPrice < 0 || remainingQty < 0 || initialQty < 0) {
        throw new Error('Giá nhập và số lượng lô không được nhỏ hơn 0');
      }

      await client.query(
        `UPDATE inventory_batches
         SET batch_code = $1, import_date = $2, import_price = $3,
             initial_qty = $4, remaining_qty = $5, note = $6
         WHERE id = $7`,
        [batchCode, importDate, importPrice, initialQty, remainingQty, note, batchId],
      );

      await client.query(`UPDATE products SET updated_at = NOW() WHERE id = $1`, [productId]);
      await client.query('COMMIT');

      const updated = await this.getProductById(productId);
      if (!updated) throw new Error('Không tìm thấy sản phẩm của lô hàng');
      return updated;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  private async hydrateInvoices(invoiceRows: Record<string, unknown>[]): Promise<Invoice[]> {
    if (invoiceRows.length === 0) return [];
    const invoiceIds = invoiceRows.map((r) => toNum(r.id));

    const [itemsRes, allocRes, returnsRes, returnItemsRes] = await Promise.all([
      this.pool.query(
        `SELECT * FROM invoice_items WHERE invoice_id = ANY($1::int[]) ORDER BY id ASC`,
        [invoiceIds],
      ),
      this.pool.query(
        `SELECT iib.* FROM invoice_item_batches iib
         JOIN invoice_items ii ON ii.id = iib.invoice_item_id
         WHERE ii.invoice_id = ANY($1::int[])
         ORDER BY iib.id ASC`,
        [invoiceIds],
      ),
      this.pool.query(
        `SELECT * FROM returns WHERE invoice_id = ANY($1::int[]) ORDER BY created_at DESC, id DESC`,
        [invoiceIds],
      ),
      this.pool.query(
        `SELECT ri.* FROM return_items ri
         JOIN returns r ON r.id = ri.return_id
         WHERE r.invoice_id = ANY($1::int[])
         ORDER BY ri.id ASC`,
        [invoiceIds],
      ),
    ]);

    const allocsByItem = new Map<number, InvoiceItemBatchAllocation[]>();
    for (const row of allocRes.rows) {
      const itemId = toNum(row.invoice_item_id);
      const list = allocsByItem.get(itemId) || [];
      list.push({
        id: toNum(row.id),
        batchId: toNum(row.batch_id),
        batchCode: String(row.batch_code),
        importDate: toDateOnly(row.import_date),
        qty: toNum(row.qty),
        returnedQty: toNum(row.returned_qty),
        unitCost: toNum(row.unit_cost),
      });
      allocsByItem.set(itemId, list);
    }

    const itemsByInvoice = new Map<number, InvoiceItem[]>();
    for (const row of itemsRes.rows) {
      const invId = toNum(row.invoice_id);
      const id = toNum(row.id);
      const list = itemsByInvoice.get(invId) || [];
      list.push({
        id,
        productId: toNum(row.product_id),
        barcode: String(row.barcode),
        productName: String(row.product_name),
        unit: String(row.unit || 'Cái'),
        conversionQty: Math.max(1, toNum(row.conversion_qty || 1)),
        qty: toNum(row.qty),
        returnedQty: toNum(row.returned_qty),
        unitPrice: toNum(row.unit_price),
        unitCostAvg: toNum(row.unit_cost_avg),
        lineTotal: toNum(row.line_total),
        allocations: allocsByItem.get(id) || [],
      });
      itemsByInvoice.set(invId, list);
    }

    const returnItemsByReturn = new Map<
      number,
      {
        invoiceItemId: number;
        productName: string;
        barcode: string;
        qty: number;
        refundSubtotal: number;
      }[]
    >();
    for (const row of returnItemsRes.rows) {
      const retId = toNum(row.return_id);
      const list = returnItemsByReturn.get(retId) || [];
      list.push({
        invoiceItemId: toNum(row.invoice_item_id),
        productName: String(row.product_name),
        barcode: String(row.barcode),
        qty: toNum(row.qty),
        refundSubtotal: toNum(row.refund_subtotal),
      });
      returnItemsByReturn.set(retId, list);
    }

    const returnsByInvoice = new Map<number, ReturnRecord[]>();
    for (const row of returnsRes.rows) {
      const invId = toNum(row.invoice_id);
      const id = toNum(row.id);
      const list = returnsByInvoice.get(invId) || [];
      list.push({
        id,
        invoiceId: invId,
        returnCode: String(row.return_code),
        reason: String(row.reason || ''),
        refundAmount: toNum(row.refund_amount),
        restoredCost: toNum(row.restored_cost),
        createdAt: new Date(String(row.created_at)).toISOString(),
        items: returnItemsByReturn.get(id) || [],
      });
      returnsByInvoice.set(invId, list);
    }

    return invoiceRows.map((row) => {
      const id = toNum(row.id);
      const totalAmount = toNum(row.total_amount);
      const totalCost = toNum(row.total_cost);
      const refundedAmount = toNum(row.refunded_amount);
      const restoredCost = toNum(row.restored_cost);
      const netRevenue = totalAmount - refundedAmount;
      const netProfit = netRevenue - (totalCost - restoredCost);

      return {
        id,
        invoiceCode: String(row.invoice_code),
        subtotal: toNum(row.subtotal),
        discountAmount: toNum(row.discount_amount),
        totalAmount,
        totalCost,
        refundedAmount,
        restoredCost,
        netRevenue,
        netProfit,
        paymentMethod: row.payment_method === 'transfer' ? 'transfer' : 'cash',
        cashReceived: row.cash_received !== null ? toNum(row.cash_received) : null,
        status:
          row.status === 'returned'
            ? 'returned'
            : row.status === 'partial_return'
              ? 'partial_return'
              : 'completed',
        note: String(row.note || ''),
        createdAt: new Date(String(row.created_at)).toISOString(),
        items: itemsByInvoice.get(id) || [],
        returns: returnsByInvoice.get(id) || [],
      };
    });
  }

  async listInvoices(search?: string): Promise<Invoice[]> {
    const q = search?.trim();
    const res = q
      ? await this.pool.query(
          `SELECT DISTINCT inv.* FROM invoices inv
           LEFT JOIN invoice_items ii ON ii.invoice_id = inv.id
           WHERE LOWER(inv.invoice_code) LIKE $1
              OR LOWER(ii.product_name) LIKE $1
              OR LOWER(ii.barcode) LIKE $1
           ORDER BY inv.created_at DESC, inv.id DESC`,
          [`%${q.toLowerCase()}%`],
        )
      : await this.pool.query(`SELECT * FROM invoices ORDER BY created_at DESC, id DESC`);
    return this.hydrateInvoices(res.rows);
  }

  async getInvoiceById(id: number): Promise<Invoice | null> {
    const res = await this.pool.query(`SELECT * FROM invoices WHERE id = $1`, [id]);
    if (res.rows.length === 0) return null;
    const list = await this.hydrateInvoices(res.rows);
    return list[0];
  }

  async createInvoice(input: CreateInvoiceInput): Promise<Invoice> {
    if (!input.items || input.items.length === 0) {
      throw new Error('Giỏ hàng đang trống');
    }

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');

      // Consolidate duplicate (productId, unitId) lines
      const mergedLines = new Map<string, { productId: number; unitId: number | null; qty: number }>();
      for (const item of input.items) {
        if (item.qty <= 0) throw new Error('Số lượng bán phải lớn hơn 0');
        const unitId = item.unitId ? Number(item.unitId) : null;
        const key = `${item.productId}:${unitId ?? 'base'}`;
        const existing = mergedLines.get(key);
        if (existing) {
          existing.qty += Math.floor(item.qty);
        } else {
          mergedLines.set(key, {
            productId: item.productId,
            unitId,
            qty: Math.floor(item.qty),
          });
        }
      }

      let subtotal = 0;
      let totalCost = 0;

      const preparedItems: {
        productId: number;
        barcode: string;
        productName: string;
        unit: string;
        conversionQty: number;
        qty: number;
        unitPrice: number;
        unitCostAvg: number;
        lineTotal: number;
        allocations: {
          batchId: number;
          batchCode: string;
          importDate: string;
          qty: number;
          unitCost: number;
        }[];
      }[] = [];

      for (const line of mergedLines.values()) {
        const { productId, unitId, qty } = line;
        const prodRes = await client.query(`SELECT * FROM products WHERE id = $1 FOR UPDATE`, [
          productId,
        ]);
        if (prodRes.rows.length === 0) {
          throw new Error(`Không tìm thấy sản phẩm #${productId}`);
        }
        const prod = prodRes.rows[0];
        let unitPrice = toNum(prod.sell_price);
        let unitLabel = String(prod.unit || 'Cái');
        let conversionQty = 1;
        let lineBarcode = String(prod.barcode);

        if (unitId !== null) {
          const uRes = await client.query(
            `SELECT * FROM product_units WHERE id = $1 AND product_id = $2`,
            [unitId, productId],
          );
          if (uRes.rows.length === 0) {
            throw new Error(`Không tìm thấy đơn vị bán của "${prod.name}"`);
          }
          const u = uRes.rows[0];
          unitPrice = toNum(u.sell_price);
          unitLabel = String(u.unit_name);
          conversionQty = Math.max(1, toNum(u.conversion_qty));
          if (u.barcode && String(u.barcode).trim()) {
            lineBarcode = String(u.barcode).trim();
          }
        }

        const baseQtyNeeded = qty * conversionQty;

        // FIFO batch selection with row-level lock
        const batchesRes = await client.query(
          `SELECT * FROM inventory_batches
           WHERE product_id = $1 AND remaining_qty > 0
           ORDER BY import_date ASC, id ASC
           FOR UPDATE`,
          [productId],
        );

        const available = batchesRes.rows.reduce((sum, b) => sum + toNum(b.remaining_qty), 0);
        if (available < baseQtyNeeded) {
          throw new Error(
            `Sản phẩm "${prod.name}" không đủ tồn kho (còn ${available} ${prod.unit}, cần ${baseQtyNeeded} ${prod.unit})`,
          );
        }

        let remainingToDeduct = baseQtyNeeded;
        let itemCost = 0;
        const allocations: {
          batchId: number;
          batchCode: string;
          importDate: string;
          qty: number;
          unitCost: number;
        }[] = [];

        for (const batch of batchesRes.rows) {
          if (remainingToDeduct <= 0) break;
          const batchRem = toNum(batch.remaining_qty);
          const take = Math.min(batchRem, remainingToDeduct);
          const unitCost = toNum(batch.import_price);

          await client.query(
            `UPDATE inventory_batches SET remaining_qty = remaining_qty - $1 WHERE id = $2`,
            [take, toNum(batch.id)],
          );

          allocations.push({
            batchId: toNum(batch.id),
            batchCode: String(batch.batch_code),
            importDate: toDateOnly(batch.import_date),
            qty: take,
            unitCost,
          });

          itemCost += take * unitCost;
          remainingToDeduct -= take;
        }

        const lineTotal = unitPrice * qty;
        subtotal += lineTotal;
        totalCost += itemCost;

        preparedItems.push({
          productId,
          barcode: lineBarcode,
          productName: String(prod.name),
          unit: unitLabel,
          conversionQty,
          qty,
          unitPrice,
          unitCostAvg: Math.round(itemCost / qty),
          lineTotal,
          allocations,
        });
      }

      const discountAmount = Math.max(0, Math.min(subtotal, Math.round(input.discountAmount || 0)));
      const totalAmount = Math.max(0, subtotal - discountAmount);
      const invoiceCode = generateInvoiceCode();

      const invRes = await client.query(
        `INSERT INTO invoices (
           invoice_code, subtotal, discount_amount, total_amount, total_cost,
           payment_method, cash_received, status, note
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'completed', $8)
         RETURNING id`,
        [
          invoiceCode,
          subtotal,
          discountAmount,
          totalAmount,
          totalCost,
          input.paymentMethod === 'transfer' ? 'transfer' : 'cash',
          input.cashReceived ?? null,
          input.note || '',
        ],
      );
      const invoiceId = toNum(invRes.rows[0].id);

      for (const item of preparedItems) {
        const itemRes = await client.query(
          `INSERT INTO invoice_items (
             invoice_id, product_id, barcode, product_name, unit, conversion_qty,
             qty, returned_qty, unit_price, unit_cost_avg, line_total
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, 0, $8, $9, $10)
           RETURNING id`,
          [
            invoiceId,
            item.productId,
            item.barcode,
            item.productName,
            item.unit,
            item.conversionQty,
            item.qty,
            item.unitPrice,
            item.unitCostAvg,
            item.lineTotal,
          ],
        );
        const invoiceItemId = toNum(itemRes.rows[0].id);

        for (const alloc of item.allocations) {
          await client.query(
            `INSERT INTO invoice_item_batches (
               invoice_item_id, batch_id, batch_code, import_date, qty, returned_qty, unit_cost
             ) VALUES ($1, $2, $3, $4, $5, 0, $6)`,
            [
              invoiceItemId,
              alloc.batchId,
              alloc.batchCode,
              alloc.importDate,
              alloc.qty,
              alloc.unitCost,
            ],
          );
        }
      }

      await client.query('COMMIT');
      const created = await this.getInvoiceById(invoiceId);
      if (!created) throw new Error('Không thể tải hóa đơn vừa tạo');
      return created;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async createReturn(invoiceId: number, input: CreateReturnInput): Promise<Invoice> {
    if (!input.items || input.items.length === 0) {
      throw new Error('Chưa chọn sản phẩm nào để trả hàng');
    }

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');

      const invRes = await client.query(`SELECT * FROM invoices WHERE id = $1 FOR UPDATE`, [
        invoiceId,
      ]);
      if (invRes.rows.length === 0) throw new Error('Không tìm thấy hóa đơn');
      const inv = invRes.rows[0];

      const subtotal = toNum(inv.subtotal);
      const totalAmount = toNum(inv.total_amount);
      const prevRefunded = toNum(inv.refunded_amount);
      const maxRefundable = Math.max(0, totalAmount - prevRefunded);
      const effectiveRatio = subtotal > 0 ? totalAmount / subtotal : 1;

      let totalRestoredCost = 0;
      let calculatedRefund = 0;
      const returnLineRecords: {
        invoiceItemId: number;
        productName: string;
        barcode: string;
        qty: number;
        refundSubtotal: number;
      }[] = [];

      for (const reqItem of input.items) {
        const retQty = Math.floor(reqItem.qty);
        if (retQty <= 0) continue;

        const itemRes = await client.query(
          `SELECT * FROM invoice_items WHERE id = $1 AND invoice_id = $2 FOR UPDATE`,
          [reqItem.invoiceItemId, invoiceId],
        );
        if (itemRes.rows.length === 0) {
          throw new Error(`Không tìm thấy dòng sản phẩm #${reqItem.invoiceItemId} trong hóa đơn`);
        }
        const itemRow = itemRes.rows[0];
        const canReturn = toNum(itemRow.qty) - toNum(itemRow.returned_qty);
        if (retQty > canReturn) {
          throw new Error(
            `Sản phẩm "${itemRow.product_name}" chỉ còn thể trả tối đa ${canReturn} ${itemRow.unit}`,
          );
        }

        // Restore batches in reverse order (LIFO of what was allocated) in base units
        const conversionQty = Math.max(1, toNum(itemRow.conversion_qty || 1));
        const allocsRes = await client.query(
          `SELECT * FROM invoice_item_batches
           WHERE invoice_item_id = $1 AND (qty - returned_qty) > 0
           ORDER BY id DESC
           FOR UPDATE`,
          [reqItem.invoiceItemId],
        );

        let leftToRestore = retQty * conversionQty;
        for (const alloc of allocsRes.rows) {
          if (leftToRestore <= 0) break;
          const allocReturnable = toNum(alloc.qty) - toNum(alloc.returned_qty);
          const restore = Math.min(allocReturnable, leftToRestore);

          await client.query(
            `UPDATE invoice_item_batches SET returned_qty = returned_qty + $1 WHERE id = $2`,
            [restore, toNum(alloc.id)],
          );

          if (alloc.batch_id !== null) {
            await client.query(
              `UPDATE inventory_batches SET remaining_qty = remaining_qty + $1 WHERE id = $2`,
              [restore, toNum(alloc.batch_id)],
            );
          }

          totalRestoredCost += restore * toNum(alloc.unit_cost);
          leftToRestore -= restore;
        }

        await client.query(
          `UPDATE invoice_items SET returned_qty = returned_qty + $1 WHERE id = $2`,
          [retQty, reqItem.invoiceItemId],
        );

        const lineRefund = Math.round(retQty * toNum(itemRow.unit_price) * effectiveRatio);
        calculatedRefund += lineRefund;
        returnLineRecords.push({
          invoiceItemId: reqItem.invoiceItemId,
          productName: String(itemRow.product_name),
          barcode: String(itemRow.barcode),
          qty: retQty,
          refundSubtotal: lineRefund,
        });
      }

      if (returnLineRecords.length === 0) {
        throw new Error('Số lượng trả hàng phải lớn hơn 0');
      }

      // Check whether every item in this invoice is now fully returned
      const checkRes = await client.query(
        `SELECT SUM(qty) AS total_qty, SUM(returned_qty) AS total_returned
         FROM invoice_items WHERE invoice_id = $1`,
        [invoiceId],
      );
      const allReturned =
        toNum(checkRes.rows[0].total_qty) > 0 &&
        toNum(checkRes.rows[0].total_qty) === toNum(checkRes.rows[0].total_returned);

      let refundAmount =
        input.refundAmount !== undefined
          ? Math.max(0, Math.min(maxRefundable, Math.round(input.refundAmount)))
          : allReturned
            ? maxRefundable
            : Math.min(maxRefundable, calculatedRefund);

      const retRes = await client.query(
        `INSERT INTO returns (invoice_id, return_code, reason, refund_amount, restored_cost)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id`,
        [invoiceId, generateReturnCode(), input.reason || '', refundAmount, totalRestoredCost],
      );
      const returnId = toNum(retRes.rows[0].id);

      for (const line of returnLineRecords) {
        await client.query(
          `INSERT INTO return_items (return_id, invoice_item_id, product_name, barcode, qty, refund_subtotal)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [
            returnId,
            line.invoiceItemId,
            line.productName,
            line.barcode,
            line.qty,
            line.refundSubtotal,
          ],
        );
      }

      await client.query(
        `UPDATE invoices
         SET refunded_amount = refunded_amount + $1,
             restored_cost = restored_cost + $2,
             status = $3
         WHERE id = $4`,
        [refundAmount, totalRestoredCost, allReturned ? 'returned' : 'partial_return', invoiceId],
      );

      await client.query('COMMIT');
      const updated = await this.getInvoiceById(invoiceId);
      if (!updated) throw new Error('Không thể tải lại hóa đơn sau khi trả hàng');
      return updated;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async seedDemoDataIfEmpty(): Promise<boolean> {
    const check = await this.pool.query(`SELECT COUNT(*)::int AS cnt FROM products`);
    if (toNum(check.rows[0].cnt) > 0) return false;
    await seedSampleRetailData(this);
    return true;
  }
}

export async function seedSampleRetailData(repo: DbRepository): Promise<void> {
  const daysAgo = (n: number) => {
    const d = new Date();
    d.setDate(d.getDate() - n);
    return formatDateISO(d);
  };

  const p1 = await repo.createProduct({
    barcode: '8934588012112',
    name: 'Nước suối Aquafina 500ml',
    unit: 'Chai',
    sellPrice: 6000,
    lowStockThreshold: 12,
    initialQty: 24,
    importPrice: 3200,
    importDate: daysAgo(18),
    batchCode: 'LO-AQUA-01',
    note: 'Đợt nhập đầu tháng',
  });
  await repo.addBatch(p1.id, {
    batchCode: 'LO-AQUA-02',
    importDate: daysAgo(4),
    importPrice: 3600,
    qty: 24,
    note: 'Đợt nhập mới giá nhà cung cấp tăng nhẹ',
  });

  const p2 = await repo.createProduct({
    barcode: '8934673101234',
    name: 'Sữa tươi Vinamilk 1L có đường',
    unit: 'Hộp',
    sellPrice: 36000,
    lowStockThreshold: 6,
    initialQty: 12,
    importPrice: 28000,
    importDate: daysAgo(12),
    batchCode: 'LO-VNM-01',
  });
  await repo.addBatch(p2.id, {
    batchCode: 'LO-VNM-02',
    importDate: daysAgo(2),
    importPrice: 31500,
    qty: 10,
    note: 'Giá nhập tăng do khuyến mãi đợt cũ hết hạn',
  });

  const p3 = await repo.createProduct({
    barcode: '8934563138165',
    name: 'Mì Hảo Hảo Tôm Chua Cay',
    unit: 'Gói',
    sellPrice: 5000,
    lowStockThreshold: 20,
    initialQty: 60,
    importPrice: 3500,
    importDate: daysAgo(10),
    batchCode: 'LO-HH-01',
  });

  const p4 = await repo.createProduct({
    barcode: '8935049500118',
    name: 'Nước ngọt Coca-Cola lon 320ml',
    unit: 'Lon',
    sellPrice: 12000,
    lowStockThreshold: 10,
    initialQty: 18,
    importPrice: 8200,
    importDate: daysAgo(9),
    batchCode: 'LO-COCA-01',
  });

  const p5 = await repo.createProduct({
    barcode: '8934868110224',
    name: 'Dầu ăn Tường An 1L',
    unit: 'Chai',
    sellPrice: 54000,
    lowStockThreshold: 5,
    initialQty: 14,
    importPrice: 44000,
    importDate: daysAgo(28),
    batchCode: 'LO-TA-01',
  });

  const p6 = await repo.createProduct({
    barcode: '8936036020885',
    name: 'Cà phê hòa tan G7 3in1 (Hộp 18 gói)',
    unit: 'Hộp',
    sellPrice: 68000,
    lowStockThreshold: 5,
    initialQty: 5,
    importPrice: 52000,
    importDate: daysAgo(7),
    batchCode: 'LO-G7-01',
  });

  // Create a few sample sales so FIFO & AI analytics show real metrics right away
  await repo.createInvoice({
    items: [
      { productId: p1.id, qty: 18 },
      { productId: p3.id, qty: 15 },
    ],
    discountAmount: 5000,
    paymentMethod: 'cash',
    cashReceived: 200000,
    note: 'Khách mua sỉ nhỏ',
  });

  const inv2 = await repo.createInvoice({
    items: [
      { productId: p2.id, qty: 6 },
      { productId: p4.id, qty: 10 },
      { productId: p6.id, qty: 3 },
    ],
    discountAmount: 10000,
    paymentMethod: 'transfer',
    note: 'Khách chuyển khoản',
  });

  // Demonstrate a partial return on inv2
  const firstItem = inv2.items.find((i) => i.productId === p4.id);
  if (firstItem) {
    await repo.createReturn(inv2.id, {
      items: [{ invoiceItemId: firstItem.id, qty: 2 }],
      reason: 'Khách đổi bớt số lượng',
    });
  }

  await repo.createInvoice({
    items: [
      { productId: p1.id, qty: 10 },
      { productId: p2.id, qty: 8 },
      { productId: p3.id, qty: 20 },
    ],
    discountAmount: 0,
    paymentMethod: 'cash',
    cashReceived: 500000,
  });
}
