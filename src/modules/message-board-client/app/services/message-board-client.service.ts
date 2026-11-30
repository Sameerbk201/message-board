import type {
  BoardClientEvents,
  BoardClientOptions,
  BoardClientSession,
} from '../../domain/types/message-board-client.types.js';
import type { MessageBoardClientInboundPort } from '../ports/inbound/message-board-client.inbound.port.js';
import type { MessageBoardClientOutboundPort } from '../ports/outbound/message-board-client.outbound.port.js';

export class MessageBoardClientService implements MessageBoardClientInboundPort {
  private readonly deps: { readonly client: MessageBoardClientOutboundPort };

  public constructor(deps: { readonly client: MessageBoardClientOutboundPort }) {
    this.deps = deps;
  }
  public connect(
    options: BoardClientOptions,
    events: BoardClientEvents
  ): Promise<BoardClientSession> {
    const url = new URL(options.server);
    if (
      !['https:', 'wss:'].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      !['/', '/api/message-board', '/api/message-board/'].includes(url.pathname)
    ) {
      throw new Error('Use an HTTPS/WSS board URL without credentials, a query, or a fragment.');
    }
    return this.deps.client.connect(options, events);
  }
}
