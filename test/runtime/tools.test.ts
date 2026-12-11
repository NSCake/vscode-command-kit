import { describe, expect, it } from 'vitest';
import { fakeContext } from '../support/context';
import { load } from '../support/load';

/** The text of a tool result */
const text = (result: any): string => result.content.map((part: any) => part.value).join('');

const invoke = (vscode: any, name: string, input: object) =>
    vscode.lm.invokeTool(name, { input, toolInvocationToken: undefined });

describe('tools', () => {
    it('registers @tool methods on init, passing the input as named arguments', async () => {
        const { tool, commandClass, Commands, mock, vscode } = await load();
        let received: any;

        @commandClass
        class Library extends Commands {
            prefix = 'Found';

            @tool('ext_findApp')
            find(args: any) {
                received = args;
                return `${this.prefix} ${args.bundleId}`;
            }
        }

        expect(mock.tools.size).toBe(0);
        Commands.init(fakeContext({ tools: [{ name: 'ext_findApp' }] }));

        const result = await invoke(vscode, 'ext_findApp', { bundleId: 'com.example.app' });
        expect(text(result)).toBe('Found com.example.app');
        expect(received).toMatchObject({
            bundleId: 'com.example.app',
            invokedBy: 'tool',
            supplied: [{ bundleId: 'com.example.app' }],
            selection: [],
            uris: [],
        });
        expect(received.token).toBeDefined();
        expect(Library.instance().prefix).toBe('Found');
    });

    it('converts results for the model', async () => {
        const { tool, commandClass, Commands, vscode } = await load();

        @commandClass
        class Results extends Commands {
            @tool('ext_object') object() { return { apps: ['A', 'B'], count: 2 }; }
            @tool('ext_nothing') async nothing() {}
            @tool('ext_result') result() { return new vscode.LanguageModelToolResult([new vscode.LanguageModelTextPart('as-is')]); }
            @tool('ext_part') part() { return new vscode.LanguageModelTextPart('one part'); }
        }

        Commands.init(fakeContext());
        expect(JSON.parse(text(await invoke(vscode, 'ext_object', {})))).toEqual({ apps: ['A', 'B'], count: 2 });
        expect(text(await invoke(vscode, 'ext_nothing', {}))).toBe('Done.');
        expect(text(await invoke(vscode, 'ext_result', {}))).toBe('as-is');
        expect(text(await invoke(vscode, 'ext_part', {}))).toBe('one part');
    });

    it('lets one method be both a command and a tool', async () => {
        const { cmd, tool, commandClass, Commands, execute, vscode } = await load();

        @commandClass
        class Apps extends Commands {
            @cmd('ext.getApp')
            @tool('ext_getApp')
            getApp(args: any) {
                return `${args.invokedBy}: ${args.bundleId ?? 'prompted'}`;
            }
        }

        Commands.init(fakeContext());
        expect(await execute('ext.getApp')).toBe('command: prompted');
        expect(await execute('ext.getApp', { bundleId: 'com.a' })).toBe('command: com.a');
        expect(text(await invoke(vscode, 'ext_getApp', { bundleId: 'com.b' }))).toBe('tool: com.b');
    });

    it('customizes the confirmation and progress messages', async () => {
        const { tool, commandClass, Commands, mock } = await load();

        @commandClass
        class Apps extends Commands {
            @tool('ext_plain') plain() {}

            @tool('ext_download', {
                confirm: 'Download this app?',
                invocationMessage: 'Downloading',
            })
            download() {}

            @tool('ext_delete', {
                confirm: (input: any) => ({ title: 'Delete app', message: `Move ${input.file} to the Trash?` }),
                invocationMessage: (input: any) => `Deleting ${input.file}`,
            })
            remove() {}
        }

        Commands.init(fakeContext({ tools: [{ name: 'ext_download', displayName: 'Download App' }] }));
        const prepare = (name: string, input: object) => mock.tools.get(name).prepareInvocation?.({ input }, {});

        expect(await prepare('ext_plain', {})).toBeUndefined();
        expect(await prepare('ext_download', {})).toEqual({
            invocationMessage: 'Downloading',
            confirmationMessages: { title: 'Download App', message: 'Download this app?' },
        });
        expect(await prepare('ext_delete', { file: 'A.ipa' })).toEqual({
            invocationMessage: 'Deleting A.ipa',
            confirmationMessages: { title: 'Delete app', message: 'Move A.ipa to the Trash?' },
        });
    });

    it('gives errors to the model and logs them, without showing a message', async () => {
        const { tool, commandClass, Commands, mock, vscode } = await load();

        @commandClass
        class Failing extends Commands {
            @tool('ext_fail')
            fail() { throw new Error('No app with that bundle ID; search for it first'); }
        }

        Commands.init(fakeContext());
        await expect(invoke(vscode, 'ext_fail', {})).rejects.toThrow('No app with that bundle ID; search for it first');
        expect(vscode.window.showErrorMessage).not.toHaveBeenCalled();
        expect(mock.outputChannels[0].text).toContain('ext_fail');
        expect(mock.outputChannels[0].text).toContain('tools.test.ts');
    });

    it('rejects a tool name that is decorated twice', async () => {
        const { tool, commandClass, Commands } = await load();

        @commandClass
        class One extends Commands {
            @tool('ext_dupe') first() {}
        }

        @commandClass
        class Two extends Commands {
            @tool('ext_dupe') second() {}
        }

        expect(() => Commands.init(fakeContext())).toThrow(/ext_dupe.*One\.first.*Two\.second/);
    });

    it('reports drift between package.json tools and @tool handlers', async () => {
        const { tool, commandClass, Commands } = await load();

        @commandClass
        class Tools extends Commands {
            @tool('ext_handled') handled() {}
            @tool('ext_undeclared') undeclared() {}
        }

        expect(Commands.drift({
            contributes: { languageModelTools: [{ name: 'ext_handled' }, { name: 'ext_unhandled' }] },
        })).toEqual({
            unhandled: [],
            uncontributed: [],
            unhandledTools: ['ext_unhandled'],
            uncontributedTools: ['ext_undeclared'],
        });
    });

    it('unregisters tools when disposed', async () => {
        const { tool, commandClass, Commands, mock } = await load();

        @commandClass
        class Tools extends Commands {
            @tool('ext_tool') run() {}
        }

        const registration = Commands.init(fakeContext());
        expect([...mock.tools.keys()]).toEqual(['ext_tool']);
        registration.dispose();
        expect(mock.tools.size).toBe(0);
    });
});
