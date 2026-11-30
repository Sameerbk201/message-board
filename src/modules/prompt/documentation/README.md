# Prompt module

[Documentation index](../../../../README.md)

`PromptInboundPort` exposes text input and typed selection.
`PromptService` delegates to `PromptOutboundPort`; `ClackPromptAdapter` supplies the terminal UI.
`createPromptToolkit()` composes one adapter and service over the supplied terminal streams.

Cancellation or end of input returns `undefined`. Selection uses arrow keys and Enter.
The process terminal must be attached for prompting; direct commands with all required options work
without an interactive prompt. Secret text requests use Clack's masked password input.

[Prompt types](../domain/types/prompt.types.ts) · [Adapter](../adapters/outbound/clack/clack.prompt.adapter.ts)
