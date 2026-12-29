import React from 'react';
import {
  ArrowLeft, ArrowUp, ArrowUpRight, Bookmark, Box, Brush, Camera, Check, ChevronLeft,
  ChevronRight, CircleDashed, CircleDot, CircleHelp, CircleMinus, CirclePlus, ClipboardCheck,
  ClipboardPenLine, Columns2, Crosshair, Ellipsis, Eraser, Eye, EyeOff, File, FileText,
  FlipHorizontal, Folder, GripVertical, Info, LayoutGrid, List, Lock, LockOpen, LogOut,
  Maximize, Maximize2, Minimize, Minimize2, Minus, Moon, MousePointer2, Move, Orbit, PanelRight,
  Pin, Pipette, Plus, Redo2, RotateCcw, RotateCcwSquare, RotateCwSquare, Ruler, ScanSearch, Search,
  Share2, SlidersHorizontal, Sparkles, Square, Sun, Trash2, TriangleAlert, Type, Undo2,
  Upload, UserRound, X, ZoomIn,
} from 'lucide-react';

// Use the portal's icon set for familiar actions. A bookmark saves a view in
// the study, while a camera takes a 2D capture.
const controls = {
  select: MousePointer2, pan: Move, zoom: ZoomIn, probe: Pipette, calibrate: Ruler,
  arrow: ArrowUpRight, text: Type, brush: Brush, segmentErase: Eraser,
  brushSmaller: CircleMinus, brushLarger: CirclePlus,
  regionCapture: Camera, capture: Bookmark, keyview: Bookmark, report: ClipboardPenLine, words: FileText,
  focusMode: Maximize, exitFocus: Minimize, palette: Search, undo: Undo2, redo: Redo2,
  keepTool: Pin, crosshairVisible: Crosshair, peek: EyeOff, resetViews: RotateCcw,
  rotateLeft: RotateCcwSquare, rotateRight: RotateCwSquare, mirror: FlipHorizontal,
  archBack: ChevronLeft, archNext: ChevronRight, layoutVolume: Box, viewDirection: Orbit, detect: ScanSearch,
  compare: Columns2, case: List, view: SlidersHorizontal, info: Info, approval: ClipboardCheck,
  help: CircleHelp, assistant: Sparkles, send: ArrowUp, plus: Plus, minus: Minus, file: File,
  halt: Square, panel: PanelRight, minimize: Minus, pass: Check, open: CircleDashed,
  review: CircleDot, warn: TriangleAlert, eye: Eye, eyeOff: EyeOff, lock: Lock, unlock: LockOpen,
  trash: Trash2, maximize: Maximize2, restore: Minimize2, back: ArrowLeft, close: X,
  dots: Ellipsis, grip: GripVertical, upload: Upload, share: Share2, person: UserRound,
  grid: LayoutGrid, sun: Sun, moon: Moon, leave: LogOut, folder: Folder,
};

