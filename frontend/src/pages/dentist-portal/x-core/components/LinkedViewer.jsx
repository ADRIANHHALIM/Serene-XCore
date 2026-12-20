import React, { useCallback, useEffect, useRef, useState } from 'react';

import AppIcon from '../../../../components/AppIcon';
import VolumeViewer3D from './VolumeViewer3D';
import SliceViewerMini from './SliceViewerMini';
import { clampVolumeIndexPoint, computeCenteredSliceIndices } from '../utils/sliceSyncMath';
import { createRafCoalescer, VIEWER_WL_LIMITS } from '../utils/viewerControls.mjs';

const LinkedViewer = ({
    study,
    onBack,
    onExit,
    onSwitchSeries,
    initialCrosshairWorld = null,
    isFullscreen = false,
    comparisonPaneId = null,
}) => {
    const [sharedImageData, setSharedImageData] = useState(null);
    const [crosshairWorld, setCrosshairWorld] = useState(initialCrosshairWorld);
    const [implantOverlayState, setImplantOverlayState] = useState({
        implants: [],
        selectedImplantId: null,
        clearancesById: {},
        safetyZonesVisible: false,
    });
    const [mprWindowLevel, setMprWindowLevel] = useState({
        center: VIEWER_WL_LIMITS.defaultCenterMpr,
        width: VIEWER_WL_LIMITS.defaultWidthMpr,
    });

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
            const point = detail.worldPoint;
            if (Array.isArray(point) && point.length === 3 && point.every(Number.isFinite)) {
                setCrosshairWorld(point);
            }
        };
        window.addEventListener('xcore:mpr_crosshair_sync', handleCrosshairSync);
        return () => window.removeEventListener('xcore:mpr_crosshair_sync', handleCrosshairSync);
    }, [studyKey]);

    const handleCrosshairChange = useCallback((point) => {
        if (!Array.isArray(point) || point.length < 3 || !point.slice(0, 3).every(Number.isFinite)) return;
        let normalizedPoint = point.slice(0, 3);
        if (sharedImageData) {
            const clampedIdx = clampVolumeIndexPoint(
                sharedImageData.worldToIndex(normalizedPoint),
                sharedImageData.getDimensions()
            );
            if (clampedIdx) {
                const clampedWorld = sharedImageData.indexToWorld(clampedIdx);
                if (Array.isArray(clampedWorld) && clampedWorld.length >= 3) {
                    normalizedPoint = clampedWorld.slice(0, 3);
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
                <div className="rounded-full border border-cyan-500/30 bg-cyan-500/10 px-3 py-1 text-xs font-semibold text-cyan-200">
                    Drag MPR crosshairs • Shift+Scroll ±5 • Right-drag W/L
                </div>
            </div>

            <div className="grid min-h-0 flex-1 grid-cols-[2fr_1fr] gap-1 p-1">
                <div className="min-h-0">
                    <VolumeViewer3D
                        study={study}
                        onBack={undefined}
                        onSwitchSeries={onSwitchSeries}
                        onVolumeLoaded={setSharedImageData}
                        onSurfaceClick={handleCrosshairChange}
                        onImplantStateChange={handleImplantStateChange}
                        linkedMode
                    />
                </div>
                <div className="grid min-h-0 grid-rows-3 gap-1">
                    <SliceViewerMini
                        axis="axial"
                        imageData={sharedImageData}
                        crosshairWorld={crosshairWorld}
                        onCrosshairChange={handleCrosshairChange}
                        windowLevel={mprWindowLevel}
                        onWindowLevelChange={setMprWindowLevel}
                        implants={implantOverlayState.implants}
                        selectedImplantId={implantOverlayState.selectedImplantId}
                        clearancesById={implantOverlayState.clearancesById}
                        safetyZonesVisible={implantOverlayState.safetyZonesVisible}
                    />
                    <SliceViewerMini
                        axis="coronal"
                        imageData={sharedImageData}
                        crosshairWorld={crosshairWorld}
                        onCrosshairChange={handleCrosshairChange}
                        windowLevel={mprWindowLevel}
                        onWindowLevelChange={setMprWindowLevel}
                        implants={implantOverlayState.implants}
                        selectedImplantId={implantOverlayState.selectedImplantId}
                        clearancesById={implantOverlayState.clearancesById}
                        safetyZonesVisible={implantOverlayState.safetyZonesVisible}
                    />
                    <SliceViewerMini
                        axis="sagittal"
                        imageData={sharedImageData}
                        crosshairWorld={crosshairWorld}
                        onCrosshairChange={handleCrosshairChange}
                        windowLevel={mprWindowLevel}
                        onWindowLevelChange={setMprWindowLevel}
                        implants={implantOverlayState.implants}
                        selectedImplantId={implantOverlayState.selectedImplantId}
                        clearancesById={implantOverlayState.clearancesById}
                        safetyZonesVisible={implantOverlayState.safetyZonesVisible}
                    />
                </div>
            </div>
        </div>
    );
};

export default LinkedViewer;
