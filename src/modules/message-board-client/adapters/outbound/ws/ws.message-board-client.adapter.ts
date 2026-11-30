import { once } from 'node:events';

import WebSocket from 'ws';
import { z } from 'zod';

import { loadClientCaCertificate } from '../../../../certificate-authority/infra/configs/client.ca.certificate.js';
import {
  FILE_CHUNK_BYTES,
  FILE_ID_BYTES,
  MAX_FILE_BYTES,
} from '../../../../socket/adapters/outbound/ws/ws.file.transfer.adapter.js';
import type { FileStorageOutboundPort } from '../../../app/ports/outbound/file-storage.outbound.port.js';
import type { MessageBoardClientOutboundPort } from '../../../app/ports/outbound/message-board-client.outbound.port.js';
import type {
  BoardClientEvents,
  BoardClientOptions,
  BoardClientSession,
  FileDestination,
} from '../../../domain/types/message-board-client.types.js';

const identity = z.uuid();
const count = z.number().int().min(0).max(MAX_FILE_BYTES);
const controlSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('start'), id: identity, name: z.string().min(1), size: count }),
  z.object({ type: z.literal('ack'), id: identity, received: count, done: z.boolean() }),
  z.object({ type: z.literal('end'), id: identity }),
  z.object({ type: z.literal('abort'), id: identity }),
]);

interface IncomingFile {
  readonly id: string;
  readonly name: string;
  readonly size: number;
  received: number;
  announced: boolean;
  skipped: boolean;
  destination: FileDestination | undefined;
}
interface PendingFileAck {
  readonly expected: number;
  readonly done: boolean;
  readonly id: string | undefined;
  readonly resolve: (id: string) => void;
  readonly reject: (error: Error) => void;
  readonly timeout: ReturnType<typeof setTimeout>;
}

export class WsMessageBoardClientAdapter implements MessageBoardClientOutboundPort {
  private readonly storage: FileStorageOutboundPort;

  public constructor(storage: FileStorageOutboundPort) {
    this.storage = storage;
  }

