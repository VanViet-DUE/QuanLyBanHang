import 'dotenv/config';
import cors from 'cors';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import type { ReportPeriod } from '../shared/types.js';
import { generateProductCode } from './db/helpers.js';
import { getDb } from './db/index.js';
import { answerAiQuestion, buildAnalyticsReport } from './services/aiAnalytics.js';

const app = express();
const PORT = Number(process.env.PORT || 3001);

app.use(cors());
app.use(express.json({ limit: '2mb' }));

function getErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return 'Đã xảy ra lỗi không xác định';
}

app.get('/api/health', async (_req, res) => {
  try {
    const db = await getDb();
    res.json({ ok: true, dbMode: db.mode });
  } catch (err) {
    res.status(500).json({ ok: false, error: getErrorMessage(err) });
  }
});

// Products & Batches
app.get('/api/products', async (req, res) => {
  try {
    const db = await getDb();
    const q = typeof req.query.q === 'string' ? req.query.q : undefined;
    const products = await db.listProducts(q);
    res.json({ products, dbMode: db.mode });
  } catch (err) {
    res.status(500).json({ error: getErrorMessage(err) });
  }
});

app.get('/api/products/barcode/:barcode', async (req, res) => {
  try {
    const db = await getDb();
    const product = await db.getProductByBarcode(req.params.barcode);
    res.json({ found: Boolean(product), product });
  } catch (err) {
    res.status(500).json({ error: getErrorMessage(err) });
  }
});

app.post('/api/products', async (req, res) => {
  try {
    const db = await getDb();
    const {
      barcode,
      name,
      unit,
      sellPrice,
      lowStockThreshold,
      initialQty,
      importPrice,
      importDate,
      batchCode,
      note,
    } = req.body;

    const finalBarcode = barcode && String(barcode).trim() ? String(barcode).trim() : generateProductCode();
    if (!name || !String(name).trim()) {
      return res.status(400).json({ error: 'Vui lòng nhập tên sản phẩm' });
    }
    if (Number(sellPrice) < 0 || Number.isNaN(Number(sellPrice))) {
      return res.status(400).json({ error: 'Giá bán không hợp lệ' });
    }
    if (Number(initialQty) < 0 || Number.isNaN(Number(initialQty))) {
      return res.status(400).json({ error: 'Số lượng nhập không hợp lệ' });
    }
    if (Number(importPrice) < 0 || Number.isNaN(Number(importPrice))) {
      return res.status(400).json({ error: 'Giá nhập không hợp lệ' });
    }

    const product = await db.createProduct({
      barcode: finalBarcode,
      name: String(name),
      unit: unit ? String(unit) : 'Cái',
      sellPrice: Number(sellPrice),
      lowStockThreshold: lowStockThreshold !== undefined ? Number(lowStockThreshold) : 5,
      initialQty: Number(initialQty || 0),
      importPrice: Number(importPrice || 0),
      importDate: importDate ? String(importDate) : new Date().toISOString().slice(0, 10),
      batchCode: batchCode ? String(batchCode) : undefined,
      note: note ? String(note) : '',
    });
    res.status(201).json({ product });
  } catch (err) {
    res.status(400).json({ error: getErrorMessage(err) });
  }
});

app.put('/api/products/:id', async (req, res) => {
  try {
    const db = await getDb();
    const id = Number(req.params.id);
    const product = await db.updateProduct(id, {
      barcode: req.body.barcode,
      name: req.body.name,
      unit: req.body.unit,
      sellPrice: req.body.sellPrice !== undefined ? Number(req.body.sellPrice) : undefined,
      lowStockThreshold:
        req.body.lowStockThreshold !== undefined ? Number(req.body.lowStockThreshold) : undefined,
    });
    res.json({ product });
  } catch (err) {
    res.status(400).json({ error: getErrorMessage(err) });
  }
});

app.delete('/api/products/:id', async (req, res) => {
  try {
    const db = await getDb();
    await db.deleteProduct(Number(req.params.id));
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: getErrorMessage(err) });
  }
});

