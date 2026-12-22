import React from 'react';
import Glyph from '../Glyph';
import { crosshairWorld, toothOfPoint } from '../../state/workspaceState.mjs';
import { t } from '../../strings.id.mjs';

const copy = t.assistant;

/**
 * A preview of the assistant, so its place and its manners can be judged before it exists.
 * Only the line about what is in view is real: it follows the same point as the pictures.
 * Nothing can be pressed, nothing is sent, and no answer is imitated.
 */
export default function AssistantPanel({ state }) {
  const { volume, objects } = state;
  const tooth = volume.flat ? '' : toothOfPoint(state, crosshairWorld(state));
  const subject = tooth ? copy.region(tooth) : (volume.flat && t.info.pictureKinds[volume.modality]) || (volume.flat ? t.planes.image : copy.scan);
  return (
    <div className="ws-assistant">
      <p className="ws-seeing"><Glyph of="crosshairVisible" size={16} /><span>{copy.seeing}</span><strong>{subject}</strong></p>
      <section className="ws-group">
        <h3>{copy.plannedTitle}</h3>
        <ul>
          {copy.planned({ subject: subject.toLowerCase(), flat: volume.flat, implant: objects.some(({ kind }) => kind === 'implant') }).map((text) => <li key={text}>{text}</li>)}
        </ul>
      </section>
      <div className="ws-composer">
        <p className="ws-note">{copy.rule}</p>
        <div className="ws-ask-line" aria-disabled="true"><span>{copy.ask(subject.toLowerCase())}</span><Glyph of="send" size={18} /></div>
        <p className="ws-note">{copy.nothingSent}</p>
      </div>
    </div>
  );
}
