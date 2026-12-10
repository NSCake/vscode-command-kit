import { describe, expect, it } from 'vitest';
import { fakeContext } from '../support/context';
import { load } from '../support/load';

/** Register a command that returns the `CmdArgs` it receives */
async function echo(options?: object) {
    const loaded = await load();
    const { cmd, commandClass, Commands } = loaded;

    @commandClass
    class Echo extends Commands {
        @cmd('test.echo', options)
        echo(args: any) { return args; }
    }

    Commands.init(fakeContext());
    return { ...loaded, run: (...args: any[]) => loaded.execute('test.echo', ...args) as Promise<any> };
}

describe('arguments', () => {
    it('passes supplied arguments and the first Uri', async () => {
        const { run, vscode } = await echo();
        const file = vscode.Uri.file('/a.txt');

        const args = await run('first', file, 3);
        expect(args.supplied).toEqual(['first', file, 3]);
        expect(args.uri).toBe(file);
    });

    it('collects every selected file from an explorer multi-selection', async () => {
        const { run, vscode } = await echo();
        const [a, b, c] = ['/a.ipa', '/b.ipa', '/c.ipa'].map(p => vscode.Uri.file(p));

        // VS Code passes (clicked item, all selected items)
        const args = await run(b, [a, b, c]);
        expect(args.uri).toBe(b);
        expect(args.uris).toEqual([a, b, c]);
        expect(args.selection).toEqual([a, b, c]);
    });

    it('treats a single clicked file as a one-item selection', async () => {
        const { run, vscode } = await echo();
        const file = vscode.Uri.file('/a.ipa');

        const args = await run(file);
        expect(args.uris).toEqual([file]);
        expect(args.selection).toEqual([file]);
    });

    it('collects tree item multi-selections', async () => {
        const { run } = await echo();
        const items = [{ label: 'one' }, { label: 'two' }];

        const args = await run(items[0], items);
        expect(args.selection).toEqual(items);
        expect(args.uris).toEqual([]);
        expect(args.uri).toBeUndefined();
    });

    it('has an empty selection when invoked with no arguments', async () => {
        const { run } = await echo();

        const args = await run();
        expect(args.supplied).toEqual([]);
        expect(args.selection).toEqual([]);
        expect(args.uris).toEqual([]);
    });

    it('merges a single plain object into named arguments', async () => {
        const { run, vscode } = await echo();
        const file = vscode.Uri.file('/Info.plist');

        const args = await run({ uri: file, format: 'json' });
        expect(args.format).toBe('json');
        expect(args.uri).toBe(file);
        expect(args.uris).toEqual([file]);
        expect(args.supplied).toEqual([{ uri: file, format: 'json' }]);
    });

    it('keeps a single plain object in the selection, like any other first argument', async () => {
        const { run, vscode } = await echo();
        const item = { label: 'plain tree item', uri: vscode.Uri.file('/item') };

        const args = await run(item);
        expect(args.selection).toEqual([item]);
        expect(args.uris).toEqual([item.uri]);
    });

    it('does not merge class instances or Uris into named arguments', async () => {
        const { run, vscode } = await echo();

        class TreeNode {
            uri = 'not a Uri';
            label = 'node';
        }

        const node = new TreeNode();
        const nodeArgs = await run(node);
        expect(nodeArgs.label).toBeUndefined();
        expect(nodeArgs.uri).toBeUndefined();
        expect(nodeArgs.selection).toEqual([node]);

        const file = vscode.Uri.file('/a.txt');
        const uriArgs = await run(file);
        expect(uriArgs.uri).toBe(file);
        expect(uriArgs.scheme).toBeUndefined();
        expect(uriArgs.path).toBeUndefined();
    });

    it('passes the same argument shape to commands with progress', async () => {
        const { run, vscode } = await echo({ progress: 'Working…' });
        const [a, b] = ['/a', '/b'].map(p => vscode.Uri.file(p));

        const args = await run(a, [a, b]);
        expect(Array.isArray(args.supplied)).toBe(true);
        expect(args.supplied).toEqual([a, [a, b]]);
        expect(args.uris).toEqual([a, b]);
        expect(args.token).toBeDefined();
        expect(args.progress).toBeDefined();
    });
});
