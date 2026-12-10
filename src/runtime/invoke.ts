import * as vscode from 'vscode';
import { buildCmdArgs } from './args';
import { CommandRegistration, instanceOf, outputChannel, state } from './state';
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

/** Call a `@cmd` method the way VS Code would, with progress and error handling */
export async function invoke(registration: CommandRegistration, supplied: any[]): Promise<unknown> {
    const target: any = registration.isStatic ? registration.owner : instanceOf(registration.owner!);
    const method: (...args: any[]) => unknown = target[registration.key];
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
