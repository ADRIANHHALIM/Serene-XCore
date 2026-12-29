import React, { useMemo } from 'react';
import Glyph from './Glyph';
import GlassLens, { reflectPointer } from './GlassLens';
import CasePanel from './panels/CasePanel';
import ViewPanel from './panels/ViewPanel';
import InfoPanel from './panels/InfoPanel';
import ApprovalPanel from './panels/ApprovalPanel';
import ComparePanel from './panels/ComparePanel';
import AgentHand from './AgentHand';
import Copilot from './Copilot';
import PanelEdge from './PanelEdge';
import useTalk from '../copilot/useTalk';
import { PANEL_WIDTH, PANELS } from '../panelRegistry.mjs';
import { t } from '../strings.id.mjs';

const CONTENT = { case: CasePanel, view: ViewPanel, compare: ComparePanel, info: InfoPanel, approval: ApprovalPanel };

const panelsFor = (props) => PANELS.filter(({ needs }) => !needs || props[needs]);

export function PanelNavigation(props) {
  const { state, dispatch, navigation } = props;
  return (
    <nav ref={navigation} className="ws-panels" onPointerMove={reflectPointer} aria-label={t.sideRail}>
      {state.glass && <GlassLens selection={state.panel} target="[data-panel]:not([data-panel=copilot])[aria-expanded=true]" />}
      {panelsFor(props).map((item) => (
        <RailItem key={item.id} item={item} state={state} given={props} open={state.panel === item.id}
          onPress={() => dispatch({ type: 'panel', panel: item.id })} />
      ))}
      <div className="ws-tool">
        <button type="button" className="ws-cell" data-panel="copilot" aria-expanded={state.copilot}
          aria-controls={state.copilot ? 'ws-copilot' : undefined} aria-label={t.copilot.title} data-tip={t.toolbar.copilot}
          onClick={() => dispatch({ type: 'copilot' })}>
          <Glyph of="assistant" /><span>{t.toolbar.copilot}</span>
        </button>
      </div>
    </nav>
  );
}

export default function SideRail(props) {
  const { state, dispatch, run, other, there } = props;
  const { panelWidth } = state;

  const talk = useTalk(props.talk, state);
  const usable = panelsFor(props);
  const exists = (id) => usable.some((item) => item.id === id);
  // A panel kept open from another study may not exist in this one.
  const panel = exists(state.panel) ? state.panel : null;
  const Content = CONTENT[panel];
  const wide = panelWidth > PANEL_WIDTH.start;
  return (
    <>
      <div className="ws-dock">
        {Content && (
          <aside id="ws-panel" className="ws-panel" aria-label={t.panels[panel]} style={{ width: panelWidth }}>
            <header>
              <h2>{t.panels[panel]}{panel === 'case' && state.objects.length > 0 && <span> {state.objects.length}</span>}</h2>
              {/* The same as dragging the edge, for a hand that cannot drag. */}
              <button type="button" className="ws-btn is-icon is-quiet" aria-label={wide ? t.copilot.narrow : t.copilot.wide} data-tip="" onClick={() => dispatch({ type: 'panelWidth', width: wide ? PANEL_WIDTH.start : PANEL_WIDTH.most })}><Glyph of={wide ? 'restore' : 'maximize'} size={14} /></button>
              <button type="button" className="ws-btn is-icon is-quiet" aria-label={t.closePanel} data-tip="" onClick={() => {
                dispatch({ type: 'panel', panel });
                props.navigation.current?.querySelector(`[data-panel="${panel}"]`)?.focus({ preventScroll: true });
              }}><Glyph of="close" size={14} /></button>
            </header>
            <div key={panel} className="ws-panel-body"><Content {...props} /></div>
          </aside>
        )}
        {Content && <PanelEdge dispatch={dispatch} />}
      </div>
      {state.copilot && (
        <Copilot
          state={state}
          dispatch={dispatch}
          talk={talk}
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

function RailItem({ item: { id, badge }, state, given, open, onPress }) {
  const { approval } = given;
  const count = useMemo(() => badge?.(state, { approval }) ?? null, [approval, badge, state]);
  const meaning = count !== null && (id === 'approval' ? t.approval.waiting[approval.role] : t.badge(count));
  const results = id === 'case' && !open && count === null ? state.objects.length : 0;
  const name = [t.panels[id], meaning && meaning.toLowerCase(), results > 0 && t.casePanel.count(results)].filter(Boolean).join(', ');
  return (
    <div className="ws-tool">
      <button type="button" className="ws-cell" data-panel={id} aria-expanded={open} aria-controls={open ? 'ws-panel' : undefined} aria-label={name} data-tip={meaning ? name : t.panels[id]} onClick={onPress}>
        <Glyph of={id} /><span>{t.panels[id]}</span>
        {results > 0 && <i className="ws-badge is-count is-result">{results}</i>}
        {count !== null && <i className={`ws-badge${count ? ' is-count' : ''}`}>{count || ''}</i>}
      </button>
    </div>
  );
}
