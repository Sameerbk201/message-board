import { stdin, stdout, stderr } from 'node:process';
import { isSea } from 'node:sea';
import { pathToFileURL } from 'node:url';

import { CommanderError } from 'commander';

import { safeTerminalText } from './modules/cli/adapters/outbound/terminal/safe.terminal.text.js';
import { configureMessageBoardCli } from './modules/cli/infra/di/message-board.cli.di.js';

export async function runCli(args: readonly string[]): Promise<void> {
  await configureMessageBoardCli({ input: stdin, output: stdout }).service.parse(args);
}

const entry = process.argv[1];
if (isSea() || (entry !== undefined && import.meta.url === pathToFileURL(entry).href)) {
  void runCli(process.argv.slice(2)).catch((error: unknown) => {
    if (error instanceof CommanderError) {
      process.exitCode = error.exitCode;
      return;
    }
    stderr.write(
      safeTerminalText(error instanceof Error ? error.message : 'CLI command failed.') + '\n'
    );
    process.exitCode = 1;
  });
}
