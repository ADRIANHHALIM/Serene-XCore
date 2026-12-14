import React, { useState, useEffect } from 'react';
import AppIcon from '../../../../components/AppIcon';
import { buildImagingUrl, buildStudyAssetParams } from '../utils/imagingUrl';
import {
    deleteCapture,
    fetchAuthenticatedCaptureBlobUrl,
    listStudyCaptures,
} from '../utils/capturesApi';

const CaptureThumbnail = ({ imageUrl, alt }) => {
    const [src, setSrc] = useState('');
    useEffect(() => {
        if (!imageUrl) return undefined;
        let cancelled = false;
        let objectUrl = '';
        const controller = new AbortController();
        fetchAuthenticatedCaptureBlobUrl(imageUrl, controller.signal)
            .then((url) => {
                if (cancelled) {
                    URL.revokeObjectURL(url);
                    return;
                }
                objectUrl = url;
                setSrc(url);
            })
            .catch(() => {});
        return () => {
            cancelled = true;
            controller.abort();
            if (objectUrl) URL.revokeObjectURL(objectUrl);
        };
    }, [imageUrl]);

    if (!src) {
        return <div className="h-full w-full bg-slate-900" />;
    }
    return <img src={src} alt={alt} className="h-full w-full object-cover" />;
};

/**
 * SeriesSidebar — Reusable series selection panel
 * 
 * Shows all series in a study with thumbnails, metadata, and type badges.
 * Used in both VolumeViewer3D and Viewer3D (slice view).
 * 
 * Features:
 * - Auto-fetches series list from /gallery/{study_id}
 * - Shows thumbnail, modality, description, slice count
 * - Highlights current selection
 * - Smart default: auto-selects series with most slices
 * - Collapsible drawer design
 */
