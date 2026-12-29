import React, { useEffect, useRef } from 'react';
import { t } from '../strings.id.mjs';

/** Every picture of the study at a glance. Each keeps its own measurements and scale. */
export default function StudyStrip({ images, current, onChoose }) {
  const ref = useRef(null);
  useEffect(() => { ref.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }, [current?.key]);
  return (
    <nav className="ws-strip" aria-label={t.strip} ref={ref}>
      {images.map((image, i) => (
        <button key={image.key} type="button" aria-current={image.key === current?.key} aria-label={t.stripItem(i + 1, images.length, image.name)} data-tip={image.name} onClick={(event) => { onChoose(image.key); event.currentTarget.blur(); }}>
          <img src={image.thumbnail} alt="" loading="lazy" draggable={false} />
          <span>{image.flat ? i + 1 : image.modality || '3D'}</span>
        </button>
      ))}
    </nav>
  );
}
