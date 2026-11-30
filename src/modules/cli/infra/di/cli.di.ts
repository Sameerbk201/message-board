import { Command } from 'commander';

import { CommanderCliAdapter } from '../../adapters/outbound/commander/commander.cli.adapter.js';
import { CliService } from '../../app/services/cli.service.js';

export function createCliToolkit(programName = 'message-board-cli') {
  const adapter = new CommanderCliAdapter(new Command(programName));
  return { adapter, service: new CliService({ cli: adapter }) };
}
