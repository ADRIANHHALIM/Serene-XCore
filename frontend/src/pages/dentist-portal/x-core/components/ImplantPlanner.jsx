import React, { useState } from 'react';

import AppIcon from '../../../../components/AppIcon';
import ImplantPreview3D from './ImplantPreview3D';
import {
    INTER_IMPLANT_WARNING_MM,
    MAX_IMPLANT_TILT_DEG,
    NERVE_CLEARANCE_WARNING_MM,
} from '../utils/implantMprMath.mjs';
import {
    ABUTMENT_ANGLES_DEG,
    CROWN_TYPE_CATALOG,
    DEFAULT_IMPLANT_GEOMETRY_TYPE,
    HEALING_HEIGHT_RANGE_MM,
    IMPLANT_BRANDS,
    IMPLANT_GEOMETRY_TYPES,
    SCAN_BODY_HEIGHT_RANGE_MM,
    SLEEVE_OFFSET_RANGE_MM,
    getImplantDimensionBounds,
    getImplantGeometryMeta,
    resolveImplantAttachments,
    resolveImplantSpec,
} from '../utils/implantGeometry.mjs';
import {
    NERVE_CANAL_DIAMETER_RANGE_MM,
} from '../utils/nerveCanalGeometry.mjs';

const POSITION_STEPS_MM = [0.25, 0.5];

const AXIS_CONTROLS = [
    { key: 0, label: 'X (R-L)' },
    { key: 1, label: 'Y (A-P)' },
    { key: 2, label: 'Z (I-S)' },
];

const statusDotClass = (clearance) => {
    if (clearance?.severity === 'danger') return 'bg-rose-400';
    if (clearance?.severity === 'warning') return 'bg-amber-400';
    return 'bg-emerald-400';
};

