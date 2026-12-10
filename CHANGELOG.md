# Changelog

## 0.2.0

- `persist` option: the document is saved on Hibira. It loads before the
  peers answer, each editor saves its own edits (debounced, flushed when
  the page closes), saved updates are folded into one state when the server
  asks, and named versions can be kept (`saveVersion`, `versions`,
  `versionDoc`). Uses a user token with `docs` and `role` claims.
- `y-hibira/comments`: comment threads anchored to the text
  (`anchorFor`, `resolveAnchor`, `encodeAnchor` / `decodeAnchor` for y-prosemirror), replies, reactions, resolve, @mentions
  (`mention`) and live updates from the document's channel.
- Updates loaded from storage are not sent to peers (every peer loads them).

## 0.1.1

First release on npm: the v0.1.0 publish job ran the tests without
installing dependencies and stopped before publishing. No code changes.

## 0.1.0

First release: `HibiraProvider`, a Yjs provider for pusher-js and Laravel Echo
on private and presence channels, with awareness, sync after reconnects,
chunking of large updates and a client-side rate limit under the server's
client event limit.
