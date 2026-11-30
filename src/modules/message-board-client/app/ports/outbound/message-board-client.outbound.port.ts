import type {
  BoardClientEvents,
  BoardClientOptions,
  BoardClientSession,
} from '../../../domain/types/message-board-client.types.js';

export interface MessageBoardClientOutboundPort {
  connect(options: BoardClientOptions, events: BoardClientEvents): Promise<BoardClientSession>;
}
