import React, { useMemo, useRef } from 'react';
import Glyph from './Glyph';
import { Tip } from './Menu';
import CasePanel from './panels/CasePanel';
import ViewPanel from './panels/ViewPanel';
import InfoPanel from './panels/InfoPanel';
import ApprovalPanel from './panels/ApprovalPanel';
import ComparePanel from './panels/ComparePanel';
import AgentHand from './AgentHand';
import Copilot from './Copilot';
import { COPILOT_READY } from '../copilot/talk';
import useTalk from '../copilot/useTalk';
import { FIRST_PANEL, PANEL_WIDTH, PANELS } from '../panelRegistry.mjs';
import { getCommand } from '../toolRegistry.mjs';
import { t } from '../strings.id.mjs';

const CONTENT = { case: CasePanel, view: ViewPanel, compare: ComparePanel, info: InfoPanel, approval: ApprovalPanel };

/**
 * The right side: a rail that never moves and at most one panel beside it. The sign that
 * opened a panel closes it, and so do the notch at its edge and dragging it shut. Nothing
 * here opens by itself, and nothing slides: a panel is there or it is not.
 */
export default function SideRail(props) {
  const { state, dispatch, run, other, there } = props;
  const { panelWidth, railNames } = state;
  const talk = useTalk(props.talk, state);
  const usable = PANELS.filter(({ needs }) => !needs || props[needs]);
  const exists = (id) => usable.some((item) => item.id === id);
  // A panel kept open from another study may not exist in this one.
  const panel = exists(state.panel) ? state.panel : null;
  const last = exists(state.lastPanel) ? state.lastPanel : FIRST_PANEL;
  const Content = CONTENT[panel];
  const wide = panelWidth > PANEL_WIDTH.start;
  const toggle = Content ? t.closePanel : t.openPanel(t.panels[last]);
  return (
    <>
      <div className="ws-dock">
        {Content && (
          <aside id="ws-panel" className="ws-panel" aria-label={t.panels[panel]} style={{ width: panelWidth }}>
            <header>
              <h2>{t.panels[panel]}</h2>
              {/* The same as dragging the edge, for a hand that cannot drag. */}
              <button type="button" className="ws-btn is-icon is-quiet" aria-label={wide ? t.copilot.narrow : t.copilot.wide} title={wide ? t.copilot.narrow : t.copilot.wide} onClick={() => dispatch({ type: 'panelWidth', width: wide ? PANEL_WIDTH.start : PANEL_WIDTH.most })}><Glyph of={wide ? 'restore' : 'maximize'} size={14} /></button>
              <button type="button" className="ws-btn is-icon is-quiet" aria-label={t.closePanel} title={t.closePanel} onClick={() => dispatch({ type: 'panel', panel })}><Glyph of="close" size={14} /></button>
            </header>
            <div className="ws-panel-body"><Content {...props} /></div>
          </aside>
        )}
        {Content && <Edge width={panelWidth} dispatch={dispatch} />}
        <button type="button" className="ws-notch" aria-label={toggle} title={toggle} aria-expanded={Boolean(Content)} onClick={() => dispatch({ type: 'panel', panel: panel || last })}><Glyph of="more" size={9} /></button>
        <nav className="ws-rail is-end ws-tips" aria-label={t.sideRail}>
          <div role="group">{usable.map((item) => <RailItem key={item.id} item={item} state={state} given={props} open={panel === item.id} onPress={() => dispatch({ type: 'panel', panel: item.id })} />)}</div>
          <div role="group">
            <div className="ws-tool">
              <button type="button" className="ws-cell" data-panel="copilot" aria-expanded={state.copilot} aria-controls={state.copilot ? 'ws-copilot' : undefined} aria-label={t.copilot.title} onClick={() => dispatch({ type: 'copilot' })}><Glyph of="assistant" size={22} />{railNames && <span>{t.copilot.title}</span>}</button>
              {!railNames && <Tip>{t.copilot.title}</Tip>}
            </div>
            <hr />
            <div className="ws-tool">
              <button type="button" className="ws-cell" aria-label={t.commands.help[0]} onClick={() => run('help')}><Glyph of="help" size={22} />{railNames && <span>{t.commands.help[0]}</span>}</button>
              <Tip keys={getCommand('help').key}>{t.commands.help[0]}</Tip>
            </div>
          </div>
        </nav>
      </div>
      {state.copilot && (
        <Copilot
          state={state}
          dispatch={dispatch}
          talk={COPILOT_READY ? talk : null}
          sides={[
            { state, dispatch, may: ({ kind }) => !props.readOnly && (!['implant', 'nerve'].includes(kind) || props.canPlan) },
            ...(other ? [{ state: other.state, dispatch: other.dispatch, focus: there?.dispatch, may: () => !other.readOnly, name: props.compare?.date }] : []),
          ]}
        />
      )}
      {talk.busy && <AgentHand />}
    </>
  );
}

/** The line between pictures and panel: drag for another width, double-click for the usual one. */
function Edge({ width, dispatch }) {
  const dragRef = useRef(null);
  const end = () => { dragRef.current = null; };
  return (
    <div
      className="ws-edge"
      role="separator"
      aria-orientation="vertical"
      aria-label={t.panelEdge}
      aria-valuenow={width}
      aria-valuemin={PANEL_WIDTH.least}
      aria-valuemax={PANEL_WIDTH.most}
      tabIndex={0}
      onPointerDown={(event) => { event.currentTarget.setPointerCapture(event.pointerId); dragRef.current = { x: event.clientX, width }; }}
      onPointerMove={(event) => { const drag = dragRef.current; if (drag) dispatch({ type: 'panelWidth', width: drag.width + drag.x - event.clientX, from: drag.width }); }}
      onPointerUp={end}
      onPointerCancel={end}
      onDoubleClick={() => dispatch({ type: 'panelWidth', width: PANEL_WIDTH.start })}
      onKeyDown={(event) => {
        const step = { ArrowLeft: 16, ArrowRight: -16 }[event.key];
        if (!step) return;
        event.preventDefault();
        event.stopPropagation();
        dispatch({ type: 'panelWidth', width: width + step });
      }}
    />
  );
}

function RailItem({ item: { id, badge }, state, given, open, onPress }) {
  const { approval } = given;
  const count = useMemo(() => badge?.(state, { approval }) ?? null, [approval, badge, state]);
  const meaning = count !== null && (id === 'approval' ? t.approval.waiting[approval.role] : t.badge(count));
  const name = [t.panels[id], meaning && meaning.toLowerCase()].filter(Boolean).join(', ');
  return (
    <div className="ws-tool">
      <button type="button" className="ws-cell" data-panel={id} aria-expanded={open} aria-controls={open ? 'ws-panel' : undefined} aria-label={name} onClick={onPress}>
        <Glyph of={id} size={22} />
        {state.railNames && <span>{t.panels[id]}</span>}
        {count !== null && <i className={`ws-badge${count ? ' is-count' : ''}`}>{count || ''}</i>}
      </button>
      {(!state.railNames || meaning) && <Tip>{name}</Tip>}
    </div>
  );
}
