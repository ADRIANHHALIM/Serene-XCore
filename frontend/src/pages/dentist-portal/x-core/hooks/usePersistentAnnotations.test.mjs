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

// Lost connections are part of these tests; what the hook says about them is not a finding.
const { warn } = console;
console.warn = (...args) => { if (!/^\[X-Core\] Annotation (save|load) failed/.test(args[0])) warn(...args); };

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
    const [scope, setScope] = useState({});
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
      scope,
    });
    const shown = older ? annotations : records;
    Object.assign(view, { state, shown, show: (key) => setScope({ source_instance_key: key }), edit: older ? setAnnotations : setRecords });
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
    assert.deepEqual(sentIds(posts[0]), ['c']);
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
    assert.deepEqual(sentIds(posts[0]), ['draf']);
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
  assert.deepEqual(sentIds(posts[0]), ['c', 'draf']);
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
    assert.deepEqual(sentIds(posts[0]), draft ? ['c', 'draf'] : ['c']);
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
  assert.deepEqual(sentIds(posts[1]), ['d']);
  posts.length = 0;
  await tick(20);
  leave();
  await tick(5);
  assert.deepEqual(posts, [], 'nothing is left to save');
});

// Below, the server keeps what it is sent, as the real one does: a save writes the whole list
// again and gives every row a new time.
const DAY = 86400000;
const online = ({ lose = () => false, silent = () => false } = {}) => {
  let clock = Date.now() - DAY;
  const stamp = () => { clock += 1000; return new Date(clock).toISOString(); };
  const rows = new Map(server.map((row) => [row.id, { ...row, updated_at: stamp() }]));
  const save = ({ annotations = [], deleted_annotation_ids: gone = [], source_instance_key: key = null }) => {
    gone.forEach((id) => rows.delete(id));
    annotations.forEach((row) => rows.set(row.id, { ...structuredClone(row), source_instance_key: row.source_instance_key || key, updated_at: stamp() }));
  };
  const state = { rows, save, down: false, answers: null, now: () => { clock = Date.now(); }, ids: () => [...rows.keys()].sort() };
  globalThis.fetch = async (url, options = {}) => {
    let key = new URL(url, 'http://x').searchParams.get('source_instance_key');
    if (state.down) throw new TypeError('Failed to fetch');
    if (options.method === 'POST') {
      const body = JSON.parse(options.body);
      key = body.source_instance_key;
      posts.push(body);
      if (lose(posts.length)) throw new TypeError('Failed to fetch');
      save(body);
      if (silent(posts.length)) return new Promise(() => {});
      await state.answers;
    }
    return respond([...rows.values()].filter((row) => !key || row.source_instance_key === key).map((row) => structuredClone(row)));
  };
  return state;
};
const shownIds = (view) => view.shown.map(({ id }) => id).sort();
const ready = async (view, count) => { await until(() => view.state?.hydrated && (count === undefined || view.shown.length === count)); await tick(20); };
const draftLeft = () => JSON.parse(localStorage.getItem(DRAFT_KEY));
const move = (id, x) => (items) => items.map((item) => (item.id === id ? { ...item, coordinates: { points: [[x, 0, 0]] } } : item));
const placeOf = (row) => row.coordinates.points[0][0];
/** Closes the page: nothing that is still on its way comes back to it. */
const closePage = async () => {
  leave();
  await tick(10);
  const kept = new Map(store);
  const { fetch } = globalThis;
  globalThis.fetch = () => new Promise(() => {});
  root.unmount();
  await tick(10);
  globalThis.fetch = fetch;
  store.clear();
  kept.forEach((value, key) => store.set(key, value));
  posts.length = 0;
};

