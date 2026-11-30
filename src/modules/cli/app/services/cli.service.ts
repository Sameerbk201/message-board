import type { CliCommand } from '../../domain/types/cli.command.types.js';
import type { CliInboundPort } from '../ports/inbound/cli.inbound.port.js';
import type { CliOutboundPort } from '../ports/outbound/cli.outbound.port.js';

export class CliService<TProgram> implements CliInboundPort<TProgram> {
  private readonly deps: { readonly cli: CliOutboundPort<TProgram> };

  public constructor(deps: { readonly cli: CliOutboundPort<TProgram> }) {
    this.deps = deps;
  }
  public getProgram(): TProgram {
    return this.deps.cli.getProgram();
  }
  public registerCommand<TOptions extends object, TResult>(
    definition: CliCommand<TOptions, TResult>
  ): void {
    this.deps.cli.registerCommand(definition);
  }
  public parse(args: readonly string[]): Promise<void> {
    return this.deps.cli.parse(args);
  }
}
