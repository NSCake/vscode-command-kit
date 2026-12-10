// Type-level tests for generated command IDs (checked by `npm run typecheck`, not vitest)
import { cmd, commandClass, Commands, execute } from 'vscode-command-kit';

declare module 'vscode-command-kit' {
    interface ContributedCommands {
        'test.declared': true;
    }
}

@commandClass
export class Typed extends Commands {
    @cmd('test.declared') declared() {}

    // @ts-expect-error: not declared in commands.jsonc
    @cmd('test.undeclared') undeclared() {}

    @cmd('test.internal', { internal: true }) internal() {}
}

execute('test.declared');
execute('workbench.action.reloadWindow');
