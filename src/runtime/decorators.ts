import * as vscode from 'vscode';
import { className, state } from './state';
import type { CommandId, CommandOptions, StatusBarItemOptions, ToolInput, ToolName, ToolOptions } from './types';

// Standard decorators only receive a metadata object if `Symbol.metadata` exists when the class
// is defined. This matches esbuild's fallback, so tsc- and esbuild-compiled classes agree.
(Symbol as any).metadata ??= Symbol.for('Symbol.metadata');

/** Distinguishes standard decorators' `context` argument from legacy decorators' property key */
function isStandardContext(value: unknown): value is DecoratorContext {
    return typeof value === 'object' && value !== null && 'kind' in value;
}

type LegacyMethodDecorator = (target: object, propertyKey: string | symbol, descriptor: PropertyDescriptor) => void;
type StandardMethodDecorator = (value: (this: any, ...args: any) => any, context: ClassMethodDecoratorContext) => void;

/** Works with both legacy (`experimentalDecorators`) and standard decorators */
export type CommandDecorator = LegacyMethodDecorator & StandardMethodDecorator;

/**
 * Handle the command `id` with this method. The method receives a single `CmdArgs` argument.
 *
 * Declare the command in `commands.jsonc` (its title, icon, menus, and so on), or pass
 * `{ internal: true }` for commands that are only invoked programmatically.
 * Call `Commands.init(context)` once, when the extension activates, to register every command.
 *
 * @example
 * class IPACommands extends Commands {
 *     @cmd('myext.ipa.unpack', { progress: 'Unpacking IPA…' })
 *     async unpack(args: CmdArgs) { … }
 * }
 */
export function cmd(id: CommandId, options?: CommandOptions): CommandDecorator;
export function cmd(id: string, options: CommandOptions & { internal: true }): CommandDecorator;
export function cmd(id: string, options: CommandOptions = {}): CommandDecorator {
    return recordMethod(state.commands, method => ({ ...method, id, options })) as CommandDecorator;
}

/**
 * Handle the agent tool `name` with this method. It receives the tool's input as named arguments,
 * in the same `CmdArgs` shape commands get, so one method can be both a command and a tool. Its
 * return value is the tool's result: a string, a JSON-serializable value, or a `LanguageModelToolResult`.
 * Throw an error with a message the model can act on when something goes wrong.
 *
 * Declare the tool in the `"tools"` of `commands.jsonc` (its description and input schema).
 * `Commands.init(context)` registers it.
 *
 * @example
 * class AppCommands extends Commands {
 *     @cmd('myext.getApp')
 *     @tool('myext_getApp', { confirm: input => `Download ${input.bundleId}?` })
 *     async getApp(args: ToolArgs<'myext_getApp'>) { … }
 * }
 */
export function tool<N extends ToolName>(name: N, options: ToolOptions<ToolInput<N>> = {}): CommandDecorator {
    return recordMethod(state.tools, method => ({ ...method, name, options })) as CommandDecorator;
}

type RecordedMethod = { key: string | symbol; isStatic: boolean; owner?: Function; metadata?: object };

/** A method decorator that records the method in `list`, for both decorator modes */
function recordMethod<T>(list: T[], make: (method: RecordedMethod) => T) {
    return (target: any, keyOrContext: string | symbol | ClassMethodDecoratorContext) => {
        if (isStandardContext(keyOrContext)) {
            list.push(make({
                key: keyOrContext.name,
                isStatic: keyOrContext.static,
                metadata: keyOrContext.metadata,
            }));
        } else {
            const isStatic = typeof target === 'function';
            list.push(make({ key: keyOrContext, isStatic, owner: isStatic ? target : target.constructor }));
        }
    };
}

/**
 * Required on classes with `@cmd` or `@tool` methods when using standard decorators (without
 * `experimentalDecorators`), which can't otherwise tell which class a method belongs to.
 * With legacy decorators it's optional and does nothing.
 */
export function commandClass<T extends abstract new (...args: any) => any>(
    target: T,
    context?: ClassDecoratorContext<T>,
): void {
    if (!isStandardContext(context)) {
        return;
    }

    for (const registration of [...state.commands, ...state.tools]) {
        if (!registration.owner && registration.metadata === context.metadata) {
            registration.owner = target;
        }
    }
}

type LegacyStaticPropertyDecorator = (target: Function, propertyKey: string | symbol) => void;
type StandardStaticFieldDecorator = (
    value: undefined,
    context: ClassFieldDecoratorContext<unknown, vscode.StatusBarItem> & { static: true },
) => (initialValue: vscode.StatusBarItem) => vscode.StatusBarItem;

/** Works with both legacy (`experimentalDecorators`) and standard decorators */
export type StatusDecorator = LegacyStaticPropertyDecorator & StandardStaticFieldDecorator;

function createStatusBarItem(options: StatusBarItemOptions): vscode.StatusBarItem {
    const alignment = options.alignment === 'right' ? vscode.StatusBarAlignment.Right
        : options.alignment === 'left' || options.alignment === undefined ? vscode.StatusBarAlignment.Left
        : options.alignment;

    const item = options.id
        ? vscode.window.createStatusBarItem(options.id, alignment, options.priority)
        : vscode.window.createStatusBarItem(alignment, options.priority);

    item.text = options.text;
    if (options.tooltip !== undefined) item.tooltip = options.tooltip;
    if (options.command !== undefined) item.command = options.command;
    if (options.name !== undefined) item.name = options.name;

    state.statusBarItems.push(item);
    return item;
}

/**
 * Populate a static property with a status bar item. `Commands.init()` shows it, and disposes it
 * when the extension deactivates.
 *
 * @example
 * class XcodeCommands extends Commands {
 *     @status({ text: '$(layers) Xcode', command: 'myext.xcode-select' })
 *     static statusItem: vscode.StatusBarItem;
 * }
 */
export function status(options: StatusBarItemOptions): StatusDecorator {
    return ((target: any, keyOrContext: string | symbol | ClassFieldDecoratorContext) => {
        if (isStandardContext(keyOrContext)) {
            if (!keyOrContext.static) {
                throw new TypeError(`@status can only be used on static properties, but '${String(keyOrContext.name)}' isn't static`);
            }
            const item = createStatusBarItem(options);
            return () => item;
        }

        if (typeof target !== 'function') {
            throw new TypeError(
                `@status can only be used on static properties, but ${className(target.constructor)}.${String(keyOrContext)} isn't static`
            );
        }

        target[keyOrContext] = createStatusBarItem(options);
    }) as StatusDecorator;
}
