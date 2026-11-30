import type { CliCommand } from '../../../domain/types/cli.command.types.js';

export interface CliOutboundPort<TProgram = unknown> {
  getProgram(): TProgram;
  registerCommand<TOptions extends object, TResult>(
    definition: CliCommand<TOptions, TResult>
  ): void;
  parse(args: readonly string[]): Promise<void>;
}
