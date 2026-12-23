import React, { useEffect, useMemo, useRef, useState } from 'react';
import Glyph from './Glyph';
import { DropButton } from './Menu';
import { nameOf, valueOf } from '../describe.mjs';
import { ACCEPTS } from '../copilot/attach';
import { blocksOf, readTrail } from '../copilot/trail.mjs';
import { usePointing } from '../state/pointed';
import { t } from '../strings.id.mjs';

const copy = t.copilot;

/** Questions and answers about the open case. What an answer drew waits under it for a yes or no. */
export default function CopilotTalk({ talk: { turns, busy, send, sendWritten, written: { draft, files, trouble, unsent, reading }, write, attach, detach, stop, models, model, effort }, state, dispatch, may }) {
  const pickRef = useRef(null);
  const endRef = useRef(null);
  const last = turns.at(-1);
  const atEnd = useRef(true); // whoever scrolled up to read is left there
  const height = useRef(0);
  const [away, setAway] = useState(false);
  const scrolled = ({ currentTarget: { scrollHeight, scrollTop, clientHeight } }) => {
    // New words also move the end away; only going up means someone is reading.
    atEnd.current = scrollHeight - scrollTop - clientHeight < 40 || (atEnd.current && scrollTop >= height.current);
    height.current = scrollTop;
    setAway(scrollHeight - scrollTop - clientHeight > 80);
  };
  const toEnd = () => { atEnd.current = true; endRef.current?.scrollIntoView({ block: 'end' }); };
  // The work is followed to its latest step; a finished answer is read from its beginning.
  const working = last?.status === 'working';
  useEffect(() => { if (atEnd.current && working) toEnd(); }, [last?.trail, turns.length, working]);
  useEffect(() => { if (atEnd.current && last && !working) endRef.current?.previousElementSibling?.scrollIntoView({ block: 'start' }); }, [working]); // eslint-disable-line react-hooks/exhaustive-deps
  const submit = () => { atEnd.current = true; sendWritten(); };
  return (
    <>
      <div className="ws-talk" role="log" aria-label={copy.title} onScroll={scrolled}>
        {!turns.length && (
          <div className="ws-talk-start">
            <h3>{copy.empty}</h3>
            {copy.starts.map((start) => <button key={start} type="button" className="ws-btn" onClick={() => send(start)}><Glyph of="assistant" size={16} />{start}</button>)}
          </div>
        )}
        {turns.map((turn) => <Turn key={turn.id} turn={turn} state={state} dispatch={dispatch} may={may} />)}
        <span ref={endRef} />
      </div>
      {away && <div className="ws-talk-latest"><button type="button" className="ws-btn is-icon" aria-label={copy.latest} title={copy.latest} onClick={toEnd}><Glyph of="send" size={16} /></button></div>}
      {trouble && <p className="ws-note ws-talk-trouble" role="alert">{trouble}</p>}
      <form
        className="ws-talk-ask"
        onSubmit={(event) => { event.preventDefault(); submit(); }}
        onDragOver={(event) => event.preventDefault()}
        onDrop={(event) => { event.preventDefault(); attach(event.dataTransfer.files); }}
      >
        <Files files={files} onRemove={detach} />
        {reading > 0 && <p className="ws-note" role="status">{copy.reading}</p>}
        <textarea
          rows={1}
          maxLength={20000}
          value={draft}
          placeholder={copy.ask}
          aria-label={copy.ask}
          onChange={(event) => write(event.target.value)}
          onPaste={(event) => { if (event.clipboardData.files.length) { event.preventDefault(); attach(event.clipboardData.files); } }}
          onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); submit(); } }}
        />
        <div>
          <button type="button" className="ws-btn is-icon is-quiet" aria-label={copy.attach} title={copy.attach} onClick={() => pickRef.current.click()}><Glyph of="plus" size={18} /></button>
          <input ref={pickRef} type="file" accept={ACCEPTS} multiple hidden onChange={({ target }) => { attach(target.files); target.value = ''; }} />
          {model && <DropButton className="is-quiet is-pick" label={copy.model} text={model.name} items={models.map(({ id, name, about }) => ({ id, name, hint: about, checked: id === model.id, onPress: () => dispatch({ type: 'copilotModel', model: id }) }))} />}
          {effort && <DropButton className="is-quiet is-pick" label={copy.effort} text={copy.efforts[effort] || effort} items={model.efforts.map((id) => ({ id, name: copy.efforts[id] || id, checked: id === effort, onPress: () => dispatch({ type: 'copilotEffort', effort: id }) }))} />}
          {busy
            ? <button type="button" className="ws-btn is-icon" aria-label={copy.stop} title={copy.stop} onClick={stop}><Glyph of="halt" size={18} /></button>
            : <button type="submit" className="ws-btn is-icon is-plate" disabled={!draft.trim() || reading > 0} aria-label={unsent ? copy.again : copy.send} title={unsent ? copy.again : copy.send}><Glyph of={unsent ? 'redo' : 'send'} size={18} /></button>}
        </div>
      </form>
    </>
  );
}

