import { stdin, stdout } from 'node:process';

import { isCancel, password, select, text } from '@clack/prompts';

import type { PromptOutboundPort } from '../../../app/ports/outbound/prompt.outbound.port.js';
import type {
  PromptSelectRequest,
  PromptTerminalStreams,
  PromptTextRequest,
} from '../../../domain/types/prompt.types.js';

export class ClackPromptAdapter implements PromptOutboundPort {
  private readonly terminal: PromptTerminalStreams;
  public constructor(terminal: PromptTerminalStreams = { input: stdin, output: stdout }) {
    this.terminal = terminal;
  }
  private async read(
    run: (signal: AbortSignal) => ReturnType<typeof text>
  ): Promise<string | undefined> {
    if (
      (this.terminal.input === stdin && !stdin.isTTY) ||
      (this.terminal.output === stdout && !stdout.isTTY)
    ) {
      throw new Error('Interactive mode requires a terminal; use a direct command or --help.');
    }
    const controller = new AbortController();
    const cancel = (): void => {
      controller.abort();
    };
    this.terminal.input.once('end', cancel);
    try {
      if (this.terminal.input.readableEnded) return undefined;
      const result = await run(controller.signal);
      return isCancel(result) ? undefined : result;
    } finally {
      this.terminal.input.off('end', cancel);
    }
  }
  public async select<TValue extends string>(
    request: PromptSelectRequest<TValue>
  ): Promise<TValue | undefined> {
    const result = await this.read((signal) =>
      select<string>({
        ...this.terminal,
        signal,
        message: request.message,
        options: [...request.options],
      })
    );
    return request.options.find((option) => option.value === result)?.value;
  }
  public text(request: PromptTextRequest): Promise<string | undefined> {
    return this.read((signal) =>
      request.hidden
        ? password({ ...this.terminal, signal, message: request.message })
        : text({ ...this.terminal, signal, message: request.message })
    );
  }
}
