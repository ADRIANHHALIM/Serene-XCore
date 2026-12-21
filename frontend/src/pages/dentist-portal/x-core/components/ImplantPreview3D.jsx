import React, { useEffect, useMemo, useRef } from 'react';
import {
  DEFAULT_IMPLANT_GEOMETRY_TYPE,
  buildAbutmentMeshData,
  buildHealingCapMeshData,
  buildImplantMeshData,
  buildScanBodyMeshData,
  buildSurgicalSleeveMeshData,
  buildVirtualCrownMeshData,
  getCrownTypeMeta,
  getImplantGeometryMeta,
  resolveImplantAttachments,
  resolveImplantSpec,
} from '../utils/implantGeometry.mjs';

const DEFAULT_YAW = -0.45;
const DEFAULT_PITCH = 0.24;
const PREVIEW_HEIGHT_PX = 196;

// Directional light rig in camera space (key upper-front-left + cool fill lower-right)
const KEY_LIGHT = [-0.46, 0.56, 0.69];
const FILL_LIGHT = [0.65, -0.24, 0.72];

const PART_STYLES = Object.freeze({
  fixture: {
    baseRgb: [122, 186, 224],
    ambient: 0.24,
    diffuse: 0.68,
    specular: 0.42,
    shininess: 22,
    alpha: 1.0,
    doubleSided: false,
  },
  abutment: {
    baseRgb: [224, 198, 142],
    ambient: 0.26,
    diffuse: 0.66,
    specular: 0.46,
    shininess: 26,
    alpha: 1.0,
    doubleSided: false,
  },
  healingCap: {
    baseRgb: [216, 224, 236],
    ambient: 0.26,
    diffuse: 0.64,
    specular: 0.56,
    shininess: 32,
    alpha: 1.0,
    doubleSided: false,
  },
  scanBody: {
    baseRgb: [236, 239, 244],
    ambient: 0.34,
    diffuse: 0.66,
    specular: 0.14,
    shininess: 10,
    alpha: 1.0,
    doubleSided: false,
  },
  sleeve: {
    baseRgb: [168, 180, 198],
    ambient: 0.24,
    diffuse: 0.64,
    specular: 0.50,
    shininess: 30,
    alpha: 0.94,
    doubleSided: true,
  },
  crown: {
    baseRgb: [242, 238, 226],
    ambient: 0.30,
    diffuse: 0.62,
    specular: 0.44,
    shininess: 28,
    alpha: 0.52,
    doubleSided: false,
  },
});

const clampByte = (v) => (v < 0 ? 0 : (v > 255 ? 255 : Math.round(v)));

/**
 * Renders localSpace implant + optional prosthetic/surgical attachments onto an HTML5 Canvas 2D
 * using perspective projection, painter's depth sort, and two-light Phong shading.
 * Zero WebGL context allocation (100% safe for macOS Metal alongside the main VTK viewport).
 */
