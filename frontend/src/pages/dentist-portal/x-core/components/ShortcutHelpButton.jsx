import React, { useEffect, useRef, useState } from 'react';
import AppIcon from '../../../../components/AppIcon';

const ShortcutHelpButton = ({ shortcuts = [], align = 'right' }) => {
    const [open, setOpen] = useState(false);
    const wrapperRef = useRef(null);

    useEffect(() => {
        if (!open) return undefined;

        const handlePointerDown = (event) => {
            if (!wrapperRef.current?.contains(event.target)) {
                setOpen(false);
            }
        };

        const handleKeyDown = (event) => {
            if (event.key === 'Escape') {
                setOpen(false);
            }
        };

        document.addEventListener('mousedown', handlePointerDown);
        document.addEventListener('keydown', handleKeyDown);
        return () => {
            document.removeEventListener('mousedown', handlePointerDown);
            document.removeEventListener('keydown', handleKeyDown);
        };
    }, [open]);

    return (
        <div ref={wrapperRef} className="relative z-[120]">
            <button
                type="button"
                onClick={() => setOpen((current) => !current)}
                className="rounded-lg border border-slate-600 bg-slate-800/95 px-2.5 py-2 text-xs font-bold text-slate-100 shadow-lg shadow-black/20 transition hover:border-cyan-400/60 hover:bg-slate-700 hover:text-white"
                title="Keyboard & mouse shortcuts"
                aria-expanded={open}
            >
                ?
            </button>

            {open && (
                <div
                    className={`absolute top-full z-[9999] mt-2 w-80 rounded-2xl border border-slate-700 bg-slate-950/95 p-4 text-slate-100 shadow-2xl shadow-black/50 backdrop-blur ${align === 'left' ? 'left-0' : 'right-0'}`}
                >
                    <div className="mb-3 flex items-center justify-between text-xs font-semibold uppercase tracking-[0.2em] text-cyan-300">
                        <span className="flex items-center gap-2">
                            <AppIcon name="Keyboard" size={14} />
                            Shortcuts
                        </span>
                        <span className="font-mono text-[10px] tracking-normal text-slate-500">Esc to close</span>
                    </div>
                    <div className="grid grid-cols-[124px_1fr] gap-x-3 gap-y-1.5 text-xs">
                        {shortcuts.map((shortcut) => (
                            <React.Fragment key={`${shortcut.key}-${shortcut.label}`}>
                                <kbd className="rounded-md border border-slate-600 bg-slate-800 px-2 py-1 text-center font-mono text-[10px] leading-tight text-white">
                                    {shortcut.key}
                                </kbd>
                                <span className="self-center text-slate-300">{shortcut.label}</span>
                            </React.Fragment>
                        ))}
                    </div>
                </div>
            )}
        </div>
    );
};

export default ShortcutHelpButton;
