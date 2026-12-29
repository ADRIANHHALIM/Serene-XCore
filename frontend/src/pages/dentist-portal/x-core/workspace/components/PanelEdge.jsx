import React, { useLayoutEffect, useRef } from 'react';
import { COPILOT_WIDTH, PANEL_WIDTH } from '../panelRegistry.mjs';
import { t } from '../strings.id.mjs';

/** Both inspectors sit to the right of the image. Use the rendered width
 * (including viewport limits and Copilot's automatic width) as the drag origin. */
export default function PanelEdge({ copilot = false, dispatch }) {
  const ref = useRef(null);
  const pane = useRef(null);
  const drag = useRef(null);
  const panel = copilot ? 'ws-copilot' : 'ws-panel';
  const limits = copilot ? COPILOT_WIDTH : PANEL_WIDTH;
  const resize = (width, from) => dispatch({ type: copilot ? 'copilotWidth' : 'panelWidth', width, from });
  const end = () => { drag.current = null; };

  useLayoutEffect(() => {
    const edge = ref.current;
    pane.current = edge.closest('.ws').querySelector(`#${panel}`);
    const sync = () => edge.setAttribute('aria-valuenow', String(pane.current.offsetWidth));
    sync();
    const observer = new ResizeObserver(sync);
    observer.observe(pane.current);
    return () => observer.disconnect();
  }, [panel]);

  const onKeyDown = (event) => {
    const step = { ArrowLeft: 16, ArrowRight: -16 }[event.key];
    const to = { Home: limits.least, End: limits.most, Enter: limits.start };
    if (!step && !Object.hasOwn(to, event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    resize(step ? pane.current.offsetWidth + step : to[event.key]);
  };

  return (
    <div
      ref={ref}
      className="ws-edge"
      role="separator"
      aria-orientation="vertical"
      aria-controls={panel}
      aria-label={copilot ? t.copilotEdge : t.panelEdge}
      aria-description={t.edgeKeys}
      data-tip={t.edgeDrag}
      data-tip-focus={t.edgeKeys}
      aria-valuemin={limits.least}
      aria-valuemax={limits.most}
      tabIndex={0}
      onPointerDown={(event) => {
        if (event.button !== 0 || !event.isPrimary) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { x: event.clientX, width: pane.current.offsetWidth };
      }}
      onPointerMove={(event) => {
        if (!drag.current || !event.isPrimary) return;
        const { width, x } = drag.current;
        resize(width + x - event.clientX, width);
      }}
      onPointerUp={end}
      onPointerCancel={end}
      onLostPointerCapture={end}
      onDoubleClick={() => resize(limits.start)}
      onKeyDown={onKeyDown}
    >
      <span className="ws-edge-grip" aria-hidden="true" />
    </div>
  );
}
