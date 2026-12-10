# y-hibira

[![npm](https://img.shields.io/npm/v/y-hibira)](https://www.npmjs.com/package/y-hibira)
[![ci](https://github.com/hibira-io/y-hibira/actions/workflows/ci.yml/badge.svg)](https://github.com/hibira-io/y-hibira/actions/workflows/ci.yml)

A [Yjs](https://yjs.dev) provider for [Hibira](https://hibira.io) Realtime,
[pusher-js](https://github.com/pusher/pusher-js) and Laravel Echo. Shared
documents and awareness (cursors, names, selections) travel over a private or
presence channel you already know how to authorize, so Tiptap, BlockNote,
ProseMirror, CodeMirror, Monaco, Quill and every other Yjs binding work
without a y-websocket server of your own.

Peers sync with each other through client events (`client-yjs`), so it works
on any Pusher-compatible server with client events turned on.

![Two Tiptap editors sharing one document through y-hibira, with Alice's caret showing in Kenji's editor](https://raw.githubusercontent.com/hibira-io/y-hibira/main/.github/cover.png)

## Install

```sh
npm install y-hibira yjs pusher-js
```

Turn on client events for the app in the Hibira portal (App → Settings).

## Usage

```js
import * as Y from 'yjs';
import Pusher from 'pusher-js';
import { HibiraProvider } from 'y-hibira';

const pusher = new Pusher(key, {
  cluster: 'hkg', // required by pusher-js, unused once wsHost is set
  wsHost: 'ws.hibira.io',
  forceTLS: true,
  enabledTransports: ['ws', 'wss'],
  channelAuthorization: { endpoint: '/broadcasting/auth' },
});

const doc = new Y.Doc();
const provider = new HibiraProvider(pusher, 'private-doc-42', doc);

provider.on('synced', (synced) => console.log('caught up:', synced));
provider.awareness.setLocalStateField('user', { name: 'Alice', color: '#f97316' });

const text = doc.getText('content'); // bind it to your editor
```

Use a `presence-` channel when you want the member list too: a member whose
connection dies has their cursor removed as soon as the server reports them
gone, instead of after the 30 s awareness timeout.

### Tiptap (v3)

```js
import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import Collaboration from '@tiptap/extension-collaboration';
import CollaborationCaret from '@tiptap/extension-collaboration-caret';

new Editor({
  element: document.querySelector('#editor'),
  extensions: [
    StarterKit.configure({ undoRedo: false }), // Yjs keeps the history
    Collaboration.configure({ document: doc }),
    CollaborationCaret.configure({ provider, user: { name: 'Alice', color: '#f97316' } }),
  ],
});
```

BlockNote takes the same pieces: `collaboration: { provider, fragment: doc.getXmlFragment('doc'), user }`.

### Laravel Echo

```js
const channel = Echo.private('doc.42'); // or Echo.join('doc.42') for presence
const provider = HibiraProvider.fromChannel(channel.subscription, doc);
```

`fromChannel` uses the channel Echo subscribed to and leaves it subscribed on
`destroy()`. Authorize the channel in `routes/channels.php` as usual.

## Saving the document on Hibira

With `persist`, Hibira keeps the document: it loads before the peers answer,
each editor saves what it types a second after the last keystroke, and
named versions are kept. It needs an app on [hibira.io](https://hibira.io)
(storage grows with the plan, from 100 MB on Free).

```js
const provider = new HibiraProvider(pusher, 'private-doc-42', doc, {
  persist: {
    appId: 'YOUR_APP_ID',
    // A user token from your server (below); called again when it expires.
    token: () => fetch('/doc-token?doc=private-doc-42').then((r) => r.text()),
  },
});
await provider.persistence.whenLoaded;

provider.persistence.on('unsaved', (u) => (saveBadge.hidden = !u));
await provider.persistence.saveVersion('Sent to legal');
const versions = await provider.persistence.versions();
const old = await provider.persistence.versionDoc(versions[0].id); // a Y.Doc
```

Your server signs the token with the app secret (HS256, the same user token
as the [notification inbox](https://github.com/hibira-io/inbox)) and adds
which documents it opens and what the user may do:

```js
import jwt from 'jsonwebtoken';
const token = jwt.sign(
  { sub: user.id, docs: ['private-doc-42'], role: 'editor' }, // or commenter, viewer
  process.env.HIBIRA_APP_SECRET,
  { algorithm: 'HS256', expiresIn: '1h' },
);
```

`docs` lists document names (channels), each exact or ending in `*` as a
prefix (`private-team-7-*`). `editor` loads, saves and comments; `commenter`
loads and comments; `viewer` only reads.

Without Hibira, keep your own copy: Yjs updates merge in any order and any
number of times, so load the saved state with `Y.applyUpdate` before
connecting and save `Y.encodeStateAsUpdate(doc)` a few seconds after
changes.

## Comments

`y-hibira/comments` adds comment threads anchored to the text, replies,
reactions, resolve and @mentions. A mention reaches the user through your
`doc-mention` notification workflow (inbox, email, push, Slack…) or, without
one, their Hibira inbox. Changes arrive live on the document's channel.

```js
import { HibiraComments, anchorFor, resolveAnchor, mention } from 'y-hibira/comments';

const comments = new HibiraComments({
  appId: 'YOUR_APP_ID',
  doc: 'private-doc-42',
  token, // the same kind of token; role commenter or editor to write
  channel: pusher.channel('private-doc-42'),
});
comments.on('change', (threads) => render(threads));
await comments.load();

// Comment on the selected text (Tiptap: editor.state.selection).
const text = doc.getText('t');
await comments.create({
  anchor: anchorFor(text, from, to - from),
  quote: text.toString().slice(from, to),
  body: `Is this date right, ${mention('Kenji', 'kenji')}?`,
});
await comments.reply(thread.id, 'Yes, 3 March');
await comments.resolve(thread.id);

// Where a thread's text is now (null once it was deleted).
const at = resolveAnchor(doc, thread.anchor);
```

For ProseMirror-based editors (Tiptap, BlockNote), turn the selection into
relative positions with y-prosemirror (on Tiptap 3, the same functions from
`@tiptap/y-tiptap`) and store them with `encodeAnchor`:

```js
import { ySyncPluginKey, absolutePositionToRelativePosition, relativePositionToAbsolutePosition } from 'y-prosemirror';
import { encodeAnchor, decodeAnchor } from 'y-hibira/comments';

const { type, binding } = ySyncPluginKey.getState(editor.state);
const { from, to } = editor.state.selection;
const anchor = encodeAnchor(
  absolutePositionToRelativePosition(from, type, binding.mapping),
  absolutePositionToRelativePosition(to, type, binding.mapping),
);
// Later: highlight the thread's text.
const { start, end } = decodeAnchor(thread.anchor);
const pos = relativePositionToAbsolutePosition(doc, type, start, binding.mapping);
```

Your server can also read, resolve, delete and add `metadata` (for example
the page `url` a notification links to) with signed requests: see the
[guide](https://hibira.io/guides/collab-docs).

## Options

`new HibiraProvider(pusher, channelName, doc, options)`

| Option | Default | |
|---|---|---|
| `connect` | `true` | subscribe right away; otherwise call `connect()` |
| `awareness` | new `Awareness(doc)` | share an existing awareness instance |
| `maxRate` | `8` | client events sent in any second, at most |
| `maxEventBytes` | `4000` | larger messages are split into chunks |
| `answerDelay` | `250` | ms; peers answer a newcomer after a random delay up to this |
| `syncTimeout` | `1500` | ms with no answer after which you are alone, and synced |
| `chunkTimeout` | `30000` | ms to wait for the rest of a split message |
| `persist` | none | `{ appId, token, host?, saveDelay?, compactAfter? }`: save on Hibira (above) |

Raise `maxEventBytes` to 9000 on Hobby and Starter and higher plans to send
fewer, bigger events (see [pricing](https://hibira.io/pricing)).

Properties: `doc`, `awareness`, `persistence`, `synced`, `status` (`connecting`,
`connected`, `disconnected`). Events: `synced` / `sync` (boolean), `status`
(`{ status }`), `error`. Methods: `connect()`, `disconnect()`, `destroy()`.

## How it works

- On subscribe a peer sends its state vector (sync step 1).
- Peers answer with the updates it lacks plus their own state vector
  (step 2), after a random delay. A peer that sees an answer already holding
  everything it has stays quiet, so a room of 50 answers about once.
- The newcomer applies the first answer and sends back what that peer lacks,
  so edits made offline reach everyone.
- After that, each local change goes out as an update and each awareness
  change as an awareness update. Updates waiting for their turn under
  `maxRate` are merged into one.
- After a reconnect the provider syncs again; edits made offline, deletes
  included, are merged.

## Limits

| | |
|---|---|
| Channels | `private-` or `presence-`; not public, `private-encrypted-` or `presence-large-` (no client events there) |
| Peers per document | presence channel limit (100 on Hibira) for `presence-`; no limit for `private-` |
| Client events | 10 per second per connection on the server; the provider sends at most `maxRate` (8) and merges waiting updates |
| Event size | 4 KB on the Free plan, 10 KB on Hobby and Starter, more on higher plans; bigger messages are chunked |
| Billing | each client event (each chunk) counts as one message, however many peers receive it |

## Development

```sh
npm test         # unit tests with an in-memory server
npm run test:e2e # against a real server, see test/e2e/provider.e2e.mjs
```

## 中文摘要

`y-hibira` 是 Hibira Realtime 的 Yjs provider，也适用于 pusher-js 和 Laravel Echo。
文档与 awareness（光标、名字、选区）通过 `private-` 或 `presence-` 频道的客户端事件同步，
Tiptap、BlockNote、ProseMirror、CodeMirror、Monaco 等 Yjs 绑定都能直接用，不需要自建
y-websocket 服务器。需在控制台开启客户端事件。提供商会自动限速（每秒最多 8 个事件）、
合并待发更新、把超过大小限制的消息分片；断线重连后会重新同步，离线期间的编辑（包括删除）
都会合并。

0.2.0 起可用 `persist` 选项把文档存在 Hibira：先从 Hibira 加载，各编辑者在停止输入约 1 秒后保存
自己的修改，并可保存命名版本。浏览器用服务器签发的用户 Token（`docs` 指定可开的文档，`role`
为 editor / commenter / viewer）。`y-hibira/comments` 提供锚定在文字上的评论串、回复、表情、
标记解决与 @提及；提及会触发 `doc-mention` 通知工作流，没有工作流时发到 Hibira 收件箱。

## License

MIT
