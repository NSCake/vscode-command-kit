import { describe, expect, it, vi } from 'vitest';
import { fakeContext } from '../support/context';
import { load } from '../support/load';

/** Register a command that throws `error` */
async function throwing(
    error: (vscode: Awaited<ReturnType<typeof load>>['vscode']) => unknown,
    options?: object,
    contextOptions?: Parameters<typeof fakeContext>[0],
) {
    const loaded = await load();
    const { cmd, commandClass, Commands } = loaded;

    @commandClass
    class Failing extends Commands {
        @cmd('test.fail', options)
        fail() { throw error(loaded.vscode); }
    }

    Commands.init(fakeContext(contextOptions));
    return { ...loaded, run: () => loaded.execute('test.fail') };
}

describe('errors', () => {
    it('shows short error messages and logs the stack', async () => {
        const { run, vscode, mock } = await throwing(() => new Error('No IPA selected'));

        expect(await run()).toBeUndefined();
        expect(vscode.window.showErrorMessage).toHaveBeenCalledWith('No IPA selected');

        const channel = mock.outputChannels[0];
        expect(channel.text).toContain('test.fail');
        expect(channel.text).toContain('No IPA selected');
        expect(channel.text).toContain('errors.test.ts');
    });

    it('summarizes long errors and offers to show the output', async () => {
        const { run, vscode, mock } = await throwing(
            () => new Error(`Build failed:\n${'error: something\n'.repeat(40)}`),
            undefined,
            { commands: [{ command: 'test.fail', title: 'Build', category: 'Kit' }] },
        );
        vscode.window.showErrorMessage.mockResolvedValueOnce('Show Output');

        await run();
        const [message, action] = vscode.window.showErrorMessage.mock.calls[0];
        expect(message).toContain('Kit: Build');
        expect(message.length).toBeLessThan(200);
        expect(action).toBe('Show Output');

        const channel = mock.outputChannels[0];
        expect(channel.text).toContain('error: something');
        await vi.waitFor(() => expect(channel.show).toHaveBeenCalled());
    });

    it('ignores cancellation errors', async () => {
        const { run, vscode } = await throwing(vscode => new vscode.CancellationError());

        await run();
        expect(vscode.window.showErrorMessage).not.toHaveBeenCalled();
    });

    it('ignores errors thrown after the user cancels', async () => {
        const loaded = await load();
        const { cmd, commandClass, Commands, execute, mock, vscode } = loaded;

        @commandClass
        class Work extends Commands {
            @cmd('test.cancel', { progress: { title: 'Work', cancellable: true } })
            work() {
                mock.lastProgress!.source.cancel();
                throw new Error('aborted');
            }
        }

        Commands.init(fakeContext());
        await execute('test.cancel');
        expect(vscode.window.showErrorMessage).not.toHaveBeenCalled();
    });

    it('shows errors that are not Error objects', async () => {
        const { run, vscode } = await throwing(() => 'plain string failure');

        await run();
        expect(vscode.window.showErrorMessage).toHaveBeenCalledWith('plain string failure');
    });

    it('lets onError replace the default handling', async () => {
        const loaded = await load();
        const { cmd, commandClass, Commands, execute, vscode } = loaded;
        const onError = vi.fn();
        const error = new Error('custom');

        @commandClass
        class Failing extends Commands {
            @cmd('test.fail') fail() { throw error; }
        }

        Commands.init(fakeContext(), { onError });
        await execute('test.fail');
        expect(onError).toHaveBeenCalledWith(error, expect.objectContaining({ id: 'test.fail' }));
        expect(vscode.window.showErrorMessage).not.toHaveBeenCalled();
    });

    it('names the output channel after the extension', async () => {
        const loaded = await load();
        const { Commands, mock } = loaded;

        Commands.init(fakeContext({ displayName: 'My Extension' }));
        expect(Commands.outputChannel).toBe(mock.outputChannels[0]);
        expect(mock.outputChannels[0].name).toBe('My Extension');
        expect(mock.outputChannels[0].options).toEqual({ log: true });
    });
});
