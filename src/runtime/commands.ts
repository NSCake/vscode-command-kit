import * as vscode from 'vscode';
import { invoke, invokeTool, prepareToolInvocation } from './invoke';
import { className, instanceOf, outputChannel, state } from './state';
import type { CommandDrift, InitOptions } from './types';

type PackageJSON = {
    contributes?: {
        commands?: { command: string; title?: string; category?: string }[];
        languageModelTools?: { name: string; displayName?: string }[];
    };
};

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
    const unowned = [
        ...state.commands.filter(r => !r.owner).map(r => `'${r.id}' (${String(r.key)})`),
        ...state.tools.filter(r => !r.owner).map(r => `'${r.name}' (${String(r.key)})`),
    ];
    if (unowned.length) {
        throw new Error(
            `@cmd or @tool is used in a class without @commandClass: ${unowned.join(', ')}. ` +
            'With standard decorators (no `experimentalDecorators`), add @commandClass to every class with @cmd or @tool methods.'
        );
    }

    const checkDuplicates = (entries: { id: string; method: string }[], what: string, decorator: string) => {
        const byId = new Map<string, string[]>();
        for (const { id, method } of entries) {
            byId.set(id, [...byId.get(id) ?? [], method]);
        }
        for (const [id, methods] of byId) {
            if (methods.length > 1) {
                throw new Error(`${what} '${id}' has more than one ${decorator} handler: ${methods.join(', ')}`);
            }
        }
    };

    const method = (r: { owner?: Function; key: string | symbol }) => `${className(r.owner)}.${String(r.key)}`;
    checkDuplicates(state.commands.map(r => ({ id: r.id, method: method(r) })), 'Command', '@cmd');
    checkDuplicates(state.tools.map(r => ({ id: r.name, method: method(r) })), 'Tool', '@tool');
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
    if (drift.unhandledTools.length) {
        warnings.push(`Tools in package.json without a @tool handler: ${drift.unhandledTools.join(', ')}`);
    }
    if (drift.uncontributedTools.length) {
        warnings.push(
            '@tool handlers for tools that are not in package.json, which VS Code won\'t register ' +
            `(declare them in the "tools" of commands.jsonc): ${drift.uncontributedTools.join(', ')}`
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
        state.toolTitles = new Map((context.extension.packageJSON?.contributes?.languageModelTools ?? [])
            .filter((t: { displayName?: string }) => t.displayName)
            .map((t: { name: string; displayName: string }) => [t.name, t.displayName]));

        for (const registration of [...state.commands, ...state.tools]) {
            if (!registration.isStatic) {
                instanceOf(registration.owner!);
            }
        }

        const disposables: { dispose(): unknown }[] = state.commands.map(registration =>
            vscode.commands.registerCommand(registration.id, (...args: any[]) => invoke(registration, args))
        );

        // vscode.lm is missing before VS Code 1.95
        const registerTool = (vscode.lm as Partial<typeof vscode.lm> | undefined)?.registerTool;
        if (state.tools.length && !registerTool) {
            outputChannel().warn('This version of VS Code does not support agent tools; @tool handlers are not registered');
        }
        for (const registration of registerTool ? state.tools : []) {
            const { confirm, invocationMessage } = registration.options;
            disposables.push(registerTool!<object>(registration.name, {
                invoke: (options, token) => invokeTool(registration, options, token),
                prepareInvocation: confirm || invocationMessage
                    ? options => prepareToolInvocation(registration, options.input)
                    : undefined,
            }));
        }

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

    /** Compare the commands and tools declared in package.json with the `@cmd` and `@tool` handlers */
    static drift(packageJSON: PackageJSON | undefined = state.context?.extension.packageJSON): CommandDrift {
        const contributed = (packageJSON?.contributes?.commands ?? []).map(c => c.command);
        const handled = new Set(state.commands.map(r => r.id));
        const contributedSet = new Set(contributed);

        const contributedTools = (packageJSON?.contributes?.languageModelTools ?? []).map(t => t.name);
        const handledTools = new Set(state.tools.map(r => r.name));
        const contributedToolSet = new Set(contributedTools);

        return {
            unhandled: contributed.filter(id => !handled.has(id)),
            uncontributed: [...new Set(
                state.commands.filter(r => !r.options.internal && !contributedSet.has(r.id)).map(r => r.id)
            )],
            unhandledTools: contributedTools.filter(name => !handledTools.has(name)),
            uncontributedTools: [...new Set(state.tools.map(r => r.name).filter(name => !contributedToolSet.has(name)))],
        };
    }

    /** The instance this class's `@cmd` and `@tool` methods are called on */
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
