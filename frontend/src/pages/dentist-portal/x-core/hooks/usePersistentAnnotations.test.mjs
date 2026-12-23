import assert from 'node:assert/strict';
import { register } from 'node:module';
import { afterEach, beforeEach, test } from 'node:test';

// The hook runs on the real React here: what is tested is what happens between a render
// and its effects. The bundler finds files without an extension; Node has to be told.
register(`data:text/javascript,${encodeURIComponent(`
  export const resolve = (specifier, context, next) => next(specifier, context).catch((error) => {
    if (!specifier.startsWith('.')) throw error;
    return next(specifier + '.js', context);
  });
`)}`);

const store = new Map();
const localStorage = {
  getItem: (key) => (store.has(key) ? store.get(key) : null),
  setItem: (key, value) => { store.set(key, String(value)); },
  removeItem: (key) => { store.delete(key); },
};
const document = Object.assign(new EventTarget(), { nodeType: 9, visibilityState: 'visible' });
const window = Object.assign(new EventTarget(), {
  document,
  localStorage,
  HTMLIFrameElement: class {},
  setTimeout: (...args) => setTimeout(...args),
  clearTimeout: (id) => clearTimeout(id),
});
document.defaultView = window;
Object.assign(globalThis, { window, document, localStorage, sessionStorage: localStorage });

const { createElement, useCallback, useLayoutEffect, useState } = await import('react');
const { createRoot } = await import('react-dom/client');
const { flushSync } = (await import('react-dom')).default;
const { default: usePersistentAnnotations } = await import('./usePersistentAnnotations.js');

const STUDY = { id: 7 };
const SERIES = '1.2.3';
const DRAFT_KEY = `xcore.annotationDraft.7.${SERIES}.slice.`;
const record = (id, summary = 'Nama lama') => ({ id, type: 'arch', label: id, coordinates: { points: [[0, 0, 0]] }, metadata: { summary } });
const everyRecord = () => true;
const tick = (ms = 0) => new Promise((resolve) => { setTimeout(resolve, ms); });
const until = async (met) => {
  for (let i = 0; i < 1000 && !met(); i += 1) await tick(5);
  assert.ok(met(), `never came: ${met}`);
};
const leave = () => window.dispatchEvent(new Event('pagehide'));

let server;
let posts;
let answerLoad;
let root;

const respond = (annotations) => ({ ok: true, status: 200, json: async () => ({ annotations }) });

beforeEach(() => {
  store.clear();
  server = [record('a'), record('b')];
  posts = [];
  answerLoad = null;
  globalThis.fetch = (url, options = {}) => {
    if (options.method !== 'POST') return new Promise((resolve) => { answerLoad = () => resolve(respond(server)); });
    const body = JSON.parse(options.body);
    posts.push(body);
    return Promise.resolve(respond(body.annotations));
  };
});

afterEach(async () => {
  root.unmount();
  await tick(5);
});

const sentIds = (post) => post.annotations.map(({ id }) => id).sort();
const draftOf = (annotations) => localStorage.setItem(DRAFT_KEY, JSON.stringify({ version: 1, annotations, deletedAnnotationIds: [] }));

