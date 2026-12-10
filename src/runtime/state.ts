import * as vscode from 'vscode';
import type { CommandOptions, InitOptions } from './types';

/** A `@cmd` method, recorded when its class is defined */
export interface CommandRegistration {
    id: string;
    key: string | symbol;
    isStatic: boolean;
    options: CommandOptions;
    /** The class declaring the method. With standard decorators, `@commandClass` fills this in. */
    owner?: Function;
    /** With standard decorators, the class's metadata object, used to match the class to its methods */
    metadata?: object;
}

/** Shared state for the decorators and `Commands` */
export const state = {
    commands: [] as CommandRegistration[],
    statusBarItems: [] as vscode.StatusBarItem[],
    instances: new Map<Function, object>(),

    context: undefined as vscode.ExtensionContext | undefined,
    options: {} as InitOptions,
    /** Whether `Commands.init()` is active (called, and not disposed) */
    active: false,
    /** "Category: Title" for each command in package.json */
    titles: new Map<string, string>(),
    createdOutputChannel: undefined as vscode.LogOutputChannel | undefined,
};

/** Get or create the instance of a class that its commands are called on */
export function instanceOf(type: Function): object {
    let instance = state.instances.get(type);
    if (!instance) {
        instance = new (type as new () => object)();
        state.instances.set(type, instance);
    }
    return instance;
}

export function outputChannel(): vscode.LogOutputChannel {
    const option = state.options.outputChannel;
    if (option && typeof option === 'object') {
        return option;
    }

    if (!state.createdOutputChannel) {
        const packageJSON = state.context?.extension.packageJSON;
        const name = option ?? packageJSON?.displayName ?? packageJSON?.name ?? 'Commands';
        state.createdOutputChannel = vscode.window.createOutputChannel(name, { log: true });
    }

    return state.createdOutputChannel;
}

export function className(type: Function | undefined): string {
    return type?.name || '<anonymous class>';
}
