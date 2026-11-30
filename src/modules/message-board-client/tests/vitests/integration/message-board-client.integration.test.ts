import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createReadStream } from 'node:fs';
import { mkdir, mkdtemp, open, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import type { Server } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';

import { startServer } from '../../../../../server.js';
import type { ServerInstance } from '../../../../../server.js';
import { startCertificateAuthorityServer } from '../../../../certificate-authority/adapters/inbound/https/https.certificate-authority.server.js';
import { createCertificateAuthorityToolkit } from '../../../../certificate-authority/infra/di/certificate-authority.di.js';
import { safeTerminalText } from '../../../../cli/adapters/outbound/terminal/safe.terminal.text.js';
import type {
  BoardClientEvents,
  BoardClientSession,
} from '../../../domain/types/message-board-client.types.js';
import { createMessageBoardClientToolkit } from '../../../infra/di/message-board-client.di.js';

describe('Message Board CLI client', () => {
  let directory: string;
  let issuerServer: Server | undefined;
  let issuerUrl: string;
  let caPath: string;
  let tokenPath: string;
  let board: ServerInstance;
  let url: string;
  let testDirectory: string;
  const sessions: BoardClientSession[] = [];
  const sockets: WebSocket[] = [];

  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'message-board-client-'));
    const issuer = createCertificateAuthorityToolkit(join(directory, 'authority'));
    caPath = join(directory, 'ca.crt');
    tokenPath = join(directory, 'enroll.token');
    await writeFile(caPath, await issuer.service.initialize());
    await writeFile(tokenPath, await issuer.service.createCredential(['localhost', '127.0.0.1']), {
      mode: 0o600,
    });
    issuerServer = await startCertificateAuthorityServer({
      service: issuer.service,
      tls: await issuer.adapter.serverTls(),
      port: 0,
    });
    const address = issuerServer.address();
    if (!address || typeof address === 'string') throw new Error('No issuer port.');
    issuerUrl = 'https://127.0.0.1:' + String(address.port);
  });
  beforeEach(async () => {
    testDirectory = await mkdtemp(join(directory, 'case-'));
    board = await startServer({
      port: 0,
      certificate: {
        url: issuerUrl,
        caFile: caPath,
        credentialFile: tokenPath,
        directory: join(directory, 'board-tls'),
      },
    });
    const address = board.httpServer.address();
    if (!address || typeof address === 'string') throw new Error('No board port.');
    url = 'https://127.0.0.1:' + String(address.port);
  });
  afterEach(async () => {
    await Promise.all(sessions.map((session) => session.close()));
    sessions.length = 0;
    for (const socket of sockets) socket.terminate();
    sockets.length = 0;
    await board.stop();
  });
  afterAll(async () => {
    const activeIssuer = issuerServer;
    if (activeIssuer)
      await new Promise<void>((resolve) => {
        activeIssuer.close(() => {
          resolve();
        });
      });
    if (directory) await rm(directory, { recursive: true, force: true });
  });

  async function waitFor(condition: () => boolean | Promise<boolean>): Promise<void> {
    const end = Date.now() + 10000;
    while (Date.now() < end) {
      if (await condition()) return;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error('Client condition timed out.');
  }
  async function connect(receiveDirectory?: string) {
    const messages: string[] = [];
    const notices: string[] = [];
    const downloads: string[] = [];
    const events: BoardClientEvents = {
      onMessage: (message) => {
        messages.push(message);
      },
      onNotice: (message) => {
        notices.push(message);
      },
      onFile: (path) => {
        downloads.push(path);
      },
      onProgress: () => undefined,
    };
    const session = await createMessageBoardClientToolkit().service.connect(
      {
        server: url,
        ca: caPath,
        ...(receiveDirectory ? { receiveDirectory } : {}),
      },
      events
    );
    sessions.push(session);
    return { session, messages, notices, downloads };
  }
  async function browserFileSocket(): Promise<WebSocket> {
    const socket = new WebSocket(url.replace('https:', 'wss:') + '/api/message-board/files', {
      ca: await readFile(caPath),
    });
    sockets.push(socket);
    await once(socket, 'open');
    return socket;
  }
  async function acknowledge(
    socket: WebSocket,
    packet: Record<string, unknown> | Buffer
  ): Promise<void> {
    const ack = new Promise<void>((resolve) => {
      const listener = (raw: WebSocket.RawData, binary: boolean): void => {
        if (!binary && Buffer.isBuffer(raw) && JSON.parse(raw.toString()).type === 'ack') {
          socket.off('message', listener);
          resolve();
        }
      };
      socket.on('message', listener);
    });
    socket.send(Buffer.isBuffer(packet) ? packet : JSON.stringify(packet));
    await ack;
  }

  it('shares Unicode messages with another CLI and a native browser-style WebSocket', async () => {
    const first = await connect();
    const second = await connect();
    const browser = new WebSocket(url.replace('https:', 'wss:') + '/api/message-board', {
      ca: await readFile(caPath),
    });
    sockets.push(browser);
    await once(browser, 'open');
    const received = once(browser, 'message');
    await first.session.sendMessage('  Hello 👋\nfrom CLI  ');
    expect((await received)[0]).toEqual(Buffer.from('  Hello 👋\nfrom CLI  '));
    await waitFor(() => second.messages.length === 1);
    expect(second.messages).toEqual(['  Hello 👋\nfrom CLI  ']);
  });

  it.each(['installer.exe', 'package.deb', 'opaque.custom', 'empty.bin'])(
    'streams %s to disk without saving the sender echo',
    async (name) => {
      const senderDirectory = join(testDirectory, 'sender');
      const receiverDirectory = join(testDirectory, 'receiver');
      await mkdir(senderDirectory);
      const path = join(senderDirectory, name);
      const payload =
        name === 'empty.bin' ? Buffer.alloc(0) : Buffer.alloc(2 * 1024 * 1024 + 7, 0xa5);
      await writeFile(path, payload);
      const sender = await connect(senderDirectory);
      const receiver = await connect(receiverDirectory);
      await sender.session.sendFile(path);
      await waitFor(() => receiver.downloads.length === 1);
      expect((await readFile(receiver.downloads[0] ?? '')).equals(payload)).toBe(true);
      expect(sender.downloads).toEqual([]);
      expect(await readdir(senderDirectory)).toEqual([name]);
      expect(await readdir(receiverDirectory)).toEqual([name]);
    }
  );

  it('streams a complete 1 GiB file through the CLI client without loading it as one buffer', async () => {
    const path = join(testDirectory, 'large.deb');
    const handle = await open(path, 'w');
    await handle.truncate(1024 ** 3);
    await handle.write(Buffer.from('!<arch>\n'), 0, 8, 0);
    await handle.close();
    const sender = await connect();
    const receiver = await connect(join(testDirectory, 'large-downloads'));
    await sender.session.sendFile(path);
    await waitFor(() => receiver.downloads.length === 1);
    async function digest(file: string): Promise<string> {
      const hash = createHash('sha256');
      for await (const data of createReadStream(file)) {
        if (!Buffer.isBuffer(data)) throw new Error('Expected binary file data.');
        hash.update(data);
      }
      return hash.digest('hex');
    }
    expect(await digest(receiver.downloads[0] ?? '')).toBe(await digest(path));
  }, 60000);

  it('does not overwrite existing files', async () => {
    const receiveDirectory = join(testDirectory, 'downloads');
    await mkdir(receiveDirectory);
    await writeFile(join(receiveDirectory, 'same.deb'), 'preserved');
    const path = join(testDirectory, 'same.deb');
    await writeFile(path, 'incoming');
    const sender = await connect();
    const receiver = await connect(receiveDirectory);
    await sender.session.sendFile(path);
    await waitFor(() => receiver.notices.some((notice) => notice.includes('not saved')));
    expect(await readFile(join(receiveDirectory, 'same.deb'), 'utf8')).toBe('preserved');
    expect(await readdir(receiveDirectory)).toEqual(['same.deb']);
  });

  it('discards partial files when a sender disconnects', async () => {
    const receiveDirectory = join(testDirectory, 'downloads');
    const receiver = await connect(receiveDirectory);
    const sender = await browserFileSocket();
    await acknowledge(sender, { type: 'start', name: 'partial.exe', size: 1000 });
    await acknowledge(sender, Buffer.from([1, 2, 3]));
    await waitFor(async () =>
      (await readdir(receiveDirectory)).some((name) => name.endsWith('.part'))
    );
    sender.close();
    await waitFor(() => receiver.notices.some((notice) => notice.includes('interrupted')));
    expect(await readdir(receiveDirectory)).toEqual([]);
  });

  it('rejects traversal filenames while keeping the text connection usable', async () => {
    const receiver = await connect(join(testDirectory, 'downloads'));
    const sender = await browserFileSocket();
    await acknowledge(sender, { type: 'start', name: '../escape.exe', size: 1 });
    await acknowledge(sender, Buffer.from([42]));
    await acknowledge(sender, { type: 'end' });
    await waitFor(() => receiver.notices.some((notice) => notice.includes('Unable to create')));
    expect(receiver.downloads).toEqual([]);
    await receiver.session.sendMessage('still connected');
    expect(receiver.messages).toContain('still connected');
    expect(await readdir(testDirectory)).not.toContain('escape.exe');
  });

  it('rejects a source larger than 1 GiB before sending it and keeps the session usable', async () => {
    const path = join(testDirectory, 'oversized.exe');
    const handle = await open(path, 'w');
    await handle.truncate(1024 ** 3 + 1);
    await handle.close();
    const client = await connect();
    await expect(client.session.sendFile(path)).rejects.toThrow('1 GiB');
    await client.session.sendMessage('still usable');
  });

  it('runs the actual CLI send command against the CA-enrolled board', async () => {
    const observer = await connect();
    const result = await promisify(execFile)(
      process.execPath,
      [
        '--import',
        'tsx',
        join(process.cwd(), 'src/cli.ts'),
        'send',
        '--server',
        url,
        '--ca',
        caPath,
        '--message',
        'from command',
      ],
      { cwd: process.cwd(), timeout: 15000 }
    );
    expect(result.stdout).toContain('from command');
    await waitFor(() => observer.messages.includes('from command'));
  });

  it('fails certificate verification without trusting this issuer', async () => {
    const wrong = createCertificateAuthorityToolkit(join(testDirectory, 'other-issuer'));
    const wrongPath = join(testDirectory, 'wrong.crt');
    await writeFile(wrongPath, await wrong.service.initialize());
    await expect(
      createMessageBoardClientToolkit().service.connect(
        { server: url, ca: wrongPath },
        {
          onMessage: () => undefined,
          onNotice: () => undefined,
          onFile: () => undefined,
          onProgress: () => undefined,
        }
      )
    ).rejects.toThrow();
  });

  it('renders received terminal text without escape or control sequences', () => {
    expect(safeTerminalText('hello\u001b[2J\u001b]52;c;YWJj\u0007world\r\b\n👋')).toBe(
      'helloworld\n👋'
    );
  });
});
