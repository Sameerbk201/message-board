import type { PromptSelectRequest, PromptTextRequest } from '../../domain/types/prompt.types.js';
import type { PromptInboundPort } from '../ports/inbound/prompt.inbound.port.js';
import type { PromptOutboundPort } from '../ports/outbound/prompt.outbound.port.js';

export class PromptService implements PromptInboundPort {
  private readonly deps: { readonly prompt: PromptOutboundPort };

  public constructor(deps: { readonly prompt: PromptOutboundPort }) {
    this.deps = deps;
  }
  public select<TValue extends string>(
    request: PromptSelectRequest<TValue>
  ): Promise<TValue | undefined> {
    return this.deps.prompt.select(request);
  }
  public text(request: PromptTextRequest): Promise<string | undefined> {
    return this.deps.prompt.text(request);
  }
}
