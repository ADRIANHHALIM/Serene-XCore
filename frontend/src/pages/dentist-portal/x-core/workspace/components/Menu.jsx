import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Glyph from './Glyph';
import { formatKey } from '../toolRegistry.mjs';

export const isMac = /Mac|iPhone|iPad/.test(globalThis.navigator?.platform || '');
export const Key = ({ of }) => <kbd className="ws-key">{of.split(' ').map((key) => formatKey(key, isMac)).join(', ')}</kbd>;

/** Name of a control that shows only a sign. The rail decides when names appear. */
export const Tip = ({ children, keys = null }) => <span className="ws-tip" aria-hidden="true">{children}{keys && <Key of={keys} />}</span>;

/**
 * The one menu of the workspace: tools of a family, choices in the top bar, and what can
 * start at a spot in a picture. `anchor` is the control it belongs to, which may close it
 * again itself. An item is `null` for a line, or
 *   { id, glyph, name, keys, hint, checked, disabled, onPress }
 * with `swatch` [black, white], as shares of the full range, in place of a glyph.
 */
export default function Menu({ label, items, left, top, anchor = null, onClose }) {
  const ref = useRef(null);
  const [at, setAt] = useState({ left, top });
  useLayoutEffect(() => {
    const { offsetWidth, offsetHeight } = ref.current;
    setAt({ left: Math.max(8, Math.min(left, window.innerWidth - offsetWidth - 8)), top: Math.max(8, Math.min(top, window.innerHeight - offsetHeight - 8)) });
  }, [left, top]);
  useEffect(() => {
    (ref.current.querySelector('[aria-checked="true"]') || ref.current.querySelector('button'))?.focus({ preventScroll: true });
    const close = ({ target }) => { if (!ref.current?.contains(target) && !anchor?.contains(target)) onClose(); };
    window.addEventListener('pointerdown', close, true);
    return () => window.removeEventListener('pointerdown', close, true);
  }, [anchor, onClose]);

  const leave = () => { onClose(); anchor?.focus({ preventScroll: true }); };
  const onKeyDown = (event) => {
    event.stopPropagation();
    if (event.key === 'Escape' || event.key === 'ArrowLeft' || event.key === 'Tab') { event.preventDefault(); leave(); return; }
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const buttons = [...ref.current.querySelectorAll('button:not(:disabled)')];
    buttons[(buttons.indexOf(document.activeElement) + step + buttons.length) % buttons.length].focus();
  };
  // Hung on the workspace itself: inside a bar that is moved into place, its position would
  // count from that bar and the menu would open somewhere off the screen.
  return createPortal(
    <div ref={ref} className="ws-menu" role="menu" aria-label={label} style={at} onKeyDown={onKeyDown} onContextMenu={(event) => event.preventDefault()}>
      {items.map((item, i) => (item ? (
        <button
          key={item.id}
          type="button"
          role={item.checked === undefined ? 'menuitem' : 'menuitemradio'}
          aria-checked={item.checked}
          className="ws-btn"
          title={item.hint || undefined}
          disabled={item.disabled}
          onClick={() => { leave(); item.onPress(); }}
        >
          {item.swatch ? <Swatch range={item.swatch} /> : item.glyph && <Glyph of={item.glyph} size={18} />}<span>{item.name}</span>{item.keys && <Key of={item.keys} />}
        </button>
      ) : <hr key={`line-${i}`} />))}
    </div>,
    document.querySelector('.ws') || document.body,
  );
}

/** Which greys a window spreads over black to white: seen, not explained. */
function Swatch({ range: [low, high] }) {
  const at = (share) => `${Math.round(Math.max(0, Math.min(1, share)) * 100)}%`;
  return <i className="ws-swatch" style={{ background: `linear-gradient(90deg, #000 ${at(low)}, #fff ${at(high)})` }} />;
}

/** A control that opens a menu just below itself. */
export function DropButton({ glyph, label, text, items, hint = label }) {
  const [anchor, setAnchor] = useState(null);
  const box = anchor?.getBoundingClientRect();
  return (
    <>
      <button type="button" className="ws-btn is-drop" aria-haspopup="menu" aria-expanded={Boolean(anchor)} aria-label={`${label}: ${text}`} title={hint} onClick={(event) => setAnchor(anchor ? null : event.currentTarget)}>
        <Glyph of={glyph} size={18} /><small>{label}</small><span>{text}</span><Glyph of="more" size={10} />
      </button>
      {anchor && <Menu label={label} items={items} left={box.left} top={box.bottom + 5} anchor={anchor} onClose={() => setAnchor(null)} />}
    </>
  );
}
