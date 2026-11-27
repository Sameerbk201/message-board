import { createHash } from 'node:crypto';
import { on, once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';

import { startServer } from '../../../../server.js';
import type { ServerInstance } from '../../../../server.js';
import { SELF_SIGNED_TLS_DIRECTORY } from '../../../application/infra/configs/self-signed.tls.js';
import {
  FILE_CHUNK_BYTES,
  FILE_ID_BYTES,
  MAX_FILE_BYTES,
} from '../../adapters/outbound/ws/ws.file.transfer.adapter.js';

interface Control {
  type: string;
  id: string;
  received?: number;
  done?: boolean;
}

describe('Chunked file transfers', () => {
  let instance: ServerInstance;
  let url: string;
  let certificate: Buffer;
  const clients: WebSocket[] = [];

  beforeEach(async () => {
    instance = await startServer({ port: 0 });
    const address = instance.httpServer.address();
    if (!address || typeof address === 'string') throw new Error('Expected a TCP address.');
    url = 'wss://127.0.0.1:' + String(address.port) + '/api/message-board/files';
    certificate = await readFile(join(SELF_SIGNED_TLS_DIRECTORY, 'server.crt'));
  });

  afterEach(async () => {
    for (const client of clients) client.terminate();
    clients.length = 0;
    await instance.stop();
  });

  async function connect(path = url): Promise<WebSocket> {
    const client = new WebSocket(path, { ca: certificate });
    clients.push(client);
    await once(client, 'open');
    return client;
  }

  async function control(client: WebSocket, type: string): Promise<Control> {
    const packets = on(client, 'message', { signal: AbortSignal.timeout(10000) });
    try {
      for await (const [data, binary] of packets) {
        if (binary) continue;
        const packet = JSON.parse(String(data)) as Control;
        if (packet.type === type) return packet;
      }
    } finally {
      await packets.return?.();
    }
    throw new Error('File connection ended without ' + type);
  }

  function send(client: WebSocket, data: Buffer | Record<string, unknown>): Promise<Control> {
    const acknowledged = control(client, 'ack');
    client.send(Buffer.isBuffer(data) ? data : JSON.stringify(data));
    return acknowledged;
  }

  it.each(['installer.exe', 'package.deb', 'archive.zip', 'unknown.custom'])(
    'relays opaque bytes for %s and keeps them separate from text messages',
    async (name) => {
      const sender = await connect();
      const receiver = await connect();
      const text = await connect(url.replace('/files', ''));
      const textMessages: unknown[] = [];
      text.on('message', (data) => textMessages.push(data));
      const payload = Buffer.from([0x4d, 0x5a, 0, 255, 13, 10, 0]);
      const started = control(receiver, 'start');
      const ack = await send(sender, { type: 'start', name, size: payload.length });
      expect((await started).id).toBe(ack.id);

      const received = once(receiver, 'message');
      const echoed = once(sender, 'message');
      expect(await send(sender, payload)).toMatchObject({ received: payload.length, done: false });
      for (const [data] of await Promise.all([received, echoed])) {
        expect(data).toEqual(Buffer.concat([Buffer.from(ack.id), payload]));
      }
      const ended = control(receiver, 'end');
      expect(await send(sender, { type: 'end' })).toMatchObject({
        id: ack.id,
        received: payload.length,
        done: true,
      });
      expect((await ended).id).toBe(ack.id);
      expect(textMessages).toEqual([]);
    }
  );

  it('transfers an actual 1 GiB file in bounded chunks with identical received bytes', async () => {
    const sender = await connect();
    const receiver = await connect();
    const chunk = Buffer.alloc(FILE_CHUNK_BYTES, 0xa5);
    const expectedHash = createHash('sha256');
    const receivedHash = createHash('sha256');
    let bytes = 0;
    let malformed = false;
    let id = '';
    receiver.on('message', (data, binary) => {
      if (!binary || !Buffer.isBuffer(data)) return;
      if (
        data.length > FILE_ID_BYTES + FILE_CHUNK_BYTES ||
        data.subarray(0, FILE_ID_BYTES).toString() !== id
      ) {
        malformed = true;
      }
      const payload = data.subarray(FILE_ID_BYTES);
      receivedHash.update(payload);
      bytes += payload.length;
    });
    const start = await send(sender, { type: 'start', name: 'large.exe', size: MAX_FILE_BYTES });
    id = start.id;
    for (let offset = 0; offset < MAX_FILE_BYTES; offset += chunk.length) {
      expectedHash.update(chunk);
      const ack = await send(sender, chunk);
      if (ack.received !== offset + chunk.length)
        throw new Error('Incorrect byte acknowledgement.');
    }
    const ended = control(receiver, 'end');
    expect(await send(sender, { type: 'end' })).toMatchObject({
      id,
      received: MAX_FILE_BYTES,
      done: true,
    });
    await ended;
    expect(bytes).toBe(1024 * 1024 * 1024);
    expect(malformed).toBe(false);
    expect(receivedHash.digest('hex')).toBe(expectedHash.digest('hex'));
  }, 60000);

  it('accepts empty files and consecutive transfers on the same connection', async () => {
    const client = await connect();
    const first = await send(client, { type: 'start', name: 'empty.deb', size: 0 });
    expect(await send(client, { type: 'end' })).toMatchObject({ id: first.id, done: true });
    const next = await send(client, { type: 'start', name: 'another.exe', size: 1 });
    expect(next.id).not.toBe(first.id);
    await send(client, Buffer.from([42]));
    expect(await send(client, { type: 'end' })).toMatchObject({ received: 1, done: true });
  });

  it.each([
    { name: 'too-big.exe', size: MAX_FILE_BYTES + 1 },
    { name: '', size: 1 },
    { name: '👋'.repeat(64), size: 1 },
    { name: 'negative.deb', size: -1 },
    { name: 'fraction.exe', size: 1.5 },
    { name: 'wrong.deb', size: '1' },
  ])('rejects invalid metadata before receiving file data: %j', async (metadata) => {
    const client = await connect();
    const closed = once(client, 'close');
    client.send(JSON.stringify({ type: 'start', ...metadata }));
    expect((await closed)[0]).toBe(1008);
  });

  it('rejects binary data before metadata', async () => {
    const client = await connect();
    const closed = once(client, 'close');
    client.send(Buffer.from([1, 2, 3]));
    expect((await closed)[0]).toBe(1008);
  });

  it('rejects malformed control messages', async () => {
    const client = await connect();
    const closed = once(client, 'close');
    client.send('{invalid');
    expect((await closed)[0]).toBe(1008);
  });

  it('limits each incoming chunk instead of allowing a giant WebSocket frame', async () => {
    const client = await connect();
    await send(client, { type: 'start', name: 'large.deb', size: MAX_FILE_BYTES });
    const closed = once(client, 'close');
    client.send(Buffer.alloc(FILE_CHUNK_BYTES + 1));
    expect((await closed)[0]).toBe(1009);
  });

  it('rejects bytes exceeding the declared file size', async () => {
    const client = await connect();
    await send(client, { type: 'start', name: 'small.exe', size: 1 });
    const closed = once(client, 'close');
    client.send(Buffer.from([1, 2]));
    expect((await closed)[0]).toBe(1008);
  });

  it('rejects an end marker before all declared bytes arrive', async () => {
    const client = await connect();
    await send(client, { type: 'start', name: 'partial.deb', size: 2 });
    await send(client, Buffer.from([1]));
    const closed = once(client, 'close');
    client.send(JSON.stringify({ type: 'end' }));
    expect((await closed)[0]).toBe(1008);
  });

  it('notifies recipients when the sender disconnects during a transfer', async () => {
    const sender = await connect();
    const receiver = await connect();
    const started = control(receiver, 'start');
    const ack = await send(sender, { type: 'start', name: 'partial.exe', size: MAX_FILE_BYTES });
    await started;
    await send(sender, Buffer.from([1, 2, 3]));
    const aborted = control(receiver, 'abort');
    sender.close();
    expect((await aborted).id).toBe(ack.id);
    expect(receiver.readyState).toBe(WebSocket.OPEN);
  });

  it('uses distinct transfer IDs for simultaneous senders with the same filename', async () => {
    const left = await connect();
    const right = await connect();
    const receiver = await connect();
    const chunks = new Map<string, Buffer>();
    receiver.on('message', (data, binary) => {
      if (binary && Buffer.isBuffer(data)) {
        chunks.set(data.subarray(0, FILE_ID_BYTES).toString(), data.subarray(FILE_ID_BYTES));
      }
    });
    const [a, b] = await Promise.all([
      send(left, { type: 'start', name: 'same.exe', size: 1 }),
      send(right, { type: 'start', name: 'same.exe', size: 1 }),
    ]);
    expect(a.id).not.toBe(b.id);
    await Promise.all([send(left, Buffer.from([1])), send(right, Buffer.from([2]))]);
    const ended = control(receiver, 'end');
    await send(left, { type: 'end' });
    await ended;
    const nextEnd = control(receiver, 'end');
    await send(right, { type: 'end' });
    await nextEnd;
    expect(chunks.get(a.id)).toEqual(Buffer.from([1]));
    expect(chunks.get(b.id)).toEqual(Buffer.from([2]));
  });

  it('does not send partial files to clients joining midway through a transfer', async () => {
    const sender = await connect();
    const first = await send(sender, { type: 'start', name: 'already-started.exe', size: 2 });
    await send(sender, Buffer.from([1]));
    const newcomer = await connect();
    const seen: string[] = [];
    newcomer.on('message', (data, binary) => {
      if (Buffer.isBuffer(data)) {
        seen.push(binary ? 'binary' : (JSON.parse(data.toString('utf8')) as Control).id);
      }
    });
    await send(sender, Buffer.from([2]));
    await send(sender, { type: 'end' });
    const next = await send(sender, { type: 'start', name: 'fresh.deb', size: 0 });
    const ended = control(newcomer, 'end');
    await send(sender, { type: 'end' });
    await ended;
    expect(seen).not.toContain(first.id);
    expect(seen).not.toContain('binary');
    expect(seen).toEqual([next.id, next.id]);
  });
});
