import React, { useState } from 'react';
import { displayToImageNormalized } from '../utils/imageOrientation.mjs';
import {
  computeImplant2DOverlayGeometry,
  computeImage2DNerveClearance,
  translateImage2DImplant,
  rotateImage2DImplant,
  implant2DLabel,
} from '../utils/radiographImplant2d.mjs';

const toPts = (pts) => pts.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');

const RadiographImplant2DOverlay = ({
  imageWidth,
  imageHeight,
  calibration = null,
  implants2d = [],
  nerveLines2d = [],
  selectedImplantId = null,
  showSafetyEnvelope = false,
  readOnly = false,
  orientation = null,
  onDragStart,
  onSelectImplant,
  onUpdateImplant,
}) => {
  const [hoveredId, setHoveredId] = useState(null);
  if (!imageWidth || !imageHeight || (implants2d.length === 0 && nerveLines2d.length === 0)) {
    return null;
  }

  const startDrag = (e, implant, mode) => {
    if (readOnly || typeof onUpdateImplant !== 'function') return;
    e.preventDefault();
    e.stopPropagation();
    onSelectImplant?.(implant.id);
    const svg = e.currentTarget.ownerSVGElement;
    if (!svg) return;
    const toImageCoords = (clientX, clientY) => {
      const rect = svg.getBoundingClientRect();
      if (!rect.width || !rect.height) return null;
      const point = displayToImageNormalized({
        x: (clientX - rect.left) / rect.width,
        y: (clientY - rect.top) / rect.height,
      }, orientation);
      return [point.x * imageWidth, point.y * imageHeight];
    };
    const startPt = toImageCoords(e.clientX, e.clientY);
    if (!startPt) return;
    const initial = implant;
    let moved = false;
    const onMove = (ev) => {
      const cur = toImageCoords(ev.clientX, ev.clientY);
      if (!cur) return;
      if (!moved) {
        moved = true;
        onDragStart?.(implant.id);
      }
      if (mode === 'translate') {
        onUpdateImplant(implant.id, translateImage2DImplant(initial, [cur[0] - startPt[0], cur[1] - startPt[1]]));
      } else if (mode === 'rotate') {
        const dx = cur[0] - initial.positionPx[0];
        const dy = cur[1] - initial.positionPx[1];
        const deg = (Math.atan2(-dx, dy) * 180) / Math.PI;
        onUpdateImplant(implant.id, rotateImage2DImplant(initial, deg));
      }
    };
    const cleanup = () => {
      window.removeEventListener('pointermove', onMove, true);
      window.removeEventListener('pointerup', cleanup, true);
      window.removeEventListener('pointercancel', cleanup, true);
    };
    window.addEventListener('pointermove', onMove, true);
    window.addEventListener('pointerup', cleanup, true);
    window.addEventListener('pointercancel', cleanup, true);
  };

  return (
    <svg
      className="pointer-events-none absolute inset-0 z-20 h-full w-full overflow-visible"
      viewBox={`0 0 ${imageWidth} ${imageHeight}`}
      preserveAspectRatio="none"
    >
      {nerveLines2d.map((line) => {
        const pts = Array.isArray(line?.pointsPx) ? line.pointsPx : [];
        return (
        <g key={line.id}>
          {pts.length >= 2 && (
            <polyline
              points={toPts(pts)}
              fill="none"
              stroke="#FF4D6D"
              strokeWidth={Math.max(2, imageWidth * 0.0025)}
              strokeLinecap="round"
              strokeLinejoin="round"
              opacity={0.9}
            />
          )}
          {pts.map((pt, idx) => (
            <circle
              key={`${line.id}-${idx}`}
              cx={pt[0]}
              cy={pt[1]}
              r={Math.max(3, imageWidth * 0.003)}
              fill="#FF4D6D"
              stroke="#ffffff"
              strokeWidth={1}
            />
          ))}
        </g>
        );
      })}

      {implants2d.map((imp, idx) => {
        const geom = computeImplant2DOverlayGeometry(imp, calibration);
        if (!geom) return null;
        const isSelected = imp.id === selectedImplantId;
        const clearance = computeImage2DNerveClearance(imp, nerveLines2d, calibration);
        const stroke = clearance.hasWarning ? '#f87171' : (isSelected ? '#38bdf8' : '#cbd5e1');
        const fill = clearance.hasWarning ? 'rgba(239,68,68,0.28)' : 'rgba(56,189,248,0.24)';

        const showLabel = isSelected || hoveredId === imp.id || clearance.hasWarning;

        return (
          <g
            key={imp.id}
            onPointerEnter={() => setHoveredId(imp.id)}
            onPointerLeave={() => setHoveredId((prev) => (prev === imp.id ? null : prev))}
          >
            {showSafetyEnvelope && geom.safetyEnvelopePolygonPx && (
              <polygon
                points={toPts(geom.safetyEnvelopePolygonPx)}
                fill="rgba(56, 189, 248, 0.06)"
                stroke="#0ea5e9"
                strokeWidth={Math.max(1, imageWidth * 0.0012)}
                strokeDasharray="4 3"
              />
            )}
            <polygon
              points={toPts(geom.outlinePolygonPx)}
              fill={fill}
              stroke={stroke}
              strokeWidth={Math.max(1.5, imageWidth * 0.002)}
              style={{ pointerEvents: readOnly ? 'none' : 'auto', cursor: readOnly ? 'default' : 'grab' }}
              onPointerDown={(e) => startDrag(e, imp, 'translate')}
            />
            {geom.attachmentsPx?.abutment && (
              <polygon
                points={toPts(geom.attachmentsPx.abutment)}
                fill="rgba(234, 179, 8, 0.28)"
                stroke="#facc15"
                strokeWidth={Math.max(1.2, imageWidth * 0.0015)}
              />
            )}
            {geom.attachmentsPx?.crown && (
              <polygon
                points={toPts(geom.attachmentsPx.crown)}
                fill="rgba(248, 244, 227, 0.22)"
                stroke="#fde68a"
                strokeWidth={Math.max(1.2, imageWidth * 0.0015)}
                strokeDasharray="3 2"
              />
            )}
            {geom.attachmentsPx?.healingCap && (
              <polygon
                points={toPts(geom.attachmentsPx.healingCap)}
                fill="rgba(226, 232, 240, 0.30)"
                stroke="#e2e8f0"
                strokeWidth={Math.max(1.2, imageWidth * 0.0015)}
              />
            )}
            {geom.attachmentsPx?.scanBody && (
              <polygon
                points={toPts(geom.attachmentsPx.scanBody)}
                fill="rgba(167, 243, 208, 0.25)"
                stroke="#6ee7b7"
                strokeWidth={Math.max(1.2, imageWidth * 0.0015)}
              />
            )}
            {geom.attachmentsPx?.guideSleeve && (
              <polygon
                points={toPts(geom.attachmentsPx.guideSleeve)}
                fill="rgba(148, 163, 184, 0.24)"
                stroke="#cbd5e1"
                strokeWidth={Math.max(1.2, imageWidth * 0.0015)}
              />
            )}
            <line
              x1={geom.collarPx[0]}
              y1={geom.collarPx[1]}
              x2={geom.apexPx[0]}
              y2={geom.apexPx[1]}
              stroke="#e0f2fe"
              strokeWidth={Math.max(1, imageWidth * 0.0012)}
              strokeDasharray="4 3"
            />
            {isSelected && !readOnly && (
              <circle
                cx={geom.apexPx[0]}
                cy={geom.apexPx[1]}
                r={Math.max(5, imageWidth * 0.005)}
                fill="#38bdf8"
                stroke="#ffffff"
                strokeWidth={1.5}
                style={{ pointerEvents: 'auto', cursor: 'crosshair' }}
                onPointerDown={(e) => startDrag(e, imp, 'rotate')}
              />
            )}
            {showLabel && (
              <text
                x={geom.collarPx[0] + 6}
                y={geom.collarPx[1] - 6}
                fill={clearance.hasWarning ? '#fecaca' : '#e0f2fe'}
                fontSize={Math.max(10, imageWidth * 0.011)}
                fontFamily="ui-monospace, monospace"
                fontWeight="700"
              >
                {implant2DLabel(imp, idx, calibration, clearance)}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
};

export default RadiographImplant2DOverlay;
