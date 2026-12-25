import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Layers,
  Package,
  PackagePlus,
  Pencil,
  Plus,
  ScanBarcode,
  Search,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { Product, ProductBatch, ProductUnitInput } from '../../shared/types';
import { api } from '../lib/api';
import {
  formatDateVi,
  formatNumber,
  formatVnd,
  generateInternalCode,
  normalizeVietnamese,
  parseCurrencyInput,
  suggestBatchCode,
  todayISO,
} from '../lib/format';
import { BarcodeScannerModal } from './BarcodeScannerModal';

interface InventoryPageProps {
  products: Product[];
  prefillNewProduct: { barcode?: string; name?: string } | null;
  onClearPrefillProduct: () => void;
  onRefresh: () => Promise<void>;
  onNotify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

interface UnitFormRow {
  unitName: string;
  conversionQty: string;
  sellPrice: string;
  barcode: string;
}

type StockFilter = 'all' | 'low' | 'out';

export function InventoryPage({
  products,
  prefillNewProduct,
  onClearPrefillProduct,
  onRefresh,
  onNotify,
}: InventoryPageProps) {
  const [search, setSearch] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const [stockFilter, setStockFilter] = useState<StockFilter>('all');
  const [expandedId, setExpandedId] = useState<number | null>(null);

  // Modals
  const [createOpen, setCreateOpen] = useState(false);
  const [restockProduct, setRestockProduct] = useState<Product | null>(null);
  const [editProduct, setEditProduct] = useState<Product | null>(null);
  const [editBatchState, setEditBatchState] = useState<{
    product: Product;
    batch: ProductBatch;
  } | null>(null);
  const [scannerMode, setScannerMode] = useState<'smart_import' | 'fill_create' | null>(null);
  const [saving, setSaving] = useState(false);

  // Create Product Form
  const [newForm, setNewForm] = useState({
    barcode: '',
    name: '',
    unit: 'Lon',
    sellPrice: '',
    importMode: 'unit' as 'unit' | 'pack',
    importPackName: 'Thùng',
    importPackSize: '24',
    initialQty: '1',
    importPrice: '',
    importDate: todayISO(),
    batchCode: suggestBatchCode(),
    lowStockThreshold: '5',
    note: '',
  });
  const [newUnits, setNewUnits] = useState<UnitFormRow[]>([]);

  // Add Batch Form
  const [batchForm, setBatchForm] = useState({
    importMode: 'unit' as 'unit' | 'pack' | 'custom_pack',
    importUnitConversion: 1,
    importUnitName: '',
    customPackName: 'Thùng',
    customPackSize: '24',
    qty: '1',
    importPrice: '',
    importDate: todayISO(),
    batchCode: suggestBatchCode(),
    newSellPrice: '',
    note: '',
  });

  // Edit Product Form
  const [editForm, setEditForm] = useState({
    barcode: '',
    name: '',
    unit: 'Cái',
    sellPrice: '',
    lowStockThreshold: '5',
  });
  const [editUnits, setEditUnits] = useState<UnitFormRow[]>([]);

  // Edit Batch Form
  const [editBatchForm, setEditBatchForm] = useState({
    batchCode: '',
    importDate: todayISO(),
    importPrice: '',
    initialQty: '',
    remainingQty: '',
    note: '',
  });

  // Handle prefill from POS when scanning an unknown barcode or typing a new product name
  useEffect(() => {
    if (prefillNewProduct) {
      const existingCodes = products.map((p) => p.barcode);
      const code =
        prefillNewProduct.barcode?.trim() || generateInternalCode(existingCodes);
      setNewForm({
        barcode: code,
        name: prefillNewProduct.name?.trim() || '',
        unit: 'Lon',
        sellPrice: '',
        importMode: 'unit',
        importPackName: 'Thùng',
        importPackSize: '24',
        initialQty: '10',
        importPrice: '',
        importDate: todayISO(),
        batchCode: suggestBatchCode(),
        lowStockThreshold: '5',
        note: '',
      });
      setNewUnits([]);
      setCreateOpen(true);
      onClearPrefillProduct();
    }
  }, [prefillNewProduct, onClearPrefillProduct, products]);

  const stats = useMemo(() => {
    let totalUnits = 0;
    let totalValue = 0;
    let lowCount = 0;
    let outCount = 0;
    for (const p of products) {
      totalUnits += p.totalStock;
      for (const b of p.batches) totalValue += b.remainingQty * b.importPrice;
      if (p.totalStock <= 0) outCount += 1;
      else if (p.totalStock <= p.lowStockThreshold) lowCount += 1;
    }
    return { totalUnits, totalValue, lowCount, outCount };
  }, [products]);

  const filteredProducts = useMemo(() => {
    const q = normalizeVietnamese(search);
    return products.filter((p) => {
      if (stockFilter === 'out' && p.totalStock > 0) return false;
      if (stockFilter === 'low' && (p.totalStock <= 0 || p.totalStock > p.lowStockThreshold))
        return false;
      if (!q) return true;
      return normalizeVietnamese(p.name).includes(q) || p.barcode.toLowerCase().includes(q);
    });
  }, [products, search, stockFilter]);

  const restockSuggestions = useMemo(() => {
    const q = normalizeVietnamese(search);
    if (!q) return [];
    return products
      .filter((p) => normalizeVietnamese(p.name).includes(q) || p.barcode.toLowerCase().includes(q))
      .slice(0, 5);
  }, [products, search]);

  const openCreateModal = (barcode = '', name = '') => {
    const date = todayISO();
    setNewForm({
      barcode,
      name,
      unit: 'Lon',
      sellPrice: '',
      importMode: 'unit',
      importPackName: 'Thùng',
      importPackSize: '24',
      initialQty: '10',
      importPrice: '',
      importDate: date,
      batchCode: suggestBatchCode(date),
      lowStockThreshold: '5',
      note: '',
    });
    setNewUnits([]);
    setCreateOpen(true);
  };

  const handleAutoGenerateCode = () => {
    const code = generateInternalCode(products.map((p) => p.barcode));
    setNewForm((prev) => ({ ...prev, barcode: code }));
  };

  const openRestockModal = (product: Product) => {
    const date = todayISO();
    setBatchForm({
      importMode: 'unit',
      importUnitConversion: 1,
      importUnitName: product.unit,
      customPackName: 'Thùng',
      customPackSize: '24',
      qty: '10',
      importPrice: product.latestImportPrice ? String(product.latestImportPrice) : '',
      importDate: date,
      batchCode: suggestBatchCode(date),
      newSellPrice: String(product.sellPrice),
      note: '',
    });
    setRestockProduct(product);
  };

  const openEditModal = (product: Product) => {
    setEditForm({
      barcode: product.barcode,
      name: product.name,
      unit: product.unit,
      sellPrice: String(product.sellPrice),
      lowStockThreshold: String(product.lowStockThreshold),
    });
    setEditUnits(
      (product.units || []).map((u) => ({
        unitName: u.unitName,
        conversionQty: String(u.conversionQty),
        sellPrice: String(u.sellPrice),
        barcode: u.barcode || '',
      })),
    );
    setEditProduct(product);
  };

  const parseUnitsForApi = (rows: UnitFormRow[]): ProductUnitInput[] => {
    return rows
      .map((r) => ({
        unitName: r.unitName.trim(),
        conversionQty: Math.floor(Number(r.conversionQty) || 0),
        sellPrice: parseCurrencyInput(r.sellPrice),
        barcode: r.barcode.trim(),
      }))
      .filter((u) => u.unitName.length > 0 && u.conversionQty > 1);
  };

  const openEditBatchModal = (product: Product, batch: ProductBatch) => {
    setEditBatchForm({
      batchCode: batch.batchCode,
      importDate: batch.importDate,
      importPrice: String(batch.importPrice),
      initialQty: String(batch.initialQty),
      remainingQty: String(batch.remainingQty),
      note: batch.note || '',
    });
    setEditBatchState({ product, batch });
  };

  const handleSmartBarcodeDetected = (code: string) => {
    if (scannerMode === 'fill_create') {
      const existing = products.find((p) => p.barcode.toLowerCase() === code.toLowerCase());
      if (existing) {
        setCreateOpen(false);
        openRestockModal(existing);
        onNotify(`Mã này đã có ("${existing.name}") — chuyển sang Nhập thêm lô mới!`, 'info');
      } else {
        setNewForm((prev) => ({ ...prev, barcode: code }));
      }
      return;
    }

    // Smart import mode
    const existing = products.find((p) => p.barcode.toLowerCase() === code.toLowerCase());
    if (existing) {
      openRestockModal(existing);
      onNotify(`Đã tìm thấy "${existing.name}" — hãy nhập số lượng & giá nhập đợt mới`, 'success');
    } else {
      openCreateModal(code);
      onNotify(`Mã mới "${code}" — hãy điền thông tin sản phẩm`, 'info');
    }
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      const finalBarcode =
        newForm.barcode.trim() || generateInternalCode(products.map((p) => p.barcode));
      const conv =
        newForm.importMode === 'pack' ? Math.max(1, Math.floor(Number(newForm.importPackSize) || 1)) : 1;
      const rawQty = Number(newForm.initialQty) || 0;
      const rawImportPrice = parseCurrencyInput(newForm.importPrice);
      const baseQty = rawQty * conv;
      const baseImportPrice = conv > 1 ? Math.round(rawImportPrice / conv) : rawImportPrice;
      const packName = newForm.importPackName.trim() || 'Thùng';

      await api.createProduct({
        barcode: finalBarcode,
        name: newForm.name.trim(),
        unit: newForm.unit.trim() || 'Cái',
        sellPrice: parseCurrencyInput(newForm.sellPrice),
        initialQty: baseQty,
        importPrice: baseImportPrice,
        importDate: newForm.importDate || todayISO(),
        batchCode: newForm.batchCode.trim() || suggestBatchCode(newForm.importDate),
        lowStockThreshold: Number(newForm.lowStockThreshold) || 5,
        note:
          newForm.note.trim() ||
          (conv > 1
            ? `Nhập sỉ ${rawQty} ${packName} × ${conv} ${newForm.unit || 'đv'} (${formatVnd(rawImportPrice)}/${packName})`
            : ''),
        units: parseUnitsForApi(newUnits),
      });
      setCreateOpen(false);
      await onRefresh();
      onNotify('Đã thêm sản phẩm và lô nhập đầu tiên!', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể thêm sản phẩm', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleRestockSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!restockProduct || saving) return;
    setSaving(true);
    try {
      const conv =
        batchForm.importMode === 'custom_pack'
          ? Math.max(1, Math.floor(Number(batchForm.customPackSize) || 1))
          : Math.max(1, batchForm.importUnitConversion || 1);
      const unitLabel =
        batchForm.importMode === 'custom_pack'
          ? batchForm.customPackName.trim() || 'Thùng'
          : batchForm.importUnitName || restockProduct.unit;
      const rawQty = Number(batchForm.qty) || 0;
      const rawImportPrice = parseCurrencyInput(batchForm.importPrice);
      const baseQty = rawQty * conv;
      const baseImportPrice = conv > 1 ? Math.round(rawImportPrice / conv) : rawImportPrice;

      await api.addBatch(restockProduct.id, {
        qty: baseQty,
        importPrice: baseImportPrice,
        importDate: batchForm.importDate || todayISO(),
        batchCode: batchForm.batchCode.trim() || suggestBatchCode(batchForm.importDate),
        newSellPrice: batchForm.newSellPrice
          ? parseCurrencyInput(batchForm.newSellPrice)
          : undefined,
        note:
          batchForm.note.trim() ||
          (conv > 1
            ? `Nhập sỉ ${rawQty} ${unitLabel} × ${conv} ${restockProduct.unit} (${formatVnd(rawImportPrice)}/${unitLabel})`
            : ''),
      });
      const prodName = restockProduct.name;
      setRestockProduct(null);
      await onRefresh();
      onNotify(`Đã nhập thêm lô mới cho "${prodName}"!`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể nhập thêm lô hàng', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleEditSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editProduct || saving) return;
    setSaving(true);
    try {
      await api.updateProduct(editProduct.id, {
        barcode: editForm.barcode.trim(),
        name: editForm.name.trim(),
        unit: editForm.unit.trim() || 'Cái',
        sellPrice: parseCurrencyInput(editForm.sellPrice),
        lowStockThreshold: Number(editForm.lowStockThreshold) || 5,
        units: parseUnitsForApi(editUnits),
      });
      setEditProduct(null);
      await onRefresh();
      onNotify('Đã cập nhật thông tin sản phẩm!', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể cập nhật sản phẩm', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleEditBatchSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editBatchState || saving) return;
    setSaving(true);
    try {
      await api.updateBatch(editBatchState.batch.id, {
        batchCode: editBatchForm.batchCode.trim(),
        importDate: editBatchForm.importDate,
        importPrice: parseCurrencyInput(editBatchForm.importPrice),
        initialQty: Number(editBatchForm.initialQty) || 0,
        remainingQty: Number(editBatchForm.remainingQty) || 0,
        note: editBatchForm.note.trim(),
      });
      setEditBatchState(null);
      await onRefresh();
      onNotify('Đã cập nhật thông tin lô nhập!', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể cập nhật lô hàng', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (product: Product) => {
    if (!window.confirm(`Bạn chắc chắn muốn xóa sản phẩm "${product.name}" khỏi kho?`)) return;
    try {
      await api.deleteProduct(product.id);
      await onRefresh();
      onNotify(`Đã xóa "${product.name}"`, 'info');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể xóa sản phẩm', 'error');
    }
  };

  return (
    <div className="space-y-4 pb-24 lg:pb-8">
      {/* Compact Top Summary Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white p-4 rounded-2xl border border-slate-200/80">
          <p className="text-xs font-medium text-slate-500">Tổng mặt hàng</p>
          <p className="text-2xl font-bold text-slate-900 mt-1">{products.length}</p>
        </div>
        <div className="bg-white p-4 rounded-2xl border border-slate-200/80">
          <p className="text-xs font-medium text-slate-500">Tổng số lượng tồn</p>
          <p className="text-2xl font-bold text-slate-900 mt-1">{formatNumber(stats.totalUnits)}</p>
        </div>
        <div className="bg-white p-4 rounded-2xl border border-slate-200/80">
          <p className="text-xs font-medium text-slate-500">Vốn hàng đang tồn (FIFO)</p>
          <p className="text-xl sm:text-2xl font-bold text-blue-600 mt-1 truncate">
            {formatVnd(stats.totalValue)}
          </p>
        </div>
        <div className="bg-white p-4 rounded-2xl border border-slate-200/80">
          <p className="text-xs font-medium text-slate-500">Sắp hết / Hết hàng</p>
          <p className="text-2xl font-bold text-amber-600 mt-1">
            {stats.lowCount + stats.outCount}
          </p>
        </div>
      </div>

      {/* Action & Filter Bar */}
      <div className="flex flex-col md:flex-row gap-2.5">
        <div className="flex gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => setScannerMode('smart_import')}
            className="flex-1 md:flex-none h-12 px-4 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-sm shadow-sm flex items-center justify-center gap-2 cursor-pointer"
          >
            <ScanBarcode className="w-5 h-5" />
            Quét mã nhập hàng
          </button>
          <button
            type="button"
            onClick={() => openCreateModal()}
            className="flex-1 md:flex-none h-12 px-4 rounded-2xl bg-blue-600 hover:bg-blue-700 text-white font-semibold text-sm shadow-sm flex items-center justify-center gap-2 cursor-pointer"
          >
            <Plus className="w-5 h-5" />
            Thêm sản phẩm
          </button>
        </div>

        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={search}
            onFocus={() => setSearchFocused(true)}
            onBlur={() => window.setTimeout(() => setSearchFocused(false), 180)}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Gõ tên sản phẩm (không cần dấu) để tìm hoặc chọn nhập thêm..."
            className="w-full h-12 pl-11 pr-10 rounded-2xl bg-white border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/25 focus:border-blue-500"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}

          {/* Quick Restock Suggestion Dropdown for products without barcodes */}
          {searchFocused && search.trim().length > 0 && (
            <div className="absolute left-0 right-0 top-[calc(100%+6px)] z-30 bg-white rounded-2xl border border-slate-200 shadow-xl overflow-hidden">
              {restockSuggestions.length > 0 ? (
                <div className="divide-y divide-slate-100">
                  {restockSuggestions.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        openRestockModal(item);
                        setSearch('');
                        setSearchFocused(false);
                      }}
                      className="w-full px-4 py-3 text-left flex items-center justify-between gap-3 hover:bg-blue-50/70 transition cursor-pointer"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-slate-900 truncate">{item.name}</p>
                        <p className="text-xs text-slate-500">
                          Mã: <span className="font-mono">{item.barcode}</span> • Tồn:{' '}
                          <strong>
                            {item.totalStock} {item.unit}
                          </strong>
                        </p>
                      </div>
                      <span className="px-2.5 py-1 rounded-xl bg-blue-600 text-white text-xs font-bold shrink-0">
                        + Nhập thêm
                      </span>
                    </button>
                  ))}
                </div>
              ) : (
                <div className="p-3.5 text-center">
                  <button
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      const autoCode = generateInternalCode(products.map((p) => p.barcode));
                      openCreateModal(autoCode, search.trim());
                      setSearch('');
                      setSearchFocused(false);
                    }}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    Thêm mới "{search.trim()}" (tự tạo mã)
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Quick Stock Filter Chips */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1">
        {(
          [
            { id: 'all', label: `Tất cả (${products.length})` },
            { id: 'low', label: `Sắp hết (${stats.lowCount})` },
            { id: 'out', label: `Hết hàng (${stats.outCount})` },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setStockFilter(tab.id)}
            className={`px-3.5 py-2 rounded-xl text-xs font-semibold transition shrink-0 cursor-pointer ${
              stockFilter === tab.id
                ? 'bg-slate-900 text-white'
                : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Product List */}
      {filteredProducts.length === 0 ? (
        <div className="bg-white rounded-3xl border border-slate-200/80 p-10 text-center">
          <Package className="w-10 h-10 text-slate-300 mx-auto mb-3" />
          <p className="text-base font-semibold text-slate-700">Chưa có sản phẩm phù hợp</p>
          <p className="text-sm text-slate-500 mt-1">
            Bấm <strong>Quét mã nhập hàng</strong> hoặc <strong>Thêm sản phẩm</strong> để bắt đầu.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {filteredProducts.map((product) => {
            const isExpanded = expandedId === product.id;
            const activeBatches = product.batches.filter((b) => b.remainingQty > 0);
            const hasVariedPrice =
              product.minActiveImportPrice !== null &&
              product.maxActiveImportPrice !== null &&
              product.minActiveImportPrice !== product.maxActiveImportPrice;
            const isOut = product.totalStock <= 0;
            const isLow = !isOut && product.totalStock <= product.lowStockThreshold;

            return (
              <div
                key={product.id}
                className="bg-white rounded-2xl border border-slate-200/80 overflow-hidden transition hover:border-slate-300"
              >
                <div className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  {/* Product Main Info */}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center flex-wrap gap-2">
                      <h3 className="text-base font-bold text-slate-900">{product.name}</h3>
                      {isOut && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-rose-100 text-rose-700">
                          Hết hàng
                        </span>
                      )}
                      {isLow && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-100 text-amber-800">
                          <AlertTriangle className="w-3 h-3" /> Sắp hết
                        </span>
                      )}
                      {activeBatches.length > 1 && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-blue-50 text-blue-700">
                          <Layers className="w-3 h-3" /> {activeBatches.length} lô đang tồn
                        </span>
                      )}
                    </div>

                    <p className="text-xs text-slate-400 font-mono mt-1">
                      Mã vạch: {product.barcode}
                    </p>

                    {/* Clean Key Figures */}
                    <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 mt-2.5 text-sm">
                      <div>
                        <span className="text-slate-500 text-xs">Giá bán: </span>
                        <span className="font-bold text-emerald-700">
                          {formatVnd(product.sellPrice)}
                        </span>
                        <span className="text-xs text-slate-400">/{product.unit}</span>
                      </div>

                      <div>
                        <span className="text-slate-500 text-xs">Giá nhập: </span>
                        <span className="font-semibold text-slate-700">
                          {hasVariedPrice
                            ? `${formatNumber(product.minActiveImportPrice)} – ${formatVnd(product.maxActiveImportPrice)}`
                            : formatVnd(product.latestImportPrice)}
                        </span>
                      </div>

                      <div>
                        <span className="text-slate-500 text-xs">Tồn kho: </span>
                        <span
                          className={`font-bold ${
                            isOut
                              ? 'text-rose-600'
                              : isLow
                                ? 'text-amber-600'
                                : 'text-slate-900'
                          }`}
                        >
                          {formatNumber(product.totalStock)} {product.unit}
                        </span>
                      </div>
                    </div>

                    {/* Multi-unit sell prices */}
                    {product.units && product.units.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 mt-2">
                        {product.units.map((u) => (
                          <span
                            key={u.id}
                            className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg bg-emerald-50 border border-emerald-200/70 text-xs text-emerald-800"
                          >
                            <strong>{u.unitName}</strong> ({u.conversionQty} {product.unit}):{' '}
                            <strong className="text-emerald-700">{formatVnd(u.sellPrice)}</strong>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Quick Actions */}
                  <div className="flex items-center gap-2 shrink-0 pt-2 sm:pt-0 border-t sm:border-t-0 border-slate-100">
                    <button
                      type="button"
                      onClick={() => openRestockModal(product)}
                      className="flex-1 sm:flex-none h-10 px-3.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-700 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <PackagePlus className="w-4 h-4" />
                      Nhập thêm
                    </button>
                    <button
                      type="button"
                      onClick={() => openEditModal(product)}
                      className="h-10 w-10 rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50 flex items-center justify-center cursor-pointer"
                      title="Sửa thông tin"
                    >
                      <Pencil className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setExpandedId(isExpanded ? null : product.id)}
                      className="h-10 px-3 rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-50 text-xs font-semibold flex items-center gap-1 cursor-pointer"
                    >
                      Lô hàng
                      {isExpanded ? (
                        <ChevronUp className="w-4 h-4" />
                      ) : (
                        <ChevronDown className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                </div>

                {/* Expandable FIFO Batches Section */}
                {isExpanded && (
                  <div className="bg-slate-50/90 border-t border-slate-100 px-4 py-3.5 space-y-3">
                    <div className="flex items-center justify-between">
                      <p className="text-xs font-semibold text-slate-600">
                        Lịch sử các lô nhập (tự động trừ từ lô cũ nhất trước — FIFO)
                      </p>
                      <button
                        type="button"
                        onClick={() => handleDelete(product)}
                        className="text-xs font-medium text-rose-600 hover:text-rose-700 flex items-center gap-1 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" /> Xóa sản phẩm
                      </button>
                    </div>

                    {product.batches.length === 0 ? (
                      <p className="text-xs text-slate-500 italic">Chưa có lô nhập nào.</p>
                    ) : (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                        {product.batches.map((batch) => {
                          const isOldestActive =
                            activeBatches.length > 0 && activeBatches[0].id === batch.id;
                          const isDepleted = batch.remainingQty <= 0;

                          return (
                            <div
                              key={batch.id}
                              className={`p-3 rounded-xl border text-xs ${
                                isOldestActive
                                  ? 'bg-white border-emerald-300 shadow-2xs'
                                  : isDepleted
                                    ? 'bg-slate-100/70 border-slate-200/70 text-slate-400'
                                    : 'bg-white border-slate-200'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-bold text-slate-800">{batch.batchCode}</span>
                                <div className="flex items-center gap-1.5">
                                  {isOldestActive ? (
                                    <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 text-[10px] font-bold">
                                      Đang xuất trước (FIFO)
                                    </span>
                                  ) : isDepleted ? (
                                    <span className="px-2 py-0.5 rounded-full bg-slate-200 text-slate-500 text-[10px] font-semibold">
                                      Đã bán hết lô
                                    </span>
                                  ) : (
                                    <span className="px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 text-[10px] font-semibold">
                                      Chờ xuất sau
                                    </span>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => openEditBatchModal(product, batch)}
                                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-100 hover:bg-blue-50 text-slate-600 hover:text-blue-700 text-[11px] font-semibold cursor-pointer"
                                    title="Sửa lô nhập này"
                                  >
                                    <Pencil className="w-3 h-3" />
                                    Sửa lô
                                  </button>
                                </div>
                              </div>

                              <div className="mt-2 grid grid-cols-3 gap-2">
                                <div>
                                  <span className="text-slate-400 block">Ngày nhập</span>
                                  <span className="font-medium text-slate-700">
                                    {formatDateVi(batch.importDate)}
                                  </span>
                                </div>
                                <div>
                                  <span className="text-slate-400 block">Giá nhập</span>
                                  <span className="font-bold text-slate-900">
                                    {formatVnd(batch.importPrice)}
                                  </span>
                                </div>
                                <div>
                                  <span className="text-slate-400 block">Còn lại</span>
                                  <span className="font-bold text-emerald-700">
                                    {batch.remainingQty}/{batch.initialQty}
                                  </span>
                                </div>
                              </div>
                              {batch.note && (
                                <p className="mt-1.5 text-[11px] text-slate-500 italic">
                                  Ghi chú: {batch.note}
                                </p>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Modal: Create New Product + First Batch */}
      {createOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/60 backdrop-blur-xs p-0 sm:p-4">
          <div className="w-full sm:max-w-lg bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl overflow-hidden max-h-[92vh] flex flex-col">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
              <h3 className="text-lg font-bold text-slate-900">Thêm sản phẩm mới</h3>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="w-9 h-9 rounded-full bg-slate-100 text-slate-600 flex items-center justify-center cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateSubmit} className="p-5 space-y-4 overflow-y-auto">
              {/* Barcode + Auto Generate + Scan */}
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                  Mã sản phẩm / Mã vạch
                </label>
                <div className="flex flex-wrap sm:flex-nowrap gap-2">
                  <input
                    type="text"
                    value={newForm.barcode}
                    onChange={(e) => setNewForm({ ...newForm, barcode: e.target.value })}
                    placeholder="Quét, nhập tay hoặc để trống tự tạo"
                    className="w-full sm:flex-1 h-12 px-3.5 rounded-xl border border-slate-200 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-blue-500/25 focus:border-blue-500"
                  />
                  <div className="flex gap-2 w-full sm:w-auto shrink-0">
                    <button
                      type="button"
                      onClick={handleAutoGenerateCode}
                      className="flex-1 sm:flex-none h-12 px-3.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-sm font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Wand2 className="w-4 h-4 text-blue-600" />
                      Tự tạo mã
                    </button>
                    <button
                      type="button"
                      onClick={() => setScannerMode('fill_create')}
                      className="flex-1 sm:flex-none h-12 px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <ScanBarcode className="w-4 h-4" />
                      Quét mã
                    </button>
                  </div>
                </div>
                <p className="text-[11px] text-slate-500 mt-1.5">
                  Sản phẩm không có mã vạch? Bấm <strong>Tự tạo mã</strong> hoặc để trống để hệ
                  thống tự cấp mã nội bộ (VD: <span className="font-mono">SP-123456</span>).
                </p>
              </div>

              {/* Name & Unit */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                    Tên sản phẩm *
                  </label>
                  <input
                    required
                    type="text"
                    value={newForm.name}
                    onChange={(e) => setNewForm({ ...newForm, name: e.target.value })}
                    placeholder="Ví dụ: Nước suối Aquafina 500ml"
                    className="w-full h-12 px-3.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/25 focus:border-blue-500"
                  />
                </div>
                <div>
                  <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                    Đơn vị
                  </label>
                  <input
                    type="text"
                    value={newForm.unit}
                    onChange={(e) => setNewForm({ ...newForm, unit: e.target.value })}
                    placeholder="Cái, Chai, Hộp..."
                    className="w-full h-12 px-3.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/25 focus:border-blue-500"
                  />
                </div>
              </div>

              {/* Retail Sell Price */}
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                  Giá bán lẻ / 1 {newForm.unit || 'Lon'} (VNĐ) *
                </label>
                <input
                  required
                  type="text"
                  inputMode="numeric"
                  value={
                    newForm.sellPrice ? formatNumber(parseCurrencyInput(newForm.sellPrice)) : ''
                  }
                  onChange={(e) => setNewForm({ ...newForm, sellPrice: e.target.value })}
                  placeholder="Ví dụ: 12.000"
                  className="w-full h-12 px-3.5 rounded-xl border border-slate-200 text-base font-bold text-emerald-700 focus:outline-none focus:ring-2 focus:ring-blue-500/25 focus:border-blue-500"
                />
              </div>

              {/* Extra Selling Units (Lốc / Thùng / Hộp...) */}
              <div className="p-4 rounded-2xl bg-emerald-50/40 border border-emerald-200/70 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-bold text-emerald-900 uppercase tracking-wide">
                      Đơn vị bán chẵn (Lốc, Thùng...)
                    </p>
                    <p className="text-[11px] text-slate-500">
                      Tùy chọn — đặt giá bán riêng khi khách mua theo lốc / thùng
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      setNewUnits((prev) => [
                        ...prev,
                        { unitName: 'Lốc', conversionQty: '6', sellPrice: '', barcode: '' },
                      ])
                    }
                    className="px-2.5 py-1.5 rounded-xl bg-white border border-emerald-200 text-emerald-700 text-xs font-semibold hover:bg-emerald-50 cursor-pointer"
                  >
                    + Lốc (6 {newForm.unit || 'đv'})
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setNewUnits((prev) => [
                        ...prev,
                        { unitName: 'Thùng', conversionQty: '24', sellPrice: '', barcode: '' },
                      ])
                    }
                    className="px-2.5 py-1.5 rounded-xl bg-white border border-emerald-200 text-emerald-700 text-xs font-semibold hover:bg-emerald-50 cursor-pointer"
                  >
                    + Thùng (24 {newForm.unit || 'đv'})
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setNewUnits((prev) => [
                        ...prev,
                        { unitName: '', conversionQty: '10', sellPrice: '', barcode: '' },
                      ])
                    }
                    className="px-2.5 py-1.5 rounded-xl bg-white border border-slate-200 text-slate-700 text-xs font-semibold hover:bg-slate-50 cursor-pointer"
                  >
                    + Đơn vị khác
                  </button>
                </div>

                {newUnits.length > 0 && (
                  <div className="space-y-2.5">
                    {newUnits.map((row, idx) => (
                      <div
                        key={idx}
                        className="p-3 rounded-xl bg-white border border-slate-200 space-y-2"
                      >
                        <div className="grid grid-cols-12 gap-2 items-end">
                          <div className="col-span-4">
                            <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                              Tên đơn vị
                            </label>
                            <input
                              type="text"
                              value={row.unitName}
                              onChange={(e) =>
                                setNewUnits((prev) =>
                                  prev.map((item, i) =>
                                    i === idx ? { ...item, unitName: e.target.value } : item,
                                  ),
                                )
                              }
                              placeholder="Lốc, Thùng"
                              className="w-full h-10 px-2.5 rounded-lg border border-slate-200 text-xs font-semibold"
                            />
                          </div>
                          <div className="col-span-3">
                            <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                              = mấy {newForm.unit || 'lẻ'}
                            </label>
                            <input
                              type="number"
                              min={2}
                              value={row.conversionQty}
                              onChange={(e) =>
                                setNewUnits((prev) =>
                                  prev.map((item, i) =>
                                    i === idx ? { ...item, conversionQty: e.target.value } : item,
                                  ),
                                )
                              }
                              className="w-full h-10 px-2.5 rounded-lg border border-slate-200 text-xs font-bold text-center"
                            />
                          </div>
                          <div className="col-span-4">
                            <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                              Giá bán (VNĐ)
                            </label>
                            <input
                              type="text"
                              inputMode="numeric"
                              value={
                                row.sellPrice
                                  ? formatNumber(parseCurrencyInput(row.sellPrice))
                                  : ''
                              }
                              onChange={(e) =>
                                setNewUnits((prev) =>
                                  prev.map((item, i) =>
                                    i === idx ? { ...item, sellPrice: e.target.value } : item,
                                  ),
                                )
                              }
                              placeholder="0"
                              className="w-full h-10 px-2.5 rounded-lg border border-slate-200 text-xs font-bold text-emerald-700"
                            />
                          </div>
                          <div className="col-span-1 flex justify-end">
                            <button
                              type="button"
                              onClick={() =>
                                setNewUnits((prev) => prev.filter((_, i) => i !== idx))
                              }
                              className="w-8 h-10 rounded-lg text-slate-400 hover:text-rose-600 flex items-center justify-center cursor-pointer"
                              aria-label="Xóa đơn vị"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </div>
                        <input
                          type="text"
                          value={row.barcode}
                          onChange={(e) =>
                            setNewUnits((prev) =>
                              prev.map((item, i) =>
                                i === idx ? { ...item, barcode: e.target.value } : item,
                              ),
                            )
                          }
                          placeholder="Mã vạch riêng của lốc/thùng (tùy chọn — bỏ trống nếu dùng chung mã)"
                          className="w-full h-9 px-2.5 rounded-lg bg-slate-50 border border-slate-200/80 text-[11px] font-mono"
                        />
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Initial Stock & Wholesale/Retail Batch Import */}
              <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200/80 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-bold text-slate-700 uppercase tracking-wide">
                    Thông tin nhập kho ban đầu
                  </p>
                </div>

                {/* Wholesale vs Retail Import Toggle */}
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setNewForm((prev) => ({
                        ...prev,
                        importMode: 'unit',
                        initialQty: prev.initialQty === '1' ? '10' : prev.initialQty,
                      }))
                    }
                    className={`h-10 rounded-xl border text-xs font-bold transition cursor-pointer ${
                      newForm.importMode === 'unit'
                        ? 'bg-blue-600 text-white border-blue-600'
                        : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    Nhập lẻ ({newForm.unit || 'Lon'})
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setNewForm((prev) => ({
                        ...prev,
                        importMode: 'pack',
                        initialQty: prev.initialQty === '10' ? '1' : prev.initialQty,
                      }))
                    }
                    className={`h-10 rounded-xl border text-xs font-bold transition cursor-pointer ${
                      newForm.importMode === 'pack'
                        ? 'bg-blue-600 text-white border-blue-600'
                        : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    Nhập sỉ theo Thùng / Lốc
                  </button>
                </div>

                {newForm.importMode === 'pack' && (
                  <div className="space-y-2">
                    <div className="flex flex-wrap gap-1.5">
                      {[
                        { label: 'Thùng 24', name: 'Thùng', size: '24' },
                        { label: 'Thùng 30', name: 'Thùng', size: '30' },
                        { label: 'Thùng 12', name: 'Thùng', size: '12' },
                        { label: 'Lốc 6', name: 'Lốc', size: '6' },
                      ].map((preset) => (
                        <button
                          key={preset.label}
                          type="button"
                          onClick={() =>
                            setNewForm((prev) => ({
                              ...prev,
                              importPackName: preset.name,
                              importPackSize: preset.size,
                            }))
                          }
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border cursor-pointer ${
                            newForm.importPackName === preset.name &&
                            newForm.importPackSize === preset.size
                              ? 'bg-blue-50 border-blue-400 text-blue-700'
                              : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                          }`}
                        >
                          {preset.label}
                        </button>
                      ))}
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-semibold text-slate-600 mb-1">
                          Đơn vị nhập sỉ
                        </label>
                        <input
                          type="text"
                          value={newForm.importPackName}
                          onChange={(e) =>
                            setNewForm({ ...newForm, importPackName: e.target.value })
                          }
                          placeholder="Thùng, Kiện, Lốc..."
                          className="w-full h-10 px-3 rounded-xl bg-white border border-slate-200 text-sm font-semibold"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-600 mb-1">
                          1 {newForm.importPackName || 'Thùng'} = mấy {newForm.unit || 'Lon'} *
                        </label>
                        <input
                          required
                          type="number"
                          min={2}
                          value={newForm.importPackSize}
                          onChange={(e) =>
                            setNewForm({ ...newForm, importPackSize: e.target.value })
                          }
                          className="w-full h-10 px-3 rounded-xl bg-white border border-slate-200 text-sm font-bold text-center"
                        />
                      </div>
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">
                      Số lượng nhập (
                      {newForm.importMode === 'pack'
                        ? newForm.importPackName || 'Thùng'
                        : newForm.unit || 'Lon'}
                      ) *
                    </label>
                    <input
                      required
                      type="number"
                      min={0}
                      value={newForm.initialQty}
                      onChange={(e) => setNewForm({ ...newForm, initialQty: e.target.value })}
                      className="w-full h-11 px-3 rounded-xl bg-white border border-slate-200 text-sm font-bold"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">
                      Giá nhập / 1{' '}
                      {newForm.importMode === 'pack'
                        ? newForm.importPackName || 'Thùng'
                        : newForm.unit || 'Lon'}{' '}
                      (VNĐ) *
                    </label>
                    <input
                      required
                      type="text"
                      inputMode="numeric"
                      value={
                        newForm.importPrice
                          ? formatNumber(parseCurrencyInput(newForm.importPrice))
                          : ''
                      }
                      onChange={(e) => setNewForm({ ...newForm, importPrice: e.target.value })}
                      placeholder="0"
                      className="w-full h-11 px-3 rounded-xl bg-white border border-slate-200 text-sm font-bold text-blue-700"
                    />
                  </div>
                </div>

                {newForm.importMode === 'pack' &&
                  Number(newForm.importPackSize) > 1 && (
                    <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 leading-relaxed">
                      Hệ thống tự quy đổi vào kho:{' '}
                      <strong>
                        {formatNumber(
                          (Number(newForm.initialQty) || 0) *
                            Math.max(1, Math.floor(Number(newForm.importPackSize) || 1)),
                        )}{' '}
                        {newForm.unit || 'Lon'}
                      </strong>{' '}
                      • Giá vốn:{' '}
                      <strong>
                        {formatVnd(
                          Math.round(
                            parseCurrencyInput(newForm.importPrice) /
                              Math.max(1, Math.floor(Number(newForm.importPackSize) || 1)),
                          ),
                        )}{' '}
                        / {newForm.unit || 'Lon'}
                      </strong>
                    </div>
                  )}

                <div className="grid grid-cols-3 gap-2.5">
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">
                      Ngày nhập *
                    </label>
                    <input
                      required
                      type="date"
                      value={newForm.importDate}
                      onChange={(e) => setNewForm({ ...newForm, importDate: e.target.value })}
                      className="w-full h-10 px-2.5 rounded-xl bg-white border border-slate-200 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">
                      Mã lô nhập
                    </label>
                    <input
                      type="text"
                      value={newForm.batchCode}
                      onChange={(e) => setNewForm({ ...newForm, batchCode: e.target.value })}
                      className="w-full h-10 px-2.5 rounded-xl bg-white border border-slate-200 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">
                      Báo hết ≤ ({newForm.unit || 'Lon'})
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={newForm.lowStockThreshold}
                      onChange={(e) =>
                        setNewForm({ ...newForm, lowStockThreshold: e.target.value })
                      }
                      className="w-full h-10 px-2.5 rounded-xl bg-white border border-slate-200 text-xs"
                    />
                  </div>
                </div>
              </div>

              <div className="flex gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setCreateOpen(false)}
                  className="h-12 px-5 rounded-2xl border border-slate-200 text-slate-700 font-semibold text-sm cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="flex-1 h-12 rounded-2xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-sm disabled:opacity-50 cursor-pointer"
                >
                  {saving ? 'Đang lưu...' : 'Lưu sản phẩm'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Import New Batch (Restock with possibly different import price!) */}
      {restockProduct && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/60 backdrop-blur-xs p-0 sm:p-4">
          <div className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl overflow-hidden max-h-[92vh] flex flex-col">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
              <div>
                <h3 className="text-lg font-bold text-slate-900">Nhập thêm lô hàng mới</h3>
                <p className="text-xs text-slate-500 mt-0.5">{restockProduct.name}</p>
              </div>
              <button
                type="button"
                onClick={() => setRestockProduct(null)}
                className="w-9 h-9 rounded-full bg-slate-100 text-slate-600 flex items-center justify-center cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleRestockSubmit} className="p-5 space-y-4 overflow-y-auto">
              <div className="p-3 rounded-2xl bg-blue-50/70 border border-blue-100 text-xs text-blue-800 leading-relaxed">
                Tồn hiện tại: <strong>{restockProduct.totalStock} {restockProduct.unit}</strong> •
                Giá nhập lô gần nhất: <strong>{formatVnd(restockProduct.latestImportPrice)}</strong>.
                <br />
                Lô mới sẽ được lưu riêng giá nhập, khi bán tự trừ lô cũ trước (FIFO).
              </div>

              {/* Unit Selector when Restocking (Always supports wholesale Thùng/Lốc conversion) */}
              <div className="space-y-2">
                <label className="block text-xs font-bold text-slate-600 uppercase">
                  Nhập hàng theo đơn vị
                </label>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      setBatchForm((prev) => ({
                        ...prev,
                        importMode: 'unit',
                        importUnitConversion: 1,
                        importUnitName: restockProduct.unit,
                        importPrice: restockProduct.latestImportPrice
                          ? String(restockProduct.latestImportPrice)
                          : prev.importPrice,
                      }))
                    }
                    className={`px-3 py-2 rounded-xl text-xs font-bold border cursor-pointer ${
                      batchForm.importMode === 'unit'
                        ? 'bg-blue-600 text-white border-blue-600'
                        : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    {restockProduct.unit} (lẻ)
                  </button>
                  {(restockProduct.units || []).map((u) => (
                    <button
                      key={u.id}
                      type="button"
                      onClick={() =>
                        setBatchForm((prev) => ({
                          ...prev,
                          importMode: 'pack',
                          importUnitConversion: u.conversionQty,
                          importUnitName: u.unitName,
                          qty: prev.qty === '10' ? '1' : prev.qty,
                          importPrice: restockProduct.latestImportPrice
                            ? String(restockProduct.latestImportPrice * u.conversionQty)
                            : prev.importPrice,
                        }))
                      }
                      className={`px-3 py-2 rounded-xl text-xs font-bold border cursor-pointer ${
                        batchForm.importMode === 'pack' &&
                        batchForm.importUnitConversion === u.conversionQty &&
                        batchForm.importUnitName === u.unitName
                          ? 'bg-blue-600 text-white border-blue-600'
                          : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {u.unitName} ({u.conversionQty} {restockProduct.unit})
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() =>
                      setBatchForm((prev) => ({
                        ...prev,
                        importMode: 'custom_pack',
                        qty: prev.qty === '10' ? '1' : prev.qty,
                        importPrice: restockProduct.latestImportPrice
                          ? String(
                              restockProduct.latestImportPrice *
                                Math.max(1, Number(prev.customPackSize) || 24),
                            )
                          : prev.importPrice,
                      }))
                    }
                    className={`px-3 py-2 rounded-xl text-xs font-bold border cursor-pointer ${
                      batchForm.importMode === 'custom_pack'
                        ? 'bg-blue-600 text-white border-blue-600'
                        : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    Nhập sỉ (Thùng / Kiện)
                  </button>
                </div>

                {batchForm.importMode === 'custom_pack' && (
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Tên quy cách nhập
                      </label>
                      <input
                        type="text"
                        value={batchForm.customPackName}
                        onChange={(e) =>
                          setBatchForm({ ...batchForm, customPackName: e.target.value })
                        }
                        placeholder="Thùng, Kiện..."
                        className="w-full h-10 px-3 rounded-lg bg-white border border-slate-200 text-xs font-semibold"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        1 {batchForm.customPackName || 'Thùng'} = mấy {restockProduct.unit} *
                      </label>
                      <input
                        required
                        type="number"
                        min={2}
                        value={batchForm.customPackSize}
                        onChange={(e) =>
                          setBatchForm({ ...batchForm, customPackSize: e.target.value })
                        }
                        className="w-full h-10 px-3 rounded-lg bg-white border border-slate-200 text-xs font-bold text-center"
                      />
                    </div>
                  </div>
                )}
              </div>

              {(() => {
                const activeConv =
                  batchForm.importMode === 'custom_pack'
                    ? Math.max(1, Math.floor(Number(batchForm.customPackSize) || 1))
                    : batchForm.importMode === 'pack'
                      ? Math.max(1, batchForm.importUnitConversion)
                      : 1;
                const activeUnitName =
                  batchForm.importMode === 'custom_pack'
                    ? batchForm.customPackName || 'Thùng'
                    : batchForm.importUnitName || restockProduct.unit;
                return (
                  <>
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                          Số lượng ({activeUnitName}) *
                        </label>
                        <input
                          required
                          type="number"
                          min={1}
                          value={batchForm.qty}
                          onChange={(e) => setBatchForm({ ...batchForm, qty: e.target.value })}
                          className="w-full h-12 px-3.5 rounded-xl border border-slate-200 text-base font-bold focus:outline-none focus:ring-2 focus:ring-blue-500/25 focus:border-blue-500"
                        />
                      </div>
                      <div>
                        <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                          Giá nhập / 1 {activeUnitName} *
                        </label>
                        <input
                          required
                          type="text"
                          inputMode="numeric"
                          value={
                            batchForm.importPrice
                              ? formatNumber(parseCurrencyInput(batchForm.importPrice))
                              : ''
                          }
                          onChange={(e) =>
                            setBatchForm({ ...batchForm, importPrice: e.target.value })
                          }
                          placeholder="0"
                          className="w-full h-12 px-3.5 rounded-xl border border-slate-200 text-base font-bold text-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500/25 focus:border-blue-500"
                        />
                      </div>
                    </div>

                    {activeConv > 1 && (
                      <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 font-medium">
                        Quy đổi tự động vào kho:{' '}
                        <strong>
                          {formatNumber((Number(batchForm.qty) || 0) * activeConv)}{' '}
                          {restockProduct.unit}
                        </strong>{' '}
                        • Giá vốn:{' '}
                        <strong>
                          {formatVnd(
                            Math.round(parseCurrencyInput(batchForm.importPrice) / activeConv),
                          )}{' '}
                          / {restockProduct.unit}
                        </strong>
                      </div>
                    )}
                  </>
                );
              })()}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                    Ngày nhập *
                  </label>
                  <input
                    required
                    type="date"
                    value={batchForm.importDate}
                    onChange={(e) => setBatchForm({ ...batchForm, importDate: e.target.value })}
                    className="w-full h-12 px-3 rounded-xl border border-slate-200 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                    Mã lô nhập
                  </label>
                  <input
                    type="text"
                    value={batchForm.batchCode}
                    onChange={(e) => setBatchForm({ ...batchForm, batchCode: e.target.value })}
                    className="w-full h-12 px-3 rounded-xl border border-slate-200 text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                  Giá bán hiện tại (có thể sửa nếu giá nhập tăng)
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  value={
                    batchForm.newSellPrice
                      ? formatNumber(parseCurrencyInput(batchForm.newSellPrice))
                      : ''
                  }
                  onChange={(e) => setBatchForm({ ...batchForm, newSellPrice: e.target.value })}
                  className="w-full h-12 px-3.5 rounded-xl border border-slate-200 text-sm font-semibold text-emerald-700"
                />
              </div>

              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                  Ghi chú lô hàng (tùy chọn)
                </label>
                <input
                  type="text"
                  value={batchForm.note}
                  onChange={(e) => setBatchForm({ ...batchForm, note: e.target.value })}
                  placeholder="Ví dụ: Nhà cung cấp A tăng giá nhẹ..."
                  className="w-full h-11 px-3.5 rounded-xl border border-slate-200 text-sm"
                />
              </div>

              <div className="flex gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setRestockProduct(null)}
                  className="h-12 px-5 rounded-2xl border border-slate-200 text-slate-700 font-semibold text-sm cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="flex-1 h-12 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-sm disabled:opacity-50 cursor-pointer"
                >
                  {saving ? 'Đang nhập kho...' : 'Xác nhận nhập lô mới'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Edit Product Info & Units */}
      {editProduct && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/60 backdrop-blur-xs p-0 sm:p-4">
          <div className="w-full sm:max-w-lg bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl overflow-hidden max-h-[92vh] flex flex-col">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
              <h3 className="text-lg font-bold text-slate-900">Sửa thông tin & đơn vị bán</h3>
              <button
                type="button"
                onClick={() => setEditProduct(null)}
                className="w-9 h-9 rounded-full bg-slate-100 text-slate-600 flex items-center justify-center cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleEditSubmit} className="p-5 space-y-4 overflow-y-auto">
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                  Mã sản phẩm / Mã vạch
                </label>
                <div className="flex gap-2">
                  <input
                    required
                    type="text"
                    value={editForm.barcode}
                    onChange={(e) => setEditForm({ ...editForm, barcode: e.target.value })}
                    className="flex-1 h-12 px-3.5 rounded-xl border border-slate-200 text-sm font-mono"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setEditForm((prev) => ({
                        ...prev,
                        barcode: generateInternalCode(products.map((p) => p.barcode)),
                      }))
                    }
                    className="h-12 px-3.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold flex items-center gap-1.5 shrink-0 cursor-pointer"
                  >
                    <Wand2 className="w-4 h-4 text-blue-600" />
                    Tự tạo mã
                  </button>
                </div>
              </div>
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                  Tên sản phẩm
                </label>
                <input
                  required
                  type="text"
                  value={editForm.name}
                  onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
                  className="w-full h-12 px-3.5 rounded-xl border border-slate-200 text-sm"
                />
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div className="col-span-2">
                  <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                    Giá bán (VNĐ)
                  </label>
                  <input
                    required
                    type="text"
                    inputMode="numeric"
                    value={
                      editForm.sellPrice
                        ? formatNumber(parseCurrencyInput(editForm.sellPrice))
                        : ''
                    }
                    onChange={(e) => setEditForm({ ...editForm, sellPrice: e.target.value })}
                    className="w-full h-12 px-3.5 rounded-xl border border-slate-200 text-sm font-bold text-emerald-700"
                  />
                </div>
                <div>
                  <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                    Đơn vị
                  </label>
                  <input
                    type="text"
                    value={editForm.unit}
                    onChange={(e) => setEditForm({ ...editForm, unit: e.target.value })}
                    className="w-full h-12 px-3 rounded-xl border border-slate-200 text-sm"
                  />
                </div>
              </div>
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                  Ngưỡng báo sắp hết hàng ({editForm.unit || 'đv'})
                </label>
                <input
                  type="number"
                  min={0}
                  value={editForm.lowStockThreshold}
                  onChange={(e) =>
                    setEditForm({ ...editForm, lowStockThreshold: e.target.value })
                  }
                  className="w-full h-12 px-3.5 rounded-xl border border-slate-200 text-sm"
                />
              </div>

              {/* Edit Extra Selling Units */}
              <div className="p-4 rounded-2xl bg-emerald-50/40 border border-emerald-200/70 space-y-3">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-bold text-emerald-900 uppercase tracking-wide">
                    Đơn vị bán chẵn (Lốc, Thùng...)
                  </p>
                  {editProduct.latestImportPrice > 0 && (
                    <span className="text-[11px] text-slate-500">
                      Vốn lẻ: {formatVnd(editProduct.latestImportPrice)}/{editForm.unit || 'đv'}
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      setEditUnits((prev) => [
                        ...prev,
                        { unitName: 'Lốc', conversionQty: '6', sellPrice: '', barcode: '' },
                      ])
                    }
                    className="px-2.5 py-1.5 rounded-xl bg-white border border-emerald-200 text-emerald-700 text-xs font-semibold hover:bg-emerald-50 cursor-pointer"
                  >
                    + Lốc (6)
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setEditUnits((prev) => [
                        ...prev,
                        { unitName: 'Thùng', conversionQty: '24', sellPrice: '', barcode: '' },
                      ])
                    }
                    className="px-2.5 py-1.5 rounded-xl bg-white border border-emerald-200 text-emerald-700 text-xs font-semibold hover:bg-emerald-50 cursor-pointer"
                  >
                    + Thùng (24)
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setEditUnits((prev) => [
                        ...prev,
                        { unitName: '', conversionQty: '10', sellPrice: '', barcode: '' },
                      ])
                    }
                    className="px-2.5 py-1.5 rounded-xl bg-white border border-slate-200 text-slate-700 text-xs font-semibold hover:bg-slate-50 cursor-pointer"
                  >
                    + Đơn vị khác
                  </button>
                </div>

                {editUnits.length > 0 && (
                  <div className="space-y-2.5">
                    {editUnits.map((row, idx) => {
                      const convNum = Math.max(1, Number(row.conversionQty) || 1);
                      const unitCostPreview = editProduct.latestImportPrice * convNum;
                      return (
                        <div
                          key={idx}
                          className="p-3 rounded-xl bg-white border border-slate-200 space-y-2"
                        >
                          <div className="grid grid-cols-12 gap-2 items-end">
                            <div className="col-span-4">
                              <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                                Tên đơn vị
                              </label>
                              <input
                                type="text"
                                value={row.unitName}
                                onChange={(e) =>
                                  setEditUnits((prev) =>
                                    prev.map((item, i) =>
                                      i === idx ? { ...item, unitName: e.target.value } : item,
                                    ),
                                  )
                                }
                                placeholder="Lốc, Thùng"
                                className="w-full h-10 px-2.5 rounded-lg border border-slate-200 text-xs font-semibold"
                              />
                            </div>
                            <div className="col-span-3">
                              <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                                = mấy {editForm.unit || 'lẻ'}
                              </label>
                              <input
                                type="number"
                                min={2}
                                value={row.conversionQty}
                                onChange={(e) =>
                                  setEditUnits((prev) =>
                                    prev.map((item, i) =>
                                      i === idx ? { ...item, conversionQty: e.target.value } : item,
                                    ),
                                  )
                                }
                                className="w-full h-10 px-2.5 rounded-lg border border-slate-200 text-xs font-bold text-center"
                              />
                            </div>
                            <div className="col-span-4">
                              <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                                Giá bán (VNĐ)
                              </label>
                              <input
                                type="text"
                                inputMode="numeric"
                                value={
                                  row.sellPrice
                                    ? formatNumber(parseCurrencyInput(row.sellPrice))
                                    : ''
                                }
                                onChange={(e) =>
                                  setEditUnits((prev) =>
                                    prev.map((item, i) =>
                                      i === idx ? { ...item, sellPrice: e.target.value } : item,
                                    ),
                                  )
                                }
                                placeholder="0"
                                className="w-full h-10 px-2.5 rounded-lg border border-slate-200 text-xs font-bold text-emerald-700"
                              />
                            </div>
                            <div className="col-span-1 flex justify-end">
                              <button
                                type="button"
                                onClick={() =>
                                  setEditUnits((prev) => prev.filter((_, i) => i !== idx))
                                }
                                className="w-8 h-10 rounded-lg text-slate-400 hover:text-rose-600 flex items-center justify-center cursor-pointer"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          </div>
                          <div className="flex items-center justify-between gap-2">
                            <input
                              type="text"
                              value={row.barcode}
                              onChange={(e) =>
                                setEditUnits((prev) =>
                                  prev.map((item, i) =>
                                    i === idx ? { ...item, barcode: e.target.value } : item,
                                  ),
                                )
                              }
                              placeholder="Mã vạch riêng của đơn vị này (tùy chọn)"
                              className="flex-1 h-8 px-2.5 rounded-lg bg-slate-50 border border-slate-200/80 text-[11px] font-mono"
                            />
                            {unitCostPreview > 0 && (
                              <span className="text-[10px] text-slate-500 shrink-0">
                                Vốn: {formatVnd(unitCostPreview)}
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
              <div className="flex gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setEditProduct(null)}
                  className="h-12 px-5 rounded-2xl border border-slate-200 text-slate-700 font-semibold text-sm cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="flex-1 h-12 rounded-2xl bg-slate-900 hover:bg-slate-800 text-white font-bold text-sm cursor-pointer"
                >
                  {saving ? 'Đang lưu...' : 'Lưu thay đổi'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Edit Batch */}
      {editBatchState && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/60 backdrop-blur-xs p-0 sm:p-4">
          <div className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl overflow-hidden max-h-[92vh] flex flex-col">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
              <div>
                <h3 className="text-lg font-bold text-slate-900">Sửa thông tin lô nhập</h3>
                <p className="text-xs text-slate-500 mt-0.5">{editBatchState.product.name}</p>
              </div>
              <button
                type="button"
                onClick={() => setEditBatchState(null)}
                className="w-9 h-9 rounded-full bg-slate-100 text-slate-600 flex items-center justify-center cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleEditBatchSubmit} className="p-5 space-y-4 overflow-y-auto">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                    Mã lô nhập *
                  </label>
                  <input
                    required
                    type="text"
                    value={editBatchForm.batchCode}
                    onChange={(e) =>
                      setEditBatchForm({ ...editBatchForm, batchCode: e.target.value })
                    }
                    className="w-full h-12 px-3.5 rounded-xl border border-slate-200 text-sm font-semibold"
                  />
                </div>
                <div>
                  <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                    Ngày nhập *
                  </label>
                  <input
                    required
                    type="date"
                    value={editBatchForm.importDate}
                    onChange={(e) =>
                      setEditBatchForm({ ...editBatchForm, importDate: e.target.value })
                    }
                    className="w-full h-12 px-3 rounded-xl border border-slate-200 text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                  Giá nhập của lô (VNĐ) *
                </label>
                <input
                  required
                  type="text"
                  inputMode="numeric"
                  value={
                    editBatchForm.importPrice
                      ? formatNumber(parseCurrencyInput(editBatchForm.importPrice))
                      : ''
                  }
                  onChange={(e) =>
                    setEditBatchForm({ ...editBatchForm, importPrice: e.target.value })
                  }
                  className="w-full h-12 px-3.5 rounded-xl border border-slate-200 text-base font-bold text-blue-700"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                    Số lượng còn lại *
                  </label>
                  <input
                    required
                    type="number"
                    min={0}
                    value={editBatchForm.remainingQty}
                    onChange={(e) =>
                      setEditBatchForm({ ...editBatchForm, remainingQty: e.target.value })
                    }
                    className="w-full h-12 px-3.5 rounded-xl border border-slate-200 text-base font-bold text-emerald-700"
                  />
                </div>
                <div>
                  <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                    Số lượng nhập ban đầu
                  </label>
                  <input
                    required
                    type="number"
                    min={0}
                    value={editBatchForm.initialQty}
                    onChange={(e) =>
                      setEditBatchForm({ ...editBatchForm, initialQty: e.target.value })
                    }
                    className="w-full h-12 px-3.5 rounded-xl border border-slate-200 text-base font-semibold"
                  />
                </div>
              </div>

              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                  Ghi chú lô hàng
                </label>
                <input
                  type="text"
                  value={editBatchForm.note}
                  onChange={(e) => setEditBatchForm({ ...editBatchForm, note: e.target.value })}
                  placeholder="Ghi chú nguồn nhập, điều chỉnh kiểm kho..."
                  className="w-full h-11 px-3.5 rounded-xl border border-slate-200 text-sm"
                />
              </div>

              <div className="flex gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setEditBatchState(null)}
                  className="h-12 px-5 rounded-2xl border border-slate-200 text-slate-700 font-semibold text-sm cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="flex-1 h-12 rounded-2xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-sm disabled:opacity-50 cursor-pointer"
                >
                  {saving ? 'Đang lưu...' : 'Lưu thông tin lô'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Barcode Scanner Modal */}
      <BarcodeScannerModal
        open={scannerMode !== null}
        title={scannerMode === 'fill_create' ? 'Quét mã sản phẩm mới' : 'Quét mã để nhập hàng'}
        subtitle="Nếu mã đã có trong kho, hệ thống tự mở bảng nhập thêm lô mới"
        onClose={() => setScannerMode(null)}
        onDetected={handleSmartBarcodeDetected}
      />
    </div>
  );
}
