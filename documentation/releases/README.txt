Message Board standalone release

This archive contains the Message Board executable and its embedded browser interface.
Node.js is not required. A compatible OpenSSL command (version 3 or newer) must be available on PATH.

Run the executable in a terminal:
  Windows:  .\message-board.exe
  macOS/Linux: ./message-board

Open https://localhost:8887/api/message-board on the server computer.
For another device, replace localhost with the LAN IP printed in the server log.
The first start generates a certificate and private key in ~/.message-board/tls/shared/.
Browsers handle certificate trust separately. Keep the server key on the server.

The terminal client is built separately. Run the client for your platform with the server URL.
  ./message-board-cli-linux-arm64 connect --server https://SERVER-IP:8887
Substitute the executable filename for your platform and CPU.
Use a CLI built from the same release tag. No certificate files are needed for the default
connection. The shared CA configuration is public, so anyone can issue certificates accepted
by this mode. Use it on a trusted LAN.

See documentation/releases/README.md in the source for client build instructions.
Messages and files are shared with connected clients; the server does not store their contents.
Press Ctrl+C to stop the server.

The executables have no publisher signature. The macOS executable is ad hoc signed and is not
notarized. Your operating system or browser may display warnings; verify the source before trusting it.
