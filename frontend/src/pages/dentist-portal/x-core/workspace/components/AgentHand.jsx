import React, { useEffect, useState } from 'react';
import Glyph from './Glyph';
import { arms } from './drawingCursor.mjs';
import useHand from '../copilot/useHand';

/** The pointer of the assistant, over everything and in the way of nothing. */
export default function AgentHand() {
  const hand = useHand((shown) => shown);
  const at = hand?.at;
  const tool = hand?.tool || hand?.stroke?.kind;
  const [restingAt, setRestingAt] = useState(null);

  // Clear the view when the assistant pauses to respond.
  useEffect(() => {
    if (!at || tool) return undefined;
    const timer = setTimeout(() => setRestingAt(at), 800);
    return () => clearTimeout(timer);
  }, [at, tool]);

  if (!at) return null;
  return (
    <div className="ws-hand" aria-hidden="true" data-resting={!tool && restingAt === at}
      style={{ transform: `translate3d(${at[0]}px, ${at[1]}px, 0)` }}>
      {hand.clicks > 0 && <i key={hand.clicks} />}
      {tool ? (
        <>
          <svg className="ws-hand-aim" width="28" height="28" viewBox="-14 -14 28 28">
            <path d={arms} /><path d={arms} />
          </svg>
          <Glyph of={tool} size={14} className="ws-hand-tool" />
        </>
      ) : (
        <svg className="ws-hand-arrow" width="24" height="24" viewBox="-2 -2 24 24">
          <path d="M0 0 17 8Q18.5 8.8 16.75 9.4L10 11 7 17.3Q6.3 18.7 5.8 17Z" />
          <path d="M16 12Q16.5 15.5 20 16Q16.5 16.5 16 20Q15.5 16.5 12 16Q15.5 15.5 16 12Z" />
        </svg>
      )}
    </div>
  );
}
