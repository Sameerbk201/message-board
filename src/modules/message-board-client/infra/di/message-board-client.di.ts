import { FileSystemFileStorageAdapter } from '../../adapters/outbound/filesystem/filesystem.file-storage.adapter.js';
import { WsMessageBoardClientAdapter } from '../../adapters/outbound/ws/ws.message-board-client.adapter.js';
import { MessageBoardClientService } from '../../app/services/message-board-client.service.js';

export function createMessageBoardClientToolkit() {
  const storage = new FileSystemFileStorageAdapter();
  const adapter = new WsMessageBoardClientAdapter(storage);
  return { storage, adapter, service: new MessageBoardClientService({ client: adapter }) };
}
