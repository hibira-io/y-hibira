import type * as Y from 'yjs';
import type { Awareness } from 'y-protocols/awareness';
import type { ObservableV2 } from 'lib0/observable';

/** The one client event name the provider uses. */
export const EVENT: 'client-yjs';

export interface HibiraProviderOptions {
  /** Subscribe right away. Default true. */
  connect?: boolean;
  /** Share an existing Awareness instead of creating one. */
  awareness?: Awareness;
  /** Client events sent per second at most. Default 8 (servers allow 10). */
  maxRate?: number;
  /** Messages bigger than this are split into chunks. Default 4000 (Hibira Free allows 4 KB). */
  maxEventBytes?: number;
  /** Peers answer a newcomer after a random delay up to this many ms. Default 250. */
  answerDelay?: number;
  /** With no answer after this many ms you are alone, and synced. Default 1500. */
  syncTimeout?: number;
  /** Ms to wait for the rest of a split message. Default 30000. */
  chunkTimeout?: number;
  /**
   * Save the document on Hibira: it loads before the peers answer, each
   * editor saves what it types, and versions can be kept.
   */
  persist?: HibiraPersistOptions;
}

export interface HibiraPersistOptions {
  /** Your Hibira app's ID. */
  appId: string;
  /**
   * A user token from your server whose docs claim names this document and
   * whose role is editor, commenter or viewer. A function is called again
   * when the token expires.
   */
  token: string | (() => string | Promise<string>);
  /** The HTTP API host. Default api.hibira.io. */
  host?: string;
  /** Ms of quiet before a save. Default 1000. */
  saveDelay?: number;
  /** Stored updates before this editor folds them into one state. Default 100. */
  compactAfter?: number;
  fetch?: typeof fetch;
}

export interface DocVersion {
  id: string;
  name: string;
  created_by?: string;
  size: number;
  created_at: string;
}

export interface HibiraPersistenceEvents {
  loaded: (p: HibiraPersistence) => void;
  saved: (doc: { name: string; seq: number; bytes: number }) => void;
  unsaved: (unsaved: boolean) => void;
  error: (error: unknown) => void;
}

/** The API's answer to a failed call. */
export class HibiraDocsError extends Error {
  readonly status: number;
}

export class HibiraPersistence extends ObservableV2<HibiraPersistenceEvents> {
  constructor(doc: Y.Doc, options: HibiraPersistOptions & { doc: string; remote?: unknown });
  readonly doc: Y.Doc;
  readonly name: string;
  /** Resolves once the stored document is in doc. */
  readonly whenLoaded: Promise<HibiraPersistence>;
  readonly loaded: boolean;
  /** Edits not saved yet. */
  readonly unsaved: boolean;
  readonly saving: boolean;
  /** The token cannot save (a viewer or commenter). */
  readonly readOnly: boolean;
  /** The last update the server stored. */
  readonly seq: number;
  /** Save what is waiting now. */
  flush(keepalive?: boolean): Promise<void>;
  /** Fold the stored updates into one state. */
  compact(): Promise<unknown>;
  /** Keep the document as it is now under a name. */
  saveVersion(name: string): Promise<DocVersion>;
  /** Versions, newest first, without content. */
  versions(): Promise<DocVersion[]>;
  /** One version as its own Y.Doc, to show or copy content back from. */
  versionDoc(id: string): Promise<Y.Doc>;
  deleteVersion(id: string): Promise<null>;
  /** Called by the provider once peers synced: saves what storage lacked. */
  catchUp(): void;
  destroy(): void;
}

export type ProviderStatus = 'connecting' | 'connected' | 'disconnected';

export interface HibiraProviderEvents {
  status: (event: { status: ProviderStatus }) => void;
  synced: (synced: boolean) => void;
  sync: (synced: boolean) => void;
  error: (error: unknown) => void;
}

/** Minimal pusher-js shape the provider needs. */
export interface PusherLike {
  subscribe(channelName: string): ChannelLike;
  unsubscribe(channelName: string): void;
  connection?: {
    bind(event: string, fn: (...args: any[]) => void): void;
    unbind(event: string, fn: (...args: any[]) => void): void;
  };
}

/** Minimal pusher-js channel shape the provider needs. */
export interface ChannelLike {
  name: string;
  subscribed: boolean;
  pusher?: PusherLike;
  bind(event: string, fn: (...args: any[]) => void): unknown;
  unbind(event: string, fn: (...args: any[]) => void): unknown;
  trigger(event: string, data: unknown): boolean;
}

export class HibiraProvider extends ObservableV2<HibiraProviderEvents> {
  /**
   * Subscribe to a private- or presence- channel and keep `doc` in sync on it.
   * Client events must be turned on for the app.
   */
  constructor(pusher: PusherLike, channelName: string, doc: Y.Doc, options?: HibiraProviderOptions);

  /**
   * Use a channel you already subscribed to, e.g. with Laravel Echo:
   * `HibiraProvider.fromChannel(Echo.private('doc.42').subscription, doc)`.
   */
  static fromChannel(channel: ChannelLike, doc: Y.Doc, options?: HibiraProviderOptions): HibiraProvider;

  readonly doc: Y.Doc;
  readonly channelName: string;
  readonly awareness: Awareness;
  /** True once the document caught up with the peers (or nobody answered). */
  readonly synced: boolean;
  readonly status: ProviderStatus;
  /** Set with options.persist. */
  readonly persistence: HibiraPersistence | null;

  /** Subscribe again after disconnect(). */
  connect(): void;
  /** Tell peers you left, stop syncing and unsubscribe (if the provider subscribed). */
  disconnect(): void;
  /** disconnect() and stop listening to the document. */
  destroy(): void;
}
