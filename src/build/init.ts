import * as fs from 'node:fs';
import * as path from 'node:path';
import { JSONPath, Node, parseTree } from 'jsonc-parser';
import type { Keybinding, MenuItem } from './manifest';
import { detectFormatting, resolvePaths, setJSONValue, sync, SyncOptions } from './sync';

export interface InitOptions extends SyncOptions {
    /** Where to generate command ID types, relative to commands.jsonc */
    typesFile?: string;
}

export interface InitResult {
    /** What `init` did, and what to do next */
    messages: string[];
}

export const kSchemaPath = './node_modules/vscode-command-kit/schema/commands.schema.json';

const kHeaderMarker = '// Schema and docs:';
const kHeader = [
    '// The commands and agent tools this extension contributes. `command-kit sync` (run by `npm install`,',
    '// and by the command-kit bundler plugins) copies them to package.json, along with the menus,',
    '// keybindings and command palette visibility declared here. Edit them here, not in package.json.',
    '//',
    `${kHeaderMarker} node_modules/vscode-command-kit/schema/commands.schema.json and README.md`,
    "// Handlers: methods decorated with @cmd('<command>') or @tool('<name>'), registered by Commands.init(context)",
];

/** Find every command object in commands.jsonc, including those in groups, with its JSON path */
function commandNodes(list: Node | undefined, listPath: JSONPath): { id: string; node: Node; path: JSONPath }[] {
    const found: { id: string; node: Node; path: JSONPath }[] = [];

    (list?.children ?? []).forEach((entry, index) => {
        const entryPath = [...listPath, index];
        const props = new Map((entry.children ?? []).map(p => [p.children?.[0]?.value, p.children?.[1]]));
        const id = props.get('command');
        const nested = props.get('commands');

        if (id?.type === 'string') {
            found.push({ id: id.value, node: entry, path: entryPath });
        } else if (nested?.type === 'array') {
            found.push(...commandNodes(nested, [...entryPath, 'commands']));
        }
    });

    return found;
}

const hasKey = (node: Node, key: string) => (node.children ?? []).some(p => p.children?.[0]?.value === key);
const one = <T>(items: T[]): T | T[] => (items.length === 1 ? items[0] : items);

function without<T extends object>(entry: T, key: string): Partial<T> {
    const copy: any = { ...entry };
    delete copy[key];
    return copy;
}

/** Indent every line after the first by `indent` */
function reindent(text: string, indent: string): string {
    return text.split('\n').map((line, i) => (i === 0 || !line.trim() ? line : indent + line)).join('\n');
}

/**
 * Create commands.jsonc from package.json, or convert an existing array-form commands.jsonc to the
 * object form. Moves menu items and keybindings for the declared commands into commands.jsonc,
 * adds `command-kit sync` to the prepare script, and syncs. Safe to run again.
 */
