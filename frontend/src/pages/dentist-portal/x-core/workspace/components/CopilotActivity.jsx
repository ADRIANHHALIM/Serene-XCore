import React, { useEffect, useState } from 'react';
import { ChevronRight, LoaderCircle } from 'lucide-react';
import { activity } from '../copilot/activity.id.mjs';
import { t } from '../strings.id.mjs';
import CopilotMarkdown from './CopilotMarkdown';
import Glyph from './Glyph';

const copy = t.copilot;

function reveal({ currentTarget, target }) {
  if (currentTarget === target && target.open) target.scrollIntoView({ block: 'nearest' });
}

function Since({ began }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const beat = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(beat);
  }, []);
  return <span aria-hidden="true">{copy.took(Math.max(0, Math.round((now - began) / 1000)))}</span>;
}

export default function CopilotActivity({ result, status, reason, began, took, onSee }) {
  const { answer, groups, count, refused, current, seen, drawn } = result;
  const working = status === 'working';
  const stopped = reason === 'stopped';
  const progress = answer ? activity.writing : current || activity.waiting;
  if (!groups.length) return working ? (
    <p className="ws-note ws-turn-now" role="status">
      <LoaderCircle className="ws-running" size={16} aria-hidden="true" />{progress}<Since began={began} />
    </p>
  ) : null;

  const label = status === 'failed' ? (stopped ? activity.stopped : activity.interrupted) : copy.way;
  const stats = [count && activity.steps(count), seen && copy.pictures(seen), drawn && copy.sketches(drawn)].filter(Boolean);
  return (
    <details className="ws-trail" onToggle={reveal} onKeyDown={(event) => {
      // Space and Enter belong to the disclosure or thumbnail, even during a drawing.
      if (event.key === ' ' || event.key === 'Enter') event.stopPropagation();
    }}>
      <summary>
        <ChevronRight size={15} aria-hidden="true" />
        {working ? (
          <>
            <span role="status">{progress}</span>
            <Since began={began} />
          </>
        ) : <span>{[label, ...stats, copy.took(took)].join(' · ')}</span>}
        {refused > 0 && <span className="ws-refused-count">{copy.refusedCount(refused)}</span>}
      </summary>
      <ol>
        {groups.map(({ said, rows }, i) => (
          <li key={i}>
            {said && <CopilotMarkdown text={said} />}
            {rows.length > 0 && <ul>{rows.map((row, k) => (
              <Row key={row.call || k} row={row} live={working && !answer && i === groups.length - 1 && k === rows.length - 1} onSee={onSee} />
            ))}</ul>}
          </li>
        ))}
      </ol>
    </details>
  );
}

function Row({ row, live, onSee }) {
  if (row.kind === 'thought') {
    return (
      <li className="is-thought">
        <Glyph of="assistant" size={16} />
        <details key={String(live)} open={live}><summary><CopilotMarkdown text={row.text} streaming={live} /></summary></details>
      </li>
    );
  }
  return (
    <li className={row.working ? 'is-working' : row.refused ? 'is-refused' : undefined} aria-current={row.working ? 'step' : undefined}>
      <Glyph of={row.glyph} size={16} />
      <div className="ws-step-body">
        <div className="ws-step-title">
          <span>{row.title}</span>
          {row.working && <LoaderCircle className="ws-running" size={14} aria-label={activity.running} />}
        </div>
        {row.refused ? (
          <details className="ws-step-error" onToggle={reveal}>
            <summary><Glyph of="more" size={11} />{activity.refused} · {activity.why}</summary>
            <p>{row.refused}</p>
            <code>{[row.code, row.call].filter(Boolean).join(' · ')}</code>
          </details>
        ) : row.more && <span className="ws-step-result">{row.more}</span>}
        {row.pictures?.length > 0 && (
          <div className="ws-trail-pictures">
            {row.pictures.map(({ call, image, look, wide, name, about }) => (
              <button key={call} type="button" className={wide ? 'is-wide' : ''} aria-label={copy.seen(about)} data-tip={copy.openImage} onClick={() => onSee(look)}><img src={image} alt="" />{name && <small>{name}</small>}</button>
            ))}
          </div>
        )}
      </div>
    </li>
  );
}
