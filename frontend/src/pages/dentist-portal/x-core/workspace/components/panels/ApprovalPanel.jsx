import React, { useState } from 'react';
import Glyph from '../Glyph';
import { approvalAuthor, canDecide, holdBack, latestDpjpDecision } from '../../state/approval.mjs';
import { formatWhen, t } from '../../strings.id.mjs';

const copy = t.approval;

/** Where a student's work stands with the supervisor, beside the pictures it is about. */
export default function ApprovalPanel({ approval, save }) {
  const { role, submission, submit } = approval;
  if (!submission) return <Send label={copy.send} submit={submit} save={save} />;
  const { status, submissionVersion, supervisorName, studentName } = submission;
  const review = latestDpjpDecision(submission);
  const events = Array.isArray(submission.decisionHistory) ? [...submission.decisionHistory].reverse() : [];
  return (
    <div className="ws-approval">
      <p className="ws-approval-state" data-status={status}><strong>{copy.status[status]}</strong><span>{copy.version(submissionVersion)}</span></p>
      <p className="ws-note">{role === 'supervisor' ? copy.from(studentName) : copy.to(supervisorName)}</p>
      {review?.note && (
        <section className="ws-approval-dpjp" aria-label="Catatan DPJP">
          <strong>Catatan DPJP</strong>
          <p>{[copy.status[review.status], review.version && copy.version(review.version)].filter(Boolean).join(' · ')}</p>
          <blockquote>{review.note}</blockquote>
        </section>
      )}
      {role === 'student' && status === 'revision_requested' && <Send label={copy.resend} submit={submit} save={save} />}
      {role === 'supervisor' && status === 'pending' && <Decision decide={approval.decide} />}
      {events.length > 1 && (
        <>
          <h3>{copy.history}</h3>
          <ol>
            {events.map((event) => (
              <li key={`${event.at}-${event.status}`}><span>{copy.status[event.status] || event.status}</span><time>{formatWhen(event.at)}</time>{event.note && <p><strong>{approvalAuthor(event) || 'Catatan'}</strong> · {event.note}</p>}</li>
            ))}
          </ol>
        </>
      )}
    </div>
  );
}

function Send({ label, submit, save }) {
  const held = holdBack(save.status);
  return (
    <>
      <button type="button" className="ws-btn is-plate" disabled={Boolean(held)} onClick={submit}>{label}</button>
      {held && <p className="ws-note" role="status">{copy.held[held]}</p>}
    </>
  );
}

function Decision({ decide }) {
  const [note, setNote] = useState('');
  const [asked, setAsked] = useState(null); // a final decision, waiting for a second press
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const go = async (decision) => {
    setBusy(true);
    setProblem('');
    const failed = await decide(decision, note);
    setBusy(false);
    setAsked(null);
    if (failed) setProblem(failed);
  };
  const press = (decision) => () => { if (decision === 'request_revision' || asked === decision) go(decision); else setAsked(decision); };
  return (
    <div className="ws-decision">
      <label htmlFor="ws-decision-note">{copy.note}</label>
      <textarea id="ws-decision-note" rows={4} value={note} disabled={busy} onChange={(event) => { setNote(event.target.value); setAsked(null); }} />
      <div>
        {['approve', 'request_revision', 'reject'].map((decision) => (
          <button key={decision} type="button" className={`ws-btn${asked === decision || (!asked && decision === 'approve') ? ' is-plate' : ''}`} disabled={busy || !canDecide(decision, note)} data-tip={canDecide(decision, note) ? undefined : copy.needsNote} onClick={press(decision)}>
            {asked === decision ? copy.sure[decision] : copy.decide[decision]}
          </button>
        ))}
      </div>
      {asked && <p className="ws-note" role="status">{copy.final}</p>}
      {problem && <p className="ws-problem" role="alert"><Glyph of="warn" size={16} />{problem}</p>}
    </div>
  );
}
