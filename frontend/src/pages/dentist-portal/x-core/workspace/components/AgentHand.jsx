import React from 'react';
import Glyph from './Glyph';
import useHand from '../copilot/useHand';

/** The pointer of the assistant, over everything and in the way of nothing. */
export default function AgentHand() {
  const at = useHand((hand) => hand?.at ?? null);
  const tool = useHand((hand) => hand?.tool ?? null);
  const clicks = useHand((hand) => hand?.clicks ?? 0);
  if (!at) return null;
  return (
    <div className="ws-hand" aria-hidden="true" style={{ transform: `translate(${at[0]}px, ${at[1]}px)` }}>
      {clicks > 0 && <i key={clicks} />}
      <svg width="20" height="22" viewBox="0 0 20 22"><path d="M2 2v15.5l4.2-3.8 2.7 6.1 2.9-1.3-2.7-6h5.9z" /></svg>
      {tool && <span><Glyph of={tool} size={16} /></span>}
    </div>
  );
}
