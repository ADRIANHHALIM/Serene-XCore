import React, { useEffect, useMemo, useState } from 'react';
import AppIcon from '../../../../components/AppIcon';
import {
    MIN_ROI_SPAN,
    ROI_PRESETS,
    computeDefaultSinusAirThreshold,
    computeSinusAirVolumeInRoi,
    normToNativeScalar,
    roiToWorldBounds,
    sanitizeNormalizedRoi,
} from '../utils/roiAnalysisMath.mjs';

const AXIS_ROWS = [
    { minKey: 'xMin', maxKey: 'xMax', label: 'Left–Right (X)' },
    { minKey: 'yMin', maxKey: 'yMax', label: 'Ant–Post (Y)' },
    { minKey: 'zMin', maxKey: 'zMax', label: 'Inf–Sup (Z)' },
];

export const RoiAxisSliders = ({ roi, onChange, accentClass = 'accent-sky-400' }) => {
    const safe = useMemo(() => sanitizeNormalizedRoi(roi), [roi]);

    const updateBound = (minKey, maxKey, which, rawPercent) => {
        const value = Math.max(0, Math.min(1, Number(rawPercent) / 100));
        const next = { ...safe };
        if (which === 'min') {
            next[minKey] = Math.min(value, safe[maxKey] - MIN_ROI_SPAN);
        } else {
            next[maxKey] = Math.max(value, safe[minKey] + MIN_ROI_SPAN);
        }
        onChange?.(sanitizeNormalizedRoi(next));
    };

    return (
        <div className="space-y-1.5">
            {AXIS_ROWS.map(({ minKey, maxKey, label }) => {
                const loPct = Math.round(safe[minKey] * 100);
                const hiPct = Math.round(safe[maxKey] * 100);
                return (
                    <div key={minKey} className="rounded-lg bg-slate-900/70 px-2 py-1.5">
                        <div className="mb-1 flex items-center justify-between text-[10px]">
                            <span className="text-slate-400">{label}</span>
                            <span className="font-mono text-slate-200 tabular-nums">{loPct}%–{hiPct}%</span>
                        </div>
                        <div className="grid grid-cols-2 gap-1.5">
                            <input
                                type="range"
                                min={0}
                                max={95}
                                step={1}
                                value={loPct}
                                aria-label={`${label} min`}
                                onChange={(e) => updateBound(minKey, maxKey, 'min', e.target.value)}
                                className={`h-1.5 w-full cursor-pointer ${accentClass}`}
                            />
                            <input
                                type="range"
                                min={5}
                                max={100}
                                step={1}
                                value={hiPct}
                                aria-label={`${label} max`}
                                onChange={(e) => updateBound(minKey, maxKey, 'max', e.target.value)}
                                className={`h-1.5 w-full cursor-pointer ${accentClass}`}
                            />
                        </div>
                    </div>
                );
            })}
        </div>
    );
};

const SINUS_PRESET_LIST = [
    ROI_PRESETS.full_maxilla,
    ROI_PRESETS.right_sinus,
    ROI_PRESETS.left_sinus,
    ROI_PRESETS.full_volume,
];

