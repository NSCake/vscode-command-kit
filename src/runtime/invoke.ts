import * as vscode from 'vscode';
import { buildCmdArgs, buildToolArgs } from './args';
import { CommandRegistration, instanceOf, outputChannel, state, ToolRegistration } from './state';
import type { ProgressOptions } from './types';

const kMaxInlineErrorLength = 200;

function progressLocation(location: ProgressOptions['location']): vscode.ProgressOptions['location'] {
    switch (location) {
        case undefined:
        case 'notification':
            return vscode.ProgressLocation.Notification;
        case 'window':
            return vscode.ProgressLocation.Window;
        case 'scm':
            return vscode.ProgressLocation.SourceControl;
        default:
            return location;
    }
}

function isCancellation(error: unknown): boolean {
    return error instanceof vscode.CancellationError
        || (error instanceof Error && error.name === 'Canceled');
}

function reportError(error: unknown, registration: CommandRegistration) {
    const { id } = registration;
    const title = state.titles.get(id) ?? id;

    if (state.options.onError) {
        state.options.onError(error, { id, title });
        return;
    }

    const message = error instanceof Error ? error.message : String(error);
    const details = error instanceof Error ? error.stack ?? message : message;
    const channel = outputChannel();
    channel.error(`Command '${id}' failed: ${details}`);

    if (message && message.length <= kMaxInlineErrorLength && !message.includes('\n')) {
        vscode.window.showErrorMessage(message);
    } else {
        vscode.window.showErrorMessage(`${title} failed. See the output for details.`, 'Show Output')
            .then(choice => choice && channel.show(true));
    }
}

/** The object a registered method is called on, and the method */
function methodOf(registration: CommandRegistration | ToolRegistration) {
    const target: any = registration.isStatic ? registration.owner : instanceOf(registration.owner!);
    return { target, method: target[registration.key] as (...args: any[]) => unknown };
}

/** Call a `@cmd` method the way VS Code would, with progress and error handling */
export async function invoke(registration: CommandRegistration, supplied: any[]): Promise<unknown> {
    const { target, method } = methodOf(registration);
    const args = buildCmdArgs(supplied);

    const { progress } = registration.options;
    let token: vscode.CancellationToken | undefined;

    try {
        if (!progress) {
            return await method.call(target, args);
        }

        const options = typeof progress === 'string' ? { title: progress } : progress;
        return await vscode.window.withProgress({
            location: progressLocation(options.location),
            title: options.title,
            cancellable: options.cancellable ?? false,
        }, async (reporter, progressToken) => {
            token = progressToken;
            return method.call(target, { ...args, progress: reporter, token: progressToken });
        });
    } catch (error) {
        if (!isCancellation(error) && !token?.isCancellationRequested) {
            reportError(error, registration);
        }
        return undefined;
    }
}

/** Convert a `@tool` method's return value to a tool result */
function toToolResult(value: unknown): vscode.LanguageModelToolResult {
    if (value instanceof vscode.LanguageModelToolResult) {
        return value;
    }

    const text = (s: string) => new vscode.LanguageModelTextPart(s);
    if (value === undefined || value === null) {
        return new vscode.LanguageModelToolResult([text('Done.')]);
    }
    if (value instanceof vscode.LanguageModelTextPart) {
        return new vscode.LanguageModelToolResult([value]);
    }
    if (Array.isArray(value) && value.length && value.every(part => part instanceof vscode.LanguageModelTextPart)) {
        return new vscode.LanguageModelToolResult(value);
    }
    return new vscode.LanguageModelToolResult([text(typeof value === 'string' ? value : JSON.stringify(value, null, 2))]);
}

/** Call a `@tool` method for an agent. Errors go back to the model, which can act on their messages. */
export async function invokeTool(
    registration: ToolRegistration,
    options: vscode.LanguageModelToolInvocationOptions<object>,
    token: vscode.CancellationToken,
): Promise<vscode.LanguageModelToolResult> {
    const { target, method } = methodOf(registration);
    const args = buildToolArgs(options.input ?? {}, token, options.toolInvocationToken);

    try {
        return toToolResult(await method.call(target, args));
    } catch (error) {
        if (!isCancellation(error) && !token.isCancellationRequested) {
            const details = error instanceof Error ? error.stack ?? error.message : String(error);
            outputChannel().error(`Tool '${registration.name}' failed: ${details}`);
        }
        throw error instanceof Error ? error : new Error(String(error));
    }
}

/** The confirmation and progress messages for a `@tool` invocation, if the tool customizes them */
export function prepareToolInvocation(
    registration: ToolRegistration,
    input: object,
): vscode.PreparedToolInvocation {
    const { confirm, invocationMessage } = registration.options;
    const prepared: vscode.PreparedToolInvocation = {};

    const message = typeof invocationMessage === 'function' ? invocationMessage(input) : invocationMessage;
    if (message) {
        prepared.invocationMessage = message;
    }

    const confirmation = typeof confirm === 'function' ? confirm(input) : confirm;
    if (confirmation) {
        prepared.confirmationMessages = typeof confirmation === 'string'
            ? { title: state.toolTitles.get(registration.name) ?? registration.name, message: confirmation }
            : confirmation;
    }

    return prepared;
}
