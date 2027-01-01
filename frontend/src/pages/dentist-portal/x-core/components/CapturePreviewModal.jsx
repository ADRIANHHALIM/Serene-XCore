import React, { useEffect, useState } from 'react';
import AppIcon from '../../../../components/AppIcon';
import ModalPortal from '../../../../components/ui/ModalPortal';
import { fetchAuthenticatedCaptureBlobUrl } from '../utils/capturesApi';

const MODE_LABELS = {
  ortho_3d: '3D Ortho',
  xray_slab: 'X-Ray Slab',
  mpr_native: 'MPR Native',
};

const formatSize = (bytes) => {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
};

const formatDate = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('id-ID', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
};

export default function CapturePreviewModal({
  capture,
  study = null,
  onClose,
  onOpenInWorkstation = null,
}) {
  const [blobUrl, setBlobUrl] = useState('');
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [zoom, setZoom] = useState(1);

  useEffect(() => {
    if (!capture) return undefined;
    setBlobUrl('');
    setZoom(1);
    if (!capture.image_url) {
      setFailed(true);
      setLoading(false);
      return undefined;
    }
    let cancelled = false;
    let objectUrl = '';
    const controller = new AbortController();
    setLoading(true);
    setFailed(false);

    fetchAuthenticatedCaptureBlobUrl(capture.image_url, controller.signal)
      .then((url) => {
        if (cancelled) {
          URL.revokeObjectURL(url);
          return;
        }
        objectUrl = url;
        setBlobUrl(url);
        setLoading(false);
      })
      .catch(() => {
        if (!cancelled) {
          setFailed(true);
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [capture?.id, capture?.image_url]);

  useEffect(() => {
    if (!capture) return undefined;
    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onClose?.();
      } else if (event.key === '+' || event.key === '=') {
        setZoom((z) => Math.min(4, Number((z + 0.25).toFixed(2))));
      } else if (event.key === '-') {
        setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))));
      } else if (event.key === '0') {
        setZoom(1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [capture, onClose]);

  if (!capture) return null;

  const modeLabel = MODE_LABELS[capture.capture_mode] || '2D Capture';
  const physW = Number(capture?.provenance?.physical_width_mm);
  const physH = Number(capture?.provenance?.physical_height_mm);
  const spacing = Number(capture?.pixel_spacing_mm);
  const downloadName = `${(capture.title || `capture-${capture.id}`).replace(/[^a-zA-Z0-9._-]+/g, '_')}.png`;

  return (
    <ModalPortal>
      <div
        className="fixed inset-0 z-[120] flex items-center justify-center bg-black/75 p-3 sm:p-6 backdrop-blur-sm"
        role="dialog"
        aria-modal="true"
        aria-label={capture.title || 'Preview 2D Capture'}
        onClick={onClose}
      >
        <div
          className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-slate-700/80 bg-[#0F172A] text-slate-100 shadow-2xl"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Header */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 px-4 py-3 sm:px-5">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="truncate text-base font-semibold text-white">
                  {capture.title || 'Tangkapan Citra 2D'}
                </h2>
                <span className="rounded-md border border-slate-700 bg-slate-800 px-2 py-0.5 font-mono text-[11px] font-medium text-slate-200">
                  {modeLabel}
                </span>
                {Number.isFinite(physW) && Number.isFinite(physH) && (
                  <span className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 font-mono text-[11px] text-emerald-300">
                    {physW.toFixed(1)} × {physH.toFixed(1)} mm
                  </span>
                )}
              </div>
              <p className="mt-0.5 truncate text-xs text-slate-400">
                {[capture.patient_name || study?.patientName, capture.study_name || study?.originalName || capture.study_folder_name]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
                aria-label="Perkecil"
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-slate-700 bg-slate-800/80 text-slate-200 transition hover:bg-slate-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#483AA0]"
              >
                <AppIcon name="ZoomOut" size={16} />
              </button>
              <button
                type="button"
                onClick={() => setZoom(1)}
                title="Reset zoom (0)"
                className="inline-flex min-h-[44px] min-w-[56px] items-center justify-center rounded-xl border border-slate-700 bg-slate-800/80 px-2 font-mono text-xs text-slate-200 transition hover:bg-slate-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#483AA0]"
              >
                {Math.round(zoom * 100)}%
              </button>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(4, Number((z + 0.25).toFixed(2))))}
                aria-label="Perbesar"
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-slate-700 bg-slate-800/80 text-slate-200 transition hover:bg-slate-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#483AA0]"
              >
                <AppIcon name="ZoomIn" size={16} />
              </button>
              <button
                type="button"
                onClick={onClose}
                aria-label="Tutup preview"
                className="ml-1 inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-slate-700 bg-slate-800/80 text-slate-200 transition hover:bg-slate-700 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#483AA0]"
              >
                <AppIcon name="X" size={18} />
              </button>
            </div>
          </div>

          {/* Radiograph Stage */}
          <div
            className="relative flex min-h-[320px] flex-1 items-center justify-center overflow-auto bg-[#060912] p-4"
            onWheel={(e) => {
              if (!e.ctrlKey && !e.metaKey) return;
              e.preventDefault();
              setZoom((z) => {
                const delta = e.deltaY < 0 ? 0.2 : -0.2;
                return Math.max(0.5, Math.min(4, Number((z + delta).toFixed(2))));
              });
            }}
          >
            {loading ? (
              <div className="flex flex-col items-center gap-3 text-slate-400" role="status">
                <AppIcon name="Loader2" size={28} className="animate-spin text-[#9F96E8]" />
                <span className="text-sm">Memuat citra tangkapan…</span>
              </div>
            ) : failed || !blobUrl ? (
              <div className="flex flex-col items-center gap-2 text-center text-slate-400">
                <AppIcon name="ImageOff" size={32} className="text-slate-500" />
                <p className="text-sm font-medium text-slate-200">Citra tangkapan gagal dimuat</p>
                <p className="text-xs text-slate-400">Tutup dialog lalu coba buka kembali.</p>
              </div>
            ) : (
              <img
                src={blobUrl}
                alt={capture.title || 'Tangkapan 2D'}
                style={{ transform: `scale(${zoom})`, transformOrigin: 'center center' }}
                className="max-h-[68vh] max-w-full rounded-lg object-contain shadow-xl transition-transform duration-150"
              />
            )}
          </div>

          {/* Footer */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-800 bg-slate-900/90 px-4 py-3 sm:px-5">
            <div className="min-w-0 flex-1 space-y-0.5 text-xs text-slate-400">
              {capture.provenance?.notes && (
                <p className="truncate text-slate-200">{capture.provenance.notes}</p>
              )}
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 font-mono text-[11px]">
                {Number.isFinite(spacing) && spacing > 0 && <span>{spacing.toFixed(4)} mm/px</span>}
                {capture.width_px && capture.height_px && <span>{capture.width_px}×{capture.height_px} px</span>}
                <span>{formatSize(capture.byte_size)}</span>
                {capture.created_at && <span>{formatDate(capture.created_at)}</span>}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {blobUrl && (
                <a
                  href={blobUrl}
                  download={downloadName}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-semibold text-slate-100 transition hover:bg-slate-700"
                >
                  <AppIcon name="Download" size={14} />
                  <span>Unduh</span>
                </a>
              )}
              {onOpenInWorkstation && study && (
                <button
                  type="button"
                  onClick={() => onOpenInWorkstation(capture, study)}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[#483AA0] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#3B2F88]"
                >
                  <AppIcon name="ExternalLink" size={14} />
                  <span>Buka di Workstation</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </ModalPortal>
  );
}
