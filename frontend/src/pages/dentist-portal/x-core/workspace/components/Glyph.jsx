import React from 'react';

/**
 * The workspace's own signs, on a 24-unit grid with one thin round stroke. Drawing tools
 * share a grammar: an open ring is a point that is clicked, so the sign already says how
 * the tool is used. Things of the jaw are drawn as they look on a radiograph.
 */
const ring = (x, y, r = 1.9) => <circle key={`${x}-${y}`} cx={x} cy={y} r={r} fill="var(--glyph-paper, none)" />;
const dot = (x, y, r = 1.3) => <circle key={`d${x}-${y}`} cx={x} cy={y} r={r} fill="currentColor" stroke="none" />;
const frame = <rect x="3.5" y="4.5" width="17" height="15" rx="1.5" />;
const star = 'M12 3c.9 5.6 3.4 8.1 9 9-5.6.9-8.1 3.4-9 9-.9-5.6-3.4-8.1-9-9 5.6-.9 8.1-3.4 9-9z';
const cube = 'm12 3.5 7.5 4.25v8.5L12 20.5l-7.5-4.25v-8.5z';
const molar = 'M6.2 4.2c2.3-1.1 3.6.4 5.8.4s3.5-1.5 5.8-.4c2.4 1.2 2.3 4.6 1.3 7.3-.7 2-.9 8.7-3 8.7-1.9 0-1.6-5.7-4.1-5.7s-2.2 5.7-4.1 5.7c-2.1 0-2.3-6.7-3-8.7-1-2.7-1.1-6.1 1.3-7.3z';
const eye = 'M2.5 12s3.5-6.2 9.5-6.2 9.5 6.2 9.5 6.2-3.5 6.2-9.5 6.2S2.5 12 2.5 12z';

