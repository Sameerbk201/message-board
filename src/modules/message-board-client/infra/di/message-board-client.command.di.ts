import { safeTerminalText } from '../../../cli/adapters/outbound/terminal/safe.terminal.text.js';
import type { CliCommand } from '../../../cli/domain/types/cli.command.types.js';
import type { PromptInboundPort } from '../../../prompt/app/ports/inbound/prompt.inbound.port.js';
import type { PromptTerminalStreams } from '../../../prompt/domain/types/prompt.types.js';
import { runBoardChat } from '../../adapters/inbound/cli/message-board.chat.command.js';
import type {
  BoardClientEvents,
  BoardClientOptions,
} from '../../domain/types/message-board-client.types.js';

import { createMessageBoardClientToolkit } from './message-board-client.di.js';

export interface MessageBoardClientCommandOptions {
  readonly server?: string;
  readonly ca?: string;
  readonly receiveDir?: string;
  readonly message?: string;
  readonly file?: string;
}
export function createMessageBoardClientCommandToolkit(deps: {
  readonly prompt: PromptInboundPort;
  readonly terminal: PromptTerminalStreams;
}) {
  const toolkit = createMessageBoardClientToolkit();
  const output = (message: string): void => {
    deps.terminal.output.write(safeTerminalText(message) + '\n');
  };
  const events: BoardClientEvents = {
    onMessage: output,
    onNotice: output,
    onFile: (path) => {
      output('Downloaded: ' + path);
    },
    onProgress: () => undefined,
  };
  const settings = async (
    options: MessageBoardClientCommandOptions,
    receive: boolean
  ): Promise<BoardClientOptions | undefined> => {
    const server =
      options.server ?? (await deps.prompt.text({ message: 'Server URL (https://host:port)' }));
    if (!server) return undefined;
    let receiveDirectory = options.receiveDir;
    if (receive && receiveDirectory === undefined && !options.server) {
      const answer = await deps.prompt.text({
        message: 'Receive files in directory (blank disables downloads)',
      });
      if (answer === undefined) return undefined;
      receiveDirectory = answer || undefined;
    }
    return {
      server,
      ...(options.ca ? { ca: options.ca } : {}),
      ...(receiveDirectory ? { receiveDirectory } : {}),
    };
  };
  const connect = async (options: MessageBoardClientCommandOptions): Promise<void> => {
    const config = await settings(options, true);
    if (config) await runBoardChat(toolkit.service, config, deps.terminal);
  };
  const send = async (options: MessageBoardClientCommandOptions): Promise<void> => {
    const config = await settings(options, false);
    if (!config) return;
    const message = options.message ?? (await deps.prompt.text({ message: 'Message' }));
    if (message === undefined) return;
    const session = await toolkit.service.connect(config, events);
    try {
      await session.sendMessage(message);
    } finally {
      await session.close();
    }
  };
  const sendFile = async (options: MessageBoardClientCommandOptions): Promise<void> => {
    const config = await settings(options, false);
    if (!config) return;
    const file = options.file ?? (await deps.prompt.text({ message: 'File path' }));
    if (!file) return;
    const session = await toolkit.service.connect(config, events);
    try {
      await session.sendFile(file);
      output('File shared.');
    } finally {
      await session.close();
    }
  };
  const common = [
    { flags: '-s, --server <url>', description: 'HTTPS/WSS Message Board address' },
    { flags: '--ca <path>', description: 'Override the bundled public CA certificate' },
  ];
  const commands: CliCommand<MessageBoardClientCommandOptions, Promise<void>>[] = [
    {
      command: 'connect',
      description: 'Join a live board in the terminal',
      options: [
        ...common,
        {
          flags: '--receive-dir <directory>',
          description: 'Stream incoming files into this directory',
        },
      ],
      action: connect,
    },
    {
      command: 'send',
      description: 'Send one message and disconnect',
      options: [...common, { flags: '-m, --message <text>', description: 'Message to send' }],
      action: send,
    },
    {
      command: 'send-file',
      description: 'Stream a file up to 1 GiB to the board',
      options: [...common, { flags: '-f, --file <path>', description: 'File to share' }],
      action: sendFile,
    },
  ];
  return { ...toolkit, commands, connect, send, sendFile };
}
