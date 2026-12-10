import { describe, expect, it } from 'vitest';
import { runCli } from '../../src/build/cli';
import { packageJSON, project } from '../support/project';

function run(args: string[], cwd: string) {
    let stdout = '';
    let stderr = '';
    const code = runCli(args, {
        cwd,
        stdout: (s: string) => stdout += `${s}\n`,
        stderr: (s: string) => stderr += `${s}\n`,
    });
    return { code, stdout, stderr };
}

describe('cli', () => {
    it('syncs', () => {
        const p = project({
            'package.json': packageJSON({ commands: [] }),
            'commands.jsonc': '[ { "command": "ext.open", "title": "Open" } ]',
        });

        const { code, stdout } = run(['sync'], p.root);
        expect(code).toBe(0);
        expect(stdout).toContain('package.json');
        expect(p.json('package.json').contributes.commands).toHaveLength(1);
    });

    it('fails a check when files are stale, and says how to fix it', () => {
        const p = project({
            'package.json': packageJSON({ commands: [] }),
            'commands.jsonc': '[ { "command": "ext.open", "title": "Open" } ]',
        });

        const { code, stderr } = run(['check'], p.root);
        expect(code).toBe(1);
        expect(stderr).toContain('package.json');
        expect(stderr).toContain('command-kit sync');

        run(['sync'], p.root);
        expect(run(['check'], p.root).code).toBe(0);
    });

    it('reports manifest errors with their position', () => {
        const p = project({
            'package.json': packageJSON(),
            'commands.jsonc': '[\n  { "title": "Nope" }\n]',
        });

        const { code, stderr } = run(['sync'], p.root);
        expect(code).toBe(1);
        expect(stderr).toMatch(/commands\.jsonc:2:3/);
    });

    it('initializes a project', () => {
        const p = project({ 'package.json': packageJSON({ commands: [{ command: 'ext.open', title: 'Open' }] }) });

        const { code, stdout } = run(['init', '--types', 'src/commands.d.ts'], p.root);
        expect(code).toBe(0);
        expect(p.exists('commands.jsonc')).toBe(true);
        expect(p.exists('src/commands.d.ts')).toBe(true);
        expect(stdout).toContain('Commands.init');
    });

    it('prints usage', () => {
        const help = run(['--help'], process.cwd());
        expect(help.code).toBe(0);
        expect(help.stdout).toMatch(/sync[\s\S]*check[\s\S]*init/);

        const unknown = run(['frobnicate'], process.cwd());
        expect(unknown.code).toBe(2);
        expect(unknown.stderr).toContain('frobnicate');
    });
});
