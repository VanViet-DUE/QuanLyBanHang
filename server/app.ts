import 'dotenv/config';
import cors from 'cors';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import type { AuthUser, ReportPeriod } from '../shared/types.js';
import { generateProductCode } from './db/helpers.js';
import { getDb } from './db/index.js';
import { answerAiQuestion, buildAnalyticsReport } from './services/aiAnalytics.js';
import {
  createAuthToken,
  hashPassword,
  verifyAuthToken,
  verifyPassword,
} from './services/auth.js';

export const app = express();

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

// Authentication (Public Login)
app.post('/api/auth/login', async (req, res) => {
  try {
    const db = await getDb();
    const username = String(req.body.username || '').trim();
    const password = String(req.body.password || '');
    if (!username || !password) {
      return res.status(400).json({ error: 'Vui lòng nhập đầy đủ tên đăng nhập và mật khẩu' });
    }
    const stored = await db.findUserByUsername(username);
    if (!stored || !verifyPassword(password, stored.passwordHash)) {
      return res.status(401).json({ error: 'Tên đăng nhập hoặc mật khẩu không đúng' });
    }
    const user: AuthUser = {
      id: stored.id,
      username: stored.username,
      fullName: stored.fullName,
      role: stored.role,
    };
    const token = createAuthToken(user);
    res.json({ token, user, dbMode: db.mode });
  } catch (err) {
    res.status(500).json({ error: getErrorMessage(err) });
  }
});

// Protect all other /api/* endpoints
app.use('/api', (req, res, next) => {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const user = token ? verifyAuthToken(token) : null;
  if (!user) {
    return res.status(401).json({ error: 'Phiên đăng nhập đã hết hạn, vui lòng đăng nhập lại' });
  }
  res.locals.user = user;
  next();
});

app.get('/api/auth/me', async (_req, res) => {
  try {
    const db = await getDb();
    res.json({ user: res.locals.user as AuthUser, dbMode: db.mode });
  } catch (err) {
    res.status(500).json({ error: getErrorMessage(err) });
  }
});

app.post('/api/auth/change-password', async (req, res) => {
  try {
    const db = await getDb();
    const authUser = res.locals.user as AuthUser;
    const currentPassword = String(req.body.currentPassword || '');
    const newPassword = String(req.body.newPassword || '');
    if (!currentPassword || !newPassword) {
      return res.status(400).json({ error: 'Vui lòng nhập mật khẩu hiện tại và mật khẩu mới' });
    }
    if (newPassword.length < 4) {
      return res.status(400).json({ error: 'Mật khẩu mới cần tối thiểu 4 ký tự' });
    }
    const stored = await db.findUserById(authUser.id);
    if (!stored || !verifyPassword(currentPassword, stored.passwordHash)) {
      return res.status(400).json({ error: 'Mật khẩu hiện tại không đúng' });
    }
    await db.updateUserPassword(authUser.id, hashPassword(newPassword));
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: getErrorMessage(err) });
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
      units,
    } = req.body;

    const finalBarcode =
      barcode && String(barcode).trim() ? String(barcode).trim() : generateProductCode();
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
      units: Array.isArray(units) ? units : undefined,
    });
    res.status(201).json({ product });
  } catch (err) {
    res.status(400).json({ error: getErrorMessage(err) });
  }
});

app.put('/api/batches/:batchId', async (req, res) => {
  try {
    const db = await getDb();
    const batchId = Number(req.params.batchId);
    const { batchCode, importDate, importPrice, initialQty, remainingQty, note } = req.body;
    const product = await db.updateBatch(batchId, {
      batchCode: batchCode !== undefined ? String(batchCode) : undefined,
      importDate: importDate !== undefined ? String(importDate) : undefined,
      importPrice: importPrice !== undefined ? Number(importPrice) : undefined,
      initialQty: initialQty !== undefined ? Number(initialQty) : undefined,
      remainingQty: remainingQty !== undefined ? Number(remainingQty) : undefined,
      note: note !== undefined ? String(note) : undefined,
    });
    res.json({ product });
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
      units: Array.isArray(req.body.units) ? req.body.units : undefined,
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

app.put('/api/batches/:batchId', async (req, res) => {
  try {
    const db = await getDb();
    const batchId = Number(req.params.batchId);
    const { batchCode, importDate, importPrice, initialQty, remainingQty, note } = req.body;
    const product = await db.updateBatch(batchId, {
      batchCode: batchCode !== undefined ? String(batchCode) : undefined,
      importDate: importDate !== undefined ? String(importDate) : undefined,
      importPrice: importPrice !== undefined ? Number(importPrice) : undefined,
      initialQty: initialQty !== undefined ? Number(initialQty) : undefined,
      remainingQty: remainingQty !== undefined ? Number(remainingQty) : undefined,
      note: note !== undefined ? String(note) : undefined,
    });
    res.json({ product });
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

// Serve production static frontend when running as standalone Node server (not on Vercel)
if (!process.env.VERCEL) {
  const distDir = path.resolve(process.cwd(), 'dist');
  if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }
}

export default app;
