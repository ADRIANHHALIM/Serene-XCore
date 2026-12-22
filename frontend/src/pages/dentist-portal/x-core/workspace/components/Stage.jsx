import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { arrangePanes, sectionCells } from '../volume/arrange.mjs';
import { visiblePanes } from '../state/workspaceState.mjs';
import { t } from '../strings.id.mjs';
import { AlignedPane, PanoPane, PicturePane, SectionsPane, SlicePane } from './Panes';
import VolumePane from './VolumePane';

const silent = { set: () => {} };

/**
 * All pictures of the current layout. With `still` it is a picture of a saved view for
 * the report: the same drawing code on the same data, without anything to operate.
 */
export default function Stage({ state, dispatch, lut, readOnly, spaceHeld = false, hover = silent, run, onMenu, snapshotRef, still = false }) {
  const stageRef = useRef(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([{ contentRect: { width, height } }]) => setSize({ width, height }));
    observer.observe(stageRef.current);
    return () => observer.disconnect();
  }, []);

  const { volume, layout } = state;
  const panes = visiblePanes(state);
  const custom = state.splits[layout];
  const { rects, scales, split } = useMemo(
    () => arrangePanes({ layout, panes, volume, size, custom }),
    // `panes` is derived from these two and a new array every time.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [layout, state.maximized, volume, size, custom],
  );
  const { gapMm } = state.sections;
  const { offsets, sectionScale } = useMemo(() => {
    if (!rects.sections) return { offsets: [0], sectionScale: 1 };
    const { count, scale } = sectionCells(volume, rects.sections);
    return { offsets: Array.from({ length: count }, (_, i) => (i - ((count - 1) / 2)) * gapMm), sectionScale: scale };
  }, [gapMm, rects.sections, volume]);

  const common = { state, dispatch, lut, readOnly, spaceHeld, hover, run, onMenu };
  const pictures = {
    image: (rect) => <PicturePane {...common} pane={rect} />,
    volume: () => (still ? <StillVolume image={state.volumeImage} /> : <VolumePane state={state} dispatch={dispatch} snapshotRef={snapshotRef} />),
    pano: (rect) => <PanoPane {...common} pane={rect} sectionOffsets={rects.sections ? offsets : [0]} />,
    sections: (rect) => <SectionsPane {...common} pane={rect} sectionOffsets={offsets} sectionScale={sectionScale} />,
    across: (rect) => <AlignedPane {...common} pane={rect} paneId="across" />,
    along: (rect) => <AlignedPane {...common} pane={rect} paneId="along" />,
  };

  return (
    <main ref={stageRef} className={`ws-stage${still ? ' is-still' : ''}`}>
      {size.width > 0 && panes.map((pane) => (
        <div key={pane} className="ws-slot" style={rects[pane]}>
          {pictures[pane]?.(rects[pane]) || (
            <SlicePane {...common} planeId={pane} pane={rects[pane]} scale={scales[pane]} shared={Boolean(scales[pane])} sectionOffsets={rects.sections ? offsets : [0]} />
          )}
        </div>
      ))}
      {split && !still && <Borders size={size} split={split} linked={layout === 'mpr'} onSplit={(next) => dispatch({ type: 'split', split: next })} />}
    </main>
  );
}

function StillVolume({ image }) {
  return <section className="ws-pane is-volume">{image && <img src={image} alt={t.planes.volume} />}<div className="ws-pane-head"><h2>{t.planes.volume}</h2></div></section>;
}

/** The lines between pictures are handles. Double-click gives back the starting layout. */
function Borders({ size, split, linked, onSplit }) {
  const dragRef = useRef(null);
  const start = (event) => { event.stopPropagation(); event.currentTarget.setPointerCapture(event.pointerId); dragRef.current = { x: event.clientX, y: event.clientY, split }; };
  const end = () => { dragRef.current = null; };
  const drag = (change) => (event) => {
    if (!dragRef.current) return;
    const { x, y, split: from } = dragRef.current;
    onSplit(change(from, (event.clientX - x) / size.width, (event.clientY - y) / size.height));
  };
  const handle = (label, className, style, change) => (
    <div
      role="separator"
      aria-label={label}
      className={`ws-border ${className}`}
      style={style}
      onPointerDown={start}
      onPointerMove={drag(change)}
      onPointerUp={end}
      onPointerCancel={end}
      onDoubleClick={() => onSplit(undefined)}
    />
  );
  const upper = size.height * split.y;
  return (
    <>
      {handle(t.borders.upper, 'is-upright', { left: size.width * split.top, top: 0, height: upper }, (from, dx) => (linked ? { ...from, top: from.top + dx, bottom: from.top + dx } : { ...from, top: from.top + dx }))}
      {handle(t.borders.lower, 'is-upright', { left: size.width * split.bottom, top: upper, height: size.height - upper }, (from, dx) => (linked ? { ...from, top: from.top + dx, bottom: from.top + dx } : { ...from, bottom: from.bottom + dx }))}
      {handle(t.borders.middle, 'is-level', { top: upper }, (from, dx, dy) => ({ ...from, y: from.y + dy }))}
    </>
  );
}
