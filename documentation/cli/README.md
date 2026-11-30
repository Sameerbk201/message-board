# Message Board CLI and private CA

[Documentation index](../../README.md)

The CLI is a separate client entrypoint: [`src/cli.ts`](../../src/cli.ts).
It follows the TrueHear-CLI pattern: Commander adapter, prompt ports and Clack adapter,
application services, feature command toolkits, and an interactive menu.
The existing server remains `src/server.ts`.

## Run the client

Start the board with `npm run dev`. On either machine, pass its URL to the client.

```bash
npm run cli -- connect --server https://SERVER-IP:8887
```

The standalone command is `message-board-cli connect --server https://SERVER-IP:8887`.
The server generates a distinct TLS key and certificate under `tls/shared/`. Both programs
recreate the CA from the same versioned configuration. No certificate file, issuer process,
or enrollment credential is needed for this mode.

The shared configuration is public. Anyone can issue certificates accepted by this mode, so
use it on a trusted LAN. Use the optional private issuer when server identity must be protected.

```bash
npm run cli -- --help
npm run cli -- interactive
npm run cli -- -i
```

Choose Connect, Send a message, or Share a file. An interactive terminal is required for menus.
Direct commands accept explicit options:

```bash
npm run cli -- connect --server https://localhost:8887
npm run cli -- connect --server https://localhost:8887 --receive-dir ./downloads
npm run cli -- send --server https://localhost:8887 --message "Hello from the CLI"
npm run cli -- send-file --server https://localhost:8887 --file ./installer.exe
```

Inside live chat, type messages normally. Use `/file <path>` to share a file,
`/help` for a reminder, and `/leave` or Ctrl+C to disconnect.
Incoming files are saved only when a receive directory is selected. The connection must be active before
a file transfer begins; the server has no replay.

The client shares the same text and file WebSocket paths as the browser.
Files of any extension may be up to 1 GiB. Disk streams and acknowledged 256 KiB chunks keep large files
out of a single application buffer. Downloads use private `.part` files; completion publishes the original
filename without overwriting an existing file. Interrupted partial downloads are removed.
Hard termination or power loss can leave a `.part` file for manual cleanup.

## Optional private issuer

Run these operator commands once, on the machine that will hold the issuer's private state:

```bash
npm run cli -- ca-init --state-dir tls/authority --out message-board-ca.crt
npm run cli -- ca-token --state-dir tls/authority --names localhost,127.0.0.1 --out tls/board-enrollment.token
```

The current checkout has already been initialized with these paths.
`ca-init` reuses its existing identity; credential output files are created exclusively.
To create another credential, choose a new output filename.

For LAN access, include the board server's actual IP or DNS name in `--names`, separated by commas.
Names are authorized by the issuer operator and cannot be expanded by a certificate-signing request.
Each server should receive its own credential file.

The issuer state contains an encrypted signing key, a locally generated random password file,
the public root, and hashed enrollment records. The directory is private and ignored by Git.
Only `message-board-ca.crt` is public. Clients in private issuer mode pass it with `--ca`.
Keep the whole issuer state safe and backed up; losing it prevents issuance under this client trust root.

## Start the issuer and enroll the board

Start the issuer in one terminal:

```bash
npm run cli -- ca-serve --state-dir tls/authority --port 8890
```

It binds `127.0.0.1` by default. To accept enrollment from other machines, explicitly pass
`--host 0.0.0.0` and use its reachable HTTPS address.

Start the board in a second terminal, using a POSIX shell:

```bash
MESSAGE_BOARD_CA_URL=https://127.0.0.1:8890 \
MESSAGE_BOARD_CA_TOKEN_FILE=tls/board-enrollment.token \
MESSAGE_BOARD_CA_ROOT_PATH=message-board-ca.crt \
npm run dev:dev
```

The board generates its own private key and CSR and enrolls through HTTPS.
Its managed certificate files live under `tls/issued/` in source/compiled mode.
A valid cached certificate is reused without contacting the issuer. Certificates near expiry are
renewed at startup, reusing the board's private key. A running listener must restart to load renewed material.

These variables select the private issuer. Give the client that issuer's public certificate.

```bash
npm run cli -- connect --server https://localhost:8887 --ca message-board-ca.crt
```

Browsers handle their own TLS trust. The CLI does not change browser or operating system settings.

## Build the independent client

```bash
npm run build:cli
```

This creates `dist/message-board-cli.bundle.cjs` with the shared CA generation code and configuration.
The build does not read or embed a certificate file.
The bundle can run from another directory with Node.js:

```bash
node dist/message-board-cli.bundle.cjs --help
```

For a standalone executable, use Node.js 24 on a supported platform:

```bash
npm run build:cli:sea
```

The executable includes Node.js. Build with native Node.js 24 for the target architecture.
See the [output names by platform](../releases/README.md#build-the-cli-locally) for Linux and Windows
x64/ARM64 and macOS Apple Silicon.
The issuer administration commands also require OpenSSL 3; ordinary chat and file client commands do not.

The [release guide](../releases/README.md#build-the-cli-locally) covers building the server and CLI
from a matching tag and running a connection check. Keep private issuer state and enrollment
credentials on the machines that use them.

## Architecture and verification

- [CLI parser and composition](../../src/modules/cli/documentation/README.md)
- [Terminal prompts](../../src/modules/prompt/documentation/README.md)
- [Interactive menu](../../src/modules/interactive/documentation/README.md)
- [Message Board client](../../src/modules/message-board-client/documentation/README.md)
- [Private certificate authority](../../src/modules/certificate-authority/documentation/README.md)

```bash
npm run typecheck
npm run typecheck:tests
npm run test:integration
```

The integration tests use real OpenSSL, HTTPS/WSS servers, Commander processes, and filesystem streams.
No application dependencies are mocked.
