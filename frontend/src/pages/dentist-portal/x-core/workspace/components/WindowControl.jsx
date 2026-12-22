import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { buildWindowScale } from '../volume/windowing.mjs';
import { nativeToStored } from '../volume/sourceVolume.mjs';
import { formatNumber, t } from '../strings.id.mjs';

const HEIGHT = 92;
const copy = t.inspector;

/**
 * The window is set on the scan's own histogram. Every column is painted in the grey it
 * currently gets on screen, so what a setting hides or flattens is visible before looking
 * at the image. The two edges and the area between them can be dragged.
 */
export default function WindowControl({ volume, window: win, lut, dispatch }) {
  const { domain: [low, high], heights } = useMemo(() => buildWindowScale(volume), [volume]);
  const hostRef = useRef(null);
  const canvasRef = useRef(null);
  const dragRef = useRef(null);
  const [width, setWidth] = useState(0);

  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(Math.round(entry.contentRect.width)));
    observer.observe(hostRef.current);
    return () => observer.disconnect();
  }, []);

  const span = high - low;
  const toX = (value) => Math.max(0, Math.min(width, ((value - low) / span) * width));
  const edges = [win.center - (win.width / 2), win.center + (win.width / 2)];
  const [x0, x1] = edges.map(toX);

  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!width) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = width * dpr;
    canvas.height = HEIGHT * dpr;
    const context = canvas.getContext('2d');
    context.scale(dpr, dpr);
    const column = (x) => heights[Math.min(heights.length - 1, Math.floor((x / width) * heights.length))] * (HEIGHT - 8);
    for (let x = 0; x < width; x += 1) {
      const stored = Math.max(0, Math.min(65535, Math.round(nativeToStored(volume, low + ((x / width) * span)))));
      const grey = lut[stored] & 0xff;
      context.fillStyle = `rgb(${grey} ${grey} ${grey})`;
      context.fillRect(x, HEIGHT - column(x), 1, column(x));
    }
    // Outline, so the part that is currently black can still be read.
    context.strokeStyle = '#7d786e';
    context.beginPath();
    for (let x = 0; x < width; x += 1) context.lineTo(x + 0.5, HEIGHT - column(x) - 0.5);
    context.stroke();
  }, [heights, low, lut, span, volume, width]);

  const setEdges = (a, b) => {
    const least = span / 500;
    if (b - a >= least) dispatch({ type: 'window', patch: { width: b - a, center: (a + b) / 2 } });
  };
  const localX = (event) => event.clientX - hostRef.current.getBoundingClientRect().left;

  const onPointerDown = (event) => {
    if (event.button !== 0) return;
    const x = localX(event);
    const [toLow, toHigh] = [Math.abs(x - x0), Math.abs(x - x1)];
    let part = x > x0 && x < x1 ? 'both' : null;
    if (Math.min(toLow, toHigh) < 9 || !part) part = toLow < toHigh ? 'low' : 'high';
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = { part, x, edges };
  };
  const onPointerMove = (event) => {
    const drag = dragRef.current;
    if (!drag) return;
    const delta = ((localX(event) - drag.x) / width) * span;
    setEdges(drag.edges[0] + (drag.part === 'high' ? 0 : delta), drag.edges[1] + (drag.part === 'low' ? 0 : delta));
  };
  const onKeyDown = (which) => (event) => {
    const step = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[event.key];
    if (!step) return;
    event.preventDefault();
    event.stopPropagation();
    const delta = step * (span / (event.shiftKey ? 20 : 200));
    setEdges(edges[0] + (which === 0 ? delta : 0), edges[1] + (which === 1 ? delta : 0));
  };

  return (
    <div
      ref={hostRef}
      className="ws-histogram"
      style={{ height: HEIGHT }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={() => { dragRef.current = null; }}
      onPointerCancel={() => { dragRef.current = null; }}
    >
      <canvas ref={canvasRef} />
      <svg aria-hidden="true"><line x1={x0} y1={win.invert ? 0 : HEIGHT} x2={x1} y2={win.invert ? HEIGHT : 0} /></svg>
      {[x0, x1].map((x, which) => (
        <i
          key={which}
          role="slider"
          tabIndex={0}
          aria-label={which ? copy.windowHigh : copy.windowLow}
          aria-valuemin={Math.round(low)}
          aria-valuemax={Math.round(high)}
          aria-valuenow={Math.round(edges[which])}
          aria-valuetext={formatNumber(edges[which], 0)}
          style={{ left: x }}
          onKeyDown={onKeyDown(which)}
        />
      ))}
    </div>
  );
}