app.post('/api/products/:id/batches', async (req, res) => {
  try {
    const db = await getDb();
    const id = Number(req.params.id);
    const { batchCode, importDate, importPrice, qty, newSellPrice, note } = req.body;

    if (Number(qty) <= 0 || Number.isNaN(Number(qty))) {
      return res.status(400).json({ error: 'Số lượng nhập thêm phải lớn hơn 0' });
    }
    if (Number(importPrice) < 0 || Number.isNaN(Number(importPrice))) {
      return res.status(400).json({ error: 'Giá nhập không hợp lệ' });
    }

    const product = await db.addBatch(id, {
      batchCode: batchCode ? String(batchCode) : undefined,
      importDate: importDate ? String(importDate) : new Date().toISOString().slice(0, 10),
      importPrice: Number(importPrice),
      qty: Math.floor(Number(qty)),
      newSellPrice:
        newSellPrice !== undefined && newSellPrice !== '' ? Number(newSellPrice) : undefined,
      note: note ? String(note) : '',
    });
    res.status(201).json({ product });
  } catch (err) {
    res.status(400).json({ error: getErrorMessage(err) });
  }
});

// Invoices & Returns
app.get('/api/invoices', async (req, res) => {
  try {
    const db = await getDb();
    const q = typeof req.query.q === 'string' ? req.query.q : undefined;
    const invoices = await db.listInvoices(q);
    res.json({ invoices });
  } catch (err) {
    res.status(500).json({ error: getErrorMessage(err) });
  }
});

app.get('/api/invoices/:id', async (req, res) => {
  try {
    const db = await getDb();
    const invoice = await db.getInvoiceById(Number(req.params.id));
    if (!invoice) return res.status(404).json({ error: 'Không tìm thấy hóa đơn' });
    res.json({ invoice });
  } catch (err) {
    res.status(500).json({ error: getErrorMessage(err) });
  }
});

app.post('/api/invoices', async (req, res) => {
  try {
    const db = await getDb();
    const { items, discountAmount, paymentMethod, cashReceived, note } = req.body;
    const invoice = await db.createInvoice({
      items,
      discountAmount: Number(discountAmount || 0),
      paymentMethod: paymentMethod === 'transfer' ? 'transfer' : 'cash',
      cashReceived:
        cashReceived !== undefined && cashReceived !== null && cashReceived !== ''
          ? Number(cashReceived)
          : null,
      note: note ? String(note) : '',
    });
    res.status(201).json({ invoice });
  } catch (err) {
    res.status(400).json({ error: getErrorMessage(err) });
  }
});

app.post('/api/invoices/:id/returns', async (req, res) => {
  try {
    const db = await getDb();
    const invoiceId = Number(req.params.id);
    const { items, refundAmount, reason } = req.body;
    const invoice = await db.createReturn(invoiceId, {
      items,
      refundAmount:
        refundAmount !== undefined && refundAmount !== '' ? Number(refundAmount) : undefined,
      reason: reason ? String(reason) : '',
    });
    res.status(201).json({ invoice });
  } catch (err) {
    res.status(400).json({ error: getErrorMessage(err) });
  }
});

// Reports & Built-in Smart AI Evaluation
app.get('/api/reports/analytics', async (req, res) => {
  try {
    const db = await getDb();
    const rawPeriod = String(req.query.period || '30d');
    const period: ReportPeriod =
      rawPeriod === 'today' || rawPeriod === '7d' || rawPeriod === '30d' || rawPeriod === 'all'
        ? rawPeriod
        : '30d';
    const [products, invoices] = await Promise.all([db.listProducts(), db.listInvoices()]);
    const report = buildAnalyticsReport(products, invoices, period, db.mode);
    res.json({ report });
  } catch (err) {
    res.status(500).json({ error: getErrorMessage(err) });
  }
});

app.post('/api/reports/ai-ask', async (req, res) => {
  try {
    const db = await getDb();
    const question = String(req.body.question || '');
    const [products, invoices] = await Promise.all([db.listProducts(), db.listInvoices()]);
    const response = answerAiQuestion(question, products, invoices, db.mode);
    res.json(response);
  } catch (err) {
    res.status(500).json({ error: getErrorMessage(err) });
  }
});

app.post('/api/seed-demo', async (_req, res) => {
  try {
    const db = await getDb();
    const seeded = await db.seedDemoDataIfEmpty();
    res.json({ seeded });
  } catch (err) {
    res.status(400).json({ error: getErrorMessage(err) });
  }
});

// Serve production frontend if built
const distDir = path.resolve(process.cwd(), 'dist');
if (fs.existsSync(distDir)) {
  app.use(express.static(distDir));
  app.get('*', (_req, res) => {
    res.sendFile(path.join(distDir, 'index.html'));
  });
}

async function start() {
  try {
    const db = await getDb();
    app.listen(PORT, '0.0.0.0', () => {
      console.log(`[Server] Sổ Bán Hàng API đang chạy tại http://localhost:${PORT} (DB: ${db.mode})`);
    });
  } catch (err) {
    console.error('[Server] Không thể khởi động máy chủ:', err);
    process.exit(1);
  }
}

start();
