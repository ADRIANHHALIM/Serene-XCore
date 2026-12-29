import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Glyph from './Glyph';
import ImagePane from './ImagePane';
import SliceRuler from './SliceRuler';
import { extractPanoramic, extractSection, flatHeight, fromFlat, SECTION_WIDTH_MM, toFlat } from '../volume/arch.mjs';
import { fitScale } from '../volume/arrange.mjs';
import { extractFrame, implantFrames, intoFrame, move, outOfFrame, panoramicGeometry, sectionFrame, sliceGeometry } from '../volume/frames.mjs';
import { lettersIn, scaleBarFor, sliceNumber } from '../volume/planes.mjs';
import { filteredImage, isAbout, isUpright, mmPerUnit, turn, turnedImage, unturn } from '../volume/radiograph.mjs';
import { extractSlice, indexToWorld, sampleNearest, storedToNative, worldToIndex } from '../volume/sourceVolume.mjs';
import { jointPane, planesOf, readingOf, shownJoint } from '../state/joints.mjs';
import { activeArch, archObject, archPoints } from '../state/plan.mjs';
import { archPosition, chosenImplant, crosshairWorld, toothSitesOf } from '../state/workspaceState.mjs';
import { newId } from '../ids.mjs';
import { formatNumber, t } from '../strings.id.mjs';

const RETICLE_GAP = 14; // the crosshair stays open in the middle, so it never covers what it points at

export const grey = (volume, point) => {
  const stored = sampleNearest(volume, worldToIndex(volume, point));
  return stored === null ? null : storedToNative(volume, stored);
};

export const reticle = ([x, y], { width, height }) => `M${x} 0V${y - RETICLE_GAP}M${x} ${y + RETICLE_GAP}V${height}M0 ${y}H${x - RETICLE_GAP}M${x + RETICLE_GAP} ${y}H${width}`;

/* ---- axial, coronal, sagittal ---- */

export function SlicePane({ planeId, scale, shared, pane, sectionOffsets = [], date = null, ...common }) {
  const { state, dispatch } = common;
  const { volume, slab, objects, hiddenIds, tool, layout } = state;
  const plane = volume.planes[planeId];
  const n = Math.round(state.crosshair[plane.n.axis]);
  const thickness = Math.max(1, Math.round(slab.thicknessMm / plane.nSpacing) || 1);
  const beforeClickRef = useRef(null);

  const image = useMemo(
    () => ({ width: plane.width, height: plane.height, data: extractSlice(volume, plane, n, { thickness, mode: slab.mode }) }),
    [n, plane, slab.mode, thickness, volume],
  );
  const surface = useMemo(() => {
    const geometry = sliceGeometry(volume, plane, n);
    return {
      ...geometry,
      image,
      planeId,
      near: (plane.nSpacing / 2) + 1e-6,
      confirmsDepth: planeId !== 'axial',
      valueAt: (x, y) => grey(volume, geometry.toWorld(x, y)),
      refuses: (name) => {
        if (name === 'arch' && planeId !== 'axial') return t.refuse.arch;
        return name === 'implant' && planeId === 'axial' ? t.refuse.implantAxial : null;
      },
    };
  }, [image, n, plane, planeId, volume]);

  const middle = surface.project(indexToWorld(volume, state.view.centre));
  const view = { zoom: state.view.zoom, x: middle[0], y: middle[1] };
  const onView = ({ zoom, x, y }) => {
    const centre = worldToIndex(volume, surface.toWorld(x, y));
    // Zooming in from the whole scan: the other planes close in on the slice being looked at.
    centre[plane.n.axis] = (state.view.zoom > 1 ? state.view.centre : state.crosshair)[plane.n.axis];
    dispatch({ type: 'view', zoom, centre });
  };
  const number = sliceNumber(plane, n);
  const name = t.planes[planeId];
  const marks = [...new Set(objects.filter((o) => o.planeId === planeId && o.kind !== 'arch' && !hiddenIds.includes(o.id))
    .map((o) => sliceNumber(plane, worldToIndex(volume, o.points[0])[plane.n.axis])))];
  const showsArch = planeId === 'axial' && !state.bare && !date && (!['mpr', 'tmj'].includes(layout) || tool === 'arch' || (!state.density && state.proposals.some((o) => o.kind === 'arch'))); // a new line is judged beside the old one

  return (
    <ImagePane
      {...common}
      id={planeId}
      surface={surface}
      scale={scale ?? fitScale([plane.width * plane.uSpacing, plane.height * plane.vSpacing], pane)}
      view={view}
      onView={onView}
      label={`${name}, ${t.sliceOf(number, plane.depth)}`}
      onStep={(step) => dispatch({ type: 'scroll', planeId, step })}
      onAim={(point, { again, settled = false }) => {
        if (again) return;
        if (!settled) beforeClickRef.current = { index: state.crosshair, centre: state.view.centre };
        dispatch({ type: 'crosshair', index: worldToIndex(volume, point), settled });
      }}
      onEnlarge={() => {
        // Enlarging a pane is not aiming: put the crosshair back where the first click found it.
        if (beforeClickRef.current) { dispatch({ type: 'crosshair', index: beforeClickRef.current.index }); dispatch({ type: 'view', centre: beforeClickRef.current.centre }); }
        dispatch({ type: 'maximize', pane: planeId });
      }}
      underlay={({ toScreen, size }) => (
        <>
          {state.crosshairVisible && <g className="ws-crosshair"><path d={reticle(toScreen(indexToWorld(volume, state.crosshair)), size)} /></g>}
          {showsArch && <ArchLine state={state} toScreen={toScreen} offsets={sectionOffsets} />}
        </>
      )}
    >
      {({ perMm }) => (
        <>
          <PaneHead name={date?.trim() ? `${name}, ${date}` : name} known={volume.orientationKnown}>{/* Beside a date there is no room left before the side letter; the ruler has the number. */}{!date?.trim() && <small className="ws-count">{t.sliceOf(number, plane.depth)}</small>}</PaneHead>
          <PaneTools paneId={planeId} state={state} dispatch={dispatch} />
          {['left', 'right', 'top', 'bottom'].map((side) => (
            <span key={side} className={`ws-side is-${side}${/^[RL]/.test(plane.labels[side]) ? ' is-lateral' : ''}`}>{plane.labels[side]}</span>
          ))}
          {/* Panes shown together at one scale need one bar between them. */}
          {(planeId === 'axial' || !shared) && <ScaleBar perMm={perMm} />}
          <SliceRuler volume={volume} plane={plane} n={n} marks={marks} name={name} onStep={(step) => dispatch({ type: 'scroll', planeId, step })} />
        </>
      )}
    </ImagePane>
  );
}

