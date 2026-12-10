// The Hibira documents API (https://hibira.io/guides/collab-docs) as the
// browser calls it: a user token from your server whose docs claim names
// the document, and whose role (editor, commenter or viewer) says what it
// may do.

export const DEFAULT_HOST = 'api.hibira.io';

export class HibiraDocsError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'HibiraDocsError';
    this.status = status;
  }
}

/**
 * @param {{appId: string, doc: string, token: string | (() => string | Promise<string>), host?: string, fetch?: typeof fetch}} o
 */
export function docsClient(o) {
  if (!o.appId) throw new Error('y-hibira: appId is required');
  if (!o.token) throw new Error('y-hibira: token is required (a user token from your server with a docs claim)');
  let host = o.host ?? DEFAULT_HOST;
  while (host.endsWith('/')) host = host.slice(0, -1);
  const origin = /^https?:\/\//.test(host) ? host : `https://${host}`;
  const base = `${origin}/apps/${encodeURIComponent(o.appId)}/docs/${encodeURIComponent(o.doc)}`;
  const f = o.fetch ?? globalThis.fetch.bind(globalThis);
  let cached = typeof o.token === 'string' ? o.token : null;
  const token = async (fresh) => {
    if (typeof o.token === 'string') return o.token;
    if (!cached || fresh) cached = await o.token();
    return cached;
  };

  /**
   * @param {string} method
   * @param {string} path
   * @param {{json?: unknown, binary?: Uint8Array, keepalive?: boolean}} [body]
   */
  async function call(method, path, body = {}) {
    for (let attempt = 0; ; attempt++) {
      const headers = { Authorization: `Bearer ${await token(attempt > 0)}` };
      let payload;
      if (body.binary) {
        headers['Content-Type'] = 'application/octet-stream';
        payload = body.binary;
      } else if (body.json !== undefined) {
        headers['Content-Type'] = 'application/json';
        payload = JSON.stringify(body.json);
      }
      const res = await f(base + path, { method, headers, body: payload, keepalive: body.keepalive });
      // An expired token: ask your server for a new one once.
      if (res.status === 401 && attempt === 0 && typeof o.token === 'function') continue;
      if (res.status === 204) return null;
      const text = await res.text();
      let data = null;
      try {
        data = text ? JSON.parse(text) : null;
      } catch {
        data = null;
      }
      if (!res.ok) throw new HibiraDocsError(res.status, data?.error ?? (text || res.statusText));
      return data;
    }
  }
  return { call, base };
}

/** Bytes from the API's base64 JSON fields ([]byte in Go). */
export function bytes(b64) {
  if (!b64) return new Uint8Array(0);
  if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(b64, 'base64'));
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
