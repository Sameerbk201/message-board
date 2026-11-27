# Browser Interface

**Documentation version:** 1.0.0  
**Status:** Implemented  
**Last updated:** 2026-11-16

[Documentation index](../../README.md)

The client is the single [`message-board.html`](../../message-board.html) file.
Its HTML, CSS, and browser JavaScript need no frontend build or external UI library.

## Table of contents

- [Open and connect](#open-and-connect)
- [Send long messages](#send-long-messages)
- [Copy a message](#copy-a-message)
- [Share files](#share-files)
- [Message lifetime](#message-lifetime)
- [Browser connection example](#browser-connection-example)
- [Verification](#verification)

## Open and connect

Open the page from the running server at `https://<server-address>:8887/api/message-board`.
Use the actual port when `PORT` is overridden. Follow the
[setup guide](../guides/local-development-setup.md) for certificate trust and LAN access.

The page displays `window.location.host` and automatically opens:

```js
new WebSocket('/api/message-board');
```

The browser resolves that path against the page URL. An HTTPS page therefore connects using
WSS to the same host and port, with no hard-coded IP or separate socket-port configuration.
Serve the file through Express so it has the correct server origin.

The status shows Connecting, Connected, or Disconnected. Sending is enabled only while connected.
Choose Disconnect to leave, or Connect to create a fresh connection after leaving or losing it.
The client does not automatically retry a failed connection.

The page also opens `/api/message-board/files` for file sharing after the text connection opens.
If the file connection fails, disconnect and reconnect to try again.

## Send long messages

Enter a message and choose Send. Enter sends; Shift + Enter inserts a line break.
An active input-method composition is allowed to finish before Enter sends.

The UI counts UTF-8 bytes with `TextEncoder`, displays usage in KiB, and enforces the same
**64 KiB (65,536 bytes)** limit as the server. Unicode characters can use several bytes.
An oversized draft remains in the textarea for editing; it is not silently truncated.
Sending becomes available again after the draft is within the limit and contains non-whitespace text.

The server broadcasts accepted text back to every connected browser, including the sender.
The client adds a message when it receives that broadcast. It displays text with `textContent`,
preserving line breaks and whitespace without executing message markup.
The displayed time is the receiving browser's local time when the message arrives.

## Copy a message

Each received message has a Copy button. It passes the complete message text to
`navigator.clipboard.writeText()`, preserving whitespace, line breaks, and Unicode.
Success changes the button label to Copied and announces confirmation through a live status region.

Clipboard availability depends on the browser's secure-context and permission rules, including its
handling of the self-signed certificate. If writing is unavailable or denied, the UI selects the message
and shows instructions to copy manually using the browser's normal copy action.
The button remains usable after success or failure.

Copying explicitly places text in the system clipboard. Clearing the message board does not clear
that clipboard.

## Message lifetime

The server retains connected sockets but no message history. The client keeps messages in its current DOM;
it does not write them to localStorage, sessionStorage, IndexedDB, or a database.

| Event                                | Result                                                           |
| ------------------------------------ | ---------------------------------------------------------------- |
| Send succeeds                        | Clear the draft; display the message when its broadcast arrives. |
| Disconnect or socket closure         | Clear this browser's messages and draft; disable sending.        |
| Reconnect                            | Start an empty interface and receive future messages only.       |
| Page refresh or navigation away      | Clear the page's session and close its socket.                   |
| Return from the browser's page cache | Establish a fresh connection.                                    |
| Another client disconnects           | Other connected browsers retain their own visible messages.      |

This is temporary application storage, not a guarantee that recipients cannot copy or capture messages.
A long session can accumulate messages in browser memory until its connection ends.

## Share files

Choose files or drag and drop them into the shared files area, then select **Send files**.
Any file type is accepted, including `.exe`, `.deb`, archives, images, and files with unknown extensions.
Each file may contain up to **1 GiB (1,073,741,824 bytes)**; its UTF-8 filename may contain up to 255 bytes.

Uploads use 256 KiB chunks and wait for server acknowledgement before sending the next chunk.
The UI displays sending and receiving progress, and creates a Download button only after the complete
declared file size arrives. Downloads preserve the original filename and binary contents; the app does
not execute or install shared files.

The server relays chunks to the clients connected when a transfer starts, including the sender,
without saving file contents. New clients do not receive a partial transfer or replay.
If the sender disconnects, recipients discard that incomplete transfer and can continue receiving others.
A failed transfer must be sent again from the beginning.

Each browser reserves space for in-progress and completed transfers, up to **100 files or 1 GiB total**
per connection. Files exceeding the remaining session capacity are skipped with a notice.
Disconnect and reconnect to clear space. Receiving large files still requires sufficient resources in
the recipient's browser; completed files remain as temporary Blobs until the connection ends.

Disconnecting or closing the page releases the temporary file URLs and received chunks.
A file explicitly downloaded by a recipient remains on their device.

Refresh open clients after upgrading: the chunk protocol replaces the earlier single-frame file format.

## Browser connection example

From JavaScript running on the served page's origin:

```js
const socket = new WebSocket('/api/message-board');

socket.addEventListener('open', () => {
  socket.send('Hello from the browser 👋');
});

socket.addEventListener('message', (event) => {
  console.log(event.data);
});

socket.addEventListener('error', () => {
  console.error('WebSocket connection failed');
});
```

These are native WebSockets using plain text frames; Socket.IO event envelopes are not part of this protocol.
Client code that opens its own socket also owns closing it when finished.

## Verification

The committed [server tests](../../src/modules/socket/tests/integration/message-board.server.integration.test.ts)
cover serving the HTML, WSS broadcasts, message boundaries, and no history replay.
The [file-transfer suite](../../src/modules/socket/tests/integration/ws.file.transfer.integration.test.ts)
covers the chunk protocol and a full 1 GiB transfer with byte-integrity verification.

Real Chrome checks also verified EXE, DEB, and unknown-extension uploads; a full 1 GiB upload/download
with a matching SHA-256 digest; visible progress; over-limit rejection; and incomplete-transfer cleanup.

Earlier browser checks were executed separately in real Chrome: two-tab messaging,
literal markup rendering, disconnect/reconnect and refresh behavior, mobile layout, long multiline Unicode
messages, exact clipboard contents, over-limit drafts, and manual-copy fallback after clipboard denial.
There is no committed automated browser-test runner; the integration suite does not exercise clipboard APIs.
Access and certificate acceptance on other physical devices remain environment-specific checks.
