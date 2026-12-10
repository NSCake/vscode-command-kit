import { describe, expect, it } from 'vitest';
import { fakeContext } from '../support/context';
import { load } from '../support/load';

describe('progress', () => {
    it('shows a notification titled with a string `progress` option', async () => {
        const { cmd, commandClass, Commands, execute, mock, vscode } = await load();

        @commandClass
        class Work extends Commands {
            @cmd('test.work', { progress: 'Working…' })
            work() { return 'done'; }
        }

        Commands.init(fakeContext());
        expect(await execute('test.work')).toBe('done');
        expect(mock.lastProgress?.options).toEqual({
            location: vscode.ProgressLocation.Notification,
            title: 'Working…',
            cancellable: false,
        });
    });

    it('reads options from the decorator, not from package.json', async () => {
        const { cmd, commandClass, Commands, execute, mock, vscode } = await load();

        @commandClass
        class Work extends Commands {
            @cmd('test.work', { progress: 'From the decorator' })
            work() {}
        }

        Commands.init(fakeContext({ commands: [{ command: 'test.work', title: 'Work' }] }));
        await execute('test.work');
        expect(mock.lastProgress?.options.title).toBe('From the decorator');
        expect(vscode.extensions.getExtension).not.toHaveBeenCalled();
    });

    it('shows window (status bar) progress that ends with the command', async () => {
        const { cmd, commandClass, Commands, execute, mock, vscode } = await load();
        let release!: () => void;

        @commandClass
        class Slow extends Commands {
            @cmd('test.slow', { progress: { title: 'Indexing', location: 'window' } })
            async slow() {
                await new Promise<void>(resolve => release = resolve);
            }
        }

        Commands.init(fakeContext());
        const running = execute('test.slow');
        await Promise.resolve();
        await Promise.resolve();

        expect(mock.lastProgress?.options.location).toBe(vscode.ProgressLocation.Window);
        expect(mock.lastProgress?.done).toBe(false);

        release();
        await running;
        expect(mock.lastProgress?.done).toBe(true);
    });

    it('supports source control and view progress locations', async () => {
        const { cmd, commandClass, Commands, execute, mock, vscode } = await load();

        @commandClass
        class Work extends Commands {
            @cmd('test.scm', { progress: { title: 'SCM', location: 'scm' } }) scm() {}
            @cmd('test.view', { progress: { title: 'View', location: { viewId: 'my.view' } } }) view() {}
        }

        Commands.init(fakeContext());
        await execute('test.scm');
        expect(mock.lastProgress?.options.location).toBe(vscode.ProgressLocation.SourceControl);
        await execute('test.view');
        expect(mock.lastProgress?.options.location).toEqual({ viewId: 'my.view' });
    });

    it('passes a cancellation token to cancellable commands', async () => {
        const { cmd, commandClass, Commands, execute, mock } = await load();
        let seen: any;

        @commandClass
        class Work extends Commands {
            @cmd('test.cancellable', { progress: { title: 'Cancellable', cancellable: true } })
            work(args: any) {
                mock.lastProgress!.source.cancel();
                seen = args.token.isCancellationRequested;
            }
        }

        Commands.init(fakeContext());
        await execute('test.cancellable');
        expect(mock.lastProgress?.options.cancellable).toBe(true);
        expect(seen).toBe(true);
    });

    it('lets commands report incremental progress', async () => {
        const { cmd, commandClass, Commands, execute, mock } = await load();

        @commandClass
        class Work extends Commands {
            @cmd('test.report', { progress: 'Steps' })
            work(args: any) {
                args.progress.report({ increment: 50, message: 'half' });
            }
        }

        Commands.init(fakeContext());
        await execute('test.report');
        expect(mock.lastProgress?.reports).toEqual([{ increment: 50, message: 'half' }]);
    });

    it('returns results from inside progress', async () => {
        const { cmd, commandClass, Commands, execute } = await load();

        @commandClass
        class Work extends Commands {
            @cmd('test.result', { progress: 'Computing' })
            async work() { return 42; }
        }

        Commands.init(fakeContext());
        expect(await execute('test.result')).toBe(42);
    });
});