function ArchLine({ state, toScreen, offsets }) {
  const { volume, tool } = state;
  const arch = activeArch(state);
  if (!arch) return null;
  const z = toFlat(volume, crosshairWorld(state))[2];
  const screen = (x, y) => toScreen(fromFlat(volume, [x, y, z])).slice(0, 2);
  const line = [];
  for (let i = 0; i < arch.count; i += 5) line.push(screen(arch.xs[i], arch.ys[i]));
  line.push(screen(arch.xs[arch.count - 1], arch.ys[arch.count - 1]));
  const { s } = archPosition(state);
  return (
    <g className={`ws-arch${archObject(state) ? '' : ' is-proposed'}`}>
      <polyline className="ws-arch-halo" points={line.join(' ')} />
      <polyline points={line.join(' ')} />
      {offsets.map((offset) => {
        const at = s + offset;
        if (at < 0 || at > arch.length) return null;
        const { point, outward } = arch.at(at);
        const reach = offset === 0 ? SECTION_WIDTH_MM / 2 : 5;
        const [a, b] = [reach, -reach].map((by) => screen(point[0] + (outward[0] * by), point[1] + (outward[1] * by)));
        return <line key={offset} className={offset === 0 ? 'is-here' : ''} x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} />;
      })}
      {tool === 'arch' && archPoints(state).map((point, index) => {
        const [x, y] = toScreen(point);
        return (
          <g key={index}>
            <circle className="ws-dot" cx={x} cy={y} r={4} />
            <circle className="ws-hit" cx={x} cy={y} r={13} style={{ cursor: 'move' }} data-object="arch" data-handle={index} />
          </g>
        );
      })}
    </g>
  );
}

/* ---- radiograph ---- */

