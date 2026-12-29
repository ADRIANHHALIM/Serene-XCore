import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { Key } from './Menu';

const WAIT = 600;
const GAP = 6;
const MARGIN = 8;
const clamp = (start, end) => Math.max(MARGIN, Math.min(start, end - MARGIN));

function position(tip, anchor) {
  const { width, height } = tip.getBoundingClientRect();
  const rect = anchor.getBoundingClientRect();
  const edge = anchor.classList.contains('ws-edge');
  const below = anchor.closest('.ws-top, .ws-report-bar, .ws-bar.is-high') || rect.top < height + GAP + MARGIN;
  const side = edge ? 'right' : below && rect.bottom + height + GAP <= innerHeight - MARGIN ? 'bottom' : 'top';
  const x = edge ? rect.right + GAP : rect.left + (rect.width - width) / 2;
  const y = edge ? rect.top + (rect.height - height) / 2 : side === 'bottom' ? rect.bottom + GAP : rect.top - height - GAP;
  tip.dataset.side = side;
  tip.style.left = Math.round(clamp(x, innerWidth - width)) + 'px';
  tip.style.top = Math.round(clamp(y, innerHeight - height)) + 'px';
}

// One floating label per workspace, outside scrolling or transformed controls.
// data-tip="" reuses the accessible name. Only expand clipped text on demand.
export default function WorkspaceTooltip({ root }) {
  const id = useId();
  const tip = useRef(null);
  const [open, setOpen] = useState(null);

  useEffect(() => {
    const host = root.current;
    let timer;
    let current;
    const controller = new AbortController();
    const listen = (node, name, fn) => node.addEventListener(name, fn, { capture: true, signal: controller.signal });
    const watchSize = new ResizeObserver(() => {
      if (!current || !tip.current) return;
      if (!current.getClientRects().length) close();
      else position(tip.current, current);
    });
    const close = () => {
      watchSize.disconnect();
      clearTimeout(timer);
      if (current) setOpen(null);
      current = null;
    };
    const show = (anchor, keyboard) => {
      if (!host.contains(anchor) || host.inert || !anchor.getClientRects().length) return;
      if (host.querySelector('.ws-menu') && !anchor.closest('.ws-menu')) return;
      if (anchor.matches('[aria-haspopup][aria-expanded=true]')) return;
      const { tip: label, tipKeys: keys, tipFocus } = anchor.dataset;
      const text = (keyboard && tipFocus) || label || anchor.getAttribute('aria-label');
      if (!text) return;
      if (anchor.hasAttribute('data-tip-clipped')) {
        if (anchor.scrollWidth <= anchor.clientWidth) return;
      } else if (!keys && !anchor.disabled && anchor.innerText?.trim() === text) return;
      current = anchor;
      watchSize.observe(anchor);
      setOpen({ anchor, text, keys });
    };
    const trigger = (node) => node?.closest?.('[data-tip]');
    listen(host, 'pointerover', (event) => {
      if (event.pointerType === 'touch' || event.buttons) return;
      const anchor = trigger(event.target);
      if (tip.current?.contains(event.target) || (current && anchor === current)) {
        clearTimeout(timer);
        return;
      }
      if (!anchor || anchor === trigger(event.relatedTarget)) return;
      close();
      timer = setTimeout(() => show(anchor, false), WAIT);
    });
    listen(host, 'pointerout', (event) => {
      const { target, relatedTarget: next } = event;
      if (!trigger(target) && !tip.current?.contains(target)) return;
      if (tip.current?.contains(next) || (trigger(next) && trigger(next) === trigger(target))) return;
      clearTimeout(timer);
      if (current) timer = setTimeout(close, 100);
    });
    listen(host, 'focusin', ({ target }) => {
      close();
      const anchor = trigger(target);
      if (anchor && target.matches(':focus-visible') && !target.matches('input, textarea, [contenteditable]')) show(anchor, true);
    });
    listen(host, 'focusout', close);
    listen(host, 'scroll', close);
    listen(window, 'pointerdown', close);
    listen(window, 'resize', close);
    listen(window, 'blur', close);
    listen(window, 'keydown', (event) => {
      if (event.key === 'Escape' && current) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
      close();
    });
    return () => { clearTimeout(timer); watchSize.disconnect(); controller.abort(); };
  }, [root]);

  useLayoutEffect(() => {
    if (!open) return undefined;
    const { anchor, text } = open;
    position(tip.current, anchor);
    // Avoid announcing an icon's accessible name twice.
    const describe = text !== anchor.getAttribute('aria-label') && !anchor.hasAttribute('aria-description');
    const previous = anchor.getAttribute('aria-describedby');
    if (describe) anchor.setAttribute('aria-describedby', [previous, id].filter(Boolean).join(' '));
    return () => {
      if (describe && previous) anchor.setAttribute('aria-describedby', previous);
      else if (describe) anchor.removeAttribute('aria-describedby');
    };
  }, [open, id]);

  return open && (
    <div ref={tip} id={id} role="tooltip" className="ws-tip">
      <span>{open.text}</span>{open.keys && <Key of={open.keys} />}
    </div>
  );
}
