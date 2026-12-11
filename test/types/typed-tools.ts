// Type-level tests for generated tool names and inputs (checked by `npm run typecheck`, not vitest)
import { cmd, commandClass, Commands, tool, ToolArgs } from 'vscode-command-kit';

declare module 'vscode-command-kit' {
    interface ContributedCommands {
        'test.getApp': true;
    }
    interface ContributedTools {
        'test_getApp': { bundleId: string; version?: string };
    }
}

@commandClass
export class TypedTools extends Commands {
    @cmd('test.getApp')
    @tool('test_getApp', { confirm: input => `Download ${input.bundleId}?` })
    getApp(args: ToolArgs<'test_getApp'>) {
        const bundleId: string = args.bundleId;
        const version: string | undefined = args.version;
        // @ts-expect-error: not in the input schema
        args.platform;
        return { bundleId, version, invokedBy: args.invokedBy };
    }

    // @ts-expect-error: not declared in commands.jsonc
    @tool('test_undeclared') undeclared() {}

    // @ts-expect-error: bundleId is a string
    @tool('test_getApp', { invocationMessage: input => input.bundleId * 2 }) wrongType() {}
}
