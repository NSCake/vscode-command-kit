import Ajv from 'ajv';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { parse } from 'jsonc-parser';
import { describe, expect, it } from 'vitest';
import {
    kCommandKitKeys,
    kContributionKeys,
    kGroupKeys,
    kRootKeys,
    kRuntimeKeys,
    kToolGroupKeys,
    kToolKeys,
} from '../../src/build/manifest';

const schemaPath = path.resolve(__dirname, '../../schema/commands.schema.json');
const schema = JSON.parse(fs.readFileSync(schemaPath, 'utf8'));

// VS Code's JSON language service understands these extra keywords
const ajv = new Ajv({ allErrors: true, strict: false });
const validate = ajv.compile(schema);
const valid = (text: string) => validate(parse(text));

describe('schema', () => {
    it('accepts the array format', () => {
        expect(valid('[{ "command": "ext.open", "title": "Open", "icon": "$(folder)" }]')).toBe(true);
    });

    it('accepts the object format with groups, menus and keybindings', () => {
        expect(valid(`{
            "$schema": "./node_modules/vscode-command-kit/schema/commands.schema.json",
            "typesFile": "src/generated/commands.d.ts",
            "commands": [
                {
                    "group": "IDA",
                    "category": "IDA",
                    "palette": "ext.idaRunning",
                    "commands": [
                        { "command": "ida.rename", "title": "Rename", "keybindings": { "key": "f2", "when": "editorFocus" } },
                        { "command": "ida.comment", "title": "Comment", "icon": { "light": "a.svg", "dark": "b.svg" } }
                    ]
                },
                {
                    "command": "ext.unpack",
                    "title": "Unpack",
                    "shortTitle": "Unpack",
                    "enablement": "true",
                    "palette": false,
                    "menus": {
                        "explorer/context": { "when": "resourceExtname == .ipa", "group": "7_modification" },
                        "my.custom/menu": [{ "group": "inline" }, { "group": "1_actions@1", "alt": "ext.other" }]
                    },
                    "keybindings": [{ "key": "ctrl+u", "mac": "cmd+u", "linux": "ctrl+u", "win": "ctrl+u", "args": [1] }]
                }
            ]
        }`)).toBe(true);
    });

    it('accepts tools, with groups', () => {
        expect(valid(`{
            "commands": [],
            "tools": [
                {
                    "group": "Library",
                    "tags": ["library"],
                    "tools": [
                        {
                            "name": "ext_listApps",
                            "displayName": "List Apps",
                            "modelDescription": "Lists the apps in the library.",
                            "userDescription": "List apps",
                            "toolReferenceName": "listApps",
                            "canBeReferencedInPrompt": true,
                            "icon": "$(library)",
                            "when": "true",
                            "inputSchema": { "type": "object", "properties": { "filter": { "type": "string" } } }
                        }
                    ]
                }
            ]
        }`)).toBe(true);
        expect(valid('{ "commands": [], "tools": [{ "name": "ext_a", "displayName": "A" }] }')).toBe(false);
    });

    it('rejects commands without a title', () => {
        expect(valid('[{ "command": "ext.open" }]')).toBe(false);
    });

    it('rejects options that moved to the @cmd decorator', () => {
        for (const key of kRuntimeKeys) {
            expect(valid(`[{ "command": "a", "title": "A", "${key}": true }]`), key).toBe(false);
        }
    });

    it('rejects keybindings without a key and malformed menus', () => {
        expect(valid('[{ "command": "a", "title": "A", "keybindings": { "when": "x" } }]')).toBe(false);
        expect(valid('[{ "command": "a", "title": "A", "menus": { "explorer/context": "x" } }]')).toBe(false);
    });

    it('describes the same keys that the tool understands', () => {
        const { command, group } = schema.definitions;
        expect(Object.keys(command.properties).sort()).toEqual(
            [...kContributionKeys, ...kCommandKitKeys, ...kRuntimeKeys].sort()
        );
        expect(Object.keys(group.properties).sort()).toEqual(
            [...kGroupKeys, ...kContributionKeys.filter(k => k !== 'command'), ...kCommandKitKeys, ...kRuntimeKeys].sort()
        );
        expect(Object.keys(schema.definitions.document.properties).sort()).toEqual([...kRootKeys].sort());
        expect(Object.keys(schema.definitions.tool.properties).sort()).toEqual([...kToolKeys].sort());
        expect(Object.keys(schema.definitions.toolGroup.properties).sort()).toEqual(
            [...kToolGroupKeys, ...kToolKeys.filter(k => k !== 'name')].sort()
        );
    });

    it('documents every property', () => {
        const undocumented: string[] = [];
        const visit = (node: any, at: string) => {
            for (const [key, value] of Object.entries<any>(node?.properties ?? {})) {
                const target = value.$ref ? schema.definitions[value.$ref.split('/').pop()] : value;
                if (!value.markdownDescription && !target?.markdownDescription && !target?.deprecationMessage) {
                    undocumented.push(`${at}.${key}`);
                }
            }
        };
        for (const [name, definition] of Object.entries(schema.definitions)) {
            visit(definition, name);
        }
        expect(undocumented).toEqual([]);
    });
});
