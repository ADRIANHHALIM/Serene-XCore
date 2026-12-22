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
  path: <><path d="M3.5 16.5c0-6 3-5 6-7s4-3 6.5-6" />{dot(3.5, 16.5)}{dot(9.5, 9.5)}{dot(16, 3.5)}</>,
  axes: <><path d="M4.5 3v11M9.5 16.5 17 8" />{dot(4.5, 3)}{dot(4.5, 14)}{dot(9.5, 16.5)}{dot(17, 8)}</>,
  probe: <><path d="M3 7V3h4M13 3h4v4M17 13v4h-4M7 17H3v-4" />{dot(10, 10)}</>,
  perio: <><path d="M10 3v14M5 9.5h10" />{dot(10, 3)}{dot(10, 9.5)}{dot(10, 17)}</>,
  calibrate: <><path d="M3 13.5h14M3 10v7M17 10v7M6.5 13.5v-2M10 13.5v-3M13.5 13.5v-2" />{dot(3, 6)}{dot(17, 6)}</>,
  shape: <path d="M4 7l5-3.5 7 3-1 7.5-7 2.5-4.5-4z" strokeDasharray="3 2" />,
  rotateLeft: <><path d="M4.5 3.5v4.5H9" /><path d="M4.8 8a6.5 6.5 0 1 1-1 4.5" /></>,
  rotateRight: <><path d="M15.5 3.5v4.5H11" /><path d="M15.2 8a6.5 6.5 0 1 0 1 4.5" /></>,
  mirror: <><path d="M10 2.5v15" strokeDasharray="2.5 2" /><path d="M7.5 5.5v9h-5zM12.5 5.5v9h5z" /></>,
  imageBack: <>{pane}<path d="M11.5 7 8.5 10l3 3" /></>,
  imageNext: <>{pane}<path d="m8.5 7 3 3-3 3" /></>,
  undo: <path d="M6.5 3 2.5 7l4 4M2.5 7h9a5 5 0 0 1 0 10H7" />,
  redo: <path d="m13.5 3 4 4-4 4M17.5 7h-9a5 5 0 0 0 0 10H13" />,
  keepTool: <path d="M6.5 2.5h7M8 2.5v6l-3 3.5h10l-3-3.5v-6M10 12v6" />,
  crosshairVisible: <path d="M10 1.5V7M10 13v5.5M1.5 10H7M13 10h5.5" />,
  resetViews: <><path d="M2.5 6.5v-4h4M13.5 2.5h4v4M17.5 13.5v4h-4M6.5 17.5h-4v-4" /><rect x="6.5" y="6.5" width="7" height="7" /></>,
  help: <><path d="M6.5 7a3.5 3.5 0 1 1 5.2 3.1c-1.1.6-1.7 1.3-1.7 2.6" />{dot(10, 16.5)}</>,
  filter: <path d="M2.5 4h15M5 8.5h10M7.5 13h5M9 17h2" />,
  invert: <><circle cx="10" cy="10" r="7" /><path d="M10 3a7 7 0 0 1 0 14z" fill="currentColor" stroke="none" /></>,
  layoutMpr: <>{pane}<path d="M10 3.5v13M2.5 11.5h15" /></>,
  layoutArch: <>{pane}<path d="M2.5 10.5h15M7.5 3.5v7M6.5 10.5v6M10 10.5v6M13.5 10.5v6" /></>,
  layoutImplant: <>{pane}<path d="M10 3.5v13M5 6.5h2.5v7H5M12.5 6.5H15v7h-2.5" /></>,
  arrow: <><path d="M4 16 15.5 4.5M9 4h7v7" />{dot(4, 16)}</>,
  text: <><path d="M3 5h14M3 9h14M3 13h7" />{dot(15, 14.5)}</>,
  arch: <><path d="M3.5 16C3.5 8 5.5 4 10 4s6.5 4 6.5 12" />{dot(3.5, 16)}{dot(10, 4)}{dot(16.5, 16)}</>,
  nerve: <><path d="M2.5 6c4 0 5 8 9 8s3-4 6-4" /><path d="M2.5 9.5c2.5 0 4.5 8 9 8 4 0 4-4 6-4" /></>,
  implant: <><path d="M6 5.5h8M7 5.5l.5 9L10 18l2.5-3.5.5-9M7 8.5h6M7.2 11.5h5.6" />{dot(10, 3)}</>,
  capture: <><path d="M2.5 6.5v-4h4M13.5 2.5h4v4M17.5 13.5v4h-4M6.5 17.5h-4v-4" /><path d="M6.5 6.5h7v7.5L10 11.5 6.5 14z" /></>,
  seeThrough: <><path d="m10 2 7 4v8l-7 4-7-4V6z" />{dot(10, 10)}</>,
  report: <><path d="M4.5 2.5h11v15h-11zM7.5 6.5h5M7.5 10h5M7.5 13.5h3" /></>,
  archBack: <path d="M12.5 4.5 7 10l5.5 5.5" />,
  archNext: <path d="M7.5 4.5 13 10l-5.5 5.5" />,
  keyview: <path d="M5.5 3h9v14L10 13.5 5.5 17z" />,
  tooth: <path d="M5 3.5c2-1 3 .5 5 .5s3-1.5 5-.5 1.5 5 .5 7-1 6-2.5 6-1.5-4.5-3-4.5S8.5 16.5 7 16.5s-1.5-4-2.5-6-1.5-6 .5-7z" />,
  pass: <path d="m4 10.5 4 4 8-9" />,
  open: <circle cx="10" cy="10" r="6.5" strokeDasharray="3 2.8" />,
  review: <><circle cx="10" cy="10" r="6.5" />{dot(10, 10)}</>,
  layoutVolume: <path d="m10 2 7 4v8l-7 4-7-4V6zM3 6l7 4 7-4M10 10v8" />,
  panel: <>{pane}<path d="M12 3.5v13" /></>,
  case: <><path d="M7 5h10M7 10h10M7 15h10" />{dot(3.5, 5)}{dot(3.5, 10)}{dot(3.5, 15)}</>,
  view: <><path d="M2.5 5.5h5M12.5 5.5h5M2.5 14.5h9M16.5 14.5h1" /><circle cx="10" cy="5.5" r="2.5" /><circle cx="14" cy="14.5" r="2.5" /></>,
  info: <><circle cx="10" cy="10" r="7.5" /><path d="M10 9v5" />{dot(10, 6)}</>,
  // Four points around one dot: many looks at the same spot.
  assistant: <><path d="M10 1.8c.9 5 3.2 7.3 8.2 8.2-5 .9-7.3 3.2-8.2 8.2-.9-5-3.2-7.3-8.2-8.2 5-.9 7.3-3.2 8.2-8.2z" />{dot(10, 10)}</>,
  send: <path d="M10 16.5v-13M4.5 9 10 3.5 15.5 9" />,
  more: <path d="m6 2 8 8-8 8" strokeWidth="2.4" />,
  trash: <path d="M3 5.5h14M7.5 5.5v-3h5v3M5 5.5l.8 12h8.4l.8-12M8.3 9v5M11.7 9v5" />,
  peek: <><path d="M1.5 10S4.5 4.5 10 4.5 18.5 10 18.5 10 15.5 15.5 10 15.5 1.5 10 1.5 10z" /><path d="m4 17 12-14" /></>,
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
