import { createCertificateAuthorityCommandToolkit } from '../../../certificate-authority/infra/di/certificate-authority.command.di.js';
import { createInteractiveCommandToolkit } from '../../../interactive/infra/di/interactive.command.di.js';
import { createMessageBoardClientCommandToolkit } from '../../../message-board-client/infra/di/message-board-client.command.di.js';
import type { PromptTerminalStreams } from '../../../prompt/domain/types/prompt.types.js';
import { createPromptToolkit } from '../../../prompt/infra/di/prompt.di.js';
import { safeTerminalText } from '../../adapters/outbound/terminal/safe.terminal.text.js';

import { createCliToolkit } from './cli.di.js';

export function configureMessageBoardCli(terminal: PromptTerminalStreams) {
  const cli = createCliToolkit();
  const program = cli.service.getProgram();
  program.description('Message Board terminal client and private CA tools').exitOverride();
  const prompt = createPromptToolkit(terminal);
  const client = createMessageBoardClientCommandToolkit({ prompt: prompt.service, terminal });
  const authority = createCertificateAuthorityCommandToolkit(terminal);
  const menu = createInteractiveCommandToolkit({
    prompt: prompt.service,
    items: [
      { value: 'connect', label: 'Connect to a board', action: () => client.connect({}) },
      { value: 'message', label: 'Send a message', action: () => client.send({}) },
      { value: 'file', label: 'Share a file', action: () => client.sendFile({}) },
    ],
    onError: (error) => {
      terminal.output.write(
        safeTerminalText(error instanceof Error ? error.message : 'Command failed.') + '\n'
      );
    },
  });
  for (const command of client.commands) cli.service.registerCommand(command);
  for (const command of authority.commands) cli.service.registerCommand(command);
  cli.service.registerCommand(menu.command);
  program.option('-i, --interactive', 'Open the interactive menu');
  program.action(async (options: { interactive?: boolean }) => {
    if (options.interactive) await menu.service.run();
    else program.outputHelp();
  });
  return { ...cli, prompt, client, menu };
}
