// A small, stateful stand-in for the `vscode` module, aliased in vitest.config.mts.
// Only the API surface used by the runtime is implemented.

import { vi } from 'vitest';

export class Uri {
    private constructor(readonly scheme: string, readonly path: string) {}

    static file(path: string): Uri {
        return new Uri('file', path);
    }

    get fsPath(): string {
        return this.path;
    }

    toString(): string {
        return `${this.scheme}://${this.path}`;
    }
}

export class CancellationError extends Error {
    constructor() {
        super('Canceled');
        this.name = 'Canceled';
    }
}

export enum ProgressLocation {
    SourceControl = 1,
    Window = 10,
    Notification = 15,
}

export enum StatusBarAlignment {
    Left = 1,
    Right = 2,
}

export enum ExtensionMode {
    Production = 1,
    Development = 2,
    Test = 3,
}

export class Disposable {
    constructor(private readonly callOnDispose?: () => void) {}

    static from(...disposables: { dispose(): unknown }[]): Disposable {
        return new Disposable(() => disposables.forEach(d => d.dispose()));
    }

    dispose(): void {
        this.callOnDispose?.();
    }
}

export class CancellationTokenSource {
    private listeners: (() => void)[] = [];
    readonly token = {
        isCancellationRequested: false,
        onCancellationRequested: (listener: () => void) => {
            this.listeners.push(listener);
            return new Disposable();
        },
    };

    cancel(): void {
        this.token.isCancellationRequested = true;
        this.listeners.forEach(l => l());
    }
}

export class FakeOutputChannel {
    readonly lines: string[] = [];
    readonly show = vi.fn();
    readonly dispose = vi.fn();

    constructor(readonly name: string, readonly options?: { log: true }) {}

    append(value: string) { this.lines.push(value); }
    appendLine(value: string) { this.lines.push(value); }
    trace(message: string) { this.lines.push(`[trace] ${message}`); }
    debug(message: string) { this.lines.push(`[debug] ${message}`); }
    info(message: string) { this.lines.push(`[info] ${message}`); }
    warn(message: string) { this.lines.push(`[warning] ${message}`); }
    error(error: string | Error) { this.lines.push(`[error] ${error instanceof Error ? error.stack : error}`); }

    get text(): string {
        return this.lines.join('\n');
    }
}

export class FakeStatusBarItem {
    text = '';
    tooltip?: string;
    command?: string;
    name?: string;
    visible = false;
    disposed = false;

    constructor(
        readonly id: string | undefined,
        readonly alignment: StatusBarAlignment | undefined,
        readonly priority: number | undefined,
    ) {}

    show() { this.visible = true; }
    hide() { this.visible = false; }
    dispose() { this.disposed = true; }
}

export type ProgressCall = {
    options: { location: unknown; title?: string; cancellable?: boolean };
    reports: { message?: string; increment?: number }[];
    source: CancellationTokenSource;
    done: boolean;
};

export class LanguageModelTextPart {
    constructor(readonly value: string) {}
}

export class LanguageModelToolResult {
    constructor(readonly content: unknown[]) {}
}

export class MarkdownString {
    constructor(readonly value = '') {}
}

const registered = new Map<string, (...args: any[]) => any>();
const tools = new Map<string, any>();

/** Test-only state and helpers */
export const mock = {
    registered,
    tools,
    progress: [] as ProgressCall[],
    outputChannels: [] as FakeOutputChannel[],
    statusBarItems: [] as FakeStatusBarItem[],

    /** The most recent progress indicator */
    get lastProgress(): ProgressCall | undefined {
        return this.progress[this.progress.length - 1];
    },

    reset() {
        registered.clear();
        tools.clear();
        this.progress.length = 0;
        vi.clearAllMocks();
    },
};

export const commands = {
    registerCommand: vi.fn((id: string, callback: (...args: any[]) => any) => {
        if (registered.has(id)) {
            throw new Error(`command '${id}' already exists`);
        }
        registered.set(id, callback);
        return new Disposable(() => registered.delete(id));
    }),

    executeCommand: vi.fn(async (id: string, ...args: any[]) => {
        const callback = registered.get(id);
        if (!callback) {
            throw new Error(`command '${id}' not found`);
        }
        return callback(...args);
    }),
};

export const window = {
    withProgress: vi.fn(async (options: ProgressCall['options'], task: (progress: any, token: any) => any) => {
        const call: ProgressCall = { options, reports: [], source: new CancellationTokenSource(), done: false };
        mock.progress.push(call);
        try {
            return await task({ report: (value: any) => call.reports.push(value) }, call.source.token);
        } finally {
            call.done = true;
        }
    }),

    showErrorMessage: vi.fn(async (..._args: any[]): Promise<string | undefined> => undefined),
    showWarningMessage: vi.fn(async (..._args: any[]): Promise<string | undefined> => undefined),
    showInformationMessage: vi.fn(async (..._args: any[]): Promise<string | undefined> => undefined),

    createOutputChannel: vi.fn((name: string, options?: { log: true }) => {
        const channel = new FakeOutputChannel(name, options);
        mock.outputChannels.push(channel);
        return channel;
    }),

    createStatusBarItem: vi.fn((...args: any[]) => {
        // Supports both (alignment?, priority?) and (id, alignment?, priority?)
        const [id, alignment, priority] = typeof args[0] === 'string' ? args : [undefined, ...args];
        const item = new FakeStatusBarItem(id, alignment, priority);
        mock.statusBarItems.push(item);
        return item;
    }),
};

export const extensions = {
    getExtension: vi.fn((_id: string): any => undefined),
};

export const lm = {
    registerTool: vi.fn((name: string, tool: any) => {
        if (tools.has(name)) {
            throw new Error(`tool '${name}' already exists`);
        }
        tools.set(name, tool);
        return new Disposable(() => tools.delete(name));
    }),

    invokeTool: vi.fn(async (name: string, options: { input: object; toolInvocationToken: unknown }, token?: any) => {
        const tool = tools.get(name);
        if (!tool) {
            throw new Error(`tool '${name}' not found`);
        }
        return tool.invoke(options, token ?? new CancellationTokenSource().token);
    }),
};
