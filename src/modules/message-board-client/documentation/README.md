# Message Board client module

[Documentation index](../../../../README.md) · [CLI usage](../../../../documentation/cli/README.md)

`MessageBoardClientService` implements `MessageBoardClientInboundPort` and validates board URLs.
It delegates network operations to `MessageBoardClientOutboundPort`.
`WsMessageBoardClientAdapter` opens the existing text and file WSS paths, using the configured public CA.
Hostname, certificate-chain, and validity checks remain enabled.

`FileStorageOutboundPort` separates filesystem access from the WebSocket adapter.
`FileSystemFileStorageAdapter` streams source files in 256 KiB chunks and stages incoming files
in the selected download directory. Unsafe filenames are rejected, and completion uses an exclusive
hard-link operation so existing files cannot be overwritten. Downloaded executables are not launched.

`createMessageBoardClientToolkit()` composes storage, the ws adapter, and the service.
`createMessageBoardClientCommandToolkit()` adds direct commands and actions for the menu.
The inbound chat adapter uses Readline for live messages and `/file` commands.

A session exposes `sendMessage()`, `sendFile()`, `close()`, and its `closed` promise.
Sending text waits for the board's echoed message. File sends wait for protocol acknowledgements.
The client ignores its own uploaded-file echo, pauses incoming file reads while writing to disk,
and removes incomplete downloads after a normal disconnect.

[Real integration tests](../tests/vitests/integration/message-board-client.integration.test.ts)
cover CA trust, CLI/browser message compatibility, arbitrary file types, a full 1 GiB transfer,
empty files, collisions, traversal attempts, interruption cleanup, and the actual CLI send command.
