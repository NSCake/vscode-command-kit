import * as fs from 'node:fs';
import * as path from 'node:path';
import { applyEdits, FormattingOptions, JSONPath, modify } from 'jsonc-parser';
import { JSONSchema, Keybinding, Manifest, MenuItem, parseManifest } from './manifest';

export interface SyncOptions {
    /** The extension's root directory. Defaults to the current directory. */
    root?: string;
    /** Path to commands.jsonc, relative to `root` */
    manifest?: string;
    /** Path to package.json, relative to `root` */
    packageJson?: string;
}

export interface SyncResult {
    /** Files that were updated (by `sync`) or are out of date (by `check`), relative to `root` */
    changed: string[];
    /** Problems in commands.jsonc that aren't errors, with their positions */
    warnings: string[];
    /**
     * Menu items and keybindings removed from package.json because they belong to the extension's own
     * commands (declared in commands.jsonc, or removed from it since the last sync), but aren't declared
     * there. Formatted as `menus.<menu>: <json>` or `keybindings: <json>`.
     */
    removed: string[];
}

interface PlannedFile {
    path: string;
    relative: string;
    before: string | undefined;
    after: string;
}

export function resolvePaths(options: SyncOptions) {
    const root = path.resolve(options.root ?? process.cwd());
    return {
        root,
        manifest: path.resolve(root, options.manifest ?? 'commands.jsonc'),
        packageJson: path.resolve(root, options.packageJson ?? 'package.json'),
    };
}

/** Indentation and line endings of a JSON document */
export function detectFormatting(text: string): FormattingOptions {
    const eol = text.includes('\r\n') ? '\r\n' : '\n';
    const indent = /^([ \t]+)\S/m.exec(text)?.[1];
    if (indent?.startsWith('\t')) {
        return { insertSpaces: false, tabSize: 4, eol };
    }
    return { insertSpaces: true, tabSize: indent?.length || 4, eol };
}

