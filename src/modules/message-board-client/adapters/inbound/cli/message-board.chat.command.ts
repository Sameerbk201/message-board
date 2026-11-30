import { stdout } from 'node:process';
import { createInterface, clearLine, cursorTo } from 'node:readline';

import { safeTerminalText } from '../../../../cli/adapters/outbound/terminal/safe.terminal.text.js';
import type { PromptTerminalStreams } from '../../../../prompt/domain/types/prompt.types.js';
import type { MessageBoardClientInboundPort } from '../../../app/ports/inbound/message-board-client.inbound.port.js';
import type {
  BoardClientEvents,
  BoardClientOptions,
} from '../../../domain/types/message-board-client.types.js';

export async function runBoardChat(
  client: MessageBoardClientInboundPort,
  options: BoardClientOptions,
  terminal: PromptTerminalStreams
): Promise<void> {
  const input = createInterface({
    input: terminal.input,
    output: terminal.output,
    terminal: terminal.output === stdout && stdout.isTTY,
  });
  const write = (message: string): void => {
    if (terminal.output === stdout && stdout.isTTY) {
      clearLine(terminal.output, 0);
      cursorTo(terminal.output, 0);
    }
    terminal.output.write(safeTerminalText(message) + '\n');
    input.prompt(true);
  };
  const events: BoardClientEvents = {
    onMessage: write,
    onNotice: write,
    onFile: (path) => {
      write('Downloaded: ' + path);
    },
    onProgress: (() => {
      const progress = new Map<string, number>();
      return (name: string, bytes: number, total: number): void => {
        const percent = total ? Math.floor((bytes * 100) / total) : 100;
        if (progress.get(name) === percent) return;
        progress.set(name, percent);
        write(name + ': ' + String(percent) + '%');
        if (percent === 100) progress.delete(name);
      };
    })(),
  };
  let session;
  try {
    session = await client.connect(options, events);
  } catch (error) {
    input.close();
    throw error;
  }
  const connection = session;
  let actions = Promise.resolve();
  const stop = (): void => {
    input.close();
    void connection.close();
  };
  input.on('SIGINT', stop);
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  input.on('close', () => {
    void connection.close();
  });
  input.on('line', (line) => {
    if (line === '/leave' || line === '/quit') {
      stop();
      return;
    }
    actions = actions
      .then(async () => {
        if (line === '/help')
          write('Type a message; /file <path> shares a file; /leave disconnects.');
        else if (line.startsWith('/file ')) {
          const path = line.slice(6).trim();
          if (!path) throw new Error('Provide a file path after /file.');
          await connection.sendFile(path);
        } else if (line.trim()) await connection.sendMessage(line);
      })
      .catch((error: unknown) => {
        write(error instanceof Error ? error.message : 'Command failed.');
      });
    input.prompt();
  });
  write('Connected. /file <path> shares a file; /leave disconnects.');
  input.setPrompt('message> ');
  input.prompt();
  try {
    await connection.closed;
    await actions;
  } finally {
    input.close();
    await connection.close();
  }
}
