export interface BoardClientOptions {
  readonly server: string;
  readonly ca?: string;
  readonly receiveDirectory?: string;
}
export interface BoardClientEvents {
  onMessage(message: string): void;
  onNotice(message: string): void;
  onFile(path: string): void;
  onProgress(name: string, bytes: number, total: number): void;
}
export interface BoardClientSession {
  readonly closed: Promise<void>;
  sendMessage(message: string): Promise<void>;
  sendFile(path: string): Promise<void>;
  close(): Promise<void>;
}
export interface FileSource {
  readonly name: string;
  readonly size: number;
  readonly chunks: AsyncIterable<Uint8Array>;
  close(): Promise<void>;
}
export interface FileDestination {
  write(chunk: Uint8Array): Promise<void>;
  complete(): Promise<string>;
  abort(): Promise<void>;
}
