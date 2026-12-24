import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import Glyph from './Glyph';
import Menu, { DropButton, Key, Tip } from './Menu';
import { COMMANDS, getCommand, isAvailable } from '../toolRegistry.mjs';
import { hiddenCount, toothSitesOf } from '../state/workspaceState.mjs';
import { kindDrawn, POINTS_NEEDED } from '../state/measurements.mjs';
import { newId } from '../ids.mjs';
import { doubtsAbout, matterShown, nameOf as objectName, offeredScale, scaleText, settle, valueOf } from '../describe.mjs';
import { mainAction, openMatters } from '../state/guidance.mjs';
import { holdBack } from '../state/approval.mjs';
import { FILTERS } from '../volume/radiograph.mjs';
import { formatNumber, t } from '../strings.id.mjs';

const nameOf = (id) => t.commands[id]?.[0] || t.kinds[id];
const LAYOUT_COMMANDS = COMMANDS.filter(({ action }) => action?.type === 'layout');
const Line = () => <i className="ws-sep" aria-hidden="true" />;

export function Identity({ study, onBack }) {
  const patient = study.patient?.name || study.patientName || t.noPatient;
  const detail = [study.originalName || study.description, study.seriesDescription].filter((part) => part && part !== patient).join(', ');
  return (
    <>
      <div className="ws-tool"><button type="button" className="ws-cell" aria-label={t.back} onClick={onBack}><Glyph of="back" /></button><Tip>{t.back}</Tip></div>
      <div className="ws-identity" title={[patient, detail].filter(Boolean).join('. ')}>
        <h1>{patient}</h1>{detail && <p>{detail}</p>}
      </div>
    </>
  );
}

/**
 * From left to right: whose picture, which arrangement, how it is shown and back to how it
 * was at first, one step back.
 * Then, at the far end, what leaves the workspace. Every part has a fixed width, so a
 * control is in the same spot for every patient.
 */
export function TopBar({ study, state, dispatch, run, save, readOnly, canPlan, approval, steps, compare = null, onBack }) {
  const main = mainAction(state, { readOnly, canPlan, approval });
  const { volume, window: win, presets, filter } = state;
  const [darkest, brightest] = volume.valueRange;
  const share = (value) => (value - darkest) / (brightest - darkest);
  const icon = (id, props = {}) => (
    <div className="ws-tool">
      <button type="button" className="ws-cell" aria-label={nameOf(id)} onClick={() => run(id)} {...props}><Glyph of={id} /></button>
      <Tip keys={getCommand(id).key}>{nameOf(id)}</Tip>
    </div>
  );
  return (
    <header className="ws-top ws-tips">
      <Identity study={study} onBack={onBack} />
      <Line />
      {!volume.flat && (
        <>
          <div className="ws-layouts" role="radiogroup" aria-label={t.layouts}>
            {LAYOUT_COMMANDS.map((command) => (
              <div key={command.id} className="ws-tool"><button type="button" role="radio" aria-checked={!compare?.active && state.layout === command.action.layout} aria-label={nameOf(command.id)} className="ws-cell" onClick={() => run(command)}><Glyph of={command.id} size={22} /></button><Tip keys={command.key}>{nameOf(command.id)}</Tip></div>
            ))}
            {compare && <Beside compare={compare} run={run} />}
          </div>
          <Line />
        </>
      )}
      {volume.flat && compare && <><Beside compare={compare} run={run} /><Line /></>}
      <DropButton
        glyph="window"
        label={t.view.window}
        text={win.preset ? t.presets[win.preset] : t.custom}
        items={[
          ...Object.keys(presets).map((id) => ({ id, swatch: [-1, 1].map((side) => share(presets[id].center + ((side * presets[id].width) / 2))), name: t.presets[id], checked: win.preset === id, onPress: () => dispatch({ type: 'windowPreset', preset: id }) })),
          null,
          { id: 'invert', glyph: 'invert', name: nameOf('invert'), keys: getCommand('invert').key, onPress: () => run('invert') },
          { id: 'adjust', glyph: 'view', name: t.view.adjust, onPress: () => { if (state.panel !== 'view') dispatch({ type: 'panel', panel: 'view' }); } },
        ]}
      />
      {volume.flat && (
        <DropButton
          glyph="filter"
          label={t.view.filter}
          hint={t.view.filterHint}
          text={t.view.filters[filter]}
          items={FILTERS.map((id) => ({ id, name: t.view.filters[id], checked: filter === id, onPress: () => dispatch({ type: 'filter', filter: id }) }))}
        />
      )}
      {icon('resetViews')}
      {!readOnly && <><Line />{icon('undo', { disabled: !steps.past })}{icon('redo', { disabled: !steps.future })}</>}
      <div className="ws-top-end">
        {readOnly ? <span className="ws-save">{t.readOnly}</span> : (
          <span className={`ws-save is-${save.status}`} role="status">
            {['failed', 'conflict'].includes(save.status) && <Glyph of="warn" size={16} />}
            <span>{t.save[save.status]}</span>
            {save.status === 'failed' && <button type="button" className="ws-link" onClick={save.retry}>{t.save.retry}</button>}
            {save.status === 'conflict' && <button type="button" className="ws-link" onClick={save.reload}>{t.save.reload}</button>}
          </span>
        )}
        <Line />
        {icon('palette')}
        {!readOnly && (
          <div className="ws-tool">
            <button
              type="button"
              className="ws-cell"
              aria-label={nameOf('capture')}
              onClick={() => run('capture')}
            >
              <Glyph of="keyview" size={20} />
            </button>
            <Tip keys={getCommand('capture').key}>{nameOf('capture')}</Tip>
          </div>
        )}
        {!readOnly && (
          <div className="ws-tool">
            <button
              type="button"
              className="ws-cell"
              aria-label="Capture 2D Region"
              onClick={() => run('regionCapture')}
            >
              <Glyph of="capture" size={20} />
            </button>
            <Tip>Capture 2D Region</Tip>
          </div>
        )}
        {approval?.role === 'student' && <Submission approval={approval} save={save} open={() => { if (state.panel !== 'approval') dispatch({ type: 'panel', panel: 'approval' }); }} />}
        <button type="button" className={`ws-btn ws-report-open${main === 'report' ? ' is-plate' : ''}`} title={t.commands.report[1]} onClick={() => run('report')}>{nameOf('report')}</button>
      </div>
    </header>
  );
}

