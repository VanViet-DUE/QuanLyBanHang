import {
  Banknote,
  Barcode,
  CheckCircle2,
  Layers,
  Minus,
  Plus,
  Printer,
  QrCode,
  ScanBarcode,
  Search,
  ShoppingBag,
  Trash2,
  X,
} from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import type { Invoice, Product } from '../../shared/types';
import { api } from '../lib/api';
import {
  formatDateTimeVi,
  formatNumber,
  formatVnd,
  normalizeVietnamese,
  parseCurrencyInput,
  playScanBeep,
} from '../lib/format';
import { BarcodeScannerModal } from './BarcodeScannerModal';

interface SellUnitOption {
  unitId: number | null;
  unitName: string;
  conversionQty: number;
  sellPrice: number;
}

interface CartItem {
  key: string;
  product: Product;
  unitId: number | null;
  unitName: string;
  conversionQty: number;
  unitPrice: number;
  qty: number;
}

interface PosPageProps {
  products: Product[];
  onSaleCompleted: () => Promise<void>;
  onNotify: (msg: string, type?: 'success' | 'error' | 'info') => void;
  onQuickCreateProduct: (prefill: { barcode?: string; name?: string }) => void;
}

function getSellOptions(product: Product): SellUnitOption[] {
  const base: SellUnitOption = {
    unitId: null,
    unitName: product.unit || 'Cái',
    conversionQty: 1,
    sellPrice: product.sellPrice,
  };
  const extras: SellUnitOption[] = (product.units || []).map((u) => ({
    unitId: u.id,
    unitName: u.unitName,
    conversionQty: u.conversionQty,
    sellPrice: u.sellPrice,
  }));
  return [base, ...extras];
}

