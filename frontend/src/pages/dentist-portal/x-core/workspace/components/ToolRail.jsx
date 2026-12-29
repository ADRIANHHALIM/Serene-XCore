import React, { useCallback, useState } from 'react';
import Glyph from './Glyph';
import GlassLens, { reflectPointer } from './GlassLens';
import Menu, { openMenuByArrow } from './Menu';
import { getCommand, isAvailable, RAIL_MODES, TOOL_GROUPS } from '../toolRegistry.mjs';
import useHand from '../copilot/useHand';
import { kindDrawn } from '../state/measurements.mjs';
import { clearable } from '../state/workspaceState.mjs';
import { t } from '../strings.id.mjs';
import { optionFor } from '../commandOptions.mjs';

const nameOf = (id) => optionFor(id).name;
const hintOf = (id) => optionFor(id).hint;
const keysOf = (id) => optionFor(id).keys;

// Keep the last used member visible. Primary action and variant picker have separate targets.
export default function ToolRail({ state, run, readOnly, canPlan, bare, steps }) {
  const agents = useHand((hand) => hand?.tool ?? null); // the tool the assistant is using, beside the person's own
  const [open, setOpen] = useState(null); // { id, anchor }: a family by its first member, or 'clear'
  const close = useCallback(() => setOpen(null), []);
  const usable = (kind) => isAvailable(optionFor(kind).command, { readOnly, canPlan, flat: state.volume.flat });
  const take = (kind) => { const { command, variant } = optionFor(kind); run(command, variant); };
  const unfold = (id) => ({ currentTarget }) => {
    setOpen(open?.id === id ? null : { id, anchor: currentTarget });
  };
  const more = (id, name) => <button type="button" className="ws-more" aria-label={name} data-tip={t.toolbar.variants} aria-haspopup="menu" aria-expanded={open?.id === id} onKeyDown={openMenuByArrow} onClick={unfold(id)}><Glyph of="more" size={13} /></button>;

  const place = (family) => {
    const inHand = family.includes(kindDrawn(state)) && !bare;
    const shown = [inHand && kindDrawn(state), state.lastUsed[family[0]]].find((kind) => family.includes(kind)) || family[0];
    const many = family.length > 1;
    const others = unfold(family[0]);
    return (
      <div key={family[0]} className={`ws-tool${family.includes(agents) ? ' is-agent' : ''}`} data-tool={shown} data-kinds={family.join(' ')}>
        <button
          type="button"
          className="ws-cell"
          aria-label={nameOf(shown)}
          aria-description={hintOf(shown)}
          data-tip="" data-tip-keys={keysOf(shown)}
          aria-pressed={inHand}
          onClick={(event) => (many && inHand ? others(event) : take(shown))}
          onContextMenu={(event) => { event.preventDefault(); if (many) others(event); }}
          onKeyDown={(event) => { if (many && ['ArrowRight', 'ArrowUp'].includes(event.key)) { event.preventDefault(); others(event); } }}
        >
          <Glyph of={family.includes(agents) ? agents : shown} size={22} />
          <span className="ws-caption">{t.toolbar.labels[shown]}</span>
        </button>
        {many && more(family[0], t.moreLike(nameOf(shown)))}
      </div>
    );
  };

  // Drawings are either shown or not, like the lines.
  const isOn = (id) => (id === 'peek' ? !bare : state[id]);
  const modeLabel = (id) => {
    if (id === 'peek') return bare ? t.toolbar.reveal : t.toolbar.peek;
    return state.keepTool ? t.toolbar.unpin : nameOf(id);
  };
  const mode = (id) => (
    <div key={id} className="ws-tool is-mode">
      <button type="button" className="ws-cell" aria-label={nameOf(id)} data-tip={modeLabel(id)} data-tip-keys={bare && id === 'peek' ? undefined : getCommand(id).key} aria-pressed={isOn(id)} onClick={() => run(id)}>
        <Glyph of={id === 'peek' && !bare ? 'eye' : id} size={22} />
      </button>
    </div>
  );

  const action = (id, disabled = false) => (
    <div className="ws-tool">
      <button type="button" className="ws-cell" aria-label={nameOf(id)} data-tip={disabled ? t.toolbar.unavailable[id] : nameOf(id)} data-tip-keys={disabled ? undefined : getCommand(id).key} disabled={disabled} onClick={() => run(id)}>
        <Glyph of={id} />
      </button>
    </div>
  );

  const groups = TOOL_GROUPS
    .map(({ id, families }) => ({ id, families: families.map((family) => family.filter(usable)).filter((family) => family.length > 0) }))
    .filter(({ families }) => families.length > 0);

  const tools = groups.flatMap(({ families }) => families);
  const familyItems = (family) => [
    ...family.map((kind) => ({ id: kind, glyph: kind, name: nameOf(kind), keys: keysOf(kind), hint: hintOf(kind), checked: kindDrawn(state) === kind, onPress: () => take(kind) })),
    ...(family.includes('zoom') ? [null, { id: 'resetViews', glyph: 'resetViews', name: nameOf('resetViews'), keys: getCommand('resetViews').key, hint: hintOf('resetViews'), onPress: () => run('resetViews') }] : []),
  ];
  const { groups: found, locked } = clearable(state, canPlan);
  const removal = (name, ids) => ({ id: name, name, onPress: () => run({ id: 'clear', ids }) });
  const clearItems = () => {
    const all = found.flatMap(({ ids }) => ids);
    return [
      ...found.map(({ id, ids }) => removal(t.clear.group[id](ids.length), ids)),
      ...(found.length > 1 ? [null, removal(t.clear.all(all.length), all)] : []),
      ...(locked > 0 ? [null, { id: 'locked', name: t.clear.locked(locked), disabled: true }] : []),
    ];
  };
  return (
    <nav className="ws-rail is-tools ws-tips" aria-label={t.rail}
      style={{
        '--ws-tool-count': tools.length, '--ws-dividers': groups.length - 1,
        '--ws-split-count': tools.filter((family) => family.length > 1).length,
      }}>
      <div className="ws-history" onPointerMove={reflectPointer} role="group" aria-label={t.toolbar.history}>
        {action('help')}
        {!readOnly && <>{action('undo', !steps.past)}{action('redo', !steps.future)}</>}
      </div>
      <div className="ws-instruments" data-editable={!readOnly || undefined} onPointerMove={reflectPointer}>
        {groups.map(({ id, families }) => <div key={id} role="group" aria-label={t.groups[id]}>{families.map(place)}</div>)}
        {state.glass && <GlassLens selection={bare ? null : kindDrawn(state)} target=".ws-tool:has(> [aria-pressed=true])" />}
      </div>
      <div className="ws-modes" onPointerMove={reflectPointer}>
        <div role="group" aria-label={t.groups.modes}>{RAIL_MODES.filter((id) => isAvailable(getCommand(id), { readOnly, flat: state.volume.flat })).map(mode)}</div>
        {!readOnly && (
          <div role="group" aria-label={t.clear.name}>
            <div className="ws-tool">
              <button type="button" className="ws-cell" aria-label={t.clear.name} data-tip={!found.length ? (locked ? t.clear.allLocked : t.clear.none) : t.clear.name} aria-haspopup="menu" aria-expanded={open?.id === 'clear'} disabled={!found.length} onKeyDown={openMenuByArrow} onClick={unfold('clear')}><Glyph of="trash" size={22} /></button>
            </div>
          </div>
        )}
      </div>
      {open && (
        <Menu
          label={open.id === 'clear' ? t.clear.name : t.moreLike(nameOf(open.id))}
          anchor={open.anchor}
          onClose={close}
          items={open.id === 'clear' ? clearItems() : familyItems(tools.find(([first]) => first === open.id) || [])}
        />
      )}
    </nav>
  );
}
