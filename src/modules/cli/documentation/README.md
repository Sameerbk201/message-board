# CLI module

[Documentation index](../../../../README.md) · [CLI setup and commands](../../../../documentation/cli/README.md)

The CLI module registers typed command definitions through `CliInboundPort`.
`CliService` delegates to `CliOutboundPort`, implemented by `CommanderCliAdapter`.
`createCliToolkit()` creates one Commander program, adapter, and service.

[`configureMessageBoardCli()`](../infra/di/message-board.cli.di.ts) composes feature command toolkits
and registers their commands. [`src/cli.ts`](../../../cli.ts) parses user arguments and owns exit codes.
It does not import or start the board server.

Feature toolkits expose command definitions and the same application services used by the menu.
Commander handles help and option parsing; feature services validate values and transport contracts.

`safeTerminalText()` strips terminal escape sequences and control characters before remote text,
filenames, or errors reach terminal output. Message content is not written to a diagnostic history file.

Run `npm run cli -- --help` to inspect the available commands.
