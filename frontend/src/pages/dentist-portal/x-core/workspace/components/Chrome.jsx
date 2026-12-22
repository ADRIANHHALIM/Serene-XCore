import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import AppIcon from '../../../../../components/AppIcon';
import { COMMANDS, formatKey, getCommand, isAvailable, TOOL_GROUPS } from '../toolRegistry.mjs';
import { hiddenCount } from '../state/workspaceState.mjs';
import { POINTS_NEEDED } from '../state/measurements.mjs';
import { formatNumber, t } from '../strings.id.mjs';

export const isMac = /Mac|iPhone|iPad/.test(globalThis.navigator?.platform || '');
const Key = ({ of }) => <kbd className="ws-key">{formatKey(of, isMac)}</kbd>;
const nameOf = (id) => t.commands[id][0];
const TASKS = Object.keys(t.tasks);

export function TopBar({ study, state, dispatch, save, readOnly, onBack, onSearch }) {
  const patient = study.patient?.name || study.patientName || t.noPatient;
  const detail = [study.originalName || study.description, study.seriesDescription].filter(Boolean).join(' · ');
  return (
    <header className="ws-top">
      <div className="ws-identity">
        <button type="button" className="ws-btn is-icon" aria-label={t.back} title={t.back} onClick={onBack}><AppIcon name="ArrowLeft" size={18} /></button>
        <div className="ws-identity-text"><h1>{patient}</h1><p>{detail}</p></div>
        {readOnly && <span className="ws-key">{t.readOnly}</span>}
      </div>
      <div className="ws-tasks" role="tablist" aria-label="Tugas">
        {TASKS.map((task) => (
          <button key={task} type="button" role="tab" aria-selected={state.task === task} className="ws-btn" onClick={() => dispatch({ type: 'task', task })}>{t.tasks[task]}</button>
        ))}
      </div>
      <div className="ws-top-end">
        {!readOnly && (
          <span className={`ws-save is-${save.status}`} role="status">
            <AppIcon name={{ saving: 'LoaderCircle', saved: 'Check', failed: 'TriangleAlert', idle: 'Check' }[save.status]} size={15} />
            {t.save[save.status]}
            {save.status === 'failed' && <button type="button" className="ws-btn is-outline" onClick={save.retry}>{t.save.retry}</button>}
          </span>
        )}
        <button type="button" className="ws-btn is-outline" onClick={onSearch}><AppIcon name="Search" size={15} />{nameOf('palette')}<Key of={getCommand('palette').key} /></button>
      </div>
    </header>
  );
}

