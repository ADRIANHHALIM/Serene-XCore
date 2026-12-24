import React, { useEffect, useRef, useState } from 'react';

const RADIOGRAPH_TYPES = [
  { id: 'BITEWING', label: 'Bitewing' },
  { id: 'PERIAPICAL', label: 'Periapikal' },
  { id: 'PANORAMIC', label: 'Panoramik' },
  { id: 'OCCLUSAL', label: 'Oklusal' },
  { id: 'CEPHALOMETRIC', label: 'Sefalometri' },
  { id: 'OTHER', label: 'Lainnya' },
];

export default function RegionCaptureModal({ imageDataUrl, onClose, onSave }) {
  const imgRef = useRef(null);
  const [radiographType, setRadiographType] = useState('PERIAPICAL');
  const [title, setTitle] = useState(
    () => `Capture ${new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}`,
  );
  const [toothInput, setToothInput] = useState('');
  const [crop, setCrop] = useState(null); // normalized { x, y, w, h } in [0..1]
  const [dragStart, setDragStart] = useState(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape' && !saving) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, saving]);

  const toNorm = (e) => {
    const rect = imgRef.current?.getBoundingClientRect();
    if (!rect || !rect.width || !rect.height) return null;
    return {
      x: Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height)),
    };
  };

  const handlePointerDown = (e) => {
    const pt = toNorm(e);
    if (!pt) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    setDragStart(pt);
    setCrop({ x: pt.x, y: pt.y, w: 0, h: 0 });
  };

  const handlePointerMove = (e) => {
    if (!dragStart) return;
    const pt = toNorm(e);
    if (!pt) return;
    setCrop({
      x: Math.min(dragStart.x, pt.x),
      y: Math.min(dragStart.y, pt.y),
      w: Math.abs(pt.x - dragStart.x),
      h: Math.abs(pt.y - dragStart.y),
    });
  };

  const handlePointerUp = () => {
    if (!dragStart) return;
    setDragStart(null);
    if (crop && (crop.w < 0.02 || crop.h < 0.02)) {
      setCrop(null);
    }
  };

  const handleSubmit = async () => {
    if (saving || !imgRef.current) return;
    setSaving(true);
    try {
      const img = imgRef.current;
      const natW = img.naturalWidth || img.width;
      const natH = img.naturalHeight || img.height;
      const region = crop && crop.w >= 0.02 && crop.h >= 0.02 ? crop : { x: 0, y: 0, w: 1, h: 1 };
      const sx = Math.round(region.x * natW);
      const sy = Math.round(region.y * natH);
      const sw = Math.max(16, Math.round(region.w * natW));
      const sh = Math.max(16, Math.round(region.h * natH));

      const canvas = document.createElement('canvas');
      canvas.width = sw;
      canvas.height = sh;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);

      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
      const toothNumbers = toothInput
        .split(/[\s,;]+/)
        .map((s) => s.trim())
        .filter(Boolean);

      await onSave({
        blob,
        title: title.trim() || 'Clinical Capture',
        radiographType,
        toothNumbers,
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 1200,
        background: 'rgba(10, 12, 16, 0.78)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 20,
      }}
      onClick={() => !saving && onClose()}
    >
      <div
        style={{
          width: 'min(760px, 95vw)',
          maxHeight: '92vh',
          overflow: 'auto',
          background: '#161920',
          border: '1px solid rgba(255,255,255,0.12)',
          borderRadius: 10,
          padding: 16,
          color: '#e6e8ec',
          display: 'flex',
          flexDirection: 'column',
          gap: 12,
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div>
            <div style={{ fontSize: 14, fontWeight: 600 }}>Capture 2D Region</div>
            <div style={{ fontSize: 12, opacity: 0.7 }}>
              Seret pada gambar untuk memotong area tertentu, atau biarkan kosong untuk seluruh tampilan.
            </div>
          </div>
          <button type="button" className="ws-btn is-small" onClick={onClose} disabled={saving}>
            Tutup
          </button>
        </div>

        <div
          style={{
            position: 'relative',
            alignSelf: 'center',
            maxWidth: '100%',
            maxHeight: '52vh',
            userSelect: 'none',
            cursor: 'crosshair',
            border: '1px solid rgba(255,255,255,0.12)',
            borderRadius: 6,
            overflow: 'hidden',
            background: '#000',
          }}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
        >
          <img
            ref={imgRef}
            src={imageDataUrl}
            alt="Region capture preview"
            draggable={false}
            style={{ display: 'block', maxWidth: '100%', maxHeight: '52vh', objectFit: 'contain' }}
          />
          {crop && crop.w > 0.01 && crop.h > 0.01 && (
            <div
              style={{
                position: 'absolute',
                left: `${crop.x * 100}%`,
                top: `${crop.y * 100}%`,
                width: `${crop.w * 100}%`,
                height: `${crop.h * 100}%`,
                border: '2px solid #3b82f6',
                background: 'rgba(59, 130, 246, 0.14)',
                boxSizing: 'border-box',
                pointerEvents: 'none',
              }}
            />
          )}
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
          <span style={{ fontSize: 12, opacity: 0.75, marginRight: 4 }}>Tipe Radiograf:</span>
          {RADIOGRAPH_TYPES.map((rt) => (
            <button
              key={rt.id}
              type="button"
              className={`ws-btn is-small${radiographType === rt.id ? ' is-plate' : ''}`}
              onClick={() => setRadiographType(rt.id)}
            >
              {rt.label}
            </button>
          ))}
          {crop && (
            <button
              type="button"
              className="ws-btn is-small"
              style={{ marginLeft: 'auto' }}
              onClick={() => setCrop(null)}
            >
              Reset Crop
            </button>
          )}
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 180px', gap: 8 }}>
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Judul capture (mis. Bitewing regio 36-37)"
            style={{
              background: '#0f1116',
              border: '1px solid rgba(255,255,255,0.14)',
              borderRadius: 6,
              padding: '7px 10px',
              color: '#e6e8ec',
              fontSize: 13,
            }}
          />
          <input
            type="text"
            value={toothInput}
            onChange={(e) => setToothInput(e.target.value)}
            placeholder="Nomor gigi (opsional)"
            style={{
              background: '#0f1116',
              border: '1px solid rgba(255,255,255,0.14)',
              borderRadius: 6,
              padding: '7px 10px',
              color: '#e6e8ec',
              fontSize: 13,
            }}
          />
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" className="ws-btn" onClick={onClose} disabled={saving}>
            Batal
          </button>
          <button type="button" className="ws-btn is-plate" onClick={handleSubmit} disabled={saving}>
            {saving ? 'Menyimpan...' : 'Simpan 2D Region Capture'}
          </button>
        </div>
      </div>
    </div>
  );
}
