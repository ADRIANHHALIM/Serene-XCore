import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { computeImplantEndpoints } from '../utils/implantMprMath.mjs';
import {
  GIZMO_AXES,
  GIZMO_AXIS_ORDER,
  applyAxisRotationToImplant,
  applyAxisTranslation,
  applyLiftToImplant,
  buildGizmoArrow3D,
  buildGizmoRingPoints3D,
  computeAxisTranslationDeltaMm,
  computeGizmoArrowLengthMm,
  computeGizmoRingRadiusMm,
  computeImplantGizmoCenterMm,
  computeLiftDeltaMm,
  computeProportionalScaleDimensions,
  computeRingRotationDeltaDeg,
} from '../utils/implantGizmoMath.mjs';

const POPOVER_WIDTH = 108;
const POPOVER_HEIGHT = 108;

const formatSigned = (val, digits = 1) => {
  const num = Number(val) || 0;
  return `${num >= 0 ? '+' : ''}${num.toFixed(digits)}`;
};

const ImplantGizmoOverlay = React.memo(({
  implant,
  mode = 'translate',
  onModeChange,
  width = 0,
  height = 0,
  projectWorldToViewport,
  getCameraPosition,
  mmPerViewportPx = 0.12,
  projectionTick = 0,
  subscribeProjectionSync = null,
  onLiveTransformImplant = null,
  onUpdateImplant,
  onDragStart,
  onDragEnd,
}) => {
  const [hoveredAxis, setHoveredAxis] = useState(null);
  const [activeDrag, setActiveDrag] = useState(null); // { kind, axisKey, label }
  const [localProjectionTick, setLocalProjectionTick] = useState(0);
  const [dragPreviewImplant, setDragPreviewImplant] = useState(null);
  const dragSessionRef = useRef(null);
  const rafRef = useRef(0);
  const pendingPatchRef = useRef(null);
  const latestCommittedPatchRef = useRef(null);
  const implantRef = useRef(implant);
  implantRef.current = implant;

  useEffect(() => {
    if (typeof subscribeProjectionSync !== 'function') return undefined;
    return subscribeProjectionSync(() => {
      setLocalProjectionTick((v) => v + 1);
    });
  }, [subscribeProjectionSync]);

  const flushPendingPatch = useCallback(() => {
    rafRef.current = 0;
    const pending = pendingPatchRef.current;
    pendingPatchRef.current = null;
    if (!pending) return;
    latestCommittedPatchRef.current = { id: pending.id, patch: pending.patch };
    if (pending.previewImplant) {
      setDragPreviewImplant(pending.previewImplant);
    }
    if (typeof onLiveTransformImplant === 'function') {
      onLiveTransformImplant(pending.id, pending.patch, pending.kind);
    } else if (typeof onUpdateImplant === 'function') {
      onUpdateImplant(pending.id, pending.patch);
    }
  }, [onLiveTransformImplant, onUpdateImplant]);

  const schedulePatch = useCallback((id, patch, kind = 'translate', previewImplant = null) => {
    pendingPatchRef.current = { id, patch, kind, previewImplant };
    if (!rafRef.current) {
      rafRef.current = requestAnimationFrame(flushPendingPatch);
    }
  }, [flushPendingPatch]);

  const finishDragSession = useCallback(() => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    }
    const pending = pendingPatchRef.current;
    pendingPatchRef.current = null;
    const finalUpdate = pending
      ? { id: pending.id, patch: pending.patch }
      : latestCommittedPatchRef.current;
    latestCommittedPatchRef.current = null;
    if (finalUpdate && typeof onUpdateImplant === 'function') {
      onUpdateImplant(finalUpdate.id, finalUpdate.patch);
    }
    setDragPreviewImplant(null);
    if (dragSessionRef.current) {
      dragSessionRef.current = null;
      setActiveDrag(null);
      onDragEnd?.();
    }
  }, [onDragEnd, onUpdateImplant]);

  useEffect(() => () => {
    finishDragSession();
  }, [finishDragSession]);

  // If the user switches gizmo mode or releases pointer outside the SVG/window, never leave drag stuck.
  useEffect(() => {
    if (dragSessionRef.current && (dragSessionRef.current.kind === 'rotate' || dragSessionRef.current.kind === 'translate')) {
      finishDragSession();
    }
  }, [finishDragSession, mode]);

  useEffect(() => {
    if (!activeDrag) return undefined;
    const handleGlobalEnd = () => finishDragSession();
    window.addEventListener('pointerup', handleGlobalEnd, true);
    window.addEventListener('pointercancel', handleGlobalEnd, true);
    window.addEventListener('blur', handleGlobalEnd);
    return () => {
      window.removeEventListener('pointerup', handleGlobalEnd, true);
      window.removeEventListener('pointercancel', handleGlobalEnd, true);
      window.removeEventListener('blur', handleGlobalEnd);
    };
  }, [activeDrag, finishDragSession]);

  const effectiveImplant = useMemo(() => {
    if (dragPreviewImplant && implant && dragPreviewImplant.id === implant.id) {
      return dragPreviewImplant;
    }
    return implant;
  }, [dragPreviewImplant, implant]);

  const endpoints = useMemo(
    () => (effectiveImplant ? computeImplantEndpoints(effectiveImplant) : null),
    [effectiveImplant],
  );

  // Project 3D world geometry (exact midpoint, collar, apex, rings, arrows) to viewport CSS pixels.
  const projected = useMemo(() => {
    if (!effectiveImplant || !endpoints || typeof projectWorldToViewport !== 'function' || width <= 0 || height <= 0) {
      return null;
    }
    const centerMm = computeImplantGizmoCenterMm(effectiveImplant);
    const centerScreen = projectWorldToViewport(centerMm);
    const collarScreen = projectWorldToViewport(endpoints.collar);
    const apexScreen = projectWorldToViewport(endpoints.apex);
    if (!centerScreen || !Number.isFinite(centerScreen.x) || !Number.isFinite(centerScreen.y)) {
      return null;
    }

    const camPos = typeof getCameraPosition === 'function' ? getCameraPosition() : null;
    const camVec = camPos
      ? [camPos[0] - centerMm[0], camPos[1] - centerMm[1], camPos[2] - centerMm[2]]
      : [0, -1, 0];

    const ringRadiusMm = computeGizmoRingRadiusMm(effectiveImplant);
    const arrowLengthMm = computeGizmoArrowLengthMm(effectiveImplant);

    const rings = [];
    if (mode === 'rotate') {
      for (const axisKey of GIZMO_AXIS_ORDER) {
        const axisDef = GIZMO_AXES[axisKey];
        const worldPts = buildGizmoRingPoints3D(centerMm, axisKey, ringRadiusMm, 48);
        const screenPts = worldPts.map((pt) => {
          const sp = projectWorldToViewport(pt);
          if (!sp) return null;
          const depth = (pt[0] - centerMm[0]) * camVec[0]
            + (pt[1] - centerMm[1]) * camVec[1]
            + (pt[2] - centerMm[2]) * camVec[2];
          return { x: sp.x, y: sp.y, front: depth >= 0 };
        }).filter(Boolean);

        if (screenPts.length >= 12) {
          const frontSegments = [];
          const backSegments = [];
          let minY = Infinity;
          for (let i = 0; i < screenPts.length; i += 1) {
            if (screenPts[i].y < minY) minY = screenPts[i].y;
          }
          for (let i = 0; i < screenPts.length - 1; i += 1) {
            const p0 = screenPts[i];
            const p1 = screenPts[i + 1];
            const seg = `M ${p0.x.toFixed(1)} ${p0.y.toFixed(1)} L ${p1.x.toFixed(1)} ${p1.y.toFixed(1)}`;
            if (p0.front || p1.front) {
              frontSegments.push(seg);
            } else {
              backSegments.push(seg);
            }
          }
          const fullPath = screenPts
            .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
            .join(' ');
          rings.push({
            axisKey,
            axisDef,
            frontPath: frontSegments.join(' '),
            backPath: backSegments.join(' '),
            fullPath,
            minY,
          });
        }
      }
    }

    const arrows = [];
    if (mode === 'translate') {
      for (const axisKey of GIZMO_AXIS_ORDER) {
        const axisDef = GIZMO_AXES[axisKey];
        const arrow3D = buildGizmoArrow3D(centerMm, axisKey, arrowLengthMm);
        const tipScreen = projectWorldToViewport(arrow3D.tip);
        const unitScreen = projectWorldToViewport(arrow3D.unitEnd);
        if (!tipScreen || !unitScreen) continue;
        const dx = tipScreen.x - centerScreen.x;
        const dy = tipScreen.y - centerScreen.y;
        const screenLen = Math.hypot(dx, dy);
        if (screenLen < 4) continue;
        const ux = dx / screenLen;
        const uy = dy / screenLen;
        const px = -uy;
        const py = ux;
        const headLen = Math.min(13, Math.max(7, screenLen * 0.26));
        const headHalfW = headLen * 0.48;
        const shaftEndX = tipScreen.x - ux * (headLen * 0.85);
        const shaftEndY = tipScreen.y - uy * (headLen * 0.85);
        const baseL = `${(tipScreen.x - ux * headLen + px * headHalfW).toFixed(1)},${(tipScreen.y - uy * headLen + py * headHalfW).toFixed(1)}`;
        const baseR = `${(tipScreen.x - ux * headLen - px * headHalfW).toFixed(1)},${(tipScreen.y - uy * headLen - py * headHalfW).toFixed(1)}`;
        const tipPt = `${tipScreen.x.toFixed(1)},${tipScreen.y.toFixed(1)}`;
        const depth = (arrow3D.tip[0] - centerMm[0]) * camVec[0]
          + (arrow3D.tip[1] - centerMm[1]) * camVec[1]
          + (arrow3D.tip[2] - centerMm[2]) * camVec[2];

        arrows.push({
          axisKey,
          axisDef,
          origin: centerScreen,
          unitEnd: unitScreen,
          tip: tipScreen,
          shaftEnd: { x: shaftEndX, y: shaftEndY },
          headPoints: `${tipPt} ${baseL} ${baseR}`,
          depth,
        });
      }
      // Painter's order: draw farther arrows first so front arrows stay on top
      arrows.sort((a, b) => a.depth - b.depth);
    }

    // Anchor floating 2x2 popover directly above the highest actual projected gizmo/implant point
    let topY = centerScreen.y;
    if (collarScreen) topY = Math.min(topY, collarScreen.y);
    if (apexScreen) topY = Math.min(topY, apexScreen.y);
    for (const r of rings) {
      if (Number.isFinite(r.minY)) topY = Math.min(topY, r.minY);
    }
    for (const a of arrows) {
      topY = Math.min(topY, a.tip.y);
    }
    const anchorX = centerScreen.x;
    const popoverLeft = Math.max(12, Math.min(width - POPOVER_WIDTH - 12, anchorX - POPOVER_WIDTH / 2));
    const popoverTop = Math.max(14, Math.min(height - POPOVER_HEIGHT - 24, topY - POPOVER_HEIGHT - 16));
    const caretX = Math.max(16, Math.min(POPOVER_WIDTH - 16, anchorX - popoverLeft));

    return {
      centerScreen,
      camVec,
      rings,
      arrows,
      popoverLeft,
      popoverTop,
      caretX,
    };
  }, [effectiveImplant, endpoints, getCameraPosition, height, localProjectionTick, mode, projectWorldToViewport, projectionTick, width]);

  if (!effectiveImplant || !projected || width <= 0 || height <= 0) {
    return null;
  }

  // ── Pointer Drag Starters ──
  const startAxisTranslate = (axisKey, arrow, event) => {
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    onDragStart?.();
    dragSessionRef.current = {
      kind: 'translate',
      axisKey,
      implantId: effectiveImplant.id,
      startClient: { x: event.clientX, y: event.clientY },
      startImplant: { ...effectiveImplant, position: [...(effectiveImplant.position || [0, 0, 0])] },
      startPosition: [...(effectiveImplant.position || [0, 0, 0])],
      screenOrigin: arrow.origin,
      screenAxisUnitEnd: arrow.unitEnd,
    };
    setActiveDrag({ kind: 'translate', axisKey, label: `${axisKey.toUpperCase()} +0.0 mm` });
  };

  const startAxisRotate = (axisKey, event) => {
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    onDragStart?.();
    const axisDef = GIZMO_AXES[axisKey];
    const viewDotAxis = projected.camVec[0] * axisDef.vector[0]
      + projected.camVec[1] * axisDef.vector[1]
      + projected.camVec[2] * axisDef.vector[2];
    dragSessionRef.current = {
      kind: 'rotate',
      axisKey,
      implantId: effectiveImplant.id,
      centerScreen: projected.centerScreen,
      viewDotAxis,
      prevPointer: { x: event.clientX, y: event.clientY },
      accumulatedDeg: 0,
      workingImplant: { ...effectiveImplant },
    };
    setActiveDrag({ kind: 'rotate', axisKey, label: `${axisKey.toUpperCase()} +0.0°` });
  };

  const startDirectLift = (event) => {
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    onDragStart?.();
    dragSessionRef.current = {
      kind: 'lift',
      implantId: effectiveImplant.id,
      startClientY: event.clientY,
      startImplant: { ...effectiveImplant, position: [...(effectiveImplant.position || [0, 0, 0])] },
      mmPerPx: Math.max(0.04, Math.min(0.45, Number(mmPerViewportPx) || 0.12)),
    };
    setActiveDrag({ kind: 'lift', axisKey: null, label: 'Δ +0.0 mm' });
  };

  const startDirectScale = (event) => {
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    onDragStart?.();
    dragSessionRef.current = {
      kind: 'scale',
      implantId: effectiveImplant.id,
      startClient: { x: event.clientX, y: event.clientY },
      startImplant: { ...effectiveImplant, position: [...(effectiveImplant.position || [0, 0, 0])] },
      startDiameter: Number(effectiveImplant.diameter) || 4.1,
      startLength: Number(effectiveImplant.length) || 10.0,
      geometryType: effectiveImplant.geometryType,
      safetyMarginMm: effectiveImplant.safetyMarginMm ?? effectiveImplant.safetyMargin,
    };
    setActiveDrag({
      kind: 'scale',
      axisKey: null,
      label: `Ø ${Number(effectiveImplant.diameter || 4.1).toFixed(1)} × L ${Number(effectiveImplant.length || 10).toFixed(1)} mm`,
    });
  };

  const handleDragMove = (event) => {
    const session = dragSessionRef.current;
    if (!session) return;
    event.preventDefault();
    event.stopPropagation();

    if (session.kind === 'translate') {
      const screenDeltaPx = {
        x: event.clientX - session.startClient.x,
        y: event.clientY - session.startClient.y,
      };
      const deltaMm = computeAxisTranslationDeltaMm({
        screenDeltaPx,
        screenOrigin: session.screenOrigin,
        screenAxisUnitEnd: session.screenAxisUnitEnd,
        unitLengthMm: 1,
      });
      const snappedMm = Math.round(deltaMm * 10) / 10;
      const nextPosition = applyAxisTranslation(session.startPosition, session.axisKey, snappedMm);
      const patch = { position: nextPosition };
      schedulePatch(session.implantId, patch, 'translate', { ...session.startImplant, ...patch });
      setActiveDrag({
        kind: 'translate',
        axisKey: session.axisKey,
        label: `${session.axisKey.toUpperCase()} ${formatSigned(snappedMm, 1)} mm`,
      });
      return;
    }

    if (session.kind === 'rotate') {
      const containerRect = event.currentTarget.ownerSVGElement
        ? event.currentTarget.ownerSVGElement.getBoundingClientRect()
        : null;
      const currPointer = containerRect
        ? { x: event.clientX - containerRect.left, y: event.clientY - containerRect.top }
        : { x: event.clientX, y: event.clientY };
      const prevPointer = session.prevLocalPointer || (containerRect
        ? { x: session.prevPointer.x - containerRect.left, y: session.prevPointer.y - containerRect.top }
        : session.prevPointer);

      const deltaDeg = computeRingRotationDeltaDeg({
        centerScreen: session.centerScreen,
        prevPointer,
        currPointer,
        viewDotAxis: session.viewDotAxis,
      });
      session.prevLocalPointer = currPointer;
      if (Math.abs(deltaDeg) < 0.05) return;

      session.accumulatedDeg += deltaDeg;
      const rotated = applyAxisRotationToImplant(session.workingImplant, session.axisKey, deltaDeg);
      session.workingImplant = { ...session.workingImplant, ...rotated };
      schedulePatch(session.implantId, rotated, 'rotate', session.workingImplant);
      setActiveDrag({
        kind: 'rotate',
        axisKey: session.axisKey,
        label: `${session.axisKey.toUpperCase()} ${formatSigned(session.accumulatedDeg, 1)}°`,
      });
      return;
    }

    if (session.kind === 'lift') {
      const deltaMm = computeLiftDeltaMm({
        deltaYScreenPx: event.clientY - session.startClientY,
        mmPerPx: session.mmPerPx,
      });
      const nextPosition = applyLiftToImplant(session.startImplant, deltaMm);
      const patch = { position: nextPosition };
      schedulePatch(session.implantId, patch, 'lift', { ...session.startImplant, ...patch });
      setActiveDrag({
        kind: 'lift',
        axisKey: null,
        label: `Δ ${formatSigned(deltaMm, 1)} mm`,
      });
      return;
    }

    if (session.kind === 'scale') {
      const dx = event.clientX - session.startClient.x;
      const dy = -(event.clientY - session.startClient.y);
      const dragDeltaPx = dx * 0.6 + dy * 0.8;
      const scaled = computeProportionalScaleDimensions({
        startDiameter: session.startDiameter,
        startLength: session.startLength,
        geometryType: session.geometryType,
        safetyMarginMm: session.safetyMarginMm,
        dragDeltaPx,
        sensitivityPx: 145,
      });
      const patch = {
        diameter: scaled.diameter,
        length: scaled.length,
        threadPitch: scaled.threadPitch,
        collarHeight: scaled.collarHeight,
      };
      schedulePatch(session.implantId, patch, 'scale', { ...session.startImplant, ...patch });
      setActiveDrag({
        kind: 'scale',
        axisKey: null,
        label: `Ø ${scaled.diameter.toFixed(1)} × L ${scaled.length.toFixed(1)} mm`,
      });
    }
  };

  const handleDragEnd = (event) => {
    if (!dragSessionRef.current) return;
    event.preventDefault();
    event.stopPropagation();
    try {
      event.currentTarget.releasePointerCapture?.(event.pointerId);
    } catch (_) { }
    finishDragSession();
  };

  const isRotateActive = mode === 'rotate';
  const isTranslateActive = mode === 'translate';

  return (
    <div
      className="pointer-events-none absolute inset-0 z-[16] select-none overflow-hidden"
      aria-label="Implant 3D Transform Gizmo"
    >
      {/* 3D Projected SVG Gizmo (Rotation Rings / Translation Arrows) */}
      <svg
        className="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
      >
        {isRotateActive && projected.rings.map((ring) => {
          const isActive = activeDrag?.kind === 'rotate' && activeDrag.axisKey === ring.axisKey;
          const isHover = hoveredAxis === ring.axisKey;
          const stroke = isActive || isHover ? ring.axisDef.hoverColor : ring.axisDef.color;
          const strokeWidth = isActive ? 4.2 : (isHover ? 3.6 : 2.75);
          return (
            <g key={ring.axisKey} data-xcore-ui="true">
              {ring.backPath && (
                <path
                  d={ring.backPath}
                  fill="none"
                  stroke={stroke}
                  strokeWidth={strokeWidth * 0.85}
                  strokeOpacity={isActive ? 0.65 : 0.34}
                  strokeLinecap="round"
                  className="pointer-events-none"
                />
              )}
              {ring.frontPath && (
                <path
                  d={ring.frontPath}
                  fill="none"
                  stroke={stroke}
                  strokeWidth={strokeWidth}
                  strokeOpacity={isActive || isHover ? 1 : 0.92}
                  strokeLinecap="round"
                  className="pointer-events-none"
                />
              )}
              {/* Wide invisible pointer hit-ring for effortless grabbing */}
              <path
                d={ring.fullPath}
                fill="none"
                stroke="transparent"
                strokeWidth={16}
                data-xcore-ui="true"
                className="pointer-events-auto cursor-grab active:cursor-grabbing"
                onPointerEnter={() => setHoveredAxis(ring.axisKey)}
                onPointerLeave={() => setHoveredAxis((curr) => (curr === ring.axisKey ? null : curr))}
                onPointerDown={(e) => startAxisRotate(ring.axisKey, e)}
                onPointerMove={handleDragMove}
                onPointerUp={handleDragEnd}
                onPointerCancel={handleDragEnd}
                onLostPointerCapture={handleDragEnd}
              />
            </g>
          );
        })}

        {isTranslateActive && (
          <g>
            {projected.arrows.map((arrow) => {
              const isActive = activeDrag?.kind === 'translate' && activeDrag.axisKey === arrow.axisKey;
              const isHover = hoveredAxis === arrow.axisKey;
              const stroke = isActive || isHover ? arrow.axisDef.hoverColor : arrow.axisDef.color;
              const strokeWidth = isActive ? 4.2 : (isHover ? 3.8 : 3.0);
              return (
                <g key={arrow.axisKey} data-xcore-ui="true">
                  <line
                    x1={arrow.origin.x}
                    y1={arrow.origin.y}
                    x2={arrow.shaftEnd.x}
                    y2={arrow.shaftEnd.y}
                    stroke={stroke}
                    strokeWidth={strokeWidth}
                    strokeLinecap="round"
                    className="pointer-events-none"
                  />
                  <polygon
                    points={arrow.headPoints}
                    fill={stroke}
                    className="pointer-events-none"
                  />
                  {/* Generous invisible hit corridor along shaft + arrowhead */}
                  <line
                    x1={arrow.origin.x}
                    y1={arrow.origin.y}
                    x2={arrow.tip.x}
                    y2={arrow.tip.y}
                    stroke="transparent"
                    strokeWidth={18}
                    strokeLinecap="round"
                    data-xcore-ui="true"
                    className="pointer-events-auto cursor-move"
                    onPointerEnter={() => setHoveredAxis(arrow.axisKey)}
                    onPointerLeave={() => setHoveredAxis((curr) => (curr === arrow.axisKey ? null : curr))}
                    onPointerDown={(e) => startAxisTranslate(arrow.axisKey, arrow, e)}
                    onPointerMove={handleDragMove}
                    onPointerUp={handleDragEnd}
                    onPointerCancel={handleDragEnd}
                    onLostPointerCapture={handleDragEnd}
                  />
                  <circle
                    cx={arrow.tip.x}
                    cy={arrow.tip.y}
                    r={12}
                    fill="transparent"
                    data-xcore-ui="true"
                    className="pointer-events-auto cursor-move"
                    onPointerEnter={() => setHoveredAxis(arrow.axisKey)}
                    onPointerLeave={() => setHoveredAxis((curr) => (curr === arrow.axisKey ? null : curr))}
                    onPointerDown={(e) => startAxisTranslate(arrow.axisKey, arrow, e)}
                    onPointerMove={handleDragMove}
                    onPointerUp={handleDragEnd}
                    onPointerCancel={handleDragEnd}
                    onLostPointerCapture={handleDragEnd}
                  />
                </g>
              );
            })}
            <circle
              cx={projected.centerScreen.x}
              cy={projected.centerScreen.y}
              r={3.5}
              fill="#f8fafc"
              stroke="#0f172a"
              strokeWidth={1.2}
              className="pointer-events-none"
            />
          </g>
        )}
      </svg>

      {/* Delightex-Style Floating 2x2 Popover Toolbar */}
      <div
        data-xcore-ui="true"
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
        style={{
          left: `${Math.round(projected.popoverLeft)}px`,
          top: `${Math.round(projected.popoverTop)}px`,
          width: `${POPOVER_WIDTH}px`,
        }}
        className="pointer-events-auto absolute rounded-xl border border-slate-300/80 bg-white/95 shadow-xl backdrop-blur-md"
      >
        {/* Live Numeric Readout Pill During Active Drag */}
        {activeDrag?.label && (
          <div className="pointer-events-none absolute -top-7 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-md border border-slate-700 bg-slate-950/95 px-2 py-0.5 font-mono text-[10px] font-semibold text-sky-200 shadow-lg tabular-nums">
            {activeDrag.label}
          </div>
        )}

        {/* Top Row: Rotation Toggle (TL) | Translation Toggle (TR) */}
        <div className="grid grid-cols-2 border-b border-slate-200/90">
          <button
            type="button"
            title="Rotation mode (X/Y/Z rings)"
            aria-label="Rotation mode"
            aria-pressed={isRotateActive}
            onClick={() => onModeChange?.(isRotateActive ? null : 'rotate')}
            className="flex h-[52px] items-center justify-center border-r border-slate-200/90 transition hover:bg-slate-100/80 rounded-tl-xl focus-visible:outline-2 focus-visible:outline-sky-500"
          >
            <span
              className={`flex h-9 w-9 items-center justify-center rounded-full transition ${
                isRotateActive
                  ? 'bg-sky-500 text-white shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
                <path d="M21 12a9 9 0 0 0-15.5-6.3L3 8" />
                <path d="M3 3v5h5" />
                <path d="M3 12a9 9 0 0 0 15.5 6.3L21 16" />
                <path d="M21 21v-5h-5" />
                <rect x="9.5" y="9.5" width="5" height="5" rx="1" transform="rotate(45 12 12)" fill="currentColor" stroke="none" />
              </svg>
            </span>
          </button>

          <button
            type="button"
            title="Translation mode (X/Y/Z arrows)"
            aria-label="Translation mode"
            aria-pressed={isTranslateActive}
            onClick={() => onModeChange?.(isTranslateActive ? null : 'translate')}
            className="flex h-[52px] items-center justify-center transition hover:bg-slate-100/80 rounded-tr-xl focus-visible:outline-2 focus-visible:outline-sky-500"
          >
            <span
              className={`flex h-9 w-9 items-center justify-center rounded-full transition ${
                isTranslateActive
                  ? 'bg-sky-500 text-white shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
                <rect x="8.5" y="8.5" width="7" height="7" rx="1.6" />
                <polygon points="12,3 9.2,6.8 14.8,6.8" />
                <polygon points="12,21 9.2,17.2 14.8,17.2" />
                <polygon points="3,12 6.8,9.2 6.8,14.8" />
                <polygon points="21,12 17.2,9.2 17.2,14.8" />
              </svg>
            </span>
          </button>
        </div>

        {/* Bottom Row: Direct Press-and-Drag Lift (BL) | Direct Press-and-Drag Scale (BR) */}
        <div className="grid grid-cols-2 gap-1.5 p-1.5">
          <button
            type="button"
            title="Drag vertically to lift/lower implant (mm)"
            aria-label="Drag to lift implant"
            onPointerDown={startDirectLift}
            onPointerMove={handleDragMove}
            onPointerUp={handleDragEnd}
            onPointerCancel={handleDragEnd}
            onLostPointerCapture={handleDragEnd}
            className={`flex h-10 items-center justify-center rounded-lg border text-slate-700 shadow-[0_2px_0_0_rgba(148,163,184,0.65)] transition cursor-ns-resize focus-visible:outline-2 focus-visible:outline-sky-500 ${
              activeDrag?.kind === 'lift'
                ? 'border-sky-500 bg-sky-500 text-white translate-y-[1px] shadow-none'
                : 'border-slate-300 bg-white hover:bg-slate-50'
            }`}
          >
            <svg width="16" height="18" viewBox="0 0 16 18" fill="currentColor">
              <polygon points="8,2 3.2,7.5 12.8,7.5" />
              <polygon points="8,16 3.2,10.5 12.8,10.5" />
            </svg>
          </button>

          <button
            type="button"
            title="Drag to proportionally scale diameter & length (mm)"
            aria-label="Drag to scale implant"
            onPointerDown={startDirectScale}
            onPointerMove={handleDragMove}
            onPointerUp={handleDragEnd}
            onPointerCancel={handleDragEnd}
            onLostPointerCapture={handleDragEnd}
            className={`flex h-10 items-center justify-center rounded-lg border text-slate-700 shadow-[0_2px_0_0_rgba(148,163,184,0.65)] transition cursor-nesw-resize focus-visible:outline-2 focus-visible:outline-sky-500 ${
              activeDrag?.kind === 'scale'
                ? 'border-sky-500 bg-sky-500 text-white translate-y-[1px] shadow-none'
                : 'border-slate-300 bg-white hover:bg-slate-50'
            }`}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <rect x="9" y="9" width="6" height="6" rx="1" fill="currentColor" stroke="none" />
              <path d="M4 9V4h5" />
              <path d="M4 4l4 4" />
              <path d="M20 9V4h-5" />
              <path d="M20 4l-4 4" />
              <path d="M4 15v5h5" />
              <path d="M4 20l4-4" />
              <path d="M20 15v5h-5" />
              <path d="M20 20l-4-4" />
            </svg>
          </button>
        </div>

        {/* Subtle Downward Caret Pointer */}
        <div
          style={{ left: `${Math.round(projected.caretX)}px` }}
          className="pointer-events-none absolute -bottom-[6px] h-3 w-3 -translate-x-1/2 rotate-45 border-b border-r border-slate-300/80 bg-white/95"
        />
      </div>
    </div>
  );
});

ImplantGizmoOverlay.displayName = 'ImplantGizmoOverlay';

export default ImplantGizmoOverlay;
