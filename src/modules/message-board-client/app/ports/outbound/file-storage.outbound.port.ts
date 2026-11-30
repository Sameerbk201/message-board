import type {
  FileDestination,
  FileSource,
} from '../../../domain/types/message-board-client.types.js';

export interface FileStorageOutboundPort {
  source(path: string): Promise<FileSource>;
  destination(directory: string, id: string, name: string): Promise<FileDestination>;
}
