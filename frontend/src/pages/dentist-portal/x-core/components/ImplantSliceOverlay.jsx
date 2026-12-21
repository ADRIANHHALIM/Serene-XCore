import React, { useMemo } from 'react';
import {
  projectImplantToImageSlice,
  applyMprImplantTranslation,
  applyMprImplantApexDrag,
} from '../utils/implantMprMath.mjs';
import { projectNerveCanalToSlice, formatNerveClearanceMm } from '../utils/nerveClearanceMath.mjs';

const toPointsAttr = (pts) => pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');

const getPalette = (clearance, isSelected) => {
  if (clearance?.severity === 'danger') {
    return {
      bodyStroke: '#f87171',
      bodyFill: 'rgba(239, 68, 68, 0.28)',
      safetyStroke: '#ef4444',
      safetyFill: 'rgba(239, 68, 68, 0.08)',
      axisStroke: '#fecaca',
      badgeBg: '#7f1d1d',
      badgeText: '#fecaca',
    };
  }
  if (clearance?.severity === 'warning') {
    return {
      bodyStroke: '#fbbf24',
      bodyFill: 'rgba(245, 158, 11, 0.24)',
      safetyStroke: '#f59e0b',
      safetyFill: 'rgba(245, 158, 11, 0.08)',
      axisStroke: '#fef08a',
      badgeBg: '#78350f',
      badgeText: '#fef08a',
    };
  }
  if (isSelected) {
    return {
      bodyStroke: '#38bdf8',
      bodyFill: 'rgba(56, 189, 248, 0.28)',
      safetyStroke: '#0ea5e9',
      safetyFill: 'rgba(14, 165, 233, 0.08)',
      axisStroke: '#e0f2fe',
      badgeBg: '#0c4a6e',
      badgeText: '#e0f2fe',
    };
  }
  return {
    bodyStroke: '#cbd5e1',
    bodyFill: 'rgba(203, 213, 225, 0.22)',
    safetyStroke: '#22d3ee',
    safetyFill: 'rgba(34, 211, 238, 0.06)',
    axisStroke: '#f8fafc',
    badgeBg: '#0f172a',
    badgeText: '#e2e8f0',
  };
};