/** What goes along with a question, or went. */
function Files({ files, onRemove = null }) {
  if (!files.length) return null;
  return (
    <ul className="ws-files">
      {files.map(({ id, name, picture }) => (
        <li key={id} title={name}>
          {picture ? <img src={picture} alt="" /> : <Glyph of="file" size={16} />}
          <span>{name}</span>
          {onRemove && <button type="button" className="ws-btn is-icon is-quiet" aria-label={copy.detach(name)} title={copy.detach(name)} onClick={() => onRemove(id)}><Glyph of="close" size={12} /></button>}
        </li>
      ))}
    </ul>
  );
}

function Turn({ turn: { question, files, trail, about, status, reason, fresh, began, took }, state, dispatch, may }) {
  const working = status === 'working';
  const { answer, groups, seen, drawn } = useMemo(() => readTrail(trail), [trail]);
  const came = [!working && copy.took(took), seen && copy.pictures(seen), drawn && copy.sketches(drawn)].filter(Boolean).join(' · ');
  return (
    <div className="ws-turn" aria-busy={working}>
      {fresh && <p className="ws-note" role="status">{copy.forgot}</p>}
      <h3 title={question}><span><span><span className="sr-only">{copy.you}: </span>{question}</span></span></h3>
      <Files files={files} />
      <h4 className="sr-only">{copy.reply}</h4>
      {groups.length > 0 && (
        // Open while it happens, folded above the answer afterwards.
        <details key={String(working)} className="ws-trail" open={working}>
          <summary><Glyph of="more" size={9} />{came || copy.way}</summary>
          <ol>
            {groups.map(({ said, rows }, i) => (
              <li key={i}>
                {said && <p>{said.replaceAll('**', '').trim()}</p>}
                {rows.length > 0 && <ul>{rows.map((row, k) => <Row key={row.call || k} row={row} live={working && !answer && i === groups.length - 1 && k === rows.length - 1} dispatch={dispatch} />)}</ul>}
              </li>
            ))}
          </ol>
        </details>
      )}
      {answer && <div className="ws-answer">{blocksOf(answer).map(({ text, items }, i) => (items ? <ul key={i}>{items.map((item, k) => <li key={k}>{item}</li>)}</ul> : <p key={i}>{text}</p>))}</div>}
      <Drawn of={about} state={state} dispatch={dispatch} may={may} />
      {working && <p className="ws-note ws-turn-now" role="status"><Glyph of="assistant" size={16} />{copy.working}<Since began={began} /></p>}
      {status === 'failed' && <p className="ws-note" role="status">{copy.failed[reason] || copy.failed.failed}</p>}
    </div>
  );
}

/** How long it has been at it. Not read out: it changes every second. */
function Since({ began }) {
  const [now, setNow] = useState(began);
  useEffect(() => { const beat = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(beat); }, []);
  return <span aria-hidden="true">{copy.took(Math.max(0, Math.round((now - began) / 1000)))}</span>;
}