export function PosPage({
  products,
  onSaleCompleted,
  onNotify,
  onQuickCreateProduct,
}: PosPageProps) {
  const [search, setSearch] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const [highlightedIdx, setHighlightedIdx] = useState(0);
  const [cart, setCart] = useState<CartItem[]>([]);
  const [discountRaw, setDiscountRaw] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<'cash' | 'transfer'>('cash');
  const [cashReceivedRaw, setCashReceivedRaw] = useState('');
  const [note, setNote] = useState('');
  const [scannerOpen, setScannerOpen] = useState(false);
  const [mobileCartOpen, setMobileCartOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [completedInvoice, setCompletedInvoice] = useState<Invoice | null>(null);

  // Unit & Quantity Picker modal (for multi-unit products or barcode scan selection)
  const [unitPicker, setUnitPicker] = useState<{
    product: Product;
    selectedUnitId: number | null;
    qty: number;
  } | null>(null);

  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const filteredProducts = useMemo(() => {
    const q = normalizeVietnamese(search);
    if (!q) return products;
    return products.filter(
      (p) =>
        normalizeVietnamese(p.name).includes(q) ||
        p.barcode.toLowerCase().includes(q) ||
        (p.units || []).some((u) => u.barcode && u.barcode.toLowerCase().includes(q)),
    );
  }, [products, search]);

  const suggestions = useMemo(() => {
    if (!search.trim()) return [];
    const q = normalizeVietnamese(search);
    return [...filteredProducts]
      .sort((a, b) => {
        const aExact = a.barcode.toLowerCase() === q ? 0 : 1;
        const bExact = b.barcode.toLowerCase() === q ? 0 : 1;
        if (aExact !== bExact) return aExact - bExact;
        const aStarts = normalizeVietnamese(a.name).startsWith(q) ? 0 : 1;
        const bStarts = normalizeVietnamese(b.name).startsWith(q) ? 0 : 1;
        if (aStarts !== bStarts) return aStarts - bStarts;
        return b.totalStock - a.totalStock;
      })
      .slice(0, 6);
  }, [filteredProducts, search]);

  const showSuggestions = searchFocused && search.trim().length > 0;

  // Map productId -> total base units currently in cart
  const usedBaseByProduct = useMemo(() => {
    const m = new Map<number, number>();
    for (const item of cart) {
      m.set(item.product.id, (m.get(item.product.id) || 0) + item.qty * item.conversionQty);
    }
    return m;
  }, [cart]);

  // Map productId -> total line items count in cart (for card badge)
  const cartQtyBadgeByProduct = useMemo(() => {
    const m = new Map<number, number>();
    for (const item of cart) {
      m.set(item.product.id, (m.get(item.product.id) || 0) + item.qty);
    }
    return m;
  }, [cart]);

  const totalItemsCount = useMemo(() => cart.reduce((sum, i) => sum + i.qty, 0), [cart]);
  const subtotal = useMemo(() => cart.reduce((sum, i) => sum + i.unitPrice * i.qty, 0), [cart]);
  const discountAmount = useMemo(
    () => Math.min(subtotal, parseCurrencyInput(discountRaw)),
    [discountRaw, subtotal],
  );
  const finalTotal = Math.max(0, subtotal - discountAmount);
  const cashReceived = parseCurrencyInput(cashReceivedRaw);
  const changeDue = cashReceived > 0 ? cashReceived - finalTotal : 0;

  const addUnitToCart = (product: Product, option: SellUnitOption, addQty = 1) => {
    if (product.totalStock <= 0) {
      onNotify(`"${product.name}" đã hết hàng trong kho`, 'error');
      return false;
    }

    const usedBase = usedBaseByProduct.get(product.id) || 0;
    const remainingBase = product.totalStock - usedBase;
    const neededBase = addQty * option.conversionQty;

    if (neededBase > remainingBase) {
      const maxAdd = Math.floor(remainingBase / option.conversionQty);
      if (maxAdd <= 0) {
        onNotify(
          `Không đủ tồn kho cho "${option.unitName}" (còn ${remainingBase} ${product.unit})`,
          'info',
        );
        return false;
      }
      addQty = maxAdd;
    }

    const key = `${product.id}:${option.unitId ?? 'base'}`;
    setCart((prev) => {
      const existing = prev.find((i) => i.key === key);
      if (existing) {
        return prev.map((i) => (i.key === key ? { ...i, qty: i.qty + addQty } : i));
      }
      return [
        ...prev,
        {
          key,
          product,
          unitId: option.unitId,
          unitName: option.unitName,
          conversionQty: option.conversionQty,
          unitPrice: option.sellPrice,
          qty: addQty,
        },
      ];
    });
    return true;
  };

  const handleSelectProduct = (product: Product, preferredUnitId: number | null = null) => {
    if (product.totalStock <= 0) {
      onNotify(`"${product.name}" đã hết hàng trong kho`, 'error');
      return;
    }
    const options = getSellOptions(product);
    if (options.length > 1) {
      setUnitPicker({
        product,
        selectedUnitId: preferredUnitId,
        qty: 1,
      });
      return;
    }
    const ok = addUnitToCart(product, options[0], 1);
    if (ok) {
      playScanBeep();
    }
  };

  const updateCartQty = (key: string, nextQty: number) => {
    setCart((prev) => {
      const target = prev.find((i) => i.key === key);
      if (!target) return prev;
      if (nextQty <= 0) return prev.filter((i) => i.key !== key);

      // Compute base units used by OTHER lines of the same product
      const otherBase = prev
        .filter((i) => i.product.id === target.product.id && i.key !== key)
        .reduce((s, i) => s + i.qty * i.conversionQty, 0);
      const maxForLine = Math.floor((target.product.totalStock - otherBase) / target.conversionQty);

      if (nextQty > maxForLine) {
        onNotify(
          `Chỉ còn đủ tồn tối đa ${maxForLine} ${target.unitName} (${target.product.totalStock} ${target.product.unit})`,
          'info',
        );
      }
      const clamped = Math.max(0, Math.min(nextQty, maxForLine));
      if (clamped <= 0) return prev.filter((i) => i.key !== key);
      return prev.map((i) => (i.key === key ? { ...i, qty: clamped } : i));
    });
  };

  const findProductByExactBarcode = (
    code: string,
  ): { product: Product; unitId: number | null } | null => {
    const q = code.trim().toLowerCase();
    for (const p of products) {
      if (p.barcode.toLowerCase() === q) return { product: p, unitId: null };
      for (const u of p.units || []) {
        if (u.barcode && u.barcode.toLowerCase() === q) {
          return { product: p, unitId: u.id };
        }
      }
    }
    return null;
  };

  const handleBarcodeLookup = (rawCode: string) => {
    const code = rawCode.trim();
    if (!code) return;
    const found = findProductByExactBarcode(code);
    if (found) {
      playScanBeep();
      setSearch('');
      const options = getSellOptions(found.product);
      if (options.length > 1) {
        // Open unit & qty picker immediately when scanned
        setUnitPicker({
          product: found.product,
          selectedUnitId: found.unitId,
          qty: 1,
        });
      } else {
        const ok = addUnitToCart(found.product, options[0], 1);
        if (ok) onNotify(`Đã thêm: ${found.product.name}`, 'success');
      }
    } else {
      onNotify(`Không tìm thấy mã "${code}". Chuyển sang thêm sản phẩm mới!`, 'info');
      onQuickCreateProduct({ barcode: code });
    }
  };

  const handleSelectSuggestion = (product: Product) => {
    setSearch('');
    setHighlightedIdx(0);
    handleSelectProduct(product, null);
    if (!product.units || product.units.length === 0) {
      if (product.totalStock > 0) onNotify(`Đã thêm: ${product.name}`, 'success');
      searchInputRef.current?.focus();
    }
  };

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' && suggestions.length > 0) {
      e.preventDefault();
      setHighlightedIdx((prev) => (prev + 1) % suggestions.length);
      return;
    }
    if (e.key === 'ArrowUp' && suggestions.length > 0) {
      e.preventDefault();
      setHighlightedIdx((prev) => (prev - 1 + suggestions.length) % suggestions.length);
      return;
    }
    if (e.key === 'Escape') {
      setSearchFocused(false);
      return;
    }
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const q = search.trim();
    if (!q) return;

    const exact = findProductByExactBarcode(q);
    if (exact) {
      handleBarcodeLookup(q);
      return;
    }

    if (suggestions.length > 0) {
      const target = suggestions[Math.min(highlightedIdx, suggestions.length - 1)];
      handleSelectSuggestion(target);
      return;
    }

    onNotify(`Chưa có sản phẩm "${q}" trong kho`, 'info');
  };

  const handleConfirmUnitPicker = (e: React.FormEvent) => {
    e.preventDefault();
    if (!unitPicker) return;
    const options = getSellOptions(unitPicker.product);
    const chosen =
      options.find((o) => o.unitId === unitPicker.selectedUnitId) || options[0];
    const ok = addUnitToCart(unitPicker.product, chosen, Math.max(1, unitPicker.qty));
    if (ok) {
      playScanBeep();
      onNotify(
        `Đã thêm ${unitPicker.qty} ${chosen.unitName} ${unitPicker.product.name}`,
        'success',
      );
      setUnitPicker(null);
    }
  };

  const quickCashSuggestions = useMemo(() => {
    if (finalTotal <= 0) return [];
    const set = new Set<number>([finalTotal]);
    const roundUnits = [10000, 20000, 50000, 100000, 200000, 500000];
    for (const u of roundUnits) {
      const candidate = Math.ceil(finalTotal / u) * u;
      if (candidate >= finalTotal) set.add(candidate);
    }
    return Array.from(set)
      .sort((a, b) => a - b)
      .slice(0, 4);
  }, [finalTotal]);

  const handleCheckout = async () => {
    if (cart.length === 0 || submitting) return;
    setSubmitting(true);
    try {
      const { invoice } = await api.createInvoice({
        items: cart.map((c) => ({
          productId: c.product.id,
          unitId: c.unitId,
          qty: c.qty,
        })),
        discountAmount,
        paymentMethod,
        cashReceived: paymentMethod === 'cash' && cashReceived > 0 ? cashReceived : null,
        note: note.trim(),
      });
      setCompletedInvoice(invoice);
      setCart([]);
      setDiscountRaw('');
      setCashReceivedRaw('');
      setNote('');
      setMobileCartOpen(false);
      await onSaleCompleted();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Thanh toán thất bại', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const renderCartContent = () => (
    <div className="flex flex-col h-full">
      {/* Cart Header */}
      <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center">
            <ShoppingBag className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base font-bold text-slate-900">Đơn hàng hiện tại</h2>
            <p className="text-xs text-slate-500">
              {totalItemsCount > 0 ? `${totalItemsCount} sản phẩm` : 'Chưa có sản phẩm nào'}
            </p>
          </div>
        </div>
        {cart.length > 0 && (
          <button
            type="button"
            onClick={() => {
              setCart([]);
              setDiscountRaw('');
              setCashReceivedRaw('');
            }}
            className="text-xs font-medium text-rose-600 hover:text-rose-700 px-2.5 py-1.5 rounded-lg hover:bg-rose-50 cursor-pointer"
          >
            Xóa hết
          </button>
        )}
      </div>

      {/* Cart Items */}
      <div className="flex-1 overflow-y-auto px-4 py-3 space-y-2.5">
        {cart.length === 0 ? (
          <div className="h-full min-h-[200px] flex flex-col items-center justify-center text-center px-4 py-8">
            <div className="w-14 h-14 rounded-2xl bg-slate-100 text-slate-400 flex items-center justify-center mb-3">
              <ScanBarcode className="w-7 h-7" />
            </div>
            <p className="text-sm font-semibold text-slate-700">Chưa chọn hàng hóa</p>
            <p className="text-xs text-slate-500 mt-1 max-w-[240px]">
              Bấm <strong>Quét mã vạch</strong> hoặc chạm vào sản phẩm bên trái để thêm vào đơn
            </p>
          </div>
        ) : (
          cart.map((item) => (
            <div
              key={item.key}
              className="p-3 rounded-2xl bg-slate-50/90 border border-slate-200/70 space-y-2.5"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-slate-900 leading-snug line-clamp-2">
                    {item.product.name}
                  </p>
                  <div className="flex items-center flex-wrap gap-1.5 mt-1">
                    <span className="px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800 text-[11px] font-bold">
                      {item.unitName}
                      {item.conversionQty > 1
                        ? ` (${item.conversionQty} ${item.product.unit})`
                        : ''}
                    </span>
                    <span className="text-xs text-slate-500">
                      {formatVnd(item.unitPrice)} / {item.unitName}
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => updateCartQty(item.key, 0)}
                  className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg cursor-pointer"
                  aria-label="Xóa khỏi giỏ"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>

              <div className="flex items-center justify-between gap-3">
                <div className="inline-flex items-center rounded-xl bg-white border border-slate-200 overflow-hidden">
                  <button
                    type="button"
                    onClick={() => updateCartQty(item.key, item.qty - 1)}
                    className="w-9 h-9 flex items-center justify-center text-slate-700 hover:bg-slate-100 active:bg-slate-200 cursor-pointer"
                    aria-label="Giảm số lượng"
                  >
                    <Minus className="w-4 h-4" />
                  </button>
                  <input
                    type="number"
                    min={1}
                    value={item.qty}
                    onChange={(e) => updateCartQty(item.key, Number(e.target.value) || 0)}
                    className="w-12 h-9 text-center text-sm font-bold text-slate-900 focus:outline-none bg-transparent"
                  />
                  <button
                    type="button"
                    onClick={() => updateCartQty(item.key, item.qty + 1)}
                    className="w-9 h-9 flex items-center justify-center text-slate-700 hover:bg-slate-100 active:bg-slate-200 cursor-pointer"
                    aria-label="Tăng số lượng"
                  >
                    <Plus className="w-4 h-4" />
                  </button>
                </div>

                <p className="text-sm font-bold text-slate-900">
                  {formatVnd(item.unitPrice * item.qty)}
                </p>
              </div>
            </div>
          ))
        )}
      </div>

      {/* Checkout Footer */}
      <div className="border-t border-slate-200 bg-white px-5 py-4 space-y-3.5">
        {/* Discount by exact amount */}
        <div className="flex items-center justify-between gap-3">
          <label className="text-sm font-medium text-slate-600 shrink-0">Giảm giá (VNĐ)</label>
          <div className="relative w-44">
            <input
              type="text"
              inputMode="numeric"
              value={discountRaw ? formatNumber(parseCurrencyInput(discountRaw)) : ''}
              onChange={(e) => setDiscountRaw(e.target.value)}
              placeholder="0"
              disabled={cart.length === 0}
              className="w-full h-10 pl-3 pr-8 rounded-xl border border-slate-200 text-right text-sm font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 disabled:bg-slate-50"
            />
            <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-slate-400 font-medium">
              ₫
            </span>
          </div>
        </div>

        {/* Totals */}
        <div className="space-y-1.5 pt-1 border-t border-dashed border-slate-200">
          <div className="flex justify-between text-xs text-slate-500">
            <span>Tạm tính</span>
            <span>{formatVnd(subtotal)}</span>
          </div>
          {discountAmount > 0 && (
            <div className="flex justify-between text-xs text-amber-700 font-medium">
              <span>Giảm giá trực tiếp</span>
              <span>- {formatVnd(discountAmount)}</span>
            </div>
          )}
          <div className="flex justify-between items-baseline pt-1">
            <span className="text-sm font-bold text-slate-900">Thành tiền</span>
            <span className="text-2xl font-bold text-emerald-600">{formatVnd(finalTotal)}</span>
          </div>
        </div>

        {/* Payment Method */}
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => setPaymentMethod('cash')}
            className={`h-10 rounded-xl border text-sm font-semibold flex items-center justify-center gap-2 transition cursor-pointer ${
              paymentMethod === 'cash'
                ? 'border-emerald-600 bg-emerald-50 text-emerald-700'
                : 'border-slate-200 text-slate-600 hover:bg-slate-50'
            }`}
          >
            <Banknote className="w-4 h-4" />
            Tiền mặt
          </button>
          <button
            type="button"
            onClick={() => setPaymentMethod('transfer')}
            className={`h-10 rounded-xl border text-sm font-semibold flex items-center justify-center gap-2 transition cursor-pointer ${
              paymentMethod === 'transfer'
                ? 'border-emerald-600 bg-emerald-50 text-emerald-700'
                : 'border-slate-200 text-slate-600 hover:bg-slate-50'
            }`}
          >
            <QrCode className="w-4 h-4" />
            Chuyển khoản
          </button>
        </div>

        {/* Optional Cash Received & Change Calculator */}
        {paymentMethod === 'cash' && finalTotal > 0 && (
          <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200/70 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-600">Khách đưa</span>
              <input
                type="text"
                inputMode="numeric"
                value={cashReceivedRaw ? formatNumber(parseCurrencyInput(cashReceivedRaw)) : ''}
                onChange={(e) => setCashReceivedRaw(e.target.value)}
                placeholder={formatNumber(finalTotal)}
                className="w-36 h-9 px-3 rounded-lg bg-white border border-slate-200 text-right text-sm font-semibold text-slate-900 focus:outline-none focus:border-emerald-500"
              />
            </div>
            <div className="flex flex-wrap gap-1.5">
              {quickCashSuggestions.map((amt) => (
                <button
                  key={amt}
                  type="button"
                  onClick={() => setCashReceivedRaw(String(amt))}
                  className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-xs font-medium text-slate-700 hover:border-emerald-400 hover:text-emerald-700 cursor-pointer"
                >
                  {formatNumber(amt)}
                </button>
              ))}
            </div>
            {cashReceived >= finalTotal && cashReceived > 0 && (
              <div className="flex justify-between text-xs font-semibold text-emerald-700 pt-1 border-t border-slate-200/70">
                <span>Tiền thối lại khách</span>
                <span>{formatVnd(changeDue)}</span>
              </div>
            )}
          </div>
        )}

        {/* Pay Button */}
        <button
          type="button"
          disabled={cart.length === 0 || submitting}
          onClick={handleCheckout}
          className="w-full h-13 rounded-2xl bg-emerald-600 hover:bg-emerald-700 active:scale-[0.99] text-white font-bold text-base shadow-lg shadow-emerald-600/20 disabled:opacity-40 disabled:shadow-none transition flex items-center justify-center gap-2 cursor-pointer"
        >
          {submitting ? (
            <>
              <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin" />
              Đang lưu hóa đơn...
            </>
          ) : (
            <>
              <CheckCircle2 className="w-5 h-5" />
              Thanh toán {finalTotal > 0 ? `• ${formatVnd(finalTotal)}` : ''}
            </>
          )}
        </button>
      </div>
    </div>
  );

  // Compute picker metrics when open
  const pickerOptions = unitPicker ? getSellOptions(unitPicker.product) : [];
  const pickerSelected = unitPicker
    ? pickerOptions.find((o) => o.unitId === unitPicker.selectedUnitId) || pickerOptions[0]
    : null;
  const pickerRemainingBase = unitPicker
    ? Math.max(0, unitPicker.product.totalStock - (usedBaseByProduct.get(unitPicker.product.id) || 0))
    : 0;
  const pickerMaxQty =
    pickerSelected && pickerSelected.conversionQty > 0
      ? Math.floor(pickerRemainingBase / pickerSelected.conversionQty)
      : 0;

  return (
    <div className="flex flex-col lg:flex-row gap-5 h-full">
      {/* Left: Scan + Product Grid */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Scan & Search Bar */}
        <div className="flex flex-col sm:flex-row gap-2.5 mb-4">
          <button
            type="button"
            onClick={() => setScannerOpen(true)}
            className="h-12 px-5 rounded-2xl bg-emerald-600 hover:bg-emerald-700 active:scale-[0.99] text-white font-semibold text-sm shadow-sm shadow-emerald-600/20 flex items-center justify-center gap-2.5 shrink-0 cursor-pointer"
          >
            <ScanBarcode className="w-5 h-5" />
            Quét mã vạch
          </button>

          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              ref={searchInputRef}
              type="text"
              value={search}
              onFocus={() => setSearchFocused(true)}
              onBlur={() => window.setTimeout(() => setSearchFocused(false), 180)}
              onChange={(e) => {
                setSearch(e.target.value);
                setHighlightedIdx(0);
              }}
              onKeyDown={handleSearchKeyDown}
              placeholder="Gõ tên sản phẩm để chọn (không cần dấu) hoặc quét mã..."
              className="w-full h-12 pl-11 pr-10 rounded-2xl bg-white border border-slate-200 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/25 focus:border-emerald-500"
            />
            {search && (
              <button
                type="button"
                onClick={() => {
                  setSearch('');
                  setHighlightedIdx(0);
                }}
                className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            )}

            {/* Instant Autocomplete Suggestion Dropdown */}
            {showSuggestions && (
              <div className="absolute left-0 right-0 top-[calc(100%+6px)] z-40 bg-white rounded-2xl border border-slate-200 shadow-xl overflow-hidden">
                {suggestions.length > 0 ? (
                  <div className="divide-y divide-slate-100 max-h-80 overflow-y-auto">
                    {suggestions.map((item, idx) => {
                      const isOut = item.totalStock <= 0;
                      const isHighlighted = idx === highlightedIdx;
                      const hasMulti = (item.units || []).length > 0;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onMouseDown={(e) => {
                            e.preventDefault();
                            handleSelectSuggestion(item);
                          }}
                          className={`w-full px-4 py-3 text-left flex items-center justify-between gap-3 transition cursor-pointer ${
                            isHighlighted ? 'bg-emerald-50/80' : 'hover:bg-slate-50'
                          } ${isOut ? 'opacity-60' : ''}`}
                        >
                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-slate-900 truncate">
                              {item.name}
                            </p>
                            <p className="text-xs text-slate-500 mt-0.5">
                              Mã: <span className="font-mono">{item.barcode}</span> •{' '}
                              <span
                                className={
                                  isOut ? 'text-rose-600 font-semibold' : 'text-slate-600'
                                }
                              >
                                {isOut ? 'Hết hàng' : `Còn ${item.totalStock} ${item.unit}`}
                              </span>
                              {hasMulti && (
                                <span className="ml-1.5 text-emerald-700 font-medium">
                                  • Có {[item.unit, ...item.units.map((u) => u.unitName)].join('/')}
                                </span>
                              )}
                            </p>
                          </div>
                          <div className="flex items-center gap-2.5 shrink-0">
                            <span className="text-sm font-bold text-emerald-700">
                              {formatVnd(item.sellPrice)}
                            </span>
                            {!isOut && (
                              <span className="px-2.5 py-1 rounded-xl bg-emerald-600 text-white text-xs font-bold">
                                + Chọn
                              </span>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <div className="p-4 text-center space-y-2.5">
                    <p className="text-sm text-slate-600">
                      Không tìm thấy sản phẩm <strong>"{search.trim()}"</strong>
                    </p>
                    <button
                      type="button"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        const val = search.trim();
                        const looksLikeBarcode = /^[A-Za-z0-9-]{6,}$/.test(val) && !val.includes(' ');
                        onQuickCreateProduct(looksLikeBarcode ? { barcode: val } : { name: val });
                      }}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold cursor-pointer"
                    >
                      <Plus className="w-4 h-4" />
                      Thêm nhanh sản phẩm "{search.trim()}" vào kho
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Product Grid */}
        {filteredProducts.length === 0 ? (
          <div className="flex-1 bg-white rounded-3xl border border-slate-200/80 p-10 text-center flex flex-col items-center justify-center">
            <Barcode className="w-10 h-10 text-slate-300 mb-3" />
            <p className="text-base font-semibold text-slate-700">
              {search ? `Không tìm thấy "${search}"` : 'Kho hàng chưa có sản phẩm nào'}
            </p>
            <p className="text-sm text-slate-500 mt-1">
              {search
                ? 'Hãy thử tìm từ khóa khác hoặc bấm nút Quét mã vạch.'
                : 'Vào mục Kho & Sản phẩm để thêm mặt hàng đầu tiên.'}
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-3 pb-28 lg:pb-6">
            {filteredProducts.map((product) => {
              const inCartQty = cartQtyBadgeByProduct.get(product.id) || 0;
              const isOut = product.totalStock <= 0;
              const isLow = !isOut && product.totalStock <= product.lowStockThreshold;
              const hasMultiUnits = (product.units || []).length > 0;

              return (
                <button
                  key={product.id}
                  type="button"
                  disabled={isOut}
                  onClick={() => handleSelectProduct(product, null)}
                  className={`relative text-left p-4 rounded-2xl bg-white border transition active:scale-[0.98] flex flex-col justify-between min-h-[140px] cursor-pointer ${
                    inCartQty > 0
                      ? 'border-emerald-500 ring-2 ring-emerald-500/15 shadow-sm'
                      : 'border-slate-200/80 hover:border-slate-300 hover:shadow-xs'
                  } ${isOut ? 'opacity-55 cursor-not-allowed bg-slate-50' : ''}`}
                >
                  {inCartQty > 0 && (
                    <span className="absolute -top-2 -right-2 min-w-7 h-7 px-2 rounded-full bg-emerald-600 text-white text-xs font-bold flex items-center justify-center shadow-sm">
                      {inCartQty}
                    </span>
                  )}

                  <div>
                    <p className="text-sm font-semibold text-slate-900 leading-snug line-clamp-2">
                      {product.name}
                    </p>
                    <p className="text-[11px] text-slate-400 font-mono mt-1 truncate">
                      {product.barcode}
                    </p>
                    {hasMultiUnits && (
                      <span className="inline-flex items-center gap-1 mt-1.5 px-2 py-0.5 rounded-md bg-blue-50 text-blue-700 text-[10px] font-semibold">
                        <Layers className="w-3 h-3" />
                        {[product.unit, ...product.units.map((u) => u.unitName)].join(' / ')}
                      </span>
                    )}
                  </div>

                  <div className="mt-3 pt-2.5 border-t border-slate-100 flex items-end justify-between gap-1">
                    <div>
                      <p className="text-base font-bold text-emerald-700 leading-none">
                        {formatVnd(product.sellPrice)}
                      </p>
                      <p className="text-[11px] text-slate-400 mt-1">/{product.unit}</p>
                    </div>
                    <span
                      className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${
                        isOut
                          ? 'bg-slate-200 text-slate-600'
                          : isLow
                            ? 'bg-amber-100 text-amber-800'
                            : 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      {isOut ? 'Hết hàng' : `Còn ${product.totalStock}`}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Desktop Sticky Cart Column */}
      <aside className="hidden lg:flex flex-col w-[390px] xl:w-[410px] shrink-0 bg-white rounded-3xl border border-slate-200/80 shadow-xs overflow-hidden sticky top-4 h-[calc(100vh-5.5rem)]">
        {renderCartContent()}
      </aside>

      {/* Mobile Floating Cart Bar */}
      {totalItemsCount > 0 && (
        <div className="lg:hidden fixed bottom-[72px] left-3 right-3 z-30">
          <button
            type="button"
            onClick={() => setMobileCartOpen(true)}
            className="w-full h-14 px-4 rounded-2xl bg-emerald-600 text-white shadow-xl shadow-emerald-900/20 flex items-center justify-between active:scale-[0.99] cursor-pointer"
          >
            <div className="flex items-center gap-3">
              <span className="w-8 h-8 rounded-xl bg-white/20 font-bold text-sm flex items-center justify-center">
                {totalItemsCount}
              </span>
              <div className="text-left">
                <p className="text-xs text-emerald-100 leading-none">Xem giỏ hàng</p>
                <p className="text-base font-bold leading-tight mt-0.5">{formatVnd(finalTotal)}</p>
              </div>
            </div>
            <span className="px-3.5 py-1.5 rounded-xl bg-white text-emerald-700 text-sm font-bold">
              Thanh toán
            </span>
          </button>
        </div>
      )}

      {/* Mobile Full Cart Drawer */}
      {mobileCartOpen && (
        <div className="lg:hidden fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex flex-col justify-end">
          <div className="bg-white rounded-t-3xl h-[88vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="flex justify-center pt-2.5 pb-1">
              <button
                type="button"
                onClick={() => setMobileCartOpen(false)}
                className="w-12 h-1.5 rounded-full bg-slate-300"
                aria-label="Thu gọn giỏ hàng"
              />
            </div>
            <div className="flex justify-end px-4">
              <button
                type="button"
                onClick={() => setMobileCartOpen(false)}
                className="text-xs font-medium text-slate-500 flex items-center gap-1 py-1"
              >
                <X className="w-4 h-4" /> Đóng lại
              </button>
            </div>
            <div className="flex-1 min-h-0">{renderCartContent()}</div>
          </div>
        </div>
      )}

      {/* Quick Unit & Quantity Picker Modal (for Multi-Unit products) */}
      {unitPicker && pickerSelected && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/65 backdrop-blur-xs p-0 sm:p-4">
          <form
            onSubmit={handleConfirmUnitPicker}
            className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl overflow-hidden"
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
              <div className="min-w-0">
                <h3 className="text-base font-bold text-slate-900 truncate">
                  {unitPicker.product.name}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Tồn có thể bán:{' '}
                  <strong className="text-slate-700">
                    {pickerRemainingBase} {unitPicker.product.unit}
                  </strong>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setUnitPicker(null)}
                className="w-9 h-9 rounded-full bg-slate-100 text-slate-600 flex items-center justify-center shrink-0 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              {/* Unit Options */}
              <div className="space-y-2">
                <p className="text-xs font-bold text-slate-500 uppercase">Chọn đơn vị bán</p>
                <div className="grid grid-cols-1 gap-2">
                  {pickerOptions.map((opt) => {
                    const maxInOpt = Math.floor(pickerRemainingBase / opt.conversionQty);
                    const disabled = maxInOpt <= 0;
                    const isSelected = pickerSelected.unitId === opt.unitId;
                    return (
                      <button
                        key={opt.unitId ?? 'base'}
                        type="button"
                        disabled={disabled}
                        onClick={() =>
                          setUnitPicker((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  selectedUnitId: opt.unitId,
                                  qty: Math.min(Math.max(1, prev.qty), Math.max(1, maxInOpt)),
                                }
                              : null,
                          )
                        }
                        className={`p-3.5 rounded-2xl border text-left flex items-center justify-between gap-3 transition cursor-pointer ${
                          isSelected
                            ? 'border-emerald-600 bg-emerald-50/80 ring-2 ring-emerald-500/20'
                            : 'border-slate-200 hover:bg-slate-50'
                        } ${disabled ? 'opacity-45 cursor-not-allowed bg-slate-50' : ''}`}
                      >
                        <div>
                          <p className="text-sm font-bold text-slate-900">
                            {opt.unitName}
                            {opt.conversionQty > 1 ? (
                              <span className="ml-1.5 text-xs font-medium text-slate-500">
                                (= {opt.conversionQty} {unitPicker.product.unit})
                              </span>
                            ) : (
                              <span className="ml-1.5 text-xs font-medium text-slate-500">
                                (Bán lẻ)
                              </span>
                            )}
                          </p>
                          <p className="text-xs text-slate-500 mt-0.5">
                            {disabled
                              ? 'Không đủ tồn cho đơn vị này'
                              : `Còn đủ bán tối đa ${maxInOpt} ${opt.unitName}`}
                          </p>
                        </div>
                        <span className="text-base font-bold text-emerald-700 shrink-0">
                          {formatVnd(opt.sellPrice)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Quantity Stepper */}
              <div className="flex items-center justify-between p-3.5 rounded-2xl bg-slate-50 border border-slate-200/80">
                <span className="text-sm font-semibold text-slate-700">
                  Số lượng ({pickerSelected.unitName})
                </span>
                <div className="inline-flex items-center rounded-xl bg-white border border-slate-200 overflow-hidden">
                  <button
                    type="button"
                    onClick={() =>
                      setUnitPicker((prev) =>
                        prev ? { ...prev, qty: Math.max(1, prev.qty - 1) } : null,
                      )
                    }
                    className="w-10 h-10 flex items-center justify-center text-slate-700 hover:bg-slate-100 cursor-pointer"
                  >
                    <Minus className="w-4 h-4" />
                  </button>
                  <input
                    type="number"
                    min={1}
                    max={Math.max(1, pickerMaxQty)}
                    value={unitPicker.qty}
                    onChange={(e) => {
                      const v = Math.max(1, Math.min(pickerMaxQty || 1, Number(e.target.value) || 1));
                      setUnitPicker((prev) => (prev ? { ...prev, qty: v } : null));
                    }}
                    className="w-14 h-10 text-center text-base font-bold text-slate-900 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setUnitPicker((prev) =>
                        prev
                          ? { ...prev, qty: Math.min(Math.max(1, pickerMaxQty), prev.qty + 1) }
                          : null,
                      )
                    }
                    className="w-10 h-10 flex items-center justify-center text-slate-700 hover:bg-slate-100 cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Action */}
              <button
                type="submit"
                disabled={pickerMaxQty <= 0}
                className="w-full h-12 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-sm shadow-md shadow-emerald-600/20 disabled:opacity-40 cursor-pointer"
              >
                Thêm {unitPicker.qty} {pickerSelected.unitName} vào đơn •{' '}
                {formatVnd(pickerSelected.sellPrice * unitPicker.qty)}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Camera Barcode Scanner */}
      <BarcodeScannerModal
        open={scannerOpen}
        title="Quét mã để bán hàng"
        subtitle="Đưa mã vạch sản phẩm vào khung hình"
        onClose={() => setScannerOpen(false)}
        onDetected={handleBarcodeLookup}
      />

      {/* Completed Invoice Receipt Modal */}
      {completedInvoice && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4">
          <div className="w-full max-w-md bg-white rounded-3xl shadow-2xl overflow-hidden">
            <div className="p-6 text-center bg-emerald-50/70 border-b border-emerald-100">
              <div className="w-14 h-14 mx-auto rounded-full bg-emerald-600 text-white flex items-center justify-center mb-3 shadow-md shadow-emerald-600/25">
                <CheckCircle2 className="w-8 h-8" />
              </div>
              <h3 className="text-xl font-bold text-slate-900">Thanh toán thành công!</h3>
              <p className="text-sm text-slate-600 mt-1">
                Mã hóa đơn: <span className="font-semibold">{completedInvoice.invoiceCode}</span>
              </p>
              <p className="text-xs text-slate-500 mt-0.5">
                {formatDateTimeVi(completedInvoice.createdAt)}
              </p>
            </div>

            <div className="p-5 space-y-3 max-h-[50vh] overflow-y-auto">
              <div className="space-y-2">
                {completedInvoice.items.map((item) => (
                  <div key={item.id} className="flex justify-between text-sm gap-2">
                    <span className="text-slate-700">
                      {item.productName}{' '}
                      <span className="text-slate-400">
                        × {item.qty} {item.unit}
                      </span>
                    </span>
                    <span className="font-semibold text-slate-900 shrink-0">
                      {formatVnd(item.lineTotal)}
                    </span>
                  </div>
                ))}
              </div>

              <div className="pt-3 border-t border-dashed border-slate-200 space-y-1.5 text-sm">
                <div className="flex justify-between text-slate-500">
                  <span>Tạm tính</span>
                  <span>{formatVnd(completedInvoice.subtotal)}</span>
                </div>
                {completedInvoice.discountAmount > 0 && (
                  <div className="flex justify-between text-amber-700">
                    <span>Giảm giá</span>
                    <span>- {formatVnd(completedInvoice.discountAmount)}</span>
                  </div>
                )}
                <div className="flex justify-between text-base font-bold text-slate-900 pt-1">
                  <span>Tổng khách trả</span>
                  <span className="text-emerald-600">{formatVnd(completedInvoice.totalAmount)}</span>
                </div>
                {completedInvoice.paymentMethod === 'cash' &&
                  completedInvoice.cashReceived &&
                  completedInvoice.cashReceived > completedInvoice.totalAmount && (
                    <div className="flex justify-between text-xs text-slate-500">
                      <span>Tiền thối lại</span>
                      <span>
                        {formatVnd(completedInvoice.cashReceived - completedInvoice.totalAmount)}
                      </span>
                    </div>
                  )}
              </div>
            </div>

            <div className="p-5 pt-2 flex gap-2.5">
              <button
                type="button"
                onClick={() => window.print()}
                className="h-12 px-4 rounded-2xl border border-slate-200 text-slate-700 font-semibold text-sm flex items-center justify-center gap-2 hover:bg-slate-50 cursor-pointer"
              >
                <Printer className="w-4 h-4" />
                In hóa đơn
              </button>
              <button
                type="button"
                onClick={() => setCompletedInvoice(null)}
                className="flex-1 h-12 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-sm cursor-pointer"
              >
                Bán đơn mới
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
