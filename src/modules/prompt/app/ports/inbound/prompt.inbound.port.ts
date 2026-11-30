import type { PromptSelectRequest, PromptTextRequest } from '../../../domain/types/prompt.types.js';

export interface PromptInboundPort {
  select<TValue extends string>(request: PromptSelectRequest<TValue>): Promise<TValue | undefined>;
  text(request: PromptTextRequest): Promise<string | undefined>;
}
