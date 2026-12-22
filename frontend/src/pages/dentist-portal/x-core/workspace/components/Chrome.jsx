import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import Glyph from './Glyph';
import { COMMANDS, formatKey, getCommand, isAvailable, TOOL_GROUPS } from '../toolRegistry.mjs';
import { hiddenCount } from '../state/workspaceState.mjs';
import { POINTS_NEEDED } from '../state/measurements.mjs';
import { formatNumber, t } from '../strings.id.mjs';

export const isMac = /Mac|iPhone|iPad/.test(globalThis.navigator?.platform || '');
const Key = ({ of }) => <kbd className="ws-key">{formatKey(of, isMac)}</kbd>;
const nameOf = (id) => t.commands[id][0];
const LAYOUT_COMMANDS = COMMANDS.filter(({ action }) => action?.type === 'layout');

export function Identity({ study, onBack }) {
  const patient = study.patient?.name || study.patientName || t.noPatient;
  const detail = [study.originalName || study.description, study.seriesDescription].filter(Boolean).join(', ');
  return (
    <div className="ws-identity">
      <button type="button" className="ws-btn is-icon" aria-label={t.back} title={t.back} onClick={onBack}><Glyph of="back" /></button>
      <h1>{patient}</h1>
      <p>{detail}</p>
    </div>
  );
}

export function TopBar({ study, state, run, save, readOnly, onBack }) {
  return (
    <header className="ws-top">
      <Identity study={study} onBack={onBack} />
      <div className="ws-layouts" role="radiogroup" aria-label={t.layouts}>
        {LAYOUT_COMMANDS.map((command) => (
          <button key={command.id} type="button" role="radio" aria-checked={state.layout === command.action.layout} className="ws-btn is-icon" aria-label={nameOf(command.id)} title={`${nameOf(command.id)} (${formatKey(command.key)})`} onClick={() => run(command)}><Glyph of={command.id} /></button>
        ))}
      </div>
      <div className="ws-top-end">
        {readOnly ? <span className="ws-save">{t.readOnly}</span> : (
          <span className={`ws-save is-${save.status}`} role="status">
            {save.status === 'failed' && <Glyph of="warn" size={16} />}
            {t.save[save.status]}
            {save.status === 'failed' && <button type="button" className="ws-link" onClick={save.retry}>{t.save.retry}</button>}
          </span>
        )}
        <button type="button" className="ws-btn" onClick={() => run(getCommand('palette'))}><Glyph of="palette" size={16} />{nameOf('palette')}<Key of={getCommand('palette').key} /></button>
      </div>
    </header>
  );
}

/** Every tool is on show with its name: nothing to unfold, nothing to guess. */
export function ToolRail({ state, run, readOnly }) {
  const item = (id, { pressed, disabled = false } = {}) => {
    const command = getCommand(id);
    const [name, hint] = t.commands[id];
    return (
      <div key={id} className="ws-tool">
        <button type="button" className="ws-btn" aria-label={name} aria-pressed={pressed} disabled={disabled} onClick={() => run(command)}>
          <Glyph of={id} />{t.short[id] && <span>{t.short[id]}</span>}
        </button>
        <span className="ws-tip" role="tooltip">{name}<Key of={command.key} />{hint && <small>{hint}</small>}</span>
      </div>
    );
  };
  const groups = TOOL_GROUPS
    .map(({ id, tools }) => ({ id, tools: tools.filter((tool) => isAvailable(getCommand(tool), { readOnly })) }))
    .filter(({ tools }) => tools.length > 0);
  return (
    <nav className="ws-rail" aria-label={t.rail}>
      {groups.map(({ id, tools }) => (
        <div key={id} role="group" aria-label={t.groups[id]}>{tools.map((tool) => item(tool, { pressed: state.tool === tool }))}</div>
      ))}
      <div className="ws-rail-end">
        {item('keepTool', { pressed: state.keepTool })}
        {item('crosshairVisible', { pressed: state.crosshairVisible })}
        {!readOnly && item('undo', { disabled: !state.past.length })}
        {!readOnly && item('redo', { disabled: !state.future.length })}
        {item('resetViews')}
        {item('help')}
      </div>
    </nav>
  );
}

export function createHoverStore() {
  let value = null;
  const listeners = new Set();
  return {
    get: () => value,
    set: (next) => { value = next; listeners.forEach((listener) => listener()); },
    subscribe: (listener) => { listeners.add(listener); return () => listeners.delete(listener); },
  };
}

