import { describe, expect, it, vi } from 'vitest';
import { fakeContext } from '../support/context';
import { load } from '../support/load';

async function setup() {
    const loaded = await load();
    const { cmd, commandClass, Commands } = loaded;

    @commandClass
    class Things extends Commands {
        @cmd('test.handled') handled() {}
        @cmd('test.uncontributed') uncontributed() {}
        @cmd('test.internal', { internal: true }) internal() {}
    }

    const commands = [
        { command: 'test.handled', title: 'Handled' },
        { command: 'test.unhandled', title: 'Unhandled' },
    ];
    return { ...loaded, commands };
}

describe('validation', () => {
    it('reports drift between package.json and decorated handlers', async () => {
        const { Commands, commands } = await setup();

        expect(Commands.drift({ contributes: { commands } })).toEqual({
            unhandled: ['test.unhandled'],
            uncontributed: ['test.uncontributed'],
            unhandledTools: [],
            uncontributedTools: [],
        });
    });

    it('logs drift on init during development', async () => {
        const { Commands, commands, mock, vscode } = await setup();
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

        Commands.init(fakeContext({ commands, mode: vscode.ExtensionMode.Development }));
        const log = mock.outputChannels[0].text;
        expect(log).toContain('test.unhandled');
        expect(log).toContain('test.uncontributed');
        expect(log).not.toContain('test.internal');
        expect(warn).toHaveBeenCalled();
        warn.mockRestore();
    });

    it('does not validate in production', async () => {
        const { Commands, commands, mock } = await setup();

        Commands.init(fakeContext({ commands }));
        expect(mock.outputChannels.flatMap(c => c.lines)).toEqual([]);
    });
});
