export interface ProductBatch {
  id: number;
  productId: number;
  batchCode: string;
  importDate: string; // YYYY-MM-DD
  importPrice: number;
  initialQty: number;
  remainingQty: number;
  note: string;
  createdAt: string;
}

export interface ProductUnit {
  id: number;
  productId: number;
  unitName: string;
  conversionQty: number;
  sellPrice: number;
  barcode: string;
}

export interface ProductUnitInput {
  unitName: string;
  conversionQty: number;
  sellPrice: number;
  barcode?: string;
}

export interface Product {
  id: number;
  barcode: string;
  name: string;
  unit: string;
  sellPrice: number;
  lowStockThreshold: number;
  totalStock: number;
  latestImportPrice: number;
  minActiveImportPrice: number | null;
  maxActiveImportPrice: number | null;
  avgActiveImportPrice: number;
  units: ProductUnit[];
  batches: ProductBatch[];
  createdAt: string;
  updatedAt: string;
}

export interface CreateProductInput {
  barcode: string;
  name: string;
  unit?: string;
  sellPrice: number;
  lowStockThreshold?: number;
  initialQty: number;
  importPrice: number;
  importDate: string;
  batchCode?: string;
  note?: string;
  units?: ProductUnitInput[];
}

export interface UpdateProductInput {
  barcode?: string;
  name?: string;
  unit?: string;
  sellPrice?: number;
  lowStockThreshold?: number;
  units?: ProductUnitInput[];
}

export interface AddBatchInput {
  batchCode?: string;
  importDate: string;
  importPrice: number;
  qty: number;
  newSellPrice?: number;
  note?: string;
}

export interface UpdateBatchInput {
  batchCode?: string;
  importDate?: string;
  importPrice?: number;
  initialQty?: number;
  remainingQty?: number;
  note?: string;
}

export interface AuthUser {
  id: number;
  username: string;
  fullName: string;
  role: string;
}

export interface InvoiceItemBatchAllocation {
  id: number;
  batchId: number;
  batchCode: string;
  importDate: string;
  qty: number;
  returnedQty: number;
  unitCost: number;
}

export interface InvoiceItem {
  id: number;
  productId: number;
  barcode: string;
  productName: string;
  unit: string;
  conversionQty: number;
  qty: number;
  returnedQty: number;
  unitPrice: number;
  unitCostAvg: number;
  lineTotal: number;
  allocations: InvoiceItemBatchAllocation[];
}

export interface ReturnItemRecord {
  invoiceItemId: number;
  productName: string;
  barcode: string;
  qty: number;
  refundSubtotal: number;
}

export interface ReturnRecord {
  id: number;
  invoiceId: number;
  returnCode: string;
  reason: string;
  refundAmount: number;
  restoredCost: number;
  createdAt: string;
  items: ReturnItemRecord[];
}

export interface Invoice {
  id: number;
  invoiceCode: string;
  subtotal: number;
  discountAmount: number;
  totalAmount: number;
  totalCost: number;
  refundedAmount: number;
  restoredCost: number;
  netRevenue: number;
  netProfit: number;
  paymentMethod: 'cash' | 'transfer';
  cashReceived: number | null;
  status: 'completed' | 'partial_return' | 'returned';
  note: string;
  createdAt: string;
  items: InvoiceItem[];
  returns: ReturnRecord[];
}

export interface CreateInvoiceInput {
  items: {
    productId: number;
    qty: number;
    unitId?: number | null;
  }[];
  discountAmount: number;
  paymentMethod: 'cash' | 'transfer';
  cashReceived?: number | null;
  note?: string;
}

export interface CreateReturnInput {
  items: {
    invoiceItemId: number;
    qty: number;
  }[];
  refundAmount?: number;
  reason?: string;
}

export type ReportPeriod = 'today' | '7d' | '30d' | 'all';

export interface AiInsightCard {
  id: string;
  category: 'positive' | 'warning' | 'action' | 'price_alert' | 'return_alert';
  title: string;
  summary: string;
  recommendation: string;
  metric?: string;
}

export interface AnalyticsReport {
  period: ReportPeriod;
  dbMode: 'neon' | 'local';
  summary: {
    netRevenue: number;
    grossRevenue: number;
    totalDiscount: number;
    totalRefunded: number;
    totalCost: number;
    netProfit: number;
    profitMargin: number;
    invoiceCount: number;
    itemsSold: number;
    itemsReturned: number;
    returnRate: number;
    avgOrderValue: number;
    inventoryValue: number;
    totalSkuCount: number;
    lowStockCount: number;
    outOfStockCount: number;
  };
  comparison: {
    revenueChangePct: number | null;
    profitChangePct: number | null;
    ordersChangePct: number | null;
  };
  healthScore: {
    score: number;
    label: string;
    color: 'emerald' | 'blue' | 'amber' | 'rose';
    reasons: string[];
  };
  dailySeries: {
    date: string;
    label: string;
    revenue: number;
    profit: number;
    orders: number;
  }[];
  topProducts: {
    productId: number;
    barcode: string;
    name: string;
    qtySold: number;
    revenue: number;
    profit: number;
    margin: number;
    currentStock: number;
  }[];
  restockSuggestions: {
    productId: number;
    barcode: string;
    name: string;
    currentStock: number;
    avgDailySales: number;
    daysRemaining: number | null;
    suggestedOrderQty: number;
    latestImportPrice: number;
    estimatedBudget: number;
  }[];
  slowMovers: {
    productId: number;
    barcode: string;
    name: string;
    currentStock: number;
    inventoryValue: number;
    daysSinceOldestBatch: number;
    qtySoldInPeriod: number;
  }[];
  priceAlerts: {
    productId: number;
    barcode: string;
    name: string;
    previousImportPrice: number;
    latestImportPrice: number;
    priceChangePct: number;
    sellPrice: number;
    currentMarginPct: number;
  }[];
  insights: AiInsightCard[];
}

export interface AiChatResponse {
  answer: string;
  highlights?: { label: string; value: string }[];
  suggestedQuestions: string[];
}