/** One thing on the way: what it thought, or what it did with which tool, and the pictures it saw. */
function Row({ row, live, dispatch }) {
  if (row.kind === 'thought') {
    return (
      <li className="is-thought">
        <Glyph of="assistant" size={16} />
        <details key={String(live)} open={live}><summary>{row.text.replaceAll('**', '').trim()}</summary></details>
      </li>
    );
  }
  return (
    <li className={row.working ? 'is-working' : ''} title={row.refused}>
      <Glyph of={row.glyph} size={16} />
      <span>{row.title}{row.working && '…'}</span>
      {row.more && <small>{row.more}</small>}
      {row.pictures?.length > 0 && (
        <div>
          {row.pictures.map(({ call, image, look, wide, name, about }) => (
            <button key={call} type="button" className={wide ? 'is-wide' : ''} aria-label={copy.seen(about)} title={copy.seen(about)} onClick={() => dispatch({ type: 'look', look })}><img src={image} alt="" />{name && <small>{name}</small>}</button>
          ))}
        </div>
      )}
    </li>
  );
}

/**
 * What an answer drew or points to, a line each that leads there. A proposal waits in it for a
 * yes or no; taking one over makes it an ordinary object, and its line stays where it is.
 */
function Drawn({ of, state: { objects, proposals, volume, selectedId }, dispatch, may }) {
  const all = [...objects, ...proposals];
  const there = of.map((id) => all.find((object) => object.id === id)).filter(Boolean);
  if (!there.length) return null;
  const oldOf = ({ replaces }) => replaces && objects.find(({ id }) => id === replaces);
  const drafts = there.filter((object) => proposals.includes(object));
  const fixed = (object) => !may(object) || Boolean(oldOf(object)?.locked);
  const free = drafts.filter((object) => !fixed(object));
  const idsOf = (list) => list.map(({ id }) => id);
  return (
    <section aria-label={copy.drafts}>
      {drafts.length > 1 && (
        <div className="ws-drafts-all">
          <span>{copy.waiting(drafts.length)}</span>
          <button type="button" className="ws-btn is-small is-quiet" disabled={!free.length} onClick={() => dispatch({ type: 'adopt', ids: idsOf(free) })}><Glyph of="pass" size={16} />{copy.acceptAll}</button>
          <button type="button" className="ws-btn is-small is-quiet" onClick={() => dispatch({ type: 'reject', ids: idsOf(drafts) })}><Glyph of="close" size={14} />{copy.discardAll}</button>
        </div>
      )}
      <ul className="ws-drafts">
        {there.map((object) => <Line key={object.id} object={object} name={oldOf(object) ? copy.instead(nameOf(oldOf(object), all)) : nameOf(object, all)} value={valueOf(object, volume)} shown={object.id === selectedId} draft={drafts.includes(object)} fixed={fixed(object)} dispatch={dispatch} />)}
      </ul>
    </section>
  );
}

function Line({ object: { id, kind }, name, value, shown, draft, fixed, dispatch }) {
  const [lit, pointing] = usePointing(id);
  return (
    <li className={`${draft ? 'is-draft' : ''}${shown ? ' is-shown' : ''}${lit ? ' is-lit' : ''}`} {...pointing}>
      <button type="button" className="ws-draft-main" title={name} onClick={() => dispatch({ type: 'focus', id })}><Glyph of={kind} size={16} /><span>{name}</span>{value && <output>{value}</output>}</button>
      {draft && (
        <>
          <button type="button" className="ws-btn is-icon is-quiet" disabled={fixed} aria-label={copy.accept(name)} title={copy.accept(name)} onClick={() => dispatch({ type: 'adopt', ids: [id] })}><Glyph of="pass" size={16} /></button>
          <button type="button" className="ws-btn is-icon is-quiet" aria-label={copy.discard(name)} title={copy.discard(name)} onClick={() => dispatch({ type: 'reject', ids: [id] })}><Glyph of="close" size={14} /></button>
        </>
      )}
    </li>
  );
}
