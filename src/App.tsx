import {
  Database,
  KeyRound,
  LogOut,
  Package,
  ReceiptText,
  ShoppingCart,
  Sparkles,
  Store,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type { AuthUser, Invoice, Product } from '../shared/types';
import { InventoryPage } from './components/InventoryPage';
import { InvoicesPage } from './components/InvoicesPage';
import { LoginPage } from './components/LoginPage';
import { PosPage } from './components/PosPage';
import { ReportsAiPage } from './components/ReportsAiPage';
import { api, clearAuthToken, getAuthToken, setUnauthorizedHandler } from './lib/api';

type TabId = 'pos' | 'inventory' | 'invoices' | 'reports';

interface ToastMessage {
  id: number;
  text: string;
  type: 'success' | 'error' | 'info';
}

const NAV_ITEMS: { id: TabId; label: string; shortLabel: string; icon: typeof ShoppingCart }[] = [
  { id: 'pos', label: 'Bán hàng', shortLabel: 'Bán hàng', icon: ShoppingCart },
  { id: 'inventory', label: 'Kho & Sản phẩm', shortLabel: 'Kho hàng', icon: Package },
  { id: 'invoices', label: 'Hóa đơn & Trả hàng', shortLabel: 'Hóa đơn', icon: ReceiptText },
  { id: 'reports', label: 'Báo cáo & AI', shortLabel: 'Báo cáo AI', icon: Sparkles },
];

export default function App() {
  const [authChecking, setAuthChecking] = useState(true);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [activeTab, setActiveTab] = useState<TabId>('pos');
  const [products, setProducts] = useState<Product[]>([]);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [dbMode, setDbMode] = useState<'neon' | 'local'>('local');
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [prefillNewProduct, setPrefillNewProduct] = useState<{
    barcode?: string;
    name?: string;
  } | null>(null);
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const [dbHelpOpen, setDbHelpOpen] = useState(false);

  // Change Password modal
  const [pwdModalOpen, setPwdModalOpen] = useState(false);
  const [pwdForm, setPwdForm] = useState({ current: '', next: '', confirm: '' });
  const [pwdSaving, setPwdSaving] = useState(false);

  const notify = useCallback((text: string, type: 'success' | 'error' | 'info' = 'info') => {
    const id = Date.now();
    setToast({ id, text, type });
    window.setTimeout(() => {
      setToast((curr) => (curr?.id === id ? null : curr));
    }, 3200);
  }, []);

  const handleLogout = useCallback(() => {
    clearAuthToken();
    setUser(null);
    setProducts([]);
    setInvoices([]);
    setLoadError(null);
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setUser(null);
    });
    return () => setUnauthorizedHandler(null);
  }, []);

  const refreshAll = useCallback(async () => {
    try {
      setLoadError(null);
      const [prodRes, invRes] = await Promise.all([api.listProducts(), api.listInvoices()]);
      setProducts(prodRes.products);
      setDbMode(prodRes.dbMode);
      setInvoices(invRes.invoices);
      setRefreshKey((k) => k + 1);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Không thể tải dữ liệu từ máy chủ';
      setLoadError(msg);
      notify(msg, 'error');
    } finally {
      setLoading(false);
    }
  }, [notify]);

  // Verify existing session token on app startup
  useEffect(() => {
    const token = getAuthToken();
    if (!token) {
      setAuthChecking(false);
      return;
    }
    api
      .me()
      .then((res) => {
        setUser(res.user);
        setDbMode(res.dbMode);
      })
      .catch(() => {
        clearAuthToken();
        setUser(null);
      })
      .finally(() => {
        setAuthChecking(false);
      });
  }, []);

  // Load store data whenever authenticated
  useEffect(() => {
    if (!user) return;
    setLoading(true);
    refreshAll();
  }, [user, refreshAll]);

  const handleLoginSuccess = (loggedUser: AuthUser, mode: 'neon' | 'local') => {
    setUser(loggedUser);
    setDbMode(mode);
    notify(`Xin chào, ${loggedUser.fullName}!`, 'success');
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pwdSaving) return;
    if (pwdForm.next.length < 4) {
      notify('Mật khẩu mới phải có ít nhất 4 ký tự', 'error');
      return;
    }
    if (pwdForm.next !== pwdForm.confirm) {
      notify('Nhập lại mật khẩu mới không khớp', 'error');
      return;
    }
    setPwdSaving(true);
    try {
      await api.changePassword(pwdForm.current, pwdForm.next);
      setPwdModalOpen(false);
      setPwdForm({ current: '', next: '', confirm: '' });
      notify('Đã đổi mật khẩu thành công!', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Không thể đổi mật khẩu', 'error');
    } finally {
      setPwdSaving(false);
    }
  };

  const handleQuickCreateFromPos = (prefill: { barcode?: string; name?: string }) => {
    setPrefillNewProduct(prefill);
    setActiveTab('inventory');
  };

  if (authChecking) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center gap-3">
        <div className="w-9 h-9 border-3 border-emerald-600 border-t-transparent rounded-full animate-spin" />
        <p className="text-sm font-medium text-slate-500">Đang kiểm tra phiên đăng nhập...</p>
      </div>
    );
  }

  if (!user) {
    return <LoginPage onSuccess={handleLoginSuccess} />;
  }

  const currentTabTitle = NAV_ITEMS.find((n) => n.id === activeTab)?.label || 'Bán hàng';

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col lg:flex-row">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex flex-col w-64 shrink-0 bg-white border-r border-slate-200/80 sticky top-0 h-screen p-4 justify-between">
        <div className="space-y-6">
          {/* Brand */}
          <div className="flex items-center gap-3 px-2 pt-1">
            <div className="w-10 h-10 rounded-2xl bg-emerald-600 text-white flex items-center justify-center shadow-sm shadow-emerald-600/25">
              <Store className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-base font-bold text-slate-900 leading-tight">Sổ Bán Hàng</h1>
              <p className="text-[11px] text-slate-500">Đơn giản • Nhanh chóng</p>
            </div>
          </div>

          {/* Nav Links */}
          <nav className="space-y-1.5">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`w-full h-12 px-3.5 rounded-2xl flex items-center gap-3 text-sm font-semibold transition cursor-pointer ${
                    isActive
                      ? 'bg-emerald-600 text-white shadow-sm shadow-emerald-600/20'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  <Icon className="w-5 h-5 shrink-0" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        {/* Account & DB Status Footer */}
        <div className="space-y-2.5">
          <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200/80 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-xs font-bold text-slate-800 truncate">{user.fullName}</p>
                <p className="text-[11px] text-slate-500 truncate">@{user.username}</p>
              </div>
              <button
                type="button"
                onClick={handleLogout}
                title="Đăng xuất"
                className="p-2 rounded-xl text-slate-500 hover:text-rose-600 hover:bg-rose-50 transition cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>
            <button
              type="button"
              onClick={() => setPwdModalOpen(true)}
              className="w-full h-8 rounded-xl bg-white border border-slate-200 text-slate-700 hover:bg-slate-100 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <KeyRound className="w-3.5 h-3.5 text-slate-500" />
              Đổi mật khẩu
            </button>
          </div>

          <button
            type="button"
            onClick={() => setDbHelpOpen(true)}
            className={`w-full p-3 rounded-2xl border text-left transition cursor-pointer ${
              dbMode === 'neon'
                ? 'bg-emerald-50/70 border-emerald-200 text-emerald-800 hover:bg-emerald-50'
                : 'bg-amber-50/70 border-amber-200 text-amber-900 hover:bg-amber-50'
            }`}
          >
            <div className="flex items-center gap-2 text-xs font-bold">
              <Database className="w-4 h-4 shrink-0" />
              <span>{dbMode === 'neon' ? 'Neon PostgreSQL' : 'Chế độ dữ liệu nội bộ'}</span>
            </div>
            <p className="text-[11px] opacity-80 mt-1">
              {dbMode === 'neon'
                ? 'Đang đồng bộ trực tiếp lên đám mây'
                : 'Bấm xem cách kết nối Neon DB'}
            </p>
          </button>
        </div>
      </aside>

      {/* Mobile Top Header */}
      <header className="lg:hidden sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-slate-200/80 px-3.5 h-14 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0">
            <Store className="w-4 h-4" />
          </div>
          <h1 className="text-base font-bold text-slate-900 truncate">{currentTabTitle}</h1>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setDbHelpOpen(true)}
            className={`px-2.5 py-1 rounded-full text-[11px] font-bold flex items-center gap-1.5 border cursor-pointer ${
              dbMode === 'neon'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                : 'bg-amber-50 border-amber-200 text-amber-800'
            }`}
          >
            <span
              className={`w-2 h-2 rounded-full ${dbMode === 'neon' ? 'bg-emerald-500' : 'bg-amber-500'}`}
            />
            {dbMode === 'neon' ? 'Neon' : 'Nội bộ'}
          </button>
          <button
            type="button"
            onClick={() => setPwdModalOpen(true)}
            className="w-8 h-8 rounded-xl bg-slate-100 text-slate-600 flex items-center justify-center cursor-pointer"
            title="Đổi mật khẩu"
          >
            <KeyRound className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={handleLogout}
            className="w-8 h-8 rounded-xl bg-slate-100 text-rose-600 flex items-center justify-center cursor-pointer"
            title="Đăng xuất"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Main Content Area */}
      <main className="flex-1 min-w-0 p-3.5 sm:p-5 lg:p-6 max-w-[1440px] w-full mx-auto">
        {loadError && (
          <div className="mb-4 p-4 rounded-2xl bg-rose-50 border border-rose-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="text-sm text-rose-800">
              <p className="font-bold">Lỗi kết nối cơ sở dữ liệu</p>
              <p className="text-xs mt-0.5 leading-relaxed">{loadError}</p>
            </div>
            <button
              type="button"
              onClick={() => {
                setLoading(true);
                refreshAll();
              }}
              className="px-4 h-10 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold shrink-0 cursor-pointer"
            >
              Thử kết nối lại
            </button>
          </div>
        )}
        {loading ? (
          <div className="h-[60vh] flex flex-col items-center justify-center gap-3">
            <div className="w-9 h-9 border-3 border-emerald-600 border-t-transparent rounded-full animate-spin" />
            <p className="text-sm font-medium text-slate-500">Đang tải dữ liệu cửa hàng...</p>
          </div>
        ) : (
          <>
            {activeTab === 'pos' && (
              <PosPage
                products={products}
                onSaleCompleted={refreshAll}
                onNotify={notify}
                onQuickCreateProduct={handleQuickCreateFromPos}
              />
            )}
            {activeTab === 'inventory' && (
              <InventoryPage
                products={products}
                prefillNewProduct={prefillNewProduct}
                onClearPrefillProduct={() => setPrefillNewProduct(null)}
                onRefresh={refreshAll}
                onNotify={notify}
              />
            )}
            {activeTab === 'invoices' && (
              <InvoicesPage
                invoices={invoices}
                onReturnCompleted={refreshAll}
                onNotify={notify}
              />
            )}
            {activeTab === 'reports' && <ReportsAiPage refreshKey={refreshKey} />}
          </>
        )}
      </main>

      {/* Mobile Bottom Navigation */}
      <nav className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-200/90 safe-bottom">
        <div className="grid grid-cols-4 h-16">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`flex flex-col items-center justify-center gap-1 transition cursor-pointer ${
                  isActive ? 'text-emerald-600' : 'text-slate-500'
                }`}
              >
                <div
                  className={`px-3.5 py-1 rounded-full transition ${
                    isActive ? 'bg-emerald-50' : ''
                  }`}
                >
                  <Icon className="w-5 h-5" />
                </div>
                <span className={`text-[11px] leading-none ${isActive ? 'font-bold' : 'font-medium'}`}>
                  {item.shortLabel}
                </span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Toast Notification */}
      {toast && (
        <div className="fixed top-4 left-1/2 -translate-x-1/2 z-50 w-[92%] max-w-md pointer-events-none">
          <div
            className={`px-4 py-3 rounded-2xl shadow-xl text-sm font-semibold text-white text-center ${
              toast.type === 'success'
                ? 'bg-emerald-600'
                : toast.type === 'error'
                  ? 'bg-rose-600'
                  : 'bg-slate-900'
            }`}
          >
            {toast.text}
          </div>
        </div>
      )}

      {/* Change Password Modal */}
      {pwdModalOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/60 backdrop-blur-xs p-0 sm:p-4">
          <div className="w-full sm:max-w-sm bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
              <div className="flex items-center gap-2.5">
                <KeyRound className="w-5 h-5 text-emerald-600" />
                <h3 className="text-base font-bold text-slate-900">Đổi mật khẩu</h3>
              </div>
              <button
                type="button"
                onClick={() => setPwdModalOpen(false)}
                className="w-8 h-8 rounded-full bg-slate-100 text-slate-600 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleChangePassword} className="p-5 space-y-3.5">
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1">
                  Mật khẩu hiện tại
                </label>
                <input
                  required
                  type="password"
                  value={pwdForm.current}
                  onChange={(e) => setPwdForm({ ...pwdForm, current: e.target.value })}
                  className="w-full h-11 px-3.5 rounded-xl border border-slate-200 text-sm"
                />
              </div>
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1">
                  Mật khẩu mới (tối thiểu 4 ký tự)
                </label>
                <input
                  required
                  minLength={4}
                  type="password"
                  value={pwdForm.next}
                  onChange={(e) => setPwdForm({ ...pwdForm, next: e.target.value })}
                  className="w-full h-11 px-3.5 rounded-xl border border-slate-200 text-sm"
                />
              </div>
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1">
                  Nhập lại mật khẩu mới
                </label>
                <input
                  required
                  minLength={4}
                  type="password"
                  value={pwdForm.confirm}
                  onChange={(e) => setPwdForm({ ...pwdForm, confirm: e.target.value })}
                  className="w-full h-11 px-3.5 rounded-xl border border-slate-200 text-sm"
                />
              </div>
              <div className="flex gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setPwdModalOpen(false)}
                  className="h-11 px-4 rounded-xl border border-slate-200 text-slate-700 font-semibold text-sm cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={pwdSaving}
                  className="flex-1 h-11 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-sm disabled:opacity-50 cursor-pointer"
                >
                  {pwdSaving ? 'Đang lưu...' : 'Lưu mật khẩu mới'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Neon PostgreSQL Connection Guide Modal */}
      {dbHelpOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4">
          <div className="w-full max-w-md bg-white rounded-3xl shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
              <div className="flex items-center gap-2.5">
                <Database className="w-5 h-5 text-emerald-600" />
                <h3 className="text-base font-bold text-slate-900">Kết nối cơ sở dữ liệu Neon</h3>
              </div>
              <button
                type="button"
                onClick={() => setDbHelpOpen(false)}
                className="w-8 h-8 rounded-full bg-slate-100 text-slate-600 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-3 text-sm text-slate-600 leading-relaxed">
              {dbMode === 'neon' ? (
                <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-800 font-medium">
                  Hệ thống đang kết nối và lưu toàn bộ sản phẩm, lô nhập FIFO, hóa đơn và trả hàng
                  trực tiếp lên cơ sở dữ liệu Neon PostgreSQL.
                </div>
              ) : (
                <>
                  <p>
                    Hiện ứng dụng đang dùng dữ liệu tạm trên máy để bạn trải nghiệm ngay. Để lưu
                    trữ chính thức lên <strong>Neon PostgreSQL</strong> (đồng bộ giữa điện thoại &
                    máy tính):
                  </p>
                  <ol className="list-decimal pl-5 space-y-1.5 text-xs sm:text-sm">
                    <li>
                      Mở trang <strong>console.neon.tech</strong> và sao chép chuỗi{' '}
                      <code className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-800">
                        Connection string
                      </code>
                      .
                    </li>
                    <li>
                      Tạo file <code className="px-1.5 py-0.5 rounded bg-slate-100">.env</code> ở
                      thư mục gốc dự án (dựa theo{' '}
                      <code className="px-1.5 py-0.5 rounded bg-slate-100">.env.example</code>) và
                      dán vào dòng{' '}
                      <code className="px-1.5 py-0.5 rounded bg-slate-100">DATABASE_URL=...</code>.
                    </li>
                    <li>
                      Khởi động lại server (
                      <code className="px-1.5 py-0.5 rounded bg-slate-100">npm run dev</code>) —
                      toàn bộ bảng dữ liệu sẽ được tự động tạo trên Neon!
                    </li>
                  </ol>
                </>
              )}
              <button
                type="button"
                onClick={() => setDbHelpOpen(false)}
                className="w-full h-11 rounded-2xl bg-slate-900 text-white font-semibold text-sm mt-2 cursor-pointer"
              >
                Đã hiểu
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
