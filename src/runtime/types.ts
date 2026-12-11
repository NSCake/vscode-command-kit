import type {
    CancellationToken,
    LanguageModelToolConfirmationMessages,
    LanguageModelToolInvocationOptions,
    LogOutputChannel,
    Progress,
    StatusBarAlignment,
    StatusBarItem,
    Uri,
} from 'vscode';

/**
 * The command IDs declared in `commands.jsonc`.
 *
 * Set `"typesFile"` in `commands.jsonc` and `command-kit sync` will generate a declaration
 * file that adds every declared command to this interface. `@cmd()` then rejects IDs that
 * aren't declared there (unless they're marked `{ internal: true }`).
 */
// eslint-disable-next-line @typescript-eslint/no-empty-interface, @typescript-eslint/no-empty-object-type
export interface ContributedCommands {}

/** A command ID declared in `commands.jsonc`, or any string if no types have been generated */
export type CommandId = [keyof ContributedCommands] extends [never]
    ? string
    : Extract<keyof ContributedCommands, string>;

/**
 * The agent tools declared in `commands.jsonc`, with their input types.
 *
 * `command-kit sync` generates these from each tool's `inputSchema` when `"typesFile"` is set.
 * `@tool()` then rejects names that aren't declared, and `ToolArgs<'name'>` types the input.
 */
// eslint-disable-next-line @typescript-eslint/no-empty-interface, @typescript-eslint/no-empty-object-type
export interface ContributedTools {}

/** A tool name declared in `commands.jsonc`, or any string if no types have been generated */
export type ToolName = [keyof ContributedTools] extends [never]
    ? string
    : Extract<keyof ContributedTools, string>;

/** The input of the tool `N`, from its `inputSchema` */
export type ToolInput<N extends string> = N extends keyof ContributedTools
    ? ContributedTools[N]
    : Record<string, unknown>;

/** What a tool shows the user before it runs; a string is the message, titled with the tool's display name */
export type ToolConfirmation = string | LanguageModelToolConfirmationMessages;

export interface ToolOptions<Input = any> {
    /**
     * Ask the user to confirm before the tool runs. VS Code always asks before running a tool
     * from an extension; this replaces its generic message with one about this invocation.
     */
    confirm?: ToolConfirmation | ((input: Input) => ToolConfirmation | undefined);
    /** The progress message shown in chat while the tool runs */
    invocationMessage?: string | ((input: Input) => string | undefined);
}

export type ProgressLocationName = 'notification' | 'window' | 'scm';

export interface ProgressOptions {
    /** The title of the progress indicator */
    title: string;
    /**
     * Where to show progress. Defaults to `'notification'`.
     * - `'window'` shows a spinner in the status bar.
     * - `'scm'` shows progress on the Source Control view.
     * - `{ viewId }` shows progress on a view.
     */
    location?: ProgressLocationName | { viewId: string };
    /**
     * Show a cancel button. The command receives the cancellation token as `args.token`.
     * Only notifications can be cancelled.
     */
    cancellable?: boolean;
}

export interface CommandOptions {
    /** Show progress while the command runs. A string is shorthand for a notification with that title. */
    progress?: string | ProgressOptions;
    /**
     * The command is only invoked programmatically and isn't declared in `commands.jsonc`.
     * Internal commands are excluded from drift warnings and don't need to be a `CommandId`.
     */
    internal?: boolean;
}

/** The single argument passed to every `@cmd` method */
export type CmdArgs<Named extends object = {}> = Named & {
    /** The arguments exactly as VS Code (or `executeCommand`) supplied them */
    supplied: any[];
    /** The first `Uri` among the supplied arguments, such as the file a context menu was opened on */
    uri?: Uri;
    /**
     * Every selected `Uri`. For explorer context menus with multiple files selected, this is all of
     * them; otherwise it's `[uri]`, or empty if there's no `Uri`.
     */
    uris: Uri[];
    /**
     * Every selected item. For context menus in trees and the explorer, this is the whole
     * selection; otherwise it's the first supplied argument, if any.
     */
    selection: any[];
    /** Cancellation token, for commands with `progress` */
    token?: CancellationToken;
    /** Progress reporter, for commands with `progress` */
    progress?: Progress<{ message?: string; increment?: number }>;
    /**
     * Whether a command or an agent tool invoked the method, for methods that are both. Commands
     * can prompt for missing arguments; a tool's input is all it gets.
     */
    invokedBy: 'command' | 'tool';
    /** For tools: pass this along when invoking other tools, to tie them to the same chat request */
    toolInvocationToken?: LanguageModelToolInvocationOptions<object>['toolInvocationToken'];
};

/** The single argument passed to `@tool` methods: the tool's input, as named arguments */
export type ToolArgs<N extends string = ToolName> = CmdArgs<ToolInput<N> & object>;

export interface StatusBarItemOptions {
    text: string;
    tooltip?: StatusBarItem['tooltip'];
    /** Usually the ID of a `@cmd` command */
    command?: StatusBarItem['command'];
    /** The name shown in the status bar's context menu */
    name?: string;
    /** A unique ID, which lets users hide this item separately from the extension's other items */
    id?: string;
    alignment?: 'left' | 'right' | StatusBarAlignment;
    priority?: number;
}

export interface InitOptions {
    /** The output channel for errors and warnings, or its name. Defaults to the extension's display name. */
    outputChannel?: string | LogOutputChannel;
    /** Replaces the default error handling (log, then show an error message) */
    onError?: (error: unknown, command: { id: string; title: string }) => void;
    /**
     * Log drift between package.json and the decorated handlers.
     * Defaults to `true` outside of production (when running from a debug or test host).
     */
    validate?: boolean;
}

/** Differences between the commands and tools in package.json and the `@cmd` and `@tool` handlers */
export interface CommandDrift {
    /** Declared in package.json, but no `@cmd` handler */
    unhandled: string[];
    /** Has a `@cmd` handler (not marked `internal`), but isn't declared in package.json */
    uncontributed: string[];
    /** Agent tools declared in package.json, but no `@tool` handler */
    unhandledTools: string[];
    /** Has a `@tool` handler, but isn't declared in package.json (VS Code won't register it) */
    uncontributedTools: string[];
}
