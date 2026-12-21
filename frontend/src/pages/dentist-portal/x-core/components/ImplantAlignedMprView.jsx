import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  computeImplantAlignedPlaneBasis,
  sampleObliqueSlicePlane,
} from '../utils/implantMprMath.mjs';

const ObliquePaneCanvas = ({
  title,
  accentClass,
  imageData,
  implant,
  planeMode,
  offsetMm = 0,
  fovMm = 34,
}) => {
  const canvasRef = useRef(null);

  const resliced = useMemo(() => {
    if (!imageData || !implant) return null;
    const basis = computeImplantAlignedPlaneBasis(implant, planeMode);
    return sampleObliqueSlicePlane(imageData, basis, {
      widthPx: 192,
      heightPx: 192,
      fovMm,
      offsetAlongNormalMm: offsetMm,
    });
  }, [fovMm, imageData, implant, offsetMm, planeMode]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !resliced) return;
    const { widthPx, heightPx, scalars, min, max } = resliced;
    canvas.width = widthPx;
    canvas.height = heightPx;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const img = ctx.createImageData(widthPx, heightPx);
    const span = Math.max(max - min, 1e-5);
    for (let i = 0; i < scalars.length; i += 1) {
      const g = Math.max(0, Math.min(255, Math.round(((scalars[i] - min) / span) * 255)));
      const p = i * 4;
      img.data[p] = g;
      img.data[p + 1] = g;
      img.data[p + 2] = g;
      img.data[p + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);

    // Draw implant axis / outline overlay in plane coordinates
    const pxPerMm = widthPx / fovMm;
    const cx = widthPx / 2;
    const cy = heightPx / 2;
    const rPx = ((implant.diameter || 4.1) / 2) * pxPerMm;
    const halfLenPx = ((implant.length || 10) / 2) * pxPerMm;

    ctx.save();
    ctx.strokeStyle = '#38bdf8';
    ctx.fillStyle = 'rgba(56, 189, 248, 0.22)';
    ctx.lineWidth = 1.5;
    if (planeMode === 'cross_section') {
      ctx.beginPath();
      ctx.arc(cx, cy, rPx, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    } else {
      ctx.fillRect(cx - rPx, cy - halfLenPx, rPx * 2, halfLenPx * 2);
      ctx.strokeRect(cx - rPx, cy - halfLenPx, rPx * 2, halfLenPx * 2);
      ctx.strokeStyle = '#e0f2fe';
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(cx, cy - halfLenPx - 6);
      ctx.lineTo(cx, cy + halfLenPx + 6);
      ctx.stroke();
      // Draw transverse cut depth indicator line
      const cutY = cy + offsetMm * pxPerMm;
      ctx.strokeStyle = '#facc15';
      ctx.setLineDash([2, 2]);
      ctx.beginPath();
      ctx.moveTo(0, cutY);
      ctx.lineTo(widthPx, cutY);
      ctx.stroke();
    }
    ctx.restore();
  }, [fovMm, implant, offsetMm, planeMode, resliced]);

  return (
    <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-slate-800 bg-black">
      <div className="flex items-center justify-between border-b border-slate-800/80 bg-slate-950/90 px-2.5 py-1">
        <span className={`text-[10px] font-semibold uppercase tracking-wider ${accentClass}`}>
          {title}
        </span>
        <span className="font-mono text-[9.5px] text-slate-400">
          {planeMode === 'cross_section' ? `${offsetMm >= 0 ? '+' : ''}${offsetMm.toFixed(1)} mm` : 'Oblique'}
        </span>
      </div>
      <div className="flex min-h-0 flex-1 items-center justify-center p-1">
        <canvas ref={canvasRef} className="max-h-full max-w-full object-contain" />
      </div>
    </div>
  );
};

const ImplantAlignedMprView = ({ imageData, implant }) => {
  const halfLen = Math.max(2, Number(implant?.length || 10) / 2);
  const [depthMm, setDepthMm] = useState(0);

  useEffect(() => {
    setDepthMm(0);
  }, [implant?.id]);

  if (!imageData || !implant) {
    return (
      <div className="flex h-full items-center justify-center rounded-xl border border-slate-800 bg-slate-950 p-4 text-center text-xs text-slate-400">
        Select or place an implant to inspect Implant-Aligned Oblique MPR planes.
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-1">
      <ObliquePaneCanvas
        title="Longitudinal 1 (Buccolingual)"
        accentClass="text-sky-300"
        imageData={imageData}
        implant={implant}
        planeMode="longitudinal_x"
        offsetMm={depthMm}
      />
      <ObliquePaneCanvas
        title="Longitudinal 2 (Mesiodistal)"
        accentClass="text-emerald-300"
        imageData={imageData}
        implant={implant}
        planeMode="longitudinal_y"
        offsetMm={depthMm}
      />
      <div className="flex min-h-0 flex-1 flex-col gap-1">
        <ObliquePaneCanvas
          title="Transverse (Collar → Apex)"
          accentClass="text-amber-300"
          imageData={imageData}
          implant={implant}
          planeMode="cross_section"
          offsetMm={depthMm}
        />
        <div className="flex items-center gap-2 rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1.5 text-[10px] text-slate-300">
          <span className="font-mono text-cyan-300">Collar</span>
          <input
            type="range"
            min={-halfLen}
            max={halfLen}
            step={0.5}
            value={depthMm}
            onChange={(e) => setDepthMm(Number(e.target.value))}
            className="h-1 flex-1 cursor-pointer accent-amber-400"
          />
          <span className="font-mono text-amber-300">Apex</span>
        </div>
      </div>
    </div>
  );
};

export default ImplantAlignedMprView;
