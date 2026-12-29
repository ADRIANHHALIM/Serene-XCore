import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import Glyph from './Glyph';
import GlassLens, { reflectPointer } from './GlassLens';
import Menu, { DropButton, Key } from './Menu';
import { availableOptions, optionFor } from '../commandOptions.mjs';
import { COMMANDS, getCommand } from '../toolRegistry.mjs';
import { clampZoom, hiddenCount, toothSitesOf } from '../state/workspaceState.mjs';
import { kindDrawn, POINTS_NEEDED } from '../state/measurements.mjs';
import { newId } from '../ids.mjs';
import { doubtsAbout, matterShown, nameOf as objectName, offeredScale, settle, valueOf } from '../describe.mjs';
import { mainAction, openMatters } from '../state/guidance.mjs';
import { holdBack } from '../state/approval.mjs';
import { FILTERS } from '../volume/radiograph.mjs';
import { formatNumber, t } from '../strings.id.mjs';

const nameOf = (id) => optionFor(id).name;
const LAYOUT_COMMANDS = COMMANDS.filter(({ action }) => action?.type === 'layout');
const Line = () => <i className="ws-sep" aria-hidden="true" />;

function moveLayout(event) {
  const step = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[event.key];
  if (!step) return;
  event.preventDefault();
  event.stopPropagation();
  const buttons = [...event.currentTarget.querySelectorAll('[role="radio"]')];
  const next = buttons[(buttons.indexOf(event.target) + step + buttons.length) % buttons.length];
  next.focus();
  next.click();
}

export function Identity({ study, onBack, flat, children }) {
  const patient = study.patient?.name || study.patientName || t.noPatient;
  const detail = [study.originalName || study.description, study.seriesDescription].filter((part) => part && part !== patient).join(', ');
  return (
    <div className="ws-study">
      <div className="ws-tool"><button type="button" className="ws-cell" aria-label={t.back} data-tip="" onClick={onBack}><Glyph of="back" /></button></div>
      <div className="ws-identity">
        <h1 data-tip={patient} data-tip-clipped="">{patient}</h1>
        <div className="ws-meta">
          <p><span>{flat ? t.toolbar.picture : t.toolbar.scan}</span>{detail && <span data-tip={detail} data-tip-clipped="">{detail}</span>}</p>
          {children}
        </div>
      </div>
    </div>
  );
}

export function TopBar({ study, state, dispatch, run, save, readOnly, canPlan, approval, focusMode, children, onBack }) {
  const main = mainAction(state, { readOnly, canPlan, approval });
  const icon = (id, props = {}) => (
    <div className="ws-tool">
      <button type="button" className="ws-cell" aria-label={nameOf(id)} data-tip="" data-tip-keys={getCommand(id).key} onClick={() => run(id)} {...props}><Glyph of={optionFor(id).glyph} /></button>
    </div>
  );
  return (
    <header className="ws-top ws-tips">
      <Identity study={study} onBack={onBack} flat={state.volume.flat}>
        {readOnly ? <span className="ws-save">{t.readOnly}</span> : (
          <span className={`ws-save is-${save.status}`} role="status">
            {['failed', 'conflict'].includes(save.status) && <Glyph of="warn" size={16} />}
            <span>{t.save[save.status]}</span>
            {save.status === 'failed' && <button type="button" className="ws-link" onClick={save.retry}>{t.save.retry}</button>}
            {save.status === 'conflict' && <button type="button" className="ws-link" onClick={save.reload}>{t.save.reload}</button>}
          </span>
        )}
      </Identity>
      {focusMode ? (
        <div className="ws-in-hand"><Glyph of={kindDrawn(state)} />{nameOf(kindDrawn(state))}</div>
      ) : children}
      <div className="ws-top-end">
        <div className="ws-utilities" onPointerMove={reflectPointer}>
          {icon('palette')}
          <div className="ws-tool">
            <button type="button" className="ws-cell ws-focus" data-tip="" data-tip-keys={getCommand('focusMode').key} aria-pressed={focusMode}
              aria-label={focusMode ? t.toolbar.exitFocus : nameOf('focusMode')} onClick={() => run('focusMode')}>
              <Glyph of={focusMode ? 'exitFocus' : 'focusMode'} />
              {focusMode && <span>{t.toolbar.exitFocus}</span>}
            </button>
          </div>
          {!focusMode && !readOnly && <>{icon('capture')}{icon('regionCapture')}</>}
        </div>
        {!focusMode && approval?.role === 'student' && <Submission approval={approval} save={save} open={() => { if (state.panel !== 'approval') dispatch({ type: 'panel', panel: 'approval' }); }} />}
        {!focusMode && <button type="button" className={`ws-btn ws-report-open${main === 'report' ? ' is-plate' : ''}`} data-tip="" data-tip-keys={getCommand('report').key} aria-label={nameOf('report')} onClick={() => run('report')}><Glyph of="report" size={18} /><span>{nameOf('report')}</span></button>}
      </div>
    </header>
  );
}