for (const older of [false, true]) {
  const name = older ? 'older viewer' : 'workspace';

  test(`${name}: a colleague's record outlives a draft whose save had arrived`, async () => {
    const api = online({ silent: () => true });
    let view = open({ older });
    await ready(view, 2);
    view.edit((items) => [...items, record('c')]);
    await until(() => view.shown.length === 3);
    await closePage();
    assert.ok(draftLeft(), 'the draft stays behind');
    assert.deepEqual(api.ids(), ['a', 'b', 'c']);
    api.save({ annotations: [record('rekan')] });
    view = open({ older });
    await ready(view, 4);
    assert.deepEqual(shownIds(view), ['a', 'b', 'c', 'rekan']);
    leave();
    await tick(20);
    assert.deepEqual(posts, [], 'there was nothing left to send');
    assert.equal(draftLeft(), null);
    assert.deepEqual(api.ids(), ['a', 'b', 'c', 'rekan']);
  });

  test(`${name}: a draft that never arrived comes back and is sent, next to what a colleague did`, async () => {
    const api = online({ lose: (n) => n === 1 });
    let view = open({ older });
    await ready(view, 2);
    view.edit((items) => [...move('a', 5)(items), record('c')]);
    await until(() => view.shown.length === 3);
    await closePage();
    api.save({ annotations: [{ ...api.rows.get('a') }, move('b', 9)([api.rows.get('b')])[0], record('rekan')] });
    posts.push('lost before');
    view = open({ older });
    await ready(view, 4);
    leave();
    await tick(20);
    assert.deepEqual(api.ids(), ['a', 'b', 'c', 'rekan']);
    assert.equal(placeOf(api.rows.get('a')), 5, 'the change of the user is sent');
    assert.equal(placeOf(api.rows.get('b')), 9, 'the change of the colleague stays');
  });

  test(`${name}: what was deleted before closing stays deleted, sent or not`, async () => {
    for (const lost of [true, false]) {
      const api = online({ lose: (n) => lost && n === 1, silent: () => !lost });
      let view = open({ older });
      await ready(view, 2);
      view.edit((items) => items.filter(({ id }) => id !== 'a'));
      await until(() => view.shown.length === 1);
      await closePage();
      assert.deepEqual(api.ids(), lost ? ['a', 'b'] : ['b']);
      api.save({ annotations: [record('rekan')] });
      posts.push('lost before');
      view = open({ older });
      await ready(view, 2);
      assert.deepEqual(shownIds(view), ['b', 'rekan']);
      leave();
      await tick(20);
      assert.deepEqual(api.ids(), ['b', 'rekan']);
      root.unmount();
      await tick(10);
      store.clear();
      posts.length = 0;
    }
  });

  test(`${name}: deleting everything there was is restored as that`, async () => {
    const api = online({ lose: (n) => n === 1 });
    let view = open({ older });
    await ready(view, 2);
    view.edit(() => []);
    await until(() => view.shown.length === 0);
    await closePage();
    posts.push('lost before');
    view = open({ older });
    await ready(view, 0);
    leave();
    await tick(20);
    assert.deepEqual(api.ids(), []);
  });

  test(`${name}: what a colleague changed or deleted since is not undone by an older draft`, async () => {
    const api = online({ lose: (n) => n === 1 });
    let view = open({ older });
    await ready(view, 2);
    view.edit((items) => [...move('a', 5)(move('b', 5)(items)), record('c')]);
    await until(() => view.shown.length === 3);
    await closePage();
    api.save({ annotations: [move('a', 7)([api.rows.get('a')])[0]], deleted_annotation_ids: ['b'] });
    posts.push('lost before');
    view = open({ older });
    await ready(view, 2);
    leave();
    await tick(20);
    assert.deepEqual(api.ids(), ['a', 'c']);
    assert.equal(placeOf(api.rows.get('a')), 7);
  });

  test(`${name}: a second change made while the first is on its way survives closing`, async () => {
    const api = online({ silent: (n) => n === 1 });
    let view = open({ older });
    await ready(view, 2);
    view.edit((items) => [...move('a', 5)(items), record('c')]);
    await until(() => view.shown.length === 3);
    view.state.flushPendingSave().catch(() => {});
    await until(() => posts.length === 1);
    view.edit((items) => move('a', 6)(items).filter(({ id }) => id !== 'c'));
    await until(() => view.shown.length === 2);
    await closePage();
    assert.equal(placeOf(api.rows.get('a')), 5);
    posts.push('answered before');
    view = open({ older });
    await ready(view, 2);
    leave();
    await tick(20);
    assert.equal(placeOf(api.rows.get('a')), 6);
    assert.deepEqual(api.ids(), ['a', 'b']);
  });

  test(`${name}: a record a colleague adds while the study is open is not deleted by the saves here`, async () => {
    const api = online();
    const view = open({ older });
    await ready(view, 2);
    api.save({ annotations: [record('rekan')] });
    for (const id of ['c', 'd']) {
      view.edit((items) => [...items, record(id)]);
      await until(() => view.shown.some((item) => item.id === id));
      await view.state.flushPendingSave();
      await tick(20);
    }
    assert.deepEqual(api.ids(), ['a', 'b', 'c', 'd', 'rekan']);
  });

  test(`${name}: a draft shown while the server cannot be reached is compared before it is saved`, async () => {
    const api = online({ lose: (n) => n === 1 });
    let view = open({ older });
    await ready(view, 2);
    view.edit(move('a', 5));
    await until(() => placeOf(view.shown.find(({ id }) => id === 'a')) === 5);
    await closePage();
    api.save({ annotations: [move('b', 9)([api.rows.get('b')])[0], record('rekan')] });
    posts.push('lost before');
    api.down = true;
    view = open({ older });
    await ready(view, 2);
    view.edit((items) => [...items, record('c')]);
    await until(() => view.shown.length === 3);
    await assert.rejects(view.state.flushPendingSave());
    api.down = false;
    await view.state.flushPendingSave();
    await until(() => view.shown.length === 4);
    await tick(700);
    assert.deepEqual(api.ids(), ['a', 'b', 'c', 'rekan']);
    assert.deepEqual([placeOf(api.rows.get('a')), placeOf(api.rows.get('b'))], [5, 9]);
    assert.deepEqual(shownIds(view), ['a', 'b', 'c', 'rekan']);
  });

  test(`${name}: a save touches only what was changed here`, async () => {
    server = [record('a'), record('b'), record('z')];
    const api = online();
    const view = open({ older });
    await ready(view, 3);
    api.save({ annotations: [move('a', 7)([api.rows.get('a')])[0], record('rekan')], deleted_annotation_ids: ['z'] });
    view.edit(move('b', 5));
    await tick(20);
    await view.state.flushPendingSave();
    await tick(20);
    assert.deepEqual(sentIds(posts[0]), ['b']);
    assert.deepEqual(posts[0].deleted_annotation_ids, []);
    view.edit((items) => [...items.filter(({ id }) => id !== 'b'), record('c')]);
    await tick(20);
    await view.state.flushPendingSave();
    assert.deepEqual(sentIds(posts[1]), ['c']);
    assert.deepEqual(posts[1].deleted_annotation_ids, ['b']);
    assert.deepEqual(api.ids(), ['a', 'c', 'rekan'], 'what was deleted elsewhere does not come back');
    assert.equal(placeOf(api.rows.get('a')), 7, 'what was changed elsewhere stays');
  });

  test(`${name}: nothing is sent when nothing was changed by hand`, async () => {
    server = [record('a'), { ...record('m'), type: 'measurement', review_status: 'approved' }];
    online();
    const view = open({ older });
    await ready(view, older ? 1 : 2);
    await view.state.flushPendingSave();
    // Names with a number, the size of the window and values that follow from the points.
    view.edit((items) => items.map((item) => ({ ...item, metadata: { ...item.metadata, summary: 'Garis 2', source_width: 640, distance_mm: 1.001 }, ...(item.type === 'measurement' ? { review_status: 'draft' } : {}) })));
    await tick(700);
    leave();
    await tick(20);
    assert.deepEqual(posts, []);
    assert.equal(draftLeft(), null);
    assert.equal(view.state.waiting, false);
  });

  test(`${name}: a save that failed is made up for in full by the next one`, async () => {
    const api = online({ lose: (n) => n === 1 });
    const view = open({ older });
    await ready(view, 2);
    view.edit((items) => [...move('a', 5)(items.filter(({ id }) => id !== 'b')), record('c')]);
    await tick(20);
    await assert.rejects(view.state.flushPendingSave());
    view.edit((items) => [...items, record('d')]);
    await tick(20);
    await view.state.flushPendingSave();
    assert.deepEqual(sentIds(posts[1]), ['a', 'c', 'd']);
    assert.deepEqual(posts[1].deleted_annotation_ids, ['b']);
    assert.deepEqual(api.ids(), ['a', 'c', 'd']);
    assert.equal(placeOf(api.rows.get('a')), 5);
  });

  test(`${name}: what is undone after a save of unknown outcome is undone on the server too`, async () => {
    const api = online();
    const view = open({ older });
    await ready(view, 2);
    const { fetch } = globalThis;
    // The save arrives, the connection breaks before the answer.
    globalThis.fetch = async (url, options = {}) => { const answer = await fetch(url, options); if (options.method === 'POST' && posts.length === 1) throw new TypeError('Failed to fetch'); return answer; };
    const before = view.shown;
    view.edit((items) => [...move('a', 5)(items.filter(({ id }) => id !== 'b')), record('c')]);
    await tick(20);
    await assert.rejects(view.state.flushPendingSave());
    assert.deepEqual(api.ids(), ['a', 'c']);
    view.edit(() => before);
    await tick(20);
    await view.state.flushPendingSave();
    assert.deepEqual(api.ids(), ['a', 'b']);
    assert.equal(placeOf(api.rows.get('a')), 0);
  });

  test(`${name}: changes made while a save is on its way are sent after it, and only those`, async () => {
    const api = online();
    const view = open({ older });
    await ready(view, 2);
    let answer;
    api.answers = new Promise((resolve) => { answer = resolve; });
    view.edit(move('a', 5));
    await tick(20);
    view.state.flushPendingSave();
    await until(() => posts.length === 1);
    view.edit((items) => [...move('b', 6)(items), record('c')]);
    await tick(20);
    const second = view.state.flushPendingSave();
    api.save({ annotations: [move('a', 9)([record('a')])[0]] });
    answer();
    await second;
    assert.deepEqual(posts.map(sentIds), [['a'], ['b', 'c']]);
    assert.deepEqual(['a', 'b'].map((id) => placeOf(api.rows.get(id))), [9, 6]);
  });

  test(`${name}: a draft sends what was changed here and leaves the rest`, async () => {
    const api = online({ lose: (n) => n === 1 });
    let view = open({ older });
    await ready(view, 2);
    view.edit(move('a', 5));
    await tick(20);
    await closePage();
    posts.push('lost before');
    view = open({ older });
    await ready(view, 2);
    leave();
    await tick(20);
    assert.deepEqual(sentIds(posts[1]), ['a']);
    assert.equal(placeOf(api.rows.get('a')), 5);
  });

  test(`${name}: an answer that comes after another image was opened leaves that image alone`, async () => {
    server = [{ ...record('a'), source_instance_key: 'satu' }, { ...record('b'), source_instance_key: 'dua' }];
    const api = online();
    const view = open({ older });
    await ready(view, 2);
    view.show('satu');
    await until(() => view.shown.length === 1 && view.shown[0].id === 'a');
    await tick(20);
    let answer;
    api.answers = new Promise((resolve) => { answer = resolve; });
    view.edit(move('a', 5));
    await tick(20);
    view.state.flushPendingSave().catch(() => {});
    await until(() => posts.length === 1);
    // This one is only in the draft when the image changes.
    view.edit(move('a', 6));
    await tick(20);
    view.show('dua');
    await until(() => view.shown.length === 1 && view.shown[0].id === 'b');
    answer();
    await tick(20);
    view.edit(move('b', 3));
    await tick(20);
    await view.state.flushPendingSave();
    assert.deepEqual(api.ids(), ['a', 'b']);
    assert.deepEqual(posts.at(-1).deleted_annotation_ids, []);
    view.show('satu');
    await until(() => view.shown.length === 1 && view.shown[0].id === 'a' && view.state.hydrated);
    await tick(20);
    leave();
    await tick(20);
    assert.equal(placeOf(api.rows.get('a')), 6);
    assert.equal(placeOf(api.rows.get('b')), 3);
  });

  test(`${name}: a draft of an earlier version of the app`, async () => {
    const api = online();
    const old = (updatedAt, annotations, deletedAnnotationIds = []) => localStorage.setItem(DRAFT_KEY, JSON.stringify({ version: 1, updatedAt, annotations, deletedAnnotationIds }));
    // Its list of deletions may name records of others, so nothing is deleted for it.
    old(new Date().toISOString(), [move('a', 5)([record('a')])[0], record('c')], ['b']);
    let view = open({ older });
    await ready(view, 3);
    leave();
    await tick(20);
    assert.deepEqual(api.ids(), ['a', 'b', 'c']);
    assert.equal(placeOf(api.rows.get('a')), 5, 'nobody saved after the draft: it is newer');
    root.unmount();
    await tick(10);
    // Somebody saved after this one was made.
    api.now();
    api.save({ annotations: [move('a', 7)([record('a')])[0], record('rekan')] });
    old(new Date(Date.now() - 3600000).toISOString(), [move('a', 6)([record('a')])[0], record('b'), record('c')], ['rekan']);
    view = open({ older });
    await ready(view, 4);
    leave();
    await tick(20);
    assert.deepEqual(api.ids(), ['a', 'b', 'c', 'rekan']);
    assert.equal(placeOf(api.rows.get('a')), 7);
  });
}

