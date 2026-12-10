import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as Y from 'yjs';
import { HibiraProvider, HibiraPersistence } from '../index.js';
import { Bus, FakePusher, sleep, until } from './fake.mjs';
import { fakeDocsAPI } from './fakeapi.mjs';

const CH = 'private-doc-1';
const fast = { answerDelay: 20, syncTimeout: 150 };

function editor(bus, api, user = 'ann', role = 'editor', extra = {}) {
  const doc = new Y.Doc();
  const provider = new HibiraProvider(new FakePusher(bus, { userId: user }), CH, doc, {
    ...fast,
    persist: { appId: 'app1', token: `${user}:${role}`, host: 'http://api.test', fetch: api.fetch, saveDelay: 20, ...extra },
  });
  return { doc, provider, text: doc.getText('t') };
}

test('saves edits and loads them when nobody else is online', async () => {
  const api = fakeDocsAPI();
  const bus = new Bus();
  const a = editor(bus, api);
  await a.provider.persistence.whenLoaded;
  a.text.insert(0, 'hello');
  a.text.insert(5, ' world');
  await until(() => !a.provider.persistence.unsaved && api.docs.get(CH)?.updates.length === 1);
  a.provider.destroy();

  const b = editor(new Bus(), api, 'bob');
  await b.provider.persistence.whenLoaded;
  assert.equal(b.text.toString(), 'hello world');
  b.provider.destroy();
});

test('loaded state is not sent to peers, and edits are saved once', async () => {
  const api = fakeDocsAPI();
  const seed = new Y.Doc();
  seed.getText('t').insert(0, 'stored');
  api.docs.set(CH, { state: Y.encodeStateAsUpdate(seed), base: 0, updates: [], versions: [], threads: new Map() });
  const bus = new Bus();
  const a = editor(bus, api);
  const b = editor(bus, api, 'bob');
  await Promise.all([a.provider.persistence.whenLoaded, b.provider.persistence.whenLoaded]);
  await until(() => a.provider.synced && b.provider.synced);
  assert.equal(a.text.toString(), 'stored');
  a.text.insert(6, '!');
  await until(() => b.text.toString() === 'stored!');
  await sleep(100);
  assert.equal(api.docs.get(CH).updates.length, 1, 'only the author saves');
  a.provider.destroy();
  b.provider.destroy();
});

test('viewers load but never save', async () => {
  const api = fakeDocsAPI();
  const v = editor(new Bus(), api, 'vic', 'viewer');
  await v.provider.persistence.whenLoaded;
  v.text.insert(0, 'x');
  await until(() => v.provider.persistence.readOnly);
  assert.equal(api.docs.get(CH).updates.length, 0);
  v.provider.destroy();
});

test('compacts when the server asks', async () => {
  const api = fakeDocsAPI({ compactAfter: 3 });
  const a = editor(new Bus(), api, 'ann', 'editor', { compactAfter: 3 });
  await a.provider.persistence.whenLoaded;
  for (const ch of 'abcd') {
    a.text.insert(a.text.length, ch);
    await a.provider.persistence.flush();
  }
  await until(() => api.docs.get(CH).state != null);
  const b = editor(new Bus(), api, 'bob');
  await b.provider.persistence.whenLoaded;
  assert.equal(b.text.toString(), 'abcd');
  a.provider.destroy();
  b.provider.destroy();
});

test('versions', async () => {
  const api = fakeDocsAPI();
  const doc = new Y.Doc();
  const p = new HibiraPersistence(doc, { appId: 'app1', doc: CH, token: () => 'ann:editor', host: 'http://api.test', fetch: api.fetch });
  await p.whenLoaded;
  doc.getText('t').insert(0, 'v1');
  const v = await p.saveVersion('First draft');
  doc.getText('t').insert(2, ' and more');
  const list = await p.versions();
  assert.equal(list[0].name, 'First draft');
  const old = await p.versionDoc(v.id);
  assert.equal(old.getText('t').toString(), 'v1');
  p.destroy();
});