export function ToolRail({ state, run, readOnly }) {
  const [openGroup, setOpenGroup] = useState(null);
  const [lastUsed, setLastUsed] = useState({});
  const railRef = useRef(null);

  useEffect(() => {
    const group = TOOL_GROUPS.find(({ tools }) => tools.includes(state.tool));
    if (group) setLastUsed((current) => ({ ...current, [group.id]: state.tool }));
  }, [state.tool]);

  useEffect(() => {
    if (!openGroup) return undefined;
    const close = (event) => {
      if (event.type === 'keydown' ? event.key === 'Escape' : !railRef.current.contains(event.target)) {
        event.stopPropagation?.();
        setOpenGroup(null);
      }
    };
    window.addEventListener('pointerdown', close, true);
    window.addEventListener('keydown', close, true);
    return () => {
      window.removeEventListener('pointerdown', close, true);
      window.removeEventListener('keydown', close, true);
    };
  }, [openGroup]);

  const tip = (command) => {
    if (!command.ready) return t.notReady;
    return isAvailable(command, { readOnly }) ? t.commands[command.id][1] : t.lockedReadOnly;
  };
  const action = (id, pressed) => {
    const command = getCommand(id);
    return (
      <div className="ws-tool">
        <button type="button" className="ws-btn" aria-label={nameOf(id)} aria-pressed={pressed} disabled={!isAvailable(command, { readOnly }) || pressed === null} onClick={() => run(command)}>
          <AppIcon name={command.icon} size={19} />
        </button>
        <span className="ws-tip">{nameOf(id)} <Key of={command.key} /><span>{t.commands[id][1]}</span></span>
      </div>
    );
  };

  return (
    <nav className="ws-rail" aria-label={t.status.tool} ref={railRef}>
      {TOOL_GROUPS.map((group) => {
        const command = getCommand(group.tools.includes(state.tool) ? state.tool : lastUsed[group.id] || group.tools[0]);
        const active = state.tool === command.id;
        return (
          <div key={group.id} className={`ws-tool${openGroup === group.id ? ' is-open' : ''}`}>
            <button type="button" className="ws-btn" aria-label={nameOf(command.id)} aria-pressed={active} disabled={!isAvailable(command, { readOnly })} onClick={() => { setOpenGroup(null); run(command); }}>
              <AppIcon name={command.icon} size={19} />
            </button>
            {group.tools.length > 1 && command.ready && (
              <button type="button" className="ws-tool-more" aria-label={`Alat ${t.groups[group.id]} lainnya`} aria-expanded={openGroup === group.id} onClick={() => setOpenGroup(openGroup === group.id ? null : group.id)}>
                <svg width="6" height="6" aria-hidden="true"><path d="M6 0v6H0z" fill="currentColor" /></svg>
              </button>
            )}
            <span className="ws-tip">{nameOf(command.id)} {command.ready && <Key of={command.key} />}<span>{tip(command)}</span></span>
            {openGroup === group.id && (
              <div className="ws-menu" role="menu" aria-label={t.groups[group.id]}>
                {group.tools.map(getCommand).map((item) => (
                  <button key={item.id} type="button" role="menuitemradio" aria-checked={state.tool === item.id} className="ws-btn" disabled={!isAvailable(item, { readOnly })} onClick={() => { setOpenGroup(null); run(item); }}>
                    <AppIcon name={item.icon} size={17} />{nameOf(item.id)}<Key of={item.key} />
                  </button>
                ))}
              </div>
            )}
          </div>
        );
      })}
      <hr />
      {action('keepTool', state.keepTool)}
      {action('crosshairVisible', state.crosshairVisible)}
      <div className="ws-rail-gap" />
      {action('undo', state.past.length ? undefined : null)}
      {action('redo', state.future.length ? undefined : null)}
      {action('resetViews', undefined)}
      {action('help', undefined)}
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

export function StatusBar({ state, dispatch, hover }) {
  const { volume, tool, draft, keepTool } = state;
  const reading = useSyncExternalStore(hover.subscribe, hover.get);
  const hidden = hiddenCount(state);
  const needed = POINTS_NEEDED[tool] ? POINTS_NEEDED[tool] - (draft?.points.length || 0) : 0;
  const sizes = [...new Set(volume.spacing.map((value) => formatNumber(value, 2)))].join(' × ');
  return (
    <footer className="ws-status">
      <span><AppIcon name={getCommand(tool).icon} size={14} /><strong>{nameOf(tool)}</strong>{keepTool && ` (${t.status.keep})`}{needed > 0 && `: ${t.status.pointsLeft(needed)}`}</span>
      <span>{t.status.source(sizes)}</span>
      {!volume.orientationKnown && <span className="is-warn"><AppIcon name="TriangleAlert" size={14} />{t.status.orientationUnknown}</span>}
      {!volume.uniformSliceSpacing && <span className="is-warn"><AppIcon name="TriangleAlert" size={14} />{t.status.unevenSlices}</span>}
      {hidden > 0 && (
        <span className="is-warn"><AppIcon name="EyeOff" size={14} />{t.status.hidden(hidden)}
          <button type="button" className="ws-btn" onClick={() => dispatch({ type: 'showAll' })}>{t.inspector.showAll}</button>
        </span>
      )}
      <span className="ws-status-end is-optional">
        {reading && (reading.outside ? t.status.outside : `${volume.scalarStats?.is_true_hu ? t.inspector.trueHu : t.kinds.probe} ${formatNumber(reading.value, 0)}`)}
      </span>
      <span className="is-optional">{t.simulation}</span>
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
    return COMMANDS.filter(({ id }) => id !== 'palette')
      .filter(({ id }) => words.every((word) => t.commands[id].join(' ').toLowerCase().includes(word)))
      .sort((a, b) => Number(isAvailable(b, { readOnly })) - Number(isAvailable(a, { readOnly })));
  }, [query, readOnly]);
  const current = matches[Math.min(active, matches.length - 1)];

  useEffect(() => { listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }); }, [active, query]);

  const choose = (command) => {
    if (!command || !isAvailable(command, { readOnly })) return;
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
          <li key={command.id} id={`ws-command-${command.id}`} role="option" aria-selected={command === current} aria-disabled={!isAvailable(command, { readOnly })} onClick={() => choose(command)}>
            <AppIcon name={command.icon} size={16} />{nameOf(command.id)}
            {command.ready ? <Key of={command.key} /> : <span className="ws-note" style={{ marginLeft: 'auto' }}>{t.notReady}</span>}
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
        <form method="dialog"><button className="ws-btn is-icon" aria-label={t.help.close}><AppIcon name="X" size={16} /></button></form>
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
