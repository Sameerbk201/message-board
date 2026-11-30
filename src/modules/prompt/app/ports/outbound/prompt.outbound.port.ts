import type { PromptSelectRequest, PromptTextRequest } from '../../../domain/types/prompt.types.js';

export interface PromptOutboundPort {
  select<TValue extends string>(request: PromptSelectRequest<TValue>): Promise<TValue | undefined>;
  text(request: PromptTextRequest): Promise<string | undefined>;
}
