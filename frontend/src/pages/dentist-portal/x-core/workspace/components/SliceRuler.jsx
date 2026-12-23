import React, { useMemo } from 'react';
import { denseProfile, storedPercentiles } from '../volume/sourceVolume.mjs';
import { sliceNumber } from '../volume/planes.mjs';
import { t } from '../strings.id.mjs';

const TICK_MM = 5;

/**
 * Slice position as a ruler in millimetres. The silhouette shows how much dense tissue
 * each slice holds, and yellow marks show slices that carry a measurement. The control
 * itself is a native range input, so keyboard and assistive technology work as usual.
 */
export default function SliceRuler({ volume, plane, n, marks, name, onStep }) {
  const profile = useMemo(() => denseProfile(volume, plane, storedPercentiles(volume, [0.985])[0]), [plane, volume]);
  const number = sliceNumber(plane, n);
  const y = (slice) => 100 - (((slice - 1) / Math.max(1, plane.depth - 1)) * 100);
  const shape = [...profile].map((share, index) => `${24 - (share * 13)},${y(index + 1)}`).join(' ');
  const perTick = TICK_MM / plane.nSpacing;
  const ticks = Array.from({ length: Math.floor((plane.depth - 1) / perTick) + 1 }, (_, index) => ({ at: y(1 + (index * perTick)), long: index % 2 === 0 }));

  return (
    <div className="ws-ruler" onPointerDown={(event) => event.stopPropagation()} onDoubleClick={(event) => event.stopPropagation()}>
      <svg viewBox="0 0 24 100" preserveAspectRatio="none" aria-hidden="true">
        <polygon points={`24,100 ${shape} 24,0`} />
        {ticks.map(({ at, long }) => <line key={at} x1={long ? 17 : 20} x2="24" y1={at} y2={at} />)}
        {marks.map((slice) => <line key={`m${slice}`} className="is-mark" x1="4" x2="12" y1={y(slice)} y2={y(slice)} />)}
      </svg>
      <input
        type="range"
        aria-label={t.sliceSlider(name)}
        aria-valuetext={t.sliceOf(number, plane.depth)}
        min={1}
        max={plane.depth}
        value={number}
        onChange={(event) => onStep(Number(event.target.value) - number)}
      />
    </div>
  );
}
