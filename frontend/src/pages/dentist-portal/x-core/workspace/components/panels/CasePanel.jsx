import React, { useMemo } from 'react';
import Glyph from '../Glyph';
import { matterShown, nameOf, settle, valueOf } from '../../describe.mjs';
import { mainAction, openMatters } from '../../state/guidance.mjs';
import { usePointing } from '../../state/pointed';
import { SEGMENT_COLOURS } from '../../state/workspaceState.mjs';
import { isAbout } from '../../volume/radiograph.mjs';
import { formatMm, t } from '../../strings.id.mjs';

const copy = t.casePanel;
const ORDER = ['implant', 'nerve', 'arch', 'joint', 'segment', 'distance', 'path', 'angle', 'axes', 'perio', 'probe', 'ellipse', 'region', 'brush', 'arrow', 'text', 'shape', 'keyview'];

/** What the case holds, one line each. How a thing is set lives beside the thing itself. */
export default function CasePanel({ state, dispatch, readOnly, canPlan, run }) {
  const { objects, hiddenIds, selectedId, volume } = state;
  const listed = useMemo(() => [...objects].sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind)), [objects]);
  const groups = useMemo(() => {
    const map = new Map();
    for (const obj of listed) {
      const key = obj.collaboration?.createdByName || '';
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(obj);
    }
    return [...map.entries()];
  }, [listed]);
  const hasMultipleAuthors = groups.filter(([name]) => Boolean(name)).length > 1;
  const matters = useMemo(() => openMatters(state), [state]);
  const general = readOnly ? [] : matters.filter(({ about }) => !about);
  // In the panoramic layout this is where a plan begins; the implant layout has the key in its own empty picture.
  const planning = state.layout === 'arch' && mainAction(state, { readOnly, canPlan }) === 'implant';
  const starts = [['distance', objects.length === 0], ['implant', canPlan && (!volume.flat || volume.scale)]].filter(([, usable]) => usable && !readOnly);

  return (
    <>
      {general.length > 0 && (
        <ul className="ws-general">
          {general.map((matter) => (
            <li key={matter.id} title={matterShown(matter, state)}>
              <Glyph of="open" size={16} /><span>{copy.general[matter.id]}</span>
              {matter.actions.map((action) => <button key={action} type="button" className="ws-btn is-small" onClick={() => settle(matter, action, { dispatch, run, flat: volume.flat })}>{t.settle[action]}</button>)}
            </li>
          ))}
        </ul>
      )}
      {(objects.length === 0 || planning) && (
        <div className="ws-start">
          {objects.length === 0 && <p className="ws-note">{readOnly ? copy.emptyReadOnly : copy.empty}</p>}
          {starts.map(([id]) => <button key={id} type="button" className={`ws-btn${id === 'implant' && planning ? ' is-plate' : ''}`} onClick={() => run(id)}><Glyph of={id} size={18} />{copy.start[id]}</button>)}
        </div>
      )}
      {hasMultipleAuthors ? (
        groups.map(([authorName, items]) => (
          <div key={authorName || '__unattributed__'} style={{ marginBottom: 8 }}>
            {authorName && (
              <div style={{ padding: '6px 12px 2px', fontSize: 11, fontWeight: 600, opacity: 0.72, letterSpacing: '0.02em' }}>
                {authorName}
              </div>
            )}
            <ul className="ws-list">
              {items.map((object) => {
                const own = matters.filter(({ about }) => about === object.id);
                return (
                  <Row
                    key={object.id}
                    object={object}
                    name={nameOf(object, objects)}
                    value={valueOf(object, volume)}
                    matter={own[0]}
                    about={isAbout(volume)}
                    meaning={own.map((matter) => matterShown(matter, state)).join(' ')}
                    hidden={hiddenIds.includes(object.id)}
                    selected={object.id === selectedId}
                    fixed={readOnly || (['implant', 'nerve'].includes(object.kind) && !canPlan)}
                    dispatch={dispatch}
                  />
                );
              })}
            </ul>
          </div>
        ))
      ) : (
        <ul className="ws-list">
          {listed.map((object) => {
            const own = matters.filter(({ about }) => about === object.id);
            return (
              <Row
                key={object.id}
                object={object}
                name={nameOf(object, objects)}
                value={valueOf(object, volume)}
                matter={own[0]}
                about={isAbout(volume)}
                meaning={own.map((matter) => matterShown(matter, state)).join(' ')}
                hidden={hiddenIds.includes(object.id)}
                selected={object.id === selectedId}
                fixed={readOnly || (['implant', 'nerve'].includes(object.kind) && !canPlan)}
                dispatch={dispatch}
              />
            );
          })}
        </ul>
      )}
    </>
  );
}

function Row({ object, name, value, matter, about, meaning, hidden, selected, fixed, dispatch }) {
  const { id, kind, locked } = object;
  const [lit, pointing] = usePointing(id);
  const { createdByName, updatedByName, createdById, updatedById } = object.collaboration || {};
  const attribution = [
    createdByName && `Dibuat oleh ${createdByName}`,
    updatedByName && updatedById !== createdById && `Diedit oleh ${updatedByName}`,
  ].filter(Boolean).join(' · ');
  const failing = matter?.tone === 'fail';
  const act = (glyph, label, onClick, props = {}) => (
    <button type="button" className="ws-btn is-icon is-quiet" aria-label={`${label}: ${name}`} title={label} onClick={onClick} {...props}><Glyph of={glyph} size={16} /></button>
  );
  return (
    <li className={`ws-row${selected ? ' is-selected' : ''}${hidden ? ' is-hidden' : ''}${lit ? ' is-lit' : ''}`} {...pointing} data-matter={matter ? matter.tone || 'open' : undefined}>
      <button type="button" className="ws-row-main" title={meaning || `${name}. ${t.bar.goTo}`} aria-current={selected || undefined} aria-label={[name, value, meaning].filter(Boolean).join('. ')} onClick={() => dispatch({ type: 'focus', id })}>
        <Glyph of={kind} size={16} style={kind === 'segment' ? { color: SEGMENT_COLOURS[object.colour % SEGMENT_COLOURS.length] } : undefined} /><span>{name}
          {attribution && <small className="ws-result-author">{attribution}</small>}
        </span>
        {/* A broken limit is the number that matters now; the size is in the bar. */}
        <output className={failing ? 'is-fail' : ''}>{failing && Number.isFinite(matter.value) ? formatMm(matter.value, about) : value}</output>
        {matter && <Glyph of={failing ? 'warn' : 'open'} size={16} className={failing ? 'is-fail' : 'is-open'} />}
      </button>
      <span className="ws-row-acts">
        {kind !== 'keyview' && kind !== 'arch' && act(hidden ? 'eyeOff' : 'eye', hidden ? t.bar.show : t.bar.hide, () => dispatch({ type: 'toggleHidden', id }), { 'aria-pressed': hidden })}
        {!fixed && kind !== 'shape' && act('lock', locked ? t.bar.unlock : t.bar.lock, () => dispatch({ type: 'update', id, patch: { locked: !locked } }), { 'aria-pressed': locked })}
        {!fixed && !locked && kind !== 'shape' && act('trash', t.bar.remove, () => dispatch({ type: 'delete', id }))}
      </span>
    </li>
  );
}
