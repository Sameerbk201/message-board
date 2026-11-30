import type { Readable, Writable } from 'node:stream';

export interface PromptTerminalStreams {
  readonly input: Readable;
  readonly output: Writable;
}
export interface PromptTextRequest {
  readonly message: string;
  readonly hidden?: boolean;
}
export interface PromptSelectRequest<TValue extends string> {
  readonly message: string;
  readonly options: readonly [
    { readonly value: TValue; readonly label: string },
    ...{ readonly value: TValue; readonly label: string }[],
  ];
}