/** There only when this patient has something to compare with. */
const Beside = ({ compare, run }) => <div className="ws-tool"><button type="button" aria-pressed={compare.active} aria-label={nameOf('compare')} className="ws-cell" onClick={() => run('compare')}><Glyph of="compare" size={22} /></button><Tip keys={getCommand('compare').key}>{nameOf('compare')}</Tip></div>;

/** Sends a student's work, or says where it stands. The rest is in its panel. */
function Submission({ approval: { submission, submit }, save, open }) {
  const status = submission?.status;
  const sends = !status || status === 'revision_requested';
  const held = sends && holdBack(save.status);
  const name = status ? (status === 'revision_requested' ? t.approval.resend : t.approval.status[status]) : t.approval.send;
  return <button type="button" className="ws-btn ws-submit" data-status={status} disabled={Boolean(held)} title={held ? t.approval.held[held] : undefined} onClick={sends ? submit : open}><Glyph of="approval" size={18} /><span>{name}</span></button>;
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
export function StatusBar({ state, dispatch, run, readOnly, waiting = 0, saveScale, hover, hint: pointed, message, bare, onShow }) {
  const { volume, draft, keepTool, window: win, slab, orientation } = state;
  const reading = useSyncExternalStore(hover.subscribe, hover.get);
  const hidden = hiddenCount(state);
  const drawn = draft?.points.length || 0;
  const kind = kindDrawn(state);
  const needed = POINTS_NEEDED[kind] ? POINTS_NEEDED[kind] - drawn : 0;
  const hint = (state.seeding?.point && t.segment.working) || (state.seeking?.point && t.joint.seeking) || t.status.hints[kind]?.[Math.min(drawn, t.status.hints[kind].length - 1)] || (needed > 0 && t.status.pointsLeft(needed));
  // At rest there is no tool to explain. Where to begin is said until something was begun.
  const resting = kind === 'select' && !message && !hint;
  const doing = bare
    ? !onShow && <strong>{t.status.held}</strong>
    : resting
      ? !state.objects.length && (readOnly ? t.status.idleReadOnly : t.status.idle)
      : <><strong>{nameOf(kind)}</strong>{keepTool && ` (${t.status.keep})`}{/* What just happened comes before what the tool expects next. */}{message ? <span className="ws-message-line">{message.text ?? message}{message.undo && <> <button type="button" className="ws-link" onClick={() => run('undo')}>{t.clear.undo}</button></>}</span> : hint && `: ${hint}`}{reading?.keyed && <span className="ws-message-line">{t.status.keyed}</span>}</>;
  const warn = (text, glyph = 'warn', extra = null) => <span className="is-warn" title={text}><Glyph of={glyph} size={16} />{text}{extra}</span>;
  return (
    <footer className="ws-status">
      {pointed && <span className="ws-pointed"><strong>{pointed.name}</strong>{pointed.hint && `: ${pointed.hint}`}</span>}
      {!pointed && (reading?.refusal
        ? warn(reading.refusal)
        : <span role="status">{doing}</span>)}
      {onShow && warn(t.status.bare, 'eyeOff', <button type="button" className="ws-link" onClick={onShow}>{t.bar.show}</button>)}
      <TopMatter state={state} dispatch={dispatch} run={run} readOnly={readOnly} />
      {waiting > 0 && warn(t.status.waiting(waiting))}
      {orientation.mirrored && warn(t.status.mirrored)}
      {doubtsAbout(volume).map((text) => <React.Fragment key={text}>{warn(text)}</React.Fragment>)}
      {hidden > 0 && warn(t.status.hidden(hidden), 'eyeOff', <button type="button" className="ws-link" onClick={() => dispatch({ type: 'showAll' })}>{t.status.showAll}</button>)}
      <span className="ws-status-end">
        {volume.flat && <ScaleState volume={volume} readOnly={readOnly} run={run} saveScale={saveScale} />}
        {slab.thicknessMm > 0 && <span>{formatNumber(slab.thicknessMm, 1)} mm {slab.mode === 'max' ? 'MIP' : t.view.slabMean.toLowerCase()}</span>}
        {kind === 'window' && <span className="ws-levels">{t.status.levels(formatNumber(win.width, 0), formatNumber(win.center, 0))}</span>}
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
      <Glyph of={failing ? 'warn' : 'open'} size={16} /><span title={matterShown(first, state)}>{matterShown(first, state)}</span>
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
  ].filter(Boolean).map(([id, onPress]) => ({ id, name: t.menu[id], glyph: { aim: 'crosshairVisible', reset: 'resetViews' }[id] || id, onPress }));
  return <Menu label={t.menu.title} items={items} left={menu.x} top={menu.y} onClose={onClose} />;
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
      .filter((command) => command.id !== 'palette' && isAvailable(command, { readOnly, canPlan, flat }))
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

/** What people come for most, in the order of a case. Each starts right here. */
const TASKS = ['window', 'distance', 'implant', 'capture', 'report'];

export function ShortcutHelp({ state: { volume: { flat } }, readOnly, canPlan, run, onClose }) {
  const usable = COMMANDS.filter((command) => isAvailable(command, { readOnly, canPlan, flat }));
  const tasks = TASKS.map((id) => usable.find((command) => command.id === id)).filter(Boolean);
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
      <ul className="ws-list ws-tasks">
        {tasks.map((command) => (
          <li key={command.id} className="ws-row"><button type="button" className="ws-row-main" onClick={() => { onClose(); run(command); }}><Glyph of={command.id} size={18} /><span>{t.help.tasks[command.id]}</span><small>{t.help.how[command.id]}</small></button></li>
        ))}
      </ul>
      <div className="ws-help">
        {section(t.help.tools, usable.filter(({ kind }) => kind === 'tool'))}
        {section(t.help.actions, usable.filter(({ kind }) => kind !== 'tool'))}
        <h3>{t.help.keyboard}</h3>
        {t.keyboard.map(([input, effect]) => <div key={input} className="is-wide"><span>{effect}</span><kbd className="ws-key">{input}</kbd></div>)}
        <h3>{t.help.mouse}</h3>
        {t.mouse.map(([input, effect]) => <div key={input} className="is-wide"><span>{effect}</span><kbd className="ws-key">{input}</kbd></div>)}
      </div>
    </Dialog>
  );
}
