import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import Glyph from './Glyph';
import { COMMANDS, formatKey, getCommand, isAvailable, TOOL_GROUPS } from '../toolRegistry.mjs';
import { hiddenCount } from '../state/workspaceState.mjs';
import { kindDrawn, POINTS_NEEDED } from '../state/measurements.mjs';
import { toothSitesOf } from '../state/workspaceState.mjs';
import { newId } from '../ids.mjs';
import { matterText, nameOf as objectName, offeredScale, scaleText, settle, valueOf } from '../describe.mjs';
import { openMatters } from '../state/guidance.mjs';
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
      {state.volume.flat ? <span /> : <div className="ws-layouts" role="radiogroup" aria-label={t.layouts}>
        {LAYOUT_COMMANDS.map((command) => (
          <button key={command.id} type="button" role="radio" aria-checked={state.layout === command.action.layout} className="ws-btn" title={`${t.commands[command.id][1] || nameOf(command.id)} (${formatKey(command.key)})`} onClick={() => run(command)}><Glyph of={command.id} size={18} />{nameOf(command.id)}</button>
        ))}
      </div>}
      <div className="ws-top-end">
        {readOnly ? <span className="ws-save">{t.readOnly}</span> : (
          <span className={`ws-save is-${save.status}`} role="status">
            {['failed', 'conflict'].includes(save.status) && <Glyph of="warn" size={16} />}
            {t.save[save.status]}
            {save.status === 'failed' && <button type="button" className="ws-link" onClick={save.retry}>{t.save.retry}</button>}
            {save.status === 'conflict' && <button type="button" className="ws-link" onClick={save.reload}>{t.save.reload}</button>}
          </span>
        )}
        <button type="button" className="ws-btn" title={t.commands.report[1]} onClick={() => run('report')}><Glyph of="report" size={16} />{nameOf('report')}</button>
        <button type="button" className="ws-btn" onClick={() => run('palette')}><Glyph of="palette" size={16} />{nameOf('palette')}<Key of={getCommand('palette').key} /></button>
      </div>
    </header>
  );
}

const PLAN_TOOLS = ['nerve', 'implant'];

