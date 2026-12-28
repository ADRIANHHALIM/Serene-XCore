import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { arrangePanes, sectionCells } from '../volume/arrange.mjs';
import { visiblePanes } from '../state/workspaceState.mjs';
import { t } from '../strings.id.mjs';
import { AlignedPane, JointPane, JointsStart, PanoPane, PicturePane, SectionsPane, SlicePane } from './Panes';
import ObjectBar, { createPlaces } from './ObjectBar';
import VolumePane from './VolumePane';

const silent = { set: () => {} };

/**
 * All pictures of the current layout. With `still` it is a picture of a saved view for
 * the report: the same drawing code on the same data, without anything to operate.
 */
export default function Stage({ state: full, dispatch, lut, readOnly, canPlan = false, saveScale, spaceHeld = false, bare = false, hover = silent, run, onMenu, snapshotRef, review = false, still = false }) {
  const stageRef = useRef(null);
  const [places] = useState(createPlaces);
  // Held down for a look at the picture alone; nothing is really switched off.
  const state = useMemo(() => (bare ? { ...full, hiddenIds: full.objects.map(({ id }) => id), crosshairVisible: false, bare } : full), [bare, full]);
  const [{ beside, ...size }, setSize] = useState({ width: 0, height: 0, beside: 0 });
  useLayoutEffect(() => {
    // At once, not a frame later: otherwise the old picture is seen stretched to the new size.
    const observer = new ResizeObserver(([{ contentRect: { width, height } }]) => {
      const workspace = stageRef.current.closest('.ws');
      const panel = workspace?.querySelector('#ws-panel');
      const copilot = workspace?.querySelector('#ws-copilot');
      const style = workspace && getComputedStyle(workspace);
      const gap = copilot?.offsetWidth ? parseFloat(style.columnGap) || 0 : 0;
      const beside = still || review ? 0 : (panel?.getBoundingClientRect().width ?? 0)
        + (copilot?.getBoundingClientRect().width ?? 0) + gap;
      flushSync(() => setSize({ width, height, beside }));
    });
    observer.observe(stageRef.current);
    return () => observer.disconnect();
  }, [still, review]);

  const { volume, layout } = state;
  const panes = visiblePanes(state);
  const custom = state.splits[layout];
  const { rects, scales, lines, shares, roomy, volumeWidth } = useMemo(() => {
    const options = { layout, panes, volume, size: { width: size.width, height: size.height }, custom };
    const arrangement = arrangePanes({ ...options, beside });
    if (!arrangement.rects.volume || !beside) return arrangement;
    // Use the same camera projection as the unobstructed stage. A side panel
    // only clips the horizontal edges, so opening it needs no new volume draw.
    const fullSize = { width: Math.round(size.width + beside), height: size.height };
    const full = arrangePanes({ ...options, size: fullSize });
    return { ...arrangement, volumeWidth: full.rects.volume.width };
    // `panes` is a new array every time; its names say all there is to it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layout, panes.join(), volume, size.width, size.height, beside, custom]);
  const { gapMm } = state.sections;
  const { offsets, sectionScale } = useMemo(() => {
    if (!rects.sections || state.single) return { offsets: [0], sectionScale: state.single || 1 };
    const { count, scale } = sectionCells(volume, rects.sections, roomy);
    return { offsets: Array.from({ length: count }, (_, i) => (i - ((count - 1) / 2)) * gapMm), sectionScale: scale };
  }, [gapMm, rects.sections, roomy, state.single, volume]);

  const common = { state, dispatch, lut, readOnly, spaceHeld, hover, run, onMenu, places };
  const pictures = {
    image: (rect) => <PicturePane {...common} pane={rect} />,
    volume: () => (still ? <StillVolume image={state.volumeImage} /> : <VolumePane renderWidth={volumeWidth} state={state} dispatch={dispatch} snapshotRef={snapshotRef} />),
    pano: (rect) => <PanoPane {...common} pane={rect} sectionOffsets={rects.sections ? offsets : [0]} />,
    sections: (rect) => <SectionsPane {...common} pane={rect} sectionOffsets={offsets} sectionScale={sectionScale} />,
    across: (rect) => <AlignedPane {...common} pane={rect} paneId="across" />,
    along: (rect) => <AlignedPane {...common} pane={rect} paneId="along" />,
    joints: () => <JointsStart {...common} />,
    ...Object.fromEntries(['jointRight', 'jointLeft', 'poleRight', 'poleLeft'].map((id) => [id, (rect) => <JointPane {...common} pane={rect} paneId={id} scale={scales[id]} />])),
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
      {lines && !still && <Borders height={size.height} shares={shares} lines={lines} linked={layout === 'mpr' || layout === 'tmj'} onSplit={(next) => dispatch({ type: 'split', split: next })} />}
      {!still && !review && !bare && size.width > 0 && <ObjectBar state={state} dispatch={dispatch} readOnly={readOnly} canPlan={canPlan} run={run} saveScale={saveScale} places={places} stageRef={stageRef} />}
    </main>
  );
}

function StillVolume({ image }) {
  return <section className="ws-pane is-volume">{image && <img src={image} alt={t.planes.volume} />}<div className="ws-pane-head"><h2>{t.planes.volume}</h2></div></section>;
}

/** The lines between pictures are handles. Double-click gives back the starting layout. */
function Borders({ height, shares, lines, linked, onSplit }) {
  const dragRef = useRef(null);
  const start = (event) => { event.stopPropagation(); event.currentTarget.setPointerCapture(event.pointerId); dragRef.current = { x: event.clientX, y: event.clientY, lines }; };
  const end = () => { dragRef.current = null; };
  const drag = (change) => (event) => {
    if (!dragRef.current) return;
    const { x, y, lines: from } = dragRef.current;
    const next = { ...from, ...change(from, event.clientX - x, event.clientY - y) };
    onSplit({ top: next.top / shares, bottom: next.bottom / shares, y: next.y / height });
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
  const upright = (key) => (from, dx) => (linked ? { top: from.top + dx, bottom: from.top + dx } : { [key]: from[key] + dx });
  return (
    <>
      {handle(t.borders.upper, 'is-upright', { left: lines.top, top: 0, height: lines.y }, upright('top'))}
      {handle(t.borders.lower, 'is-upright', { left: lines.bottom, top: lines.y, height: height - lines.y }, upright('bottom'))}
      {handle(t.borders.middle, 'is-level', { top: lines.y, ...(lines.until ? { right: 'auto', width: lines.until } : {}) }, (from, dx, dy) => ({ y: from.y + dy }))}
    </>
  );
}
