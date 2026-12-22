import React from 'react';

/**
 * The workspace's own signs, drawn on a 20-unit grid with one 1.4 stroke and square
 * ends. One rule carries the drawing tools: a solid dot is a click. Distance shows two
 * dots, angle three, grey value one, so the sign already says how the tool is used.
 */
const dot = (x, y) => <circle key={`${x}-${y}`} cx={x} cy={y} r="2" fill="currentColor" stroke="none" />;
const pane = <rect x="2.5" y="3.5" width="15" height="13" />;

const GLYPHS = {
  select: <path d="M5 2.5v13l3.4-3.2 2.2 5 2.2-1-2.2-4.8h4.7z" />,
  window: (
    <>
      <path d="M2.5 16.5v-3h3.75v-3H10v-3h3.75v-4h3.75v13z" />
      <path d="M10 16.5v-9h3.75v-4h3.75v13z" fill="currentColor" stroke="none" />
    </>
  ),
  pan: <path d="M10 2v16M2 10h16M7.5 4.5 10 2l2.5 2.5M7.5 15.5 10 18l2.5-2.5M4.5 7.5 2 10l2.5 2.5M15.5 7.5 18 10l-2.5 2.5" />,
  zoom: <><circle cx="8.5" cy="8.5" r="6" /><path d="m13 13 5 5M8.5 6v5M6 8.5h5" /></>,
  distance: <><path d="M4 16 16 4" />{dot(4, 16)}{dot(16, 4)}</>,
  angle: <><path d="M14.5 3.5 4 16h13" /><path d="M8 11.3a6 6 0 0 1 2.2 4.7" />{dot(14.5, 3.5)}{dot(4, 16)}{dot(17, 16)}</>,
  probe: <><path d="M3 7V3h4M13 3h4v4M17 13v4h-4M7 17H3v-4" />{dot(10, 10)}</>,
  undo: <path d="M6.5 3 2.5 7l4 4M2.5 7h9a5 5 0 0 1 0 10H7" />,
  redo: <path d="m13.5 3 4 4-4 4M17.5 7h-9a5 5 0 0 0 0 10H13" />,
  keepTool: <path d="M6.5 2.5h7M8 2.5v6l-3 3.5h10l-3-3.5v-6M10 12v6" />,
  crosshairVisible: <path d="M10 1.5V7M10 13v5.5M1.5 10H7M13 10h5.5" />,
  resetViews: <><path d="M2.5 6.5v-4h4M13.5 2.5h4v4M17.5 13.5v4h-4M6.5 17.5h-4v-4" /><rect x="6.5" y="6.5" width="7" height="7" /></>,
  help: <><path d="M6.5 7a3.5 3.5 0 1 1 5.2 3.1c-1.1.6-1.7 1.3-1.7 2.6" />{dot(10, 16.5)}</>,
  invert: <><circle cx="10" cy="10" r="7" /><path d="M10 3a7 7 0 0 1 0 14z" fill="currentColor" stroke="none" /></>,
  layoutMpr: <>{pane}<path d="M10 3.5v13M2.5 11.5h15" /></>,
  layoutAxial: <>{pane}<path d="M6 13.5V11a4 4 0 0 1 8 0v2.5" /></>,
  layoutCoronal: <>{pane}<path d="M5.5 8.5h9M5.5 11.5h9" /></>,
  layoutSagittal: <>{pane}<path d="M8.5 6v8M11.5 6v8" /></>,
  layoutVolume: <path d="m10 2 7 4v8l-7 4-7-4V6zM3 6l7 4 7-4M10 10v8" />,
  inspector: <>{pane}<path d="M12 3.5v13" /></>,
  palette: <><circle cx="8.5" cy="8.5" r="5.5" /><path d="m12.7 12.7 5 5" /></>,
  back: <path d="M12.5 3.5 6 10l6.5 6.5" />,
  close: <path d="m4.5 4.5 11 11M15.5 4.5l-11 11" />,
  warn: <><path d="M10 2.5 18.5 17h-17zM10 8v4.5" />{dot(10, 14.8)}</>,
  eye: <><path d="M1.5 10S4.5 4.5 10 4.5 18.5 10 18.5 10 15.5 15.5 10 15.5 1.5 10 1.5 10z" />{dot(10, 10)}</>,
  eyeOff: <path d="M1.5 8.5S4.5 13 10 13s8.5-4.5 8.5-4.5M10 13v3M4.7 11.5 3 14M15.3 11.5 17 14" />,
  lock: <><rect x="4" y="9" width="12" height="8.5" /><path d="M6.5 9V6a3.5 3.5 0 0 1 7 0v3" /></>,
  maximize: <path d="M11.5 3.5h5v5M8.5 16.5h-5v-5" />,
  restore: <path d="M16.5 8.5h-5v-5M3.5 11.5h5v5" />,
};

export default function Glyph({ of, size = 20, ...rest }) {
  return (
    <svg viewBox="0 0 20 20" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true" {...rest}>
      {GLYPHS[of]}
    </svg>
  );
}
