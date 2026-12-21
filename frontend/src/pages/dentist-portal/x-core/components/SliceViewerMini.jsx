import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import vtkGenericRenderWindow from '@kitware/vtk.js/Rendering/Misc/GenericRenderWindow';
import vtkInteractorStyleImage from '@kitware/vtk.js/Interaction/Style/InteractorStyleImage';
import vtkImageMapper from '@kitware/vtk.js/Rendering/Core/ImageMapper';
import vtkImageSlice from '@kitware/vtk.js/Rendering/Core/ImageSlice';
import vtkColorTransferFunction from '@kitware/vtk.js/Rendering/Core/ColorTransferFunction';
import vtkPiecewiseFunction from '@kitware/vtk.js/Common/DataModel/PiecewiseFunction';
import { SlicingMode } from '@kitware/vtk.js/Rendering/Core/ImageMapper/Constants';
import { attachWebGLContextListeners, disposeVtkPipeline, safeVtkDelete } from '../utils/vtkDisposal.mjs';
import ImplantSliceOverlay from './ImplantSliceOverlay';
import { clampVolumeIndexPoint, computeCenteredSliceIndices, toVec3Array } from '../utils/sliceSyncMath';
import {
    clamp,
    computePhysicalScaleBar,
    computeWheelSliceStep,
    computeWindowLevelDelta,
    createRafCoalescer,
    VIEWER_WL_LIMITS,
    VIEWER_ZOOM_LIMITS,
} from '../utils/viewerControls.mjs';

const AXES = {
    axial: {
        slicingMode: SlicingMode.K,
        dimIndex: 2,
        camUp: [0, -1, 0],
        camDir: [0, 0, -1],
        color: '#22d3ee',
        label: 'Axial',
    },
    coronal: {
        slicingMode: SlicingMode.J,
        dimIndex: 1,
        camUp: [0, 0, 1],
        camDir: [0, -1, 0],
        color: '#c084fc',
        label: 'Coronal',
    },
    sagittal: {
        slicingMode: SlicingMode.I,
        dimIndex: 0,
        camUp: [0, 0, 1],
        camDir: [-1, 0, 0],
        color: '#34d399',
        label: 'Sagittal',
    },
};

const buildColorFunction = (center = VIEWER_WL_LIMITS.defaultCenterMpr, width = VIEWER_WL_LIMITS.defaultWidthMpr) => {
    const ctf = vtkColorTransferFunction.newInstance();
    const low = center - (width / 2);
    const high = center + (width / 2);
    ctf.addRGBPoint(low, 0.0, 0.0, 0.0);
    ctf.addRGBPoint(high, 1.0, 1.0, 1.0);
    return ctf;
};

const buildOpacityFunction = () => {
    const ofun = vtkPiecewiseFunction.newInstance();
    ofun.addPoint(0.0, 1.0);
    ofun.addPoint(1.0, 1.0);
    return ofun;
};