const ImplantSliceOverlay = ({
  onImplantMutation = null,
  implantPlaceMode = false,
  implants = [],
  selectedImplantId = null,
  clearancesById = {},
  safetyZonesVisible = true,
  nerveCanals = [],
  nerveTraceCanalId = null,
  onMoveNerveControlPoint = null,
  clientToSliceWorld = null,
  axis,
  sliceIndex,
  imageData,
  projectWorldToScreen,
  width = 0,
  height = 0,
  renderNonce = 0,
}) => {
  const projectedItems = useMemo(() => {
    if (
      !Array.isArray(implants)
      || implants.length === 0
      || !imageData
      || typeof projectWorldToScreen !== 'function'
      || width <= 0
      || height <= 0
    ) {
      return [];
    }

    const items = [];
    implants.forEach((implant, idx) => {
      const projection = projectImplantToImageSlice(implant, axis, sliceIndex, imageData);
      if (!projection.intersects) return;

      const projectList = (worldPts) => {
        if (!Array.isArray(worldPts) || worldPts.length < 2) return null;
        const mapped = [];
        for (const pt of worldPts) {
          const sp = projectWorldToScreen(pt);
          if (!sp || !Number.isFinite(sp.x) || !Number.isFinite(sp.y)) return null;
          mapped.push(sp);
        }
        return mapped;
      };

      const bodyScreen = projectList(projection.bodyPolygonWorld);
      const safetyScreen = safetyZonesVisible ? projectList(projection.safetyPolygonWorld) : null;
      const axisScreen = projectList(projection.axisSegmentWorld);
      const specialtyHeadScreen = projectList(projection.specialtyHeadPolygonWorld);
      const specialtyHeadAxisScreen = projectList(projection.specialtyHeadAxisSegmentWorld);
      const abutmentCuffScreen = projectList(projection.abutmentCuffPolygonWorld);
      const abutmentPostScreen = projectList(projection.abutmentPostPolygonWorld);
      const prostheticAxisScreen = projectList(projection.prostheticAxisSegmentWorld);
      const healingCapScreen = projectList(projection.healingCapPolygonWorld);
      const scanBodyScreen = projectList(projection.scanBodyPolygonWorld);
      const crownScreen = projectList(projection.crownPolygonWorld);
      const sleeveOuterScreen = projectList(projection.sleeveOuterPolygonWorld);
      const sleeveInnerScreen = projectList(projection.sleeveInnerPolygonWorld);
      const centerScreen = projection.centerWorld ? projectWorldToScreen(projection.centerWorld) : null;

      if (
        !bodyScreen
        && !safetyScreen
        && !specialtyHeadScreen
        && !abutmentCuffScreen
        && !abutmentPostScreen
        && !healingCapScreen
        && !scanBodyScreen
        && !crownScreen
        && !sleeveOuterScreen
      ) return;
      items.push({
        id: implant.id || `imp-${idx}`,
        label: `#${idx + 1}`,
        isSelected: implant.id === selectedImplantId,
        clearance: clearancesById?.[implant.id] || null,
        mode: projection.mode,
        bodyScreen,
        safetyScreen,
        axisScreen,
        specialtyHeadScreen,
        specialtyHeadAxisScreen,
        abutmentCuffScreen,
        abutmentPostScreen,
        prostheticAxisScreen,
        healingCapScreen,
        scanBodyScreen,
        crownScreen,
        sleeveOuterScreen,
        sleeveInnerScreen,
        centerScreen,
      });
    });

    return items;
  }, [
    axis,
    clearancesById,
    height,
    imageData,
    implants,
    projectWorldToScreen,
    renderNonce,
    safetyZonesVisible,
    selectedImplantId,
    sliceIndex,
    width,
  ]);

  const projectedNerves = useMemo(() => {
    if (
      !Array.isArray(nerveCanals)
      || nerveCanals.length === 0
      || !imageData
      || typeof projectWorldToScreen !== 'function'
      || width <= 0
      || height <= 0
    ) {
      return [];
    }

    const dims = imageData.getDimensions?.();
    const spacing = imageData.getSpacing?.();
    const origin = imageData.getOrigin?.();
    if (!dims || !spacing || !origin) return [];

    const projectList = (worldPts) => {
      if (!Array.isArray(worldPts) || worldPts.length < 2) return null;
      const mapped = [];
      for (const pt of worldPts) {
        const sp = projectWorldToScreen(pt);
        if (!sp || !Number.isFinite(sp.x) || !Number.isFinite(sp.y)) return null;
        mapped.push(sp);
      }
      return mapped;
    };

    const items = [];
    nerveCanals.forEach((canal) => {
      if (!canal?.visible || !Array.isArray(canal.points) || canal.points.length === 0) return;
      const proj = projectNerveCanalToSlice(canal, axis, sliceIndex, dims, spacing, origin);
      if (!proj.intersects) return;

      const crossSections = proj.crossSections
        .map((cs) => {
          const poly = projectList(cs.polygonWorld);
          const center = projectWorldToScreen(cs.centerWorld);
          if (!poly || !center) return null;
          return { poly, center };
        })
        .filter(Boolean);

      const nearSlicePaths = proj.nearSlicePaths
        .map((pathPts) => projectList(pathPts))
        .filter(Boolean);

      const controlPoints = proj.controlPoints
        .filter((cp) => cp.isNearSlice)
        .map((cp) => {
          const sp = projectWorldToScreen(cp.worldPoint);
          if (!sp || !Number.isFinite(sp.x) || !Number.isFinite(sp.y)) return null;
          return { ...cp, x: sp.x, y: sp.y };
        })
        .filter(Boolean);

      if (crossSections.length === 0 && nearSlicePaths.length === 0 && controlPoints.length === 0) return;

      items.push({
        canalId: proj.canalId,
        label: proj.label,
        shortLabel: proj.canalId === 'ian_left' ? 'IAN L' : (proj.canalId === 'ian_right' ? 'IAN R' : 'IAN'),
        color: proj.color || '#FF4D6D',
        crossSections,
        nearSlicePaths,
        controlPoints,
      });
    });

    return items;
  }, [axis, height, imageData, nerveCanals, projectWorldToScreen, renderNonce, sliceIndex, width]);

  const startDragNervePoint = (event, canalId, pointIndex) => {
    if (event.button !== 0 || nerveTraceCanalId) return;
    if (typeof onMoveNerveControlPoint !== 'function' || typeof clientToSliceWorld !== 'function') return;
    event.preventDefault();
    event.stopPropagation();

    const pointerId = event.pointerId;
    const onMove = (moveEvent) => {
      if (moveEvent.pointerId !== pointerId) return;
      moveEvent.preventDefault();
      const worldPt = clientToSliceWorld(moveEvent.clientX, moveEvent.clientY);
      if (worldPt) {
        onMoveNerveControlPoint(canalId, pointIndex, worldPt);
      }
    };
    const cleanup = () => {
      window.removeEventListener('pointermove', onMove, true);
      window.removeEventListener('pointerup', onUp, true);
      window.removeEventListener('pointercancel', cleanup, true);
      window.removeEventListener('blur', cleanup);
    };
    const onUp = (upEvent) => {
      if (upEvent.pointerId === pointerId) cleanup();
    };
    window.addEventListener('pointermove', onMove, true);
    window.addEventListener('pointerup', onUp, true);
    window.addEventListener('pointercancel', cleanup, true);
    window.addEventListener('blur', cleanup);
  };

  const startImplantDrag = (e, implant, mode) => {
    if (typeof onImplantMutation !== 'function' || typeof clientToSliceWorld !== 'function' || implantPlaceMode) return;
    e.preventDefault();
    e.stopPropagation();
    onImplantMutation('select', implant.id);
    const startWorld = clientToSliceWorld(e.clientX, e.clientY);
    if (!startWorld) return;
    const pointerId = e.pointerId;
    const initialSnapshot = implant;
    const onMove = (ev) => {
      if (ev.pointerId !== pointerId) return;
      const curWorld = clientToSliceWorld(ev.clientX, ev.clientY);
      if (!curWorld) return;
      if (mode === 'translate') {
        const delta = [curWorld[0] - startWorld[0], curWorld[1] - startWorld[1], curWorld[2] - startWorld[2]];
        const next = applyMprImplantTranslation(initialSnapshot, delta);
        onImplantMutation('update', implant.id, next);
      } else if (mode === 'rotate_apex') {
        const next = applyMprImplantApexDrag(initialSnapshot, curWorld);
        onImplantMutation('update', implant.id, next);
      }
    };
    const cleanup = () => {
      window.removeEventListener('pointermove', onMove, true);
      window.removeEventListener('pointerup', onUp, true);
      window.removeEventListener('pointercancel', onCancel, true);
      window.removeEventListener('blur', onCancel);
    };
    const onUp = (ev) => {
      if (ev.pointerId === pointerId) cleanup();
    };
    const onCancel = () => {
      onImplantMutation('update', implant.id, initialSnapshot);
      cleanup();
    };
    window.addEventListener('pointermove', onMove, true);
    window.addEventListener('pointerup', onUp, true);
    window.addEventListener('pointercancel', onCancel, true);
    window.addEventListener('blur', onCancel);
  };

    if ((projectedItems.length === 0 && projectedNerves.length === 0) || width <= 0 || height <= 0) {
    return null;
  }

  return (
    <svg
      className="pointer-events-none absolute inset-0 z-[15] overflow-visible"
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      aria-hidden="true"
    >
      {projectedItems.map((item) => {
        const palette = getPalette(item.clearance, item.isSelected);
        return (
          <g key={item.id}>
            {item.safetyScreen && (
              <polygon
                points={toPointsAttr(item.safetyScreen)}
                fill={palette.safetyFill}
                stroke={palette.safetyStroke}
                strokeWidth={item.isSelected ? 1.4 : 1.1}
                strokeDasharray="4 3"
              />
            )}
            {item.bodyScreen && (
              <polygon
                data-mpr-implant-handle="true"
                points={toPointsAttr(item.bodyScreen)}
                fill={palette.bodyFill}
                stroke={palette.bodyStroke}
                strokeWidth={item.isSelected ? 1.9 : 1.35}
                style={{
                  pointerEvents: typeof onImplantMutation === 'function' && !implantPlaceMode ? 'auto' : 'none',
                  cursor: typeof onImplantMutation === 'function' && !implantPlaceMode ? 'grab' : 'default',
                }}
                onPointerDown={(e) => startImplantDrag(e, item.implant, 'translate')}
              />
            )}
            {item.specialtyHeadScreen && (
              <polygon
                points={toPointsAttr(item.specialtyHeadScreen)}
                fill={palette.bodyFill}
                stroke={palette.bodyStroke}
                strokeWidth={item.isSelected ? 1.8 : 1.3}
              />
            )}
            {item.specialtyHeadAxisScreen && item.specialtyHeadAxisScreen.length === 2 && (
              <line
                x1={item.specialtyHeadAxisScreen[0].x}
                y1={item.specialtyHeadAxisScreen[0].y}
                x2={item.specialtyHeadAxisScreen[1].x}
                y2={item.specialtyHeadAxisScreen[1].y}
                stroke="#7dd3fc"
                strokeWidth={1.2}
                strokeDasharray="3 2"
              />
            )}
            {item.crownScreen && (
              <polygon
                points={toPointsAttr(item.crownScreen)}
                fill="rgba(248, 244, 227, 0.18)"
                stroke="#fde68a"
                strokeWidth={item.isSelected ? 1.5 : 1.15}
                strokeDasharray="3 2"
              />
            )}
            {item.abutmentCuffScreen && (
              <polygon
                points={toPointsAttr(item.abutmentCuffScreen)}
                fill="rgba(219, 196, 143, 0.28)"
                stroke="#eab308"
                strokeWidth={1.35}
              />
            )}
            {item.abutmentPostScreen && (
              <polygon
                points={toPointsAttr(item.abutmentPostScreen)}
                fill="rgba(219, 196, 143, 0.30)"
                stroke="#facc15"
                strokeWidth={1.45}
              />
            )}
            {item.prostheticAxisScreen && item.prostheticAxisScreen.length === 2 && (
              <line
                x1={item.prostheticAxisScreen[0].x}
                y1={item.prostheticAxisScreen[0].y}
                x2={item.prostheticAxisScreen[1].x}
                y2={item.prostheticAxisScreen[1].y}
                stroke="#fde047"
                strokeWidth={1.25}
                strokeDasharray="4 2"
              />
            )}
            {item.healingCapScreen && (
              <polygon
                points={toPointsAttr(item.healingCapScreen)}
                fill="rgba(226, 232, 240, 0.28)"
                stroke="#e2e8f0"
                strokeWidth={1.45}
              />
            )}
            {item.scanBodyScreen && (
              <polygon
                points={toPointsAttr(item.scanBodyScreen)}
                fill="rgba(248, 250, 252, 0.28)"
                stroke="#a7f3d0"
                strokeWidth={1.5}
              />
            )}
            {item.sleeveOuterScreen && (
              <polygon
                points={toPointsAttr(item.sleeveOuterScreen)}
                fill="rgba(148, 163, 184, 0.24)"
                stroke="#cbd5e1"
                strokeWidth={1.55}
              />
            )}
            {item.sleeveInnerScreen && (
              <polygon
                points={toPointsAttr(item.sleeveInnerScreen)}
                fill="rgba(15, 23, 42, 0.35)"
                stroke="#94a3b8"
                strokeWidth={1.0}
                strokeDasharray="2 2"
              />
            )}
            {item.axisScreen && item.axisScreen.length === 2 && (
              <>
                <line
                  x1={item.axisScreen[0].x}
                  y1={item.axisScreen[0].y}
                  x2={item.axisScreen[1].x}
                  y2={item.axisScreen[1].y}
                  stroke={palette.axisStroke}
                  strokeWidth={1.1}
                  strokeDasharray="3 2"
                  opacity={0.9}
                />
                {item.isSelected && typeof onImplantMutation === 'function' && !implantPlaceMode && (
                  <>
                    <circle
                      cx={item.axisScreen[0].x}
                      cy={item.axisScreen[0].y}
                      r={3.2}
                      fill="#0ea5e9"
                      stroke="#ffffff"
                      strokeWidth={1.1}
                    />
                    <circle
                      data-mpr-implant-handle="true"
                      cx={item.axisScreen[1].x}
                      cy={item.axisScreen[1].y}
                      r={5.5}
                      fill="#38bdf8"
                      fillOpacity={0.88}
                      stroke="#ffffff"
                      strokeWidth={1.4}
                      style={{ pointerEvents: 'auto', cursor: 'crosshair' }}
                      onPointerDown={(e) => startImplantDrag(e, item.implant, 'rotate_apex')}
                    >
                      <title>Drag apex to angulate around fixed collar</title>
                    </circle>
                  </>
                )}
              </>
            )}
            {item.mode === 'cross_section' && item.centerScreen && (
              <circle
                cx={item.centerScreen.x}
                cy={item.centerScreen.y}
                r={2}
                fill={palette.axisStroke}
              />
            )}
            {item.centerScreen && (
              <g transform={`translate(${(item.centerScreen.x + 8).toFixed(1)}, ${(item.centerScreen.y - 10).toFixed(1)})`}>
                <rect
                  x={-2}
                  y={-9}
                  width={22}
                  height={13}
                  rx={3}
                  fill={palette.badgeBg}
                  fillOpacity={0.9}
                  stroke={palette.bodyStroke}
                  strokeWidth={0.75}
                />
                <text
                  x={9}
                  y={0.5}
                  textAnchor="middle"
                  fontSize="8.5"
                  fontWeight="700"
                  fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                  fill={palette.badgeText}
                >
                  {item.label}
                </text>
              </g>
            )}
            {item.clearance?.hasNerveWarning && item.centerScreen && (
              <g transform={`translate(${(item.centerScreen.x + 8).toFixed(1)}, ${(item.centerScreen.y + 8).toFixed(1)})`}>
                <rect
                  x={-2}
                  y={-8}
                  width={62}
                  height={13}
                  rx={3}
                  fill="#7f1d1d"
                  fillOpacity={0.94}
                  stroke="#ff4d6d"
                  strokeWidth={0.9}
                />
                <text
                  x={29}
                  y={1.5}
                  textAnchor="middle"
                  fontSize="8"
                  fontWeight="700"
                  fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                  fill="#fecdd3"
                >
                  {`⚠ IAN ${formatNerveClearanceMm(Number(item.clearance.minNerveClearanceMm ?? 0))}mm`}
                </text>
              </g>
            )}
          </g>
        );
      })}

      {/* Mandibular Nerve Canal (IAN) 2D MPR Cross-Sections, Near-Slice Guides & Draggable Control Points */}
      {projectedNerves.map((nerve) => (
        <g key={nerve.canalId}>
          {nerve.nearSlicePaths.map((pathPts, pIdx) => (
            <polyline
              key={`${nerve.canalId}-path-${pIdx}`}
              points={toPointsAttr(pathPts)}
              fill="none"
              stroke={nerve.color}
              strokeWidth={1.45}
              strokeDasharray="3 2.5"
              strokeOpacity={0.68}
            />
          ))}
          {nerve.crossSections.map((cs, csIdx) => (
            <g key={`${nerve.canalId}-cs-${csIdx}`}>
              <polygon
                points={toPointsAttr(cs.poly)}
                fill="rgba(255, 77, 109, 0.36)"
                stroke={nerve.color}
                strokeWidth={1.8}
              />
              <circle cx={cs.center.x} cy={cs.center.y} r={1.8} fill="#fff1f2" />
              {csIdx === 0 && (
                <g transform={`translate(${(cs.center.x + 7).toFixed(1)}, ${(cs.center.y - 7).toFixed(1)})`}>
                  <rect
                    x={-2}
                    y={-8}
                    width={30}
                    height={11}
                    rx={2.5}
                    fill="#4c0519"
                    fillOpacity={0.9}
                    stroke={nerve.color}
                    strokeWidth={0.75}
                  />
                  <text
                    x={13}
                    y={0.5}
                    textAnchor="middle"
                    fontSize="7.5"
                    fontWeight="700"
                    fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                    fill="#ffe4e6"
                  >
                    {nerve.shortLabel}
                  </text>
                </g>
              )}
            </g>
          ))}
          {nerve.controlPoints.map((cp) => {
            const canDrag = !nerveTraceCanalId && typeof onMoveNerveControlPoint === 'function' && typeof clientToSliceWorld === 'function';
            return (
              <g
                key={`${nerve.canalId}-cp-${cp.index}`}
                className={canDrag ? 'pointer-events-auto cursor-grab' : 'pointer-events-none'}
                onPointerDown={canDrag ? (e) => startDragNervePoint(e, nerve.canalId, cp.index) : undefined}
              >
                {canDrag && <circle cx={cp.x} cy={cp.y} r={8} fill="transparent" />}
                <circle
                  cx={cp.x}
                  cy={cp.y}
                  r={3.5}
                  fill={nerve.color}
                  stroke="#ffffff"
                  strokeWidth={1.2}
                />
              </g>
            );
          })}
        </g>
      ))}
    </svg>
  );
};

export default ImplantSliceOverlay;