// The controls in this row operate on the image directly above them.
function LayoutControls({ state, run, compare }) {
  const layout = LAYOUT_COMMANDS.find(({ action }) => action.layout === state.layout);
  return (
    <div className="ws-adjust">
      <DropButton
        className="is-drop ws-layout-picker"
        glyph={layout?.id}
        label={t.layouts}
        text={layout && t.toolbar.labels[layout.id]}
        items={LAYOUT_COMMANDS.map((command) => ({
          id: command.id, glyph: command.id, name: nameOf(command.id), keys: command.key,
          checked: !compare?.active && command === layout, onPress: () => run(command),
        }))}
      />
      <div className="ws-layouts" onPointerMove={reflectPointer} role="radiogroup" aria-label={t.layouts} onKeyDown={moveLayout}>
        {state.glass && <GlassLens selection={compare?.active ? null : state.layout} target="[aria-checked=true]" />}
        {LAYOUT_COMMANDS.map((command) => (
          <div key={command.id} className="ws-tool">
            <button type="button" role="radio" aria-checked={!compare?.active && layout === command}
              tabIndex={(layout ?? LAYOUT_COMMANDS[0]) === command ? 0 : -1}
              aria-label={nameOf(command.id)} aria-keyshortcuts={command.key} data-tip={t.toolbar.labels[command.id]} data-tip-keys={command.key} className="ws-cell" onClick={() => run(command)}>
              <Glyph of={command.id} size={22} />
              <span>{t.toolbar.labels[command.id]}</span>
            </button>
          </div>
        ))}
      </div>
      {compare && <Beside compare={compare} run={run} />}
    </div>
  );
}

