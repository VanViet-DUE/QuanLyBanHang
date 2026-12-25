import {
  Banknote,
  ChevronDown,
  ChevronUp,
  Minus,
  Plus,
  QrCode,
  ReceiptText,
  RotateCcw,
  Search,
  X,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import type { Invoice } from '../../shared/types';
import { api } from '../lib/api';
import {
  formatDateTimeVi,
  formatDateVi,
  formatNumber,
  formatVnd,
  parseCurrencyInput,
} from '../lib/format';

interface InvoicesPageProps {
  invoices: Invoice[];
  onReturnCompleted: () => Promise<void>;
  onNotify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

type StatusFilter = 'all' | 'completed' | 'returned';

const QUICK_REASONS = ['Khách đổi ý', 'Hàng lỗi / hư hỏng', 'Mua nhầm loại', 'Trả bớt số lượng'];

export function InvoicesPage({ invoices, onReturnCompleted, onNotify }: InvoicesPageProps) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [expandedId, setExpandedId] = useState<number | null>(null);

  // Return modal state
  const [returnInvoice, setReturnInvoice] = useState<Invoice | null>(null);
  const [returnQtys, setReturnQtys] = useState<Record<number, number>>({});
  const [customRefundRaw, setCustomRefundRaw] = useState<string>('');
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return invoices.filter((inv) => {
      if (statusFilter === 'completed' && inv.status !== 'completed') return false;
      if (statusFilter === 'returned' && inv.status === 'completed') return false;
      if (!q) return true;
      return (
        inv.invoiceCode.toLowerCase().includes(q) ||
        inv.items.some(
          (i) => i.productName.toLowerCase().includes(q) || i.barcode.toLowerCase().includes(q),
        )
      );
    });
  }, [invoices, search, statusFilter]);

  const openReturnModal = (invoice: Invoice) => {
    const initial: Record<number, number> = {};
    for (const item of invoice.items) {
      initial[item.id] = 0;
    }
    setReturnQtys(initial);
    setCustomRefundRaw('');
    setReason('');
    setReturnInvoice(invoice);
  };

  const selectReturnAll = () => {
    if (!returnInvoice) return;
    const all: Record<number, number> = {};
    for (const item of returnInvoice.items) {
      all[item.id] = Math.max(0, item.qty - item.returnedQty);
    }
    setReturnQtys(all);
    setCustomRefundRaw('');
  };

  const calculatedRefund = useMemo(() => {
    if (!returnInvoice) return 0;
    const maxRefundable = Math.max(0, returnInvoice.totalAmount - returnInvoice.refundedAmount);
    const ratio = returnInvoice.subtotal > 0 ? returnInvoice.totalAmount / returnInvoice.subtotal : 1;

    let sum = 0;
    let willReturnAll = true;
    for (const item of returnInvoice.items) {
      const canReturn = Math.max(0, item.qty - item.returnedQty);
      const chosen = Math.min(canReturn, Math.max(0, returnQtys[item.id] || 0));
      if (chosen < canReturn) willReturnAll = false;
      sum += Math.round(chosen * item.unitPrice * ratio);
    }
    if (willReturnAll && sum > 0) return maxRefundable;
    return Math.min(maxRefundable, sum);
  }, [returnInvoice, returnQtys]);

  const totalChosenReturnQty = useMemo(
    () => Object.values(returnQtys).reduce((s, q) => s + (q > 0 ? q : 0), 0),
    [returnQtys],
  );

  const handleConfirmReturn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!returnInvoice || totalChosenReturnQty <= 0 || submitting) return;
    setSubmitting(true);
    try {
      const items = Object.entries(returnQtys)
        .filter(([, qty]) => qty > 0)
        .map(([id, qty]) => ({ invoiceItemId: Number(id), qty }));

      const refundAmount =
        customRefundRaw.trim() !== '' ? parseCurrencyInput(customRefundRaw) : undefined;

      await api.createReturn(returnInvoice.id, {
        items,
        refundAmount,
        reason: reason.trim(),
      });
      setReturnInvoice(null);
      await onReturnCompleted();
      onNotify('Đã xử lý trả hàng và hoàn tồn kho về đúng lô nhập!', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể xử lý trả hàng', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const statusBadge = (status: Invoice['status']) => {
    if (status === 'returned') {
      return (
        <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-rose-100 text-rose-700">
          Đã trả toàn bộ
        </span>
      );
    }
    if (status === 'partial_return') {
      return (
        <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 text-amber-800">
          Trả một phần
        </span>
      );
    }
    return (
      <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-700">
        Hoàn tất
      </span>
    );
  };

  return (
    <div className="space-y-4 pb-24 lg:pb-8">
      {/* Search & Filter */}
      <div className="flex flex-col sm:flex-row gap-2.5">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Tìm theo mã hóa đơn hoặc tên sản phẩm..."
            className="w-full h-12 pl-11 pr-4 rounded-2xl bg-white border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/25 focus:border-emerald-500"
          />
        </div>
        <div className="flex gap-2">
          {(
            [
              { id: 'all', label: 'Tất cả' },
              { id: 'completed', label: 'Hoàn tất' },
              { id: 'returned', label: 'Có trả hàng' },
            ] as const
          ).map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setStatusFilter(f.id)}
              className={`px-3.5 h-12 rounded-2xl text-xs font-semibold transition cursor-pointer ${
                statusFilter === f.id
                  ? 'bg-slate-900 text-white'
                  : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {/* Invoice List */}
      {filtered.length === 0 ? (
        <div className="bg-white rounded-3xl border border-slate-200/80 p-10 text-center">
          <ReceiptText className="w-10 h-10 text-slate-300 mx-auto mb-3" />
          <p className="text-base font-semibold text-slate-700">Chưa có hóa đơn nào</p>
          <p className="text-sm text-slate-500 mt-1">
            Các đơn hàng thanh toán từ mục <strong>Bán hàng</strong> sẽ xuất hiện tại đây.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {filtered.map((inv) => {
            const isExpanded = expandedId === inv.id;
            const canReturnAny = inv.items.some((i) => i.qty - i.returnedQty > 0);

            return (
              <div
                key={inv.id}
                className="bg-white rounded-2xl border border-slate-200/80 overflow-hidden transition hover:border-slate-300"
              >
                {/* Header Row */}
                <div className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => setExpandedId(isExpanded ? null : inv.id)}
                    className="text-left flex-1 min-w-0 cursor-pointer"
                  >
                    <div className="flex items-center flex-wrap gap-2">
                      <span className="text-base font-bold text-slate-900">{inv.invoiceCode}</span>
                      {statusBadge(inv.status)}
                      <span className="inline-flex items-center gap-1 text-xs text-slate-500">
                        {inv.paymentMethod === 'transfer' ? (
                          <>
                            <QrCode className="w-3.5 h-3.5" /> Chuyển khoản
                          </>
                        ) : (
                          <>
                            <Banknote className="w-3.5 h-3.5" /> Tiền mặt
                          </>
                        )}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 mt-1">
                      {formatDateTimeVi(inv.createdAt)} • {inv.items.length} mặt hàng
                    </p>
                    <div className="flex flex-wrap items-center gap-x-5 gap-y-1 mt-2 text-sm">
                      <div>
                        <span className="text-xs text-slate-500">Thực thu: </span>
                        <span className="font-bold text-emerald-700">
                          {formatVnd(inv.netRevenue)}
                        </span>
                      </div>
                      <div>
                        <span className="text-xs text-slate-500">Lãi thực: </span>
                        <span
                          className={`font-bold ${
                            inv.netProfit >= 0 ? 'text-blue-700' : 'text-rose-600'
                          }`}
                        >
                          {formatVnd(inv.netProfit)}
                        </span>
                      </div>
                      {inv.discountAmount > 0 && (
                        <span className="text-xs text-amber-700">
                          Giảm {formatVnd(inv.discountAmount)}
                        </span>
                      )}
                      {inv.refundedAmount > 0 && (
                        <span className="text-xs text-rose-600 font-medium">
                          Đã hoàn {formatVnd(inv.refundedAmount)}
                        </span>
                      )}
                    </div>
                  </button>

                  <div className="flex items-center gap-2 shrink-0 pt-2 sm:pt-0 border-t sm:border-t-0 border-slate-100">
                    {canReturnAny && (
                      <button
                        type="button"
                        onClick={() => openReturnModal(inv)}
                        className="flex-1 sm:flex-none h-10 px-3.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <RotateCcw className="w-4 h-4" />
                        Trả hàng
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setExpandedId(isExpanded ? null : inv.id)}
                      className="h-10 px-3 rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-50 text-xs font-semibold flex items-center gap-1 cursor-pointer"
                    >
                      Chi tiết
                      {isExpanded ? (
                        <ChevronUp className="w-4 h-4" />
                      ) : (
                        <ChevronDown className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                </div>

                {/* Expanded Details */}
                {isExpanded && (
                  <div className="bg-slate-50/90 border-t border-slate-100 px-4 py-4 space-y-4">
                    <div className="space-y-2">
                      <p className="text-xs font-bold text-slate-500 uppercase">
                        Chi tiết sản phẩm & lô xuất (FIFO)
                      </p>
                      {inv.items.map((item) => (
                        <div
                          key={item.id}
                          className="p-3 rounded-xl bg-white border border-slate-200/80 space-y-1.5"
                        >
                          <div className="flex items-start justify-between gap-2 text-sm">
                            <div>
                              <p className="font-semibold text-slate-900">{item.productName}</p>
                              <p className="text-xs text-slate-500">
                                {formatVnd(item.unitPrice)} × {item.qty} {item.unit}
                                {item.conversionQty > 1 && (
                                  <span className="ml-1 text-slate-400">
                                    (quy đổi {item.qty * item.conversionQty} đv lẻ)
                                  </span>
                                )}
                                {item.returnedQty > 0 && (
                                  <span className="ml-2 text-rose-600 font-semibold">
                                    (Đã trả {item.returnedQty})
                                  </span>
                                )}
                              </p>
                            </div>
                            <span className="font-bold text-slate-900">
                              {formatVnd(item.lineTotal)}
                            </span>
                          </div>

                          {item.allocations.length > 0 && (
                            <div className="flex flex-wrap gap-1.5 pt-1">
                              {item.allocations.map((a) => (
                                <span
                                  key={a.id}
                                  className="text-[11px] px-2 py-0.5 rounded-lg bg-slate-100 text-slate-600"
                                >
                                  {a.batchCode} ({formatDateVi(a.importDate)}): xuất {a.qty} × vốn{' '}
                                  {formatVnd(a.unitCost)}
                                  {a.returnedQty > 0 ? ` • hoàn ${a.returnedQty}` : ''}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>

                    {/* Return History */}
                    {inv.returns.length > 0 && (
                      <div className="space-y-2">
                        <p className="text-xs font-bold text-rose-600 uppercase">Lịch sử trả hàng</p>
                        {inv.returns.map((ret) => (
                          <div
                            key={ret.id}
                            className="p-3 rounded-xl bg-rose-50/70 border border-rose-200/70 text-xs space-y-1"
                          >
                            <div className="flex items-center justify-between font-semibold text-rose-900">
                              <span>
                                {ret.returnCode} • {formatDateTimeVi(ret.createdAt)}
                              </span>
                              <span>Hoàn khách: {formatVnd(ret.refundAmount)}</span>
                            </div>
                            <div className="text-rose-800">
                              {ret.items.map((ri, idx) => (
                                <span key={`${ret.id}-${idx}`} className="mr-3">
                                  • {ri.productName} (trả {ri.qty})
                                </span>
                              ))}
                            </div>
                            {ret.reason && (
                              <p className="text-rose-700 italic">Lý do: {ret.reason}</p>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Return Goods Modal */}
      {returnInvoice && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/60 backdrop-blur-xs p-0 sm:p-4">
          <div className="w-full sm:max-w-lg bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl overflow-hidden max-h-[92vh] flex flex-col">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
              <div>
                <h3 className="text-lg font-bold text-slate-900">Trả hàng hóa đơn</h3>
                <p className="text-xs text-slate-500">{returnInvoice.invoiceCode}</p>
              </div>
              <button
                type="button"
                onClick={() => setReturnInvoice(null)}
                className="w-9 h-9 rounded-full bg-slate-100 text-slate-600 flex items-center justify-center cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleConfirmReturn} className="p-5 space-y-4 overflow-y-auto">
              <div className="flex items-center justify-between">
                <p className="text-xs text-slate-600">
                  Chọn số lượng từng sản phẩm khách muốn trả:
                </p>
                <button
                  type="button"
                  onClick={selectReturnAll}
                  className="text-xs font-bold text-rose-600 hover:text-rose-700 px-2.5 py-1 rounded-lg bg-rose-50 cursor-pointer"
                >
                  Trả toàn bộ đơn
                </button>
              </div>

              <div className="space-y-2.5">
                {returnInvoice.items.map((item) => {
                  const canReturn = Math.max(0, item.qty - item.returnedQty);
                  const chosen = returnQtys[item.id] || 0;
                  return (
                    <div
                      key={item.id}
                      className={`p-3 rounded-2xl border flex items-center justify-between gap-3 ${
                        chosen > 0
                          ? 'bg-rose-50/50 border-rose-200'
                          : 'bg-slate-50/70 border-slate-200/70'
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-slate-900 truncate">
                          {item.productName}
                        </p>
                        <p className="text-xs text-slate-500">
                          Đã mua: {item.qty} • Có thể trả tối đa: <strong>{canReturn}</strong>
                        </p>
                      </div>

                      {canReturn <= 0 ? (
                        <span className="text-xs text-slate-400 font-medium shrink-0">
                          Đã trả hết
                        </span>
                      ) : (
                        <div className="inline-flex items-center rounded-xl bg-white border border-slate-200 shrink-0">
                          <button
                            type="button"
                            onClick={() =>
                              setReturnQtys((prev) => ({
                                ...prev,
                                [item.id]: Math.max(0, (prev[item.id] || 0) - 1),
                              }))
                            }
                            className="w-9 h-9 flex items-center justify-center text-slate-700 hover:bg-slate-100 cursor-pointer"
                          >
                            <Minus className="w-4 h-4" />
                          </button>
                          <span className="w-10 text-center text-sm font-bold text-slate-900">
                            {chosen}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              setReturnQtys((prev) => ({
                                ...prev,
                                [item.id]: Math.min(canReturn, (prev[item.id] || 0) + 1),
                              }))
                            }
                            className="w-9 h-9 flex items-center justify-center text-slate-700 hover:bg-slate-100 cursor-pointer"
                          >
                            <Plus className="w-4 h-4" />
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Refund Amount */}
              <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200/80 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold text-slate-700">
                    Tiền hoàn lại khách (VNĐ)
                  </span>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={
                      customRefundRaw !== ''
                        ? formatNumber(parseCurrencyInput(customRefundRaw))
                        : formatNumber(calculatedRefund)
                    }
                    onChange={(e) => setCustomRefundRaw(e.target.value)}
                    className="w-40 h-10 px-3 rounded-xl bg-white border border-slate-200 text-right text-base font-bold text-rose-600 focus:outline-none focus:border-rose-500"
                  />
                </div>
                <p className="text-[11px] text-slate-500">
                  Số lượng hàng trả sẽ tự động cộng lại vào đúng lô nhập ban đầu để giữ tồn kho và
                  lãi lỗ chính xác.
                </p>
              </div>

              {/* Reason */}
              <div className="space-y-2">
                <label className="block text-sm font-semibold text-slate-700">
                  Lý do trả hàng (tùy chọn)
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {QUICK_REASONS.map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => setReason(r)}
                      className={`px-2.5 py-1 rounded-lg text-xs font-medium border cursor-pointer ${
                        reason === r
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      {r}
                    </button>
                  ))}
                </div>
                <input
                  type="text"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="Nhập lý do khác nếu có..."
                  className="w-full h-11 px-3.5 rounded-xl border border-slate-200 text-sm"
                />
              </div>

              <div className="flex gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setReturnInvoice(null)}
                  className="h-12 px-5 rounded-2xl border border-slate-200 text-slate-700 font-semibold text-sm cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={totalChosenReturnQty <= 0 || submitting}
                  className="flex-1 h-12 rounded-2xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-sm disabled:opacity-40 cursor-pointer"
                >
                  {submitting
                    ? 'Đang xử lý...'
                    : `Xác nhận trả ${totalChosenReturnQty > 0 ? `${totalChosenReturnQty} món` : 'hàng'}`}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