test('what a viewer cannot show is not deleted by it, now or from its draft', async () => {
  // The older viewer of this test has no place for measurements.
  server = [record('a'), { ...record('m'), type: 'measurement' }];
  const api = online({ lose: (n) => n === 1 });
  let view = open({ older: true });
  await ready(view, 1);
  view.edit((items) => [...items, record('c')]);
  await tick(20);
  await closePage();
  posts.push('lost before');
  view = open({ older: true });
  await ready(view, 2);
  view.edit((items) => items.filter(({ id }) => id !== 'a'));
  await tick(20);
  await view.state.flushPendingSave();
  assert.deepEqual(posts.at(-1).deleted_annotation_ids, ['a']);
  assert.deepEqual(api.ids(), ['c', 'm']);
});

test('changes and deletions of a draft shown without the server are all sent later', async () => {
  const api = online({ lose: (n) => n === 1 });
  let view = open();
  await ready(view, 2);
  view.edit((items) => [...items.filter(({ id }) => id !== 'b'), record('c')]);
  await tick(20);
  await closePage();
  posts.push('lost before');
  api.save({ annotations: [move('a', 7)([api.rows.get('a')])[0]] });
  api.down = true;
  view = open();
  await ready(view, 2);
  view.edit((items) => [...items, record('d')]);
  await tick(20);
  await assert.rejects(view.state.flushPendingSave());
  await closePage();
  posts.push('lost before');
  api.down = false;
  view = open();
  await ready(view, 3);
  leave();
  await tick(20);
  assert.deepEqual(sentIds(posts[1]), ['c', 'd']);
  assert.deepEqual(posts[1].deleted_annotation_ids, ['b']);
  assert.deepEqual(api.ids(), ['a', 'c', 'd']);
  assert.equal(placeOf(api.rows.get('a')), 7);
});
