import { parse } from 'jsonc-parser';
import { describe, expect, it } from 'vitest';
import { init, parseManifest, sync } from '../../src/build';
import { packageJSON, project } from '../support/project';

const kSchema = './node_modules/vscode-command-kit/schema/commands.schema.json';

const sorted = (entries: object[] = []) => entries.map(e => JSON.stringify(e)).sort();

describe('init', () => {
    it('moves commands, menus and keybindings from package.json into commands.jsonc', () => {
        const contributes = {
            commands: [
                { command: 'ext.open', title: 'Open', icon: '$(folder)' },
                { command: 'ext.close', title: 'Close' },
                { command: 'ext.item', title: 'Item Action' },
            ],
            menus: {
                commandPalette: [{ command: 'ext.item', when: 'false' }],
                'explorer/context': [{ command: 'ext.open', when: 'explorerResourceIsFolder', group: 'navigation' }],
                'view/item/context': [
                    { command: 'ext.item', when: 'view == items', group: 'inline' },
                    { command: 'ext.item', when: 'view == items', group: '1_actions' },
                    { command: 'workbench.action.files.save', group: 'z' },
                ],
            },
            keybindings: [{ command: 'ext.open', key: 'ctrl+o', mac: 'cmd+o' }],
        };
        const p = project({ 'package.json': packageJSON(contributes) });

        init({ root: p.root, typesFile: 'src/generated/commands.d.ts' });

        const text = p.read('commands.jsonc');
        expect(text.startsWith('//')).toBe(true);
        expect(text).toContain(kSchema);

        const manifest = parseManifest(text);
        expect(manifest.typesFile).toBe('src/generated/commands.d.ts');
        expect(manifest.commands).toEqual(contributes.commands);

        const raw = parse(text);
        expect(raw.commands[2]).toMatchObject({
            palette: false,
            menus: {
                'view/item/context': [
                    { when: 'view == items', group: 'inline' },
                    { when: 'view == items', group: '1_actions' },
                ],
            },
        });
        expect(raw.commands[0].keybindings).toEqual({ key: 'ctrl+o', mac: 'cmd+o' });

        // package.json contributes are equivalent after syncing from the new manifest
        const after = p.json('package.json').contributes;
        expect(after.commands).toEqual(contributes.commands);
        expect(after.keybindings).toEqual(contributes.keybindings);
        for (const menu of Object.keys(contributes.menus) as (keyof typeof contributes.menus)[]) {
            expect(sorted(after.menus[menu])).toEqual(sorted(contributes.menus[menu]));
        }
        expect(p.exists('src/generated/commands.d.ts')).toBe(true);
    });

    it('converts an existing commands.jsonc array, keeping its comments', () => {
        const p = project({
            'package.json': packageJSON({
                commands: [],
                menus: { 'editor/title': [{ command: 'ext.open', group: 'navigation' }] },
            }),
            'commands.jsonc': [
                '[',
                '    // Files //',
                '    {',
                '        "command": "ext.open", // the main one',
                '        "title": "Open"',
                '    },',
                ']',
                '',
            ].join('\n'),
        });

        init({ root: p.root });

        const text = p.read('commands.jsonc');
        expect(text).toContain(kSchema);
        expect(text).toContain('        // Files //');
        expect(text).toContain('"command": "ext.open", // the main one');
        expect(parseManifest(text).menus).toEqual({ 'editor/title': [{ command: 'ext.open', group: 'navigation' }] });
    });

    it('moves agent tools from package.json into commands.jsonc', () => {
        const tools = [{ name: 'ext_status', displayName: 'Status', modelDescription: 'Shows status.', tags: ['ext'] }];
        const fresh = project({ 'package.json': packageJSON({ commands: [], languageModelTools: tools }) });
        init({ root: fresh.root });
        expect(parseManifest(fresh.read('commands.jsonc'))).toMatchObject({ tools, ownsTools: true });
        expect(fresh.json('package.json').contributes.languageModelTools).toEqual(tools);

        const converted = project({
            'package.json': packageJSON({ commands: [], languageModelTools: tools }),
            'commands.jsonc': '[\n    // Files //\n    { "command": "ext.open", "title": "Open" }\n]\n',
        });
        init({ root: converted.root });
        const text = converted.read('commands.jsonc');
        expect(text).toContain('// Files //');
        expect(parseManifest(text)).toMatchObject({ tools, ownsTools: true });
    });

    it('adds a prepare script', () => {
        const fresh = project({ 'package.json': packageJSON({ commands: [] }) });
        init({ root: fresh.root });
        expect(fresh.json('package.json').scripts.prepare).toBe('command-kit sync');

        const existing = project({ 'package.json': packageJSON({ commands: [] }, { scripts: { prepare: 'husky' } }) });
        init({ root: existing.root });
        expect(existing.json('package.json').scripts.prepare).toBe('husky && command-kit sync');
    });

    it('can run again without changing anything', () => {
        const p = project({
            'package.json': packageJSON({
                commands: [{ command: 'ext.open', title: 'Open' }],
                menus: { 'editor/title': [{ command: 'ext.open' }] },
                keybindings: [{ command: 'ext.open', key: 'ctrl+o' }],
            }),
        });

        init({ root: p.root });
        const manifest = p.read('commands.jsonc');
        const pkg = p.read('package.json');

        init({ root: p.root });
        expect(p.read('commands.jsonc')).toBe(manifest);
        expect(p.read('package.json')).toBe(pkg);
        expect(sync({ root: p.root }).changed).toEqual([]);
    });
});