function ImageControls({ state, dispatch, run, compare }) {
  const { volume, window: win, presets, filter } = state;
  const [darkest, brightest] = volume.valueRange;
  const share = (value) => (value - darkest) / (brightest - darkest);
  return (
    <div className="ws-adjust ws-display">
      {volume.flat && !compare?.active && <ZoomControl state={state} dispatch={dispatch} />}
      {!volume.flat && (
        <button type="button" className="ws-cell" aria-pressed={state.crosshairVisible}
          aria-label={nameOf('crosshairVisible')} aria-keyshortcuts="x"
          data-tip={state.crosshairVisible ? t.toolbar.hideLines : t.toolbar.showLines} data-tip-keys="x" onClick={() => run('crosshairVisible')}>
          <Glyph of="crosshairVisible" size={18} />
        </button>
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
      {volume.flat && <FilterControl filter={filter} dispatch={dispatch} />}
      <button type="button" className="ws-cell" aria-label={nameOf('resetViews')}
        data-tip="" data-tip-keys={getCommand('resetViews').key} onClick={() => run('resetViews')}>
        <Glyph of="resetViews" size={18} />
      </button>
    </div>
  );
}

// An applied display filter remains identifiable and reversible even in focus mode.
function FilterControl({ filter, dispatch }) {
  return (
    <DropButton
      className={filter === 'none' ? 'is-drop' : 'is-drop is-filtered'}
      glyph="filter"
      label={t.view.filter}
      hint={t.view.filterHint}
      text={t.view.filters[filter]}
      items={FILTERS.map((id) => ({
        id, name: t.view.filters[id], checked: filter === id,
        onPress: () => dispatch({ type: 'filter', filter: id }),
      }))}
    />
  );
}

/** There only when this patient has something to compare with. */
const Beside = ({ compare, run }) => <div className="ws-tool"><button type="button" aria-pressed={compare.active} aria-label={nameOf('compare')} data-tip="" className="ws-cell" onClick={() => run('compare')}><Glyph of="compare" size={22} /></button></div>;

/** Sends a student's work, or says where it stands. The rest is in its panel. */
function Submission({ approval: { submission, submit }, save, open }) {
  const status = submission?.status;
  const sends = !status || status === 'revision_requested';
  const held = sends && holdBack(save.status);
  const name = status ? (status === 'revision_requested' ? t.approval.resend : t.approval.status[status]) : t.approval.send;
  return <button type="button" className="ws-btn ws-submit" data-status={status} disabled={Boolean(held)} data-tip={held ? t.approval.held[held] : name} onClick={sends ? submit : open}><Glyph of="approval" size={18} /><span>{name}</span></button>;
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
export function StatusBar({ state, dispatch, run, readOnly, waiting = 0, saveScale, hover, hint: pointed, message, bare, onShow, compare, focusMode }) {
  const { volume, draft, keepTool, window: win, slab, orientation } = state;
  const reading = useSyncExternalStore(hover.subscribe, hover.get);
  const hidden = hiddenCount(state);
  const drawn = draft?.points.length || 0;
  const kind = kindDrawn(state);
  const needed = POINTS_NEEDED[kind] ? POINTS_NEEDED[kind] - drawn : 0;
  const hint = (state.seeding?.point && t.segment.working) || (state.seeking?.point && t.joint.seeking) || t.status.hints[kind]?.[Math.min(drawn, t.status.hints[kind].length - 1)] || (needed > 0 && t.status.pointsLeft(needed));
  // Leave the feedback area quiet until a tool, a reading or a warning needs it.
  const resting = kind === 'select' && !hint;
  const inlineIssue = state.layout === 'tmj' && !state.maximized && !compare?.active && state.jointSearchIssue;
  const notification = inlineIssue && t.joint[inlineIssue] === message ? null : message;
  const doing = bare
    ? !onShow && <strong>{t.status.held}</strong>
    : notification
      ? <>{notification.text ?? notification}{notification.undo && <> <button type="button" className="ws-link" onClick={() => run('undo')}>{t.clear.undo}</button></>}</>
      : !resting && <><strong>{nameOf(kind)}</strong>{keepTool && ` (${t.status.keep})`}{hint && `: ${hint}`}{reading?.keyed && <span className="ws-message-line">{t.status.keyed}</span>}</>;
  const warn = (text, glyph = 'warn', extra = null) => <span className="is-warn" data-tip={text} data-tip-clipped=""><Glyph of={glyph} size={16} />{text}{extra}</span>;
  return (
    <footer className="ws-status">
      {focusMode ? volume.flat && (
        <div className="ws-adjust">
          {!compare?.active && <ZoomControl state={state} dispatch={dispatch} />}
          {state.filter !== 'none' && <FilterControl filter={state.filter} dispatch={dispatch} />}
        </div>
      ) : volume.flat
        ? <ImageControls state={state} dispatch={dispatch} run={run} compare={compare} />
        : <LayoutControls state={state} run={run} compare={compare} />}
      <div className="ws-feedback">
        {pointed && <span className="ws-pointed"><strong>{pointed.name}</strong>{pointed.hint && `: ${pointed.hint}`}</span>}
        {!pointed && (reading?.refusal
          ? warn(reading.refusal)
          : <span role="status">{doing}</span>)}
        {onShow && warn(t.status.bare, 'eyeOff', <button type="button" className="ws-link" onClick={onShow}>{t.bar.show}</button>)}
        <TopMatter bare={bare} comparing={compare?.active} state={state} dispatch={dispatch} run={run} readOnly={readOnly} />
        {waiting > 0 && warn(t.status.waiting(waiting))}
        {orientation.mirrored && warn(t.status.mirrored)}
        {doubtsAbout(volume).map((text) => <React.Fragment key={text}>{warn(text)}</React.Fragment>)}
        {hidden > 0 && warn(t.status.hidden(hidden), 'eyeOff', <button type="button" className="ws-link" onClick={() => dispatch({ type: 'showAll' })}>{t.status.showAll}</button>)}
      </div>
      <span className="ws-status-end">
        {volume.flat && <ScaleState volume={volume} readOnly={readOnly} run={run} saveScale={saveScale} />}
        {slab.thicknessMm > 0 && <span>{formatNumber(slab.thicknessMm, 1)} mm {slab.mode === 'max' ? 'MIP' : t.view.slabMean.toLowerCase()}</span>}
        {kind === 'window' && <span className="ws-levels">{t.status.levels(formatNumber(win.width, 0), formatNumber(win.center, 0))}</span>}
        <span className="ws-reading">{reading && (reading.outside ? t.status.outside : reading.value !== null && `${t.status.grey} ${formatNumber(reading.value, 0)}`)}</span>
      </span>
      {!focusMode && !volume.flat && <ImageControls state={state} dispatch={dispatch} run={run} compare={compare} />}
    </footer>
  );
}

// Percent is relative to fit, separate from physical calibration. Fit preserves
// orientation, display filter, window and all annotations.
function ZoomControl({ state: { volume, view: { zoom } }, dispatch }) {
  const step = (factor, glyph, label) => {
    const next = clampZoom(zoom * factor);
    return (
      <button type="button" aria-label={label} data-tip="" disabled={next === zoom} onClick={() => dispatch({ type: 'view', zoom: next })}>
        <Glyph of={glyph} size={16} />
      </button>
    );
  };
  const fit = () => dispatch({ type: 'view', zoom: 1, centre: [(volume.dimensions[0] - 1) / 2, (volume.dimensions[1] - 1) / 2, 0] });
  return (
    <div className="ws-zoom" role="group" aria-label={nameOf('zoom')}>
      {step(1 / 1.25, 'minus', t.toolbar.zoomOut)}
      <button type="button" aria-label={t.toolbar.fit} data-tip="" onClick={fit}>{formatNumber(zoom * 100, 0)}%</button>
      {step(1.25, 'plus', t.toolbar.zoomIn)}
    </div>
  );
}

/** One sentence, the worst one; the others are a press away. */
function TopMatter({ state, dispatch, run, readOnly, bare, comparing }) {
  const matters = useMemo(() => openMatters(state, { bare, comparing }).filter(({ tone }) => !readOnly || tone === 'fail'), [readOnly, state, bare, comparing]);
  if (!matters.length) return null;
  const [first, ...others] = matters;
  const failing = first.tone === 'fail';
  const [action] = first.actions;
  return (
    <span className={`ws-top-matter${failing ? ' is-warn' : ''}`}>
      <Glyph of={failing ? 'warn' : 'open'} size={16} /><span data-tip={matterShown(first, state)} data-tip-clipped="">{matterShown(first, state)}</span>
      {!readOnly && action && <button type="button" className="ws-link" onClick={() => settle(first, action, { dispatch, run, flat: state.volume.flat })}>{t.settle[action]}</button>}
      {others.length > 0 && <button type="button" className="ws-link" onClick={() => { if (state.panel !== 'case') dispatch({ type: 'panel', panel: 'case' }); }}>{t.status.more(others.length)}</button>}
    </span>
  );
}

/** How far a length on this picture can be trusted, in a few words. */
function ScaleState({ volume, readOnly, run, saveScale }) {
  const { scale } = volume;
  const offer = readOnly ? null : offeredScale(volume);
  const accuracy = !scale ? 'none' : scale.upright ? 'upright' : scale.exact ? 'exact' : 'about';
  return (
    <span className="ws-scale-state" data-tip={t.status.scaleTip[accuracy]}>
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
    dispatch({ type: 'tool', tool, variant: optionFor(tool).variant, stay: true });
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
    const commands = availableOptions({ readOnly, canPlan, flat })
      .filter(({ id, terms }) => id !== 'palette' && fits(terms))
      .map(({ id, glyph, name, keys, command, variant }) => ({ id, glyph, name, keys, go: () => run(command, variant) }));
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
        <Glyph of="palette" size={20} />
        <input type="search" autoFocus role="combobox" aria-expanded="true" aria-controls="ws-commands" aria-activedescendant={current ? `ws-command-${current.id}` : undefined} aria-label={t.palette.placeholder} placeholder={t.palette.placeholder} value={query} onChange={(event) => { setQuery(event.target.value); setActive(0); }} onKeyDown={onKeyDown} />
        <form method="dialog"><button className="ws-btn is-icon is-quiet" aria-label={t.help.close}><Glyph of="close" size={18} /></button></form>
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
  const usable = availableOptions({ readOnly, canPlan, flat });
  const tasks = TASKS.map((id) => usable.find((option) => option.id === id)).filter(Boolean);
  const section = (title, commands) => (
    <>
      <h3>{title}</h3>
      {commands.map(({ id, name, keys, hint }) => {
        const label = <><span>{name}</span>{keys && <Key of={keys} />}</>;
        return hint ? (
          <details key={id}>
            <summary>{label}</summary>
            <p>{hint}</p>
            {id === 'joint' && <><p>{t.bar.spacesHint}</p><p>{t.bar.whereHint}</p></>}
            {id === 'implant' && <><p>{t.bar.topHint}</p>{flat && <p>{t.bar.projection}</p>}</>}
          </details>
        ) : <div key={id}>{label}</div>;
      })}
    </>
  );
  return (
    <Dialog label={t.help.title} onClose={onClose}>
      <div className="ws-dialog-head">
        <h2>{t.help.title}</h2>
        <form method="dialog"><button className="ws-btn is-icon" aria-label={t.help.close}><Glyph of="close" size={16} /></button></form>
      </div>
      <ul className="ws-list ws-tasks">
        {tasks.map(({ id, name, glyph, command }) => (
          <li key={id} className="ws-row"><button type="button" className="ws-row-main" onClick={() => { onClose(); run(command); }}><Glyph of={glyph} size={18} /><span>{name}</span><small>{t.help.how[id]}</small></button></li>
        ))}
      </ul>
      <div className="ws-help">
        {!readOnly && <p className="is-wide ws-note">{t.help.cycle}</p>}
        {section(t.help.tools, usable.filter(({ command }) => command.kind === 'tool'))}
        {section(t.help.actions, usable.filter(({ command }) => command.kind !== 'tool'))}
        <h3>{t.help.keyboard}</h3>
        {t.keyboard.map(([input, effect]) => <div key={input} className="is-wide"><span>{effect}</span><kbd className="ws-key">{input}</kbd></div>)}
        <h3>{t.help.mouse}</h3>
        {t.mouse.map(([input, effect]) => <div key={input} className="is-wide"><span>{effect}</span><kbd className="ws-key">{input}</kbd></div>)}
      </div>
    </Dialog>
  );
}
