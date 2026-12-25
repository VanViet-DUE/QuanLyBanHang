import { Html5Qrcode, Html5QrcodeSupportedFormats } from 'html5-qrcode';
import { Camera, ImageUp, Keyboard, RefreshCw, X } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { playScanBeep } from '../lib/format';

interface BarcodeScannerModalProps {
  open: boolean;
  title?: string;
  subtitle?: string;
  onClose: () => void;
  onDetected: (code: string) => void;
}

const SUPPORTED_FORMATS = [
  Html5QrcodeSupportedFormats.EAN_13,
  Html5QrcodeSupportedFormats.EAN_8,
  Html5QrcodeSupportedFormats.UPC_A,
  Html5QrcodeSupportedFormats.UPC_E,
  Html5QrcodeSupportedFormats.CODE_128,
  Html5QrcodeSupportedFormats.CODE_39,
  Html5QrcodeSupportedFormats.ITF,
  Html5QrcodeSupportedFormats.CODABAR,
  Html5QrcodeSupportedFormats.QR_CODE,
];

export function BarcodeScannerModal({
  open,
  title = 'Quét mã vạch sản phẩm',
  subtitle = 'Đưa mã vạch vào giữa khung hình để tự động nhận diện',
  onClose,
  onDetected,
}: BarcodeScannerModalProps) {
  const uniqueId = useId().replace(/:/g, '');
  const readerId = `barcode-reader-${uniqueId}`;
  const scannerRef = useRef<Html5Qrcode | null>(null);
  const handledRef = useRef(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [cameraError, setCameraError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [manualCode, setManualCode] = useState('');
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');

  useEffect(() => {
    if (!open) return;

    handledRef.current = false;
    setCameraError(null);
    setManualCode('');
    let cancelled = false;

    const startScanner = async () => {
      setStarting(true);
      try {
        const scanner = new Html5Qrcode(readerId, {
          formatsToSupport: SUPPORTED_FORMATS,
          verbose: false,
        });
        scannerRef.current = scanner;

        await scanner.start(
          { facingMode },
          {
            fps: 12,
            qrbox: { width: 260, height: 150 },
            aspectRatio: 1.4,
          },
          (decodedText) => {
            if (handledRef.current || cancelled) return;
            handledRef.current = true;
            playScanBeep();
            const code = decodedText.trim();
            scanner
              .stop()
              .catch(() => {})
              .finally(() => {
                onDetected(code);
                onClose();
              });
          },
          () => {
            // Ignore frame-level misses
          },
        );
      } catch (err) {
        if (!cancelled) {
          const msg = err instanceof Error ? err.message : '';
          if (msg.toLowerCase().includes('permission') || msg.toLowerCase().includes('notallowed')) {
            setCameraError(
              'Bạn chưa cấp quyền Camera. Hãy bấm cho phép Camera trên trình duyệt, hoặc chọn ảnh mã vạch / nhập tay bên dưới.',
            );
          } else if (window.location.protocol !== 'https:' && window.location.hostname !== 'localhost') {
            setCameraError(
              'Điện thoại yêu cầu kết nối HTTPS để mở Camera trực tiếp. Bạn có thể chụp ảnh mã vạch bằng nút "Quét từ ảnh" bên dưới hoặc nhập tay.',
            );
          } else {
            setCameraError(
              'Không tìm thấy Camera trên thiết bị này. Bạn có thể chọn ảnh mã vạch hoặc nhập mã trực tiếp bên dưới.',
            );
          }
        }
      } finally {
        if (!cancelled) setStarting(false);
      }
    };

    const timer = window.setTimeout(startScanner, 120);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      const scanner = scannerRef.current;
      scannerRef.current = null;
      if (scanner) {
        if (scanner.isScanning) {
          scanner
            .stop()
            .then(() => scanner.clear())
            .catch(() => {});
        } else {
          try {
            scanner.clear();
          } catch {
            // ignore
          }
        }
      }
    };
  }, [open, facingMode, readerId, onClose, onDetected]);

  if (!open) return null;

  const handleFileScan = async (file: File) => {
    try {
      setCameraError(null);
      let scanner = scannerRef.current;
      if (!scanner) {
        scanner = new Html5Qrcode(readerId, {
          formatsToSupport: SUPPORTED_FORMATS,
          verbose: false,
        });
        scannerRef.current = scanner;
      } else if (scanner.isScanning) {
        await scanner.stop();
      }
      const code = await scanner.scanFile(file, true);
      playScanBeep();
      onDetected(code.trim());
      onClose();
    } catch {
      setCameraError('Không đọc được mã vạch trong ảnh. Hãy chụp rõ nét hơn hoặc nhập tay mã bên dưới.');
    }
  };

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = manualCode.trim();
    if (!cleaned) return;
    playScanBeep();
    onDetected(cleaned);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/70 backdrop-blur-xs p-0 sm:p-4">
      <div className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl overflow-hidden animate-in fade-in">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-emerald-50 text-emerald-600 flex items-center justify-center">
              <Camera className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900">{title}</h3>
              <p className="text-xs text-slate-500">{subtitle}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 rounded-full bg-slate-100 text-slate-600 hover:bg-slate-200 flex items-center justify-center cursor-pointer"
            aria-label="Đóng"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Camera Viewport */}
        <div className="p-5 space-y-4">
          <div className="relative bg-slate-950 rounded-2xl overflow-hidden min-h-[220px] flex items-center justify-center">
            <div id={readerId} className="w-full" />
            {starting && !cameraError && (
              <div className="absolute inset-0 flex flex-col items-center justify-center bg-slate-950/80 text-white gap-2">
                <div className="w-7 h-7 border-2 border-emerald-400 border-t-transparent rounded-full animate-spin" />
                <span className="text-sm text-slate-200">Đang bật camera...</span>
              </div>
            )}
            {cameraError && (
              <div className="p-5 text-center space-y-3">
                <p className="text-sm text-amber-300 leading-relaxed">{cameraError}</p>
              </div>
            )}
          </div>

          {/* Camera controls */}
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => setFacingMode((prev) => (prev === 'environment' ? 'user' : 'environment'))}
              className="flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl border border-slate-200 text-slate-700 text-sm font-medium hover:bg-slate-50 active:scale-[0.99] cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" />
              Đổi camera
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-700 text-sm font-medium hover:bg-emerald-100 active:scale-[0.99] cursor-pointer"
            >
              <ImageUp className="w-4 h-4" />
              Quét từ ảnh
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) handleFileScan(file);
                e.target.value = '';
              }}
            />
          </div>

          {/* Manual fallback */}
          <form onSubmit={handleManualSubmit} className="pt-2 border-t border-slate-100">
            <label className="block text-xs font-medium text-slate-500 mb-1.5 flex items-center gap-1.5">
              <Keyboard className="w-3.5 h-3.5" />
              Hoặc nhập mã vạch thủ công / dùng máy quét cầm tay:
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                value={manualCode}
                onChange={(e) => setManualCode(e.target.value)}
                placeholder="Nhập mã vạch..."
                className="flex-1 h-11 px-3.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500"
              />
              <button
                type="submit"
                disabled={!manualCode.trim()}
                className="px-4 h-11 rounded-xl bg-slate-900 text-white text-sm font-semibold disabled:opacity-40 hover:bg-slate-800 cursor-pointer"
              >
                Xác nhận
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
