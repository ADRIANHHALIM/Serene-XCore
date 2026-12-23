import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import ImagePane from './ImagePane';
import ObjectBar, { createPlaces } from './ObjectBar';
import { EmptyPane, grey, PicturePane, reticle, ScaleBar, SlicePane, SpotMarks } from './Panes';
import { sliceGeometry } from '../volume/frames.mjs';
import { arrangeComparison, fitScale } from '../volume/arrange.mjs';
import { through } from '../volume/align.mjs';
import { PLANE_IDS, TILTED_MM } from '../volume/planes.mjs';
import { isAbout, mmPerUnit, turn, turnedImage, unturn } from '../volume/radiograph.mjs';
import { indexToWorld, worldToIndex } from '../volume/sourceVolume.mjs';
import { dragged, pictureThrough, sliceThrough } from '../volume/through.mjs';
import { crosshairWorld } from '../state/workspaceState.mjs';
import { t } from '../strings.id.mjs';

const ONLY_AT_HOME = ['segment', 'arch', 'nerve', 'implant', 'calibrate'];
const refuses = (tool) => (ONLY_AT_HOME.includes(tool) ? t.compare.refuse : null);

/**
 * Two examinations at the same place. The one that is open leads: its slice, its zoom and
 * its crosshair. The other is shown on exactly its pixels, read from its own voxels, and
 * whatever is drawn on it is kept in its own coordinates and saved with it.
 *
 * `here` and `there` are { state, dispatch, lut, readOnly, date }; `there` may still be on
 * its way. `olderFirst`: the other one is the older, and so comes first.
 */