export function PicturePane({ pane, scale = null, date = null, spots = null, ...common }) {
  const { state, dispatch } = common;
  const { volume, orientation, filter } = state;
  const [width, height] = volume.dimensions;
  const { data } = volume; // stays the same object when only the scale changes
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const filtered = useMemo(() => filteredImage(volume, filter), [data, filter]);
  const image = useMemo(() => turnedImage(filtered, orientation), [filtered, orientation]);
  const surface = useMemo(() => {
    const [cx, cy] = [(width - 1) / 2, (height - 1) / 2];
    const toWorld = (x, y) => { const [u, v] = unturn([x, y], orientation); return [u + cx, v + cy, 0]; };
    return {
      image,
      planeId: 'image',
      shadow: true,
      near: 1,
      pixel: [1, 1],
      confirmsDepth: true,
      toWorld,
      geometry: toWorld,
      project: (point) => [...turn([point[0] - cx, point[1] - cy], orientation), 0],
      valueAt: (x, y) => grey(volume, toWorld(x, y)),
      refuses: (name) => (name === 'implant' && !volume.scale ? t.refuse.implantNoScale : null),
    };
  }, [height, image, orientation, volume, width]);

  const middle = surface.project(state.view.centre);
  return (
    <ImagePane
      {...common}
      id="image"
      surface={surface}
      scale={scale ?? fitScale([image.width, image.height], pane, state.tight ? 0 : 18)}
      view={{ zoom: state.view.zoom, x: middle[0], y: middle[1] }}
      onView={({ zoom, x, y }) => dispatch({ type: 'view', zoom, centre: surface.toWorld(x, y) })}
      label={t.planes.image}
      onAim={() => {}}
      onEnlarge={() => dispatch({ type: 'view', zoom: 1, centre: [(width - 1) / 2, (height - 1) / 2, 0] })}
      underlay={({ toScreen }) => spots && <SpotMarks points={spots.map(toScreen)} />}
    >
      {({ perMm }) => (
        <>
          <div className="ws-pane-head">{date?.trim() && <h2>{date}</h2>}<span>{[filter !== 'none' && `${t.view.filter}: ${t.view.filters[filter]}`, !isUpright(orientation) && (orientation.mirrored ? t.pictureTurned.mirrored : t.pictureTurned.rotated(orientation.rotation))].filter(Boolean).join(', ')}</span></div>
          {volume.scale && !volume.scale.upright && <ScaleBar perMm={perMm / mmPerUnit(volume)} about={isAbout(volume)} />}
        </>
      )}
    </ImagePane>
  );
}

/* ---- panoramic ---- */

export function PanoPane({ pane, sectionOffsets, ...common }) {
  const { state, dispatch, run } = common;
  const { volume, pano } = state;
  const arch = activeArch(state);
  const tall = flatHeight(volume);

  // On very large scans a rough picture follows the hand, the full one appears on release.
  const coarse = state.dragging && volume.data.length > 60e6 ? 3 : 1;
  const image = useMemo(() => (arch ? extractPanoramic(volume, arch, { ...pano, coarse }) : null), [arch, coarse, pano, volume]);
  const surface = useMemo(() => {
    if (!image) return null;
    const geometry = panoramicGeometry(volume, arch);
    return {
      ...geometry,
      image,
      curved: true,
      shadow: true,
      pixel: [image.uSpacing, image.vSpacing],
      valueAt: (x, y) => grey(volume, geometry.toWorld(x, y)),
      refuses: (name) => (name === 'nerve' ? null : (name === 'arch' && t.refuse.arch) || t.refuse.pano),
    };
  }, [arch, image, volume]);

  if (!surface) return <EmptyPane id="pano" title={t.planes.pano} text={t.archFailed} action={!common.readOnly && t.commands.arch[0]} glyph="arch" onAction={() => run('arch')} />;
  const here = archPosition(state).s;
  return (
    <ImagePane
      {...common}
      id="pano"
      surface={surface}
      scale={fitScale([arch.length, tall], { ...pane, height: pane.height - 52 }, 10)}
      view={state.frames.pano}
      onView={(view) => dispatch({ type: 'frame', frame: 'pano', view })}
      label={t.planes.pano}
      onStep={(step) => dispatch({ type: 'archStep', mm: step * state.sections.gapMm })}
      onAim={(point, { settled }) => dispatch({ type: 'crosshair', index: worldToIndex(volume, point), settled })}
      onEnlarge={() => dispatch({ type: 'maximize', pane: 'pano' })}
      underlay={({ toScreen, size }) => {
        const [x, y] = toScreen(crosshairWorld(state));
        const { perMm } = scaleFrom(toScreen, volume, arch);
        return (
          <g className="ws-crosshair">
            {state.crosshairVisible && <path d={reticle([x, y], size)} />}
            {sectionOffsets.filter((offset) => offset && here + offset >= 0 && here + offset <= arch.length).map((offset) => (
              <path key={offset} className="is-faint" d={`M${x + (offset * perMm)} ${y - 26}v52`} />
            ))}
          </g>
        );
      }}
    >
      {({ perMm, size }) => (
        <>
          <PaneHead name={t.planes.pano} known={volume.orientationKnown}>{!archObject(state) && t.proposed}</PaneHead>
          <PaneTools paneId="pano" state={state} dispatch={dispatch} />
          {volume.orientationKnown && <><span className="ws-side is-left is-lateral">R</span><span className="ws-side is-right is-lateral">L</span></>}
          {['upper', 'lower'].map((jaw) => (
            <ToothRow key={jaw} jaw={jaw} state={state} dispatch={dispatch} here={here} place={(s) => (size.width / 2) + ((s - (arch.length / 2) - state.frames.pano.x) * perMm)} perMm={perMm} room={size.width} />
          ))}
        </>
      )}
    </ImagePane>
  );
}

