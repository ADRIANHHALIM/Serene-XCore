import { canMutatePlanningState } from '../utils/planningPermissions.mjs';
import React, { useCallback, useEffect, useRef, useState } from 'react';

import AppIcon from '../../../../components/AppIcon';
import VolumeViewer3D from './VolumeViewer3D';
import SliceViewerMini from './SliceViewerMini';
import ImplantAlignedMprView from './ImplantAlignedMprView';
import { WorkstationSubmitButton } from './SubmitToDpjpModal';
import { clampVolumeIndexPoint, computeCenteredSliceIndices, toVec3Array } from '../utils/sliceSyncMath';
import { createRafCoalescer, VIEWER_WL_LIMITS } from '../utils/viewerControls.mjs';

const LinkedViewer = ({
    study,
    onBack,
    onExit,
    onSwitchSeries,
    initialCrosshairWorld = null,
    isFullscreen = false,
    comparisonPaneId = null,
    onSubmitToDpjp = null,
    dpjpSubmission = null,
}) => {
    const planningRef = useRef(null);
    const [sharedImageData, setSharedImageData] = useState(null);
    const [mprResliceMode, setMprResliceMode] = useState('standard');
    const mutateImplant = useCallback((action, id, value) => {
        if (!study?.readOnly) planningRef.current?.mutate(sharedImageData, action, id, value);
    }, [sharedImageData, study?.readOnly]);
    const [crosshairWorld, setCrosshairWorld] = useState(initialCrosshairWorld);
    const [implantOverlayState, setImplantOverlayState] = useState({
        implants: [],
        selectedImplantId: null,
        clearancesById: {},
        safetyZonesVisible: false,
        nerveCanals: [],
        activeNerveCanalId: 'ian_left',
        nerveTraceCanalId: null,
    });
    const [mprWindowLevel, setMprWindowLevel] = useState({
        center: VIEWER_WL_LIMITS.defaultCenterMpr,
        width: VIEWER_WL_LIMITS.defaultWidthMpr,
    });

    const readOnly = !canMutatePlanningState(study ?? {});
    const studyKey = study?.folderName || study?.id || '';
    const title = study?.patientName || study?.originalName || study?.folderName || 'Linked Study';

    useEffect(() => {
        setCrosshairWorld(initialCrosshairWorld || null);
        setMprWindowLevel({
            center: VIEWER_WL_LIMITS.defaultCenterMpr,
            width: VIEWER_WL_LIMITS.defaultWidthMpr,
        });
    }, [studyKey, initialCrosshairWorld]);

    useEffect(() => {
        if (sharedImageData && !crosshairWorld) {
            const dims = sharedImageData.getDimensions();
            const centered = computeCenteredSliceIndices(dims);
            const centerWorld = sharedImageData.indexToWorld([
                centered.sagittal,
                centered.coronal,
                centered.axial,
            ]);
            setCrosshairWorld(centerWorld);
        }
    }, [sharedImageData, crosshairWorld]);

    useEffect(() => {
        const handleCrosshairSync = (event) => {
            const detail = event?.detail || {};
            if (detail.studyKey && studyKey && detail.studyKey !== studyKey) return;
            const point = toVec3Array(detail.worldPoint);
            if (point) {
                setCrosshairWorld(point);
            }
        };
        window.addEventListener('xcore:mpr_crosshair_sync', handleCrosshairSync);
        return () => window.removeEventListener('xcore:mpr_crosshair_sync', handleCrosshairSync);
    }, [studyKey]);

    const handleCrosshairChange = useCallback((point) => {
        let normalizedPoint = toVec3Array(point);
        if (!normalizedPoint) return;
        if (sharedImageData) {
            const clampedIdx = clampVolumeIndexPoint(
                sharedImageData.worldToIndex(normalizedPoint),
                sharedImageData.getDimensions()
            );
            if (clampedIdx) {
                const clampedWorld = toVec3Array(sharedImageData.indexToWorld(clampedIdx));
                if (clampedWorld) {
                    normalizedPoint = clampedWorld;
                }
            }
        }
        setCrosshairWorld(normalizedPoint);
        window.dispatchEvent(new CustomEvent('xcore:mpr_crosshair_sync', {
            detail: {
                worldPoint: normalizedPoint,
                studyKey,
            },
        }));
    }, [sharedImageData, studyKey]);

    const implantStateCoalescerRef = useRef(null);
    useEffect(() => {
        implantStateCoalescerRef.current = createRafCoalescer((nextState) => {
            if (nextState) setImplantOverlayState(nextState);
        });
        return () => {
            implantStateCoalescerRef.current?.cancel?.();
            implantStateCoalescerRef.current = null;
        };
    }, []);

    const handleImplantStateChange = useCallback((nextState) => {
        if (implantStateCoalescerRef.current) {
            implantStateCoalescerRef.current.schedule(nextState);
        } else {
            setImplantOverlayState(nextState);
        }
    }, []);

    const dispatchNerveCanalsMutation = useCallback((updater, { finishTracing = false } = {}) => {
        if (readOnly) return;
        setImplantOverlayState((prev) => {
            const currentCanals = Array.isArray(prev.nerveCanals) ? prev.nerveCanals : [];
            const nextCanals = typeof updater === 'function' ? updater(currentCanals) : currentCanals;
            if (typeof window !== 'undefined') {
                window.dispatchEvent(new CustomEvent('xcore:nerve_canals_mutated', {
                    detail: {
                        studyKey,
                        seriesUid: study?.selectedSeriesUid || '',
                        source: 'mpr_linked',
                        nerveCanals: nextCanals,
                        finishTracing,
                    },
                }));
            }
            return {
                ...prev,
                nerveCanals: nextCanals,
                nerveTraceCanalId: finishTracing ? null : prev.nerveTraceCanalId,
            };
        });
    }, [readOnly, study?.selectedSeriesUid, studyKey]);

    const handleAppendNervePoint = useCallback((canalId, worldPt) => {
        if (!canalId || !Array.isArray(worldPt) || worldPt.length < 3) return;
        const cleanPt = worldPt.slice(0, 3).map((v) => Number(Number(v).toFixed(3)));
        dispatchNerveCanalsMutation((canals) => canals.map((c) => (
            c.id === canalId ? { ...c, visible: true, points: [...(c.points || []), cleanPt] } : c
        )));
    }, [dispatchNerveCanalsMutation]);

    const handleMoveNerveControlPoint = useCallback((canalId, pointIndex, worldPt) => {
        if (!canalId || !Number.isInteger(pointIndex) || !Array.isArray(worldPt)) return;
        const cleanPt = worldPt.slice(0, 3).map((v) => Number(Number(v).toFixed(3)));
        dispatchNerveCanalsMutation((canals) => canals.map((c) => {
            if (c.id !== canalId || !Array.isArray(c.points) || pointIndex < 0 || pointIndex >= c.points.length) return c;
            const nextPts = [...c.points];
            nextPts[pointIndex] = cleanPt;
            return { ...c, points: nextPts };
        }));
    }, [dispatchNerveCanalsMutation]);

    const handleFinishTraceNerveCanal = useCallback(() => {
        dispatchNerveCanalsMutation((canals) => canals, { finishTracing: true });
    }, [dispatchNerveCanalsMutation]);

    const isComparison = comparisonPaneId !== null;
    const containerClasses = `linked-viewer-container flex h-full flex-col overflow-hidden bg-slate-950 text-slate-100 outline-none ${
        isComparison
            ? 'rounded-none border-none shadow-none'
            : 'rounded-3xl border border-slate-800 shadow-2xl'
    }`;

    return (
        <div className={containerClasses}>
            <div className="flex items-center justify-between border-b border-slate-800 bg-slate-900/95 px-4 py-3">
                <div className="flex items-center gap-3">
                    <button
                        onClick={onExit || onBack}
                        className="rounded-lg bg-slate-800 p-2 text-white transition hover:bg-slate-700"
                    >
                        <AppIcon name="ArrowLeft" size={18} />
                    </button>
                    <div>
                        <h2 className="text-sm font-semibold text-white">Linked 3D + MPR</h2>
                        <p className="text-xs text-slate-400">{title}</p>
                    </div>
                </div>
                <div className="flex items-center gap-2.5">
                    <WorkstationSubmitButton
                        submission={dpjpSubmission}
                        onClick={onSubmitToDpjp}
                    />
                    <div className="rounded-full border border-cyan-500/30 bg-cyan-500/10 px-3 py-1 text-xs font-semibold text-cyan-200">
                        Drag MPR crosshairs • Shift+Scroll ±5 • Right-drag W/L
                    </div>
                </div>
            </div>

            <div className="grid min-h-0 flex-1 grid-cols-[2fr_1fr] gap-1 p-1">
                <div className="min-h-0">
                    <VolumeViewer3D
                        planningRef={planningRef}
                        study={study}
                        onBack={undefined}
                        onSwitchSeries={onSwitchSeries}
                        onVolumeLoaded={setSharedImageData}
                        onSurfaceClick={handleCrosshairChange}
                        onImplantStateChange={handleImplantStateChange}
                        linkedMode
                    />
                </div>
                {mprResliceMode === 'implant_aligned' ? (
                    <ImplantAlignedMprView
                        imageData={sharedImageData}
                        implant={
                            implantOverlayState.implants.find((i) => i.id === implantOverlayState.selectedImplantId)
                            || implantOverlayState.implants[0]
                            || null
                        }
                    />
                ) : (
                <div className="grid min-h-0 grid-rows-3 gap-1">
                    <SliceViewerMini
                        axis="axial"
                        imageData={sharedImageData}
                        crosshairWorld={crosshairWorld}
                        onCrosshairChange={handleCrosshairChange}
                        windowLevel={mprWindowLevel}
                        onWindowLevelChange={setMprWindowLevel}
                        onImplantMutation={readOnly ? null : mutateImplant}
                        implantPlaceMode={implantOverlayState.implantPlaceMode}
                        implants={implantOverlayState.implants}
                        selectedImplantId={implantOverlayState.selectedImplantId}
                        clearancesById={implantOverlayState.clearancesById}
                        safetyZonesVisible={implantOverlayState.safetyZonesVisible}
                        nerveCanals={implantOverlayState.nerveCanals}
                        nerveTraceCanalId={implantOverlayState.nerveTraceCanalId}
                        onAppendNervePoint={readOnly ? null : handleAppendNervePoint}
                        onMoveNerveControlPoint={readOnly ? null : handleMoveNerveControlPoint}
                        onFinishTraceNerveCanal={readOnly ? null : handleFinishTraceNerveCanal}
                    />
                    <SliceViewerMini
                        axis="coronal"
                        imageData={sharedImageData}
                        crosshairWorld={crosshairWorld}
                        onCrosshairChange={handleCrosshairChange}
                        windowLevel={mprWindowLevel}
                        onWindowLevelChange={setMprWindowLevel}
                        onImplantMutation={readOnly ? null : mutateImplant}
                        implantPlaceMode={implantOverlayState.implantPlaceMode}
                        implants={implantOverlayState.implants}
                        selectedImplantId={implantOverlayState.selectedImplantId}
                        clearancesById={implantOverlayState.clearancesById}
                        safetyZonesVisible={implantOverlayState.safetyZonesVisible}
                        nerveCanals={implantOverlayState.nerveCanals}
                        nerveTraceCanalId={implantOverlayState.nerveTraceCanalId}
                        onAppendNervePoint={readOnly ? null : handleAppendNervePoint}
                        onMoveNerveControlPoint={readOnly ? null : handleMoveNerveControlPoint}
                        onFinishTraceNerveCanal={readOnly ? null : handleFinishTraceNerveCanal}
                    />
                    <SliceViewerMini
                        axis="sagittal"
                        imageData={sharedImageData}
                        crosshairWorld={crosshairWorld}
                        onCrosshairChange={handleCrosshairChange}
                        windowLevel={mprWindowLevel}
                        onWindowLevelChange={setMprWindowLevel}
                        onImplantMutation={readOnly ? null : mutateImplant}
                        implantPlaceMode={implantOverlayState.implantPlaceMode}
                        implants={implantOverlayState.implants}
                        selectedImplantId={implantOverlayState.selectedImplantId}
                        clearancesById={implantOverlayState.clearancesById}
                        safetyZonesVisible={implantOverlayState.safetyZonesVisible}
                        nerveCanals={implantOverlayState.nerveCanals}
                        nerveTraceCanalId={implantOverlayState.nerveTraceCanalId}
                        onAppendNervePoint={readOnly ? null : handleAppendNervePoint}
                        onMoveNerveControlPoint={readOnly ? null : handleMoveNerveControlPoint}
                        onFinishTraceNerveCanal={readOnly ? null : handleFinishTraceNerveCanal}
                    />
                </div>
                )}
            </div>
        </div>
    );
};

export default LinkedViewer;
