// Saved documents on Hibira (https://hibira.io/guides/collab-docs): load the
// document before the peers answer, save what this tab types (each editor
// saves its own edits), fold the saved updates into one state now and
// then, and keep named versions.

import * as Y from 'yjs';
import { ObservableV2 } from 'lib0/observable';
import { bytes, docsClient } from './http.js';

const DEFAULTS = { saveDelay: 1000, compactAfter: 100 };

export class HibiraPersistence extends ObservableV2 {
  /**
   * @param {Y.Doc} doc
   * @param {import('./index.js').HibiraPersistOptions & {doc: string, remote?: unknown}} options
   *   doc is the document's name (its channel); updates with origin remote
   *   (the provider) came from peers, who save them themselves.
   */
  constructor(doc, options) {
    super();
    this.doc = doc;
    this.name = options.doc;
    this.loaded = false;
    this.saving = false;
    this.unsaved = false;
    /** The last update the server stored. */
    this.seq = 0;
    this.readOnly = false;
    this._o = { ...DEFAULTS, ...options };
    this._api = docsClient({ ...options, doc: options.doc });
    this._pending = null;
    this._timer = null;
    this._chain = Promise.resolve();
    this._loadedVector = null;
    this._destroyed = false;
    this._onUpdate = (update, origin) => {
      if (origin === this || (origin != null && origin === this._o.remote)) return;
      this._pending = this._pending ? Y.mergeUpdates([this._pending, update]) : update;
      this._setUnsaved(true);
      if (this.loaded) this._schedule();
    };
    this._onUnload = () => this.flush(true);
    doc.on('update', this._onUpdate);
    if (typeof window !== 'undefined' && window.addEventListener) window.addEventListener('pagehide', this._onUnload);
    this.whenLoaded = this._load();
  }

  async _load() {
    try {
      const d = await this._api.call('GET', '');
      Y.transact(this.doc, () => {
        if (d.state) Y.applyUpdate(this.doc, bytes(d.state), this);
        for (const u of d.updates ?? []) Y.applyUpdate(this.doc, bytes(u.data), this);
      }, this);
      this.seq = d.seq ?? 0;
      this._afterSave(d, d.compact);
    } catch (err) {
      if (err.status !== 404) {
        this.emit('error', [err]);
        throw err;
      }
    }
    this._loadedVector = Y.encodeStateVector(this.doc);
    this.loaded = true;
    this.emit('loaded', [this]);
    if (this._pending) this._schedule(0);
    return this;
  }

  /**
   * Peers caught this tab up (the provider's synced event): save what they
   * had that storage lacked, for when their own save did not make it.
   */
  catchUp() {
    if (!this.loaded || !this._loadedVector || this.readOnly) return;
    const missing = Y.encodeStateAsUpdate(this.doc, this._loadedVector);
    this._loadedVector = null;
    if (missing.length > 2) {
      this._pending = this._pending ? Y.mergeUpdates([this._pending, missing]) : missing;
      this._schedule();
    }
  }

  _setUnsaved(v) {
    if (this.unsaved === v) return;
    this.unsaved = v;
    this.emit('unsaved', [v]);
  }

  _schedule(delay = this._o.saveDelay) {
    if (this._destroyed || this.readOnly) return;
    clearTimeout(this._timer);
    this._timer = setTimeout(() => void this.flush(), delay);
  }

  /** Save what is waiting now. keepalive lets it finish while the page closes. */
  flush(keepalive = false) {
    clearTimeout(this._timer);
    if (!this.loaded || !this._pending || this.readOnly) return this._chain;
    const update = this._pending;
    this._pending = null;
    this._chain = this._chain.then(async () => {
      this.saving = true;
      try {
        const d = await this._api.call('POST', '/updates', { binary: update, keepalive: keepalive && update.length < 60000 });
        this.seq = d.seq;
        this._afterSave(d, d.seq - (d.base_seq ?? 0) >= this._o.compactAfter);
        this.emit('saved', [d]);
      } catch (err) {
        if (err.status === 403) this.readOnly = true;
        else this._pending = this._pending ? Y.mergeUpdates([update, this._pending]) : update;
        this.emit('error', [err]);
        if (err.status !== 403 && err.status !== 413 && !this._destroyed) this._schedule(Math.max(this._o.saveDelay, 5000));
      } finally {
        this.saving = false;
        if (!this._pending) this._setUnsaved(false);
      }
    });
    return this._chain;
  }

  _afterSave(d, compact) {
    if (compact && !this.readOnly) void this.compact().catch((err) => this.emit('error', [err]));
  }

  /** Fold the stored updates into one state (the server asks for it now and then). */
  async compact() {
    if (!this.loaded) await this.whenLoaded;
    const seq = this.seq;
    const state = Y.encodeStateAsUpdate(this.doc);
    try {
      return await this._api.call('POST', `/compact?seq=${seq}`, { binary: state });
    } catch (err) {
      if (err.status === 403) this.readOnly = true;
      if (err.status === 409 || err.status === 403) return null; // compacted by someone else
      throw err;
    }
  }

  /** Keep the document as it is now under a name. */
  saveVersion(name) {
    const qs = `?name=${encodeURIComponent(name)}`;
    return this._api.call('POST', `/versions${qs}`, { binary: Y.encodeStateAsUpdate(this.doc) });
  }

  /** The document's versions, newest first, without their content. */
  async versions() {
    return (await this._api.call('GET', '/versions')).versions;
  }

  /** One version as its own Y.Doc, to show or to copy content back from. */
  async versionDoc(id) {
    const v = await this._api.call('GET', `/versions/${encodeURIComponent(id)}`);
    const doc = new Y.Doc({ gc: false });
    Y.applyUpdate(doc, bytes(v.state));
    return doc;
  }

  deleteVersion(id) {
    return this._api.call('DELETE', `/versions/${encodeURIComponent(id)}`);
  }

  destroy() {
    if (this._destroyed) return;
    void this.flush(true);
    this._destroyed = true;
    clearTimeout(this._timer);
    this.doc.off('update', this._onUpdate);
    if (typeof window !== 'undefined' && window.removeEventListener) window.removeEventListener('pagehide', this._onUnload);
    super.destroy();
  }
}
