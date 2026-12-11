import { getNodeValue, Node, ParseError, ParseErrorCode, parseTree } from 'jsonc-parser';

/** A command as written to package.json's `contributes.commands` */
export interface CommandContribution {
    command: string;
    title: string;
    shortTitle?: string;
    category?: string;
    icon?: string | { light: string; dark: string };
    enablement?: string;
    [key: string]: unknown;
}

export interface MenuItem {
    command?: string;
    when?: string;
    group?: string;
    alt?: string;
    [key: string]: unknown;
}

export interface Keybinding {
    command: string;
    key: string;
    mac?: string;
    linux?: string;
    win?: string;
    when?: string;
    args?: unknown;
}

/** An agent tool as written to package.json's `contributes.languageModelTools` */
export interface ToolContribution {
    name: string;
    displayName: string;
    modelDescription: string;
    toolReferenceName?: string;
    canBeReferencedInPrompt?: boolean;
    icon?: string | { light: string; dark: string };
    userDescription?: string;
    tags?: string[];
    when?: string;
    inputSchema?: JSONSchema;
    [key: string]: unknown;
}

/** The subset of JSON Schema used to describe tool inputs */
export interface JSONSchema {
    type?: string | string[];
    description?: string;
    properties?: Record<string, JSONSchema>;
    required?: string[];
    items?: JSONSchema | JSONSchema[];
    additionalProperties?: boolean | JSONSchema;
    enum?: unknown[];
    const?: unknown;
    anyOf?: JSONSchema[];
    oneOf?: JSONSchema[];
    [key: string]: unknown;
}

export interface Manifest {
    /** `contributes.commands` */
    commands: CommandContribution[];
    /** Menu items generated from `palette` and `menus`, if any command declares them */
    menus?: Record<string, MenuItem[]>;
    /** Keybindings generated from `keybindings`, if any command declares them */
    keybindings?: Keybinding[];
    /** Whether commands.jsonc manages the menu items of the commands it declares */
    ownsMenus: boolean;
    /** Whether commands.jsonc manages the keybindings of the commands it declares */
    ownsKeybindings: boolean;
    /** `contributes.languageModelTools`, if commands.jsonc has a "tools" key */
    tools?: ToolContribution[];
    /** Whether commands.jsonc manages `contributes.languageModelTools` (it has a "tools" key) */
    ownsTools: boolean;
    /** Where to generate command ID types, relative to commands.jsonc */
    typesFile?: string;
    warnings: string[];
}

/** An error in commands.jsonc; the message starts with `file:line:column:` */
export class ManifestError extends Error {
    constructor(readonly problems: string[]) {
        super(problems.join('\n'));
        this.name = 'ManifestError';
    }
}

/** Keys copied to `contributes.commands`, in the order they're written */
export const kContributionKeys = ['command', 'title', 'shortTitle', 'category', 'icon', 'enablement'] as const;
/** Keys that generate other contributions */
export const kCommandKitKeys = ['palette', 'menus', 'keybindings'] as const;
/** Keys only allowed on groups */
export const kGroupKeys = ['group', 'commands'] as const;
/** Keys allowed at the root of the object format */
export const kRootKeys = ['$schema', 'typesFile', 'commands', 'tools'] as const;
/** Keys copied to `contributes.languageModelTools`, in the order they're written */
export const kToolKeys = [
    'name', 'displayName', 'toolReferenceName', 'canBeReferencedInPrompt', 'icon',
    'userDescription', 'modelDescription', 'tags', 'when', 'inputSchema',
] as const;
/** Keys only allowed on tool groups */
export const kToolGroupKeys = ['group', 'tools'] as const;
/** Options that moved to the `@cmd` decorator */
export const kRuntimeKeys = ['progress', 'cancellable', 'status', 'isMultiSelect'];

