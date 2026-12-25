import type { Product, ProductBatch, ProductUnit } from '../../shared/types.js';

export function formatDateISO(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function generateBatchCode(dateStr?: string): string {
  const clean = (dateStr || formatDateISO()).replace(/-/g, '');
  const rand = String(Math.floor(100 + Math.random() * 900));
  return `LO-${clean}-${rand}`;
}

export function generateProductCode(): string {
  const rand = String(Math.floor(100000 + Math.random() * 900000));
  return `SP-${rand}`;
}

export function generateInvoiceCode(): string {
  const now = new Date();
  const datePart = formatDateISO(now).replace(/-/g, '');
  const timePart = `${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}`;
  const rand = String(Math.floor(10 + Math.random() * 90));
  return `HD-${datePart}-${timePart}${rand}`;
}

export function generateReturnCode(): string {
  const now = new Date();
  const datePart = formatDateISO(now).replace(/-/g, '');
  const rand = String(Math.floor(1000 + Math.random() * 9000));
  return `TH-${datePart}-${rand}`;
}

export function buildProductSummary(
  base: {
    id: number;
    barcode: string;
    name: string;
    unit: string;
    sellPrice: number;
    lowStockThreshold: number;
    createdAt: string;
    updatedAt: string;
  },
  batches: ProductBatch[],
  units: ProductUnit[] = [],
): Product {
  const sortedBatches = [...batches].sort((a, b) => {
    if (a.importDate !== b.importDate) return a.importDate.localeCompare(b.importDate);
    return a.id - b.id;
  });

  const sortedUnits = [...units].sort((a, b) => a.conversionQty - b.conversionQty || a.id - b.id);

  const activeBatches = sortedBatches.filter((b) => b.remainingQty > 0);
  const totalStock = activeBatches.reduce((sum, b) => sum + b.remainingQty, 0);

  const latestBatch = sortedBatches.length > 0 ? sortedBatches[sortedBatches.length - 1] : null;
  const latestImportPrice = latestBatch ? latestBatch.importPrice : 0;

  let minActiveImportPrice: number | null = null;
  let maxActiveImportPrice: number | null = null;
  let avgActiveImportPrice = latestImportPrice;

  if (activeBatches.length > 0 && totalStock > 0) {
    minActiveImportPrice = Math.min(...activeBatches.map((b) => b.importPrice));
    maxActiveImportPrice = Math.max(...activeBatches.map((b) => b.importPrice));
    const weightedSum = activeBatches.reduce((sum, b) => sum + b.remainingQty * b.importPrice, 0);
    avgActiveImportPrice = Math.round(weightedSum / totalStock);
  }

  return {
    ...base,
    totalStock,
    latestImportPrice,
    minActiveImportPrice,
    maxActiveImportPrice,
    avgActiveImportPrice,
    units: sortedUnits,
    batches: sortedBatches,
  };
}
