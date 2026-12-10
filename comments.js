// Comment threads on a Hibira document (https://hibira.io/guides/collab-docs):
// threads anchored to a range of the text, replies, reactions, resolve and
// @mentions that reach people through your notification workflows or
// their inbox. Changes arrive live on the document's channel as
// docs.thread and docs.thread_deleted events.

import * as Y from 'yjs';
import { ObservableV2 } from 'lib0/observable';
import { bytes, docsClient } from './http.js';

export const THREAD_EVENT = 'docs.thread';
export const THREAD_DELETED_EVENT = 'docs.thread_deleted';

const enc = (u8) => {
  if (typeof Buffer !== 'undefined') return Buffer.from(u8).toString('base64');
  let s = '';
  for (const b of u8) s += String.fromCharCode(b);
  return btoa(s);
};

/** A mention token for a comment body: mention('Ann', 'ann') is "@[Ann](user:ann)". */
export function mention(name, userId) {
  return `@[${String(name).replace(/[[\]]/g, '')}](user:${userId})`;
}

/** A comment body as plain text, mentions shown as @name. */
export function plainText(body) {
  // A scan, not a regular expression: bodies come from other users.
  const s = String(body);
  let out = '';
  let i = 0;
  while (i < s.length) {
    const at = s.indexOf('@[', i);
    if (at < 0) break;
    const close = s.indexOf('](user:', at + 2);
    const end = close < 0 ? -1 : s.indexOf(')', close + 7);
    const name = close < 0 ? '' : s.slice(at + 2, close);
    if (end < 0 || !name || name.includes(']') || name.includes('[') || end === close + 7) {
      out += s.slice(i, at + 2);
      i = at + 2;
      continue;
    }
    out += s.slice(i, at) + '@' + name;
    i = end + 1;
  }
  return out + s.slice(i);
}

/**
 * An anchor for a range of a Y.Text (or Y.XmlFragment) that follows the
 * text as people edit around it.
 * @param {Y.AbstractType<any>} type
 * @param {number} index
 * @param {number} length
 */
export function anchorFor(type, index, length) {
  return {
    start: enc(Y.encodeRelativePosition(Y.createRelativePositionFromTypeIndex(type, index))),
    end: enc(Y.encodeRelativePosition(Y.createRelativePositionFromTypeIndex(type, index + length, -1))),
  };
}

/** An anchor from two Y.RelativePositions (for example from y-prosemirror). */
export function encodeAnchor(start, end) {
  return { start: enc(Y.encodeRelativePosition(start)), end: enc(Y.encodeRelativePosition(end)) };
}

/** An anchor's two Y.RelativePositions, for y-prosemirror's relativePositionToAbsolutePosition. */
export function decodeAnchor(anchor) {
  return { start: Y.decodeRelativePosition(bytes(anchor.start)), end: Y.decodeRelativePosition(bytes(anchor.end)) };
}

/**
 * Where an anchor is now: {type, index, length}, or null when the text it
 * pointed at was deleted.
 * @param {Y.Doc} doc
 * @param {{start: string, end: string}} anchor
 */
export function resolveAnchor(doc, anchor) {
  if (!anchor?.start || !anchor?.end) return null;
  const start = Y.createAbsolutePositionFromRelativePosition(Y.decodeRelativePosition(bytes(anchor.start)), doc);
  const end = Y.createAbsolutePositionFromRelativePosition(Y.decodeRelativePosition(bytes(anchor.end)), doc);
  if (!start || !end || start.type !== end.type || end.index < start.index) return null;
  return { type: start.type, index: start.index, length: end.index - start.index };
}

export class HibiraComments extends ObservableV2 {
  /**
   * @param {import('./index.js').HibiraCommentsOptions} options
   */
  constructor(options) {
    super();
    this.doc = options.doc;
    this._api = docsClient(options);
    /** @type {Map<string, import('./index.js').CommentThread>} */
    this.threads = new Map();
    this._channel = null;
    this._onThread = (data) => void this._applyEvent(data);
    this._onDeleted = (data) => {
      if (data?.id && this.threads.delete(data.id)) this._changed();
    };
    if (options.channel) this.listen(options.channel);
  }

  /** Follow live changes on the document's pusher-js channel (subscribed already). */
  listen(channel) {
    this.stop();
    this._channel = channel;
    channel.bind(THREAD_EVENT, this._onThread);
    channel.bind(THREAD_DELETED_EVENT, this._onDeleted);
  }

  stop() {
    this._channel?.unbind(THREAD_EVENT, this._onThread);
    this._channel?.unbind(THREAD_DELETED_EVENT, this._onDeleted);
    this._channel = null;
  }

  async _applyEvent(t) {
    if (!t?.id) return;
    if (t.stale) {
      try {
        t = await this._api.call('GET', `/threads/${encodeURIComponent(t.id)}`);
      } catch (err) {
        if (err.status === 404) this._onDeleted({ id: t.id });
        else this.emit('error', [err]);
        return;
      }
    }
    this._put(t);
  }

  _put(t) {
    this.threads.set(t.id, t);
    this._changed();
    return t;
  }

  _changed() {
    this.emit('change', [this.list()]);
  }

  /** The threads loaded so far, oldest first. */
  list() {
    return [...this.threads.values()].sort((a, b) => (a.created_at < b.created_at ? -1 : 1));
  }

  /** Load threads: open ones (default), resolved ones or all. */
  async load(which = 'all') {
    const q = which === 'all' ? 'all' : which === 'resolved' ? 'true' : 'false';
    const { threads } = await this._api.call('GET', `/threads?resolved=${q}`);
    for (const t of threads) this.threads.set(t.id, t);
    this._changed();
    return threads;
  }

  /** Start a thread: { body, anchor (anchorFor), quote (the text it is about), metadata? (server only) }. */
  async create({ body, anchor, quote }) {
    return this._put(await this._api.call('POST', '/threads', { json: { body, anchor, quote } }));
  }

  async reply(threadId, body) {
    const { thread } = await this._api.call('POST', `/threads/${encodeURIComponent(threadId)}/comments`, { json: { body } });
    return this._put(thread);
  }

  async resolve(threadId, resolved = true) {
    return this._put(await this._api.call('PATCH', `/threads/${encodeURIComponent(threadId)}`, { json: { resolved } }));
  }

  /** Change your own comment. */
  async edit(threadId, commentId, body) {
    return this._put(await this._api.call('PATCH', `/threads/${encodeURIComponent(threadId)}/comments/${encodeURIComponent(commentId)}`, { json: { body } }));
  }

  /** Delete your own comment (the thread goes with its last comment). */
  async remove(threadId, commentId) {
    await this._api.call('DELETE', `/threads/${encodeURIComponent(threadId)}/comments/${encodeURIComponent(commentId)}`);
    try {
      this._put(await this._api.call('GET', `/threads/${encodeURIComponent(threadId)}`));
    } catch (err) {
      if (err.status !== 404) throw err;
      this._onDeleted({ id: threadId });
    }
  }

  /** Add (or with add false, take back) your emoji reaction. */
  async react(threadId, commentId, emoji, add = true) {
    return this._put(
      await this._api.call('POST', `/threads/${encodeURIComponent(threadId)}/comments/${encodeURIComponent(commentId)}/reactions`, { json: { emoji, add } }),
    );
  }

  destroy() {
    this.stop();
    super.destroy();
  }
}
