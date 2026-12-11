import { describe, expect, it } from 'vitest';
import { parseManifest } from '../../src/build';

const parse = (text: string) => parseManifest(text, 'commands.jsonc');

describe('parseManifest', () => {
    it('reads a plain array with comments and trailing commas', () => {
        const manifest = parse(`[
            // Files //
            { "command": "ext.open", "title": "Open", "icon": "$(folder)" },
            /* block comment */
            { "command": "ext.close", "title": "Close", },
        ]`);

        expect(manifest.commands).toEqual([
            { command: 'ext.open', title: 'Open', icon: '$(folder)' },
            { command: 'ext.close', title: 'Close' },
        ]);
        expect(manifest.typesFile).toBeUndefined();
    });

    it('reads the object format', () => {
        const manifest = parse(`{
            "$schema": "./node_modules/vscode-command-kit/schema/commands.schema.json",
            "typesFile": "src/generated/commands.d.ts",
            "commands": [{ "command": "ext.open", "title": "Open" }],
        }`);

        expect(manifest.commands).toEqual([{ command: 'ext.open', title: 'Open' }]);
        expect(manifest.typesFile).toBe('src/generated/commands.d.ts');
    });

    it('applies group defaults to nested commands', () => {
        const manifest = parse(`{ "commands": [
            {
                "group": "IDA",
                "category": "IDA",
                "enablement": "ext.idaRunning",
                "commands": [
                    { "command": "ida.rename", "title": "Rename" },
                    { "command": "ida.comment", "title": "Comment", "enablement": "editorFocus" },
                    {
                        "palette": false,
                        "commands": [{ "command": "ida.internal", "title": "Internal" }]
                    }
                ]
            },
            { "command": "ext.other", "title": "Other" }
        ] }`);

        expect(manifest.commands).toEqual([
            { command: 'ida.rename', title: 'Rename', category: 'IDA', enablement: 'ext.idaRunning' },
            { command: 'ida.comment', title: 'Comment', category: 'IDA', enablement: 'editorFocus' },
            { command: 'ida.internal', title: 'Internal', category: 'IDA', enablement: 'ext.idaRunning' },
            { command: 'ext.other', title: 'Other' },
        ]);
        expect(manifest.menus?.commandPalette).toEqual([{ command: 'ida.internal', when: 'false' }]);
    });

    it('orders contribution keys consistently and passes unknown keys through with a warning', () => {
        const manifest = parse(`[
            { "enablement": "x", "icon": "$(add)", "title": "Add", "command": "ext.add", "futureKey": 1 }
        ]`);

        expect(Object.keys(manifest.commands[0])).toEqual(['command', 'title', 'icon', 'enablement', 'futureKey']);
        expect(manifest.warnings).toEqual([expect.stringMatching(/^commands\.jsonc:2:\d+: .*futureKey/)]);
    });

    it('hides commands from the command palette', () => {
        const manifest = parse(`[
            { "command": "ext.hidden", "title": "Hidden", "palette": false },
            { "command": "ext.sometimes", "title": "Sometimes", "palette": "editorLangId == swift" },
            { "command": "ext.shown", "title": "Shown", "palette": true }
        ]`);

        expect(manifest.menus).toEqual({
            commandPalette: [
                { command: 'ext.hidden', when: 'false' },
                { command: 'ext.sometimes', when: 'editorLangId == swift' },
            ],
        });
        expect(manifest.commands.every(c => !('palette' in c))).toBe(true);
    });

    it('expands inline menus', () => {
        const manifest = parse(`[
            {
                "command": "ext.unpack",
                "title": "Unpack",
                "menus": {
                    "explorer/context": { "when": "resourceExtname == .ipa", "group": "7_modification" },
                    "view/item/context": [
                        { "when": "view == lib", "group": "inline" },
                        { "when": "view == lib", "group": "1_actions@1" }
                    ]
                }
            }
        ]`);

        expect(manifest.menus).toEqual({
            'explorer/context': [{ command: 'ext.unpack', when: 'resourceExtname == .ipa', group: '7_modification' }],
            'view/item/context': [
                { command: 'ext.unpack', when: 'view == lib', group: 'inline' },
                { command: 'ext.unpack', when: 'view == lib', group: '1_actions@1' },
            ],
        });
        expect(Object.keys(manifest.menus!['explorer/context'][0])[0]).toBe('command');
        expect(manifest.ownsMenus).toBe(true);
        expect(manifest.ownsKeybindings).toBe(false);
    });

    it('expands inline keybindings', () => {
        const manifest = parse(`[
            { "command": "ext.a", "title": "A", "keybindings": { "key": "ctrl+a", "mac": "cmd+a", "when": "editorFocus" } },
            { "command": "ext.b", "title": "B", "keybindings": [{ "key": "ctrl+b" }, { "key": "ctrl+shift+b", "args": { "all": true } }] }
        ]`);

        expect(manifest.keybindings).toEqual([
            { command: 'ext.a', key: 'ctrl+a', mac: 'cmd+a', when: 'editorFocus' },
            { command: 'ext.b', key: 'ctrl+b' },
            { command: 'ext.b', key: 'ctrl+shift+b', args: { all: true } },
        ]);
        expect(manifest.ownsKeybindings).toBe(true);
        expect(manifest.ownsMenus).toBe(false);
    });

    it('reads agent tools, with group defaults', () => {
        const manifest = parse(`{
            "commands": [],
            "tools": [
                {
                    "group": "Library",
                    "tags": ["library"],
                    "canBeReferencedInPrompt": true,
                    "tools": [
                        {
                            "modelDescription": "Lists the apps in the library.",
                            "displayName": "List Apps",
                            "name": "ext_listApps"
                        },
                        {
                            "name": "ext_unpackApp",
                            "displayName": "Unpack App",
                            "modelDescription": "Unpacks an app.",
                            "tags": ["library", "files"],
                            "inputSchema": {
                                "type": "object",
                                "properties": { "path": { "type": "string" } },
                                "required": ["path"]
                            }
                        }
                    ]
                }
            ]
        }`);

        expect(manifest.tools).toEqual([
            {
                name: 'ext_listApps',
                displayName: 'List Apps',
                canBeReferencedInPrompt: true,
                modelDescription: 'Lists the apps in the library.',
                tags: ['library'],
            },
            {
                name: 'ext_unpackApp',
                displayName: 'Unpack App',
                canBeReferencedInPrompt: true,
                modelDescription: 'Unpacks an app.',
                tags: ['library', 'files'],
                inputSchema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
            },
        ]);
        expect(Object.keys(manifest.tools![0])).toEqual(['name', 'displayName', 'canBeReferencedInPrompt', 'modelDescription', 'tags']);
        expect(manifest.ownsTools).toBe(true);
    });

    it('only manages tools when commands.jsonc has a "tools" key', () => {
        expect(parse('[]').ownsTools).toBe(false);
        expect(parse('{ "commands": [] }').ownsTools).toBe(false);
        expect(parse('{ "commands": [], "tools": [] }')).toMatchObject({ ownsTools: true, tools: [] });
    });

    describe('errors', () => {
        const error = (text: string) => {
            try {
                parse(text);
            } catch (e) {
                return (e as Error).message;
            }
            throw new Error('expected parseManifest to throw');
        };

        it('reports syntax errors with their position', () => {
            expect(error('[\n  { "command": "ext.a" "title": "A" }\n]')).toMatch(/^commands\.jsonc:2:\d+: /);
        });

        it('requires a command ID and title', () => {
            expect(error('[\n  { "title": "A" }\n]')).toMatch(/^commands\.jsonc:2:3: .*"command"/);
            expect(error('[\n  { "command": "ext.a" }\n]')).toMatch(/^commands\.jsonc:2:3: .*"title"/);
        });

        it('rejects duplicate command IDs', () => {
            expect(error(`[
                { "command": "ext.a", "title": "A" },
                { "command": "ext.a", "title": "Again" }
            ]`)).toMatch(/^commands\.jsonc:3:\d+: .*ext\.a.*declared more than once/);
        });

        it('explains where runtime options moved', () => {
            const message = error('[\n  { "command": "ext.a", "title": "A", "progress": "Working…", "cancellable": true }\n]');
            expect(message).toMatch(/^commands\.jsonc:2:\d+: /);
            expect(message).toContain("@cmd('ext.a', { progress:");
        });

        it('requires menu and keybinding entries to be objects', () => {
            expect(error('[{ "command": "a", "title": "A", "menus": { "explorer/context": "oops" } }]')).toMatch(/explorer\/context/);
            expect(error('[{ "command": "a", "title": "A", "keybindings": { "when": "x" } }]')).toMatch(/"key"/);
        });

        it('validates tools', () => {
            const tools = (entries: string) => error(`{ "commands": [], "tools": [\n${entries}\n] }`);
            expect(tools('{ "displayName": "A", "modelDescription": "A" }')).toMatch(/^commands\.jsonc:2:1: .*"name"/);
            expect(tools('{ "name": "ext_a", "modelDescription": "A" }')).toMatch(/^commands\.jsonc:2:1: .*"displayName"/);
            expect(tools('{ "name": "ext_a", "displayName": "A" }')).toMatch(/^commands\.jsonc:2:1: .*"modelDescription"/);
            expect(tools('{ "name": "ext a", "displayName": "A", "modelDescription": "A" }')).toMatch(/letters, digits/);
            expect(tools([
                '{ "name": "ext_a", "displayName": "A", "modelDescription": "A" },',
                '{ "name": "ext_a", "displayName": "B", "modelDescription": "B" }',
            ].join('\n'))).toMatch(/^commands\.jsonc:3:\d+: .*ext_a.*declared more than once/);
            expect(tools('{ "name": "ext_a", "displayName": "A", "modelDescription": "A", "inputSchema": { "type": "string" } }'))
                .toMatch(/"inputSchema".*"type": "object"/);
        });

        it('rejects an unexpected root', () => {
            expect(error('"commands"')).toMatch(/array of commands, or an object/);
        });
    });
});
