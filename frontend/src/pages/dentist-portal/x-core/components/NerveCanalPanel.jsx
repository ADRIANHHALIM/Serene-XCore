import React from 'react';
import AppIcon from '../../../../components/AppIcon';
import { NERVE_CANAL_DIAMETER_RANGE_MM } from '../utils/nerveCanalGeometry.mjs';
import { auditTracedCanalVerification } from '../utils/nerveClearanceMath.mjs';

const NerveCanalPanel = ({
    onClose,
    nerveCanals = [],
    activeNerveCanalId = 'ian_left',
    nerveTraceCanalId = null,
    translucentBone = false,
    onToggleTranslucentBone,
    onSelectNerveCanal,
    onStartTraceNerveCanal,
    onFinishTraceNerveCanal,
    onUndoNervePoint,
    onClearNerveCanal,
    onToggleNerveCanalVisible,
    onChangeNerveDiameter,
    onToggleNerveCanalVerified,
    readOnly = false,
}) => {
    const activeNerveCanal = nerveCanals.find((c) => c.id === (nerveTraceCanalId || activeNerveCanalId))
        || nerveCanals[0]
        || null;
    const activeAudit = activeNerveCanal ? auditTracedCanalVerification(activeNerveCanal) : null;

    return (
        <div className="flex h-full w-full flex-col overflow-y-auto px-3 py-3 text-xs text-slate-200">
            <div className="flex items-center justify-between border-b border-slate-800 pb-2.5">
                <div className="flex items-center gap-2">
                    <span className="h-2.5 w-2.5 rounded-full bg-[#FF4D6D]" />
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-100">
                        Nerve Canal (IAN)
                    </span>
                </div>
                <button
                    type="button"
                    onClick={onClose}
                    aria-label="Close Nerve Canal panel"
                    className="rounded p-1 text-slate-400 transition hover:bg-slate-800 hover:text-white"
                >
                    <AppIcon name="X" size={14} />
                </button>
            </div>

            {typeof onToggleTranslucentBone === 'function' && (
                <button
                    type="button"
                    aria-pressed={translucentBone}
                    onClick={onToggleTranslucentBone}
                    className={'mt-3 flex w-full items-center justify-between rounded-lg border px-2.5 py-1.5 text-[10.5px] font-semibold transition focus-visible:outline-2 focus-visible:outline-sky-400 ' + (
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

            <div className="mt-3 rounded-lg border border-slate-800 bg-slate-900/70 p-2.5">
                <div className="flex items-center justify-between">
                    <span className="text-[10px] font-semibold uppercase tracking-wide text-rose-300">
                        Canal Tracing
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

                <div className="mt-2 grid grid-cols-2 gap-1.5">
                    {nerveCanals.map((canal) => {
                        const isTracing = nerveTraceCanalId === canal.id;
                        const isSelectedCanal = (nerveTraceCanalId || activeNerveCanalId) === canal.id;
                        return (
                            <div key={canal.id} className="flex items-center gap-1">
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
                                    className={`flex flex-1 items-center justify-between rounded border px-2 py-1.5 text-[10px] font-semibold transition ${
                                        isTracing
                                            ? 'border-rose-400 bg-rose-500/30 text-white'
                                            : isSelectedCanal
                                                ? 'border-rose-500/50 bg-rose-500/10 text-rose-200 hover:bg-rose-500/20'
                                                : 'border-slate-700/80 bg-slate-950/70 text-slate-300 hover:bg-slate-800 hover:text-white'
                                    }`}
                                >
                                    <span className="truncate">{isTracing ? 'Tracing...' : `Trace ${canal.shortLabel}`}</span>
                                    <span className="ml-1 font-mono text-[9px] opacity-80">{canal.points.length}</span>
                                </button>
                                {typeof onToggleNerveCanalVisible === 'function' && (
                                    <button
                                        type="button"
                                        title={canal.visible ? `Hide ${canal.label}` : `Show ${canal.label}`}
                                        onClick={() => onToggleNerveCanalVisible(canal.id)}
                                        className={`rounded border p-1.5 transition ${
                                            canal.visible
                                                ? 'border-slate-700 bg-slate-950/80 text-slate-300 hover:text-white'
                                                : 'border-slate-800 bg-slate-950/40 text-slate-600 hover:text-slate-400'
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
                    <div className="mt-2.5 space-y-2 border-t border-slate-800/80 pt-2">
                        <div className="flex items-center justify-between gap-2 rounded border border-slate-800 bg-slate-950/70 px-2 py-1">
                            <span className="text-[9.5px] uppercase tracking-wide text-slate-400">Verification</span>
                            <div className="flex items-center gap-1.5">
                                <span className={`rounded px-1.5 py-0.5 font-mono text-[9px] font-semibold ${
                                    activeAudit?.status === 'VERIFIED'
                                        ? 'bg-emerald-500/20 text-emerald-300'
                                        : activeAudit?.status === 'INVALID'
                                            ? 'bg-rose-500/20 text-rose-300'
                                            : activeAudit?.status === 'UNVERIFIED'
                                                ? 'bg-amber-500/20 text-amber-300'
                                                : 'bg-slate-800 text-slate-400'
                                }`}>
                                    {activeAudit?.status || 'UNKNOWN'}
                                </span>
                                {typeof onToggleNerveCanalVerified === 'function' && !readOnly && (
                                    <button
                                        type="button"
                                        disabled={activeAudit?.status === 'UNKNOWN' || activeAudit?.status === 'INVALID'}
                                        onClick={() => onToggleNerveCanalVerified(activeNerveCanal.id)}
                                        className="rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-[9px] font-semibold text-slate-200 hover:bg-slate-800 disabled:opacity-40"
                                    >
                                        {activeNerveCanal.verified ? 'Unverify' : 'Verify'}
                                    </button>
                                )}
                            </div>
                        </div>
                        <div>
                            <div className="flex items-center justify-between text-[10px] text-slate-400">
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
                                className="mt-1 h-1.5 w-full cursor-pointer accent-rose-400"
                            />
                        </div>
                        <div className="flex items-center gap-1.5">
                            <button
                                type="button"
                                disabled={activeNerveCanal.points.length === 0}
                                onClick={() => onUndoNervePoint?.(activeNerveCanal.id)}
                                className="flex-1 rounded border border-slate-700 bg-slate-950/80 px-2 py-1.5 text-[10px] font-semibold text-slate-300 transition hover:bg-slate-800 hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
                            >
                                Undo pt
                            </button>
                            <button
                                type="button"
                                disabled={activeNerveCanal.points.length === 0}
                                onClick={() => onClearNerveCanal?.(activeNerveCanal.id)}
                                className="flex-1 rounded border border-slate-700 bg-slate-950/80 px-2 py-1.5 text-[10px] font-semibold text-slate-300 transition hover:border-rose-500/50 hover:text-rose-200 disabled:cursor-not-allowed disabled:opacity-40"
                            >
                                Clear
                            </button>
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
};

export default NerveCanalPanel;
