import * as vscode from 'vscode';
import type { CommandId } from './types';

export { cmd, commandClass, status, tool } from './decorators';
export type { CommandDecorator, StatusDecorator } from './decorators';
export { Commands } from './commands';
export type {
    CmdArgs,
    CommandDrift,
    CommandId,
    CommandOptions,
    ContributedCommands,
    InitOptions,
    ProgressLocationName,
    ProgressOptions,
    StatusBarItemOptions,
    ToolArgs,
    ToolConfirmation,
    ToolInput,
    ToolName,
    ToolOptions,
    ContributedTools,
} from './types';

/** Run a command and return its result. Autocompletes the command IDs declared in commands.jsonc. */
export function execute<T = unknown>(id: CommandId | (string & {}), ...args: unknown[]): Thenable<T> {
    return vscode.commands.executeCommand<T>(id, ...args);
}

