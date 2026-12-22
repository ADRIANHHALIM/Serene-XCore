import React from 'react';
import { formatNumber, t } from '../../strings.id.mjs';

const copy = t.info;

/** Where the numbers come from and how far they can be trusted. */
export default function InfoPanel({ state: { volume }, readOnly, run, saveScale }) {
  return volume.flat ? <Picture volume={volume} readOnly={readOnly} run={run} saveScale={saveScale} /> : <Scan volume={volume} />;
}

const Facts = ({ rows }) => <dl className="ws-facts">{rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>;

function Picture({ volume: { scale, modality, dimensions }, readOnly, run, saveScale }) {
  const isPanoramic = /^(PX|OPG|PAN)/i.test(modality);
  return (
    <>
      <section className="ws-group">
        <h3>{copy.scale}<span>{scale ? copy.scaleOf(scale.mm[0]) : copy.scaleNone}</span></h3>
        {scale && <p className="ws-note">{scale.source === 'manual' ? copy.scaleManual(scale.label) : copy.scaleFrom[scale.source]} {isPanoramic ? copy.panoHint : copy.scaleHint}</p>}
        {!readOnly && (
          <div className="ws-choices">
            <button type="button" className="ws-btn" onClick={() => run('calibrate')}>{scale ? copy.recalibrate : copy.calibrate}</button>
            {scale?.source === 'manual' && <button type="button" className="ws-btn" onClick={() => saveScale(null)}>{copy.clearScale}</button>}
          </div>
        )}
      </section>
      <section className="ws-group"><Facts rows={[[copy.pictureSize, `${dimensions[0]} × ${dimensions[1]} px`], [copy.pictureKind, copy.pictureKinds[modality] || modality || '–']]} /></section>
    </>
  );
}

function Scan({ volume }) {
  const trueHu = Boolean(volume.scalarStats?.is_true_hu);
  const cubic = new Set(volume.spacing.map((value) => value.toFixed(3))).size === 1;
  const voxel = (cubic ? volume.spacing.slice(0, 1) : volume.spacing).map((value) => formatNumber(value, 2)).join(' × ');
  const size = volume.dimensions.map((count, axis) => formatNumber(count * volume.spacing[axis], 0)).join(' × ');
  return (
    <section className="ws-group">
      <Facts
        rows={[
          [copy.voxel, `${voxel} mm`],
          [copy.coverage, `${size} mm`],
          [copy.orientation, volume.orientationKnown ? copy.orientationKnown : copy.orientationUnknown],
          [copy.greyScale, trueHu ? copy.trueHu : copy.relative],
        ]}
      />
      {!trueHu && <p className="ws-note">{copy.relativeNote}</p>}
    </section>
  );
}
