import { vi } from 'vitest';

/** Whether this vitest project compiles decorators in legacy (`experimentalDecorators`) mode */
export const legacyDecorators = process.env.DECORATORS === 'legacy';

/**
 * Load a fresh copy of the runtime (and the `vscode` mock it uses), so every test
 * starts with an empty command registry and clean mock state.
 */
export async function load() {
    vi.resetModules();
    const vscode = await import('./vscode');
    const kit = await import('../../src/runtime');
    return { vscode, mock: vscode.mock, ...kit };
}
