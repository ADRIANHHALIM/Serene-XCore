import React, { useCallback, useState } from 'react';
import Glyph from './Glyph';
import Menu, { Tip } from './Menu';
import { getCommand, isAvailable, RAIL_MODES, TOOL_GROUPS } from '../toolRegistry.mjs';
import { kindDrawn, toolFor } from '../state/measurements.mjs';
import { t } from '../strings.id.mjs';

export const PLAN_TOOLS = ['nerve', 'implant'];
const nameOf = (kind) => t.commands[kind]?.[0] || t.kinds[kind];
const hintOf = (kind) => t.commands[kind]?.[1] || t.bar.variantHints[toolFor(kind).variant];
/** A second way of using a tool is the same key pressed again. */
const keysOf = (kind) => { const { tool } = toolFor(kind); const { key } = getCommand(tool); return tool === kind ? key : `${key} ${key}`; };

/**
 * Tools on the left. Every place shows one tool and selects it with one press; a small
 * mark at its edge unfolds the rest of the family, with names and keys. Pressing a tool
 * that is already in hand unfolds them as well, so they can be found without knowing.
 */
export default function ToolRail({ state, dispatch, run, readOnly, canPlan, bare, onHint }) {
  const { railNames } = state;
  const [open, setOpen] = useState(null); // { family, anchor }
  const close = useCallback(() => setOpen(null), []);
  const usable = (kind) => {
    const { tool } = toolFor(kind);
    return isAvailable(getCommand(tool), { readOnly, flat: state.volume.flat }) && (canPlan || !PLAN_TOOLS.includes(tool));
  };
  const take = (kind) => { const { tool, variant } = toolFor(kind); run(tool, variant); };
  const explain = (kind) => ({ onPointerEnter: () => onHint({ name: nameOf(kind), hint: hintOf(kind) }), onPointerLeave: () => onHint(null) });

  const place = (family) => {
    const inHand = family.includes(kindDrawn(state)) && !bare;
    const shown = [inHand && kindDrawn(state), state.lastUsed[family[0]]].find((kind) => family.includes(kind)) || family[0];
    const many = family.length > 1;
    const unfold = (event) => {
      const tool = event.currentTarget.closest('.ws-tool');
      setOpen(open?.family === family ? null : { family, anchor: tool.querySelector('.ws-cell'), box: tool.getBoundingClientRect() });
    };
    return (
      <div key={family[0]} className="ws-tool" data-tool={shown} {...explain(shown)}>
        <button
          type="button"
          className="ws-cell"
          aria-label={nameOf(shown)}
          aria-pressed={inHand}
          onClick={(event) => (many && inHand ? unfold(event) : take(shown))}
          onContextMenu={(event) => { event.preventDefault(); if (many) unfold(event); }}
          onKeyDown={(event) => { if (many && event.key === 'ArrowRight') { event.preventDefault(); unfold(event); } }}
        >
          <Glyph of={shown} size={22} />{railNames && <span>{t.short[shown]}</span>}
        </button>
        {many && <button type="button" className="ws-more" tabIndex={-1} aria-label={t.moreLike(nameOf(shown))} aria-haspopup="menu" aria-expanded={open?.family === family} onClick={unfold}><Glyph of="more" size={9} /></button>}
        {!railNames && <Tip keys={keysOf(shown)}>{nameOf(shown)}</Tip>}
      </div>
    );
  };

  const mode = (id) => (
    <div key={id} className="ws-tool is-mode" {...explain(id)}>
      <button type="button" className="ws-cell" aria-label={nameOf(id)} aria-pressed={id === 'peek' ? bare : state[id]} onClick={() => run(id)}>
        <Glyph of={id} size={22} />{railNames && <span>{t.short[id]}</span>}
      </button>
      {!railNames && <Tip keys={getCommand(id).key}>{nameOf(id)}</Tip>}
    </div>
  );

  const groups = TOOL_GROUPS
    .map(({ id, families }) => ({ id, families: families.map((family) => family.filter(usable)).filter((family) => family.length > 0) }))
    .filter(({ families }) => families.length > 0);
  return (
    <nav className="ws-rail ws-tips" aria-label={t.rail}>
      {groups.map(({ id, families }) => <div key={id} role="group" aria-label={t.groups[id]}>{families.map(place)}</div>)}
      <div role="group" aria-label={t.groups.modes}>{RAIL_MODES.filter((id) => isAvailable(getCommand(id), { readOnly, flat: state.volume.flat })).map(mode)}</div>
      <button type="button" className="ws-rail-names" aria-expanded={railNames} aria-label={railNames ? t.hideNames : t.showNames} title={railNames ? t.hideNames : t.showNames} onClick={() => dispatch({ type: 'railNames' })}><Glyph of="more" size={12} /></button>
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