const SeriesSidebar = ({
    study,
    currentSeriesUid,
    activeCaptureId = null,
    onSelectSeries,
    onSelectCapture = null,
    visible,
    onClose,
    position = 'right', // 'left' or 'right'
}) => {
    const [seriesList, setSeriesList] = useState([]);
    const [captures, setCaptures] = useState([]);
    const [loading, setLoading] = useState(true);

    const studyKey = study?.folderName || study?.id || '';

    // Fetch series list
    useEffect(() => {
        if (!studyKey) return;

        const fetchSeries = async () => {
            setLoading(true);
            try {
                const res = await fetch(buildImagingUrl(`/gallery/${studyKey}`, buildStudyAssetParams(study)));
                if (!res.ok) throw new Error('Failed to fetch series');
                const data = await res.json();
                setSeriesList(data.series || []);
            } catch (err) {
                console.error('[SeriesSidebar] Fetch error:', err);
                setSeriesList([]);
            } finally {
                setLoading(false);
            }
        };

        fetchSeries();
    }, [study?.shareToken, studyKey]);

    useEffect(() => {
        if (!visible || !study?.id) return undefined;
        let cancelled = false;
        listStudyCaptures(study.id)
            .then((list) => {
                if (!cancelled) setCaptures(list);
            })
            .catch(() => {
                if (!cancelled) setCaptures([]);
            });
        return () => {
            cancelled = true;
        };
    }, [study?.id, visible]);

    if (!visible) return null;

    const posClass = position === 'left'
        ? 'left-0 border-r'
        : 'right-0 border-l';

    return (
        <div className={`absolute ${posClass} top-0 bottom-0 w-72 bg-slate-950/98 backdrop-blur-lg border-slate-800 z-30 flex flex-col shadow-2xl`}>
            {/* Header */}
            <div className="flex items-center justify-between px-4 py-3 border-b border-slate-800 bg-slate-950">
                <div className="flex items-center gap-2">
                    <AppIcon name="Layers" size={16} className="text-cyan-400" />
                    <span className="text-sm font-semibold text-slate-100 uppercase tracking-wider">
                        Series ({seriesList.length})
                    </span>
                </div>
                <button
                    onClick={onClose}
                    className="p-1.5 hover:bg-slate-800 rounded-lg text-slate-400 hover:text-white transition"
                    aria-label="Close series sidebar"
                >
                    <AppIcon name="X" size={16} />
                </button>
            </div>

            {/* Series List */}
            <div className="flex-1 overflow-y-auto px-3 py-3 space-y-2">
                {loading ? (
                    <div className="flex flex-col items-center justify-center py-8 gap-3">
                        <AppIcon name="Loader2" size={24} className="animate-spin text-cyan-400" />
                        <span className="text-xs text-gray-500">Loading series...</span>
                    </div>
                ) : seriesList.length === 0 ? (
                    <div className="flex flex-col items-center justify-center py-8 gap-3 text-gray-500">
                        <AppIcon name="FolderOpen" size={32} />
                        <span className="text-xs">No series found</span>
                    </div>
                ) : (
                    seriesList.map((series) => {
                        const isActive = series.series_uid === currentSeriesUid;
                        const is3D = series.type === '3D Volume';
                        const thumbUrl = buildImagingUrl(
                            `/thumb/${studyKey}/${series.series_uid}`,
                            buildStudyAssetParams(study)
                        );

                        return (
                            <button
                                key={series.series_uid}
                                onClick={() => onSelectSeries(series)}
                                className={`w-full rounded-xl border overflow-hidden transition-all text-left cursor-pointer ${isActive
                                        ? 'bg-slate-900 border-cyan-400/75 ring-1 ring-cyan-400/40'
                                        : 'bg-slate-900/90 border-slate-800 hover:bg-slate-800 hover:border-slate-600'
                                    }`}
                            >
                                {/* Thumbnail */}
                                <div className="relative aspect-[16/10] bg-black/50 overflow-hidden pointer-events-none">
                                    <img
                                        src={thumbUrl}
                                        alt={series.title}
                                        className="w-full h-full object-cover"
                                        onError={(e) => {
                                            e.target.style.display = 'none';
                                        }}
                                    />

                                    {/* Type Badge */}
                                    <span className={`absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded text-[9px] font-bold uppercase tracking-wider flex items-center gap-1 backdrop-blur-sm ${is3D
                                            ? 'bg-cyan-500/80 text-white'
                                            : 'bg-purple-500/80 text-white'
                                        }`}>
                                        <AppIcon name={is3D ? 'Box' : 'Image'} size={10} />
                                        {is3D ? '3D' : '2D'}
                                    </span>

                                    {/* Modality Badge */}
                                    <span className="absolute top-1.5 right-1.5 px-1.5 py-0.5 rounded text-[9px] font-medium bg-black/60 text-gray-300 backdrop-blur-sm">
                                        {series.modality}
                                    </span>

                                    {/* Slice Count */}
                                    {series.num_slices > 1 && (
                                        <span className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded text-[9px] font-mono bg-black/70 text-cyan-400 backdrop-blur-sm">
                                            {series.num_slices} slices
                                        </span>
                                    )}

                                    {/* Active indicator */}
                                    {isActive && (
                                        <div className="absolute bottom-1.5 left-1.5">
                                            <span className="flex items-center gap-1 px-1.5 py-0.5 rounded text-[9px] font-semibold bg-cyan-500 text-white">
                                                <AppIcon name="Check" size={8} />
                                                Active
                                            </span>
                                        </div>
                                    )}
                                </div>

                                {/* Info */}
                                <div className="px-3 py-2 pointer-events-none bg-slate-950/90">
                                    <div className={`text-xs font-semibold truncate ${isActive ? 'text-cyan-300' : 'text-slate-100'}`}>
                                        {series.title || 'Unknown Series'}
                                    </div>
                                    <div className="text-[10px] text-slate-300 mt-0.5">
                                        Series #{series.series_number}
                                        {series.has_vti && ' • VTI Ready'}
                                        {series.has_image && ' • Image Ready'}
                                    </div>
                                </div>
                            </button>
                        );
                    })
                )}

                {captures.length > 0 && (
                    <div className="pt-3 mt-3 border-t border-slate-800 space-y-2">
                        <div className="flex items-center justify-between px-1">
                            <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-300">
                                Captures / 2D Cases ({captures.length})
                            </span>
                        </div>
                        {captures.map((cap) => {
                            const isActiveCap = cap.id === activeCaptureId;
                            const physW = Number(cap?.provenance?.physical_width_mm);
                            const physH = Number(cap?.provenance?.physical_height_mm);
                            return (
                                <div
                                    key={cap.id}
                                    className={`w-full rounded-xl border overflow-hidden transition-all ${
                                        isActiveCap
                                            ? 'bg-slate-900 border-emerald-400/75 ring-1 ring-emerald-400/40'
                                            : 'bg-slate-900/90 border-slate-800 hover:bg-slate-800 hover:border-slate-600'
                                    }`}
                                >
                                    <button
                                        type="button"
                                        onClick={() => onSelectCapture?.(cap)}
                                        className="w-full text-left"
                                    >
                                        <div className="relative aspect-[16/10] bg-black overflow-hidden">
                                            <CaptureThumbnail imageUrl={cap.image_url} alt={cap.title} />
                                            <span className="absolute top-1.5 left-1.5 rounded bg-slate-950/85 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-cyan-300">
                                                {cap.capture_mode === 'mpr_native' ? 'MPR' : cap.capture_mode === 'xray_slab' ? 'X-RAY' : '3D ORTHO'}
                                            </span>
                                            {Number.isFinite(physW) && Number.isFinite(physH) && (
                                                <span className="absolute bottom-1.5 right-1.5 rounded bg-slate-950/85 px-1.5 py-0.5 font-mono text-[9px] text-emerald-300">
                                                    {physW.toFixed(1)}×{physH.toFixed(1)} mm
                                                </span>
                                            )}
                                        </div>
                                        <div className="px-3 py-2 bg-slate-950/90 flex items-center justify-between gap-2">
                                            <div className="min-w-0">
                                                <div className={`text-xs font-semibold truncate ${isActiveCap ? 'text-emerald-300' : 'text-slate-100'}`}>
                                                    {cap.title}
                                                </div>
                                                <div className="text-[10px] font-mono text-slate-400">
                                                    {Number(cap.pixel_spacing_mm).toFixed(3)} mm/px
                                                </div>
                                            </div>
                                            {!study?.readOnly && (
                                                <span
                                                    role="button"
                                                    tabIndex={0}
                                                    onClick={async (e) => {
                                                        e.stopPropagation();
                                                        const ok = await deleteCapture(cap.id);
                                                        if (ok) {
                                                            setCaptures((prev) => prev.filter((item) => item.id !== cap.id));
                                                        }
                                                    }}
                                                    onKeyDown={async (e) => {
                                                        if (e.key === 'Enter' || e.key === ' ') {
                                                            e.stopPropagation();
                                                            const ok = await deleteCapture(cap.id);
                                                            if (ok) {
                                                                setCaptures((prev) => prev.filter((item) => item.id !== cap.id));
                                                            }
                                                        }
                                                    }}
                                                    className="rounded-md p-1 text-slate-400 hover:bg-rose-500/20 hover:text-rose-300"
                                                    title="Delete capture"
                                                >
                                                    <AppIcon name="Trash2" size={13} />
                                                </span>
                                            )}
                                        </div>
                                    </button>
                                </div>
                            );
                        })}
                    </div>
                )}
            </div>

            {/* Footer hint */}
            <div className="px-4 py-2 border-t border-slate-800 bg-slate-950 text-center">
                <span className="text-[10px] text-slate-400">
                    Click a series to switch view
                </span>
            </div>
        </div>
    );
};

export default SeriesSidebar;
