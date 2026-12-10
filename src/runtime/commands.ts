import * as vscode from 'vscode';
import { invoke } from './invoke';
import { className, instanceOf, outputChannel, state } from './state';
import type { CommandDrift, InitOptions } from './types';

type PackageJSON = { contributes?: { commands?: { command: string; title?: string; category?: string }[] } };

function commandTitles(packageJSON: PackageJSON | undefined): Map<string, string> {
    const titles = new Map<string, string>();
    for (const { command, title, category } of packageJSON?.contributes?.commands ?? []) {
        // Skip localized (%key%) strings; the command ID is more useful than the key
        const usable = (s?: string) => (s && !/^%.+%$/.test(s) ? s : undefined);
        const name = usable(title);
        if (name) {
            titles.set(command, usable(category) ? `${category}: ${name}` : name);
        }
    }
    return titles;
}

function checkRegistrations() {
    const unowned = state.commands.filter(r => !r.owner);
    if (unowned.length) {
        const ids = unowned.map(r => `'${r.id}' (${String(r.key)})`).join(', ');
        throw new Error(
            `@cmd is used in a class without @commandClass: ${ids}. ` +
            'With standard decorators (no `experimentalDecorators`), add @commandClass to every class with @cmd methods.'
        );
    }

    const byId = new Map<string, string[]>();
    for (const r of state.commands) {
        byId.set(r.id, [...byId.get(r.id) ?? [], `${className(r.owner)}.${String(r.key)}`]);
    }

    for (const [id, methods] of byId) {
        if (methods.length > 1) {
            throw new Error(`Command '${id}' has more than one @cmd handler: ${methods.join(', ')}`);
        }
    }
}

function logDrift(drift: CommandDrift) {
    const warnings: string[] = [];
    if (drift.unhandled.length) {
        warnings.push(`Commands in package.json without a @cmd handler: ${drift.unhandled.join(', ')}`);
    }
    if (drift.uncontributed.length) {
        warnings.push(
            '@cmd handlers for commands that are not in package.json ' +
            `(declare them in commands.jsonc, or mark them { internal: true }): ${drift.uncontributed.join(', ')}`
        );
    }

    for (const warning of warnings) {
        outputChannel().warn(warning);
        console.warn(`[vscode-command-kit] ${warning}`);
    }
}

/**
 * An optional base class for classes with `@cmd` methods, with conveniences for commands.
 *
 * Call `Commands.init(context)` once, when the extension activates, to register every
 * `@cmd` method in every class that has been imported. Modules that are only imported for
 * their commands need a side-effect import: `import './commands/ipa-commands';`.
 *
 * Each class with instance `@cmd` methods is instantiated once, on init, and its commands are
 * called on that instance. Get it with `MyCommands.instance()`.
 */
export class Commands {
    /** The extension context passed to `Commands.init()` */
    static get context(): vscode.ExtensionContext {
        if (!state.context) {
            throw new Error('Commands.context is not available until Commands.init() is called');
        }
        return state.context;
    }

    /** Where errors and warnings from commands are logged */
    static get outputChannel(): vscode.LogOutputChannel {
        return outputChannel();
    }

    /** Where errors and warnings from commands are logged */
    get outputChannel(): vscode.LogOutputChannel {
        return outputChannel();
    }

    /**
     * Register every `@cmd` method, instantiate their classes, and show `@status` items.
     * The returned disposable is added to `context.subscriptions`.
     */
    static init(context: vscode.ExtensionContext, options: InitOptions = {}): vscode.Disposable {
        if (state.active) {
            throw new Error('Commands.init() has already been called; dispose the registration it returned first');
        }

        checkRegistrations();

        state.context = context;
        state.options = options;
        state.titles = commandTitles(context.extension.packageJSON);

        for (const registration of state.commands) {
            if (!registration.isStatic) {
                instanceOf(registration.owner!);
            }
        }

        const disposables: { dispose(): unknown }[] = state.commands.map(registration =>
            vscode.commands.registerCommand(registration.id, (...args: any[]) => invoke(registration, args))
        );

        for (const item of state.statusBarItems) {
            item.show();
            disposables.push(item);
        }

        if (options.validate ?? context.extensionMode !== vscode.ExtensionMode.Production) {
            logDrift(Commands.drift());
        }

        state.active = true;
        const registration = new vscode.Disposable(() => {
            disposables.forEach(d => d.dispose());
            state.createdOutputChannel?.dispose();
            state.createdOutputChannel = undefined;
            state.active = false;
        });

        context.subscriptions.push(registration);
        return registration;
    }

    /** Compare the commands declared in package.json with the `@cmd` handlers */
    static drift(packageJSON: PackageJSON | undefined = state.context?.extension.packageJSON): CommandDrift {
        const contributed = (packageJSON?.contributes?.commands ?? []).map(c => c.command);
        const handled = new Set(state.commands.map(r => r.id));
        const contributedSet = new Set(contributed);

        return {
            unhandled: contributed.filter(id => !handled.has(id)),
            uncontributed: [...new Set(
                state.commands.filter(r => !r.options.internal && !contributedSet.has(r.id)).map(r => r.id)
            )],
        };
    }

    /** The instance this class's `@cmd` methods are called on */
    static instance<T extends object>(this: new () => T): T {
        return instanceOf(this) as T;
    }

    /** Run a closure with a progress notification */
    protected withProgress<T>(
        title: string,
        callback: (
            progress: vscode.Progress<{ message?: string; increment?: number }>,
            token: vscode.CancellationToken
        ) => Thenable<T>,
        cancellable?: boolean,
    ): Thenable<T> {
        return vscode.window.withProgress({
            location: vscode.ProgressLocation.Notification,
            title,
            cancellable,
        }, callback);
    }
}