const GLYPHS = {
  select: <path d="M6.5 3.8v14.4l3.7-3.4 2.5 5.4 2.3-1.1-2.5-5.3h5.2z" />,
  // Contrast, the sign radiology viewers use for window and level.
  window: <><circle cx="12" cy="12" r="7.5" /><path d="M12 4.5a7.5 7.5 0 0 1 0 15z" fill="currentColor" stroke="none" /></>,
  invert: <><path d="M4.5 4.5h10v5h-5v5h-5z" /><path d="M9.5 9.5h10v10h-10z" fill="currentColor" /></>,
  filter: <path d="M4 5.5h16l-6.2 7.3v5.4l-3.6 1.8v-7.2z" />,
  pan: <path d="M12 3v18M3 12h18M9.3 5.6 12 3l2.7 2.6M9.3 18.4 12 21l2.7-2.6M5.6 9.3 3 12l2.6 2.7M18.4 9.3 21 12l-2.6 2.7" />,
  zoom: <><circle cx="10.5" cy="10.5" r="6.5" /><path d="m15.3 15.3 5.2 5.2M10.5 7.8v5.4M7.8 10.5h5.4" /></>,

  distance: <><path d="M6.4 17.6 17.6 6.4" />{ring(5, 19)}{ring(19, 5)}</>,
  path: <><path d="M5.2 17.1C5.6 9.8 9.7 14 12.3 11.3M14.4 9.1c2-1.2 3.6-.6 4.4-2.4" />{ring(5, 19)}{ring(13.3, 10.2)}{ring(19, 5)}</>,
  angle: <><path d="M6.1 17.4 15.9 5.6M6.9 19H18" /><path d="M10.6 12.3c2 1.3 3.2 3.6 3.2 6.5" />{ring(5, 19)}</>,
  axes: <><path d="M6 3.500v17M10 20.5 19.5 5" /><path d="M6 9.300c4.2-.6 7.5.5 9.8 2.3" /></>,
  probe: <><path d="m13.2 7.2 3.6 3.6L8.7 19l-4.2.6.6-4.2z" /><path d="m11.7 5.7 6.6 6.6M15 9l3.3-3.3a1.9 1.9 0 0 1 2.7 0 1.9 1.9 0 0 1 0 2.7L17.7 11.7" transform="translate(-1.2 -.3)" /></>,
  // A root in bone that no longer reaches the neck of the tooth.
  perio: <><path d="M8 3.8c1.4-.7 2.4.2 4 .2s2.6-.9 4-.2c1.9 1 1.7 3.6 1.1 5.6-.6 2.2-1.6 10.8-5.1 10.8S7.5 11.6 6.9 9.400C6.3 7.4 6.1 4.8 8 3.800z" /><path d="M2.5 14.500h4.600M16.9 14.500h4.6" /><path d="M2.5 9.500h2M19.5 9.500h2" strokeDasharray="1 1.6" /></>,
  calibrate: <><path d="m3.2 15.8 12.6-12.6 5 5L8.2 20.800z" /><path d="m6.7 12.3 2 2M9.5 9.500l2.9 2.900M12.3 6.700l2 2" /></>,
  arrow: <path d="M5 19 18.5 5.500M10.5 5h8.500v8.5" />,
  text: <><path d="M4 5h16v11h-8.500L7.5 19.500V16H4z" /><path d="M7.5 8.800h9M7.5 12.200h6" /></>,
  ellipse: <><path d="M3.9 10.170A8.5 6 0 0 1 20.1 10.170M3.9 13.830A8.5 6 0 0 0 20.1 13.83" />{ring(3.5, 12)}{ring(20.5, 12)}</>,
  region: <><path d="M8.2 6.300C10.5 4.7 13.7 5.7 16.5 5c3-.7 4.6 2.8 3.2 5.6-1.3 2.5.7 5-1.7 7.2-2.3 2.1-5 .3-8 1.2-3.3 1-6.5-1.2-5.7-4.7.6-2.4.3-4.2 1.4-6" fill="currentColor" fillOpacity=".16" />{ring(6.5, 6.7, 1.7)}</>,
  brush: <><path d="M20.3 3.700c-3.6 1.2-8 5-10.2 8.600l1.6 1.600c3.6-2.2 7.4-6.6 8.6-10.200z" /><path d="M9.6 12.900c-2.6-.4-4 1.4-4.2 3.5-.1 1.5-.8 2.5-1.9 3.1 3 1 7.5.5 7.7-3.5 0-.6-.1-1-.2-1.500z" /></>,
  // A region with the spot it grew from; its outlines in slices; a ball that adds; an eraser.
  // A condyle in its socket; the same with its poles marked.
  joint: <><path d="M3.500 9.500C6.500 9.500 6.800 4.500 12 4.500s5.500 5 8.500 5" /><path d="M9.200 20.500c.3-2.800-.9-4.600-1.400-6.600-.6-2.700 1.400-5.200 4.200-5.200s4.800 2.500 4.200 5.200c-.5 2-1.700 3.800-1.400 6.600" /></>,
  jointPoles: <><path d="M6.900 12.700h10.200" /><path d="M6.300 9.500c2.800-3.600 8.600-3.600 11.400 0M6.300 15.900c2.800 3.200 8.600 3.200 11.400 0" />{ring(5, 12.700)}{ring(19, 12.700)}</>,
  segment: <><path d="M12 3.6c3.4 0 4.200 2.300 6.200 4 2.200 1.900 2.600 4.700 1.200 7.200-1.500 2.700-4.200 2.200-6.300 4.300-2 2-6 1.500-7.900-.9-1.900-2.400-.3-4.600-1-7C3.500 8.200 6.700 3.600 12 3.600z" fill="currentColor" fillOpacity=".2" />{dot(12, 11.8, 1.700)}<path d="M12 7.300v1.500M12 14.800v1.500M7.500 11.800H9M15 11.800h1.500" /></>,
  segmentOutline: <><ellipse cx="12" cy="5.800" rx="4.500" ry="2.200" /><ellipse cx="12" cy="18" rx="6" ry="2.600" /><path d="M5.500 11.800c0 1.500 2.900 2.700 6.500 2.700s6.500-1.200 6.500-2.700" strokeDasharray="2 1.900" /><path d="M7.500 5.800 6 18M16.500 5.800 18 18" strokeDasharray="1.500 2.300" /></>,
  segmentPaint: <><circle cx="10" cy="13.500" r="6.500" fill="currentColor" fillOpacity=".2" /><path d="M18.500 3v6M15.500 6h6" /></>,
  segmentErase: <><path d="m8.700 19.500-4.600-4.600a1.500 1.500 0 0 1 0-2.100l8.400-8.400a1.500 1.500 0 0 1 2.100 0l5 5a1.500 1.500 0 0 1 0 2.100l-8 8z" /><path d="m8.300 8.600 7.100 7.100M7 19.500h13" /></>,
  shape: <path d="M5 8.5 11.5 4l8 3.5-1 9-8.5 3-5.5-5z" strokeDasharray="3 2.2" />,

  arch: <><path d="M5 17.800C4.9 9.5 6.6 5 10.3 4.600M13.7 4.600C17.4 5 19.1 9.5 19 17.8" />{ring(5, 19.5, 1.7)}{ring(12, 4.5, 1.7)}{ring(19, 19.5, 1.7)}</>,
  nerve: <><path d="M2.5 7.500c6-.4 6.6 7.8 12 8.3 2.7.2 3.8-1.7 3.9-4.3" /><path d="M2.5 11.300c4.3 0 5.5 7.7 11.7 8.3 5 .4 7.7-3 7.8-8.1" /><ellipse cx="20.2" cy="10" rx="1.9" ry="1.5" /></>,
  implant: <><path d="M7.7 3.500h8.600v2.700H7.700z" /><path d="M8.5 6.2 7.7 8l1.2 1.1-1 1.5 1.3 1.1-.9 1.5 1.4 1.1-.8 1.5 1.5 1.1-.5 1.300c.4 1.7 1.1 2.3 2.1 2.300s1.7-.6 2.1-2.300l-.5-1.3 1.5-1.1-.8-1.5 1.4-1.1-.9-1.5 1.3-1.1-1-1.500L16.3 8l-.8-1.8" /><path d="m8.9 9.1 6.2 1.500M9.2 11.700l5.5 1.500M9.7 14.300l4.5 1.5" /></>,
  tooth: <path d={molar} />,
  crown: <><path d="M6.500 12.500C5 9 5 5.300 7.800 4.700c1.700-.4 2.600.9 4.200.9s2.500-1.300 4.200-.9c2.800.6 2.800 4.300 1.300 7.800z" /><path d="M10 12.500v3h4v-3M9.500 15.500h5l-.6 5h-3.800z" /></>,

  capture: <><path d="M3.5 8a1.5 1.5 0 0 1 1.5-1.500h2.800L9.3 4.500h5.400l1.5 2H19A1.5 1.5 0 0 1 20.5 8v9.500A1.5 1.5 0 0 1 19 19H5a1.5 1.5 0 0 1-1.5-1.500z" /><circle cx="12" cy="12.5" r="3.7" /></>,
  keyview: <path d="M6.5 4h11v16.500L12 16.300l-5.5 4.200z" />,
  report: <><path d="M6 3.500h8l4.5 4.500v12.500H6z" /><path d="M14 3.500V8h4.500M9 12h6.500M9 15h6.500M9 18h4" /></>,
  palette: <><circle cx="10.5" cy="10.5" r="6.5" /><path d="m15.3 15.3 5.2 5.2" /></>,
  undo: <path d="M8.5 4.5 4 9l4.5 4.500M4 9h10a5.5 5.5 0 0 1 0 11H9" />,
  redo: <path d="M15.5 4.5 20 9l-4.5 4.500M20 9H10a5.5 5.5 0 0 0 0 11h5" />,
  keepTool: <path d="M8.5 3.500h7M9.7 3.500v6.200L6.5 13.500v1.500h11v-1.500l-3.2-3.800V3.500M12 15v6" />,
  crosshairVisible: <><path d="M12 2.500v6.300M12 15.200v6.300M2.5 12h6.300M15.2 12h6.3" />{dot(12, 12, 1)}</>,
  peek: <><path d={eye} /><circle cx="12" cy="12" r="2.8" /><path d="m4.5 19.5 15-15" /></>,
  resetViews: <><path d="M4 8.500V4h4.500M15.5 4H20v4.500M20 15.500V20h-4.500M8.5 20H4v-4.5" /><rect x="8" y="8" width="8" height="8" rx=".5" /></>,
  rotateLeft: <path d="M5 4.500V10h5.500M5.4 9.700a7.7 7.7 0 1 1-1.1 4.8" />,
  rotateRight: <path d="M19 4.500V10h-5.500M18.6 9.700a7.7 7.7 0 1 0 1.1 4.8" />,
  mirror: <><path d="M12 3v18" strokeDasharray="2.5 2.2" /><path d="M9 6.500v11H3.500zM15 6.500v11h5.500z" /></>,
  imageBack: <>{frame}<path d="m13.5 8.5-3.5 3.5 3.5 3.5" /></>,
  imageNext: <>{frame}<path d="m10.5 8.5 3.5 3.5-3.5 3.5" /></>,
  archBack: <path d="m14.5 5.5-6.5 6.5 6.5 6.5" />,
  archNext: <path d="m9.5 5.5 6.5 6.5-6.5 6.5" />,
  seeThrough: <><path d={cube} strokeDasharray="2.6 2" />{dot(12, 12, 2)}</>,

  layoutMpr: <>{frame}<path d="M12 4.500v15M3.5 12h17" /></>,
  layoutArch: <>{frame}<path d="M3.5 12.500h17M7.75 12.500v7M12 12.500v7M16.25 12.500v7M7 9.800c.8-3.2 9.2-3.2 10 0" /></>,
  layoutImplant: <>{frame}<path d="M12 4.500v15M6.3 8h3M6.7 8l.5 6.5.6 1 .6-1 .5-6.500M14.7 8h3M15.1 8l.5 6.5.6 1 .6-1 .5-6.5" /></>,
  layoutTmj: <>{frame}<path d="M12 4.500v15M5.300 9.500c.8-2.600 4.200-2.600 5 0M6.600 16.500v-3.200c0-2.700 2.700-2.700 2.700 0v3.200M13.700 9.500c.8-2.600 4.200-2.600 5 0M14.700 16.500v-3.200c0-2.700 2.700-2.700 2.700 0v3.200" /></>,
  layoutVolume: <path d={`${cube}M4.5 7.75 12 12l7.5-4.250M12 12v8.5`} />,

  // Two films side by side, the first a little behind.
  compare: <><path d="M10.500 5.500h-7v13h7M13.500 5.500h7v13h-7z" /><path d="M12 3.500v17" strokeDasharray="2.200 2" /></>,
  case: <><path d="M9 6.500h11M9 12h11M9 17.500h11" />{dot(5, 6.5)}{dot(5, 12)}{dot(5, 17.5)}</>,
  view: <><path d="M3.5 7.500h8M16.5 7.500h4M3.5 16.500h3M11.5 16.500h9" /><circle cx="14" cy="7.5" r="2.5" /><circle cx="9" cy="16.5" r="2.5" /></>,
  info: <><circle cx="12" cy="12" r="8.5" /><path d="M12 11v5.5" />{dot(12, 7.8, 1)}</>,
  approval: <><path d="M8.500 5H6v15.500h12V5h-2.500" /><path d="M8.500 3.500h7v3.200h-7z" /><path d="m9 13.200 2.200 2.200 4-4.400" /></>,
  help: <><circle cx="12" cy="12" r="8.5" /><path d="M9.3 9.600a2.7 2.7 0 1 1 4 2.400c-.9.5-1.3 1-1.3 2" />{dot(12, 16.7, .95)}</>,
  assistant: <path d={star} />,
  send: <path d="M12 19V5.500M6 11.5l6-6 6 6" />,
  plus: <path d="M12 5v14M5 12h14" />,
  file: <><path d="M6.500 3.500h7l4 4v13h-11z" /><path d="M13.500 3.500v4h4" /></>,
  halt: <rect x="7" y="7" width="10" height="10" rx="1.5" />,
  panel: <>{frame}<path d="M14.5 4.500v15" /></>,
  minimize: <path d="M6 17.500h12" />,

  pass: <path d="m5 12.5 4.7 4.700L19 7.5" />,
  open: <circle cx="12" cy="12" r="7.5" strokeDasharray="3 2.9" />,
  review: <><circle cx="12" cy="12" r="7.5" />{dot(12, 12, 2)}</>,
  warn: <><path d="M12 4 21 19.500H3z" /><path d="M12 10v4.5" />{dot(12, 17, .95)}</>,
  eye: <><path d={eye} /><circle cx="12" cy="12" r="2.8" /></>,
  eyeOff: <path d="M3 10.500s3.3 5 9 5 9-5 9-5M12 15.500V19M6.3 14l-2 2.800M17.7 14l2 2.8" />,
  lock: <><rect x="5.5" y="10.5" width="13" height="9.5" rx="1.5" /><path d="M8.5 10.500V8a3.5 3.5 0 0 1 7 0v2.5" /></>,
  unlock: <><rect x="5.5" y="10.5" width="13" height="9.5" rx="1.5" /><path d="M8.5 10.500V7.500a3.5 3.5 0 0 1 6.8-1.2" /></>,
  trash: <path d="M4 6.500h16M9 6.500V4h6v2.500M6 6.500l.9 13.500h10.200L18 6.500M10 10.500v6M14 10.500v6" />,
  maximize: <path d="M14 4.500h5.500V10M10 19.500H4.500V14M19.5 4.5 13.5 10.500M4.5 19.500l6-6" />,
  restore: <path d="M19.5 10H14V4.500M4.5 14H10v5.500M14 10l6-6M10 14l-6 6" />,
  back: <path d="m14.5 5-7 7 7 7" />,
  close: <path d="m5.5 5.5 13 13M18.5 5.500l-13 13" />,
  dots: <>{dot(5, 12, 1.6)}{dot(12, 12, 1.6)}{dot(19, 12, 1.6)}</>,
  grip: <>{[6, 12, 18].flatMap((y) => [dot(9, y, 1.5), dot(15, y, 1.5)])}</>,
  diameter: <><circle cx="12" cy="12" r="6.5" /><path d="m5 19 14-14" /></>,
  length: <path d="M12 4v16M8.5 7.5 12 4l3.5 3.5M8.5 16.5 12 20l3.5-3.5" />,
  // The screens around the workspace.
  upload: <><path d="M12 15.5V4.5M7.500 9 12 4.500 16.500 9" /><path d="M4.5 15v4.500h15V15" /></>,
  share: <><path d="m8.300 10.800 7.400-4M8.300 13.200l7.400 4" />{ring(6, 12, 2.5)}{ring(18, 5.5, 2.5)}{ring(18, 18.500, 2.5)}</>,
  person: <><circle cx="12" cy="8" r="4" /><path d="M4.500 20.500c.6-4.300 3.600-6.500 7.500-6.500s6.900 2.200 7.500 6.500" /></>,
  grid: <path d="M4.500 4.500h6v6h-6zM13.500 4.500h6v6h-6zM4.500 13.500h6v6h-6zM13.500 13.500h6v6h-6z" />,
  sun: <><circle cx="12" cy="12" r="4" /><path d="M12 2.500v2.500M12 19v2.500M2.500 12H5M19 12h2.500M5.300 5.300l1.800 1.800M16.900 16.900l1.800 1.800M5.300 18.700l1.800-1.800M16.900 7.100l1.800-1.800" /></>,
  moon: <path d="M19.500 14.500A8 8 0 0 1 9.500 4.500a8 8 0 1 0 10 10z" />,
  leave: <path d="M13.500 4.500h-9v15h9M9.500 12h11M16.500 8l4 4-4 4" />,
  folder: <path d="M3.500 18.500v-13h6l2 2.500h9v10.500z" />,
  more: <path d="m8 4 8 8-8 8" strokeWidth="2.6" />,
};

export const SIGNS = Object.freeze(Object.keys(GLYPHS));

export default function Glyph({ of, size = 20, ...rest }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth={size < 18 ? 1.7 : 1.35} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...rest}>
      {GLYPHS[of]}
    </svg>
  );
}
