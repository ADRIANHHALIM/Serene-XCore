import React, { useRef } from 'react';
import Glyph from './Glyph';
import { DropButton } from './Menu';
import CopilotTalk from './CopilotTalk';
import { COPILOT_WIDTH } from '../panelRegistry.mjs';
import { t } from '../strings.id.mjs';

const copy = t.copilot;

export default function Copilot({ state, dispatch, sides, talk }) {
  const { copilotWidth, copilotWide } = state;
  const dragRef = useRef(null);
  const end = () => { dragRef.current = null; };
  const icon = (glyph, label, onClick) => <button type="button" className="ws-cell" aria-label={label} title={label} onClick={onClick}><Glyph of={glyph} size={18} /></button>;
  return (
    <aside id="ws-copilot" className={`ws-copilot${copilotWide ? ' is-wide' : ''}`} aria-label={copy.title} style={copilotWide || !copilotWidth ? undefined : { width: copilotWidth }}>
      <div
        className="ws-edge"
        role="separator"
        aria-orientation="vertical"
        aria-label={t.panelEdge}
        aria-valuenow={copilotWidth ?? undefined}
        aria-valuemin={COPILOT_WIDTH.least}
        aria-valuemax={COPILOT_WIDTH.most}
        onPointerDown={(event) => { event.currentTarget.setPointerCapture(event.pointerId); dragRef.current = { x: event.clientX, width: event.currentTarget.parentElement.offsetWidth }; }}
        onPointerMove={(event) => { const drag = dragRef.current; if (drag) dispatch({ type: 'copilotWidth', width: drag.width + drag.x - event.clientX }); }}
        onPointerUp={end}
        onPointerCancel={end}
        onDoubleClick={() => dispatch({ type: 'copilotWidth', width: COPILOT_WIDTH.start })}
      />
      <header>
        <h2>{copy.title}</h2>
        {talk.provider && talk.providers.length > 0 && (
          <DropButton
            label={copy.provider}
            text={copy.providers[talk.provider]}
            className="is-pick ws-provider"
            menuClassName="ws-provider-menu"
            hint={copy.switchHint}
            disabled={talk.busy || talk.written.reading > 0 || talk.connection === 'checking'}
            items={talk.providers.map(({ id, enabled }) => ({
              id, name: copy.providers[id], checked: id === talk.provider, disabled: !enabled,
              hint: enabled ? copy.switchHint : copy.providerHint,
              status: enabled ? null : copy.disabledProvider,
              onPress: () => talk.switchProvider(id),
            }))}
          />
        )}
        <span>
          {talk.turns.length > 0 && icon('trash', copy.fresh, talk.clear)}
          {icon(copilotWide ? 'restore' : 'maximize', copilotWide ? copy.narrow : copy.wide, () => dispatch({ type: 'copilotWide' }))}
          {icon('close', copy.close, () => dispatch({ type: 'copilot' }))}
        </span>
      </header>
      <CopilotTalk talk={talk} sides={sides} dispatch={dispatch} />
    </aside>
  );
}
