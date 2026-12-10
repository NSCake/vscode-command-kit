import { defineConfig, type Plugin } from 'vitest/config';
import * as path from 'node:path';
import ts from 'typescript';
import * as esbuild from 'esbuild';

// Vitest's default transformer (oxc) can't lower standard decorators, so the runtime suite is
// compiled the same ways consumers compile it: by TypeScript (tsc / ts-loader) and by esbuild,
// each with legacy (`experimentalDecorators`) and standard (TC39) decorators.
type Compiler = 'tsc' | 'esbuild';

function decorators(compiler: Compiler, legacy: boolean): Plugin {
    return {
        name: `decorators-${compiler}`,
        enforce: 'pre',
        async transform(code, id) {
            if (!id.endsWith('.ts') || id.includes('/node_modules/')) {
                return;
            }

            if (compiler === 'tsc') {
                const out = ts.transpileModule(code, {
                    fileName: id,
                    compilerOptions: {
                        target: ts.ScriptTarget.ES2022,
                        module: ts.ModuleKind.ESNext,
                        experimentalDecorators: legacy,
                        useDefineForClassFields: true,
                        sourceMap: true,
                    },
                });
                return { code: out.outputText, map: out.sourceMapText };
            }

            const out = await esbuild.transform(code, {
                loader: 'ts',
                target: 'es2022',
                format: 'esm',
                sourcemap: true,
                sourcefile: id,
                tsconfigRaw: { compilerOptions: { experimentalDecorators: legacy } },
            });
            return { code: out.code, map: out.map };
        },
    };
}

const runtimeProject = (compiler: Compiler, legacy: boolean) => ({
    extends: true as const,
    plugins: [decorators(compiler, legacy)],
    test: {
        name: `runtime (${compiler}, ${legacy ? 'legacy' : 'standard'} decorators)`,
        include: ['test/runtime/**/*.test.ts'],
        env: { DECORATORS: legacy ? 'legacy' : 'standard' },
    },
});

export default defineConfig({
    resolve: {
        alias: { vscode: path.resolve(__dirname, 'test/support/vscode.ts') },
    },
    test: {
        projects: [
            runtimeProject('tsc', true),
            runtimeProject('tsc', false),
            runtimeProject('esbuild', true),
            runtimeProject('esbuild', false),
            {
                extends: true,
                test: { name: 'build', include: ['test/build/**/*.test.ts'] },
            },
        ],
    },
});
