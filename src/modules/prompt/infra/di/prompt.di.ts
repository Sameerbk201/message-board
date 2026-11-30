import { ClackPromptAdapter } from '../../adapters/outbound/clack/clack.prompt.adapter.js';
import { PromptService } from '../../app/services/prompt.service.js';
import type { PromptTerminalStreams } from '../../domain/types/prompt.types.js';

export function createPromptToolkit(terminal?: PromptTerminalStreams) {
  const adapter = new ClackPromptAdapter(terminal);
  return { adapter, service: new PromptService({ prompt: adapter }) };
}