// Imaging tools use the same 24-unit grid. Hollow points indicate locations
// placed by the reader. A solid point marks the seed of a segmentation.
const point = (x, y, r = 2) => <circle cx={x} cy={y} r={r} />;
const frame = <rect x="2.5" y="4" width="19" height="16" rx="2" />;
const imaging = {
  window: <><circle cx="12" cy="12" r="9" /><path d="M12 3a9 9 0 0 1 0 18Z" fill="currentColor" stroke="none" /></>,
  invert: <><rect x="3" y="3" width="18" height="18" rx="3" /><path d="M4 20 20 4v15q0 1-1 1Z" fill="currentColor" stroke="none" /></>,
  filter: <><circle cx="9" cy="12" r="6.5" /><circle cx="15" cy="12" r="6.5" fill="currentColor" fillOpacity=".2" /></>,
  distance: <><path d="m6.5 17.5 11-11" />{point(5, 19)}{point(19, 5)}</>,
  path: <><path d="m5.5 16 4.3-8M12.5 7.5 18 14" />{point(4.5, 18)}{point(11, 6)}{point(19.5, 15.5)}</>,
  angle: <><path d="M17 4 4 19h17M10 12a9 9 0 0 1 4 7" />{point(4, 19, 1.4)}</>,
  axes: <path d="M4 4v16M9 20 21 5M4 10a12 12 0 0 1 11 2.5" />,
  ellipse: <><ellipse cx="12" cy="12" rx="9" ry="6.5" /><path d="M7 12h10" strokeDasharray="2 3" /></>,
  region: <path d="M4 10C3 5 8 3 13 4c6 1 9 4 7 10-1 4-6 7-10 6-4-1-8-4-6-10Z" strokeDasharray="3.3 3" fill="currentColor" fillOpacity=".15" />,
  shape: <path d="M5 8 12 4l8 4-1 9-9 3-6-5Z" strokeDasharray="3 2" />,
  segment: <><path d="M4 11C2 5 9 2 14 4s9 6 6 11c-1 2-4 2-6 4-4 4-11 0-10-4Z" fill="currentColor" fillOpacity=".14" /><circle cx="12" cy="11.5" r="2.2" fill="currentColor" stroke="none" /></>,
  segmentOutline: <><path d="m12 3 9 4-9 4-9-4ZM3 17l9 4 9-4" /><path d="m3 12 9 4 9-4" strokeDasharray="2 3" /></>,
  segmentPaint: <><circle cx="9.5" cy="14.5" r="6.5" fill="currentColor" fillOpacity=".18" /><path d="M18 3v6m-3-3h6" /></>,
  // The height from the CEJ to the alveolar crest is measured along the root.
  perio: <><path d="M9 4c2-2 3 0 5 0s3-2 5 0c2 2 .5 5 0 7-1 5-3 10-5 10s-4-5-5-10c-.5-2-2-5 0-7Z" /><path d="M3 9v6M2 9h3m-3 6h4M10 9h8" /></>,
  joint: <path d="M2.5 10C6 10 6 4 12 4s6 6 9.5 6M9 21c0-4-3-5-2-9 1-4.5 9-4.5 10 0 1 4-2 5-2 9" />,
  jointPoles: <><path d="M6 12h12M6 8q6-6 12 0M6 16q6 6 12 0" />{point(4, 12)}{point(20, 12)}</>,
  arch: <><path d="M4 17Q4 6 10 5m4 0q6 1 6 12" />{point(4, 19, 1.75)}{point(12, 5, 1.75)}{point(20, 19, 1.75)}</>,
  nerve: <><path d="M3 5c5 1 5 9 11 9 2 0 3-2 3-4M3 10c3 2 4 9 11 9 5 0 7-4 7-9" /><ellipse cx="19" cy="9" rx="2" ry="1.5" /></>,
  implant: <><rect x="6" y="2.5" width="12" height="4" rx="1.2" /><path d="m8 6.5 1.6 12a2.42 2.42 0 0 0 4.8 0L16 6.5M7 9l10 2m-9 2 8 1.6M9 17l6 1.2" /></>,
  tooth: <path d="M5 4c2-2 5 0 7 0s5-2 7 0c3 3 0 7-1 11-.7 3-1 6-3 6s-1-6-3-6-1 6-3 6-2.3-3-3-6C5 11 2 7 5 4Z" />,
  crown: <path d="M6 12C3 5 6 2 10 4q2 1 4 0c4-2 7 1 4 8ZM10 12l1 9h2l1-9M9 16h6" />,
  diameter: <><circle cx="12" cy="12" r="7" /><path d="M3 21 21 3" /></>,
  length: <path d="M12 3v18M8 7l4-4 4 4M8 17l4 4 4-4" />,
  seeThrough: <><rect x="3" y="3" width="13" height="13" rx="3" fill="currentColor" fillOpacity=".18" /><rect x="8" y="8" width="13" height="13" rx="3" strokeDasharray="3 2.4" /></>,
  imageBack: <>{frame}<path d="m14 8-4 4 4 4" /></>,
  imageNext: <>{frame}<path d="m10 8 4 4-4 4" /></>,
  layoutMpr: <>{frame}<path d="M12 4v16M3 12h18" /></>,
  layoutArch: <>{frame}<path d="M3 13h18M9 13v7m6-7v7M7 10q5-5 10 0" /></>,
  layoutImplant: <><path d="M2.5 10V4h5M16.5 4h5v6M2.5 15v5h5m9 0h5v-5M8 7h8m-7 0 2 10h2l2-10M8 10l8 2m-7 1.5 6 1.5" /></>,
  layoutTmj: <><path d="M4 10v3c0 3 6 7.5 8 7.5s8-4.5 8-7.5v-3M8 9l1 4q3 2 6 0l1-4" />{point(4, 6, 2.2)}{point(20, 6, 2.2)}</>,
  more: <path d="m8 4 8 8-8 8" strokeWidth="2.6" />,
};

export const SIGNS = Object.freeze([...Object.keys(controls), ...Object.keys(imaging)]);

export default function Glyph({ of, size = 20, ...rest }) {
  const Icon = controls[of];
  const strokeWidth = size < 18 ? 2 : 1.8;
  if (Icon) return <Icon size={size} strokeWidth={strokeWidth} aria-hidden="true" {...rest} />;
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth={strokeWidth}
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...rest}>
      {imaging[of]}
    </svg>
  );
}
