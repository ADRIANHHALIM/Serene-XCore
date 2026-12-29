import React, { useLayoutEffect, useRef } from 'react';

// Limit pointer lighting to control surfaces. Moving over a scan never updates the frame.
export function reflectPointer({ currentTarget, clientX, pointerType }) {
  if (pointerType === 'touch' || getComputedStyle(currentTarget).getPropertyValue('--ws-reflect') !== '1') return;
  const x = Math.round(clientX - currentTarget.getBoundingClientRect().left);
  currentTarget.style.setProperty('--ws-light-x', x + 'px');
}

// A single highlight behind the row travels independently of the buttons and their hit areas.
export default function GlassLens({ selection, target }) {
  const ref = useRef(null);
  const motion = useRef(null);
  useLayoutEffect(() => {
    const lens = ref.current;
    const row = lens.parentElement;
    const active = row.querySelector(target);
    const canMove = window.matchMedia('(prefers-reduced-motion: no-preference)').matches;
    // Read the in-flight position before retargeting a rapid sequence of shortcuts.
    const from = lens.getBoundingClientRect();
    motion.current?.cancel();
    if (!active) {
      if (canMove && from.width) {
        motion.current = lens.animate([{ opacity: 1 }, { opacity: 0, transform: 'scale(.85)' }],
          { duration: 140, easing: 'ease-out', fill: 'forwards' });
        motion.current.onfinish = (event) => {
          if (event.target === motion.current) lens.hidden = true;
        };
      } else lens.hidden = true;
      return;
    }
    const place = () => {
      const bounds = row.getBoundingClientRect();
      const box = active.getBoundingClientRect();
      Object.assign(lens.style, {
        left: box.left - bounds.left + 'px', top: box.top - bounds.top + 'px',
        width: box.width + 'px', height: box.height + 'px',
      });
      return box;
    };

    lens.hidden = false;
    const to = place();
    const dx = from.left + from.width / 2 - to.left - to.width / 2;
    if (canMove && to.width && lens.offsetWidth) {
      if (from.width && Math.abs(dx) > 1) {
        const ratio = from.width / to.width;
        const stretch = 1 + Math.min(0.36, Math.abs(dx) / to.width * 0.13);
        motion.current = lens.animate([
          { transform: `translateX(${dx}px) scale(${ratio},${from.height / to.height})`, easing: 'cubic-bezier(.25,0,.61,.5)' },
          { transform: `translateX(${dx * 0.56}px) scale(${Math.max(ratio, stretch)},.91)`, offset: .29, easing: 'cubic-bezier(.28,.46,.27,1)' },
          { transform: `translateX(${-Math.sign(dx) * 2}px) scale(.97,1.03)`, offset: .76, easing: 'ease-out' },
          { transform: 'none' },
        ], { duration: 275 + Math.min(110, Math.abs(dx) * .22) });
      } else if (!from.width) {
        motion.current = lens.animate([{ transform: 'scale(.8)', opacity: 0 }, { transform: 'none', opacity: 1 }],
          { duration: 240, easing: 'cubic-bezier(.2,.8,.25,1.24)' });
      }
    }
    const observer = new ResizeObserver(place);
    observer.observe(row);
    observer.observe(active);
    return () => observer.disconnect();
  }, [selection, target]);

  return <span className="ws-lens" aria-hidden="true" ref={ref} />;
}
