import {
  BarcodeDetector as PonyfillBarcodeDetector,
  setZXingModuleOverrides,
  type BarcodeFormat,
} from 'barcode-detector/ponyfill';
import {
  Camera,
  Flashlight,
  ImageUp,
  Keyboard,
  RefreshCw,
  X,
  ZoomIn,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { playScanBeep } from '../lib/format';

// Serve WASM directly from our own domain (avoids external CDN failures)
setZXingModuleOverrides({
  locateFile: (path: string) => {
    if (path.endsWith('.wasm')) return '/wasm/zxing_reader.wasm';
    return path;
  },
});

const BARCODE_FORMATS: BarcodeFormat[] = [
  'ean_13',
  'ean_8',
  'upc_a',
  'upc_e',
  'code_128',
  'code_39',
  'code_93',
  'itf',
  'codabar',
  'qr_code',
];

interface UnifiedDetector {
  detect(source: ImageBitmapSource): Promise<{ rawValue: string }[]>;
}

let cachedDetectorPromise: Promise<UnifiedDetector> | null = null;

async function getBarcodeDetector(): Promise<UnifiedDetector> {
  if (cachedDetectorPromise) return cachedDetectorPromise;

  cachedDetectorPromise = (async () => {
    // 1. Prefer native hardware-accelerated BarcodeDetector (Android Chrome / Edge)
    const NativeDetector = (
      window as unknown as {
        BarcodeDetector?: {
          getSupportedFormats?: () => Promise<string[]>;
          new (opts?: { formats?: string[] }): UnifiedDetector;
        };
      }
    ).BarcodeDetector;

    if (NativeDetector) {
      try {
        const supported = NativeDetector.getSupportedFormats
          ? await NativeDetector.getSupportedFormats()
          : BARCODE_FORMATS;
        const usable = BARCODE_FORMATS.filter((f) => supported.includes(f));
        if (usable.includes('ean_13') && usable.includes('code_128')) {
          return new NativeDetector({ formats: usable });
        }
      } catch {
        // Fall through to WASM ponyfill
      }
    }

    // 2. Fallback to ZXing-C++ WebAssembly (iPhone Safari, Firefox, Desktop)
    return new PonyfillBarcodeDetector({ formats: BARCODE_FORMATS });
  })().catch((err) => {
    cachedDetectorPromise = null;
    throw err;
  });

  return cachedDetectorPromise;
}

interface BarcodeScannerModalProps {
  open: boolean;
  title?: string;
  subtitle?: string;
  onClose: () => void;
  onDetected: (code: string) => void;
}

export function BarcodeScannerModal({
  open,
  title = 'Quét mã vạch sản phẩm',
  subtitle = 'Giữ mã vạch cách camera 10–20cm, đủ ánh sáng',
  onClose,
  onDetected,
}: BarcodeScannerModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const handledRef = useRef(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const onCloseRef = useRef(onClose);
  const onDetectedRef = useRef(onDetected);
  onCloseRef.current = onClose;
  onDetectedRef.current = onDetected;

  const [cameras, setCameras] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string | null>(null);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [status, setStatus] = useState<'starting' | 'scanning' | 'error'>('starting');
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [manualCode, setManualCode] = useState('');

  // Camera hardware controls
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [zoomSupported, setZoomSupported] = useState(false);
  const [zoomed, setZoomed] = useState(false);
  const [scanningFile, setScanningFile] = useState(false);

  const stopStream = () => {
    const stream = streamRef.current;
    streamRef.current = null;
    if (stream) {
      for (const track of stream.getTracks()) {
        try {
          track.stop();
        } catch {
          // ignore
        }
      }
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  };

  useEffect(() => {
    if (!open) {
      stopStream();
      setSelectedDeviceId(null);
      setFacingMode('environment');
      setTorchOn(false);
      setZoomed(false);
      setCameraError(null);
      return;
    }

    handledRef.current = false;
    setManualCode('');
    setCameraError(null);
    setStatus('starting');
    setTorchSupported(false);
    setTorchOn(false);
    setZoomSupported(false);
    setZoomed(false);

    let cancelled = false;
    let scanTimer: number | null = null;

    const startCameraAndScan = async () => {
      stopStream();

      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setStatus('error');
        setCameraError(
          'Trình duyệt không hỗ trợ mở Camera trực tiếp (hoặc chưa dùng HTTPS). Bạn hãy dùng nút "Quét từ ảnh" hoặc nhập mã bên dưới.',
        );
        return;
      }

      // Open HD stream (crucial for crisp 1D EAN-13 barcode bars)
      const videoConstraint: MediaTrackConstraints = selectedDeviceId
        ? {
            deviceId: { exact: selectedDeviceId },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          }
        : {
            facingMode: { ideal: facingMode },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          };

      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: videoConstraint,
          audio: false,
        });
      } catch {
        // Fallback without HD resolution constraints
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: selectedDeviceId
              ? { deviceId: { exact: selectedDeviceId } }
              : { facingMode },
            audio: false,
          });
        } catch (err2) {
          if (cancelled) return;
          setStatus('error');
          const msg = err2 instanceof Error ? err2.message.toLowerCase() : '';
          const ua = navigator.userAgent.toLowerCase();
          const isInApp =
            ua.includes('zalo') ||
            ua.includes('fban') ||
            ua.includes('fbav') ||
            ua.includes('line');

          if (isInApp) {
            setCameraError(
              'Trình duyệt mở trong Zalo / Facebook thường chặn Camera. Hãy bấm dấu "..." chọn "Mở bằng Chrome / Safari", hoặc dùng nút "Quét từ ảnh" bên dưới.',
            );
          } else if (msg.includes('permission') || msg.includes('notallowed')) {
            setCameraError(
              'Bạn chưa cấp quyền Camera. Hãy bấm biểu tượng ổ khóa trên thanh địa chỉ → Cho phép Camera, hoặc dùng nút "Quét từ ảnh" bên dưới.',
            );
          } else {
            setCameraError(
              'Không thể bật Camera trên thiết bị này. Hãy thử bấm "Đổi camera", dùng nút "Quét từ ảnh" hoặc nhập tay bên dưới.',
            );
          }
          return;
        }
      }

      if (cancelled) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }

      streamRef.current = stream;

      const video = videoRef.current;
      if (!video) return;
      video.srcObject = stream;
      video.setAttribute('playsinline', 'true');
      try {
        await video.play();
      } catch {
        // iOS sometimes resolves play on loadedmetadata
      }

      // Enumerate available cameras AFTER permission is granted so labels are visible
      try {
        const allDevices = await navigator.mediaDevices.enumerateDevices();
        const videoInputs = allDevices.filter((d) => d.kind === 'videoinput');
        if (!cancelled) {
          setCameras(videoInputs);
          const currentTrack = stream.getVideoTracks()[0];
          const activeId = currentTrack?.getSettings()?.deviceId;
          if (!selectedDeviceId && activeId) {
            // Remember active device without re-triggering effect
          }
        }
      } catch {
        // ignore
      }

      // Check torch / zoom / autofocus capabilities
      const track = stream.getVideoTracks()[0];
      if (track && typeof track.getCapabilities === 'function') {
        try {
          const caps = track.getCapabilities() as MediaTrackCapabilities & {
            torch?: boolean;
            zoom?: { min: number; max: number };
            focusMode?: string[];
          };
          if (caps.torch) setTorchSupported(true);
          if (caps.zoom && caps.zoom.max > caps.zoom.min) setZoomSupported(true);
          if (caps.focusMode?.includes('continuous')) {
            await track.applyConstraints({
              advanced: [{ focusMode: 'continuous' } as MediaTrackConstraintSet],
            });
          }
        } catch {
          // ignore unsupported hardware constraints
        }
      }

      // Initialize BarcodeDetector (native Android ML Kit or ZXing-C++ WASM)
      let detector: UnifiedDetector;
      try {
        detector = await getBarcodeDetector();
      } catch {
        if (!cancelled) {
          setStatus('error');
          setCameraError(
            'Không tải được bộ giải mã mã vạch. Vui lòng kiểm tra mạng và tải lại trang.',
          );
        }
        return;
      }

      if (cancelled) return;
      setStatus('scanning');

      // Continuous full-HD frame scanning loop (never downsamples!)
      const scanLoop = async () => {
        if (cancelled || handledRef.current) return;
        const vid = videoRef.current;
        if (vid && vid.readyState >= 2 && vid.videoWidth > 0 && vid.videoHeight > 0) {
          try {
            const results = await detector.detect(vid);
            if (!cancelled && !handledRef.current && results && results.length > 0) {
              const code = (results[0].rawValue || '').trim();
              if (code) {
                handledRef.current = true;
                playScanBeep();
                stopStream();
                onDetectedRef.current(code);
                onCloseRef.current();
                return;
              }
            }
          } catch {
            // Ignore transient frame decode errors
          }
        }
        if (!cancelled && !handledRef.current) {
          scanTimer = window.setTimeout(scanLoop, 120);
        }
      };

      scanLoop();
    };

    startCameraAndScan();

    return () => {
      cancelled = true;
      if (scanTimer !== null) window.clearTimeout(scanTimer);
      stopStream();
    };
  }, [open, selectedDeviceId, facingMode]);

  if (!open) return null;

  const handleSwitchCamera = () => {
    if (cameras.length > 1) {
      const currentTrack = streamRef.current?.getVideoTracks()[0];
      const activeId = selectedDeviceId || currentTrack?.getSettings()?.deviceId;
      const curIdx = cameras.findIndex((c) => c.deviceId === activeId);
      const nextIdx = curIdx >= 0 ? (curIdx + 1) % cameras.length : 0;
      setSelectedDeviceId(cameras[nextIdx].deviceId);
    } else {
      setSelectedDeviceId(null);
      setFacingMode((prev) => (prev === 'environment' ? 'user' : 'environment'));
    }
  };

  const handleToggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track || !torchSupported) return;
    try {
      const next = !torchOn;
      await track.applyConstraints({
        advanced: [{ torch: next } as MediaTrackConstraintSet],
      });
      setTorchOn(next);
    } catch {
      // ignore
    }
  };

  const handleToggleZoom = async () => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track || !zoomSupported || typeof track.getCapabilities !== 'function') return;
    try {
      const caps = track.getCapabilities() as MediaTrackCapabilities & {
        zoom?: { min: number; max: number };
      };
      if (!caps.zoom) return;
      const target = zoomed
        ? caps.zoom.min
        : Math.min(caps.zoom.max, Math.max(caps.zoom.min, 2));
      await track.applyConstraints({
        advanced: [{ zoom: target } as MediaTrackConstraintSet],
      });
      setZoomed(!zoomed);
    } catch {
      // ignore
    }
  };

  const handleFileScan = async (file: File) => {
    setScanningFile(true);
    setCameraError(null);
    try {
      const detector = await getBarcodeDetector();
      let source: ImageBitmap | HTMLImageElement;
      if (typeof createImageBitmap === 'function') {
        source = await createImageBitmap(file);
      } else {
        const url = URL.createObjectURL(file);
        source = await new Promise<HTMLImageElement>((resolve, reject) => {
          const img = new Image();
          img.onload = () => {
            URL.revokeObjectURL(url);
            resolve(img);
          };
          img.onerror = (e) => {
            URL.revokeObjectURL(url);
            reject(e);
          };
          img.src = url;
        });
      }

      const results = await detector.detect(source);
      if ('close' in source && typeof source.close === 'function') {
        source.close();
      }

      if (results && results.length > 0 && results[0].rawValue?.trim()) {
        const code = results[0].rawValue.trim();
        playScanBeep();
        stopStream();
        onDetectedRef.current(code);
        onCloseRef.current();
      } else {
        setCameraError(
          'Không đọc được mã vạch trong ảnh. Hãy chụp gần hơn, rõ nét toàn bộ vạch đen và không bị chói sáng.',
        );
      }
    } catch {
      setCameraError('Không thể đọc ảnh mã vạch này. Bạn hãy thử chụp lại rõ hơn hoặc nhập tay.');
    } finally {
      setScanningFile(false);
    }
  };

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = manualCode.trim();
    if (!cleaned) return;
    playScanBeep();
    stopStream();
    onDetectedRef.current(cleaned);
    onCloseRef.current();
  };

  const currentTrackId =
    selectedDeviceId || streamRef.current?.getVideoTracks()[0]?.getSettings()?.deviceId;
  const activeCamIdx = cameras.findIndex((c) => c.deviceId === currentTrackId);

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/75 backdrop-blur-xs p-0 sm:p-4">
      <div className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl overflow-hidden max-h-[94vh] flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-100 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0">
              <Camera className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-base font-bold text-slate-900 truncate">{title}</h3>
              <p className="text-xs text-slate-500 truncate">{subtitle}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 rounded-full bg-slate-100 text-slate-600 hover:bg-slate-200 flex items-center justify-center shrink-0 cursor-pointer"
            aria-label="Đóng"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 sm:p-5 space-y-3.5 overflow-y-auto">
          {/* HD Live Video Viewport */}
          <div className="relative bg-slate-950 rounded-2xl overflow-hidden aspect-[4/3] w-full flex items-center justify-center">
            <video
              ref={videoRef}
              playsInline
              muted
              autoPlay
              className="w-full h-full object-cover"
            />

            {/* Visual Scanning Guide Frame (overlay only — does not crop/downsample!) */}
            {status === 'scanning' && (
              <div className="absolute inset-0 pointer-events-none flex flex-col items-center justify-center">
                <div className="relative w-[82%] h-[44%] rounded-2xl border-2 border-emerald-400/80 shadow-[0_0_0_9999px_rgba(15,23,42,0.38)] overflow-hidden">
                  <div className="absolute left-3 right-3 top-0 h-0.5 bg-emerald-400 shadow-[0_0_10px_#34d399] animate-scanline" />
                </div>
              </div>
            )}

            {/* Status Pill */}
            {status === 'scanning' && (
              <div className="absolute top-2.5 left-2.5 right-2.5 flex items-center justify-between pointer-events-none">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-slate-900/75 text-emerald-300 text-[11px] font-semibold backdrop-blur-xs">
                  <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                  Đang quét HD...
                </span>
                {cameras.length > 1 && activeCamIdx >= 0 && (
                  <span className="px-2 py-0.5 rounded-full bg-slate-900/75 text-slate-200 text-[10px] backdrop-blur-xs">
                    Cam {activeCamIdx + 1}/{cameras.length}
                  </span>
                )}
              </div>
            )}

            {status === 'starting' && !cameraError && (
              <div className="absolute inset-0 flex flex-col items-center justify-center bg-slate-950/85 text-white gap-2">
                <div className="w-7 h-7 border-2 border-emerald-400 border-t-transparent rounded-full animate-spin" />
                <span className="text-sm text-slate-200">Đang bật camera HD...</span>
              </div>
            )}

            {cameraError && (
              <div className="absolute inset-0 flex items-center justify-center bg-slate-950/90 p-5 text-center">
                <p className="text-sm text-amber-300 leading-relaxed">{cameraError}</p>
              </div>
            )}
          </div>

          {/* Quick Camera Controls */}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={handleSwitchCamera}
              className="flex-1 min-w-[115px] flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl border border-slate-200 text-slate-700 text-xs sm:text-sm font-semibold hover:bg-slate-50 active:scale-[0.99] cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" />
              Đổi camera {cameras.length > 1 && activeCamIdx >= 0 ? `(${activeCamIdx + 1}/${cameras.length})` : ''}
            </button>

            {torchSupported && (
              <button
                type="button"
                onClick={handleToggleTorch}
                className={`flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl border text-xs sm:text-sm font-semibold cursor-pointer ${
                  torchOn
                    ? 'border-amber-400 bg-amber-50 text-amber-800'
                    : 'border-slate-200 text-slate-700 hover:bg-slate-50'
                }`}
              >
                <Flashlight className="w-4 h-4" />
                Đèn pin
              </button>
            )}

            {zoomSupported && (
              <button
                type="button"
                onClick={handleToggleZoom}
                className={`flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl border text-xs sm:text-sm font-semibold cursor-pointer ${
                  zoomed
                    ? 'border-blue-400 bg-blue-50 text-blue-700'
                    : 'border-slate-200 text-slate-700 hover:bg-slate-50'
                }`}
              >
                <ZoomIn className="w-4 h-4" />
                {zoomed ? '2x' : '1x'}
              </button>
            )}

            <button
              type="button"
              disabled={scanningFile}
              onClick={() => fileInputRef.current?.click()}
              className="flex-1 min-w-[115px] flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-700 text-xs sm:text-sm font-semibold hover:bg-emerald-100 active:scale-[0.99] disabled:opacity-50 cursor-pointer"
            >
              <ImageUp className="w-4 h-4" />
              {scanningFile ? 'Đang đọc ảnh...' : 'Quét từ ảnh'}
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

          <p className="text-[11px] text-slate-500 leading-relaxed">
            Mẹo: Giữ sản phẩm thẳng, cách camera 10–20cm. Nếu điện thoại có nhiều ống kính bị mờ
            khi đưa gần, bấm <strong>Đổi camera</strong> hoặc bật <strong>Zoom 2x</strong> /{' '}
            <strong>Đèn pin</strong>.
          </p>

          {/* Manual fallback */}
          <form onSubmit={handleManualSubmit} className="pt-2.5 border-t border-slate-100">
            <label className="text-xs font-medium text-slate-500 mb-1.5 flex items-center gap-1.5">
              <Keyboard className="w-3.5 h-3.5" />
              Hoặc nhập mã vạch thủ công / máy quét cầm tay:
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
