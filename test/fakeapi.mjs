// In-memory stand-in for the Hibira documents API, as a fetch function.
// The bearer token is "user:role".
let n = 0;
const b64 = (u8) => Buffer.from(u8).toString('base64');

export function fakeDocsAPI({ compactAfter = 100 } = {}) {
  const docs = new Map();
  const calls = [];
  const get = (name) => {
    if (!docs.has(name)) docs.set(name, { state: null, base: 0, updates: [], versions: [], threads: new Map() });
    return docs.get(name);
  };
  const json = (status, v) => new Response(v == null ? null : JSON.stringify(v), { status });
  async function fetch(url, init = {}) {
    const u = new URL(url);
    const m = u.pathname.match(/^\/apps\/([^/]+)\/docs\/([^/]+)(\/.*)?$/);
    const method = init.method ?? 'GET';
    calls.push(`${method} ${m?.[3] ?? ''}${u.search}`);
    if (!m) return json(404, { error: 'not found' });
    const [user, role = 'editor'] = (init.headers?.Authorization ?? '').replace('Bearer ', '').split(':');
    if (!user) return json(401, { error: 'token' });
    const d = get(decodeURIComponent(m[2]));
    const path = m[3] ?? '';
    const body = init.body;
    const seq = () => d.base + d.updates.length;
    const editor = role === 'editor';
    const summary = () => ({ name: m[2], seq: seq(), base_seq: d.base, bytes: 1 });
    if (method === 'GET' && path === '') {
      return json(200, { ...summary(), state: d.state && b64(d.state), updates: d.updates.map((data, i) => ({ seq: d.base + i + 1, data: b64(data) })), compact: d.updates.length > compactAfter });
    }
    if (method === 'POST' && path === '/updates') {
      if (!editor) return json(403, { error: 'forbidden' });
      d.updates.push(new Uint8Array(body));
      return json(200, summary());
    }
    if (method === 'POST' && path === '/compact') {
      if (!editor) return json(403, { error: 'forbidden' });
      const s = Number(u.searchParams.get('seq'));
      if (s < d.base || s > seq()) return json(409, { error: 'stale' });
      d.updates = d.updates.slice(s - d.base);
      d.base = s;
      d.state = new Uint8Array(body);
      return json(200, summary());
    }
    if (path === '/versions' && method === 'POST') {
      const v = { id: `dv_${++n}`, name: u.searchParams.get('name'), size: body.length, created_at: new Date().toISOString(), state: new Uint8Array(body) };
      d.versions.unshift(v);
      return json(201, { ...v, state: undefined });
    }
    if (path === '/versions' && method === 'GET') return json(200, { versions: d.versions.map((v) => ({ ...v, state: undefined })) });
    const vm = path.match(/^\/versions\/(.+)$/);
    if (vm) {
      const v = d.versions.find((x) => x.id === vm[1]);
      if (!v) return json(404, { error: 'not found' });
      return json(200, { ...v, state: b64(v.state) });
    }
    if (path === '/threads' && method === 'POST') {
      if (role === 'viewer') return json(403, { error: 'forbidden' });
      const inp = JSON.parse(body);
      const t = { id: `dt_${++n}`, doc: m[2], anchor: inp.anchor, quote: inp.quote, resolved: false, comments: [{ id: `dc_${++n}`, author: user, body: inp.body, created_at: new Date().toISOString() }], created_at: new Date(Date.now() + n).toISOString() };
      d.threads.set(t.id, t);
      return json(201, t);
    }
    if (path.startsWith('/threads') && method === 'GET' && path === '/threads') return json(200, { threads: [...d.threads.values()] });
    const tm = path.match(/^\/threads\/([^/]+)(\/comments)?(?:\/([^/]+))?(\/reactions)?$/);
    if (tm) {
      const t = d.threads.get(tm[1]);
      if (!t) return json(404, { error: 'not found' });
      if (method === 'GET') return json(200, t);
      if (method === 'PATCH' && !tm[2]) {
        t.resolved = JSON.parse(body).resolved;
        return json(200, t);
      }
      if (method === 'POST' && tm[2] && !tm[3]) {
        const c = { id: `dc_${++n}`, author: user, body: JSON.parse(body).body, created_at: new Date().toISOString() };
        t.comments.push(c);
        t.resolved = false;
        return json(201, { thread: t, comment: c });
      }
      if (method === 'DELETE' && tm[3]) {
        t.comments = t.comments.filter((c) => c.id !== tm[3]);
        if (!t.comments.length) d.threads.delete(t.id);
        return new Response(null, { status: 204 });
      }
      if (method === 'POST' && tm[4]) {
        const { emoji, add } = JSON.parse(body);
        const c = t.comments.find((x) => x.id === tm[3]);
        c.reactions ??= {};
        c.reactions[emoji] = add ? [user] : [];
        return json(200, t);
      }
    }
    return json(404, { error: 'not found' });
  }
  return { fetch, docs, calls };
}