const kSyntaxErrors: Partial<Record<ParseErrorCode, string>> = {
    [ParseErrorCode.InvalidSymbol]: 'Unexpected character',
    [ParseErrorCode.InvalidNumberFormat]: 'Invalid number',
    [ParseErrorCode.PropertyNameExpected]: 'Expected a property name',
    [ParseErrorCode.ValueExpected]: 'Expected a value',
    [ParseErrorCode.ColonExpected]: 'Expected a colon',
    [ParseErrorCode.CommaExpected]: 'Expected a comma',
    [ParseErrorCode.CloseBraceExpected]: 'Expected a closing brace',
    [ParseErrorCode.CloseBracketExpected]: 'Expected a closing bracket',
    [ParseErrorCode.EndOfFileExpected]: 'Expected the end of the file',
    [ParseErrorCode.UnexpectedEndOfComment]: 'Unterminated comment',
    [ParseErrorCode.UnexpectedEndOfString]: 'Unterminated string',
};

type Props = Map<string, Node>;

function properties(node: Node): Props {
    const props: Props = new Map();
    for (const property of node.children ?? []) {
        const [key, value] = property.children ?? [];
        if (key && value) {
            props.set(key.value, value);
        }
    }
    return props;
}

/** The key node of the property with the given value */
function keyOf(value: Node): Node {
    return value.parent?.children?.[0] ?? value;
}