/** Set (or, with `undefined`, remove) the value at `jsonPath`, keeping the rest of the text as-is */
export function setJSONValue(text: string, jsonPath: JSONPath, value: unknown, formatting = detectFormatting(text)): string {
    return applyEdits(text, modify(text, jsonPath, value, { formattingOptions: formatting }));
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Merge entries generated from commands.jsonc into existing ones. Existing entries for the
 * extension's own commands are replaced; all others are kept, in front.
 */
function mergeOwned<T extends { command?: string }>(
    existing: T[] = [],
    generated: T[] = [],
    owned: Set<string>,
    label: string,
    removed: string[],
): T[] {
    const isOwned = (entry: T) => typeof entry.command === 'string' && owned.has(entry.command);

    for (const entry of existing.filter(isOwned)) {
        if (!generated.some(g => same(g, entry))) {
            removed.push(`${label}: ${JSON.stringify(entry)}`);
        }
    }

    return [...existing.filter(e => !isOwned(e)), ...generated];
}

function mergeMenus(
    existing: Record<string, MenuItem[]> = {},
    manifest: Manifest,
    owned: Set<string>,
    removed: string[],
): Record<string, MenuItem[]> | undefined {
    const generated = manifest.menus ?? {};
    const merged: Record<string, MenuItem[]> = {};

    for (const menu of new Set([...Object.keys(existing), ...Object.keys(generated)])) {
        const items = mergeOwned(existing[menu], generated[menu], owned, `menus.${menu}`, removed);
        if (items.length) {
            merged[menu] = items;
        }
    }

    return Object.keys(merged).length ? merged : undefined;
}

function escapeComment(text: string): string {
    return text.replace(/\*\//g, '*\\/');
}

const kIdentifier = /^[A-Za-z_$][\w$]*$/;

/** A TypeScript type for a JSON schema, indented for a declaration at `indent` */
export function schemaToType(schema: JSONSchema | undefined, indent = ''): string {
    if (!schema || typeof schema !== 'object') {
        return 'unknown';
    }

    const union = (types: string[]) => [...new Set(types)].join(' | ') || 'never';
    const literal = (value: unknown) => typeof value === 'string'
        ? `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`
        : JSON.stringify(value);

    if (schema.const !== undefined) {
        return literal(schema.const);
    }
    if (Array.isArray(schema.enum)) {
        return union(schema.enum.map(literal));
    }
    const alternatives = schema.anyOf ?? schema.oneOf;
    if (Array.isArray(alternatives)) {
        return union(alternatives.map(s => schemaToType(s, indent)));
    }
    if (Array.isArray(schema.type)) {
        return union(schema.type.map(type => schemaToType({ ...schema, type }, indent)));
    }

    switch (schema.type) {
        case 'string': return 'string';
        case 'number':
        case 'integer': return 'number';
        case 'boolean': return 'boolean';
        case 'null': return 'null';
        case 'array': {
            const item = Array.isArray(schema.items) || !schema.items ? 'unknown' : schemaToType(schema.items, indent);
            return /[ |]/.test(item) && !item.startsWith('{') ? `(${item})[]` : `${item}[]`;
        }
        case 'object': {
            const properties = Object.entries(schema.properties ?? {});
            const extra = typeof schema.additionalProperties === 'object' ? schema.additionalProperties : undefined;
            if (!properties.length && !extra) {
                return 'object';
            }

            const inner = `${indent}    `;
            const required = new Set(schema.required ?? []);
            const lines = properties.map(([name, property]) => {
                const key = kIdentifier.test(name) ? name : literal(name);
                const doc = property?.description ? `${inner}/** ${escapeComment(property.description)} */\n` : '';
                return `${doc}${inner}${key}${required.has(name) ? '' : '?'}: ${schemaToType(property, inner)};`;
            });
            if (extra) {
                lines.push(`${inner}[key: string]: ${schemaToType(extra, inner)};`);
            }
            return `{\n${lines.join('\n')}\n${indent}}`;
        }
        default:
            return 'unknown';
    }
}

/** The declaration file that adds the declared command IDs and tools to `ContributedCommands`/`ContributedTools` */
export function generateTypes(manifest: Manifest, manifestName: string): string {
    const quote = (id: string) => `'${id.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;

    const commands = manifest.commands.map(({ command, title, category }) => {
        const label = category ? `${category}: ${title}` : title;
        return `        /** ${escapeComment(label)} */\n        ${quote(command)}: true;\n`;
    });

    const lines = [
        `// Generated by vscode-command-kit from ${manifestName}. Do not edit.`,
        '// Regenerated by `npx command-kit sync`, and by the command-kit bundler plugins.',
        '',
        'export {};',
        '',
        "declare module 'vscode-command-kit' {",
        '    interface ContributedCommands {',
        commands.join('').trimEnd(),
        '    }',
    ];

    if (manifest.tools) {
        const tools = manifest.tools.map(({ name, displayName, inputSchema }) =>
            `        /** ${escapeComment(displayName)} */\n        ${quote(name)}: ${schemaToType(inputSchema ?? { type: 'object' }, '        ')};\n`
        );
        lines.push('    interface ContributedTools {', tools.join('').trimEnd(), '    }');
    }

    lines.push('}', '');
    return lines.join('\n');
}

function readIfExists(file: string): string | undefined {
    return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : undefined;
}

function relative(root: string, file: string): string {
    return path.relative(root, file).split(path.sep).join('/');
}

function plan(options: SyncOptions): { files: PlannedFile[]; warnings: string[]; removed: string[] } {
    const paths = resolvePaths(options);
    const manifestName = relative(paths.root, paths.manifest);

    const manifestText = readIfExists(paths.manifest);
    if (manifestText === undefined) {
        throw new Error(
            `${manifestName} not found. Run \`npx command-kit init\` to create it from package.json.`
        );
    }

    const packageText = readIfExists(paths.packageJson);
    if (packageText === undefined) {
        throw new Error(`${relative(paths.root, paths.packageJson)} not found`);
    }

    const manifest = parseManifest(manifestText, manifestName);
    const packageJSON = JSON.parse(packageText);
    const contributes = packageJSON.contributes ?? {};
    // The extension's own commands: those declared now, and those removed from commands.jsonc since the last sync
    const owned = new Set([
        ...manifest.commands.map(c => c.command),
        ...(contributes.commands ?? []).map((c: { command?: string }) => c.command),
    ]);
    const removed: string[] = [];

    let updated = packageText;
    const update = (key: string, value: unknown) => {
        if (!same(contributes[key], value)) {
            updated = setJSONValue(updated, ['contributes', key], value);
        }
    };

    update('commands', manifest.commands);
    if (manifest.ownsMenus) {
        update('menus', mergeMenus(contributes.menus, manifest, owned, removed));
    }
    if (manifest.ownsTools) {
        update('languageModelTools', manifest.tools?.length ? manifest.tools : undefined);
    }
    if (manifest.ownsKeybindings) {
        const keybindings = mergeOwned<Keybinding>(contributes.keybindings, manifest.keybindings, owned, 'keybindings', removed);
        update('keybindings', keybindings.length ? keybindings : undefined);
    }

    const files: PlannedFile[] = [{
        path: paths.packageJson,
        relative: relative(paths.root, paths.packageJson),
        before: packageText,
        after: updated,
    }];

    if (manifest.typesFile) {
        const typesPath = path.resolve(path.dirname(paths.manifest), manifest.typesFile);
        files.push({
            path: typesPath,
            relative: relative(paths.root, typesPath),
            before: readIfExists(typesPath),
            after: generateTypes(manifest, path.basename(paths.manifest)),
        });
    }

    return { files, warnings: manifest.warnings, removed };
}

/** Update package.json (and the types file, if configured) from commands.jsonc */
export function sync(options: SyncOptions = {}): SyncResult {
    const { files, warnings, removed } = plan(options);
    const changed = files.filter(f => f.before !== f.after);

    for (const file of changed) {
        fs.mkdirSync(path.dirname(file.path), { recursive: true });
        fs.writeFileSync(file.path, file.after);
    }

    return { changed: changed.map(f => f.relative), warnings, removed };
}

/** Like `sync`, but only reports which files are out of date */
export function check(options: SyncOptions = {}): SyncResult {
    const { files, warnings, removed } = plan(options);
    return { changed: files.filter(f => f.before !== f.after).map(f => f.relative), warnings, removed };
}