export default function CompareStage({ here, there, comparison, spaceHeld, hover, run, onMenu, saveScale, canPlan }) {
  const { fit, back, stacked, nudging, spotting, spots, olderFirst } = comparison;
  const stageRef = useRef(null);
  const [placesHere] = useState(createPlaces);
  const [placesThere] = useState(createPlaces);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([{ contentRect: { width, height } }]) => flushSync(() => setSize({ width, height })));
    observer.observe(stageRef.current);
    return () => observer.disconnect();
  }, []);

  const { state } = here;
  const { volume, maximized, orientation } = state;
  const shown = volume.flat ? ['image'] : PLANE_IDS.filter((id) => maximized === id);
  const names = shown.length ? shown : PLANE_IDS;
  const ready = Boolean(there && fit);
  const overlaid = stacked && ready;
  const { rects, scale } = useMemo(() => {
    const sideways = volume.flat && orientation.rotation % 180 !== 0;
    const sizes = Object.fromEntries(names.map((id) => {
      if (volume.flat) return [id, [volume.dimensions[sideways ? 1 : 0], volume.dimensions[sideways ? 0 : 1]]];
      const plane = volume.planes[id];
      return [id, [plane.width * plane.uSpacing, plane.height * plane.vSpacing]];
    }));
    return arrangeComparison({ sizes, size, stacked: overlaid, margin: volume.flat ? 18 : undefined });
    // `names` follows from these and is a new array every time.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [maximized, orientation.rotation, overlaid, size, volume]);

  const common = { spaceHeld, hover };
  const [first, second] = olderFirst ? [1, 0] : [0, 1];
  // The other examination follows the hand; `from` and `to` are places on this picture.
  const nudge = ready && nudging ? {
    onNudge: ({ geometry }, from, to) => comparison.lay(dragged(fitAtStart(comparison), ...[from, to].map((mm) => through(fitAtStart(comparison), geometry(...mm))))),
    onNudged: () => { comparison.startRef.current = null; comparison.settle(); },
  } : {};
  const spot = (side) => (ready && spotting ? { onSpot: (point) => comparison.spot(side, point) } : {});
  const Mine = volume.flat ? PicturePane : SlicePane;
  const Theirs = volume.flat ? TherePicture : ThereSlice;
  return (
    <main ref={stageRef} className="ws-stage is-comparison">
      {size.width > 0 && names.map((id) => (
        <React.Fragment key={id}>
          <div className="ws-slot" style={rects[id][overlaid ? 0 : first]}>
            <Overlaid on={overlaid} here={here} there={there} planeId={id} fit={fit} back={back}>
              {(tint) => (
                <Mine
                  {...common}
                  {...(overlaid ? nudge : {})}
                  {...spot('here')}
                  state={state}
                  dispatch={here.dispatch}
                  lut={here.lut}
                  readOnly={here.readOnly}
                  run={run}
                  onMenu={onMenu}
                  places={placesHere}
                  planeId={id}
                  pane={rects[id][0]}
                  scale={scale}
                  shared
                  date={overlaid ? ' ' : here.date}
                  tint={tint}
                  {...(volume.flat && spotting ? { spots: spots.here } : {})}
                />
              )}
            </Overlaid>
          </div>
          {!overlaid && (
            <div className="ws-slot" style={rects[id][second]}>
              {ready
                ? <Theirs {...common} {...nudge} {...spot('there')} here={here} there={there} planeId={id} scale={scale} fit={fit} back={back} places={placesThere} spots={spotting ? spots : null} />
                : <EmptyPane id={`there-${id}`} title={comparison.date} text={comparison.waiting} action={comparison.retry && t.tryAgain} onAction={comparison.retry} />}
            </div>
          )}
        </React.Fragment>
      ))}
      {overlaid && <p className="ws-legend"><i className="is-there" />{there.date}<i className="is-here" />{here.date}</p>}
      {size.width > 0 && <ObjectBar state={state} dispatch={here.dispatch} readOnly={here.readOnly} canPlan={canPlan} run={run} saveScale={saveScale} places={placesHere} stageRef={stageRef} />}
      {size.width > 0 && ready && !overlaid && <ObjectBar state={there.state} dispatch={there.dispatch} readOnly={there.readOnly} canPlan={false} run={run} saveScale={null} places={placesThere} stageRef={stageRef} />}
    </main>
  );
}

/** A drag moves from where it began, not from where the last movement left it. */
function fitAtStart(comparison) {
  comparison.startRef.current ??= comparison.fit;
  return comparison.startRef.current;
}

const useSlice = ({ here, there, planeId, fit }) => {
  const { volume, crosshair, slab } = here.state;
  const plane = volume.planes[planeId];
  const n = plane ? Math.round(crosshair[plane.n.axis]) : 0;
  const thickness = plane ? Math.max(1, Math.round(slab.thicknessMm / plane.nSpacing) || 1) : 1;
  const other = there.state.volume;
  const image = useMemo(() => (plane ? sliceThrough(other, volume, plane, n, fit, { thickness, mode: slab.mode }) : null), [fit, n, other, plane, slab.mode, thickness, volume]);
  return { volume, plane, n, image };
};
const FINEST = 2;
const usePicture = ({ here, there, fit, fine = true }) => {
  const { volume, orientation } = here.state;
  const { data, dimensions } = there.state.volume; // only its scale can change
  const [width, height] = volume.dimensions;
  const finer = fine ? Math.max(1, Math.min(FINEST, Math.round(fit.turn[8]))) : 1;
  const laid = useMemo(() => (volume.flat ? pictureThrough({ data, width: dimensions[0], height: dimensions[1] }, [width, height], fit, finer) : null), [data, dimensions, finer, fit, height, volume.flat, width]);
  return { image: useMemo(() => laid && turnedImage(laid, orientation), [laid, orientation]), finer };
};

/** Gives the picture of the other examination to lay over this one, when that is wanted. */
function Overlaid({ on, children, ...props }) {
  if (!on) return children(null);
  return props.here.state.volume.flat ? <OverPicture {...props}>{children}</OverPicture> : <OverSlice {...props}>{children}</OverSlice>;
}
function OverSlice({ children, ...props }) {
  const { image } = useSlice(props);
  const { lut } = props.there;
  return children(useMemo(() => ({ image, lut }), [image, lut]));
}
function OverPicture({ children, ...props }) {
  const { image } = usePicture({ ...props, fine: false });
  const { lut } = props.there;
  return children(useMemo(() => ({ image, lut }), [image, lut]));
}

function ThereSlice({ here, there, planeId, scale, fit, back, places, spots, near = null, ...common }) {
  const { state, dispatch } = here;
  const { volume, plane, n, image } = useSlice({ here, there, planeId, fit });
  const beforeClickRef = useRef(null);
  const surface = useMemo(() => {
    const own = sliceGeometry(volume, plane, n);
    const toWorld = (x, y) => through(fit, own.toWorld(x, y));
    return {
      image,
      planeId: 'oblique',
      near: near ?? TILTED_MM,
      pixel: own.pixel,
      geometry: own.toWorld,
      toWorld,
      project: (point) => own.project(through(back, point)),
      valueAt: (x, y) => grey(there.state.volume, toWorld(x, y)),
      refuses,
    };
  }, [back, fit, image, n, near, plane, there.state.volume, volume]);
  const middle = sliceGeometry(volume, plane, n).project(indexToWorld(volume, state.view.centre));
  return (
    <ImagePane
      {...common}
      id={`there-${planeId}`}
      surface={surface}
      state={there.state}
      dispatch={there.dispatch}
      lut={there.lut}
      readOnly={there.readOnly}
      places={places}
      scale={scale}
      view={{ zoom: state.view.zoom, x: middle[0], y: middle[1] }}
      onView={({ zoom, x, y }) => {
        const centre = worldToIndex(volume, surface.geometry(x, y));
        centre[plane.n.axis] = (state.view.zoom > 1 ? state.view.centre : state.crosshair)[plane.n.axis];
        dispatch({ type: 'view', zoom, centre });
      }}
      label={`${t.planes[planeId]}, ${there.date}`}
      onStep={(step) => dispatch({ type: 'scroll', planeId, step })}
      onAim={(point, { again, settled = false }) => {
        if (again) return;
        if (!settled) beforeClickRef.current = { index: state.crosshair, centre: state.view.centre };
        dispatch({ type: 'crosshair', index: worldToIndex(volume, through(back, point)), settled });
      }}
      onEnlarge={() => {
        // As in every other pane: enlarging is not aiming.
        if (beforeClickRef.current) { dispatch({ type: 'crosshair', index: beforeClickRef.current.index }); dispatch({ type: 'view', centre: beforeClickRef.current.centre }); }
        dispatch({ type: 'maximize', pane: planeId });
      }}
      underlay={({ toScreen, size }) => state.crosshairVisible && <g className="ws-crosshair"><path d={reticle(toScreen(through(fit, crosshairWorld(state))), size)} /></g>}
    >
      <div className="ws-pane-head"><h2>{`${t.planes[planeId]}, ${there.date}`}</h2></div>
      {['left', 'right', 'top', 'bottom'].map((side) => <span key={side} className={`ws-side is-${side}${/^[RL]/.test(plane.labels[side]) ? ' is-lateral' : ''}`}>{plane.labels[side]}</span>)}
    </ImagePane>
  );
}

function TherePicture({ here, there, scale, fit, back, places, spots, planeId, near, ...common }) {
  const { state, dispatch } = here;
  const { volume, orientation } = state;
  const { image, finer } = usePicture({ here, there, fit });
  const [width, height] = volume.dimensions;
  const other = there.state.volume;
  const surface = useMemo(() => {
    const [cx, cy] = [(width - 1) / 2, (height - 1) / 2];
    const geometry = (x, y) => { const [u, v] = unturn([x, y], orientation); return [u + cx, v + cy, 0]; };
    const toWorld = (x, y) => { const [u, v] = through(fit, geometry(x, y)); return [u, v, 0]; };
    return {
      image,
      planeId: 'image',
      shadow: true,
      near: 1,
      pixel: [1 / finer, 1 / finer],
      enlarged: fit.turn[8],
      geometry,
      toWorld,
      project: (point) => { const [u, v] = through(back, [point[0], point[1], 0]); return [...turn([u - cx, v - cy], orientation), 0]; },
      valueAt: (x, y) => grey(other, toWorld(x, y)),
      refuses,
    };
  }, [back, finer, fit, height, image, orientation, other, width]);
  const middle = turn([state.view.centre[0] - ((width - 1) / 2), state.view.centre[1] - ((height - 1) / 2)], orientation);
  const perPixel = mmPerUnit(other);
  return (
    <ImagePane
      {...common}
      id="there-image"
      surface={surface}
      state={there.state}
      dispatch={there.dispatch}
      lut={there.lut}
      readOnly={there.readOnly}
      places={places}
      scale={scale}
      view={{ zoom: state.view.zoom, x: middle[0], y: middle[1] }}
      onView={({ zoom, x, y }) => dispatch({ type: 'view', zoom, centre: surface.geometry(x, y) })}
      label={`${t.planes.image}, ${there.date}`}
      onAim={() => {}}
      onEnlarge={() => dispatch({ type: 'view', zoom: 1, centre: [(width - 1) / 2, (height - 1) / 2, 0] })}
      underlay={({ toScreen }) => spots && <SpotMarks points={spots.there.map(toScreen)} />}
    >
      {({ perMm }) => (
        <>
          <div className="ws-pane-head"><h2>{there.date}</h2></div>
          {other.scale && !other.scale.upright && <ScaleBar perMm={perMm / fit.turn[8] / perPixel} about={isAbout(other)} />}
        </>
      )}
    </ImagePane>
  );
}

const silent = { set: () => {} };
const nothing = () => {};

/**
 * One picture of a comparison for the report: this examination, the other one at the same
 * place, or one laid over the other. The same drawing code, without anything to operate.
 */
export function StillPane({ side, planeId, here, there, fit, back, near = null }) {
  const ref = useRef(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([{ contentRect: { width, height } }]) => flushSync(() => setSize({ width, height })));
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);
  const { volume, orientation } = here.state;
  const plane = volume.planes?.[planeId];
  const whole = plane ? [plane.width * plane.uSpacing, plane.height * plane.vSpacing] : [volume.dimensions[orientation.rotation % 180 ? 1 : 0], volume.dimensions[orientation.rotation % 180 ? 0 : 1]];
  const scale = fitScale(whole, size, plane ? 6 : 0);
  const Mine = volume.flat ? PicturePane : SlicePane;
  const Theirs = volume.flat ? TherePicture : ThereSlice;
  const own = (tint) => <Mine state={here.state} dispatch={nothing} run={nothing} lut={here.lut} hover={silent} readOnly planeId={planeId} pane={size} scale={scale} date=" " tint={tint} />;
  return (
    <main ref={ref} className="ws-stage is-still">
      {size.width > 0 && (
        <div className="ws-slot" style={{ inset: 0 }}>
          {side === 'here' && own(null)}
          {side === 'over' && <Overlaid on here={here} there={there} planeId={planeId} fit={fit} back={back}>{own}</Overlaid>}
          {side === 'there' && <Theirs here={here} there={there} planeId={planeId} scale={scale} fit={fit} back={back} near={near} places={null} spots={null} hover={silent} />}
        </div>
      )}
      <span className="ws-date">{side === 'over' ? '' : (side === 'here' ? here : there).date}</span>
    </main>
  );
}
