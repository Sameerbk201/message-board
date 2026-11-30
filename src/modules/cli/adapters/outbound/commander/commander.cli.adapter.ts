import { Option } from 'commander';
import type { Command } from 'commander';

import type { CliOutboundPort } from '../../../app/ports/outbound/cli.outbound.port.js';
import type { CliCommand } from '../../../domain/types/cli.command.types.js';

export class CommanderCliAdapter implements CliOutboundPort<Command> {
  private readonly program: Command;

  public constructor(program: Command) {
    this.program = program;
  }
  public getProgram(): Command {
    return this.program;
  }
  public registerCommand<TOptions extends object, TResult>(
    definition: CliCommand<TOptions, TResult>
  ): void {
    const command = this.program.command(definition.command).description(definition.description);
    for (const option of definition.options)
      command.addOption(new Option(option.flags, option.description));
    command.action(async (options: TOptions) => {
      await definition.action(options);
    });
  }
  public async parse(args: readonly string[]): Promise<void> {
    await this.program.parseAsync(args, { from: 'user' });
  }
}