/** Parse commands.jsonc. Throws a `ManifestError` describing every problem found. */
export function parseManifest(text: string, fileName = 'commands.jsonc'): Manifest {
    const problems: string[] = [];
    const warnings: string[] = [];

    const position = (offset: number) => {
        const before = text.slice(0, offset).split(/\r?\n/);
        return `${fileName}:${before.length}:${before[before.length - 1].length + 1}`;
    };
    const fail = (node: Node | number, message: string) => {
        problems.push(`${position(typeof node === 'number' ? node : node.offset)}: ${message}`);
    };
    const warn = (node: Node, message: string) => {
        warnings.push(`${position(node.offset)}: ${message}`);
    };

    const syntaxErrors: ParseError[] = [];
    const root = parseTree(text, syntaxErrors, { allowTrailingComma: true, disallowComments: false });
    if (syntaxErrors.length || !root) {
        for (const error of syntaxErrors) {
            fail(error.offset, kSyntaxErrors[error.error] ?? 'Invalid JSON');
        }
        if (!syntaxErrors.length) {
            fail(0, 'The file is empty');
        }
        throw new ManifestError(problems);
    }

    let entries: Node | undefined;
    let toolEntries: Node | undefined;
    let typesFile: string | undefined;

    if (root.type === 'array') {
        entries = root;
    } else if (root.type === 'object') {
        const props = properties(root);
        entries = props.get('commands');
        if (entries?.type !== 'array') {
            fail(entries ?? root, 'Expected a "commands" array');
        }

        toolEntries = props.get('tools');
        if (toolEntries && toolEntries.type !== 'array') {
            fail(toolEntries, '"tools" must be an array of agent tools');
        }

        const types = props.get('typesFile');
        if (types) {
            if (types.type === 'string') typesFile = types.value;
            else fail(types, '"typesFile" must be a path, relative to this file');
        }

        for (const [key, value] of props) {
            if (!(kRootKeys as readonly string[]).includes(key)) {
                warn(keyOf(value), `Unknown key "${key}"; expected ${kRootKeys.map(k => `"${k}"`).join(', ')}`);
            }
        }
    } else {
        fail(root, 'Expected an array of commands, or an object with a "commands" array');
    }

    const commands: CommandContribution[] = [];
    const menus: Record<string, MenuItem[]> = {};
    const keybindings: Keybinding[] = [];
    const seen = new Set<string>();
    let ownsMenus = false;
    let ownsKeybindings = false;

    const addMenuItem = (menu: string, item: MenuItem) => {
        (menus[menu] ??= []).push(item);
    };

    function command(node: Node, props: Props) {
        const id = props.get('command');
        const title = props.get('title');

        if (id?.type !== 'string' || !id.value) {
            fail(node, 'Every command needs a "command" ID (or, for a group, a "commands" array)');
            return;
        }
        if (title?.type !== 'string') {
            fail(node, `Command "${id.value}" needs a "title"`);
        }
        if (seen.has(id.value)) {
            fail(id, `Command "${id.value}" is declared more than once`);
        }
        seen.add(id.value);

        const runtimeKeys = kRuntimeKeys.filter(k => props.has(k));
        if (runtimeKeys.length) {
            fail(keyOf(props.get(runtimeKeys[0])!), runtimeOptionsMessage(id.value, props));
        }

        const contribution: Record<string, unknown> = {};
        for (const key of kContributionKeys) {
            const value = props.get(key);
            if (value) contribution[key] = getNodeValue(value);
        }

        for (const [key, value] of props) {
            const known = [...kContributionKeys, ...kCommandKitKeys, ...kGroupKeys, ...kRuntimeKeys] as string[];
            if (!known.includes(key)) {
                warn(keyOf(value), `Unknown key "${key}" in command "${id.value}"; copying it to package.json as-is`);
                contribution[key] = getNodeValue(value);
            }
        }

        commands.push(contribution as CommandContribution);

        const palette = props.get('palette');
        if (palette) {
            ownsMenus = true;
            const value = getNodeValue(palette);
            if (value === false) addMenuItem('commandPalette', { command: id.value, when: 'false' });
            else if (typeof value === 'string') addMenuItem('commandPalette', { command: id.value, when: value });
            else if (value !== true) fail(palette, '"palette" must be true, false, or a when clause');
        }

        const menusNode = props.get('menus');
        if (menusNode) {
            ownsMenus = true;
            if (menusNode.type !== 'object') {
                fail(menusNode, '"menus" must be an object whose keys are menu IDs, like "explorer/context"');
            }
            for (const [menu, value] of menusNode.type === 'object' ? properties(menusNode) : []) {
                const items = value.type === 'array' ? value.children ?? [] : [value];
                for (const item of items) {
                    if (item.type !== 'object') {
                        fail(item, `Items in menu "${menu}" must be objects, like { "when": "…", "group": "…" }`);
                        continue;
                    }
                    addMenuItem(menu, { command: id.value, ...getNodeValue(item) });
                }
            }
        }

        const keybindingsNode = props.get('keybindings');
        if (keybindingsNode) {
            ownsKeybindings = true;
            const items = keybindingsNode.type === 'array' ? keybindingsNode.children ?? [] : [keybindingsNode];
            for (const item of items) {
                if (item.type !== 'object' || properties(item).get('key')?.type !== 'string') {
                    fail(item, 'Keybindings must be objects with a "key", like { "key": "ctrl+shift+o", "mac": "cmd+shift+o" }');
                    continue;
                }
                keybindings.push({ command: id.value, ...getNodeValue(item) });
            }
        }
    }

    function walk(list: Node, defaults: Props) {
        for (const entry of list.children ?? []) {
            if (entry.type !== 'object') {
                fail(entry, 'Expected a command object, or a group with a "commands" array');
                continue;
            }

            const props = properties(entry);
            const nested = props.get('commands');

            if (nested && !props.has('command')) {
                if (nested.type !== 'array') {
                    fail(nested, 'A group\'s "commands" must be an array');
                    continue;
                }
                const groupDefaults = new Map(defaults);
                for (const [key, value] of props) {
                    if (!(kGroupKeys as readonly string[]).includes(key)) groupDefaults.set(key, value);
                }
                walk(nested, groupDefaults);
            } else {
                command(entry, new Map([...defaults, ...props]));
            }
        }
    }

    if (entries?.type === 'array') {
        walk(entries, new Map());
    }

    const tools: ToolContribution[] = [];
    const seenTools = new Set<string>();

    function toolEntry(node: Node, props: Props) {
        const name = props.get('name');
        if (name?.type !== 'string' || !name.value) {
            fail(node, 'Every tool needs a "name" (or, for a group, a "tools" array)');
            return;
        }
        if (!/^[\w-]+$/.test(name.value)) {
            fail(name, `Tool name "${name.value}" may only contain letters, digits, underscores and hyphens`);
        }
        for (const key of ['displayName', 'modelDescription']) {
            if (props.get(key)?.type !== 'string') {
                fail(node, `Tool "${name.value}" needs a "${key}"`);
            }
        }
        if (seenTools.has(name.value)) {
            fail(name, `Tool "${name.value}" is declared more than once`);
        }
        seenTools.add(name.value);

        const schema = props.get('inputSchema');
        if (schema && (schema.type !== 'object' || getNodeValue(schema).type !== 'object')) {
            fail(schema, `The "inputSchema" of tool "${name.value}" must describe an object ("type": "object")`);
        }

        const contribution: Record<string, unknown> = {};
        for (const key of kToolKeys) {
            const value = props.get(key);
            if (value) contribution[key] = getNodeValue(value);
        }
        for (const [key, value] of props) {
            if (!([...kToolKeys, ...kToolGroupKeys] as string[]).includes(key)) {
                warn(keyOf(value), `Unknown key "${key}" in tool "${name.value}"; copying it to package.json as-is`);
                contribution[key] = getNodeValue(value);
            }
        }
        tools.push(contribution as ToolContribution);
    }

    function walkTools(list: Node, defaults: Props) {
        for (const entry of list.children ?? []) {
            if (entry.type !== 'object') {
                fail(entry, 'Expected a tool object, or a group with a "tools" array');
                continue;
            }

            const props = properties(entry);
            const nested = props.get('tools');
            if (nested && !props.has('name')) {
                if (nested.type !== 'array') {
                    fail(nested, 'A group\'s "tools" must be an array');
                    continue;
                }
                const groupDefaults = new Map(defaults);
                for (const [key, value] of props) {
                    if (!(kToolGroupKeys as readonly string[]).includes(key)) groupDefaults.set(key, value);
                }
                walkTools(nested, groupDefaults);
            } else {
                toolEntry(entry, new Map([...defaults, ...props]));
            }
        }
    }

    if (toolEntries?.type === 'array') {
        walkTools(toolEntries, new Map());
    }

    if (problems.length) {
        throw new ManifestError(problems);
    }

    return {
        commands,
        menus: ownsMenus ? menus : undefined,
        keybindings: ownsKeybindings ? keybindings : undefined,
        ownsMenus,
        ownsKeybindings,
        tools: toolEntries ? tools : undefined,
        ownsTools: toolEntries !== undefined,
        typesFile,
        warnings,
    };
}

function runtimeOptionsMessage(id: string, props: Props): string {
    const value = (key: string) => {
        const node = props.get(key);
        return node ? getNodeValue(node) : undefined;
    };
    const quote = (s: unknown) => `'${String(s).replace(/'/g, "\\'")}'`;

    const options: string[] = [];
    const progress = value('progress') ?? value('status');
    if (progress !== undefined) {
        const fields = [`title: ${quote(progress)}`];
        if (value('status') !== undefined && value('progress') === undefined) fields.push(`location: 'window'`);
        if (value('cancellable')) fields.push('cancellable: true');
        options.push(fields.length === 1 ? `progress: ${quote(progress)}` : `progress: { ${fields.join(', ')} }`);
    } else if (value('cancellable')) {
        options.push(`progress: { title: '…', cancellable: true }`);
    }

    const multiSelect = props.has('isMultiSelect')
        ? ' "isMultiSelect" is no longer needed: every command receives args.selection and args.uris.'
        : '';

    const moved = options.length
        ? `Progress options moved to the @cmd decorator: @cmd('${id}', { ${options.join(', ')} }).`
        : '';

    return `${moved}${multiSelect}`.trim() + ' Remove these keys from commands.jsonc.';
}