/** Mounts the hook the way the workspace (records are rewritten when shown) or an older viewer uses it. */
const open = ({ older = false, leaveWhen = () => false } = {}) => {
  const view = { left: false };
  function Viewer() {
    const [annotations, setAnnotations] = useState([]);
    const [records, setRecords] = useState([]);
    const onHydrate = useCallback((items) => setRecords(items.map((item) => ({ ...item, metadata: { ...item.metadata, summary: 'Nama baru' } }))), []);
    const state = usePersistentAnnotations({
      study: STUDY,
      seriesUid: SERIES,
      viewerType: 'slice',
      annotations,
      setAnnotations,
      clinicalRecords: records,
      onHydrateClinicalRecords: older ? null : onHydrate,
      ...(older ? {} : { isClinicalRecord: everyRecord }),
      enabled: true,
    });
    const shown = older ? annotations : records;
    Object.assign(view, { state, shown, edit: older ? setAnnotations : setRecords });
    // Leaves in the commit itself, before the effects of the hook have run.
    useLayoutEffect(() => {
      if (view.left || !leaveWhen(shown)) return;
      view.left = true;
      leave();
    }, [shown]);
    return null;
  }
  const container = Object.assign(new EventTarget(), { nodeType: 1, nodeName: 'DIV', tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml', ownerDocument: document, textContent: '' });
  root = createRoot(container);
  root.render(createElement(Viewer));
  return view;
};

for (const older of [false, true]) {
  const name = older ? 'older viewer' : 'workspace';

  test(`${name}: leaving in the commit that shows the loaded records writes nothing`, async () => {
    const view = open({ older, leaveWhen: (shown) => shown.length > 0 });
    await until(() => answerLoad);
    answerLoad();
    await until(() => view.left);
    await tick(20);
    assert.deepEqual(posts, []);
  });

  test(`${name}: looking for longer than the save delay writes nothing, then or on leaving`, async () => {
    const view = open({ older });
    await until(() => answerLoad);
    answerLoad();
    await until(() => view.shown.length === 2);
    await tick(600);
    leave();
    await tick(5);
    assert.deepEqual(posts, []);
  });

  test(`${name}: a change made right before leaving is saved`, async () => {
    const view = open({ older, leaveWhen: (shown) => shown.length === 3 });
    await until(() => answerLoad);
    answerLoad();
    await until(() => view.shown.length === 2);
    view.edit((items) => [...items, record('c')]);
    await until(() => view.left);
    await tick(20);
    assert.equal(posts.length, 1);
    assert.deepEqual(sentIds(posts[0]), ['a', 'b', 'c']);
    assert.deepEqual(posts[0].deleted_annotation_ids ?? [], []);
  });

  test(`${name}: leaving in the commit that restores a draft saves the draft`, async () => {
    draftOf([record('a'), record('b'), record('draf')]);
    const view = open({ older, leaveWhen: (shown) => shown.length > 0 });
    await until(() => answerLoad);
    answerLoad();
    await until(() => view.left);
    await tick(20);
    assert.equal(posts.length, 1);
    assert.deepEqual(sentIds(posts[0]), ['a', 'b', 'draf']);
  });
}

test('a change made on top of a restored draft is saved with it', async () => {
  draftOf([record('a'), record('b'), record('draf')]);
  const view = open({ leaveWhen: (shown) => shown.length === 4 });
  await until(() => answerLoad);
  answerLoad();
  await until(() => view.shown.length === 3);
  view.edit((items) => [...items, record('c')]);
  await until(() => view.left);
  await tick(20);
  assert.equal(posts.length, 1);
  assert.deepEqual(sentIds(posts[0]), ['a', 'b', 'c', 'draf']);
});

// A click is rendered ahead of a loaded answer that is still waiting to be rendered.
for (const draft of [false, true]) {
  test(`a change rendered before the loaded ${draft ? 'draft' : 'records'} never deletes what was loaded`, async () => {
    if (draft) draftOf([record('a'), record('b'), record('draf')]);
    const loaded = draft ? ['a', 'b', 'draf'] : ['a', 'b'];
    const view = open({ leaveWhen: (shown) => shown.length === 1 });
    await tick(5);
    const { setItem } = localStorage;
    localStorage.setItem = (key, value) => {
      setItem(key, value);
      // Written while the answer is taken in, so the click lands before its render.
      if (key.startsWith('xcore.annotations.') && !view.left) {
        queueMicrotask(() => flushSync(() => view.edit((items) => [...items, record('c')])));
      }
    };
    answerLoad();
    await until(() => view.left && view.shown.length === loaded.length + 1);
    await tick(20);
    localStorage.setItem = setItem;
    assert.deepEqual(posts, [], 'half of the study is not sent');
    assert.deepEqual(view.shown.map(({ id }) => id).sort(), [...loaded, 'c'].sort());
    leave();
    await tick(5);
    assert.equal(posts.length, 1);
    assert.deepEqual(sentIds(posts[0]), [...loaded, 'c'].sort());
    assert.deepEqual(posts[0].deleted_annotation_ids ?? [], []);
  });
}

test('a change made while the answer to a save is taken in is saved too', async () => {
  const view = open();
  await until(() => answerLoad);
  answerLoad();
  await until(() => view.shown.length === 2);
  view.edit((items) => [...items, record('c')]);
  await until(() => view.shown.length === 3);
  await tick(20);
  const { removeItem } = localStorage;
  localStorage.removeItem = (key) => {
    removeItem(key);
    localStorage.removeItem = removeItem;
    // The draft is cleared when the answer is in, before the render that adopts it.
    queueMicrotask(() => flushSync(() => view.edit((items) => [...items, record('d')])));
  };
  await view.state.flushPendingSave();
  await until(() => view.shown.length === 4);
  await tick(20);
  leave();
  await tick(5);
  assert.equal(posts.length, 2);
  assert.deepEqual(sentIds(posts[1]), ['a', 'b', 'c', 'd']);
  posts.length = 0;
  await tick(20);
  leave();
  await tick(5);
  assert.deepEqual(posts, [], 'nothing is left to save');
});