  public async connect(
    options: BoardClientOptions,
    events: BoardClientEvents
  ): Promise<BoardClientSession> {
    const ca = await loadClientCaCertificate(options.ca);
    const target = new URL(options.server);
    target.protocol = 'wss:';
    target.pathname = '/api/message-board';
    const text = new WebSocket(target, { ca, handshakeTimeout: 10000, maxPayload: 64 * 1024 });
    target.pathname += '/files';
    const files = new WebSocket(target, {
      ca,
      handshakeTimeout: 10000,
      maxPayload: FILE_CHUNK_BYTES + FILE_ID_BYTES,
    });
    const incoming = new Map<string, IncomingFile>();
    const outgoingText = new Set<{
      message: string;
      resolve: () => void;
      reject: (error: Error) => void;
      timeout: ReturnType<typeof setTimeout>;
    }>();
    let pending: PendingFileAck | undefined;
    let outgoingId: string | undefined;
    let uploading = false;
    let packetQueue = Promise.resolve();
    let queued = 0;
    let ending = false;
    let finish = (): void => undefined;
    const closed = new Promise<void>((resolve) => {
      finish = resolve;
    });

    const rejectPending = (error: Error): void => {
      if (pending) {
        clearTimeout(pending.timeout);
        pending.reject(error);
        pending = undefined;
      }
      for (const item of outgoingText) {
        clearTimeout(item.timeout);
        item.reject(error);
      }
      outgoingText.clear();
    };
    const shutdown = (): void => {
      if (ending) return;
      ending = true;
      rejectPending(new Error('Board connection closed.'));
      for (const socket of [text, files]) {
        if (socket.readyState < WebSocket.CLOSING) socket.close(1000, 'Left board');
      }
      const timeout = setTimeout(() => {
        text.terminate();
        files.terminate();
      }, 2000);
      void Promise.all([
        text.readyState === WebSocket.CLOSED
          ? Promise.resolve()
          : once(text, 'close').catch(() => undefined),
        files.readyState === WebSocket.CLOSED
          ? Promise.resolve()
          : once(files, 'close').catch(() => undefined),
        packetQueue,
      ]).then(async () => {
        clearTimeout(timeout);
        await Promise.allSettled(
          [...incoming.values()].map(async (file) => {
            await file.destination?.abort();
          })
        );
        incoming.clear();
        finish();
      });
    };
    for (const socket of [text, files]) {
      socket.on('error', (error) => {
        events.onNotice(error.message);
        shutdown();
      });
      socket.on('close', shutdown);
    }
    text.on('message', (raw, binary) => {
      if (binary || !Buffer.isBuffer(raw)) {
        shutdown();
        return;
      }
      const message = raw.toString('utf8');
      const own = [...outgoingText].find((item) => item.message === message);
      if (own) {
        clearTimeout(own.timeout);
        outgoingText.delete(own);
        own.resolve();
      }
      events.onMessage(message);
    });

    const prepareDownload = async (id: string): Promise<void> => {
      const entry = incoming.get(id);
      if (!entry) return;
      if (entry.announced || entry.id === outgoingId) return;
      entry.announced = true;
      if (!options.receiveDirectory) {
        entry.skipped = true;
        events.onNotice('Incoming file skipped (receiving is disabled): ' + entry.name);
        return;
      }
      try {
        entry.destination = await this.storage.destination(
          options.receiveDirectory,
          entry.id,
          entry.name
        );
      } catch {
        entry.skipped = true;
        events.onNotice('Unable to create download: ' + entry.name);
      }
    };
    const handleFile = async (raw: Buffer, binary: boolean): Promise<void> => {
      if (binary) {
        if (raw.length <= FILE_ID_BYTES) throw new Error('Invalid incoming file chunk.');
        const id = raw.subarray(0, FILE_ID_BYTES).toString('utf8');
        const entry = incoming.get(id);
        if (!entry) return;
        const chunk = raw.subarray(FILE_ID_BYTES);
        if (chunk.length > FILE_CHUNK_BYTES || entry.received + chunk.length > entry.size)
          throw new Error('Invalid incoming file size.');
        entry.received += chunk.length;
        if (id !== outgoingId) {
          await prepareDownload(entry.id);
          try {
            await entry.destination?.write(chunk);
          } catch {
            await entry.destination?.abort();
            entry.destination = undefined;
            entry.skipped = true;
            events.onNotice('Download failed: ' + entry.name);
          }
          if (!entry.skipped) events.onProgress(entry.name, entry.received, entry.size);
        }
        return;
      }
      const packet = controlSchema.parse(JSON.parse(raw.toString('utf8')));
      if (packet.type === 'ack') {
        if (!pending) throw new Error('Unexpected file acknowledgement.');
        const current = pending;
        if (
          packet.received !== current.expected ||
          packet.done !== current.done ||
          (current.id && current.id !== packet.id)
        ) {
          throw new Error('Invalid file acknowledgement.');
        }
        pending = undefined;
        clearTimeout(current.timeout);
        current.resolve(packet.id);
      } else if (packet.type === 'start') {
        if (Buffer.byteLength(packet.name) > 255 || incoming.has(packet.id))
          throw new Error('Invalid file metadata.');
        if (incoming.size >= 100) {
          events.onNotice('Incoming transfer limit reached.');
          return;
        }
        incoming.set(packet.id, {
          ...packet,
          received: 0,
          announced: false,
          skipped: false,
          destination: undefined,
        });
      } else {
        const entry = incoming.get(packet.id);
        if (!entry) return;
        if (packet.type === 'abort') {
          await entry.destination?.abort();
          events.onNotice('Transfer interrupted: ' + entry.name);
          incoming.delete(packet.id);
        } else {
          if (entry.received !== entry.size) {
            await entry.destination?.abort();
            throw new Error('Incomplete file.');
          }
          if (entry.id !== outgoingId) {
            await prepareDownload(entry.id);
            if (entry.destination) {
              try {
                events.onFile(await entry.destination.complete());
              } catch {
                await entry.destination.abort();
                events.onNotice(
                  'Download not saved; the filename may already exist: ' + entry.name
                );
              }
            }
          }
          incoming.delete(packet.id);
        }
      }
    };
    files.on('message', (raw, binary) => {
      files.pause();
      queued += 1;
      packetQueue = packetQueue
        .then(async () => {
          if (!Buffer.isBuffer(raw)) throw new Error('Invalid file packet.');
          await handleFile(raw, binary);
        })
        .catch((error: unknown) => {
          events.onNotice(error instanceof Error ? error.message : 'File transfer failed.');
          shutdown();
        })
        .finally(() => {
          queued -= 1;
          if (!queued && !ending) files.resume();
        });
    });
    try {
      await Promise.all([once(text, 'open'), once(files, 'open')]);
    } catch (error) {
      text.terminate();
      files.terminate();
      shutdown();
      throw error;
    }

    const filePacket = (
      data: string | Uint8Array,
      expected: number,
      id?: string,
      done = false
    ): Promise<string> =>
      new Promise((resolve, reject) => {
        if (ending || files.readyState !== WebSocket.OPEN) {
          reject(new Error('Board connection is closed.'));
          return;
        }
        const timeout = setTimeout(() => {
          rejectPending(new Error('File transfer timed out.'));
          shutdown();
        }, 60000);
        pending = { expected, done, id, resolve, reject, timeout };
        files.send(data, (error) => {
          if (error) {
            rejectPending(error);
            shutdown();
          }
        });
      });

    return {
      closed,
      sendMessage: (message) =>
        new Promise<void>((resolve, reject) => {
          if (ending || text.readyState !== WebSocket.OPEN) {
            reject(new Error('Board connection is closed.'));
            return;
          }
          if (!message.trim() || Buffer.byteLength(message) > 64 * 1024) {
            reject(new Error('Messages must be non-blank text up to 64 KiB.'));
            return;
          }
          const item = {
            message,
            resolve,
            reject,
            timeout: setTimeout(() => {
              outgoingText.delete(item);
              reject(new Error('Message acknowledgement timed out.'));
            }, 10000),
          };
          outgoingText.add(item);
          text.send(message, (error) => {
            if (error) {
              clearTimeout(item.timeout);
              outgoingText.delete(item);
              reject(error);
            }
          });
        }),
      sendFile: async (path) => {
        if (uploading) throw new Error('A file is already sending.');
        uploading = true;
        let source;
        let started = false;
        try {
          source = await this.storage.source(path);
          outgoingId = await filePacket(
            JSON.stringify({ type: 'start', name: source.name, size: source.size }),
            0
          );
          started = true;
          let bytes = 0;
          for await (const chunk of source.chunks) {
            bytes += chunk.length;
            if (bytes > source.size || chunk.length > FILE_CHUNK_BYTES)
              throw new Error('The local file changed during transfer.');
            await filePacket(chunk, bytes, outgoingId);
            events.onProgress(source.name, bytes, source.size);
          }
          if (bytes !== source.size) throw new Error('The local file changed during transfer.');
          await filePacket(JSON.stringify({ type: 'end' }), bytes, outgoingId, true);
        } catch (error) {
          if (started) shutdown();
          throw error;
        } finally {
          await source?.close();
          outgoingId = undefined;
          uploading = false;
        }
      },
      close: async () => {
        shutdown();
        await closed;
      },
    };
  }
}
