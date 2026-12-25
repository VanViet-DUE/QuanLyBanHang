import fs from 'node:fs';
import path from 'node:path';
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
import { seedSampleRetailData } from './postgres.js';

interface StoredProduct {
  id: number;
  barcode: string;
  name: string;
  unit: string;
  sellPrice: number;
  lowStockThreshold: number;
  createdAt: string;
  updatedAt: string;
}

interface LocalDbState {
  nextId: number;
  users?: StoredUser[];
  products: StoredProduct[];
  units?: ProductUnit[];
  batches: ProductBatch[];
  invoices: Invoice[];
}

export class LocalJsonRepository implements DbRepository {
  public readonly mode = 'local' as const;
  private filePath: string;
  private state: LocalDbState = {
    nextId: 1,
    users: [],
    products: [],
    units: [],
    batches: [],
    invoices: [],
  };

  constructor(dataDir: string = path.resolve(process.cwd(), 'data')) {
    fs.mkdirSync(dataDir, { recursive: true });
    this.filePath = path.join(dataDir, 'local-store.json');
  }

  private allocId(): number {
    const id = this.state.nextId;
    this.state.nextId += 1;
    return id;
  }

  private save(): void {
    fs.writeFileSync(this.filePath, JSON.stringify(this.state, null, 2), 'utf8');
  }

  async init(): Promise<void> {
    if (fs.existsSync(this.filePath)) {
      try {
        const raw = fs.readFileSync(this.filePath, 'utf8');
        this.state = JSON.parse(raw) as LocalDbState;
      } catch {
        // Re-initialize if corrupt
      }
    }
    if (!this.state.users || this.state.users.length === 0) {
      const { username, password } = getDefaultAdminCredentials();
      this.state.users = [
        {
          id: this.allocId(),
          username,
          fullName: 'Chủ cửa hàng',
          role: 'admin',
          passwordHash: hashPassword(password),
        },
      ];
    }
    this.save();
  }

  async findUserByUsername(username: string): Promise<StoredUser | null> {
    const q = username.trim().toLowerCase();
    return (this.state.users || []).find((u) => u.username.toLowerCase() === q) || null;
  }

  async findUserById(id: number): Promise<StoredUser | null> {
    return (this.state.users || []).find((u) => u.id === id) || null;
  }

  async updateUserPassword(id: number, newPasswordHash: string): Promise<void> {
    const user = (this.state.users || []).find((u) => u.id === id);
    if (!user) throw new Error('Không tìm thấy tài khoản');
    user.passwordHash = newPasswordHash;
    this.save();
  }

  private toProduct(p: StoredProduct): Product {
    const batches = this.state.batches.filter((b) => b.productId === p.id);
    const units = (this.state.units || []).filter((u) => u.productId === p.id);
    return buildProductSummary(p, batches, units);
  }

