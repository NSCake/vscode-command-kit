import * as fs from 'node:fs';
import * as path from 'node:path';
import { resolvePaths, sync, SyncOptions, SyncResult } from './sync';

const kName = 'command-kit';

function describe(result: SyncResult): string[] {
    const lines = [...result.warnings.map(w => `warning: ${w}`)];
    for (const entry of result.removed) {
        lines.push(`Removed from package.json (not declared in commands.jsonc): ${entry}`);
    }
    return lines;
}

// Structural types, so webpack doesn't need to be installed to use the esbuild plugin (and vice versa)
interface WebpackCompilerLike {
    context: string;
    webpack: { WebpackError: new (message: string) => Error };
    hooks: {
        thisCompilation: { tap(name: string, callback: (compilation: WebpackCompilationLike) => void): void };
        afterCompile: { tap(name: string, callback: (compilation: WebpackCompilationLike) => void): void };
    };
    getInfrastructureLogger(name: string): { info(message: string): void; warn(message: string): void };
}

interface WebpackCompilationLike {
    errors: Error[];
    warnings: Error[];
    fileDependencies: { add(file: string): void };
}

/**
 * Syncs commands.jsonc to package.json before each compilation, and rebuilds when it changes in
 * watch mode. Problems in commands.jsonc are reported as compilation errors.
 */
export class CommandKitWebpackPlugin {
    constructor(private readonly options: SyncOptions = {}) {}

    apply(compiler: WebpackCompilerLike): void {
        const options = { ...this.options, root: this.options.root ?? compiler.context };
        const { manifest } = resolvePaths(options);
        const logger = compiler.getInfrastructureLogger(kName);

        compiler.hooks.thisCompilation.tap(kName, compilation => {
            try {
                const result = sync(options);
                if (result.changed.length) {
                    logger.info(`Updated ${result.changed.join(', ')} from commands.jsonc`);
                }
                for (const line of describe(result)) {
                    compilation.warnings.push(new compiler.webpack.WebpackError(line));
                }
            } catch (error) {
                compilation.errors.push(new compiler.webpack.WebpackError((error as Error).message));
            }
        });

        compiler.hooks.afterCompile.tap(kName, compilation => {
            compilation.fileDependencies.add(manifest);
        });
    }
}

interface EsbuildPluginLike {
    name: string;
    setup(build: {
        initialOptions: { absWorkingDir?: string };
        onStart(callback: () => { errors?: { text: string }[]; warnings?: { text: string }[] } | void): void;
        onDispose?(callback: () => void): void;
    }): void;
}

/**
 * Syncs commands.jsonc to package.json at the start of each build, and again whenever it changes
 * while esbuild is watching. Problems in commands.jsonc fail the build.
 */
export function commandKitEsbuildPlugin(options: SyncOptions = {}): EsbuildPluginLike {
    return {
        name: kName,
        setup(build) {
            const resolved = { ...options, root: options.root ?? build.initialOptions.absWorkingDir ?? process.cwd() };
            const { manifest } = resolvePaths(resolved);

            build.onStart(() => {
                try {
                    const result = sync(resolved);
                    return { warnings: describe(result).map(text => ({ text })) };
                } catch (error) {
                    return { errors: [{ text: (error as Error).message }] };
                }
            });

            // commands.jsonc isn't part of the bundle, so esbuild won't rebuild when it changes.
            // Sync on change instead; package.json and the types file are all that depend on it.
            // Watch the directory, since some editors save by replacing the file.
            if (fs.existsSync(manifest)) {
                const watcher = fs.watch(path.dirname(manifest), (_event, file) => {
                    if (file?.toString() !== path.basename(manifest)) {
                        return;
                    }
                    try {
                        sync(resolved);
                    } catch (error) {
                        console.error(`[${kName}] ${(error as Error).message}`);
                    }
                });
                watcher.unref();
                build.onDispose?.(() => watcher.close());
            }
        },
    };
}
