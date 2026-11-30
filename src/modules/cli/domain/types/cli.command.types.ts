export interface CliCommandOption {
  readonly flags: string;
  readonly description: string;
}

export interface CliCommand<TOptions extends object, TResult = void> {
  readonly command: string;
  readonly description: string;
  readonly options: readonly CliCommandOption[];
  readonly action: (options: TOptions) => TResult;
}
