import React, { useEffect, useMemo, useRef, useState } from 'react';
import { SIDES, towards } from '../volume/planes.mjs';
import { openScene } from '../volume/scene.js';
import { solids } from '../state/measurements.mjs';
import { t } from '../strings.id.mjs';
import { DropButton, Tip } from './Menu';
import Glyph from './Glyph';
import { PaneHead, PaneTools } from './Panes';

const FRONT = towards(['front']);

export default function VolumePane({ state, dispatch, snapshotRef }) {
  const { volume } = state;
  const hostRef = useRef(null);
  const sceneRef = useRef(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let observer;
    let scene;
    const fail = (error) => {
      console.error('[Workspace] 3D rendering failed:', error);
      setFailed(true);
    };
    try {
      scene = openScene(hostRef.current, volume, undefined, fail);
      sceneRef.current = scene;
      scene.look(FRONT);
      observer = new ResizeObserver(() => { scene.resize(); });
      observer.observe(hostRef.current);
    } catch (error) {
      fail(error);
    }
    return () => {
      observer?.disconnect();
      sceneRef.current = null;
      scene?.close();
    };
  }, [volume]);

  useEffect(() => { if (state.resets) sceneRef.current?.look(FRONT); }, [state.resets]);
  useEffect(() => { if (state.facing) sceneRef.current?.look(towards(state.facing.sides), state.facing); }, [state.facing]);

  const planned = useMemo(() => solids(state), [state.objects, state.hiddenIds]); // eslint-disable-line react-hooks/exhaustive-deps
  const stateRef = useRef(state);
  stateRef.current = state;
  const seeThrough = state.seeThrough ?? planned.length > 0;

  useEffect(() => {
    if (state.dragging || state.tuning) return; // the 3D picture waits until a drag is over
    sceneRef.current?.show(stateRef.current, seeThrough);
  }, [planned, seeThrough, state.dragging, state.tuning, volume]);

  useEffect(() => {
    if (!snapshotRef) return undefined;
    snapshotRef.current = () => sceneRef.current?.picture(560, 0.72)?.url ?? null;
    return () => { snapshotRef.current = null; };
  }, [snapshotRef]);

  const directions = Object.keys(SIDES).map((id) => ({ id, name: (!volume.orientationKnown && t.view.unsureSides[id]) || t.view.sides[id], onPress: () => sceneRef.current?.look(towards([id])) }));
  return (
    <section className="ws-pane is-volume" aria-label={t.planes.volume}>
      <div ref={hostRef} className="ws-volume-host" />
      {failed && <div className="ws-message"><p>{t.volumeFailed}</p></div>}
      <PaneHead name={t.planes.volume} known={volume.orientationKnown} />
      <PaneTools paneId="volume" state={state} dispatch={dispatch} />
      {!failed && (
        <div className="ws-views ws-tips">
          <DropButton sign glyph="layoutVolume" label={t.view.from} items={directions} className="is-sign is-quiet" />
          {planned.length > 0 && <span className="ws-tool"><button type="button" className="ws-btn is-icon is-quiet" aria-label={t.seeThrough} aria-pressed={seeThrough} onClick={() => dispatch({ type: 'seeThrough', value: !seeThrough })}><Glyph of="seeThrough" size={20} /></button><Tip>{t.seeThrough}</Tip></span>}
        </div>
      )}
    </section>
  );
}
