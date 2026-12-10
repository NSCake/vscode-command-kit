// Baseline: contributes-init.js from TweakStudio, parameterized by project root.
// Everything else is stubbed so the test suite can run.
import * as fs from 'node:fs';
import * as path from 'node:path';

const stripJsonComments: (s: string) => string = require('strip-json-comments');
const notImplemented = (): never => { throw new Error('Not implemented'); };

export interface SyncOptions { root?: string; manifest?: string; packageJson?: string }
export interface SyncResult { changed: string[]; warnings: string[]; removed: string[] }

export function sync(options: SyncOptions = {}): SyncResult {
    const root = options.root ?? process.cwd();
    const commandsPath = path.join(root, options.manifest ?? 'commands.jsonc');
    const packageJsonPath = path.join(root, options.packageJson ?? 'package.json');

    const commands = JSON.parse(stripJsonComments(fs.readFileSync(commandsPath, 'utf8')));
    if (!Array.isArray(commands)) {
        throw new Error('Error parsing commands.jsonc: expected an array');
    }

    const packageJson = JSON.parse(fs.readFileSync(packageJsonPath, 'utf8'));
    packageJson.contributes = packageJson.contributes || {};
    packageJson.contributes.commands = packageJson.contributes.commands || [];

    if (JSON.stringify(packageJson.contributes.commands) !== JSON.stringify(commands)) {
        packageJson.contributes.commands = commands;
        fs.writeFileSync(packageJsonPath, `${JSON.stringify(packageJson, null, 4)}\n`, 'utf8');
        return { changed: ['package.json'], warnings: [], removed: [] };
    }

    return { changed: [], warnings: [], removed: [] };
}

export const check = (_options?: SyncOptions): SyncResult => notImplemented();
export const init = (_options?: SyncOptions & { typesFile?: string }): void => notImplemented();
export const parseManifest = (_text: string, _fileName?: string): any => notImplemented();
export class CommandKitWebpackPlugin { apply(): void { notImplemented(); } }
export const commandKitEsbuildPlugin = (): any => ({ name: 'command-kit', setup: notImplemented });