const TOOTH_KEY = 24; // the least a finger or a tired hand can be sure of

/** The same places, moved apart as little as needed to be `least` from each other. */
export function spread(places, least) {
  const groups = [];
  places.forEach((place, i) => {
    let group = { sum: place - (i * least), count: 1 };
    while (groups.length && groups.at(-1).sum / groups.at(-1).count > group.sum / group.count) { const before = groups.pop(); group = { sum: before.sum + group.sum, count: before.count + group.count }; }
    groups.push(group);
  });
  return groups.flatMap(({ sum, count }) => Array(count).fill(sum / count)).map((base, i) => base + (i * least));
}

const scaleFrom = (toScreen, volume, arch) => {
  const [a, b] = [0, 10].map((s) => toScreen(fromFlat(volume, [...arch.at((arch.length / 2) + s).point, 0])));
  return { perMm: (b[0] - a[0]) / 10 };
};

/**
 * Tooth numbers as the way around the jaw, like symbols in a watchlist: press one and
 * every picture goes there. Positions are expected ones; the midline can be dragged.
 */
function ToothRow({ jaw, state, dispatch, here, place, perMm, room }) {
  const sites = toothSitesOf(state, jaw);
  const planned = new Set(state.objects.filter((o) => o.kind === 'implant').map((o) => o.tooth));
  const dragRef = useRef(null);
  if (!sites.length) return null;
  const middle = archObject(state)?.midline ?? activeArch(state).frontS;
  const own = sites.map(({ s }) => place(s));
  // On paper nobody presses them, so there each number stands exactly at its tooth.
  const wide = state.density ? 0 : Math.min(TOOTH_KEY, (room - 16) / sites.length);
  const at = wide ? spread(own, wide) : own;
  const nearest = sites.reduce((best, { s }, i) => (Math.abs(here - s) < Math.abs(here - sites[best].s) ? i : best), 0);
  const chosen = state.jaw === jaw && Math.abs(here - sites[nearest].s) <= sites[nearest].width / 2 ? nearest : -1;
  const from = at[0] - (wide / 2);
  return (
    <div className={`ws-teeth is-${jaw}`} role="group" aria-label={t.teeth[jaw]}>
      {wide > 0 && (
        <>
          <span className="ws-teeth-tray" style={{ left: from - 2, width: at.at(-1) - from + (wide / 2) + 4 }} />
          {/* A number that had to give way to its neighbours points at its own tooth. */}
          <svg className="ws-teeth-ticks" aria-hidden="true">{at.map((x, i) => <path key={sites[i].tooth} d={jaw === 'upper' ? `M${x} 0L${own[i]} 6` : `M${x} 6L${own[i]} 0`} />)}</svg>
        </>
      )}
      {sites.map(({ tooth, width }, i) => (
        <button
          key={tooth}
          type="button"
          className={planned.has(tooth) ? 'is-planned' : ''}
          aria-pressed={i === chosen}
          aria-label={t.goToTooth(tooth)}
          data-tip=""
          style={{ left: at[i], width: wide || Math.max(18, (width * perMm) - 2) }}
          onClick={() => { dispatch({ type: 'jaw', jaw }); dispatch({ type: 'archTo', s: sites[i].s, keepDepth: false }); }}
        >
          {tooth}
        </button>
      ))}
      {jaw === 'upper' && (
        <i
          role="slider"
          tabIndex={0}
          aria-label={t.midline}
          aria-valuenow={Math.round(middle)}
          data-tip={t.midlineHint}
          style={{ left: place(middle) }}
          onPointerDown={(event) => { event.stopPropagation(); event.currentTarget.setPointerCapture(event.pointerId); dragRef.current = { x: event.clientX, middle }; }}
          onPointerMove={(event) => { if (dragRef.current) dragRef.current.next = dragRef.current.middle + ((event.clientX - dragRef.current.x) / perMm); if (dragRef.current?.next !== undefined) event.currentTarget.style.left = `${place(dragRef.current.next)}px`; }}
          onPointerUp={() => { const next = dragRef.current?.next; dragRef.current = null; if (next !== undefined) dispatch({ type: 'midline', s: next }); }}
          onKeyDown={(event) => { const step = { ArrowLeft: -0.5, ArrowRight: 0.5 }[event.key]; if (step) { event.stopPropagation(); event.preventDefault(); dispatch({ type: 'midline', s: middle + step }); } }}
        />
      )}
    </div>
  );
}