/** Every tool is on show with its name: nothing to unfold, nothing to guess. */
export function ToolRail({ state, run, readOnly, canPlan }) {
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
    .map(({ id, tools }) => ({ id, tools: tools.filter((tool) => isAvailable(getCommand(tool), { readOnly, flat: state.volume.flat }) && (canPlan || !PLAN_TOOLS.includes(tool))) }))
    .filter(({ tools }) => tools.length > 0);
  return (
    <nav className="ws-rail" aria-label={t.rail}>
      {groups.map(({ id, tools }) => (
        <div key={id} role="group" aria-label={t.groups[id]}>{tools.map((tool) => item(tool, { pressed: state.tool === tool }))}</div>
      ))}
      {!readOnly && <div role="group" aria-label={nameOf('capture')}>{item('capture')}</div>}
      <div className="ws-rail-end">
        {item('keepTool', { pressed: state.keepTool })}
        {!state.volume.flat && item('crosshairVisible', { pressed: state.crosshairVisible })}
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

/**
 * What has to be known with every panel closed: what the tool expects, the most serious
 * open matter in words, and anything about this picture that changes how to read it.
 */
export function StatusBar({ state, dispatch, run, readOnly, saveScale, hover, message, bare }) {
  const { volume, tool, draft, keepTool, window: win, slab, orientation } = state;
  const reading = useSyncExternalStore(hover.subscribe, hover.get);
  const hidden = hiddenCount(state);
  const drawn = draft?.points.length || 0;
  const kind = kindDrawn(state);
  const needed = POINTS_NEEDED[kind] ? POINTS_NEEDED[kind] - drawn : 0;
  const hint = t.status.hints[kind]?.[Math.min(drawn, t.status.hints[kind].length - 1)] || (needed > 0 && t.status.pointsLeft(needed));
  const warn = (text, glyph = 'warn', extra = null) => <span className="is-warn" title={text}><Glyph of={glyph} size={16} />{text}{extra}</span>;
  return (
    <footer className="ws-status">
      {reading?.refusal
        ? warn(reading.refusal)
        : <span role="status"><strong>{nameOf(bare ? 'peek' : tool)}</strong>{!bare && keepTool && ` (${t.status.keep})`}{!bare && (hint ? `: ${hint}` : message && <span className="ws-message-line">{message}</span>)}</span>}
      <TopMatter state={state} dispatch={dispatch} run={run} readOnly={readOnly} />
      {orientation.mirrored && warn(t.status.mirrored)}
      {!volume.spacingKnown && warn(t.status.placeholderScale)}
      {!volume.flat && !volume.orientationKnown && warn(t.status.orientationUnknown)}
      {!volume.uniformSliceSpacing && warn(t.status.unevenSlices)}
      {hidden > 0 && warn(t.status.hidden(hidden), 'eyeOff', <button type="button" className="ws-link" onClick={() => dispatch({ type: 'showAll' })}>{t.status.showAll}</button>)}
      <span className="ws-status-end">
        {volume.flat && <ScaleState volume={volume} readOnly={readOnly} run={run} saveScale={saveScale} />}
        {slab.thicknessMm > 0 && <span>{formatNumber(slab.thicknessMm, 1)} mm {slab.mode === 'max' ? 'MIP' : t.view.slabMean.toLowerCase()}</span>}
        <span className="ws-levels">W {formatNumber(win.width, 0)} L {formatNumber(win.center, 0)}</span>
        <span className="ws-reading">{reading && (reading.outside ? t.status.outside : reading.value !== null && `${volume.scalarStats?.is_true_hu ? t.info.trueHu : t.status.grey} ${formatNumber(reading.value, 0)}`)}</span>
      </span>
    </footer>
  );
}

/** One sentence, the worst one; the others are a press away. */
function TopMatter({ state, dispatch, run, readOnly }) {
  const matters = useMemo(() => openMatters(state).filter(({ tone }) => !readOnly || tone === 'fail'), [readOnly, state]);
  if (!matters.length) return null;
  const [first, ...others] = matters;
  const failing = first.tone === 'fail';
  const [action] = first.actions;
  return (
    <span className={`ws-top-matter${failing ? ' is-warn' : ''}`}>
      <Glyph of={failing ? 'warn' : 'open'} size={16} /><span title={matterText(first, state)}>{matterText(first, state)}</span>
      {!readOnly && action && <button type="button" className="ws-link" onClick={() => settle(first, action, { dispatch, run, flat: state.volume.flat })}>{t.settle[action]}</button>}
      {others.length > 0 && <button type="button" className="ws-link" onClick={() => { if (state.panel !== 'case') dispatch({ type: 'panel', panel: 'case' }); }}>{t.status.more(others.length)}</button>}
    </span>
  );
}

/** How far a length on this picture can be trusted, in a few words. */
function ScaleState({ volume, readOnly, run, saveScale }) {
  const { scale } = volume;
  const offer = readOnly ? null : offeredScale(volume);
  return (
    <span className="ws-scale-state" title={scaleText(volume)}>
      {scale && !scale.exact && '≈ '}{t.status.scale[scale?.source || 'none']}
      {offer && <button type="button" className="ws-link" onClick={() => saveScale({ ...offer, sameSize: true })}>{t.info.borrowScale}</button>}
      {!scale && !readOnly && <button type="button" className="ws-link" onClick={() => run('calibrate')}>{t.settle.calibrate}</button>}
    </span>
  );
}

/** What can start at this very spot. Opened with a right click that does not move. */
export function PlaceMenu({ menu, run, state, dispatch, canPlan, readOnly, onClose }) {
  const ref = useRef(null);
  const [at, setAt] = useState({ left: menu.x, top: menu.y });
  useEffect(() => {
    const { width, height } = ref.current.getBoundingClientRect();
    setAt({ left: Math.min(menu.x, window.innerWidth - width - 8), top: Math.min(menu.y, window.innerHeight - height - 8) });
    ref.current.querySelector('button')?.focus();
    const close = (event) => { if (!ref.current?.contains(event.target)) onClose(); };
    window.addEventListener('pointerdown', close, true);
    return () => window.removeEventListener('pointerdown', close, true);
  }, [menu, onClose]);

  const { point, surface, surfaceId } = menu;
  const begin = (tool) => () => {
    dispatch({ type: 'tool', tool, stay: true });
    dispatch({ type: 'draftPoint', surfaceId, planeId: surface.planeId, point, id: newId() });
  };
  const works = (tool) => point && !readOnly && !surface.refuses?.(tool);
  const items = [
    point && ['aim', () => dispatch({ type: 'lookAt', point })],
    works('distance') && ['distance', begin('distance')],
    works('text') && ['text', begin('text')],
    state.volume.flat && works('calibrate') && ['calibrate', begin('calibrate')],
    canPlan && works('nerve') && ['nerve', () => { dispatch({ type: 'tool', tool: 'nerve', stay: true }); dispatch({ type: 'nervePoint', point, checked: Boolean(surface.confirmsDepth), id: newId() }); }],
    canPlan && works('implant') && ['implant', begin('implant')],
    !readOnly && ['capture', () => run('capture')],
    ['reset', () => run('resetViews')],
  ].filter(Boolean);
  const onKeyDown = (event) => {
    event.stopPropagation();
    if (event.key === 'Escape') onClose();
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const buttons = [...ref.current.querySelectorAll('button')];
    buttons[(buttons.indexOf(document.activeElement) + step + buttons.length) % buttons.length].focus();
  };
  return (
    <div ref={ref} className="ws-menu" role="menu" style={at} onKeyDown={onKeyDown} onContextMenu={(event) => event.preventDefault()} data-tool={state.tool}>
      {items.map(([id, action]) => <button key={id} type="button" role="menuitem" className="ws-btn" onClick={() => { onClose(); action(); }}><Glyph of={{ aim: 'crosshairVisible', reset: 'resetViews' }[id] || id} size={16} />{t.menu[id]}</button>)}
    </div>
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

/** One box for everything that can be gone to: a tooth, something drawn, or a command. */
export function CommandPalette({ run, state, dispatch, readOnly, canPlan, onClose }) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const listRef = useRef(null);
  const matches = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    const fits = (text) => words.every((word) => text.toLowerCase().includes(word));
    const { flat } = state.volume;
    const teeth = !flat && words.some((word) => /^[1-4][1-8]?$/.test(word))
      ? ['upper', 'lower'].flatMap((jaw) => toothSitesOf(state, jaw).filter(({ tooth }) => fits(tooth)).map(({ tooth, s }) => ({
        id: `tooth-${tooth}`, glyph: 'tooth', name: t.palette.tooth(tooth),
        go: () => { if (!['arch', 'implant'].includes(state.layout)) dispatch({ type: 'layout', layout: 'arch' }); dispatch({ type: 'jaw', jaw }); dispatch({ type: 'archTo', s, keepDepth: false }); },
      })))
      : [];
    const things = words.length ? state.objects.map((object) => ({ id: object.id, glyph: object.kind, name: objectName(object, state.objects), detail: valueOf(object, state.volume), go: () => dispatch({ type: 'focus', id: object.id }) })).filter(({ name }) => fits(name)) : [];
    const commands = COMMANDS
      .filter((command) => command.id !== 'palette' && command.kind !== 'hold' && isAvailable(command, { readOnly, flat }) && (canPlan || !PLAN_TOOLS.includes(command.id)))
      .filter(({ id }) => fits(t.commands[id].join(' ')))
      .map((command) => ({ id: command.id, glyph: command.id, name: nameOf(command.id), keys: command.key, go: () => run(command) }));
    return [...teeth, ...things, ...commands];
  }, [canPlan, dispatch, query, readOnly, run, state]);
  const current = matches[Math.min(active, matches.length - 1)];

  useEffect(() => { listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }); }, [active, query]);

  const choose = (match) => {
    if (!match) return;
    onClose();
    match.go();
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
        {matches.map((match) => (
          <li key={match.id} id={`ws-command-${match.id}`} role="option" aria-selected={match === current} onClick={() => choose(match)}>
            <Glyph of={match.glyph} size={18} />{match.name}{match.keys ? <Key of={match.keys} /> : <span className="ws-key">{match.detail}</span>}
          </li>
        ))}
        {matches.length === 0 && <li aria-disabled="true" role="option" aria-selected="false">{t.palette.empty}</li>}
      </ul>
    </Dialog>
  );
}

export function ShortcutHelp({ flat, onClose }) {
  const usable = COMMANDS.filter((command) => isAvailable(command, { flat }));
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
        {section(t.help.tools, usable.filter(({ kind }) => kind === 'tool'))}
        {section(t.help.actions, usable.filter(({ kind }) => kind !== 'tool'))}
        <h3>{t.help.mouse}</h3>
        {t.mouse.map(([input, effect]) => <div key={input} className="is-wide"><span>{effect}</span><kbd className="ws-key">{input}</kbd></div>)}
      </div>
    </Dialog>
  );
}