export function init(options: InitOptions = {}): InitResult {
    const paths = resolvePaths(options);
    const messages: string[] = [];
    const manifestName = path.relative(paths.root, paths.manifest).split(path.sep).join('/');

    let packageText = fs.readFileSync(paths.packageJson, 'utf8');
    const packageJSON = JSON.parse(packageText);
    const contributes = packageJSON.contributes ?? {};
    const packageFormatting = detectFormatting(packageText);
    const indentUnit = packageFormatting.insertSpaces ? ' '.repeat(packageFormatting.tabSize ?? 4) : '\t';

    let text: string;
    if (!fs.existsSync(paths.manifest)) {
        const document: Record<string, unknown> = { $schema: kSchemaPath };
        if (options.typesFile) document.typesFile = options.typesFile;
        document.commands = contributes.commands ?? [];
        if (contributes.languageModelTools?.length) {
            document.tools = contributes.languageModelTools;
        }
        text = `${kHeader.join('\n')}\n${JSON.stringify(document, null, indentUnit)}\n`;
        messages.push(`Created ${manifestName} with the ${(contributes.commands ?? []).length} commands in package.json`);
        if (contributes.languageModelTools?.length) {
            messages.push(`Moved ${contributes.languageModelTools.length} agent tools from package.json into ${manifestName}`);
        }
    } else {
        text = fs.readFileSync(paths.manifest, 'utf8');
        const root = parseTree(text, [], { allowTrailingComma: true });
        const eol = detectFormatting(text).eol!;

        if (root?.type === 'array') {
            const indent = /^([ \t]+)\S/m.exec(text)?.[1] ?? indentUnit;
            const before = text.slice(0, root.offset);
            const array = text.slice(root.offset, root.offset + root.length);
            const after = text.slice(root.offset + root.length);
            const typesLine = options.typesFile ? `${indent}"typesFile": ${JSON.stringify(options.typesFile)},${eol}` : '';

            text = before + [
                `{${eol}`,
                `${indent}"$schema": ${JSON.stringify(kSchemaPath)},${eol}`,
                typesLine,
                `${indent}"commands": ${reindent(array, indent)}${eol}`,
                '}',
            ].join('') + after;
            messages.push(`Converted ${manifestName} to the object format`);
        } else if (root?.type === 'object') {
            const formatting = detectFormatting(text);
            if (!hasKey(root, '$schema')) {
                text = setJSONValue(text, ['$schema'], kSchemaPath, formatting);
            }
            if (options.typesFile) {
                text = setJSONValue(text, ['typesFile'], options.typesFile, formatting);
            }
        } else {
            throw new Error(`${manifestName} must contain an array of commands, or an object with a "commands" array`);
        }

        if (!text.includes(kHeaderMarker)) {
            text = `${kHeader.join(eol)}${eol}${text}`;
        }
    }

    // Move agent tools from package.json into commands.jsonc
    const formatting = detectFormatting(text);
    const parsed = parseTree(text, [], { allowTrailingComma: true });
    const hasTools = parsed?.type === 'object' && hasKey(parsed, 'tools');
    if (!hasTools && contributes.languageModelTools?.length) {
        text = setJSONValue(text, ['tools'], contributes.languageModelTools, formatting);
        messages.push(`Moved ${contributes.languageModelTools.length} agent tools from package.json into ${manifestName}`);
    }

    // Move menu items and keybindings for declared commands from package.json into commands.jsonc
    const menus: Record<string, MenuItem[]> = contributes.menus ?? {};
    const keybindings: Keybinding[] = contributes.keybindings ?? [];
    let movedMenuItems = 0;
    let movedKeybindings = 0;

    const root = parseTree(text, [], { allowTrailingComma: true })!;
    const list = (root.children ?? []).find(p => p.children?.[0]?.value === 'commands')?.children?.[1];
    // Insert from the last command to the first, so earlier paths stay valid
    for (const { id, node, path: commandPath } of commandNodes(list, ['commands']).reverse()) {
        const additions: [string, unknown][] = [];

        if (!hasKey(node, 'palette') && !hasKey(node, 'menus')) {
            const inline: Record<string, MenuItem | MenuItem[]> = {};
            const paletteItems = (menus.commandPalette ?? []).filter(m => m.command === id);
            const simplePalette = paletteItems.length === 1 && Object.keys(paletteItems[0]).every(k => k === 'command' || k === 'when');

            if (simplePalette) {
                const when = paletteItems[0].when;
                additions.push(['palette', when === 'false' ? false : when ?? true]);
                movedMenuItems++;
            }

            for (const [menu, items] of Object.entries(menus)) {
                if (menu === 'commandPalette' && simplePalette) continue;
                const mine = items.filter(m => m.command === id).map(m => without(m, 'command'));
                if (mine.length) {
                    inline[menu] = one(mine);
                    movedMenuItems += mine.length;
                }
            }

            if (Object.keys(inline).length) {
                additions.push(['menus', inline]);
            }
        }

        if (!hasKey(node, 'keybindings')) {
            const mine = keybindings.filter(k => k.command === id).map(k => without(k, 'command'));
            if (mine.length) {
                additions.push(['keybindings', one(mine)]);
                movedKeybindings += mine.length;
            }
        }

        for (const [key, value] of additions) {
            text = setJSONValue(text, [...commandPath, key], value, formatting);
        }
    }

    if (movedMenuItems || movedKeybindings) {
        messages.push(`Moved ${movedMenuItems} menu items and ${movedKeybindings} keybindings from package.json into ${manifestName}`);
    }

    fs.writeFileSync(paths.manifest, text);

    // Run `command-kit sync` on `npm install`
    const prepare: string | undefined = packageJSON.scripts?.prepare;
    if (!prepare?.includes('command-kit')) {
        const script = prepare ? `${prepare} && command-kit sync` : 'command-kit sync';
        packageText = setJSONValue(packageText, ['scripts', 'prepare'], script, packageFormatting);
        fs.writeFileSync(paths.packageJson, packageText);
        messages.push(`Set the prepare script to "${script}"`);
    }

    const result = sync(options);
    if (result.changed.length) {
        messages.push(`Synced ${result.changed.join(', ')}`);
    }
    for (const entry of result.removed) {
        messages.push(`Removed from package.json: ${entry}`);
    }

    messages.push(
        '',
        'Next steps:',
        "  1. Register commands when the extension activates: Commands.init(context), from 'vscode-command-kit'",
        "  2. Handle each command with a method decorated with @cmd('<command>'), in a class you import from",
        '     your extension. Enable "experimentalDecorators" in tsconfig.json, or add @commandClass to each class.',
        "  3. Sync on every build with CommandKitWebpackPlugin or commandKitEsbuildPlugin, from 'vscode-command-kit/build'",
        '  4. Run `npx command-kit check` in CI to catch a package.json that is out of date',
    );

    return { messages };
}
