import * as esbuild from 'esbuild';
import * as path from 'node:path';
import webpack from 'webpack';
import { describe, expect, it } from 'vitest';
import { commandKitEsbuildPlugin, CommandKitWebpackPlugin } from '../../src/build';
import { packageJSON, project } from '../support/project';

function extension(manifest = '[ { "command": "ext.open", "title": "Open" } ]') {
    return project({
        'package.json': packageJSON({ commands: [] }),
        'commands.jsonc': manifest,
        'src/extension.js': 'exports.activate = () => {};\n',
    });
}

function compile(config: webpack.Configuration): Promise<webpack.Stats> {
    return new Promise((resolve, reject) => {
        webpack(config, (error, stats) => (error ? reject(error) : resolve(stats!)));
    });
}

describe('webpack plugin', () => {
    const config = (root: string): webpack.Configuration => ({
        mode: 'none',
        context: root,
        entry: './src/extension.js',
        output: { path: path.join(root, 'dist'), libraryTarget: 'commonjs2' },
        target: 'node',
        infrastructureLogging: { level: 'none' },
        plugins: [new CommandKitWebpackPlugin()],
    });

    it('syncs before compiling and watches commands.jsonc', async () => {
        const p = extension();

        const stats = await compile(config(p.root));
        expect(stats.hasErrors()).toBe(false);
        expect(p.json('package.json').contributes.commands).toEqual([{ command: 'ext.open', title: 'Open' }]);
        expect([...stats.compilation.fileDependencies]).toContain(path.join(p.root, 'commands.jsonc'));
    });

    it('reports manifest errors as compilation errors', async () => {
        const p = extension('[ { "command": "ext.open" } ]');

        const stats = await compile(config(p.root));
        expect(stats.hasErrors()).toBe(true);
        expect(stats.compilation.errors[0].message).toMatch(/commands\.jsonc:1:3: .*"title"/);
    });
});

describe('esbuild plugin', () => {
    const build = (root: string) => esbuild.build({
        absWorkingDir: root,
        entryPoints: ['src/extension.js'],
        outfile: 'dist/extension.js',
        bundle: true,
        platform: 'node',
        logLevel: 'silent',
        metafile: true,
        plugins: [commandKitEsbuildPlugin()],
    });

    it('syncs before building', async () => {
        const p = extension();

        await build(p.root);
        expect(p.json('package.json').contributes.commands).toEqual([{ command: 'ext.open', title: 'Open' }]);
    });

    it('fails the build on manifest errors', async () => {
        const p = extension('[ { "command": "ext.open" } ]');

        await expect(build(p.root)).rejects.toThrow(/commands\.jsonc:1:3: .*"title"/);
    });
});
