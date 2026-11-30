import { open, mkdir, link, rm } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';

import {
  FILE_CHUNK_BYTES,
  MAX_FILE_BYTES,
} from '../../../../socket/adapters/outbound/ws/ws.file.transfer.adapter.js';
import type { FileStorageOutboundPort } from '../../../app/ports/outbound/file-storage.outbound.port.js';
import type {
  FileDestination,
  FileSource,
} from '../../../domain/types/message-board-client.types.js';

export class FileSystemFileStorageAdapter implements FileStorageOutboundPort {
  public async source(path: string): Promise<FileSource> {
    const handle = await open(resolve(path), 'r');
    try {
      const metadata = await handle.stat();
      const name = basename(path);
      if (
        !metadata.isFile() ||
        metadata.size > MAX_FILE_BYTES ||
        !Buffer.byteLength(name) ||
        Buffer.byteLength(name) > 255
      ) {
        throw new Error('Choose a regular file up to 1 GiB with a filename up to 255 UTF-8 bytes.');
      }
      const stream = handle.createReadStream({ highWaterMark: FILE_CHUNK_BYTES, autoClose: false });
      return {
        name,
        size: metadata.size,
        chunks: (async function* () {
          for await (const chunk of stream) {
            if (!Buffer.isBuffer(chunk)) throw new Error('Invalid local file data.');
            yield chunk;
          }
        })(),
        close: async () => {
          stream.destroy();
          await handle.close();
        },
      };
    } catch (error) {
      await handle.close();
      throw error;
    }
  }

  public async destination(directory: string, id: string, name: string): Promise<FileDestination> {
    if (
      !/^[a-f0-9-]{36}$/iu.test(id) ||
      !name ||
      name === '.' ||
      name === '..' ||
      name.includes('/') ||
      name.includes('\\') ||
      name.includes(':') ||
      Array.from(name).some((character) => {
        const code = character.codePointAt(0) ?? 0;
        return code < 32 || code === 127;
      }) ||
      Buffer.byteLength(name) > 255
    ) {
      throw new Error('Unsafe incoming filename.');
    }
    const targetDirectory = resolve(directory);
    await mkdir(targetDirectory, { recursive: true, mode: 0o700 });
    const temporary = join(targetDirectory, '.' + id + '.part');
    const target = join(targetDirectory, name);
    const handle = await open(temporary, 'wx', 0o600);
    let closed = false;
    const close = async (): Promise<void> => {
      if (!closed) {
        closed = true;
        await handle.close();
      }
    };
    return {
      write: async (chunk) => {
        if (closed) throw new Error('Download is closed.');
        let offset = 0;
        while (offset < chunk.byteLength) {
          const { bytesWritten } = await handle.write(chunk, offset, chunk.byteLength - offset);
          if (!bytesWritten) throw new Error('Unable to write download.');
          offset += bytesWritten;
        }
      },
      complete: async () => {
        await close();
        try {
          await link(temporary, target);
        } finally {
          await rm(temporary, { force: true });
        }
        return target;
      },
      abort: async () => {
        await close();
        await rm(temporary, { force: true });
      },
    };
  }
}
