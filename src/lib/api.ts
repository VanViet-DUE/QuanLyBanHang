import type {
  AddBatchInput,
  AiChatResponse,
  AnalyticsReport,
  AuthUser,
  CreateInvoiceInput,
  CreateProductInput,
  CreateReturnInput,
  Invoice,
  Product,
  ReportPeriod,
  UpdateBatchInput,
  UpdateProductInput,
} from '../../shared/types';

const TOKEN_STORAGE_KEY = 'sbh_auth_token';

let unauthorizedHandler: (() => void) | null = null;

export function setUnauthorizedHandler(fn: (() => void) | null): void {
  unauthorizedHandler = fn;
}

export function getAuthToken(): string | null {
  try {
    return window.localStorage.getItem(TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setAuthToken(token: string): void {
  try {
    window.localStorage.setItem(TOKEN_STORAGE_KEY, token);
  } catch {
    // ignore storage errors
  }
}

export function clearAuthToken(): void {
  try {
    window.localStorage.removeItem(TOKEN_STORAGE_KEY);
  } catch {
    // ignore
  }
}

async function request<T>(url: string, options?: RequestInit, skipAuth = false): Promise<T> {
  const token = skipAuth ? null : getAuthToken();
  const res = await fetch(url, {
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(options?.headers || {}),
    },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && !skipAuth) {
    clearAuthToken();
    unauthorizedHandler?.();
  }
  if (!res.ok) {
    throw new Error(data.error || `Lỗi kết nối (${res.status})`);
  }
  return data as T;
}

export const api = {
  health: () => request<{ ok: boolean; dbMode: 'neon' | 'local' }>('/api/health', undefined, true),

  login: (username: string, password: string) =>
    request<{ token: string; user: AuthUser; dbMode: 'neon' | 'local' }>(
      '/api/auth/login',
      {
        method: 'POST',
        body: JSON.stringify({ username, password }),
      },
      true,
    ),

  me: () => request<{ user: AuthUser; dbMode: 'neon' | 'local' }>('/api/auth/me'),

  changePassword: (currentPassword: string, newPassword: string) =>
    request<{ ok: boolean }>('/api/auth/change-password', {
      method: 'POST',
      body: JSON.stringify({ currentPassword, newPassword }),
    }),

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

  updateBatch: (batchId: number, input: UpdateBatchInput) =>
    request<{ product: Product }>(`/api/batches/${batchId}`, {
      method: 'PUT',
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
