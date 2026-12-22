import React, { useEffect, useMemo, useRef } from 'react';
import Glyph from './Glyph';
import CasePanel from './panels/CasePanel';
import ViewPanel from './panels/ViewPanel';
import InfoPanel from './panels/InfoPanel';
import { PANELS } from '../panelRegistry.mjs';
import { t } from '../strings.id.mjs';

const CONTENT = { case: CasePanel, view: ViewPanel, info: InfoPanel };

/**
 * The right side: a rail of signs and at most one open panel. Pressing the open one again
 * closes it and gives the room back to the pictures. Nothing here opens by itself.
 */
export default function SideRail(props) {
  const { state, dispatch } = props;
  const { panel } = state;
  const Content = CONTENT[panel];
  const groups = [...new Set(PANELS.map(({ group }) => group))];
  return (
    <>
      {Content && (
        <aside id="ws-panel" className="ws-panel" aria-label={t.panels[panel]}>
          <header>
            <h2>{t.panels[panel]}</h2>
            <button type="button" className="ws-btn is-icon is-quiet" aria-label={t.closePanel} title={t.closePanel} onClick={() => dispatch({ type: 'panel', panel })}><Glyph of="close" size={14} /></button>
          </header>
          <Content {...props} />
        </aside>
      )}
      <nav className="ws-rail is-end" aria-label={t.sideRail}>
        {groups.map((group) => (
          <div key={group} role="group">
            {PANELS.filter((item) => item.group === group).map((item) => <RailItem key={item.id} item={item} state={state} open={panel === item.id} onPress={() => dispatch({ type: 'panel', panel: item.id })} />)}
          </div>
        ))}
      </nav>
    </>
  );
}

function RailItem({ item: { id, badge }, state, open, onPress }) {
  const count = useMemo(() => badge?.(state) ?? null, [badge, state]);
  const meaning = count === null ? '' : t.badge(count);
  // Keeps the keyboard where it was when the close button inside the panel disappears.
  const ref = useRef(null);
  const wasOpen = useRef(open);
  useEffect(() => {
    if (wasOpen.current && !open && document.activeElement === document.body) ref.current?.focus({ preventScroll: true });
    wasOpen.current = open;
  }, [open]);
  return (
    <div className="ws-tool">
      <button ref={ref} type="button" className="ws-btn" aria-expanded={open} aria-controls={open ? 'ws-panel' : undefined} aria-label={[t.panels[id], meaning].filter(Boolean).join(', ')} onClick={onPress}>
        <Glyph of={id} /><span>{t.panels[id]}</span>
        {count !== null && <i className={`ws-badge${count ? ' is-count' : ''}`}>{count || ''}</i>}
      </button>
      <span className="ws-tip" role="tooltip">{t.panelHints[id]}{meaning && <small>{meaning}</small>}</span>
    </div>
  );
}
