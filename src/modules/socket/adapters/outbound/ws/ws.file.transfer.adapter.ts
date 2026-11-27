import { randomUUID } from 'node:crypto';

import type { Logger } from 'pino';
import WebSocket from 'ws';
import type { WebSocketServer } from 'ws';

export const MAX_FILE_BYTES = 1024 * 1024 * 1024;
export const FILE_CHUNK_BYTES = 256 * 1024;
export const FILE_ID_BYTES = 36;

interface FileTransfer {
  readonly id: string;
  readonly size: number;
  readonly recipients: Set<WebSocket>;
  received: number;
}

/** Relay acknowledged chunks without retaining file contents on the server. */
export function registerFileTransferEvents(server: WebSocketServer, logger: Logger): void {
  function relay(transfer: FileTransfer, data: string | Buffer): Promise<void> {
    return Promise.all(
      [...transfer.recipients].map(
        (recipient) =>
          new Promise<void>((resolve) => {
            if (recipient.readyState !== WebSocket.OPEN) {
              transfer.recipients.delete(recipient);
              resolve();
              return;
            }
            if (recipient.bufferedAmount + Buffer.byteLength(data) > 8 * FILE_CHUNK_BYTES) {
              transfer.recipients.delete(recipient);
              recipient.terminate();
              resolve();
              return;
            }
            const timeout = setTimeout(() => {
              transfer.recipients.delete(recipient);
              recipient.terminate();
              resolve();
            }, 30_000);
            recipient.send(data, { binary: Buffer.isBuffer(data) }, (error) => {
              clearTimeout(timeout);
              if (error) {
                logger.error({ err: error }, 'File delivery failed');
                transfer.recipients.delete(recipient);
                recipient.terminate();
              }
              resolve();
            });
          })
      )
    ).then(() => undefined);
  }

  server.on('connection', (client) => {
    let transfer: FileTransfer | undefined;
    let busy = false;

    function abort(): void {
      const interrupted = transfer;
      transfer = undefined;
      if (interrupted) {
        void relay(interrupted, JSON.stringify({ type: 'abort', id: interrupted.id }));
      }
    }

    function invalid(): void {
      abort();
      client.close(1008, 'Invalid file transfer');
    }

    client.on('error', (error) => {
      logger.error({ err: error }, 'File WebSocket error');
    });
    client.on('close', abort);
    client.on('message', (data, isBinary) => {
      if (client.readyState !== WebSocket.OPEN) return;
      if (busy || !Buffer.isBuffer(data)) {
        invalid();
        return;
      }
      busy = true;
      const handle = async (): Promise<void> => {
        let done = false;
        if (isBinary) {
          if (
            !transfer ||
            data.length === 0 ||
            data.length > FILE_CHUNK_BYTES ||
            transfer.received + data.length > transfer.size
          ) {
            invalid();
            return;
          }
          const current = transfer;
          current.received += data.length;
          await relay(current, Buffer.concat([Buffer.from(current.id), data]));
        } else {
          let packet: unknown;
          try {
            packet = JSON.parse(data.toString('utf8')) as unknown;
          } catch {
            invalid();
            return;
          }
          if (!packet || typeof packet !== 'object' || !('type' in packet)) {
            invalid();
            return;
          }
          if (packet.type === 'start') {
            if (
              transfer ||
              !('name' in packet) ||
              typeof packet.name !== 'string' ||
              Buffer.byteLength(packet.name, 'utf8') === 0 ||
              Buffer.byteLength(packet.name, 'utf8') > 255 ||
              !('size' in packet) ||
              typeof packet.size !== 'number' ||
              !Number.isSafeInteger(packet.size) ||
              packet.size < 0 ||
              packet.size > MAX_FILE_BYTES
            ) {
              invalid();
              return;
            }
            transfer = {
              id: randomUUID(),
              size: packet.size,
              received: 0,
              recipients: new Set(server.clients),
            };
            await relay(
              transfer,
              JSON.stringify({
                type: 'start',
                id: transfer.id,
                name: packet.name,
                size: packet.size,
              })
            );
          } else if (packet.type === 'end' && transfer && transfer.received === transfer.size) {
            await relay(transfer, JSON.stringify({ type: 'end', id: transfer.id }));
            done = true;
          } else {
            invalid();
            return;
          }
        }

        if (client.readyState === WebSocket.OPEN) {
          client.send(
            JSON.stringify({ type: 'ack', id: transfer.id, received: transfer.received, done }),
            (error) => {
              if (error) {
                logger.error({ err: error }, 'File acknowledgement failed');
                client.terminate();
              }
            }
          );
          if (done) transfer = undefined;
        }
      };
      void handle()
        .catch((error: unknown) => {
          logger.error({ err: error }, 'File transfer failed');
          abort();
          client.close(1011, 'File transfer failed');
        })
        .finally(() => {
          busy = false;
        });
    });
  });
  server.on('error', (error) => {
    logger.error({ err: error }, 'File WebSocket server error');
  });
}