/* ---- jaw sections ---- */

export function SectionsPane({ pane, sectionOffsets, sectionScale, ...common }) {
  const { state, dispatch, run } = common;
  const arch = activeArch(state);
  if (!arch) return <EmptyPane id="sections" title={t.planes.sections} text={t.archFailed} action={!common.readOnly && t.commands.arch[0]} glyph="arch" onAction={() => run('arch')} />;
  const here = archPosition(state).s;
  return (
    <div className="ws-sections" style={{ gridTemplateColumns: `repeat(${sectionOffsets.length}, minmax(0, 1fr))` }}>
      {sectionOffsets.map((offset) => (
        <Section key={offset} {...common} arch={arch} s={here + offset} offset={offset} scale={sectionScale} />
      ))}
      <PaneHead name={t.planes.sections} known={state.volume.orientationKnown}>{t.everyMm(formatNumber(state.sections.gapMm, state.sections.gapMm % 1 ? 1 : 0))}</PaneHead>
      <PaneTools paneId="sections" state={state} dispatch={dispatch} />
    </div>
  );
}

function Section({ arch, s, offset, scale, ...common }) {
  const { state, dispatch } = common;
  const { volume, sections: { thicknessMm } } = state;
  const outsideArch = s < 0 || s > arch.length;
  const image = useMemo(() => (outsideArch ? null : extractSection(volume, arch, s, { thicknessMm })), [arch, outsideArch, s, thicknessMm, volume]);
  const surface = useMemo(() => {
    if (!image) return null;
    const frame = sectionFrame(volume, arch, s);
    return { ...flatSurface(volume, frame, image), planeId: 'sections', near: 0.6, refuses: (name) => (name === 'arch' ? t.refuse.arch : null) };
  }, [arch, image, s, volume]);
  if (!surface) return <div className="ws-pane" />;
  return (
    <ImagePane
      {...common}
      id={`section${offset}`}
      className={offset === 0 ? 'is-here' : ''}
      surface={surface}
      scale={scale}
      view={state.frames.sections}
      onView={(view) => dispatch({ type: 'frame', frame: 'sections', view })}
      label={`${t.planes.sections}, ${formatNumber(s, 1)} mm`}
      onStep={(step) => dispatch({ type: 'archStep', mm: step * state.sections.gapMm })}
      onAim={(point, { settled }) => dispatch({ type: 'crosshair', index: worldToIndex(volume, point), settled })}
      onEnlarge={() => dispatch({ type: 'maximize', pane: 'sections' })}
      underlay={({ toScreen, size }) => state.crosshairVisible && (
        <g className="ws-crosshair"><path className={offset === 0 ? '' : 'is-faint'} d={offset === 0 ? reticle(toScreen(crosshairWorld(state)), size) : `M0 ${toScreen(crosshairWorld(state))[1]}H${size.width}`} /></g>
      )}
    >
      {({ perMm }) => (
        <>
          {offset === 0 && <><span className="ws-side is-left">{t.cheek}</span><span className="ws-side is-right">{t.tongue}</span></>}
          {offset === 0 ? <ScaleBar perMm={perMm} /> : <span className="ws-offset">{offset > 0 ? '+' : '−'}{formatNumber(Math.abs(offset), offset % 1 ? 1 : 0)}</span>}
        </>
      )}
    </ImagePane>
  );
}