  async listProducts(search?: string): Promise<Product[]> {
    const q = search?.trim().toLowerCase();
    const list = this.state.products
      .filter((p) => !q || p.name.toLowerCase().includes(q) || p.barcode.toLowerCase().includes(q))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.id - a.id);
    return list.map((p) => this.toProduct(p));
  }

  async getProductById(id: number): Promise<Product | null> {
    const p = this.state.products.find((x) => x.id === id);
    return p ? this.toProduct(p) : null;
  }

  async getProductByBarcode(barcode: string): Promise<Product | null> {
    const trimmed = barcode.trim();
    const direct = this.state.products.find((x) => x.barcode === trimmed);
    if (direct) return this.toProduct(direct);
    const unitMatch = (this.state.units || []).find((u) => u.barcode && u.barcode === trimmed);
    if (unitMatch) {
      const prod = this.state.products.find((x) => x.id === unitMatch.productId);
      return prod ? this.toProduct(prod) : null;
    }
    return null;
  }

  async createProduct(input: CreateProductInput): Promise<Product> {
    const barcode = input.barcode.trim();
    if (this.state.products.some((p) => p.barcode === barcode)) {
      throw new Error(`Mã sản phẩm "${barcode}" đã tồn tại. Hãy dùng chức năng Nhập thêm hàng.`);
    }

    const now = new Date().toISOString();
    const prod: StoredProduct = {
      id: this.allocId(),
      barcode,
      name: input.name.trim(),
      unit: (input.unit || 'Cái').trim() || 'Cái',
      sellPrice: input.sellPrice,
      lowStockThreshold: input.lowStockThreshold ?? 5,
      createdAt: now,
      updatedAt: now,
    };
    this.state.products.push(prod);

    if (input.units && input.units.length > 0) {
      if (!this.state.units) this.state.units = [];
      for (const u of input.units) {
        const unitName = String(u.unitName || '').trim();
        const conversionQty = Math.floor(Number(u.conversionQty || 0));
        if (!unitName || conversionQty <= 1) continue;
        this.state.units.push({
          id: this.allocId(),
          productId: prod.id,
          unitName,
          conversionQty,
          sellPrice: Number(u.sellPrice || 0),
          barcode: String(u.barcode || '').trim(),
        });
      }
    }

    if (input.initialQty > 0) {
      const importDate = input.importDate || formatDateISO();
      this.state.batches.push({
        id: this.allocId(),
        productId: prod.id,
        batchCode: input.batchCode?.trim() || generateBatchCode(importDate),
        importDate,
        importPrice: input.importPrice,
        initialQty: input.initialQty,
        remainingQty: input.initialQty,
        note: input.note || '',
        createdAt: now,
      });
    }

    this.save();
    return this.toProduct(prod);
  }

  async updateProduct(id: number, input: UpdateProductInput): Promise<Product> {
    const prod = this.state.products.find((p) => p.id === id);
    if (!prod) throw new Error('Không tìm thấy sản phẩm');

    if (input.barcode !== undefined) {
      const nextCode = input.barcode.trim();
      if (this.state.products.some((p) => p.id !== id && p.barcode === nextCode)) {
        throw new Error(`Mã sản phẩm "${nextCode}" đã được dùng bởi sản phẩm khác`);
      }
      prod.barcode = nextCode;
    }
    if (input.name !== undefined) prod.name = input.name.trim();
    if (input.unit !== undefined) prod.unit = input.unit.trim() || 'Cái';
    if (input.sellPrice !== undefined) prod.sellPrice = input.sellPrice;
    if (input.lowStockThreshold !== undefined) prod.lowStockThreshold = input.lowStockThreshold;
    if (input.units !== undefined) {
      this.state.units = (this.state.units || []).filter((u) => u.productId !== id);
      for (const u of input.units) {
        const unitName = String(u.unitName || '').trim();
        const conversionQty = Math.floor(Number(u.conversionQty || 0));
        if (!unitName || conversionQty <= 1) continue;
        this.state.units.push({
          id: this.allocId(),
          productId: id,
          unitName,
          conversionQty,
          sellPrice: Number(u.sellPrice || 0),
          barcode: String(u.barcode || '').trim(),
        });
      }
    }
    prod.updatedAt = new Date().toISOString();

    this.save();
    return this.toProduct(prod);
  }

  async deleteProduct(id: number): Promise<void> {
    this.state.products = this.state.products.filter((p) => p.id !== id);
    this.state.units = (this.state.units || []).filter((u) => u.productId !== id);
    this.state.batches = this.state.batches.filter((b) => b.productId !== id);
    this.save();
  }

  async addBatch(productId: number, input: AddBatchInput): Promise<Product> {
    const prod = this.state.products.find((p) => p.id === productId);
    if (!prod) throw new Error('Không tìm thấy sản phẩm');

    const now = new Date().toISOString();
    const importDate = input.importDate || formatDateISO();
    this.state.batches.push({
      id: this.allocId(),
      productId,
      batchCode: input.batchCode?.trim() || generateBatchCode(importDate),
      importDate,
      importPrice: input.importPrice,
      initialQty: input.qty,
      remainingQty: input.qty,
      note: input.note || '',
      createdAt: now,
    });

    if (input.newSellPrice !== undefined && input.newSellPrice >= 0) {
      prod.sellPrice = input.newSellPrice;
    }
    prod.updatedAt = now;
    this.save();
    return this.toProduct(prod);
  }

  async updateBatch(batchId: number, input: UpdateBatchInput): Promise<Product> {
    const batch = this.state.batches.find((b) => b.id === batchId);
    if (!batch) throw new Error('Không tìm thấy lô hàng cần sửa');
    const prod = this.state.products.find((p) => p.id === batch.productId);
    if (!prod) throw new Error('Không tìm thấy sản phẩm của lô hàng');

    if (input.batchCode !== undefined && input.batchCode.trim()) {
      batch.batchCode = input.batchCode.trim();
    }
    if (input.importDate !== undefined && input.importDate.trim()) {
      batch.importDate = input.importDate.trim();
    }
    if (input.importPrice !== undefined) {
      if (input.importPrice < 0) throw new Error('Giá nhập không hợp lệ');
      batch.importPrice = input.importPrice;
    }
    if (input.initialQty !== undefined) {
      if (input.initialQty < 0) throw new Error('Số lượng nhập không hợp lệ');
      batch.initialQty = Math.floor(input.initialQty);
    }
    if (input.remainingQty !== undefined) {
      if (input.remainingQty < 0) throw new Error('Số lượng còn lại không hợp lệ');
      batch.remainingQty = Math.floor(input.remainingQty);
      if (batch.remainingQty > batch.initialQty) {
        batch.initialQty = batch.remainingQty;
      }
    }
    if (input.note !== undefined) {
      batch.note = input.note.trim();
    }

    prod.updatedAt = new Date().toISOString();
    this.save();
    return this.toProduct(prod);
  }

  async listInvoices(search?: string): Promise<Invoice[]> {
    const q = search?.trim().toLowerCase();
    return this.state.invoices
      .filter((inv) => {
        if (!q) return true;
        return (
          inv.invoiceCode.toLowerCase().includes(q) ||
          inv.items.some(
            (i) => i.productName.toLowerCase().includes(q) || i.barcode.toLowerCase().includes(q),
          )
        );
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id - a.id);
  }

  async getInvoiceById(id: number): Promise<Invoice | null> {
    return this.state.invoices.find((inv) => inv.id === id) || null;
  }

  async createInvoice(input: CreateInvoiceInput): Promise<Invoice> {
    if (!input.items || input.items.length === 0) {
      throw new Error('Giỏ hàng đang trống');
    }

    const mergedLines = new Map<string, { productId: number; unitId: number | null; qty: number }>();
    for (const item of input.items) {
      if (item.qty <= 0) throw new Error('Số lượng bán phải lớn hơn 0');
      const unitId = item.unitId ? Number(item.unitId) : null;
      const key = `${item.productId}:${unitId ?? 'base'}`;
      const existing = mergedLines.get(key);
      if (existing) existing.qty += Math.floor(item.qty);
      else mergedLines.set(key, { productId: item.productId, unitId, qty: Math.floor(item.qty) });
    }

    // Validate total base-unit stock across all lines per product before mutating
    const neededByProduct = new Map<number, number>();
    for (const line of mergedLines.values()) {
      const prod = this.state.products.find((p) => p.id === line.productId);
      if (!prod) throw new Error(`Không tìm thấy sản phẩm #${line.productId}`);
      let conv = 1;
      if (line.unitId !== null) {
        const u = (this.state.units || []).find(
          (x) => x.id === line.unitId && x.productId === line.productId,
        );
        if (!u) throw new Error(`Không tìm thấy đơn vị bán của "${prod.name}"`);
        conv = u.conversionQty;
      }
      neededByProduct.set(
        line.productId,
        (neededByProduct.get(line.productId) || 0) + line.qty * conv,
      );
    }

    for (const [productId, baseNeeded] of neededByProduct.entries()) {
      const prod = this.state.products.find((p) => p.id === productId)!;
      const avail = this.state.batches
        .filter((b) => b.productId === productId && b.remainingQty > 0)
        .reduce((s, b) => s + b.remainingQty, 0);
      if (avail < baseNeeded) {
        throw new Error(
          `Sản phẩm "${prod.name}" không đủ tồn kho (còn ${avail} ${prod.unit}, cần ${baseNeeded} ${prod.unit})`,
        );
      }
    }

    let subtotal = 0;
    let totalCost = 0;
    const invoiceItems: InvoiceItem[] = [];

    for (const line of mergedLines.values()) {
      const { productId, unitId, qty } = line;
      const prod = this.state.products.find((p) => p.id === productId)!;
      const chosenUnit =
        unitId !== null
          ? (this.state.units || []).find((u) => u.id === unitId && u.productId === productId)
          : undefined;
      const unitLabel = chosenUnit ? chosenUnit.unitName : prod.unit;
      const conversionQty = chosenUnit ? chosenUnit.conversionQty : 1;
      const unitPrice = chosenUnit ? chosenUnit.sellPrice : prod.sellPrice;
      const lineBarcode = chosenUnit?.barcode ? chosenUnit.barcode : prod.barcode;

      const fifoBatches = this.state.batches
        .filter((b) => b.productId === productId && b.remainingQty > 0)
        .sort((a, b) => {
          if (a.importDate !== b.importDate) return a.importDate.localeCompare(b.importDate);
          return a.id - b.id;
        });

      let left = qty * conversionQty;
      let itemCost = 0;
      const allocations: InvoiceItemBatchAllocation[] = [];

      for (const batch of fifoBatches) {
        if (left <= 0) break;
        const take = Math.min(batch.remainingQty, left);
        batch.remainingQty -= take;
        itemCost += take * batch.importPrice;
        allocations.push({
          id: this.allocId(),
          batchId: batch.id,
          batchCode: batch.batchCode,
          importDate: batch.importDate,
          qty: take,
          returnedQty: 0,
          unitCost: batch.importPrice,
        });
        left -= take;
      }

      const lineTotal = unitPrice * qty;
      subtotal += lineTotal;
      totalCost += itemCost;

      invoiceItems.push({
        id: this.allocId(),
        productId: prod.id,
        barcode: lineBarcode,
        productName: prod.name,
        unit: unitLabel,
        conversionQty,
        qty,
        returnedQty: 0,
        unitPrice,
        unitCostAvg: Math.round(itemCost / qty),
        lineTotal,
        allocations,
      });
    }

    const discountAmount = Math.max(0, Math.min(subtotal, Math.round(input.discountAmount || 0)));
    const totalAmount = Math.max(0, subtotal - discountAmount);

    const invoice: Invoice = {
      id: this.allocId(),
      invoiceCode: generateInvoiceCode(),
      subtotal,
      discountAmount,
      totalAmount,
      totalCost,
      refundedAmount: 0,
      restoredCost: 0,
      netRevenue: totalAmount,
      netProfit: totalAmount - totalCost,
      paymentMethod: input.paymentMethod === 'transfer' ? 'transfer' : 'cash',
      cashReceived: input.cashReceived ?? null,
      status: 'completed',
      note: input.note || '',
      createdAt: new Date().toISOString(),
      items: invoiceItems,
      returns: [],
    };

    this.state.invoices.push(invoice);
    this.save();
    return invoice;
  }

  async createReturn(invoiceId: number, input: CreateReturnInput): Promise<Invoice> {
    const inv = this.state.invoices.find((x) => x.id === invoiceId);
    if (!inv) throw new Error('Không tìm thấy hóa đơn');
    if (!input.items || input.items.length === 0) {
      throw new Error('Chưa chọn sản phẩm nào để trả hàng');
    }

    // Validate first
    for (const req of input.items) {
      const qty = Math.floor(req.qty);
      if (qty <= 0) continue;
      const item = inv.items.find((i) => i.id === req.invoiceItemId);
      if (!item) throw new Error(`Không tìm thấy dòng sản phẩm #${req.invoiceItemId}`);
      const canReturn = item.qty - item.returnedQty;
      if (qty > canReturn) {
        throw new Error(`Sản phẩm "${item.productName}" chỉ còn thể trả tối đa ${canReturn}`);
      }
    }

    const maxRefundable = Math.max(0, inv.totalAmount - inv.refundedAmount);
    const effectiveRatio = inv.subtotal > 0 ? inv.totalAmount / inv.subtotal : 1;

    let restoredCost = 0;
    let calculatedRefund = 0;
    const returnItems: ReturnRecord['items'] = [];

    for (const req of input.items) {
      const qty = Math.floor(req.qty);
      if (qty <= 0) continue;
      const item = inv.items.find((i) => i.id === req.invoiceItemId)!;

      // Restore batches in reverse order of allocation (in base units)
      const conv = Math.max(1, item.conversionQty || 1);
      let left = qty * conv;
      const revAllocs = [...item.allocations].reverse();
      for (const alloc of revAllocs) {
        if (left <= 0) break;
        const returnable = alloc.qty - alloc.returnedQty;
        if (returnable <= 0) continue;
        const restore = Math.min(returnable, left);
        alloc.returnedQty += restore;
        const batch = this.state.batches.find((b) => b.id === alloc.batchId);
        if (batch) {
          batch.remainingQty += restore;
        }
        restoredCost += restore * alloc.unitCost;
        left -= restore;
      }

      item.returnedQty += qty;
      const lineRefund = Math.round(qty * item.unitPrice * effectiveRatio);
      calculatedRefund += lineRefund;
      returnItems.push({
        invoiceItemId: item.id,
        productName: item.productName,
        barcode: item.barcode,
        qty,
        refundSubtotal: lineRefund,
      });
    }

    if (returnItems.length === 0) {
      throw new Error('Số lượng trả hàng phải lớn hơn 0');
    }

    const allReturned = inv.items.every((i) => i.returnedQty >= i.qty);
    const refundAmount =
      input.refundAmount !== undefined
        ? Math.max(0, Math.min(maxRefundable, Math.round(input.refundAmount)))
        : allReturned
          ? maxRefundable
          : Math.min(maxRefundable, calculatedRefund);

    const record: ReturnRecord = {
      id: this.allocId(),
      invoiceId: inv.id,
      returnCode: generateReturnCode(),
      reason: input.reason || '',
      refundAmount,
      restoredCost,
      createdAt: new Date().toISOString(),
      items: returnItems,
    };

    inv.returns.unshift(record);
    inv.refundedAmount += refundAmount;
    inv.restoredCost += restoredCost;
    inv.netRevenue = inv.totalAmount - inv.refundedAmount;
    inv.netProfit = inv.netRevenue - (inv.totalCost - inv.restoredCost);
    inv.status = allReturned ? 'returned' : 'partial_return';

    this.save();
    return inv;
  }

  async seedDemoDataIfEmpty(): Promise<boolean> {
    if (this.state.products.length > 0) return false;
    await seedSampleRetailData(this);
    return true;
  }
}
