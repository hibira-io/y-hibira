import type * as Y from 'yjs';
import type { ObservableV2 } from 'lib0/observable';
import type { ChannelLike } from './index.js';

export const THREAD_EVENT: 'docs.thread';
export const THREAD_DELETED_EVENT: 'docs.thread_deleted';

export interface Anchor {
  start: string;
  end: string;
}

export interface Comment {
  id: string;
  author: string;
  /** Plain text with mention tokens: @[Ann](user:ann). */
  body: string;
  mentions?: string[];
  /** Emoji to the users who reacted. */
  reactions?: Record<string, string[]>;
  created_at: string;
  edited_at?: string;
}

export interface CommentThread {
  id: string;
  doc: string;
  anchor?: Anchor;
  quote?: string;
  /** Set by your server (for example url, the page a notification links to). */
  metadata?: Record<string, unknown>;
  resolved: boolean;
  resolved_by?: string;
  resolved_at?: string;
  comments: Comment[];
  created_at: string;
  updated_at: string;
}

export interface HibiraCommentsOptions {
  appId: string;
  /** The document's name: its private- or presence- channel. */
  doc: string;
  /** A user token whose docs claim names the document (role editor or commenter to write). */
  token: string | (() => string | Promise<string>);
  /** The HTTP API host. Default api.hibira.io. */
  host?: string;
  /** The document's pusher-js channel, for live changes. */
  channel?: ChannelLike;
  fetch?: typeof fetch;
}

export interface HibiraCommentsEvents {
  change: (threads: CommentThread[]) => void;
  error: (error: unknown) => void;
}

export class HibiraComments extends ObservableV2<HibiraCommentsEvents> {
  constructor(options: HibiraCommentsOptions);
  readonly doc: string;
  readonly threads: Map<string, CommentThread>;
  list(): CommentThread[];
  load(which?: 'open' | 'resolved' | 'all'): Promise<CommentThread[]>;
  create(thread: { body: string; anchor?: Anchor; quote?: string }): Promise<CommentThread>;
  reply(threadId: string, body: string): Promise<CommentThread>;
  resolve(threadId: string, resolved?: boolean): Promise<CommentThread>;
  edit(threadId: string, commentId: string, body: string): Promise<CommentThread>;
  remove(threadId: string, commentId: string): Promise<void>;
  react(threadId: string, commentId: string, emoji: string, add?: boolean): Promise<CommentThread>;
  listen(channel: ChannelLike): void;
  stop(): void;
  destroy(): void;
}

/** "@[Ann](user:ann)" */
export function mention(name: string, userId: string): string;
/** A comment body with mentions shown as @name. */
export function plainText(body: string): string;
/** An anchor for a range of a Y.Text or Y.XmlFragment that follows edits around it. */
export function anchorFor(type: Y.AbstractType<any>, index: number, length: number): Anchor;
/** Where an anchor is now, or null when its text was deleted. */
export function resolveAnchor(doc: Y.Doc, anchor: Anchor): { type: Y.AbstractType<any>; index: number; length: number } | null;
/** An anchor from two Y.RelativePositions (for example from y-prosemirror). */
export function encodeAnchor(start: Y.RelativePosition, end: Y.RelativePosition): Anchor;
/** An anchor's two Y.RelativePositions. */
export function decodeAnchor(anchor: Anchor): { start: Y.RelativePosition; end: Y.RelativePosition };
