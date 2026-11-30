# Interactive module

[Documentation index](../../../../README.md) · [CLI guide](../../../../documentation/cli/README.md)

`InteractiveMenuService` receives a prompt port, menu items, and an error display callback.
It runs one action at a time, then returns to the menu. Exit or cancellation ends the loop.
Item values must be unique, and `exit` is reserved.

`createInteractiveCommandToolkit()` exposes the service and the `interactive` command.
The composition root also supports `-i` and `--interactive`.

Connect enters live chat; leaving that connection returns to the menu.
The command and menu paths use the same client service.