const SliceViewerMini = ({
    axis,
    imageData,
    crosshairWorld,
    onCrosshairChange,
    windowLevel = null,
    onWindowLevelChange = null,
    onImplantMutation = null,
    implantPlaceMode = false,
    implants = [],
    selectedImplantId = null,
    clearancesById = {},
    safetyZonesVisible = true,
    nerveCanals = [],
    nerveTraceCanalId = null,
    onAppendNervePoint = null,
    onMoveNerveControlPoint = null,
    onFinishTraceNerveCanal = null,
}) => {
    const wrapperRef = useRef(null);
    const containerRef = useRef(null);
    const ctxRef = useRef(null);
    const crosshairWorldRef = useRef(crosshairWorld);
    crosshairWorldRef.current = crosshairWorld;
    const onCrosshairChangeRef = useRef(onCrosshairChange);
    onCrosshairChangeRef.current = onCrosshairChange;
    const coalescerRef = useRef(null);
    const wlDragRef = useRef(null);
    const axisDef = AXES[axis] || AXES.axial;
    const [sliceIndex, setSliceIndex] = useState(0);
    const [dims, setDims] = useState([0, 0, 0]);
    const [cameraModifiedTick, setCameraModifiedTick] = useState(0);
    const [crosshairScreen, setCrosshairScreen] = useState(null);
    const [containerSize, setContainerSize] = useState({ width: 0, height: 0 });
    const [scaleBar, setScaleBar] = useState(null);
    const [contextLost, setContextLost] = useState(false);
    const [recoveryNonce, setRecoveryNonce] = useState(0);
    const [isPointerDown, setIsPointerDown] = useState(false);
    const [localWl, setLocalWl] = useState({
        center: VIEWER_WL_LIMITS.defaultCenterMpr,
        width: VIEWER_WL_LIMITS.defaultWidthMpr,
    });
    const [wlDragging, setWlDragging] = useState(false);

    const activeWl = windowLevel || localWl;
    const activeWlRef = useRef(activeWl);
    activeWlRef.current = activeWl;

    const maxSlice = useMemo(() => Math.max((dims[axisDef.dimIndex] || 1) - 1, 0), [axisDef.dimIndex, dims]);

    const updateScaleBar = useCallback((ctx) => {
        const height = containerRef.current?.clientHeight || 0;
        const parallelScale = ctx?.renderer?.getActiveCamera?.()?.getParallelScale?.();
        if (height <= 0 || !Number.isFinite(parallelScale) || parallelScale <= 0) {
            setScaleBar(null);
            return;
        }
        setScaleBar(computePhysicalScaleBar({
            mmPerScreenPx: (2 * parallelScale) / height,
            isCalibrated: true,
            minScreenPx: 28,
            maxScreenPx: 96,
        }));
    }, []);

    useEffect(() => {
        if (!imageData || !containerRef.current) return undefined;
        setContextLost(false);

        const nextDims = imageData.getDimensions();
        const spacing = imageData.getSpacing();
        const origin = imageData.getOrigin();
        const centered = computeCenteredSliceIndices(nextDims);
        const centeredSlice = centered[axis] ?? 0;
        setDims(nextDims);
        setSliceIndex(centeredSlice);

        const grw = vtkGenericRenderWindow.newInstance({ listenWindowResize: false });
        grw.setContainer(containerRef.current);
        grw.resize();

        const renderer = grw.getRenderer();
        const renderWindow = grw.getRenderWindow();
        const apiSpecificRenderWindow = grw.getApiSpecificRenderWindow?.() || null;
        const interactor = renderWindow.getInteractor();
        const interactorStyle = vtkInteractorStyleImage.newInstance();
        renderer.setBackground(0.03, 0.04, 0.07);
        interactor.setInteractorStyle(interactorStyle);

        const mapper = vtkImageMapper.newInstance();
        mapper.setInputData(imageData);
        mapper.setSlicingMode(axisDef.slicingMode);
        mapper.setSlice(centeredSlice);

        const ctfun = buildColorFunction(activeWlRef.current.center, activeWlRef.current.width);
        const ofun = buildOpacityFunction();
        const actor = vtkImageSlice.newInstance();
        actor.setMapper(mapper);
        actor.getProperty().setInterpolationTypeToLinear();
        actor.getProperty().setRGBTransferFunction(0, ctfun);
        actor.getProperty().setPiecewiseFunction(0, ofun);
        actor.getProperty().setUseLookupTableScalarRange(true);
        renderer.addActor(actor);

        const camera = renderer.getActiveCamera();
        const cx = origin[0] + (nextDims[0] * spacing[0]) / 2;
        const cy = origin[1] + (nextDims[1] * spacing[1]) / 2;
        const cz = origin[2] + (nextDims[2] * spacing[2]) / 2;
        const dist = Math.max(nextDims[0] * spacing[0], nextDims[1] * spacing[1], nextDims[2] * spacing[2]) * 2;
        camera.setParallelProjection(true);
        camera.setPosition(
            cx + axisDef.camDir[0] * dist,
            cy + axisDef.camDir[1] * dist,
            cz + axisDef.camDir[2] * dist
        );
        camera.setFocalPoint(cx, cy, cz);
        camera.setViewUp(...axisDef.camUp);
        renderer.resetCamera();
        camera.zoom(1.05);
        renderWindow.render();

        const glCanvas = apiSpecificRenderWindow?.getCanvas?.() || containerRef.current.querySelector?.('canvas') || null;
        const detachWebGLContextListeners = attachWebGLContextListeners(glCanvas, {
            onLost: () => setContextLost(true),
            onRestored: () => {
                setContextLost(false);
                setRecoveryNonce((nonce) => nonce + 1);
            },
        });

        const ctx = {
            grw,
            apiSpecificRenderWindow,
            renderer,
            renderWindow,
            interactor,
            interactorStyle,
            mapper,
            actor,
            ctfun,
            ofun,
            imageData,
            subscriptions: [],
            resizeObserver: null,
            detachWebGLContextListeners,
        };

        const subscription = camera.onModified(() => {
            setCameraModifiedTick((t) => t + 1);
            updateScaleBar(ctx);
        });
        ctx.subscriptions.push(subscription);

        const observer = new ResizeObserver((entries) => {
            const entry = entries[0];
            if (!entry) return;
            const width = Math.round(entry.contentRect.width);
            const height = Math.round(entry.contentRect.height);
            if (width > 0 && height > 0) {
                grw.resize();
                renderer.resetCamera();
                camera.zoom(1.05);
                setContainerSize({ width, height });
                updateScaleBar(ctx);
                renderWindow.render();
            }
        });
        observer.observe(containerRef.current);
        ctx.resizeObserver = observer;

        ctxRef.current = ctx;
        updateScaleBar(ctx);

        return () => {
            if (ctxRef.current === ctx) {
                ctxRef.current = null;
            }
            disposeVtkPipeline(ctx);
        };
    }, [axis, axisDef.camDir, axisDef.camUp, axisDef.dimIndex, axisDef.slicingMode, imageData, recoveryNonce, updateScaleBar]);

    useEffect(() => {
        const ctx = ctxRef.current;
        if (!ctx?.actor) return;
        const prop = ctx.actor.getProperty?.();
        if (!prop) return;
        const prevCtf = prop.getRGBTransferFunction?.(0);
        const nextCtf = buildColorFunction(activeWl.center, activeWl.width);
        prop.setRGBTransferFunction(0, nextCtf);
        ctx.ctfun = nextCtf;
        if (prevCtf && prevCtf !== nextCtf) safeVtkDelete(prevCtf);
        ctx.renderWindow.render();
    }, [activeWl.center, activeWl.width]);

    useEffect(() => {
        const ctx = ctxRef.current;
        if (!ctx || !crosshairWorld || !imageData) return;

        const clampedIdx = clampVolumeIndexPoint(imageData.worldToIndex(crosshairWorld), imageData.getDimensions());
        if (!clampedIdx) return;

        const nextSlice = clamp(Math.round(clampedIdx[axisDef.dimIndex]), 0, maxSlice);
        ctx.mapper.setSlice(nextSlice);
        ctx.renderWindow.render();
        setSliceIndex(nextSlice);

        try {
            const view = ctx.grw.getRenderWindow().getViews?.()?.[0] || ctx.grw.getInteractor?.()?.getView?.();
            if (view?.worldToDisplay && containerRef.current) {
                const display = view.worldToDisplay(crosshairWorld[0], crosshairWorld[1], crosshairWorld[2], ctx.renderer);
                const rect = containerRef.current.getBoundingClientRect();
                const viewSize = view.getSize?.() || [rect.width, rect.height];
                if (rect.width > 0 && rect.height > 0 && Number.isFinite(display?.[0]) && Number.isFinite(display?.[1])) {
                    setCrosshairScreen({
                        x: clamp((display[0] / Math.max(viewSize[0], 1)) * rect.width, 0, rect.width),
                        y: clamp(rect.height - ((display[1] / Math.max(viewSize[1], 1)) * rect.height), 0, rect.height),
                    });
                }
            }
        } catch (err) {
            console.warn('Failed to calculate crosshair screen position:', err);
        }
    }, [axisDef.dimIndex, crosshairWorld, imageData, maxSlice, cameraModifiedTick, containerSize]);

    const projectWorldToScreen = useCallback((worldPoint) => {
        const ctx = ctxRef.current;
        const container = containerRef.current;
        if (!ctx || !container || !Array.isArray(worldPoint) || worldPoint.length < 3) return null;
        try {
            const view = ctx.grw.getRenderWindow().getViews?.()?.[0] || ctx.grw.getInteractor?.()?.getView?.();
            if (!view?.worldToDisplay) return null;
            const display = view.worldToDisplay(worldPoint[0], worldPoint[1], worldPoint[2], ctx.renderer);
            const rect = container.getBoundingClientRect();
            const viewSize = view.getSize?.() || [rect.width, rect.height];
            if (rect.width <= 0 || rect.height <= 0 || !Number.isFinite(display?.[0]) || !Number.isFinite(display?.[1])) {
                return null;
            }
            return {
                x: (display[0] / Math.max(viewSize[0], 1)) * rect.width,
                y: rect.height - ((display[1] / Math.max(viewSize[1], 1)) * rect.height),
            };
        } catch (_) {
            return null;
        }
    }, []);

    const clientToSliceWorld = useCallback((clientX, clientY) => {
        const ctx = ctxRef.current;
        const container = containerRef.current;
        if (!ctx || !container || !imageData) return null;

        try {
            const rect = container.getBoundingClientRect();
            if (!rect.width || !rect.height) return null;
            const view = ctx.grw.getRenderWindow().getViews?.()?.[0] || ctx.grw.getInteractor?.()?.getView?.();
            if (!view?.displayToWorld || !view?.worldToDisplay) return null;

            const viewSize = view.getSize?.() || [rect.width, rect.height];
            const displayX = ((clientX - rect.left) / rect.width) * viewSize[0];
            const displayY = (1 - (clientY - rect.top) / rect.height) * viewSize[1];
            const camera = ctx.renderer.getActiveCamera();
            const focalPoint = camera.getFocalPoint();
            const displayFocal = view.worldToDisplay(focalPoint[0], focalPoint[1], focalPoint[2], ctx.renderer);
            const world = toVec3Array(view.displayToWorld(displayX, displayY, displayFocal[2], ctx.renderer));
            if (!world) return null;

            const volDims = imageData.getDimensions();
            const rawIdx = imageData.worldToIndex(world);
            const clamped = clampVolumeIndexPoint(rawIdx, volDims);
            if (!clamped) return null;

            const currentWorld = crosshairWorldRef.current;
            const currentIdx = currentWorld ? clampVolumeIndexPoint(imageData.worldToIndex(currentWorld), volDims) : null;
            clamped[axisDef.dimIndex] = currentIdx
                ? Math.round(currentIdx[axisDef.dimIndex])
                : sliceIndex;

            return toVec3Array(imageData.indexToWorld(clamped));
        } catch (_) {
            return null;
        }
    }, [axisDef.dimIndex, imageData, sliceIndex]);

    const applyClientCrosshair = useCallback(({ clientX, clientY }) => {
        if (!onCrosshairChangeRef.current) return;
        const correctedWorld = clientToSliceWorld(clientX, clientY);
        if (correctedWorld) {
            onCrosshairChangeRef.current(correctedWorld);
        }
    }, [clientToSliceWorld]);

    useEffect(() => {
        const coalescer = createRafCoalescer(applyClientCrosshair);
        coalescerRef.current = coalescer;
        return () => {
            coalescer.cancel();
            if (coalescerRef.current === coalescer) {
                coalescerRef.current = null;
            }
        };
    }, [applyClientCrosshair]);

    const handlePointerDown = (event) => {
        if (event.button === 2) {
            event.preventDefault();
            event.stopPropagation();
            wlDragRef.current = {
                startX: event.clientX,
                startY: event.clientY,
                startCenter: activeWlRef.current.center,
                startWidth: activeWlRef.current.width,
            };
            setWlDragging(true);
            event.currentTarget.setPointerCapture?.(event.pointerId);
            return;
        }
        if (event.button !== 0) return;
        // Let draggable IAN control-point or implant handles capture their own drag cleanly
        if (event.target?.closest?.('.cursor-grab') || event.target?.closest?.('[data-mpr-implant-handle="true"]')) return;
        event.preventDefault();
        event.stopPropagation();

        if (implantPlaceMode && typeof onImplantMutation === 'function') {
            const worldPt = clientToSliceWorld(event.clientX, event.clientY);
            if (worldPt) {
                onImplantMutation('place', null, worldPt);
                onCrosshairChangeRef.current?.(worldPt);
            }
            return;
        }

        if (nerveTraceCanalId && typeof onAppendNervePoint === 'function') {
            if (event.detail >= 2) {
                onFinishTraceNerveCanal?.();
                return;
            }
            const worldPt = clientToSliceWorld(event.clientX, event.clientY);
            if (worldPt) {
                onAppendNervePoint(nerveTraceCanalId, worldPt);
                onCrosshairChangeRef.current?.(worldPt);
            }
            return;
        }

        setIsPointerDown(true);
        event.currentTarget.setPointerCapture?.(event.pointerId);
        applyClientCrosshair({ clientX: event.clientX, clientY: event.clientY });
    };

    const handlePointerMove = (event) => {
        if (wlDragRef.current) {
            event.preventDefault();
            const next = computeWindowLevelDelta({
                startCenter: wlDragRef.current.startCenter,
                startWidth: wlDragRef.current.startWidth,
                dx: event.clientX - wlDragRef.current.startX,
                dy: event.clientY - wlDragRef.current.startY,
            });
            if (onWindowLevelChange) {
                onWindowLevelChange(next);
            } else {
                setLocalWl(next);
            }
            return;
        }
        if (!isPointerDown) return;
        coalescerRef.current?.schedule({ clientX: event.clientX, clientY: event.clientY });
    };

    const handlePointerUp = (event) => {
        if (wlDragRef.current) {
            wlDragRef.current = null;
            setWlDragging(false);
            try { event.currentTarget.releasePointerCapture?.(event.pointerId); } catch (_) {}
            return;
        }
        if (!isPointerDown) return;
        setIsPointerDown(false);
        coalescerRef.current?.schedule({ clientX: event.clientX, clientY: event.clientY });
        coalescerRef.current?.flush();
        try { event.currentTarget.releasePointerCapture?.(event.pointerId); } catch (_) {}
    };

    const handleWheel = useCallback((event) => {
        const ctx = ctxRef.current;
        if (!ctx || !imageData) return;
        event.preventDefault();
        event.stopPropagation();
        const wheelAction = computeWheelSliceStep(event);
        if (wheelAction.action === 'zoom') {
            const camera = ctx.renderer.getActiveCamera();
            if (!camera) return;
            const factor = wheelAction.direction > 0 ? VIEWER_ZOOM_LIMITS.wheelFactor : (1 / VIEWER_ZOOM_LIMITS.wheelFactor);
            const volDims = imageData.getDimensions();
            const sp = imageData.getSpacing();
            const maxExtent = Math.max(volDims[0] * sp[0], volDims[1] * sp[1], volDims[2] * sp[2], 10);
            const nextScale = clamp(camera.getParallelScale() / factor, Math.max(maxExtent * 0.05, 1), maxExtent * 4);
            camera.setParallelScale(nextScale);
            ctx.renderWindow.render();
            updateScaleBar(ctx);
            return;
        }

        if (wheelAction.action !== 'slice') return;
        const volDims = imageData.getDimensions();
        const currentIdx = crosshairWorldRef.current
            ? clampVolumeIndexPoint(imageData.worldToIndex(crosshairWorldRef.current), volDims)
            : null;
        const centered = computeCenteredSliceIndices(volDims);
        const indexPoint = currentIdx || [centered.sagittal, centered.coronal, centered.axial];
        const nextSlice = clamp(Math.round(indexPoint[axisDef.dimIndex]) + wheelAction.step, 0, maxSlice);
        indexPoint[axisDef.dimIndex] = nextSlice;

        const nextWorld = toVec3Array(imageData.indexToWorld(indexPoint));
        if (nextWorld && onCrosshairChangeRef.current) {
            onCrosshairChangeRef.current(nextWorld);
        }
    }, [axisDef.dimIndex, imageData, maxSlice, updateScaleBar]);

    const handleWheelRef = useRef(handleWheel);
    handleWheelRef.current = handleWheel;

    // Non-passive capture-phase wheel listener prevents VTK InteractorStyleImage from stealing scroll events.
    useEffect(() => {
        const el = wrapperRef.current;
        if (!el) return undefined;
        const onNativeWheel = (event) => handleWheelRef.current(event);
        const onNativeMouseDown = (event) => {
            if (event.button === 0 || event.button === 2) {
                event.stopPropagation();
            }
        };
        el.addEventListener('wheel', onNativeWheel, { passive: false, capture: true });
        el.addEventListener('mousedown', onNativeMouseDown, true);
        return () => {
            el.removeEventListener('wheel', onNativeWheel, { capture: true });
            el.removeEventListener('mousedown', onNativeMouseDown, true);
        };
    }, []);

    return (
        <div
            ref={wrapperRef}
            className="relative min-h-0 overflow-hidden rounded-2xl border bg-slate-950"
            style={{ borderColor: axisDef.color, touchAction: 'none' }}
            onPointerDownCapture={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            onContextMenu={(event) => event.preventDefault()}
        >
            <div ref={containerRef} className="h-full w-full" />
            <ImplantSliceOverlay
                onImplantMutation={onImplantMutation}
                implantPlaceMode={implantPlaceMode}
                implants={implants}
                selectedImplantId={selectedImplantId}
                clearancesById={clearancesById}
                safetyZonesVisible={safetyZonesVisible}
                nerveCanals={nerveCanals}
                nerveTraceCanalId={nerveTraceCanalId}
                onMoveNerveControlPoint={onMoveNerveControlPoint}
                clientToSliceWorld={clientToSliceWorld}
                axis={axis}
                sliceIndex={sliceIndex}
                imageData={imageData}
                projectWorldToScreen={projectWorldToScreen}
                width={containerSize.width || containerRef.current?.clientWidth || 0}
                height={containerSize.height || containerRef.current?.clientHeight || 0}
                renderNonce={cameraModifiedTick}
            />
            {contextLost && (
                <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-2 bg-slate-950/90 p-3 text-center">
                    <span className="text-[11px] font-medium text-amber-300">WebGL context interrupted</span>
                    <button
                        type="button"
                        onClick={() => {
                            setContextLost(false);
                            setRecoveryNonce((nonce) => nonce + 1);
                        }}
                        className="rounded-lg bg-cyan-600 px-2.5 py-1 text-[10px] font-semibold text-white hover:bg-cyan-500 transition"
                    >
                        Reload {axisDef.label}
                    </button>
                </div>
            )}
            <div className="pointer-events-none absolute left-2 top-2 rounded-lg bg-slate-950/80 px-2 py-1 text-[11px] font-bold uppercase tracking-wider" style={{ color: axisDef.color }}>
                {axisDef.label}
            </div>
            <div className="pointer-events-none absolute right-2 top-2 rounded-lg bg-black/60 px-2 py-1 font-mono text-[10px] text-slate-300 tabular-nums">
                {sliceIndex + 1}/{maxSlice + 1}
            </div>
            {wlDragging && (
                <div className="pointer-events-none absolute left-1/2 top-2 z-20 -translate-x-1/2 rounded-full border border-amber-400/40 bg-slate-950/90 px-2.5 py-0.5 font-mono text-[10px] font-semibold text-white">
                    W:{activeWl.width.toFixed(2)} L:{activeWl.center.toFixed(2)}
                </div>
            )}
            {scaleBar?.calibrated && (
                <div className="pointer-events-none absolute bottom-1.5 left-2 z-10 flex flex-col items-start gap-0.5 rounded bg-slate-950/75 px-1.5 py-0.5">
                    <span className="font-mono text-[9px] font-bold leading-none text-white tabular-nums">
                        {scaleBar.label}
                    </span>
                    <div className="flex items-center">
                        <div className="h-1.5 w-px bg-white" />
                        <div className="h-px bg-white" style={{ width: `${scaleBar.lengthPx}px` }} />
                        <div className="h-1.5 w-px bg-white" />
                    </div>
                </div>
            )}
            {crosshairScreen ? (
                <>
                    <div
                        className="pointer-events-none absolute top-0 h-full w-px"
                        style={{
                            left: `${crosshairScreen.x}px`,
                            backgroundColor: axisDef.color,
                            boxShadow: `0 0 4px ${axisDef.color}`,
                        }}
                    />
                    <div
                        className="pointer-events-none absolute left-0 w-full h-px"
                        style={{
                            top: `${crosshairScreen.y}px`,
                            backgroundColor: axisDef.color,
                            boxShadow: `0 0 4px ${axisDef.color}`,
                        }}
                    />
                </>
            ) : (
                <>
                    <div className="pointer-events-none absolute left-1/2 top-0 h-full w-px -translate-x-1/2 bg-white/20" />
                    <div className="pointer-events-none absolute left-0 top-1/2 h-px w-full -translate-y-1/2 bg-white/20" />
                </>
            )}
        </div>
    );
};

export default React.memo(SliceViewerMini);
