import { describe, expect, it } from 'vitest';
import { check, sync } from '../../src/build';
import { packageJSON, project } from '../support/project';

describe('sync', () => {
    it('copies commands into package.json without touching anything else', () => {
        // 2-space indentation and a compact array, which a JSON.stringify round-trip would reformat
        const original = [
            '{',
            '  "name": "my-extension",',
            '  "keywords": ["a", "b"],',
            '  "contributes": {',
            '    "commands": [],',
            '    "configuration": { "title": "Mine" }',
            '  }',
            '}',
            '',
        ].join('\n');

        const p = project({
            'package.json': original,
            'commands.jsonc': '[ { "command": "ext.open", "title": "Open" } ]',
        });

        const result = sync({ root: p.root });
        expect(result.changed).toEqual(['package.json']);

        const text = p.read('package.json');
        expect(text).toContain('  "keywords": ["a", "b"],');
        expect(text).toContain('    "configuration": { "title": "Mine" }');
        expect(text).toContain([
            '    "commands": [',
            '      {',
            '        "command": "ext.open",',
            '        "title": "Open"',
            '      }',
            '    ],',
        ].join('\n'));
        expect(text.endsWith('}\n')).toBe(true);
    });

    it('does not rewrite files that are up to date', () => {
        const p = project({
            'package.json': packageJSON({ commands: [{ command: 'ext.open', title: 'Open' }] }),
            'commands.jsonc': '[ { "command": "ext.open", "title": "Open" } ]',
        });

        const before = p.read('package.json');
        expect(sync({ root: p.root }).changed).toEqual([]);
        expect(p.read('package.json')).toBe(before);
    });

    it('adds contributes when it is missing', () => {
        const p = project({
            'package.json': { name: 'my-extension' },
            'commands.jsonc': '[ { "command": "ext.open", "title": "Open" } ]',
        });

        sync({ root: p.root });
        expect(p.json('package.json').contributes).toEqual({ commands: [{ command: 'ext.open', title: 'Open' }] });
    });

    it('leaves menus and keybindings alone unless commands.jsonc declares them', () => {
        const contributes = {
            commands: [{ command: 'ext.open', title: 'Open' }],
            menus: { 'explorer/context': [{ command: 'ext.open' }] },
            keybindings: [{ command: 'ext.open', key: 'ctrl+o' }],
        };
        const p = project({
            'package.json': packageJSON(contributes),
            'commands.jsonc': '[ { "command": "ext.open", "title": "Open Files" } ]',
        });

        sync({ root: p.root });
        expect(p.json('package.json').contributes).toEqual({
            ...contributes,
            commands: [{ command: 'ext.open', title: 'Open Files' }],
        });
    });

    it('owns the menu entries of declared commands once commands.jsonc declares menus', () => {
        const p = project({
            'package.json': packageJSON({
                commands: [],
                submenus: [{ id: 'ext.more', label: 'More' }],
                menus: {
                    'explorer/context': [
                        { command: 'ext.open', when: 'stale' },
                        { command: 'other.extension.command' },
                        { submenu: 'ext.more', group: 'z' },
                    ],
                    'view/title': [{ command: 'ext.removed', group: 'navigation' }],
                },
            }),
            'commands.jsonc': `[
                { "command": "ext.open", "title": "Open", "menus": { "explorer/context": { "when": "fresh" } } },
                { "command": "ext.removed", "title": "Removed" },
                { "command": "ext.hidden", "title": "Hidden", "palette": false }
            ]`,
        });

        const result = sync({ root: p.root });
        expect(p.json('package.json').contributes.menus).toEqual({
            'explorer/context': [
                { command: 'other.extension.command' },
                { submenu: 'ext.more', group: 'z' },
                { command: 'ext.open', when: 'fresh' },
            ],
            commandPalette: [{ command: 'ext.hidden', when: 'false' }],
        });
        expect(result.removed).toEqual([
            'menus.explorer/context: {"command":"ext.open","when":"stale"}',
            'menus.view/title: {"command":"ext.removed","group":"navigation"}',
        ]);
    });

    it('owns the keybindings of declared commands once commands.jsonc declares keybindings', () => {
        const p = project({
            'package.json': packageJSON({
                commands: [],
                keybindings: [
                    { command: 'ext.open', key: 'ctrl+o' },
                    { command: 'other.extension.command', key: 'ctrl+x' },
                ],
            }),
            'commands.jsonc': '[ { "command": "ext.open", "title": "Open", "keybindings": { "key": "ctrl+shift+o" } } ]',
        });

        sync({ root: p.root });
        expect(p.json('package.json').contributes.keybindings).toEqual([
            { command: 'other.extension.command', key: 'ctrl+x' },
            { command: 'ext.open', key: 'ctrl+shift+o' },
        ]);
    });

    it('removes the menu items and keybindings of commands removed from commands.jsonc', () => {
        const p = project({
            'package.json': packageJSON({
                commands: [
                    { command: 'ext.open', title: 'Open' },
                    { command: 'ext.removed', title: 'Removed' },
                ],
                menus: {
                    'editor/title': [{ command: 'ext.removed' }, { command: 'other.extension.command' }],
                },
                keybindings: [
                    { command: 'ext.removed', key: 'ctrl+r' },
                    { command: 'other.extension.command', key: 'ctrl+x' },
                ],
            }),
            'commands.jsonc': `[
                {
                    "command": "ext.open",
                    "title": "Open",
                    "menus": { "editor/title": {} },
                    "keybindings": { "key": "ctrl+o" }
                }
            ]`,
        });

        const result = sync({ root: p.root });
        expect(p.json('package.json').contributes).toEqual({
            commands: [{ command: 'ext.open', title: 'Open' }],
            menus: { 'editor/title': [{ command: 'other.extension.command' }, { command: 'ext.open' }] },
            keybindings: [{ command: 'other.extension.command', key: 'ctrl+x' }, { command: 'ext.open', key: 'ctrl+o' }],
        });
        expect(result.removed).toEqual([
            'menus.editor/title: {"command":"ext.removed"}',
            'keybindings: {"command":"ext.removed","key":"ctrl+r"}',
        ]);
    });

    it('generates command ID types', () => {
        const p = project({
            'package.json': packageJSON(),
            'commands.jsonc': `{
                "typesFile": "src/generated/commands.d.ts",
                "commands": [
                    { "command": "ext.open", "title": "Open */ Things", "category": "Ext" },
                    { "command": "ext.close", "title": "Close" }
                ]
            }`,
        });

        expect(sync({ root: p.root }).changed).toEqual(['package.json', 'src/generated/commands.d.ts']);

        const types = p.read('src/generated/commands.d.ts');
        expect(types).toContain("declare module 'vscode-command-kit'");
        expect(types).toContain('interface ContributedCommands');
        expect(types).toMatch(/\/\*\* Ext: Open \*\\\/ Things \*\/\n\s+'ext\.open': true;/);
        expect(types).toContain("'ext.close': true;");
        expect(types).toContain('commands.jsonc');

        expect(sync({ root: p.root }).changed).toEqual([]);
    });

    it('manages contributes.languageModelTools once commands.jsonc has "tools"', () => {
        const existing = [{ name: 'ext_old', displayName: 'Old', modelDescription: 'Old.' }];
        const tool = { name: 'ext_new', displayName: 'New', modelDescription: 'New.' };

        const unmanaged = project({
            'package.json': packageJSON({ commands: [], languageModelTools: existing }),
            'commands.jsonc': '{ "commands": [] }',
        });
        sync({ root: unmanaged.root });
        expect(unmanaged.json('package.json').contributes.languageModelTools).toEqual(existing);

        const managed = project({
            'package.json': packageJSON({ commands: [], languageModelTools: existing }),
            'commands.jsonc': `{ "commands": [], "tools": [${JSON.stringify(tool)}] }`,
        });
        sync({ root: managed.root });
        expect(managed.json('package.json').contributes.languageModelTools).toEqual([tool]);

        managed.write('commands.jsonc', '{ "commands": [], "tools": [] }');
        sync({ root: managed.root });
        expect(managed.json('package.json').contributes).toEqual({ commands: [] });
    });

    it('generates tool input types from their schemas', () => {
        const p = project({
            'package.json': packageJSON(),
            'commands.jsonc': JSON.stringify({
                typesFile: 'commands.d.ts',
                commands: [],
                tools: [
                    {
                        name: 'ext_getApp',
                        displayName: 'Get App',
                        modelDescription: 'Downloads an app.',
                        inputSchema: {
                            type: 'object',
                            properties: {
                                bundleId: { type: 'string', description: 'The app\'s bundle ID */' },
                                version: { type: 'string' },
                                platform: { enum: ['ios', 'android'] },
                                count: { type: 'integer' },
                                paths: { type: 'array', items: { type: 'string' } },
                                either: { anyOf: [{ type: 'string' }, { type: 'number' }] },
                                'odd-name': { type: 'boolean' },
                                options: {
                                    type: 'object',
                                    properties: { force: { type: 'boolean' } },
                                    required: ['force'],
                                },
                            },
                            required: ['bundleId'],
                        },
                    },
                    { name: 'ext_status', displayName: 'Status', modelDescription: 'Shows status.' },
                ],
            }),
        });

        sync({ root: p.root });
        const types = p.read('commands.d.ts');
        expect(types).toContain([
            '    interface ContributedTools {',
            '        /** Get App */',
            "        'ext_getApp': {",
            "            /** The app's bundle ID *\\/ */",
            '            bundleId: string;',
            '            version?: string;',
            "            platform?: 'ios' | 'android';",
            '            count?: number;',
            '            paths?: string[];',
            '            either?: string | number;',
            "            'odd-name'?: boolean;",
            '            options?: {',
            '                force: boolean;',
            '            };',
            '        };',
            '        /** Status */',
            "        'ext_status': object;",
            '    }',
        ].join('\n'));
    });

    it('leaves tool types out when commands.jsonc has no "tools"', () => {
        const p = project({
            'package.json': packageJSON(),
            'commands.jsonc': '{ "typesFile": "commands.d.ts", "commands": [] }',
        });

        sync({ root: p.root });
        expect(p.read('commands.d.ts')).not.toContain('ContributedTools');
    });

    it('explains how to get started when commands.jsonc is missing', () => {
        const p = project({ 'package.json': packageJSON() });
        expect(() => sync({ root: p.root })).toThrow(/command-kit init/);
    });

    it('supports custom file locations', () => {
        const p = project({
            'ext/package.json': packageJSON(),
            'config/cmds.jsonc': '[ { "command": "ext.open", "title": "Open" } ]',
        });

        sync({ root: p.root, manifest: 'config/cmds.jsonc', packageJson: 'ext/package.json' });
        expect(p.json('ext/package.json').contributes.commands).toEqual([{ command: 'ext.open', title: 'Open' }]);
    });
});

describe('check', () => {
    it('reports stale files without writing them', () => {
        const p = project({
            'package.json': packageJSON({ commands: [] }),
            'commands.jsonc': '{ "typesFile": "commands.d.ts", "commands": [ { "command": "ext.open", "title": "Open" } ] }',
        });

        const before = p.read('package.json');
        expect(check({ root: p.root }).changed).toEqual(['package.json', 'commands.d.ts']);
        expect(p.read('package.json')).toBe(before);
        expect(p.exists('commands.d.ts')).toBe(false);

        sync({ root: p.root });
        expect(check({ root: p.root }).changed).toEqual([]);
    });
});
