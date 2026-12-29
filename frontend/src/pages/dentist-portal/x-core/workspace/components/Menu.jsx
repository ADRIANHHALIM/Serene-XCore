import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Glyph from './Glyph';
import { formatKey } from '../toolRegistry.mjs';

export const isMac = /Mac|iPhone|iPad/.test(globalThis.navigator?.platform || '');
export const Key = ({ of }) => <kbd className="ws-key">{of.split(' ').map((key) => formatKey(key, isMac)).join(', ')}</kbd>;

/** Name of a control that shows only a sign. The rail decides when names appear. */
export const Tip = ({ children, keys = null, detail }) => (
  <span className="ws-tip" aria-hidden="true">{children}{keys && <Key of={keys} />}{detail && <small>{detail}</small>}</span>
);

/**
 * The one menu of the workspace: tools of a family, image controls, and what can
 * start at a spot in a picture. `anchor` is the control it belongs to, which may close it
 * again itself. An item is `null` for a line, or
 *   { id, glyph, name, keys, hint, checked, disabled, onPress }
 * with `swatch` [black, white], as shares of the full range, in place of a glyph.
 */
export default function Menu({ label, items, left, top, anchor = null, onClose, className = '' }) {
  const ref = useRef(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const [at, setAt] = useState({ left, top });
  useLayoutEffect(() => {
    const { offsetWidth, offsetHeight } = ref.current;
    // Clear the entire capsule, even when the trigger is a small variant arrow.
    const gap = 8;
    const dock = anchor?.closest('.ws-instruments, .ws-history, .ws-modes, .ws-status, .ws-views');
    const surface = dock || anchor?.closest('.ws-bar');
    const source = anchor?.getBoundingClientRect();
    const bounds = surface?.getBoundingClientRect() || source;
    const above = bounds && bounds.top - offsetHeight - gap;
    const below = bounds ? bounds.bottom + gap : top;
    const up = bounds && above >= gap && (dock || below + offsetHeight > window.innerHeight - gap);
    const maxX = window.innerWidth - offsetWidth - gap;
    const start = anchor?.closest('.ws-rail .ws-tool')?.getBoundingClientRect().left ?? source?.left ?? left;
    const align = source && start > maxX ? source.right - offsetWidth : start;
    const x = Math.max(gap, Math.min(align, maxX));
    const origin = source ? source.left + source.width / 2 : left;
    setAt({
      left: x,
      top: up ? above : Math.max(gap, Math.min(below, window.innerHeight - offsetHeight - gap)),
      transformOrigin: `${Math.max(0, Math.min(origin - x, offsetWidth))}px ${up ? 'bottom' : 'top'}`,
    });
  }, [anchor, left, top]);
  useEffect(() => {
    const enabled = ref.current.querySelectorAll('button:not(:disabled)');
    const current = ref.current.querySelector('[aria-checked="true"]:not(:disabled)');
    const start = anchor?.dataset.menuStart;
    if (anchor) delete anchor.dataset.menuStart;
    const initial = start === 'end' ? enabled[enabled.length - 1] : start === 'home' ? enabled[0] : current || enabled[0];
    initial?.focus({ preventScroll: true });
    initial?.scrollIntoView({ block: 'nearest' });
    const close = ({ target }) => { if (!ref.current?.contains(target) && !anchor?.contains(target)) closeRef.current(); };
    window.addEventListener('pointerdown', close, true);
    window.addEventListener('scroll', close, true);
    const resize = () => closeRef.current();
    window.addEventListener('resize', resize);
    return () => { window.removeEventListener('pointerdown', close, true); window.removeEventListener('scroll', close, true); window.removeEventListener('resize', resize); };
  }, [anchor]);

  const leave = () => { onClose(); anchor?.focus({ preventScroll: true }); };
  const onKeyDown = (event) => {
    event.stopPropagation();
    const { key } = event;
    if (key === 'Tab') { leave(); return; }
    if (key === 'Escape' || key === 'ArrowLeft') { event.preventDefault(); leave(); return; }
    const buttons = [...ref.current.querySelectorAll('button:not(:disabled)')];
    const at = buttons.indexOf(document.activeElement);
    const step = { ArrowDown: 1, ArrowUp: -1 }[key];
    let next;
    if (step) next = buttons[(at + step + buttons.length) % buttons.length];
    else if (key === 'Home') next = buttons[0];
    else if (key === 'End') next = buttons[buttons.length - 1];
    else if (/^[a-z0-9]$/i.test(key) && !event.ctrlKey && !event.metaKey && !event.altKey) {
      const ordered = buttons.slice(at + 1).concat(buttons.slice(0, at + 1));
      next = ordered.find((button) => button.textContent.trim().toLowerCase().startsWith(key.toLowerCase()));
    }
    if (next) { event.preventDefault(); next.focus(); }
  };
  // Hung on the workspace itself: inside a bar that is moved into place, its position would
  // count from that bar and the menu would open somewhere off the screen.
  return createPortal(
    <div ref={ref} className={`ws-menu ${className}`} role="menu" aria-label={label} style={at} onKeyDown={onKeyDown} onContextMenu={(event) => event.preventDefault()}>
      {items.map((item, i) => (item ? (
        <button
          key={item.id}
          type="button"
          tabIndex={-1}
          role={item.checked === undefined ? 'menuitem' : 'menuitemradio'}
          aria-checked={item.checked}
          className="ws-btn"
          title={item.hint || undefined}
          disabled={item.disabled}
          onClick={() => { leave(); item.onPress(); }}
        >
          {item.swatch ? <Swatch range={item.swatch} /> : item.glyph && <Glyph of={item.glyph} size={18} />}<span>{item.name}</span>{item.status && <small className="ws-menu-status">{item.status}</small>}{item.keys && <Key of={item.keys} />}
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

export function openMenuByArrow(event) {
  if (!['ArrowUp', 'ArrowDown'].includes(event.key)) return;
  event.preventDefault();
  event.currentTarget.dataset.menuStart = event.key === 'ArrowUp' ? 'end' : 'home';
  event.currentTarget.click();
}

/** The arrow every key has that opens a menu. */
export const Opens = () => <Glyph of="more" size={9} className="ws-opens" />;

/**
 * A key that opens a menu just below itself. It shows what is chosen there, never what it
 * is called: `text`, or else `label`. With `sign` it is a sign alone, and its name waits.
 */
export function DropButton({ glyph = null, label, text = null, items, hint = label, disabled = false, sign = false, className = 'is-drop', menuClassName }) {
  const [anchor, setAnchor] = useState(null);
  const name = text === null ? label : `${label}: ${text}`;
  const key = (
    <>
      <button type="button" className={`ws-btn ${className}`} aria-haspopup="menu" aria-expanded={Boolean(anchor)} aria-label={name} title={sign ? undefined : hint === label ? name : hint} disabled={disabled} onKeyDown={openMenuByArrow} onClick={(event) => setAnchor(anchor ? null : event.currentTarget)}>
        {glyph && <Glyph of={glyph} size={18} />}{!sign && <span>{text ?? label}</span>}{glyph !== 'dots' && <Opens />}
      </button>
      {sign && <Tip>{hint}</Tip>}
      {anchor && <Menu className={menuClassName} label={label} items={items} anchor={anchor} onClose={() => setAnchor(null)} />}
    </>
  );
  return sign ? <span className="ws-tool">{key}</span> : key;
}
