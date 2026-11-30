import type { PromptInboundPort } from '../../../prompt/app/ports/inbound/prompt.inbound.port.js';

export interface InteractiveMenuItem {
  readonly value: string;
  readonly label: string;
  readonly action: () => Promise<void>;
}
export class InteractiveMenuService {
  private readonly deps: {
    readonly prompt: PromptInboundPort;
    readonly items: readonly InteractiveMenuItem[];
    readonly onError: (error: unknown) => void;
  };

  public constructor(deps: {
    readonly prompt: PromptInboundPort;
    readonly items: readonly InteractiveMenuItem[];
    readonly onError: (error: unknown) => void;
  }) {
    this.deps = deps;
  }
  public async run(): Promise<void> {
    const items = new Map(this.deps.items.map((item) => [item.value, item]));
    if (items.has('exit') || items.size !== this.deps.items.length)
      throw new Error('Menu values must be unique.');
    for (;;) {
      const choice = await this.deps.prompt.select({
        message: 'Message Board CLI',
        options: [
          { value: 'exit', label: 'Exit' },
          ...this.deps.items.map(({ value, label }) => ({ value, label })),
        ],
      });
      if (!choice || choice === 'exit') return;
      const item = items.get(choice);
      if (!item) throw new Error('Unknown menu action.');
      try {
        await item.action();
      } catch (error) {
        this.deps.onError(error);
      }
    }
  }
}