const ImplantPlanner = ({
    brand,
    geometryType = DEFAULT_IMPLANT_GEOMETRY_TYPE,
    diameter,
    length,
    placementCount,
    placements = [],
    selectedImplantId = null,
    clearancesById = {},
    hasNerveOverlay = false,
    placeMode,
    linkedMode = false,
    canFocusInMpr = true,
    onBrandChange,
    onGeometryTypeChange,
    onDiameterChange,
    onLengthChange,
    onTogglePlaceMode,
    onSelectImplant,
    onUpdateSelectedImplant,
    onDeleteImplant,
    onFocusInMpr,
    onExportStl,
    onClear,
    hasCollisions = false,
    hasBoundaryWarnings = false,
    hasNerveWarnings = false,
    safetyZonesVisible = false,
    onToggleSafetyZones,
    translucentBone = false,
    onToggleTranslucentBone,
    nerveCanals = [],
    activeNerveCanalId = 'ian_left',
    nerveTraceCanalId = null,
    onSelectNerveCanal,
    onStartTraceNerveCanal,
    onFinishTraceNerveCanal,
    onUndoNervePoint,
    onClearNerveCanal,
    onToggleNerveCanalVisible,
    onChangeNerveDiameter,
    dockedRight = false,
    onClose = null,
}) => {
    const [positionStepMm, setPositionStepMm] = useState(0.5);

    const selectedIndex = placements.findIndex((item) => item.id === selectedImplantId);
    const selectedImplant = selectedIndex >= 0 ? placements[selectedIndex] : null;
    const selectedClearance = selectedImplant ? (clearancesById?.[selectedImplant.id] || null) : null;
    const selectedSpec = selectedImplant ? resolveImplantSpec(selectedImplant) : null;
    const selectedAttachments = selectedImplant ? resolveImplantAttachments(selectedImplant, selectedSpec) : null;
    const selectedGeometryMeta = selectedSpec ? getImplantGeometryMeta(selectedSpec.geometryType) : null;
    const activeNerveCanal = nerveCanals.find((c) => c.id === (nerveTraceCanalId || activeNerveCanalId))
        || nerveCanals[0]
        || null;

    const previewGeometryType = selectedSpec?.geometryType ?? geometryType;
    const dimBounds = getImplantDimensionBounds(previewGeometryType);
    const previewDiameter = selectedSpec?.diameter ?? diameter;
    const previewLength = selectedSpec?.length ?? length;
    const diameterOptions = dimBounds.diameter.catalog.includes(previewDiameter)
        ? dimBounds.diameter.catalog
        : [...dimBounds.diameter.catalog, previewDiameter].sort((a, b) => a - b);
    const lengthOptions = dimBounds.length.catalog.includes(previewLength)
        ? dimBounds.length.catalog
        : [...dimBounds.length.catalog, previewLength].sort((a, b) => a - b);

    const standardFixtures = IMPLANT_GEOMETRY_TYPES.filter((item) => item.id !== 'mini' && item.id !== 'zygomatic');
    const specialtyFixtures = IMPLANT_GEOMETRY_TYPES.filter((item) => item.id === 'mini' || item.id === 'zygomatic');

    const handleSelectGeometryType = (nextTypeId) => {
        const nextBounds = getImplantDimensionBounds(nextTypeId);
        const curD = selectedImplant ? Number(selectedImplant.diameter) : Number(diameter);
        const curL = selectedImplant ? Number(selectedImplant.length) : Number(length);
        const nextD = curD >= nextBounds.diameter.min && curD <= nextBounds.diameter.max
            ? curD
            : nextBounds.diameter.default;
        const nextL = curL >= nextBounds.length.min && curL <= nextBounds.length.max
            ? curL
            : nextBounds.length.default;

        onGeometryTypeChange?.(nextTypeId);
        if (nextD !== diameter) onDiameterChange?.(nextD);
        if (nextL !== length) onLengthChange?.(nextL);

        if (selectedImplant && typeof onUpdateSelectedImplant === 'function') {
            const nextSpec = resolveImplantSpec({
                diameter: nextD,
                length: nextL,
                geometryType: nextTypeId,
                safetyMarginMm: selectedImplant.safetyMarginMm ?? selectedImplant.safetyMargin,
            }, { fallbackGeometryType: nextTypeId });
            onUpdateSelectedImplant(selectedImplant.id, {
                geometryType: nextSpec.geometryType,
                diameter: nextSpec.diameter,
                length: nextSpec.length,
                threadPitch: nextSpec.threadPitch,
                collarHeight: nextSpec.collarHeight,
                ...(nextSpec.isOnePiece ? {
                    abutmentEnabled: false,
                    healingCapEnabled: false,
                    scanBodyEnabled: false,
                } : {}),
            });
        }
    };

    const activeTopComponent = selectedAttachments?.abutmentEnabled
        ? 'abutment'
        : (selectedAttachments?.healingCapEnabled
            ? 'healing'
            : (selectedAttachments?.scanBodyEnabled ? 'scan' : 'off'));

    const handleSelectTopComponent = (mode) => {
        if (!selectedImplant || selectedSpec?.isOnePiece || typeof onUpdateSelectedImplant !== 'function') return;
        onUpdateSelectedImplant(selectedImplant.id, {
            abutmentEnabled: mode === 'abutment',
            healingCapEnabled: mode === 'healing',
            scanBodyEnabled: mode === 'scan',
        });
    };

    const handleNudgeAxis = (axisIndex, deltaMm) => {
        if (!selectedImplant || typeof onUpdateSelectedImplant !== 'function') return;
        const pos = Array.isArray(selectedImplant.position) ? [...selectedImplant.position] : [0, 0, 0];
        pos[axisIndex] = Number(((Number(pos[axisIndex]) || 0) + deltaMm).toFixed(3));
        onUpdateSelectedImplant(selectedImplant.id, { position: pos });
    };

    const handleAngleChange = (field, value) => {
        if (!selectedImplant || typeof onUpdateSelectedImplant !== 'function') return;
        const deg = Math.max(-MAX_IMPLANT_TILT_DEG, Math.min(MAX_IMPLANT_TILT_DEG, Number(value) || 0));
        onUpdateSelectedImplant(selectedImplant.id, { [field]: Number(deg.toFixed(1)) });
    };

    return (
        <div
            className={dockedRight
                ? 'flex h-full w-full flex-col bg-slate-950 text-slate-100'
                : 'bg-black/80 backdrop-blur-md rounded-xl p-3 border border-white/10 shadow-2xl max-h-[68vh] overflow-y-auto'}
        >
            {/* Header */}
            <div className={dockedRight
                ? 'flex shrink-0 items-center justify-between border-b border-slate-800 px-3 py-2.5'
                : 'mb-2.5 flex items-center justify-between'}
            >
                <div className="flex items-center gap-2">
                    <AppIcon name="CircleDotDashed" size={14} className="text-sky-300" />
                    <span className="text-xs font-semibold uppercase tracking-wider text-white">Implant Plan</span>
                    <span className="rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 font-mono text-[10px] text-slate-300 tabular-nums">
                        {placementCount}
                    </span>
                </div>
                {typeof onClose === 'function' && (
                    <button
                        type="button"
                        onClick={onClose}
                        aria-label="Close Implant Plan panel"
                        title="Close Implant Plan"
                        className="flex h-6 w-6 items-center justify-center rounded border border-slate-800 bg-slate-900 text-slate-400 transition hover:border-slate-700 hover:bg-slate-800 hover:text-white focus-visible:outline-2 focus-visible:outline-sky-400"
                    >
                        <AppIcon name="X" size={13} />
                    </button>
                )}
            </div>

            {/* Pinned Live 3D Preview (Zero-WebGL Canvas 2D — never re-renders on world XYZ drag) */}
            <div className={dockedRight ? 'shrink-0 border-b border-slate-800 p-2.5' : 'mb-2.5'}>
                <ImplantPreview3D
                    geometryType={previewGeometryType}
                    diameter={previewDiameter}
                    length={previewLength}
                    threadPitch={selectedSpec?.threadPitch ?? null}
                    collarHeight={selectedSpec?.collarHeight ?? null}
                    abutmentEnabled={selectedAttachments?.abutmentEnabled ?? false}
                    abutmentAngleDeg={selectedAttachments?.abutmentAngleDeg ?? 0}
                    abutmentHeightMm={selectedAttachments?.abutmentHeightMm ?? 5.5}
                    abutmentCuffMm={selectedAttachments?.abutmentCuffMm ?? 2.0}
                    abutmentRotationDeg={selectedAttachments?.abutmentRotationDeg ?? 0}
                    healingCapEnabled={selectedAttachments?.healingCapEnabled ?? false}
                    healingHeightMm={selectedAttachments?.healingHeightMm ?? 4.0}
                    healingDiameterMm={selectedAttachments?.healingDiameterMm ?? null}
                    scanBodyEnabled={selectedAttachments?.scanBodyEnabled ?? false}
                    scanBodyHeightMm={selectedAttachments?.scanBodyHeightMm ?? 8.0}
                    scanBodyRotationDeg={selectedAttachments?.scanBodyRotationDeg ?? 0}
                    crownEnabled={selectedAttachments?.crownEnabled ?? false}
                    crownType={selectedAttachments?.crownType ?? 'molar'}
                    crownHeightMm={selectedAttachments?.crownHeightMm ?? null}
                    crownWidthMm={selectedAttachments?.crownWidthMm ?? null}
                    sleeveEnabled={selectedAttachments?.sleeveEnabled ?? false}
                    sleeveOffsetMm={selectedAttachments?.sleeveOffsetMm ?? 3.0}
                    sleeveHeightMm={selectedAttachments?.sleeveHeightMm ?? 5.0}
                    sleeveInnerDiameterMm={selectedAttachments?.sleeveInnerDiameterMm ?? null}
                    sleeveOuterDiameterMm={selectedAttachments?.sleeveOuterDiameterMm ?? null}
                    isTemplatePreview={!selectedImplant}
                />
            </div>

            {/* Scrollable Controls Body */}
            <div className={dockedRight ? 'min-h-0 flex-1 overflow-y-auto p-3 space-y-2.5' : ''}>

            <label className="mb-2 block text-[10px] uppercase tracking-wide text-slate-400">
                Brand
                <select
                    value={selectedImplant?.brand ?? brand}
                    onChange={(event) => {
                        onBrandChange(event.target.value);
                        if (selectedImplant && typeof onUpdateSelectedImplant === 'function') {
                            onUpdateSelectedImplant(selectedImplant.id, { brand: event.target.value });
                        }
                    }}
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs text-white outline-none focus:border-sky-400"
                >
                    {IMPLANT_BRANDS.map((item) => <option key={item} value={item}>{item}</option>)}
                </select>
            </label>

            <div className="mb-2">
                <span className="block text-[10px] uppercase tracking-wide text-slate-400">Fixture Geometry</span>
                <div className="mt-1 grid grid-cols-3 gap-1">
                    {standardFixtures.map((item) => {
                        const active = previewGeometryType === item.id;
                        return (
                            <button
                                key={item.id}
                                type="button"
                                title={item.description}
                                onClick={() => handleSelectGeometryType(item.id)}
                                className={`rounded-lg border px-1.5 py-1.5 text-[10px] font-semibold transition focus-visible:outline-2 focus-visible:outline-sky-400 ${active
                                        ? 'border-sky-400/70 bg-sky-500/20 text-sky-200'
                                        : 'border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800 hover:text-white'
                                    }`}
                            >
                                {item.shortLabel}
                            </button>
                        );
                    })}
                </div>
                <div className="mt-1 grid grid-cols-2 gap-1">
                    {specialtyFixtures.map((item) => {
                        const active = previewGeometryType === item.id;
                        return (
                            <button
                                key={item.id}
                                type="button"
                                title={item.description}
                                onClick={() => handleSelectGeometryType(item.id)}
                                className={`rounded-lg border px-1.5 py-1.5 text-[10px] font-semibold transition focus-visible:outline-2 focus-visible:outline-sky-400 ${active
                                        ? 'border-sky-400/70 bg-sky-500/20 text-sky-200'
                                        : 'border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800 hover:text-white'
                                    }`}
                            >
                                {item.shortLabel}
                            </button>
                        );
                    })}
                </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
                <label className="block text-[10px] uppercase tracking-wide text-slate-400">
                    Diameter
                    <select
                        value={previewDiameter}
                        onChange={(event) => {
                            const nextD = Number(event.target.value);
                            onDiameterChange(nextD);
                            if (selectedImplant && typeof onUpdateSelectedImplant === 'function') {
                                const nextSpec = resolveImplantSpec({
                                    ...selectedImplant,
                                    diameter: nextD,
                                }, { fallbackGeometryType: selectedImplant.geometryType });
                                onUpdateSelectedImplant(selectedImplant.id, {
                                    diameter: nextSpec.diameter,
                                    threadPitch: nextSpec.threadPitch,
                                    collarHeight: nextSpec.collarHeight,
                                });
                            }
                        }}
                        className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs text-white outline-none focus:border-sky-400"
                    >
                        {diameterOptions.map((item) => <option key={item} value={item}>{item} mm</option>)}
                    </select>
                </label>
                <label className="block text-[10px] uppercase tracking-wide text-slate-400">
                    Length
                    <select
                        value={previewLength}
                        onChange={(event) => {
                            const nextL = Number(event.target.value);
                            onLengthChange(nextL);
                            if (selectedImplant && typeof onUpdateSelectedImplant === 'function') {
                                const nextSpec = resolveImplantSpec({
                                    ...selectedImplant,
                                    length: nextL,
                                }, { fallbackGeometryType: selectedImplant.geometryType });
                                onUpdateSelectedImplant(selectedImplant.id, {
                                    length: nextSpec.length,
                                    collarHeight: nextSpec.collarHeight,
                                });
                            }
                        }}
                        className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs text-white outline-none focus:border-sky-400"
                    >
                        {lengthOptions.map((item) => <option key={item} value={item}>{item} mm</option>)}
                    </select>
                </label>
            </div>

            <div className="mt-2.5 grid grid-cols-2 gap-1.5">
                <button
                    type="button"
                    onClick={onTogglePlaceMode}
                    className={'rounded-lg px-2.5 py-2 text-[11px] font-semibold transition focus-visible:outline-2 focus-visible:outline-sky-400 ' + (
                        placeMode
                            ? 'bg-sky-500 text-slate-950'
                            : 'bg-slate-800 text-slate-200 hover:bg-slate-700'
                    )}
                >
                    {placeMode ? 'Click Bone...' : 'Place Implant'}
                </button>
                <button
                    type="button"
                    onClick={onToggleSafetyZones}
                    className={'flex items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-[10px] font-semibold uppercase tracking-wide transition focus-visible:outline-2 focus-visible:outline-sky-400 ' + (
                        safetyZonesVisible
                            ? 'border border-sky-400/40 bg-sky-500/15 text-sky-200'
                            : 'bg-slate-900 text-slate-400 hover:bg-slate-800 hover:text-white'
                    )}
                >
                    <AppIcon name="ShieldCheck" size={12} />
                    Safety
                </button>
            </div>

            {typeof onToggleTranslucentBone === 'function' && (
                <button
                    type="button"
                    aria-pressed={translucentBone}
                    onClick={onToggleTranslucentBone}
                    className={'mt-1.5 flex w-full items-center justify-between rounded-lg border px-2.5 py-1.5 text-[10.5px] font-semibold transition focus-visible:outline-2 focus-visible:outline-sky-400 ' + (
                        translucentBone
                            ? 'border-cyan-400/60 bg-cyan-500/20 text-cyan-100'
                            : 'border-slate-800 bg-slate-900 text-slate-300 hover:bg-slate-800 hover:text-white'
                    )}
                >
                    <span className="inline-flex items-center gap-1.5">
                        <AppIcon name={translucentBone ? 'Eye' : 'Layers'} size={12} />
                        Translucent Bone
                    </span>
                    <span className={`rounded px-1.5 py-0.5 font-mono text-[9px] uppercase ${
                        translucentBone ? 'bg-cyan-400/25 text-cyan-100' : 'bg-slate-800 text-slate-400'
                    }`}>
                        {translucentBone ? 'ON' : 'OFF'}
                    </span>
                </button>
            )}

            {/* Mandibular Nerve Canal (IAN) Tracing & Controls */}
            {nerveCanals.length > 0 && (
                <div className="mt-2.5 rounded-lg border border-slate-800 bg-slate-900/70 p-2">
                    <div className="flex items-center justify-between">
                        <span className="inline-flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wide text-rose-300">
                            <span className="h-2 w-2 rounded-full bg-[#FF4D6D]" />
                            Nerve Canal (IAN)
                        </span>
                        {nerveTraceCanalId && typeof onFinishTraceNerveCanal === 'function' && (
                            <button
                                type="button"
                                onClick={onFinishTraceNerveCanal}
                                className="rounded border border-rose-400/60 bg-rose-500/25 px-1.5 py-0.5 font-mono text-[9px] font-semibold uppercase text-rose-100 hover:bg-rose-500/40"
                            >
                                Finish
                            </button>
                        )}
                    </div>

                    <div className="mt-1.5 grid grid-cols-2 gap-1">
                        {nerveCanals.slice(0, 2).map((canal) => {
                            const isTracing = nerveTraceCanalId === canal.id;
                            const isSelectedCanal = (nerveTraceCanalId || activeNerveCanalId) === canal.id;
                            return (
                                <div key={canal.id} className="flex items-stretch gap-0.5">
                                    <button
                                        type="button"
                                        onClick={() => {
                                            onSelectNerveCanal?.(canal.id);
                                            if (isTracing) {
                                                onFinishTraceNerveCanal?.();
                                            } else {
                                                onStartTraceNerveCanal?.(canal.id);
                                            }
                                        }}
                                        className={`flex min-w-0 flex-1 items-center justify-between rounded-md border px-1.5 py-1 text-[10px] font-semibold transition focus-visible:outline-2 focus-visible:outline-rose-400 ${
                                            isTracing
                                                ? 'border-rose-400 bg-rose-500 text-slate-950'
                                                : (isSelectedCanal
                                                    ? 'border-rose-400/60 bg-rose-500/15 text-rose-100'
                                                    : 'border-slate-700 bg-slate-950/70 text-slate-300 hover:bg-slate-800 hover:text-white')
                                        }`}
                                        title={isTracing ? `Stop tracing ${canal.label}` : `Trace ${canal.label} in 3D or MPR`}
                                    >
                                        <span className="truncate">{isTracing ? 'Tracing...' : `Trace ${canal.side === 'left' ? 'IAN L' : 'IAN R'}`}</span>
                                        <span className={`ml-1 font-mono text-[9px] tabular-nums ${isTracing ? 'text-slate-900' : 'text-slate-400'}`}>
                                            {canal.points.length}
                                        </span>
                                    </button>
                                    {typeof onToggleNerveCanalVisible === 'function' && (
                                        <button
                                            type="button"
                                            onClick={() => onToggleNerveCanalVisible(canal.id)}
                                            aria-label={`Toggle ${canal.label} visibility`}
                                            title={canal.visible ? `Hide ${canal.label}` : `Show ${canal.label}`}
                                            className={`flex w-6 shrink-0 items-center justify-center rounded-md border text-[10px] transition ${
                                                canal.visible
                                                    ? 'border-slate-700 bg-slate-950/70 text-rose-300 hover:text-white'
                                                    : 'border-slate-800 bg-slate-950/40 text-slate-600 hover:text-slate-300'
                                            }`}
                                        >
                                            <AppIcon name={canal.visible ? 'Eye' : 'EyeOff'} size={11} />
                                        </button>
                                    )}
                                </div>
                            );
                        })}
                    </div>

                    {activeNerveCanal && (
                        <div className="mt-2 space-y-1.5 border-t border-slate-800/80 pt-1.5">
                            <div>
                                <div className="flex items-center justify-between text-[9.5px] text-slate-400">
                                    <span>{activeNerveCanal.label} Ø</span>
                                    <span className="font-mono tabular-nums text-rose-200">
                                        {Number(activeNerveCanal.diameterMm || 2.5).toFixed(1)} mm
                                    </span>
                                </div>
                                <input
                                    type="range"
                                    min={NERVE_CANAL_DIAMETER_RANGE_MM.min}
                                    max={NERVE_CANAL_DIAMETER_RANGE_MM.max}
                                    step={NERVE_CANAL_DIAMETER_RANGE_MM.step}
                                    value={Number(activeNerveCanal.diameterMm || 2.5)}
                                    onChange={(e) => onChangeNerveDiameter?.(activeNerveCanal.id, Number(e.target.value))}
                                    className="mt-0.5 h-1.5 w-full cursor-pointer accent-rose-400"
                                />
                            </div>
                            <div className="flex items-center gap-1">
                                <button
                                    type="button"
                                    disabled={activeNerveCanal.points.length === 0}
                                    onClick={() => onUndoNervePoint?.(activeNerveCanal.id)}
                                    className="flex-1 rounded border border-slate-700 bg-slate-950/80 px-1.5 py-1 text-[9.5px] font-semibold text-slate-300 transition hover:bg-slate-800 hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
                                >
                                    Undo pt
                                </button>
                                <button
                                    type="button"
                                    disabled={activeNerveCanal.points.length === 0}
                                    onClick={() => onClearNerveCanal?.(activeNerveCanal.id)}
                                    className="flex-1 rounded border border-slate-700 bg-slate-950/80 px-1.5 py-1 text-[9.5px] font-semibold text-slate-300 transition hover:border-rose-500/50 hover:text-rose-200 disabled:cursor-not-allowed disabled:opacity-40"
                                >
                                    Clear
                                </button>
                            </div>
                        </div>
                    )}
                </div>
            )}

            {placements.length > 0 && (
                <div className="mt-3 border-t border-white/10 pt-2.5">
                    <div className="mb-1.5 flex items-center justify-between text-[10px] uppercase tracking-wide text-slate-400">
                        <span>Placed Implants</span>
                        <span className="font-mono text-slate-500">Select to adjust</span>
                    </div>
                    <div className="flex flex-wrap gap-1">
                        {placements.map((item, idx) => {
                            const active = selectedImplant?.id === item.id;
                            const clearance = clearancesById?.[item.id];
                            const nerveDanger = Boolean(clearance?.hasNerveWarning);
                            return (
                                <div
                                    key={item.id}
                                    className={`inline-flex items-center rounded-md border text-[10px] font-mono ${nerveDanger
                                            ? (active
                                                ? 'border-rose-400 bg-rose-500/25 text-rose-100'
                                                : 'border-rose-500/70 bg-rose-950/60 text-rose-200')
                                            : (active
                                                ? 'border-sky-400/70 bg-sky-500/20 text-white'
                                                : 'border-slate-700 bg-slate-900/90 text-slate-300')
                                        }`}
                                >
                                    <button
                                        type="button"
                                        onClick={() => onSelectImplant?.(active ? null : item.id)}
                                        title={active ? 'Click to deselect implant' : 'Click to select implant'}
                                        className="flex items-center gap-1.5 px-2 py-1"
                                    >
                                        <span className={`h-1.5 w-1.5 rounded-full ${statusDotClass(clearance)}`} />
                                        <span>#{idx + 1}</span>
                                        <span className="text-[9px] text-slate-400">{item.diameter}×{item.length}</span>
                                        {nerveDanger && clearance?.minNerveClearanceMm != null && (
                                            <span className="rounded bg-rose-500/30 px-1 text-[8.5px] font-bold text-rose-200 tabular-nums">
                                                ⚠ {clearance.minNerveClearanceMm.toFixed(1)}
                                            </span>
                                        )}
                                    </button>
                                    {typeof onDeleteImplant === 'function' && (
                                        <button
                                            type="button"
                                            onClick={() => onDeleteImplant(item.id)}
                                            aria-label={`Remove implant #${idx + 1}`}
                                            className="px-1.5 py-1 text-slate-500 hover:text-rose-300"
                                        >
                                            ×
                                        </button>
                                    )}
                                </div>
                            );
                        })}
                    </div>
                </div>
            )}

            {selectedImplant && (
                <div className="mt-2.5 space-y-2.5 rounded-lg border border-white/10 bg-slate-950/75 p-2.5">
                    <div className="flex items-center justify-between gap-1.5">
                        <div className="min-w-0">
                            <span className="block truncate text-[10px] font-semibold uppercase tracking-wide text-sky-300">
                                #{(selectedIndex >= 0 ? selectedIndex : 0) + 1} • {selectedImplant.brand}
                            </span>
                            {selectedSpec && (
                                <span className="block font-mono text-[9px] text-slate-400 tabular-nums">
                                    {selectedGeometryMeta?.shortLabel} • Ø{selectedSpec.diameter.toFixed(1)}×{selectedSpec.length.toFixed(1)}mm • P{selectedSpec.threadPitch}
                                </span>
                            )}
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                            {typeof onExportStl === 'function' && (
                                <button
                                    type="button"
                                    onClick={() => onExportStl(selectedImplant)}
                                    className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-900 px-1.5 py-1 text-[10px] font-semibold text-slate-200 transition hover:border-sky-400/50 hover:text-white"
                                    title="Export parametric fixture mesh (.stl)"
                                >
                                    <AppIcon name="Download" size={11} />
                                    STL
                                </button>
                            )}
                            {canFocusInMpr && typeof onFocusInMpr === 'function' && (
                                <button
                                    type="button"
                                    onClick={() => onFocusInMpr(selectedImplant)}
                                    className="inline-flex items-center gap-1 rounded-md border border-cyan-500/40 bg-cyan-500/15 px-2 py-1 text-[10px] font-semibold text-cyan-200 transition hover:bg-cyan-500/25"
                                    title={linkedMode ? 'Center MPR crosshairs on implant' : 'Open Linked 3D + MPR centered on implant'}
                                >
                                    <AppIcon name="Crosshair" size={11} />
                                    {linkedMode ? 'Focus MPR' : 'Focus in MPR'}
                                </button>
                            )}
                        </div>
                    </div>

                    {/* Fine Position (ΔX, ΔY, ΔZ mm) */}
                    <div>
                        <div className="mb-1 flex items-center justify-between">
                            <span className="text-[10px] uppercase tracking-wide text-slate-400">Fine Position (mm)</span>
                            <div className="inline-flex rounded border border-slate-700 bg-slate-900 p-0.5 text-[9px] font-mono">
                                {POSITION_STEPS_MM.map((step) => (
                                    <button
                                        key={step}
                                        type="button"
                                        onClick={() => setPositionStepMm(step)}
                                        className={`rounded px-1.5 py-0.5 ${positionStepMm === step ? 'bg-sky-500 text-slate-950 font-bold' : 'text-slate-400 hover:text-white'
                                            }`}
                                    >
                                        ±{step}
                                    </button>
                                ))}
                            </div>
                        </div>
                        <div className="space-y-1">
                            {AXIS_CONTROLS.map(({ key, label }) => {
                                const coord = Number(selectedImplant.position?.[key] || 0);
                                return (
                                    <div key={key} className="grid grid-cols-[54px_1fr_auto] items-center gap-1.5">
                                        <span className="text-[10px] font-mono text-slate-400">{label}</span>
                                        <span className="text-right font-mono text-[10px] text-slate-200 tabular-nums">
                                            {coord.toFixed(2)}
                                        </span>
                                        <div className="inline-flex items-center gap-1">
                                            <button
                                                type="button"
                                                onClick={() => handleNudgeAxis(key, -positionStepMm)}
                                                className="h-6 w-6 rounded border border-slate-700 bg-slate-900 text-xs font-bold text-slate-200 hover:bg-slate-800"
                                                aria-label={`Decrease ${label}`}
                                            >
                                                −
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => handleNudgeAxis(key, positionStepMm)}
                                                className="h-6 w-6 rounded border border-slate-700 bg-slate-900 text-xs font-bold text-slate-200 hover:bg-slate-800"
                                                aria-label={`Increase ${label}`}
                                            >
                                                +
                                            </button>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    </div>

                    {/* Angulation Sliders */}
                    <div className="space-y-1.5 border-t border-white/10 pt-2">
                        <div className="flex items-center justify-between">
                            <span className="text-[10px] uppercase tracking-wide text-slate-400">Angulation</span>
                            <button
                                type="button"
                                onClick={() => onUpdateSelectedImplant?.(selectedImplant.id, { pitchDeg: 0, rollDeg: 0 })}
                                className="text-[9px] font-mono text-slate-400 hover:text-sky-300"
                            >
                                Reset 0°
                            </button>
                        </div>
                        <div>
                            <div className="flex items-center justify-between text-[10px] text-slate-300">
                                <span>Bucco-Lingual</span>
                                <span className="font-mono tabular-nums text-sky-300">
                                    {Number(selectedImplant.pitchDeg || 0).toFixed(1)}°
                                </span>
                            </div>
                            <input
                                type="range"
                                min={-MAX_IMPLANT_TILT_DEG}
                                max={MAX_IMPLANT_TILT_DEG}
                                step={1}
                                value={Number(selectedImplant.pitchDeg || 0)}
                                onChange={(e) => handleAngleChange('pitchDeg', e.target.value)}
                                className="mt-0.5 h-1.5 w-full cursor-pointer accent-sky-400"
                            />
                        </div>
                        <div>
                            <div className="flex items-center justify-between text-[10px] text-slate-300">
                                <span>Mesio-Distal</span>
                                <span className="font-mono tabular-nums text-sky-300">
                                    {Number(selectedImplant.rollDeg || 0).toFixed(1)}°
                                </span>
                            </div>
                            <input
                                type="range"
                                min={-MAX_IMPLANT_TILT_DEG}
                                max={MAX_IMPLANT_TILT_DEG}
                                step={1}
                                value={Number(selectedImplant.rollDeg || 0)}
                                onChange={(e) => handleAngleChange('rollDeg', e.target.value)}
                                className="mt-0.5 h-1.5 w-full cursor-pointer accent-sky-400"
                            />
                        </div>
                    </div>

                    {/* Prosthetic & Surgical Attachments */}
                    {selectedAttachments && (
                        <div className="space-y-2 border-t border-white/10 pt-2">
                            <span className="block text-[10px] uppercase tracking-wide text-slate-400">
                                Prosthetic & Guide
                            </span>

                            {/* Mutually Exclusive Top Component (Abutment / Healing Cap / Scan Body) */}
                            <div className="rounded-md border border-slate-800 bg-slate-900/80 p-1.5">
                                <div className="flex items-center justify-between">
                                    <span className="text-[10px] font-semibold text-slate-200">Top Component</span>
                                    <span className="font-mono text-[9px] uppercase text-slate-500">
                                        {selectedSpec?.isOnePiece ? 'One-Piece' : activeTopComponent}
                                    </span>
                                </div>
                                <div className="mt-1.5 grid grid-cols-4 gap-1">
                                    {[
                                        { id: 'off', label: 'Off', activeCls: 'border-slate-500 bg-slate-800 text-white font-semibold' },
                                        { id: 'abutment', label: 'Abut.', activeCls: 'border-amber-400/70 bg-amber-400/20 text-amber-100 font-semibold' },
                                        { id: 'healing', label: 'Heal', activeCls: 'border-slate-300/70 bg-slate-200/20 text-white font-semibold' },
                                        { id: 'scan', label: 'Scan', activeCls: 'border-emerald-400/70 bg-emerald-400/20 text-emerald-100 font-semibold' },
                                    ].map((opt) => {
                                        const isActive = !selectedSpec?.isOnePiece && activeTopComponent === opt.id;
                                        return (
                                            <button
                                                key={opt.id}
                                                type="button"
                                                disabled={Boolean(selectedSpec?.isOnePiece)}
                                                aria-pressed={isActive}
                                                onClick={() => handleSelectTopComponent(opt.id)}
                                                className={`rounded border py-1 text-[9.5px] font-mono transition focus-visible:outline-2 focus-visible:outline-sky-400 ${
                                                    selectedSpec?.isOnePiece
                                                        ? 'cursor-not-allowed border-slate-800 bg-slate-950/40 text-slate-600'
                                                        : (isActive
                                                            ? opt.activeCls
                                                            : 'border-slate-700 bg-slate-950/70 text-slate-400 hover:text-white')
                                                }`}
                                            >
                                                {opt.label}
                                            </button>
                                        );
                                    })}
                                </div>

                                {selectedSpec?.isOnePiece && (
                                    <p className="mt-1.5 text-[9.5px] leading-snug text-slate-400">
                                        Ball head is integrated on one-piece Mini implants; separate top attachments are disabled.
                                    </p>
                                )}

                                {selectedAttachments.abutmentEnabled && (
                                    <div className="mt-1.5 space-y-1.5">
                                        <div className="grid grid-cols-3 gap-1">
                                            {ABUTMENT_ANGLES_DEG.map((deg) => (
                                                <button
                                                    key={deg}
                                                    type="button"
                                                    onClick={() => onUpdateSelectedImplant?.(selectedImplant.id, { abutmentAngleDeg: deg })}
                                                    className={`rounded border py-0.5 font-mono text-[10px] transition ${
                                                        selectedAttachments.abutmentAngleDeg === deg
                                                            ? 'border-amber-400/70 bg-amber-400/20 text-amber-100 font-semibold'
                                                            : 'border-slate-700 bg-slate-950/70 text-slate-400 hover:text-white'
                                                    }`}
                                                >
                                                    {deg}°
                                                </button>
                                            ))}
                                        </div>
                                        {selectedAttachments.abutmentAngleDeg > 0 && (
                                            <div>
                                                <div className="flex items-center justify-between text-[9px] text-slate-400">
                                                    <span>Direction</span>
                                                    <span className="font-mono tabular-nums text-amber-200">
                                                        {Math.round(selectedAttachments.abutmentRotationDeg)}°
                                                    </span>
                                                </div>
                                                <input
                                                    type="range"
                                                    min={0}
                                                    max={355}
                                                    step={5}
                                                    value={selectedAttachments.abutmentRotationDeg}
                                                    onChange={(e) => onUpdateSelectedImplant?.(selectedImplant.id, {
                                                        abutmentRotationDeg: Number(e.target.value),
                                                    })}
                                                    className="mt-0.5 h-1.5 w-full cursor-pointer accent-amber-400"
                                                />
                                            </div>
                                        )}
                                    </div>
                                )}

                                {selectedAttachments.healingCapEnabled && (
                                    <div className="mt-1.5">
                                        <div className="flex items-center justify-between text-[9px] text-slate-400">
                                            <span>Healing Height</span>
                                            <span className="font-mono tabular-nums text-slate-200">
                                                {selectedAttachments.healingHeightMm.toFixed(1)} mm • Ø{selectedAttachments.healingDiameterMm.toFixed(1)}
                                            </span>
                                        </div>
                                        <input
                                            type="range"
                                            min={HEALING_HEIGHT_RANGE_MM.min}
                                            max={HEALING_HEIGHT_RANGE_MM.max}
                                            step={0.5}
                                            value={selectedAttachments.healingHeightMm}
                                            onChange={(e) => onUpdateSelectedImplant?.(selectedImplant.id, {
                                                healingHeightMm: Number(e.target.value),
                                            })}
                                            className="mt-0.5 h-1.5 w-full cursor-pointer accent-slate-200"
                                        />
                                    </div>
                                )}

                                {selectedAttachments.scanBodyEnabled && (
                                    <div className="mt-1.5 space-y-1.5">
                                        <div>
                                            <div className="flex items-center justify-between text-[9px] text-slate-400">
                                                <span>Scan Height</span>
                                                <span className="font-mono tabular-nums text-emerald-200">
                                                    {selectedAttachments.scanBodyHeightMm.toFixed(1)} mm
                                                </span>
                                            </div>
                                            <input
                                                type="range"
                                                min={SCAN_BODY_HEIGHT_RANGE_MM.min}
                                                max={SCAN_BODY_HEIGHT_RANGE_MM.max}
                                                step={0.5}
                                                value={selectedAttachments.scanBodyHeightMm}
                                                onChange={(e) => onUpdateSelectedImplant?.(selectedImplant.id, {
                                                    scanBodyHeightMm: Number(e.target.value),
                                                })}
                                                className="mt-0.5 h-1.5 w-full cursor-pointer accent-emerald-300"
                                            />
                                        </div>
                                        <div>
                                            <div className="flex items-center justify-between text-[9px] text-slate-400">
                                                <span>Bevel Orientation</span>
                                                <span className="font-mono tabular-nums text-emerald-200">
                                                    {Math.round(selectedAttachments.scanBodyRotationDeg)}°
                                                </span>
                                            </div>
                                            <input
                                                type="range"
                                                min={0}
                                                max={355}
                                                step={5}
                                                value={selectedAttachments.scanBodyRotationDeg}
                                                onChange={(e) => onUpdateSelectedImplant?.(selectedImplant.id, {
                                                    scanBodyRotationDeg: Number(e.target.value),
                                                })}
                                                className="mt-0.5 h-1.5 w-full cursor-pointer accent-emerald-300"
                                            />
                                        </div>
                                    </div>
                                )}
                            </div>

                            {/* Virtual Crown */}
                            <div className="rounded-md border border-slate-800 bg-slate-900/80 p-1.5">
                                <div className="flex items-center justify-between">
                                    <span className="text-[10px] font-semibold text-slate-200">Virtual Crown</span>
                                    <button
                                        type="button"
                                        aria-pressed={selectedAttachments.crownEnabled}
                                        onClick={() => onUpdateSelectedImplant?.(selectedImplant.id, {
                                            crownEnabled: !selectedAttachments.crownEnabled,
                                        })}
                                        className={`rounded px-2 py-0.5 text-[9px] font-mono font-semibold uppercase transition ${
                                            selectedAttachments.crownEnabled
                                                ? 'bg-cyan-400/20 text-cyan-200 border border-cyan-400/50'
                                                : 'bg-slate-800 text-slate-400 border border-slate-700 hover:text-white'
                                        }`}
                                    >
                                        {selectedAttachments.crownEnabled ? 'ON' : 'OFF'}
                                    </button>
                                </div>
                                {selectedAttachments.crownEnabled && (
                                    <div className="mt-1.5 grid grid-cols-2 gap-1">
                                        {CROWN_TYPE_CATALOG.map((item) => (
                                            <button
                                                key={item.id}
                                                type="button"
                                                onClick={() => onUpdateSelectedImplant?.(selectedImplant.id, {
                                                    crownType: item.id,
                                                    crownHeightMm: item.heightMm,
                                                    crownWidthMm: item.widthMm,
                                                })}
                                                className={`rounded border px-1.5 py-0.5 text-[10px] transition ${
                                                    selectedAttachments.crownType === item.id
                                                        ? 'border-cyan-400/70 bg-cyan-400/20 text-cyan-100 font-semibold'
                                                        : 'border-slate-700 bg-slate-950/70 text-slate-400 hover:text-white'
                                                }`}
                                            >
                                                {item.label}
                                            </button>
                                        ))}
                                    </div>
                                )}
                            </div>

                            {/* Surgical Guide Sleeve */}
                            <div className="rounded-md border border-slate-800 bg-slate-900/80 p-1.5">
                                <div className="flex items-center justify-between">
                                    <span className="text-[10px] font-semibold text-slate-200">Guide Sleeve</span>
                                    <button
                                        type="button"
                                        aria-pressed={selectedAttachments.sleeveEnabled}
                                        onClick={() => onUpdateSelectedImplant?.(selectedImplant.id, {
                                            sleeveEnabled: !selectedAttachments.sleeveEnabled,
                                        })}
                                        className={`rounded px-2 py-0.5 text-[9px] font-mono font-semibold uppercase transition ${
                                            selectedAttachments.sleeveEnabled
                                                ? 'bg-slate-300/20 text-slate-100 border border-slate-400/60'
                                                : 'bg-slate-800 text-slate-400 border border-slate-700 hover:text-white'
                                        }`}
                                    >
                                        {selectedAttachments.sleeveEnabled ? 'ON' : 'OFF'}
                                    </button>
                                </div>
                                {selectedAttachments.sleeveEnabled && (
                                    <div className="mt-1.5">
                                        <div className="flex items-center justify-between text-[9px] text-slate-400">
                                            <span>Offset</span>
                                            <span className="font-mono tabular-nums text-slate-200">
                                                {selectedAttachments.sleeveOffsetMm.toFixed(1)} mm • Ø{selectedAttachments.sleeveInnerDiameterMm.toFixed(1)}/{selectedAttachments.sleeveOuterDiameterMm.toFixed(1)}
                                            </span>
                                        </div>
                                        <input
                                            type="range"
                                            min={SLEEVE_OFFSET_RANGE_MM.min}
                                            max={SLEEVE_OFFSET_RANGE_MM.max}
                                            step={0.5}
                                            value={selectedAttachments.sleeveOffsetMm}
                                            onChange={(e) => onUpdateSelectedImplant?.(selectedImplant.id, {
                                                sleeveOffsetMm: Number(e.target.value),
                                            })}
                                            className="mt-0.5 h-1.5 w-full cursor-pointer accent-slate-300"
                                        />
                                    </div>
                                )}
                            </div>
                        </div>
                    )}

                    {/* Clinical Clearance Readout */}
                    <div className="space-y-1 border-t border-white/10 pt-2 text-[10px]">
                        <div className="flex items-center justify-between">
                            <span className="text-slate-400">Inter-implant</span>
                            {selectedClearance?.minInterImplantClearanceMm != null ? (
                                <span className={`font-mono font-semibold tabular-nums ${selectedClearance.hasInterImplantWarning ? 'text-rose-300' : 'text-emerald-300'
                                    }`}>
                                    {selectedClearance.minInterImplantClearanceMm.toFixed(2)} mm
                                    {selectedClearance.hasInterImplantWarning ? ` (<${INTER_IMPLANT_WARNING_MM}mm)` : ''}
                                </span>
                            ) : (
                                <span className="font-mono text-slate-500">Single implant</span>
                            )}
                        </div>
                        <div className="flex items-center justify-between">
                            <span className="text-slate-400">Nerve canal</span>
                            {selectedClearance?.minNerveClearanceMm != null ? (
                                <span className={`rounded px-1.5 py-0.5 font-mono font-semibold tabular-nums ${selectedClearance.hasNerveWarning
                                        ? 'border border-rose-500/60 bg-rose-500/20 text-rose-200'
                                        : 'border border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                                    }`}>
                                    {selectedClearance.hasNerveWarning
                                        ? `⚠ IAN < ${NERVE_CLEARANCE_WARNING_MM.toFixed(1)} mm (${selectedClearance.minNerveClearanceMm.toFixed(1)} mm)`
                                        : `IAN: ${selectedClearance.minNerveClearanceMm.toFixed(1)} mm`}
                                </span>
                            ) : (
                                <span className="text-slate-500">
                                    {hasNerveOverlay ? 'No canal points' : 'Trace IAN Left / Right'}
                                </span>
                            )}
                        </div>
                        <div className="flex items-center justify-between">
                            <span className="text-slate-400">Volume FOV</span>
                            <span className={`font-mono font-semibold ${selectedClearance?.outOfBounds ? 'text-amber-300' : 'text-emerald-300'
                                }`}>
                                {selectedClearance?.outOfBounds ? 'Near boundary' : 'Inside FOV'}
                            </span>
                        </div>
                    </div>
                </div>
            )}

            {hasNerveWarnings && (
                <div className="mt-2 rounded-lg bg-rose-500/20 border border-rose-500/40 px-2 py-1.5 flex items-start gap-2">
                    <AppIcon name="AlertTriangle" size={12} className="text-rose-400 mt-0.5 shrink-0" />
                    <span className="text-[10px] text-rose-200 font-medium leading-tight">
                        Implant within {NERVE_CLEARANCE_WARNING_MM} mm of mandibular canal.
                    </span>
                </div>
            )}

            {hasCollisions && (
                <div className="mt-2 rounded-lg bg-rose-500/20 border border-rose-500/40 px-2 py-1.5 flex items-start gap-2">
                    <AppIcon name="AlertTriangle" size={12} className="text-rose-400 mt-0.5 shrink-0" />
                    <span className="text-[10px] text-rose-200 font-medium leading-tight">
                        Inter-implant clearance below {INTER_IMPLANT_WARNING_MM} mm safe threshold.
                    </span>
                </div>
            )}

            {hasBoundaryWarnings && (
                <div className="mt-2 rounded-lg bg-amber-500/20 border border-amber-500/40 px-2 py-1.5 flex items-start gap-2">
                    <AppIcon name="AlertTriangle" size={12} className="text-amber-300 mt-0.5 shrink-0" />
                    <span className="text-[10px] text-amber-100 font-medium leading-tight">
                        Safety zone reaches the volume boundary.
                    </span>
                </div>
            )}

            {placementCount > 0 && (
                <button
                    type="button"
                    onClick={onClear}
                    className="mt-2 w-full rounded-lg border border-slate-800 bg-slate-900 px-3 py-1.5 text-[10px] font-semibold uppercase tracking-wide text-slate-400 transition hover:bg-slate-800 hover:text-white"
                >
                    Clear Implants
                </button>
            )}
            </div>
        </div>
    );
};

export default React.memo(ImplantPlanner);