const SinusVolumePanel = ({
    imageData,
    visible,
    scalarStats = null,
    roi = ROI_PRESETS.full_maxilla.roi,
    onRoiChange,
}) => {
    const safeRoi = useMemo(() => sanitizeNormalizedRoi(roi), [roi]);
    const calibration = useMemo(
        () => computeDefaultSinusAirThreshold(scalarStats, imageData?.getPointData?.()?.getScalars?.()?.getRange?.() || [0, 1]),
        [imageData, scalarStats],
    );

    const [airThresholdNorm, setAirThresholdNorm] = useState(calibration.thresholdNorm);
    const [result, setResult] = useState(null);
    const [loading, setLoading] = useState(false);

    useEffect(() => {
        setAirThresholdNorm(calibration.thresholdNorm);
    }, [calibration.thresholdNorm, calibration.calibrationMode]);

    const worldInfo = useMemo(() => {
        if (!imageData) return null;
        return roiToWorldBounds(
            safeRoi,
            imageData.getDimensions(),
            imageData.getSpacing(),
            imageData.getOrigin(),
        );
    }, [imageData, safeRoi]);

    useEffect(() => {
        if (!visible || !imageData) return undefined;

        setLoading(true);
        const timer = setTimeout(() => {
            try {
                const scalars = imageData.getPointData().getScalars();
                const values = scalars.getData();
                const dims = imageData.getDimensions();
                const spacing = imageData.getSpacing();
                const origin = imageData.getOrigin();
                const computed = computeSinusAirVolumeInRoi({
                    values,
                    dims,
                    spacing,
                    origin,
                    roi: safeRoi,
                    airThresholdNorm,
                    minAirFloorNorm: calibration.minAirFloorNorm,
                });
                setResult(computed);
            } catch (err) {
                console.warn('[SinusVolumePanel] Computation failed:', err);
                setResult(null);
            } finally {
                setLoading(false);
            }
        }, 25);

        return () => clearTimeout(timer);
    }, [airThresholdNorm, calibration.minAirFloorNorm, imageData, safeRoi, visible]);

    if (!visible) return null;

    const currentThresholdNative = Math.round(normToNativeScalar(airThresholdNorm, scalarStats));
    const isBilateralMaxilla = safeRoi.xMax - safeRoi.xMin >= 0.6 && safeRoi.zMin >= 0.35;

    return (
        <div className="bg-black/80 backdrop-blur-md rounded-xl p-3 border border-white/10 shadow-2xl max-h-[68vh] overflow-y-auto">
            <div className="mb-2.5 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                    <AppIcon name="Wind" size={14} className="text-sky-400" />
                    <span className="text-xs font-semibold text-white uppercase tracking-wider">Sinus Air Volume</span>
                </div>
                <span className={`rounded px-1.5 py-0.5 font-mono text-[9px] font-semibold uppercase ${
                    calibration.calibrationMode === 'true_hu'
                        ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                        : 'bg-amber-500/15 text-amber-200 border border-amber-500/30'
                }`}>
                    {calibration.calibrationMode === 'true_hu' ? 'CT HU' : 'CBCT Rel'}
                </span>
            </div>

            {loading ? (
                <div className="flex items-center gap-2 text-xs text-slate-400 py-2">
                    <AppIcon name="Loader2" size={12} className="animate-spin text-sky-400" />
                    Computing ROI...
                </div>
            ) : result !== null ? (
                <div className="mb-2.5 rounded-lg border border-sky-500/20 bg-slate-950/80 p-2.5">
                    <div className="flex items-baseline justify-between">
                        <div className="flex items-baseline gap-1.5">
                            <span className="text-2xl font-mono font-bold text-sky-300 tabular-nums">
                                {result.airVolumeMl.toFixed(1)}
                            </span>
                            <span className="text-xs text-slate-400">mL</span>
                        </div>
                        <span className="font-mono text-[10px] text-slate-400 tabular-nums">
                            {result.airFractionPct.toFixed(1)}% of ROI
                        </span>
                    </div>
                    {worldInfo && (
                        <div className="mt-1 flex items-center justify-between text-[10px] font-mono text-slate-500 tabular-nums">
                            <span>ROI {worldInfo.dimensionsMm.join('×')} mm</span>
                            <span>{worldInfo.volumeMl.toFixed(1)} mL box</span>
                        </div>
                    )}
                </div>
            ) : (
                <p className="mb-2 text-xs text-slate-500">Unavailable</p>
            )}

            {/* Quick Anatomical ROI Presets */}
            <div className="mb-2 grid grid-cols-2 gap-1">
                {SINUS_PRESET_LIST.map((preset) => (
                    <button
                        key={preset.id}
                        type="button"
                        onClick={() => onRoiChange?.(preset.roi)}
                        className="rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-[10px] font-medium text-slate-200 transition hover:border-sky-400/60 hover:bg-slate-800"
                    >
                        {preset.label}
                    </button>
                ))}
            </div>

            {/* 3-Axis Interactive ROI Box */}
            <RoiAxisSliders roi={safeRoi} onChange={onRoiChange} accentClass="accent-sky-400" />

            {/* Air Cutoff Threshold */}
            <div className="mt-2.5 rounded-lg bg-slate-900/70 px-2 py-1.5">
                <div className="mb-1 flex items-center justify-between text-[10px]">
                    <span className="text-slate-400">Air Cutoff</span>
                    <div className="flex items-center gap-1.5">
                        <span className="font-mono text-sky-300 tabular-nums">
                            {currentThresholdNative} {calibration.unitLabel}
                        </span>
                        <button
                            type="button"
                            onClick={() => setAirThresholdNorm(calibration.thresholdNorm)}
                            className="rounded bg-slate-800 px-1.5 py-0.5 text-[9px] font-semibold text-slate-300 hover:bg-slate-700"
                        >
                            Auto
                        </button>
                    </div>
                </div>
                <input
                    type="range"
                    min={calibration.minNorm}
                    max={calibration.maxNorm}
                    step={0.002}
                    value={Math.max(calibration.minNorm, Math.min(calibration.maxNorm, airThresholdNorm))}
                    onChange={(e) => setAirThresholdNorm(Number(e.target.value))}
                    className="h-1.5 w-full cursor-pointer accent-sky-400"
                />
            </div>

            {result !== null && isBilateralMaxilla && result.airVolumeMl < 8 && (
                <div className="mt-2 flex items-center gap-1.5 text-[10px] text-amber-300 bg-amber-500/10 rounded-lg px-2 py-1.5 border border-amber-500/20">
                    <AppIcon name="AlertTriangle" size={11} className="shrink-0" />
                    Low maxillary air volume — check for mucosal thickening
                </div>
            )}
        </div>
    );
};

export default SinusVolumePanel;
