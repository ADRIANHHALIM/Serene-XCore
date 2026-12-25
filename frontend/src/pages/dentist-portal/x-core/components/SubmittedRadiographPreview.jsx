import React, { useEffect, useMemo, useRef, useState } from 'react';
import { COORDINATE_SPACE_IMAGE_2D } from '../utils/radiographImplant2d.mjs';
import Marks from '../workspace/components/Marks';
import { fromPictureRecord } from '../workspace/state/pictureRecords.mjs';
import { fromStoredPlan, LIMITS } from '../workspace/state/plan.mjs';
import useSourceVolume, { sourceKey } from '../workspace/volume/useSourceVolume';
import '../workspace/workspace.css';

const surface = { planeId: 'image', shadow: true, near: 1 };

export default function SubmittedRadiographPreview({ src, alt, studyFolder, seriesUid, plan, annotations }) {
  const container = useRef(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [failed, setFailed] = useState(false);
  const study = { folderName: studyFolder };
  const hasAnalysis = Boolean(plan?.implants?.length || plan?.nerveCanals?.length || annotations.length);
  const image = hasAnalysis ? { key: seriesUid, seriesUid, flat: true } : null;
  const source = useSourceVolume(study, image);
  const volume = source.key === sourceKey(study, image) ? source.volume : null;
  const objects = useMemo(() => {
    if (!volume) return [];
    const isPicture = item => item?.coordinateSpace === COORDINATE_SPACE_IMAGE_2D || item?.space === 'image_px';
    const planning = fromStoredPlan({
      implants: (Array.isArray(plan?.implants) ? plan.implants : []).filter(isPicture),
      nerveCanals: (Array.isArray(plan?.nerveCanals) ? plan.nerveCanals : [])
        .filter(item => isPicture(item) && item.visible !== false),
    }, volume);
    const notes = annotations.filter(item => item.viewerType === '2d' && item.coordinates)
      .map(item => fromPictureRecord({ ...item, type: item.annotationType, viewer_type: item.viewerType }, volume))
      .filter(Boolean);
    return [...planning, ...notes];
  }, [annotations, plan, volume]);

  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setSize({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    observer.observe(container.current);
    return () => observer.disconnect();
  }, []);

  const [imageWidth, imageHeight] = volume?.dimensions ?? [1, 1];
  const scale = Math.min(size.width / imageWidth, size.height / imageHeight);
  const toScreen = ([x, y, z = 0]) => [
    (size.width - imageWidth * scale) / 2 + x * scale,
    (size.height - imageHeight * scale) / 2 + y * scale,
    z,
  ];

  return (
    <div ref={container} className="absolute inset-0 flex items-center justify-center" style={{ fontFamily: "'IBM Plex Sans', sans-serif", '--ws-wax': '#f7d338', '--ws-ink': '#17181b', '--ws-warn': '#ff9166' }}>
      {failed ? <span className="text-xs text-slate-300">Preview unavailable</span> : (
        <img src={src} alt={alt} className="h-full w-full object-contain" onError={() => setFailed(true)} />
      )}
      {!failed && hasAnalysis && source.error && (
        <span className="absolute bottom-2 left-2 rounded bg-black/75 px-2 py-1 text-xs text-white">
          Analysis preview unavailable
        </span>
      )}
      {!failed && volume && objects.length > 0 && scale > 0 && (
        <svg className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden="true">
          <Marks id="image" surface={surface} toScreen={toScreen} size={size} perMm={scale} readOnly
            state={{ objects, volume, hiddenIds: [], nextImplant: { diameter: 4.1 }, limits: LIMITS }} />
        </svg>
      )}
    </div>
  );
}
