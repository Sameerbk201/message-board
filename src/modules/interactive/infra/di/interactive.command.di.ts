import type { CliCommand } from '../../../cli/domain/types/cli.command.types.js';
import { InteractiveMenuService } from '../../app/services/interactive.menu.service.js';

export function createInteractiveCommandToolkit(
  deps: ConstructorParameters<typeof InteractiveMenuService>[0]
) {
  const service = new InteractiveMenuService(deps);
  const command: CliCommand<object, Promise<void>> = {
    command: 'interactive',
    description: 'Open the Message Board menu',
    options: [],
    action: () => service.run(),
  };
  return { service, command };
}
