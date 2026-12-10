import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as Y from 'yjs';
import { HibiraComments, anchorFor, resolveAnchor, mention, plainText } from '../comments.js';
import { fakeDocsAPI } from './fakeapi.mjs';

const opts = (api, token) => ({ appId: 'app1', doc: 'private-doc-1', token, host: 'http://api.test', fetch: api.fetch });

test('threads: create, reply, resolve, react, delete', async () => {
  const api = fakeDocsAPI();
  const c = new HibiraComments(opts(api, 'ann:commenter'));
  const changes = [];
  c.on('change', (l) => changes.push(l.length));
  const t = await c.create({ body: `Can ${mention('Bob', 'bob')} check?`, quote: 'launch' });
  assert.equal(plainText(t.comments[0].body), 'Can @Bob check?');
  await c.reply(t.id, 'Done');
  assert.equal(c.threads.get(t.id).comments.length, 2);
  assert.equal((await c.resolve(t.id)).resolved, true);
  const r = await c.react(t.id, t.comments[0].id, '👍');
  assert.deepEqual(r.comments[0].reactions['👍'], ['ann']);
  const other = new HibiraComments(opts(api, 'bob:viewer'));
  assert.equal((await other.load()).length, 1);
  for (const cm of [...c.threads.get(t.id).comments]) await c.remove(t.id, cm.id);
  assert.equal(c.threads.size, 0);
  assert.ok(changes.length >= 5);
});

test('live events, stale threads are fetched', async () => {
  const api = fakeDocsAPI();
  const writer = new HibiraComments(opts(api, 'ann:editor'));
  const t = await writer.create({ body: 'hi' });
  const handlers = new Map();
  const channel = { name: 'private-doc-1', subscribed: true, bind: (e, f) => handlers.set(e, f), unbind: (e) => handlers.delete(e), trigger: () => true };
  const reader = new HibiraComments({ ...opts(api, 'bob:viewer'), channel });
  handlers.get('docs.thread')(t);
  assert.equal(reader.threads.size, 1);
  await writer.reply(t.id, 'more');
  handlers.get('docs.thread')({ id: t.id, stale: true });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(reader.threads.get(t.id).comments.length, 2);
  handlers.get('docs.thread_deleted')({ id: t.id });
  assert.equal(reader.threads.size, 0);
  reader.destroy();
  assert.equal(handlers.size, 0);
});

test('anchors follow edits and vanish with their text', () => {
  const doc = new Y.Doc();
  const text = doc.getText('t');
  text.insert(0, 'The launch is in March.');
  const a = anchorFor(text, 4, 6);
  text.insert(0, 'Note: ');
  const at = resolveAnchor(doc, a);
  assert.equal(text.toString().slice(at.index, at.index + at.length), 'launch');
  text.delete(at.index - 1, at.length + 2);
  const gone = resolveAnchor(doc, a);
  assert.ok(gone === null || gone.length === 0);
});
