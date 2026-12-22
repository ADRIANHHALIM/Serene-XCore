import React, { useRef } from 'react';
import Glyph from './Glyph';
import { COPILOT_WIDTH } from '../panelRegistry.mjs';
import { t } from '../strings.id.mjs';

const copy = t.copilot;

/**
 * The place of the assistant, on the outer side of the rail: panels about the case open
 * toward the pictures, the assistant away from them. Nothing here works yet, and the only
 * thing it says about that is said large.
 */
export default function Copilot({ state: { copilotWidth, copilotWide }, dispatch }) {
  const dragRef = useRef(null);
  const end = () => { dragRef.current = null; };
  const icon = (glyph, label, onClick) => <button type="button" className="ws-cell" aria-label={label} title={label} onClick={onClick}><Glyph of={glyph} size={18} /></button>;
  return (
    <aside id="ws-copilot" className={`ws-copilot${copilotWide ? ' is-wide' : ''}`} aria-label={copy.title} style={copilotWide ? undefined : { width: copilotWidth }}>
      <div
        className="ws-edge"
        role="separator"
        aria-orientation="vertical"
        aria-label={t.panelEdge}
        aria-valuenow={copilotWidth}
        aria-valuemin={COPILOT_WIDTH.least}
        aria-valuemax={COPILOT_WIDTH.most}
        onPointerDown={(event) => { event.currentTarget.setPointerCapture(event.pointerId); dragRef.current = { x: event.clientX, width: event.currentTarget.parentElement.offsetWidth }; }}
        onPointerMove={(event) => { const drag = dragRef.current; if (drag) dispatch({ type: 'copilotWidth', width: drag.width + drag.x - event.clientX }); }}
        onPointerUp={end}
        onPointerCancel={end}
        onDoubleClick={() => dispatch({ type: 'copilotWidth', width: COPILOT_WIDTH.start })}
      />
      <header>
        <Glyph of="dockOut" size={18} /><h2>{copy.title}</h2>
        <span>
          {icon(copilotWide ? 'restore' : 'maximize', copilotWide ? copy.narrow : copy.wide, () => dispatch({ type: 'copilotWide' }))}
          {icon('close', copy.close, () => dispatch({ type: 'copilot' }))}
        </span>
      </header>
      <h3>{copy.chat}</h3>
      <p className="ws-copilot-soon">{copy.soon}</p>
      <div className="ws-composer" aria-hidden="true">
        <span>{copy.ask}</span>
        <div><Glyph of="plus" size={18} /><i><Glyph of="send" size={18} /></i></div>
      </div>
    </aside>
  );
}
