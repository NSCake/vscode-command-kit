#!/usr/bin/env node
import { init } from './init';
import { check, sync, SyncOptions, SyncResult } from './sync';

export interface CliIO {
    cwd: string;
    stdout(line: string): void;
    stderr(line: string): void;
}

const kUsage = `Usage: command-kit <command> [options]

Commands:
  sync    Copy commands.jsonc into package.json, and generate command and tool types if configured
  check   Exit with an error if package.json or the types file is out of date
  init    Create commands.jsonc from package.json (or convert an array-form commands.jsonc),
          move menus, keybindings and agent tools into it, and add \`command-kit sync\` to the prepare script

Options:
  --manifest <path>  commands.jsonc (default: ./commands.jsonc)
  --package <path>   package.json (default: ./package.json)
  --types <path>     init only: where to generate command ID types, relative to commands.jsonc
  -h, --help         Show this help

Docs: node_modules/vscode-command-kit/README.md`;

const kFlags: Record<string, keyof SyncOptions | 'typesFile'> = {
    '--manifest': 'manifest',
    '--package': 'packageJson',
    '--types': 'typesFile',
};

function report(result: SyncResult, io: CliIO) {
    for (const warning of result.warnings) {
        io.stderr(`warning: ${warning}`);
    }
    for (const entry of result.removed) {
        io.stderr(`Removed from package.json (not declared in commands.jsonc): ${entry}`);
    }
}

export function runCli(args: string[], io: CliIO): number {
    if (args.includes('-h') || args.includes('--help')) {
        io.stdout(kUsage);
        return 0;
    }

    const options: SyncOptions & { typesFile?: string } = { root: io.cwd };
    const positional: string[] = [];

    for (let i = 0; i < args.length; i++) {
        const flag = kFlags[args[i]];
        if (flag) {
            if (args[i + 1] === undefined) {
                io.stderr(`${args[i]} needs a value\n\n${kUsage}`);
                return 2;
            }
            options[flag] = args[++i];
        } else if (args[i].startsWith('-')) {
            io.stderr(`Unknown option '${args[i]}'\n\n${kUsage}`);
            return 2;
        } else {
            positional.push(args[i]);
        }
    }

    try {
        switch (positional[0]) {
            case 'sync': {
                const result = sync(options);
                report(result, io);
                io.stdout(result.changed.length ? `Updated ${result.changed.join(', ')}` : 'Already up to date');
                return 0;
            }
            case 'check': {
                const result = check(options);
                report(result, io);
                if (result.changed.length) {
                    io.stderr(`Out of date with commands.jsonc: ${result.changed.join(', ')}. Run \`npx command-kit sync\` to update.`);
                    return 1;
                }
                io.stdout('Up to date');
                return 0;
            }
            case 'init':
                init(options).messages.forEach(m => io.stdout(m));
                return 0;
            case undefined:
                io.stderr(kUsage);
                return 2;
            default:
                io.stderr(`Unknown command '${positional[0]}'\n\n${kUsage}`);
                return 2;
        }
    } catch (error) {
        io.stderr((error as Error).message);
        return 1;
    }
}

if (require.main === module) {
    process.exitCode = runCli(process.argv.slice(2), {
        cwd: process.cwd(),
        stdout: line => console.log(line),
        stderr: line => console.error(line),
    });
}
