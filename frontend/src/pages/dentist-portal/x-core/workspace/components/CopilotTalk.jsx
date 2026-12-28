import React, { useEffect, useMemo, useRef, useState } from 'react';
import Glyph from './Glyph';
import { DropButton } from './Menu';
import { nameOf, valueOf } from '../describe.mjs';
import { ACCEPTS } from '../copilot/attach';
import CopilotMarkdown from './CopilotMarkdown';
import { readTrail } from '../copilot/trail.mjs';
import { usePointing } from '../state/pointed';
import { t } from '../strings.id.mjs';

const copy = t.copilot;

/** Questions and answers about the open case. What an answer drew waits under it for a yes or no. */
export default function CopilotTalk({ talk, sides, dispatch }) {
  const { turns, busy, send, sendWritten, written: { draft, files, trouble, unsent, reading }, write, attach, detach, stop, models, model, effort } = talk;
  const ready = talk.connection === 'ready';
  const connection = copy.connection[talk.connection];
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
        {ready && !turns.length && (
          <div className="ws-talk-start">
            <h3>{copy.empty}</h3>
            {copy.starts.map((start) => <button key={start} type="button" className="ws-btn" onClick={() => send(start)}><Glyph of="assistant" size={16} />{start}</button>)}
          </div>
        )}
        {turns.map((turn) => <Turn key={turn.id} turn={turn} talk={talk} sides={sides} />)}
        {!ready && (
          <div className={`ws-talk-connection${turns.length ? ' is-compact' : ''}`}>
            <div role="status">
              <h3>{connection.title}</h3>
              {connection.detail && <p>{connection.detail}</p>}
            </div>
            {talk.connection !== 'checking' && <button type="button" className="ws-btn is-plate" onClick={talk.meet}>{copy.retry}</button>}
          </div>
        )}
        <span ref={endRef} />
      </div>
      {away && <div className="ws-talk-latest"><button type="button" className="ws-btn is-icon" aria-label={copy.latest} title={copy.latest} onClick={toEnd}><Glyph of="send" size={16} /></button></div>}
      {unsent && <p className="ws-note ws-talk-trouble" role="alert">{copy.unsent}</p>}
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
            : <button type="submit" className="ws-btn is-icon is-plate" disabled={!ready || !draft.trim() || reading > 0} aria-label={unsent ? copy.again : copy.send} title={unsent ? copy.again : copy.send}><Glyph of={unsent ? 'redo' : 'send'} size={18} /></button>}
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

function Turn({ turn: { question, files, trail, about, status, reason, fresh, began, took }, talk, sides }) {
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
                {said && <CopilotMarkdown text={said} />}
                {rows.length > 0 && <ul>{rows.map((row, k) => <Row key={row.call || k} row={row} live={working && !answer && i === groups.length - 1 && k === rows.length - 1} onSee={talk.see} />)}</ul>}
              </li>
            ))}
          </ol>
        </details>
      )}
      {answer && <CopilotMarkdown text={answer} streaming={working} />}
      <Drawn of={about} talk={talk} sides={sides} />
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
    <li className={row.working ? 'is-working' : ''} title={row.refused}>
      <Glyph of={row.glyph} size={16} />
      <span>{row.title}{row.working && '…'}</span>
      {row.more && <small>{row.more}</small>}
      {row.pictures?.length > 0 && (
        <div className="ws-trail-pictures">
          {row.pictures.map(({ call, image, look, wide, name, about }) => (
            <button key={call} type="button" className={wide ? 'is-wide' : ''} aria-label={copy.seen(about)} title={copy.seen(about)} onClick={() => onSee(look)}><img src={image} alt="" />{name && <small>{name}</small>}</button>
          ))}
        </div>
      )}
    </li>
  );
}

/**
 * What an answer made or points to, a line each that leads there: on the open picture, on the
 * examination beside it, or on another picture of the study. A proposal waits in it for a yes or
 * no; taking one over makes it an ordinary object, and its line stays where it is.
 */
function Drawn({ of, talk, sides }) {
  const found = of.map((id) => {
    const side = sides.find(({ state: { objects, proposals } }) => [...objects, ...proposals].some((one) => one.id === id));
    if (!side) { const away = talk.elsewhere(id); return away && { object: away.object, all: away.list, away }; }
    const { objects, proposals } = side.state;
    const object = [...objects, ...proposals].find((one) => one.id === id);
    const old = object.replaces && objects.find((one) => one.id === object.replaces);
    const draft = proposals.includes(object);
    return { object, side, old, draft, all: [...objects, ...proposals], fixed: draft && (!side.may(object) || Boolean(old?.locked)) };
  }).filter(Boolean);
  if (!found.length) return null;
  const drafts = found.filter(({ draft }) => draft);
  const free = drafts.filter(({ fixed }) => !fixed);
  const refuse = (list) => sides.forEach(({ state: { proposals }, dispatch }) => { const ids = proposals.filter(({ id }) => list.some(({ object }) => object.id === id)).map(({ id }) => id); if (ids.length) dispatch({ type: 'clear', ids }); });
  return (
    <section aria-label={copy.drafts}>
      {drafts.length > 1 && (
        <div className="ws-drafts-all">
          <span>{copy.waiting(drafts.length)}</span>
          <button type="button" className="ws-btn is-small is-quiet" disabled={!free.length} onClick={() => talk.accept(free.map(({ object }) => object.id))}><Glyph of="pass" size={16} />{copy.acceptAll}</button>
          <button type="button" className="ws-btn is-small is-quiet" onClick={() => refuse(drafts)}><Glyph of="close" size={14} />{copy.discardAll}</button>
        </div>
      )}
      <ul className="ws-drafts">
        {found.map((one) => <Line key={one.object.id} {...one} talk={talk} onRefuse={() => refuse([one])} />)}
      </ul>
    </section>
  );
}

function Line({ object, side = null, old = null, away = null, draft = false, fixed = false, all, talk, onRefuse }) {
  const target = object.removes ? object.replaces : object.id; // taking something away is about that thing
  const [lit, pointing] = usePointing(target);
  const own = nameOf(object, all);
  const name = !object.removes && (old || object.instead) ? copy.instead(old ? nameOf(old, all) : own) : own;
  const value = [side && valueOf(object, side.state.volume), side?.name, away && copy.onImage(away.number)].filter(Boolean).join(', ');
  const go = () => { if (away) talk.see({ image: away.key }, object.id); else (side.focus || side.dispatch)({ type: 'focus', id: target }); };
  const sign = <Glyph of={(object.removes && 'trash') || { words: 'report' }[object.kind] || object.kind} size={16} />;
  return (
    <li className={`${draft || away ? 'is-draft' : ''}${side && target === side.state.selectedId ? ' is-shown' : ''}${lit ? ' is-lit' : ''}`} {...pointing}>
      {object.kind === 'words'
        ? <p className="ws-draft-main">{sign}<span><strong>{name}</strong>{object.text}</span></p>
        : <button type="button" className="ws-draft-main" title={name} onClick={go}>{sign}<span>{name}</span>{value && <output>{value}</output>}</button>}
      {draft && (
        <>
          <button type="button" className="ws-btn is-icon is-quiet" disabled={fixed} aria-label={copy.accept(name)} title={copy.accept(name)} onClick={() => talk.accept([object.id])}><Glyph of="pass" size={16} /></button>
          <button type="button" className="ws-btn is-icon is-quiet" aria-label={copy.discard(name)} title={copy.discard(name)} onClick={onRefuse}><Glyph of="close" size={14} /></button>
        </>
      )}
    </li>
  );
}
