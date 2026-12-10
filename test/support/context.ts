import { ExtensionMode } from './vscode';

export type ContributedCommand = { command: string; title: string; category?: string };

/** A minimal `ExtensionContext` for tests */
export function fakeContext(options: {
    mode?: ExtensionMode;
    commands?: ContributedCommand[];
    displayName?: string;
} = {}) {
    return {
        subscriptions: [] as { dispose(): unknown }[],
        extensionMode: options.mode ?? ExtensionMode.Production,
        extension: {
            id: 'publisher.test-extension',
            packageJSON: {
                name: 'test-extension',
                displayName: options.displayName ?? 'Test Extension',
                contributes: { commands: options.commands ?? [] },
            },
        },
    } as any;
}