const ImplantPreview3D = React.memo(({
  geometryType = DEFAULT_IMPLANT_GEOMETRY_TYPE,
  diameter = 4.1,
  length = 10.0,
  threadPitch = null,
  collarHeight = null,
  abutmentEnabled = false,
  abutmentAngleDeg = 0,
  abutmentHeightMm = 5.5,
  abutmentCuffMm = 2.0,
  abutmentRotationDeg = 0,
  healingCapEnabled = false,
  healingHeightMm = 4.0,
  healingDiameterMm = null,
  scanBodyEnabled = false,
  scanBodyHeightMm = 8.0,
  scanBodyRotationDeg = 0,
  crownEnabled = false,
  crownType = 'molar',
  crownHeightMm = null,
  crownWidthMm = null,
  sleeveEnabled = false,
  sleeveOffsetMm = 3.0,
  sleeveHeightMm = 5.0,
  sleeveInnerDiameterMm = null,
  sleeveOuterDiameterMm = null,
  isTemplatePreview = false,
}) => {
  const canvasRef = useRef(null);
  const viewAnglesRef = useRef({ yaw: DEFAULT_YAW, pitch: DEFAULT_PITCH });
  const dragRef = useRef(null);
  const rafRef = useRef(0);

  const specConfig = useMemo(() => {
    const raw = {
      geometryType,
      diameter,
      length,
      ...(threadPitch != null ? { threadPitch } : {}),
      ...(collarHeight != null ? { collarHeight } : {}),
      abutmentEnabled,
      abutmentAngleDeg,
      abutmentHeightMm,
      abutmentCuffMm,
      abutmentRotationDeg,
      healingCapEnabled,
      healingHeightMm,
      ...(healingDiameterMm != null ? { healingDiameterMm } : {}),
      scanBodyEnabled,
      scanBodyHeightMm,
      scanBodyRotationDeg,
      crownEnabled,
      crownType,
      ...(crownHeightMm != null ? { crownHeightMm } : {}),
      ...(crownWidthMm != null ? { crownWidthMm } : {}),
      sleeveEnabled,
      sleeveOffsetMm,
      sleeveHeightMm,
      ...(sleeveInnerDiameterMm != null ? { sleeveInnerDiameterMm } : {}),
      ...(sleeveOuterDiameterMm != null ? { sleeveOuterDiameterMm } : {}),
    };
    const spec = resolveImplantSpec(raw, { fallbackGeometryType: DEFAULT_IMPLANT_GEOMETRY_TYPE });
    const attachments = resolveImplantAttachments(raw, spec);
    return { raw, spec, attachments };
  }, [
    abutmentAngleDeg,
    abutmentCuffMm,
    abutmentEnabled,
    abutmentHeightMm,
    abutmentRotationDeg,
    collarHeight,
    crownEnabled,
    crownHeightMm,
    crownType,
    crownWidthMm,
    diameter,
    geometryType,
    healingCapEnabled,
    healingDiameterMm,
    healingHeightMm,
    length,
    scanBodyEnabled,
    scanBodyHeightMm,
    scanBodyRotationDeg,
    sleeveEnabled,
    sleeveHeightMm,
    sleeveInnerDiameterMm,
    sleeveOffsetMm,
    sleeveOuterDiameterMm,
    threadPitch,
  ]);

  // Build local-space geometry once whenever shape/attachment parameters change (never on world XYZ drag).
  const sceneMeshes = useMemo(() => {
    const parts = [
      {
        kind: 'fixture',
        mesh: buildImplantMeshData(specConfig.raw, { localSpace: true, radialSegments: 22 }),
      },
    ];
    if (specConfig.attachments.abutmentEnabled) {
      parts.push({
        kind: 'abutment',
        mesh: buildAbutmentMeshData(specConfig.raw, { radialSegments: 20 }),
      });
    }
    if (specConfig.attachments.healingCapEnabled) {
      parts.push({
        kind: 'healingCap',
        mesh: buildHealingCapMeshData(specConfig.raw, { radialSegments: 20 }),
      });
    }
    if (specConfig.attachments.scanBodyEnabled) {
      parts.push({
        kind: 'scanBody',
        mesh: buildScanBodyMeshData(specConfig.raw, { radialSegments: 22 }),
      });
    }
    if (specConfig.attachments.sleeveEnabled) {
      parts.push({
        kind: 'sleeve',
        mesh: buildSurgicalSleeveMeshData(specConfig.raw, { radialSegments: 24 }),
      });
    }
    if (specConfig.attachments.crownEnabled) {
      parts.push({
        kind: 'crown',
        mesh: buildVirtualCrownMeshData(specConfig.raw, { radialSegments: 32 }),
      });
    }

    // Compute exact 3D bounding box across all visible parts for auto-fit framing.
    // Note: in localSpace, coronal (+up on screen) is -Z, so we map preview Y = -localZ.
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;

    for (const part of parts) {
      const pts = part.mesh.points;
      for (let i = 0; i < pts.length; i += 3) {
        const x = pts[i];
        const y = -pts[i + 2]; // Coronal up (+Y)
        const z = pts[i + 1];
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        if (z < minZ) minZ = z;
        if (z > maxZ) maxZ = z;
      }
    }

    const center = [(minX + maxX) * 0.5, (minY + maxY) * 0.5, (minZ + maxZ) * 0.5];
    const spanX = Math.max(maxX - minX, 1);
    const spanY = Math.max(maxY - minY, 1);
    const spanZ = Math.max(maxZ - minZ, 1);
    const maxRadius = Math.hypot(spanX, spanY, spanZ) * 0.5;

    return { parts, center, spanX, spanY, maxRadius };
  }, [specConfig]);

  const drawPreviewRef = useRef(null);
  drawPreviewRef.current = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const cssW = Math.max(120, Math.round(rect.width || canvas.clientWidth || 280));
    const cssH = Math.max(120, Math.round(rect.height || PREVIEW_HEIGHT_PX));
    const dpr = Math.min(typeof window !== 'undefined' ? (window.devicePixelRatio || 1) : 1, 2);
    const fbW = Math.round(cssW * dpr);
    const fbH = Math.round(cssH * dpr);
    if (canvas.width !== fbW || canvas.height !== fbH) {
      canvas.width = fbW;
      canvas.height = fbH;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Subtle technical instrument backdrop with faint calibrated reference axis
    ctx.fillStyle = '#090e1a';
    ctx.fillRect(0, 0, cssW, cssH);

    // Subtle technical baseline grid
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.08)';
    ctx.lineWidth = 1;
    const step = 24;
    ctx.beginPath();
    for (let gx = (cssW * 0.5) % step; gx < cssW; gx += step) {
      ctx.moveTo(gx, 0);
      ctx.lineTo(gx, cssH);
    }
    for (let gy = (cssH * 0.5) % step; gy < cssH; gy += step) {
      ctx.moveTo(0, gy);
      ctx.lineTo(cssW, gy);
    }
    ctx.stroke();

    const { yaw, pitch } = viewAnglesRef.current;
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);
    const cosP = Math.cos(pitch);
    const sinP = Math.sin(pitch);

    const { parts, center, spanX, spanY, maxRadius } = sceneMeshes;
    const camDist = Math.max(maxRadius * 3.5, 24);
    const usableH = cssH - 44;
    const usableW = cssW - 32;
    const fitExtent = Math.max(spanY * 0.56, spanX * 0.56, maxRadius * 0.78);
    const focalScale = (Math.min(usableH, usableW) * 0.46 * camDist) / Math.max(fitExtent, 1.5);
    const cx = cssW * 0.5;
    const cy = cssH * 0.52;

    const opaqueTris = [];
    const translucentTris = [];

    for (const part of parts) {
      const style = PART_STYLES[part.kind];
      const pts = part.mesh.points;
      const polys = part.mesh.polys;
      const vCount = pts.length / 3;
      const tx = new Float32Array(vCount);
      const ty = new Float32Array(vCount);
      const tz = new Float32Array(vCount);
      const sx = new Float32Array(vCount);
      const sy = new Float32Array(vCount);

      for (let i = 0; i < vCount; i += 1) {
        const px = pts[i * 3] - center[0];
        const py = -pts[i * 3 + 2] - center[1];
        const pz = pts[i * 3 + 1] - center[2];

        // Rotate around Y (yaw) then X (pitch)
        const x1 = px * cosY + pz * sinY;
        const z1 = -px * sinY + pz * cosY;
        const y2 = py * cosP - z1 * sinP;
        const z2 = py * sinP + z1 * cosP;

        tx[i] = x1;
        ty[i] = y2;
        tz[i] = z2;

        const denom = Math.max(camDist - z2, 1.0);
        const persp = focalScale / denom;
        sx[i] = cx + x1 * persp;
        sy[i] = cy - y2 * persp;
      }

      const [r0, g0, b0] = style.baseRgb;
      const bucket = style.alpha < 0.99 ? translucentTris : opaqueTris;

      for (let p = 0; p < polys.length; p += 4) {
        const i0 = polys[p + 1];
        const i1 = polys[p + 2];
        const i2 = polys[p + 3];

        const ax = tx[i1] - tx[i0];
        const ay = ty[i1] - ty[i0];
        const az = tz[i1] - tz[i0];
        const bx = tx[i2] - tx[i0];
        const by = ty[i2] - ty[i0];
        const bz = tz[i2] - tz[i0];

        let nx = ay * bz - az * by;
        let ny = az * bx - ax * bz;
        let nz = ax * by - ay * bx;
        const nLen = Math.hypot(nx, ny, nz);
        if (nLen < 1e-7) continue;
        nx /= nLen;
        ny /= nLen;
        nz /= nLen;

        // Backface check in view space (+Z points toward camera)
        if (!style.doubleSided && nz < -0.04) continue;
        if (nz < 0) {
          nx = -nx;
          ny = -ny;
          nz = -nz;
        }

        const ndlKey = Math.max(0, nx * KEY_LIGHT[0] + ny * KEY_LIGHT[1] + nz * KEY_LIGHT[2]);
        const ndlFill = Math.max(0, nx * FILL_LIGHT[0] + ny * FILL_LIGHT[1] + nz * FILL_LIGHT[2]);
        // Blinn-Phong half-vector toward camera (0, 0, 1)
        const hx = KEY_LIGHT[0];
        const hy = KEY_LIGHT[1];
        const hz = KEY_LIGHT[2] + 1;
        const hLen = Math.hypot(hx, hy, hz) || 1;
        const ndh = Math.max(0, (nx * hx + ny * hy + nz * hz) / hLen);
        const specTerm = style.specular * Math.pow(ndh, style.shininess);

        const lum = style.ambient + style.diffuse * (ndlKey * 0.82 + ndlFill * 0.28);
        const r = clampByte(r0 * lum + 255 * specTerm);
        const g = clampByte(g0 * lum + 255 * specTerm);
        const b = clampByte(b0 * lum + 255 * specTerm);

        bucket.push({
          depth: (tz[i0] + tz[i1] + tz[i2]) / 3,
          x0: sx[i0],
          y0: sy[i0],
          x1: sx[i1],
          y1: sy[i1],
          x2: sx[i2],
          y2: sy[i2],
          fill: style.alpha < 0.99
            ? `rgba(${r},${g},${b},${style.alpha.toFixed(2)})`
            : `rgb(${r},${g},${b})`,
          stroke: style.alpha < 0.99 ? `rgba(${r},${g},${b},0.08)` : `rgb(${r},${g},${b})`,
        });
      }
    }

    // Painter's algorithm: back-to-front (smaller tz is farther from camera)
    opaqueTris.sort((a, b) => a.depth - b.depth);
    translucentTris.sort((a, b) => a.depth - b.depth);

    const drawTriangles = (list, strokeWidth) => {
      ctx.lineWidth = strokeWidth;
      ctx.lineJoin = 'round';
      for (let i = 0; i < list.length; i += 1) {
        const tri = list[i];
        ctx.beginPath();
        ctx.moveTo(tri.x0, tri.y0);
        ctx.lineTo(tri.x1, tri.y1);
        ctx.lineTo(tri.x2, tri.y2);
        ctx.closePath();
        ctx.fillStyle = tri.fill;
        ctx.fill();
        if (strokeWidth > 0) {
          ctx.strokeStyle = tri.stroke;
          ctx.stroke();
        }
      }
    };

    // Draw opaque fixture/abutment first, then translucent crown/sleeve layered cleanly in depth order
    drawTriangles(opaqueTris, 0.55);
    drawTriangles(translucentTris, 0.35);
  };

  const scheduleDraw = () => {
    if (rafRef.current) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = 0;
      drawPreviewRef.current?.();
    });
  };

  useEffect(() => {
    drawPreviewRef.current?.();
  }, [sceneMeshes]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(() => scheduleDraw());
    ro.observe(canvas);
    return () => {
      ro.disconnect();
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = 0;
      }
    };
  }, []);

  const handlePointerDown = (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startYaw: viewAnglesRef.current.yaw,
      startPitch: viewAnglesRef.current.pitch,
    };
  };

  const handlePointerMove = (event) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    event.preventDefault();
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    viewAnglesRef.current = {
      yaw: drag.startYaw + dx * 0.015,
      pitch: Math.max(-1.25, Math.min(1.25, drag.startPitch + dy * 0.012)),
    };
    scheduleDraw();
  };

  const handlePointerUp = (event) => {
    if (!dragRef.current || dragRef.current.pointerId !== event.pointerId) return;
    try { event.currentTarget.releasePointerCapture?.(event.pointerId); } catch (_) { }
    dragRef.current = null;
  };

  const handleDoubleClick = () => {
    viewAnglesRef.current = { yaw: DEFAULT_YAW, pitch: DEFAULT_PITCH };
    scheduleDraw();
  };

  const geomMeta = getImplantGeometryMeta(specConfig.spec.geometryType);
  const att = specConfig.attachments;
  const crownMeta = att.crownEnabled ? getCrownTypeMeta(att.crownType) : null;

  return (
    <div className="relative overflow-hidden rounded-lg border border-slate-800 bg-[#090e1a] select-none">
      <canvas
        ref={canvasRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onLostPointerCapture={handlePointerUp}
        onDoubleClick={handleDoubleClick}
        style={{ height: `${PREVIEW_HEIGHT_PX}px`, touchAction: 'none' }}
        className="block w-full cursor-grab active:cursor-grabbing"
        aria-label="Live 3D implant fixture preview"
      />

      {/* Top-Left Clinical Spec Tag */}
      <div className="pointer-events-none absolute left-2 top-2 flex flex-wrap items-center gap-1">
        <span className="rounded border border-sky-500/35 bg-slate-950/85 px-1.5 py-0.5 font-mono text-[9px] font-semibold uppercase tracking-wide text-sky-300">
          {geomMeta.shortLabel}
        </span>
        {specConfig.spec.geometryType === 'mini' && (
          <span className="rounded border border-sky-400/35 bg-slate-950/85 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-sky-200">
            BALL
          </span>
        )}
        {specConfig.spec.geometryType === 'zygomatic' && (
          <span className="rounded border border-sky-400/35 bg-slate-950/85 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-sky-200">
            45° HEAD
          </span>
        )}
        {att.abutmentEnabled && (
          <span className="rounded border border-amber-400/40 bg-slate-950/85 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-amber-200">
            AB {att.abutmentAngleDeg}°
          </span>
        )}
        {att.healingCapEnabled && (
          <span className="rounded border border-slate-300/45 bg-slate-950/85 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-slate-100">
            HC {att.healingHeightMm.toFixed(1)}
          </span>
        )}
        {att.scanBodyEnabled && (
          <span className="rounded border border-emerald-300/40 bg-slate-950/85 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-emerald-100">
            SCAN {Math.round(att.scanBodyRotationDeg)}°
          </span>
        )}
        {att.crownEnabled && crownMeta && (
          <span className="rounded border border-cyan-400/40 bg-slate-950/85 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-cyan-200">
            {crownMeta.label}
          </span>
        )}
        {att.sleeveEnabled && (
          <span className="rounded border border-slate-500/50 bg-slate-950/85 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-slate-200">
            SLV +{att.sleeveOffsetMm.toFixed(1)}
          </span>
        )}
      </div>

      {/* Bottom Readout Bar */}
      <div className="pointer-events-none absolute inset-x-2 bottom-1.5 flex items-center justify-between text-[10px]">
        <span className="rounded bg-slate-950/80 px-1.5 py-0.5 font-mono font-semibold text-slate-200 tabular-nums">
          Ø {specConfig.spec.diameter.toFixed(1)} × L {specConfig.spec.length.toFixed(1)} mm
        </span>
        <span className="font-mono text-[9px] uppercase tracking-wider text-slate-500">
          {isTemplatePreview ? 'Template • Drag 360°' : 'Drag 360°'}
        </span>
      </div>
    </div>
  );
});

ImplantPreview3D.displayName = 'ImplantPreview3D';

export default ImplantPreview3D;