const flatSurface = (volume, frame, image) => ({
  image,
  pixel: [image.uSpacing, image.vSpacing],
  confirmsDepth: true,
  toWorld: (x, y) => outOfFrame(frame, [x, y]),
  project: (point) => intoFrame(frame, point),
  valueAt: (x, y) => grey(volume, outOfFrame(frame, [x, y])),
});

/** A temporary fourth MPR pane for a result outside the three anatomical planes. */
export function ObliquePane({ pane, ...common }) {
  const { state, dispatch } = common;
  const { volume, slab, inspection: { frame, view } } = state;
  const surface = useMemo(() => ({
    ...flatSurface(volume, frame, extractFrame(volume, frame, slab)),
    planeId: 'oblique', near: 0.01, refuses: () => t.refuse.oblique,
  }), [volume, frame, slab]);
  return (
    <ImagePane
      {...common}
      id="oblique"
      surface={surface}
      scale={fitScale([frame.widthMm, frame.heightMm], pane, 16)}
      view={view}
      onView={(next) => dispatch({ type: 'inspectionView', view: next })}
      label={t.planes.oblique}
      onAim={(point, { settled }) => dispatch({ type: 'crosshair', index: worldToIndex(volume, point), settled })}
      onEnlarge={() => dispatch({ type: 'maximize', pane: 'oblique' })}
      underlay={({ toScreen, size }) => {
        const at = toScreen(crosshairWorld(state));
        return state.crosshairVisible && Math.abs(at[2]) <= surface.near && <g className="ws-crosshair"><path d={reticle(at, size)} /></g>;
      }}
    >
      {({ perMm }) => (
        <>
          <PaneHead name={t.planes.oblique} known={volume.orientationKnown}>{!frame.original && t.reconstructed}</PaneHead>
          <PaneTools paneId="oblique" state={state} dispatch={dispatch} />
          <span className="ws-side is-left">{lettersIn(volume, frame.u.map((value) => -value))}</span>
          <span className="ws-side is-right">{lettersIn(volume, frame.u)}</span>
          <ScaleBar perMm={perMm} />
        </>
      )}
    </ImagePane>
  );
}

/* ---- planes that follow an implant ---- */

export function AlignedPane({ paneId, pane, canPlan, ...common }) {
  const { state, dispatch, run, readOnly } = common;
  const { volume, slab } = state;
  const implant = chosenImplant(state);
  const arch = activeArch(state);
  const [shift, setShift] = useState(0);
  useEffect(() => { setShift(0); }, [implant?.id, state.resets, state.inspection]);
  // While the implant is dragged the picture stands still, so the hand has something to aim at.
  const heldRef = useRef(null);
  const held = state.drag?.id === implant?.id && state.dragging;
  if (!held || !heldRef.current) heldRef.current = implant?.points;
  const points = heldRef.current;
  const surface = useMemo(() => {
    if (!points) return null;
    const base = implantFrames(volume, arch, { collar: points[0], apex: points[1] })[paneId];
    const frame = { ...base, centre: move(base.centre, base.n, shift) };
    return { ...flatSurface(volume, frame, extractFrame(volume, frame, slab)), planeId: paneId, near: 0.6, refuses: (name) => (name === 'arch' ? t.refuse.arch : null) };
  }, [arch, paneId, points, shift, slab, volume]);
  const onStep = useCallback((step) => setShift((value) => Math.max(-12, Math.min(12, value + (step * 0.25)))), []);

  if (!surface) {
    const editable = canPlan && !readOnly;
    return (
      <EmptyPane id={paneId} title={t.commands.layoutImplant[0]} text={editable ? t.noImplant : t.noImplantReadOnly}
        action={editable && t.commands.implant[0]} glyph="implant" main
        onAction={() => { dispatch({ type: 'layout', layout: 'arch' }); run('implant'); }} />
    );
  }
  return (
    <ImagePane
      {...common}
      id={paneId}
      surface={surface}
      scale={fitScale([30, 30], pane, 8)}
      view={state.frames.aligned}
      onView={(view) => dispatch({ type: 'frame', frame: 'aligned', view })}
      label={t.planes[paneId]}
      onStep={onStep}
      onAim={() => {}}
      onEnlarge={() => dispatch({ type: 'maximize', pane: paneId })}
    >
      {({ perMm }) => (
        <>
          <PaneHead name={t.planes[paneId]} known={volume.orientationKnown}>{implant.tooth}{shift !== 0 && ` ${shift > 0 ? '+' : '−'}${formatNumber(Math.abs(shift), 2)} mm`}</PaneHead>
          <PaneTools paneId={paneId} state={state} dispatch={dispatch} />
          {paneId === 'across' && <><span className="ws-side is-left">{t.cheek}</span><span className="ws-side is-right">{t.tongue}</span></>}
          <ScaleBar perMm={perMm} />
        </>
      )}
    </ImagePane>
  );
}

