import React, { useCallback, useState } from 'react';
import Glyph from './Glyph';
import Menu, { Tip } from './Menu';
import { getCommand, isAvailable, RAIL_MODES, TOOL_GROUPS } from '../toolRegistry.mjs';
import useHand from '../copilot/useHand';
import { kindDrawn, toolFor } from '../state/measurements.mjs';
import { t } from '../strings.id.mjs';

export const PLAN_TOOLS = ['nerve', 'implant'];
const nameOf = (kind) => t.commands[kind]?.[0] || t.kinds[kind];
const hintOf = (kind) => t.commands[kind]?.[1] || t.bar.variantHints[toolFor(kind).variant];
/** A second way of using a tool is the same key pressed again. */
const keysOf = (kind) => { const { tool } = toolFor(kind); const { key } = getCommand(tool); return tool === kind ? key : `${key} ${key}`; };

/**
 * Tools on the left, as signs. The one that is pointed at says its name in a small tip;
 * who wants all names at once can pin them. Every place shows one tool and selects it
 * with one press; a small mark at its edge unfolds the rest of the family. Pressing a tool
 * that is already in hand unfolds them as well, so they can be found without knowing.
 */
export default function ToolRail({ state, dispatch, run, readOnly, canPlan, bare }) {
  const { railNames } = state;
  const agents = useHand((hand) => hand?.tool ?? null); // the tool the assistant is using, beside the person's own
  const [open, setOpen] = useState(null); // { family, anchor }
  const close = useCallback(() => setOpen(null), []);
  const usable = (kind) => {
    const { tool } = toolFor(kind);
    return isAvailable(getCommand(tool), { readOnly, flat: state.volume.flat }) && (canPlan || !PLAN_TOOLS.includes(tool));
  };
  const take = (kind) => { const { tool, variant } = toolFor(kind); run(tool, variant); };

  const place = (family) => {
    const inHand = family.includes(kindDrawn(state)) && !bare;
    const shown = [inHand && kindDrawn(state), state.lastUsed[family[0]]].find((kind) => family.includes(kind)) || family[0];
    const many = family.length > 1;
    const unfold = (event) => {
      const tool = event.currentTarget.closest('.ws-tool');
      setOpen(open?.family === family ? null : { family, anchor: tool.querySelector('.ws-cell'), box: tool.getBoundingClientRect() });
    };
    return (
      <div key={family[0]} className={`ws-tool${family.includes(agents) ? ' is-agent' : ''}`} data-tool={shown} data-kinds={family.join(' ')}>
        <button
          type="button"
          className="ws-cell"
          aria-label={nameOf(shown)}
          aria-pressed={inHand}
          onClick={(event) => (many && inHand ? unfold(event) : take(shown))}
          onContextMenu={(event) => { event.preventDefault(); if (many) unfold(event); }}
          onKeyDown={(event) => { if (many && event.key === 'ArrowRight') { event.preventDefault(); unfold(event); } }}
        >
          <Glyph of={family.includes(agents) ? agents : shown} size={railNames ? 20 : 22} />{railNames && <span>{t.short[shown]}</span>}
        </button>
        {many && <button type="button" className="ws-more" tabIndex={-1} aria-label={t.moreLike(nameOf(shown))} title={railNames ? t.moreLike(nameOf(shown)) : undefined} aria-haspopup="menu" aria-expanded={open?.family === family} onClick={unfold}><Glyph of="more" size={9} /></button>}
        {!railNames && <Tip keys={keysOf(shown)}>{nameOf(shown)}</Tip>}
      </div>
    );
  };

  // Drawings are either shown or not, like the lines; what is on carries a tick.
  const isOn = (id) => (id === 'peek' ? !bare : state[id]);
  const mode = (id) => (
    <div key={id} className="ws-tool is-mode">
      <button type="button" className="ws-cell" aria-label={nameOf(id)} aria-pressed={isOn(id)} onClick={() => run(id)}>
        <Glyph of={id === 'peek' && !bare ? 'eye' : id} size={railNames ? 20 : 22} />{railNames && <><span>{t.short[id]}</span><i className="ws-tick">{isOn(id) && <Glyph of="pass" size={12} />}</i></>}
      </button>
      {!railNames && <Tip keys={getCommand(id).key}>{nameOf(id)}</Tip>}
    </div>
  );

  const groups = TOOL_GROUPS
    .map(({ id, families }) => ({ id, families: families.map((family) => family.filter(usable)).filter((family) => family.length > 0) }))
    .filter(({ families }) => families.length > 0);
  return (
    <nav className="ws-rail is-tools ws-tips" aria-label={t.rail}>
      {groups.map(({ id, families }) => <div key={id} role="group" aria-label={t.groups[id]}>{families.map(place)}</div>)}
      <div role="group" aria-label={t.groups.modes}>{RAIL_MODES.filter((id) => isAvailable(getCommand(id), { readOnly, flat: state.volume.flat })).map(mode)}</div>
      <button type="button" className="ws-rail-names" aria-expanded={railNames} aria-label={railNames ? t.hideNames : t.showNames} title={railNames ? t.hideNames : t.showNames} onClick={() => dispatch({ type: 'railNames' })}><Glyph of="more" size={12} />{railNames && <span>{t.fold}</span>}</button>
      {open && (
        <Menu
          label={t.moreLike(nameOf(open.family[0]))}
          left={open.box.right + 2}
          top={open.box.top}
          anchor={open.anchor}
          onClose={close}
          items={[
            ...open.family.map((kind) => ({ id: kind, glyph: kind, name: nameOf(kind), keys: keysOf(kind), hint: hintOf(kind), checked: kindDrawn(state) === kind, onPress: () => take(kind) })),
            ...(open.family.includes('zoom') ? [null, { id: 'resetViews', glyph: 'resetViews', name: nameOf('resetViews'), keys: getCommand('resetViews').key, hint: hintOf('resetViews'), onPress: () => run('resetViews') }] : []),
          ]}
        />
      )}
    </nav>
  );
}
