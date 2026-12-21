import React, { useEffect, useRef, useState } from 'react';
import {
  buildCameraPlaneDragContext,
  computeCameraPlaneDragPosition,
} from '../utils/implantGizmoMath.mjs';
import { sampleNerveCanalCenterline } from '../utils/nerveCanalGeometry.mjs';
import { NERVE_CLEARANCE_DANGER_MM, formatNerveClearanceMm } from '../utils/nerveClearanceMath.mjs';

/**
 * Isolated, zero-parent-rerender 3D HUD overlay for:
 * 1. Real-time surface-to-surface IAN clearance dimension lines & `< 2.0 mm` danger badges (60 FPS during drag).
 * 2. Interactive draggable 3D control-point handles for refining traced mandibular nerve canals.
 * 3. Compact tracing banner while actively placing IAN points.
 */
const NerveClearanceOverlay = ({
  implants = [],
  selectedImplantId = null,
  clearancesById = {},
  nerveCanals = [],
  activeNerveCanalId = 'ian_left',
  nerveTraceCanalId = null,
  disableControlPointDrag = false,
  width = 0,
  height = 0,
  projectWorldToViewport,
  getCameraPosition,
  mmPerViewportPx = 0.2,
  subscribeProjectionSync = null,
  subscribeLiveClearance = null,
  onMoveControlPoint,
  onControlPointDragStart,
  onControlPointDragEnd,
  onFinishTracing,
}) => {
  const [, setRenderTick] = useState(0);
  const liveOverrideRef = useRef(null); // { implantId, clearance } during 60 FPS drag
  const livePointOverrideRef = useRef(null); // { canalId, pointIndex, worldPoint } during 60 FPS CP drag
  const dragSessionRef = useRef(null);
  const dragRafRef = useRef(0);
  const pendingDragRef = useRef(null);

  useEffect(() => {
    if (typeof subscribeProjectionSync !== 'function') return undefined;
    return subscribeProjectionSync(() => {
      setRenderTick((t) => (t + 1) & 0x3fffffff);
    });
  }, [subscribeProjectionSync]);

  useEffect(() => {
    if (typeof subscribeLiveClearance !== 'function') return undefined;
    return subscribeLiveClearance((payload) => {
      liveOverrideRef.current = payload || null;
      setRenderTick((t) => (t + 1) & 0x3fffffff);
    });
  }, [subscribeLiveClearance]);

  useEffect(() => () => {
    if (dragRafRef.current) {
      cancelAnimationFrame(dragRafRef.current);
      dragRafRef.current = 0;
    }
    dragSessionRef.current?.cleanup?.();
    dragSessionRef.current = null;
  }, []);

  if (width <= 0 || height <= 0 || typeof projectWorldToViewport !== 'function') {
    return null;
  }

  const activeTraceCanal = nerveTraceCanalId
    ? nerveCanals.find((c) => c.id === nerveTraceCanalId) || null
    : null;

  // Build projected clearance callouts (all danger < 2.0mm implants + selected safe implant)
  const clearanceLines = [];
  const liveOverride = liveOverrideRef.current;

  implants.forEach((implant, idx) => {
    const isSelected = implant.id === selectedImplantId;
    const baseEval = clearancesById?.[implant.id] || null;
    const liveEval = liveOverride?.implantId === implant.id ? liveOverride.clearance : null;
    const detail = liveEval || baseEval?.nerveClearanceDetail || null;
    if (!detail || !detail.implantSurfacePoint || !detail.nerveSurfacePoint) return;

    const isDanger = Boolean(detail.isDanger);
    if (!isDanger && !isSelected) return;

    const pImp = projectWorldToViewport(detail.implantSurfacePoint);
    const pNerve = projectWorldToViewport(detail.nerveSurfacePoint);
    if (!pImp || !pNerve) return;

    const midX = (pImp.x + pNerve.x) * 0.5;
    const midY = (pImp.y + pNerve.y) * 0.5;
    const distMm = Number(detail.clearanceMm);
    clearanceLines.push({
      id: implant.id,
      implantNumber: idx + 1,
      pImp,
      pNerve,
      midX: Math.max(76, Math.min(width - 76, midX)),
      midY: Math.max(24, Math.min(height - 24, midY - 14)),
      distMm,
      isDanger,
      isIntersecting: Boolean(detail.isIntersecting),
      canalLabel: detail.canalLabel || 'IAN',
    });
  });

  // Build draggable 3D control-point handles + smooth anti-aliased SVG centerline for visible canals
  const controlHandles = [];
  const smoothCanalPaths = [];
  const pointOverride = livePointOverrideRef.current;

  const showHandlesForCanal = (canal) => {
    if (!canal?.visible || !Array.isArray(canal.points) || canal.points.length === 0) return false;
    return canal.id === nerveTraceCanalId || canal.id === activeNerveCanalId;
  };

  nerveCanals.forEach((canal) => {
    if (!canal?.visible || !Array.isArray(canal.points) || canal.points.length === 0) return;

    const effectivePoints = canal.points.map((pt, idx) => (
      pointOverride && pointOverride.canalId === canal.id && pointOverride.pointIndex === idx
        ? pointOverride.worldPoint
        : pt
    ));

    // Anti-aliased sub-pixel SVG smooth spline ribbon along the canal so curves look silky-smooth
    // with zero WebGL non-MSAA stair-stepping, especially while tracing or dragging control points.
    if (effectivePoints.length >= 2) {
      const sampled = sampleNerveCanalCenterline(effectivePoints, { samplesPerSegment: 14 });
      const screenPts = [];
      for (const wp of sampled) {
        const sp = projectWorldToViewport(wp);
        if (sp && Number.isFinite(sp.x) && Number.isFinite(sp.y)) {
          screenPts.push(`${sp.x.toFixed(1)},${sp.y.toFixed(1)}`);
        }
      }
      if (screenPts.length >= 2) {
        const strokeWidthPx = Math.max(
          2.2,
          Math.min(10, (Number(canal.diameterMm) || 2.5) / Math.max(mmPerViewportPx || 0.25, 0.08) * 0.42),
        );
        smoothCanalPaths.push({
          canalId: canal.id,
          pointsAttr: screenPts.join(' '),
          color: canal.color || '#FF4D6D',
          strokeWidth: strokeWidthPx,
          isDragging: Boolean(pointOverride && pointOverride.canalId === canal.id),
        });
      }
    }

    if (!showHandlesForCanal(canal)) return;
    effectivePoints.forEach((pt, pointIndex) => {
      const sp = projectWorldToViewport(pt);
      if (!sp) return;
      if (sp.x < -16 || sp.x > width + 16 || sp.y < -16 || sp.y > height + 16) return;
      controlHandles.push({
        canalId: canal.id,
        pointIndex,
        worldPoint: pt,
        x: sp.x,
        y: sp.y,
        color: canal.color || '#FF4D6D',
        isActiveTrace: canal.id === nerveTraceCanalId,
      });
    });
  });

  const handleControlPointPointerDown = (event, handle) => {
    if (event.button !== 0 || nerveTraceCanalId || disableControlPointDrag) return;
    event.preventDefault();
    event.stopPropagation();

    const dragContext = buildCameraPlaneDragContext({
      originWorld: handle.worldPoint,
      projectWorldToViewport,
      cameraPosition: typeof getCameraPosition === 'function' ? getCameraPosition() : null,
      mmPerViewportPx,
    });
    if (!dragContext) return;

    const session = {
      canalId: handle.canalId,
      pointIndex: handle.pointIndex,
      pointerId: event.pointerId,
      startClient: { x: event.clientX, y: event.clientY },
      dragContext,
      cleanup: null,
    };

    onControlPointDragStart?.();

    const flush = () => {
      dragRafRef.current = 0;
      const cur = dragSessionRef.current;
      const pt = pendingDragRef.current;
      pendingDragRef.current = null;
      if (!cur || !pt) return;
      const nextWorld = computeCameraPlaneDragPosition(cur.dragContext, {
        x: pt.x - cur.startClient.x,
        y: pt.y - cur.startClient.y,
      });
      livePointOverrideRef.current = {
        canalId: cur.canalId,
        pointIndex: cur.pointIndex,
        worldPoint: nextWorld,
      };
      setRenderTick((t) => (t + 1) & 0x3fffffff);
      onMoveControlPoint?.(cur.canalId, cur.pointIndex, nextWorld);
    };

    const onMove = (moveEvent) => {
      if (!dragSessionRef.current || moveEvent.pointerId !== session.pointerId) return;
      moveEvent.preventDefault();
      pendingDragRef.current = { x: moveEvent.clientX, y: moveEvent.clientY };
      if (!dragRafRef.current) {
        dragRafRef.current = requestAnimationFrame(flush);
      }
    };

    const finish = () => {
      if (dragRafRef.current) {
        cancelAnimationFrame(dragRafRef.current);
        dragRafRef.current = 0;
      }
      if (pendingDragRef.current && dragSessionRef.current) {
        flush();
      }
      const committed = livePointOverrideRef.current;
      livePointOverrideRef.current = null;
      session.cleanup?.();
      dragSessionRef.current = null;
      setRenderTick((t) => (t + 1) & 0x3fffffff);
      onControlPointDragEnd?.(committed);
    };

    const onUp = (upEvent) => {
      if (upEvent.pointerId === session.pointerId) finish();
    };

    session.cleanup = () => {
      window.removeEventListener('pointermove', onMove, true);
      window.removeEventListener('pointerup', onUp, true);
      window.removeEventListener('pointercancel', finish, true);
      window.removeEventListener('blur', finish);
    };

    dragSessionRef.current = session;
    window.addEventListener('pointermove', onMove, true);
    window.addEventListener('pointerup', onUp, true);
    window.addEventListener('pointercancel', finish, true);
    window.addEventListener('blur', finish);
  };

  if (!activeTraceCanal && clearanceLines.length === 0 && controlHandles.length === 0 && smoothCanalPaths.length === 0) {
    return null;
  }

  return (
    <div
      data-xcore-ui="true"
      className="pointer-events-none absolute inset-0 z-30 overflow-hidden"
    >
      <svg
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        className="pointer-events-none absolute inset-0 overflow-visible"
      >
        {/* Anti-aliased vector sheen along active IAN spline to soften WebGL non-MSAA diagonal edges */}
        {smoothCanalPaths.map((item) => (
          <polyline
            key={`smooth-${item.canalId}`}
            points={item.pointsAttr}
            fill="none"
            stroke={item.color}
            strokeWidth={item.isDragging ? item.strokeWidth * 1.15 : item.strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeOpacity={item.isDragging ? 0.72 : 0.42}
          />
        ))}
        {/* 3D -> 2D Surface-to-Surface Clearance Dimension Lines & Warning Badges */}
        {clearanceLines.map((line) => {
          const stroke = line.isDanger ? '#ff3b5c' : '#34d399';
          const bgFill = line.isDanger ? 'rgba(127, 29, 29, 0.94)' : 'rgba(6, 78, 59, 0.88)';
          const textFill = line.isDanger ? '#fecdd3' : '#a7f3d0';
          const label = line.isDanger
            ? `⚠ ${line.canalLabel} < ${NERVE_CLEARANCE_DANGER_MM.toFixed(1)} mm (${formatNerveClearanceMm(line.distMm)} mm)`
            : `${line.canalLabel}: ${formatNerveClearanceMm(line.distMm)} mm`;
          const pillW = Math.max(88, label.length * 6.3 + 16);

          return (
            <g key={line.id}>
              <line
                x1={line.pImp.x}
                y1={line.pImp.y}
                x2={line.pNerve.x}
                y2={line.pNerve.y}
                stroke={stroke}
                strokeWidth={line.isDanger ? 2.2 : 1.4}
                strokeDasharray={line.isDanger ? '4 2.5' : '3 3'}
              />
              <circle cx={line.pImp.x} cy={line.pImp.y} r={line.isDanger ? 3.8 : 2.8} fill={stroke} stroke="#0f172a" strokeWidth={1.2} />
              <circle cx={line.pNerve.x} cy={line.pNerve.y} r={line.isDanger ? 3.8 : 2.8} fill={stroke} stroke="#0f172a" strokeWidth={1.2} />
              <g transform={`translate(${line.midX.toFixed(1)}, ${line.midY.toFixed(1)})`}>
                <rect
                  x={(-pillW * 0.5).toFixed(1)}
                  y={-11}
                  width={pillW.toFixed(1)}
                  height={20}
                  rx={5}
                  fill={bgFill}
                  stroke={stroke}
                  strokeWidth={line.isDanger ? 1.25 : 0.9}
                />
                <text
                  x={0}
                  y={2.5}
                  textAnchor="middle"
                  fontSize="10"
                  fontWeight="700"
                  fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                  fill={textFill}
                >
                  {label}
                </text>
              </g>
            </g>
          );
        })}

        {/* Draggable 3D Control-Point Handles for Active IAN Canal */}
        {controlHandles.map((handle) => (
          <g
            key={`${handle.canalId}-${handle.pointIndex}`}
            className={(nerveTraceCanalId || disableControlPointDrag) ? 'pointer-events-none' : 'pointer-events-auto cursor-grab'}
            onPointerDown={(e) => handleControlPointPointerDown(e, handle)}
          >
            <circle
              cx={handle.x}
              cy={handle.y}
              r={(nerveTraceCanalId || disableControlPointDrag) ? 4.5 : 8}
              fill="transparent"
            />
            <circle
              cx={handle.x}
              cy={handle.y}
              r={4.2}
              fill={handle.color}
              stroke="#ffffff"
              strokeWidth={1.4}
            />
            <text
              x={handle.x + 7}
              y={handle.y - 6}
              fontSize="9"
              fontWeight="700"
              fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
              fill="#ffe4e6"
              stroke="#0f172a"
              strokeWidth={2.2}
              paintOrder="stroke"
            >
              {handle.pointIndex + 1}
            </text>
          </g>
        ))}
      </svg>

      {/* Compact Active Tracing Banner (replaces bottom status bar cleanly with zero overlap) */}
      {activeTraceCanal && (
        <div className="pointer-events-auto absolute bottom-3 left-1/2 z-30 flex -translate-x-1/2 items-center gap-2.5 whitespace-nowrap rounded-full border border-rose-400/60 bg-slate-950/95 px-4 py-1.5 text-[11px] text-rose-100 shadow-2xl backdrop-blur-md">
          <span className="h-2 w-2 rounded-full bg-rose-400 animate-pulse" />
          <span className="font-semibold text-white">Tracing {activeTraceCanal.label}</span>
          <span className="font-mono text-[10px] text-rose-200 tabular-nums">
            {activeTraceCanal.points.length} pts
          </span>
          <span className="text-[10px] text-slate-400">Click bone/MPR • Double-click or Enter to finish</span>
          {typeof onFinishTracing === 'function' && (
            <button
              type="button"
              onClick={onFinishTracing}
              className="rounded-full border border-rose-400/60 bg-rose-500/25 px-2.5 py-0.5 text-[10px] font-semibold text-white hover:bg-rose-500/40"
            >
              Done
            </button>
          )}
        </div>
      )}
    </div>
  );
};

export default React.memo(NerveClearanceOverlay);