/** Reads as one sentence about now: what the tool expects, what needs care, what is under the cursor. */
export function StatusBar({ state, dispatch, hover }) {
  const { volume, tool, draft, keepTool, window: win, slab } = state;
  const reading = useSyncExternalStore(hover.subscribe, hover.get);
  const hidden = hiddenCount(state);
  const needed = POINTS_NEEDED[tool] ? POINTS_NEEDED[tool] - (draft?.points.length || 0) : 0;
  return (
    <footer className="ws-status">
      <span><strong>{nameOf(tool)}</strong>{keepTool && ` (${t.status.keep})`}{needed > 0 && `: ${t.status.pointsLeft(needed)}`}</span>
      {!volume.orientationKnown && <span className="is-warn"><Glyph of="warn" size={16} />{t.status.orientationUnknown}</span>}
      {!volume.uniformSliceSpacing && <span className="is-warn"><Glyph of="warn" size={16} />{t.status.unevenSlices}</span>}
      {hidden > 0 && (
        <span className="is-warn"><Glyph of="eyeOff" size={16} />{t.status.hidden(hidden)}
          <button type="button" className="ws-link" onClick={() => dispatch({ type: 'showAll' })}>{t.inspector.showAll}</button>
        </span>
      )}
      <span className="ws-status-end">
        {slab.thicknessMm > 0 && <span>{formatNumber(slab.thicknessMm, 1)} mm {slab.mode === 'max' ? 'MIP' : t.inspector.slabMean.toLowerCase()}</span>}
        <span>W {formatNumber(win.width, 0)} L {formatNumber(win.center, 0)}</span>
        <span className="ws-reading">{reading && (reading.outside ? t.status.outside : `${volume.scalarStats?.is_true_hu ? t.inspector.trueHu : t.status.grey} ${formatNumber(reading.value, 0)}`)}</span>
      </span>
    </footer>
  );
}

/** Native <dialog>: focus trap, Escape and focus return come from the browser. */
function Dialog({ label, onClose, children }) {
  const ref = useRef(null);
  useEffect(() => { ref.current.showModal(); }, []);
  return (
    <dialog
      ref={ref}
      className="ws-dialog"
      aria-label={label}
      onClose={onClose}
      onClick={(event) => { if (event.target === ref.current) ref.current.close(); }}
      onKeyDown={(event) => event.stopPropagation()}
    >
      {children}
    </dialog>
  );
}

export function CommandPalette({ run, readOnly, onClose }) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const listRef = useRef(null);
  const matches = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    return COMMANDS.filter((command) => command.id !== 'palette' && isAvailable(command, { readOnly }))
      .filter(({ id }) => words.every((word) => t.commands[id].join(' ').toLowerCase().includes(word)));
  }, [query, readOnly]);
  const current = matches[Math.min(active, matches.length - 1)];

  useEffect(() => { listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }); }, [active, query]);

  const choose = (command) => {
    if (!command) return;
    onClose();
    run(command);
  };
  const onKeyDown = (event) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setActive((index) => (matches.length ? (Math.min(index, matches.length - 1) + step + matches.length) % matches.length : 0));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      choose(current);
    }
  };

  return (
    <Dialog label={nameOf('palette')} onClose={onClose}>
      <div className="ws-palette-input">
        <input type="search" autoFocus role="combobox" aria-expanded="true" aria-controls="ws-commands" aria-activedescendant={current ? `ws-command-${current.id}` : undefined} aria-label={t.palette.placeholder} placeholder={t.palette.placeholder} value={query} onChange={(event) => { setQuery(event.target.value); setActive(0); }} onKeyDown={onKeyDown} />
      </div>
      <ul id="ws-commands" role="listbox" aria-label={nameOf('palette')} className="ws-options" ref={listRef}>
        {matches.map((command) => (
          <li key={command.id} id={`ws-command-${command.id}`} role="option" aria-selected={command === current} onClick={() => choose(command)}>
            <Glyph of={command.id} size={18} />{nameOf(command.id)}<Key of={command.key} />
          </li>
        ))}
        {matches.length === 0 && <li aria-disabled="true" role="option" aria-selected="false">{t.palette.empty}</li>}
      </ul>
    </Dialog>
  );
}

export function ShortcutHelp({ onClose }) {
  const ready = COMMANDS.filter((command) => command.ready);
  const section = (title, commands) => (
    <>
      <h3>{title}</h3>
      {commands.map(({ id, key }) => <div key={id}><span>{nameOf(id)}</span><Key of={key} /></div>)}
    </>
  );
  return (
    <Dialog label={t.help.title} onClose={onClose}>
      <div className="ws-dialog-head">
        <h2>{t.help.title}</h2>
        <form method="dialog"><button className="ws-btn is-icon" aria-label={t.help.close}><Glyph of="close" size={16} /></button></form>
      </div>
      <div className="ws-help">
        {section(t.help.tools, ready.filter(({ kind }) => kind === 'tool'))}
        {section(t.help.actions, ready.filter(({ kind }) => kind !== 'tool'))}
        <h3>{t.help.mouse}</h3>
        {t.mouse.map(([input, effect]) => <div key={input} className="is-wide"><span>{effect}</span><kbd className="ws-key">{input}</kbd></div>)}
      </div>
    </Dialog>
  );
}
