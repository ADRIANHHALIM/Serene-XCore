import React, { useEffect, useMemo, useRef, useState } from 'react';
import { SIDES, towards } from '../volume/planes.mjs';
import { openScene } from '../volume/scene.js';
import { solids } from '../state/measurements.mjs';
import { t } from '../strings.id.mjs';
import { DropButton, Tip } from './Menu';
import Glyph from './Glyph';
import { PaneHead, PaneTools } from './Panes';

const FRONT = towards(['front']);

export default function VolumePane({ state, dispatch, snapshotRef, capturing, renderWidth }) {
  const { volume } = state;
  const hostRef = useRef(null);
  const sceneRef = useRef(null);
  const [status, setStatus] = useState('loading');
  const failed = status === 'failed';

  useEffect(() => {
    setStatus('loading');
    let observer;
    let scene;
    const fail = (error) => {
      console.error('[Workspace] 3D rendering failed:', error);
      setStatus('failed');
    };
    try {
      scene = openScene(hostRef.current, volume, undefined, {
        onRenderError: fail,
        onFirstRender: () => setStatus('ready'),
      });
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
  }, [planned, seeThrough, state.dragging, state.tuning, state.proposal, volume]);

  useEffect(() => {
    if (!snapshotRef) return undefined;
    snapshotRef.current = sceneRef.current;
    return () => { snapshotRef.current = null; };
  }, [snapshotRef, volume]);

  useEffect(() => {
    if (capturing && !failed) return sceneRef.current?.beginCapture();
    return undefined;
  }, [capturing, failed, volume]);

  const solo = state.layout === 'volume' || state.maximized === 'volume';
  const directions = Object.keys(SIDES).map((id) => ({ id, name: (!volume.orientationKnown && t.view.unsureSides[id]) || t.view.sides[id], onPress: () => sceneRef.current?.look(towards([id])) }));
  return (
    <section className="ws-pane is-volume" aria-label={t.planes.volume}>
      <div ref={hostRef} className="ws-volume-host" style={{ width: renderWidth }} aria-busy={status === 'loading'} />
      {status === 'loading' && (
        <div className="ws-volume-skeleton" role="status">
          <svg viewBox="0 0 100 90" aria-hidden="true">
            {[36, 24, 12, 0].map((offset, i) => (
              <path key={offset} transform={`translate(0 ${offset})`} style={{ animationDelay: `${i * 160}ms` }}
                d="M6 24 Q2 26 6 28 L46 49 Q50 51 54 49 L94 28 Q98 26 94 24 L54 3 Q50 1 46 3 Z" />
            ))}
          </svg>
          {t.loading.volume}
        </div>
      )}
      {failed && <div className="ws-message"><p>{t.volumeFailed}</p></div>}
      <PaneHead name={t.planes.volume} known={volume.orientationKnown} />
      <PaneTools paneId="volume" state={state} dispatch={dispatch} />
      {!failed && (
        <div className={`ws-views ws-tips${solo ? ' is-solo' : ''}`}>
          <DropButton sign={!solo} glyph="viewDirection" label={t.view.from} items={directions} className="is-quiet" />
          <span className="ws-tool">
            <button type="button" className="ws-btn is-quiet" aria-label={t.seeThrough} aria-keyshortcuts="o" aria-pressed={seeThrough} onClick={() => dispatch({ type: 'seeThrough', value: !seeThrough })}>
              <Glyph of="seeThrough" size={18} />{solo && <span>{t.view.transparent}</span>}
            </button>
            <Tip keys="o">{t.seeThrough}</Tip>
          </span>
        </div>
      )}
    </section>
  );
}