/* ---- jaw joints ---- */

const JOINT_SHOWN_MM = 64; // more than fits, so no black edge comes in when it is moved

/** One joint, cut over the long axis of its condyle or along it. */
export function JointPane({ paneId, pane, scale = null, ...common }) {
  const { state, dispatch, run, readOnly } = common;
  const { volume, slab } = state;
  const { side, cut } = jointPane(paneId);
  const joint = shownJoint(state, side);
  const [shift, setShift] = useState(0);
  useEffect(() => { setShift(state.jointShift ?? 0); }, [joint?.id, state.jointShift, state.resets]);
  // Something measured beside the middle is shown on the slice it was measured in.
  const chosen = state.objects.find(({ id, planeId }) => id === state.selectedId && planeId === paneId);
  useEffect(() => { if (chosen && joint) setShift(Math.round(intoFrame(planesOf(volume, joint)[cut], chosen.points[0])[2] * 4) / 4); }, [chosen?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  // Turned in the axial picture it follows at once; dragged in this one it stands still.
  const heldRef = useRef(null);
  const held = state.dragging && state.drag?.id === joint?.id && state.selectedOn === paneId;
  if (!held || !heldRef.current) heldRef.current = joint?.points.slice(0, 2);
  const poles = heldRef.current;
  const key = poles?.flat().join();
  const surface = useMemo(() => {
    if (!poles) return null;
    const base = planesOf(volume, { points: poles }, JOINT_SHOWN_MM)[cut];
    const frame = { ...base, centre: move(base.centre, base.n, shift) };
    return { ...flatSurface(volume, frame, extractFrame(volume, frame, slab)), planeId: paneId, near: 0.6, refuses: (name) => (name === 'arch' ? t.refuse.arch : null) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cut, key, paneId, shift, slab, volume]);
  const onStep = useCallback((step) => setShift((value) => Math.max(-14, Math.min(14, value + (step * 0.25)))), []);

  const name = t.joint.side(side, volume.orientationKnown);
  if (!surface) return <EmptyPane id={paneId} title={name} text={cut === 'across' ? t.joint.missing : ''} glyph="joint" action={cut === 'across' && !readOnly ? t.joint.mark : null} onAction={() => run('joint')} />;
  const reading = readingOf(volume, joint);
  // Said once: the width stands on the picture, and in a narrow one the bar has the rest.
  const said = cut === 'across' && pane.width > 340 && reading.where && t.joint.where(reading.where, reading.share);
  const [left, right] = cut === 'across' ? [t.joint.front, t.joint.back] : (side === 'right' ? [t.joint.outside, t.joint.inside] : [t.joint.inside, t.joint.outside]);
  return (
    <ImagePane
      {...common}
      id={paneId}
      surface={surface}
      scale={scale ?? fitScale([40, 40], pane, 4)}
      view={state.frames.joint}
      onView={(view) => dispatch({ type: 'frame', frame: 'joint', view })}
      label={`${name}, ${t.joint.cut[cut]}`}
      onStep={onStep}
      onAim={(point, { again, settled }) => { if (!again) dispatch({ type: 'crosshair', index: worldToIndex(volume, point), settled }); }}
      onEnlarge={() => dispatch({ type: 'maximize', pane: paneId })}
      underlay={({ toScreen, size }) => { const at = toScreen(crosshairWorld(state)); return state.crosshairVisible && Math.abs(at[2]) < 0.6 && <g className="ws-crosshair"><path d={reticle(at, size)} /></g>; }}
    >
      {({ perMm }) => (
        <>
          <PaneHead name={`${name}, ${t.joint.cut[cut]}`} known={volume.orientationKnown}>{shift !== 0 ? `${shift > 0 ? '+' : '−'}${formatNumber(Math.abs(shift), 2)} mm` : said}</PaneHead>
          <PaneTools paneId={paneId} state={state} dispatch={dispatch} />
          <span className="ws-side is-left">{left}</span><span className="ws-side is-right">{right}</span>
          {(!scale || paneId === 'jointRight') && <ScaleBar perMm={perMm} />}
        </>
      )}
    </ImagePane>
  );
}

/** What stands in the place of the joints until there is one. */
export function JointsStart({ state, dispatch, run, readOnly }) {
  const looking = Boolean(state.seeking);
  const issue = state.jointSearchIssue;
  const marking = state.tool === 'joint';
  const guidance = marking ? (state.variants.joint === 'poles' ? t.joint.poles : t.joint.manual) : t.joint.start;
  const instruction = looking ? t.joint.looking : (t.joint[issue] ?? guidance);
  return (
    <section className="ws-pane is-empty" data-surface="joints">
      <div className="ws-pane-head"><h2>{t.joint.title}</h2></div>
      <div className="ws-empty" role="status">
        <p>{readOnly ? t.joint.none : instruction}</p>
        {!readOnly && (
          <span className="ws-empty-acts">
            <button type="button" className={`ws-btn${issue || marking ? '' : ' is-plate'}`} disabled={looking} onClick={() => dispatch({ type: 'jointSeek', id: newId() })}>
              <Glyph of={issue ? 'resetViews' : 'detect'} size={17} />{issue ? t.joint.retry : t.joint.find}
            </button>
            <button type="button" className={`ws-btn${issue ? ' is-plate' : ''}`} aria-pressed={marking} disabled={looking} onClick={() => run('joint')}>
              <Glyph of="joint" size={17} />{t.joint.mark}
            </button>
          </span>
        )}
      </div>
    </section>
  );
}

/* ---- shared parts ---- */

/** Numbered, so it is clear which spot of one picture goes with which of the other. */
export function SpotMarks({ points }) {
  return points.map(([x, y], i) => <g key={i} className="ws-spot"><circle cx={x} cy={y} r={7} /><circle cx={x} cy={y} r={1.5} className="is-middle" /><text x={x + 11} y={y - 9}>{i + 1}</text></g>);
}

export function ScaleBar({ perMm, about = false }) {
  const { lengthMm, widthPx } = scaleBarFor(perMm);
  return <div className="ws-scale"><i style={{ width: widthPx }} /><span>{about && '≈ '}{lengthMm} mm</span></div>;
}

export function EmptyPane({ id, title, text, action = null, glyph, main = false, onAction = null }) {
  return (
    <section className="ws-pane is-empty" data-surface={id}>
      <div className="ws-pane-head"><h2>{title}</h2></div>
      <div className="ws-empty">{text && <p>{text}</p>}{action && <button type="button" className={`ws-btn${main ? ' is-plate' : ''}`} onClick={onAction}>{glyph && <Glyph of={glyph} size={17} />}{action}</button>}</div>
    </section>
  );
}

/**
 * The dot follows the raised dot on dental film, which told the reader which way the
 * film faced. Solid: the scan recorded its orientation. Hollow: it did not, so no side
 * letters are shown.
 */
export function PaneHead({ name, known, children = null }) {
  const meaning = known ? t.orientationDot.known : t.orientationDot.unknown;
  return (
    <div className="ws-pane-head">
      <i className={known ? '' : 'is-hollow'} role="img" aria-label={meaning} data-tip={meaning} />
      <h2>{name}</h2>{children && <span>{children}</span>}
    </div>
  );
}

export function PaneTools({ paneId, state, dispatch }) {
  if (state.layout === 'volume') return null;
  const enlarged = state.maximized === paneId;
  const label = enlarged ? t.restore : t.maximize;
  return (
    <div className={`ws-pane-tools${t.planes[paneId] && state.volume.planes[paneId] ? ' is-beside-ruler' : ''}${enlarged ? ' is-kept' : ''}`} onPointerDown={(event) => event.stopPropagation()} onDoubleClick={(event) => event.stopPropagation()}>
      <button type="button" className="ws-btn is-icon is-quiet" aria-label={`${label}: ${t.planes[paneId]}`} data-tip={label} onClick={() => dispatch({ type: 'maximize', pane: paneId })}>
        <Glyph of={enlarged ? 'restore' : 'maximize'} size={16} />
      </button>
    </div>
  );
}
