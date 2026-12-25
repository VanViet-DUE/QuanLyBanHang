import type {
  AddBatchInput,
  AiChatResponse,
  AnalyticsReport,
  CreateInvoiceInput,
  CreateProductInput,
  CreateReturnInput,
  Invoice,
  Product,
  ReportPeriod,
  UpdateProductInput,
} from '../../shared/types';

async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: {
      'Content-Type': 'application/json',
      ...(options?.headers || {}),
    },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Lỗi kết nối (${res.status})`);
  }
  return data as T;
}

export const api = {
  health: () => request<{ ok: boolean; dbMode: 'neon' | 'local' }>('/api/health'),

  listProducts: (q?: string) => {
    const params = q ? `?q=${encodeURIComponent(q)}` : '';
    return request<{ products: Product[]; dbMode: 'neon' | 'local' }>(`/api/products${params}`);
  },

  findByBarcode: (barcode: string) =>
    request<{ found: boolean; product: Product | null }>(
      `/api/products/barcode/${encodeURIComponent(barcode)}`,
    ),

  createProduct: (input: CreateProductInput) =>
    request<{ product: Product }>('/api/products', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  updateProduct: (id: number, input: UpdateProductInput) =>
    request<{ product: Product }>(`/api/products/${id}`, {
      method: 'PUT',
      body: JSON.stringify(input),
    }),

  deleteProduct: (id: number) =>
    request<{ ok: boolean }>(`/api/products/${id}`, {
      method: 'DELETE',
    }),

  addBatch: (productId: number, input: AddBatchInput) =>
    request<{ product: Product }>(`/api/products/${productId}/batches`, {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  listInvoices: (q?: string) => {
    const params = q ? `?q=${encodeURIComponent(q)}` : '';
    return request<{ invoices: Invoice[] }>(`/api/invoices${params}`);
  },

  createInvoice: (input: CreateInvoiceInput) =>
    request<{ invoice: Invoice }>('/api/invoices', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  createReturn: (invoiceId: number, input: CreateReturnInput) =>
    request<{ invoice: Invoice }>(`/api/invoices/${invoiceId}/returns`, {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  getAnalytics: (period: ReportPeriod) =>
    request<{ report: AnalyticsReport }>(`/api/reports/analytics?period=${period}`),

  askAi: (question: string) =>
    request<AiChatResponse>('/api/reports/ai-ask', {
      method: 'POST',
      body: JSON.stringify({ question }),
    }),

  seedDemo: () =>
    request<{ seeded: boolean }>('/api/seed-demo', {
      method: 'POST',
    }),
};
