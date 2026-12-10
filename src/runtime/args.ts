import { Uri } from 'vscode';
import type { CmdArgs } from './types';

function isPlainObject(value: unknown): value is Record<string, unknown> {
    if (!value || typeof value !== 'object') {
        return false;
    }

    const prototype = Object.getPrototypeOf(value);
    return prototype === Object.prototype || prototype === null;
}

/**
 * Build `CmdArgs` from the arguments VS Code supplied.
 *
 * Context menus in the explorer and in trees call commands with `(clickedItem, selectedItems)`.
 * A single plain object is treated as named arguments, for programmatic invocation:
 * `execute('my.command', { uri, format: 'json' })`.
 */
export function buildCmdArgs(supplied: any[]): CmdArgs<any> {
    if (supplied.length === 1 && isPlainObject(supplied[0])) {
        const named = supplied[0];
        const uri = named.uri instanceof Uri ? named.uri : undefined;
        const uris = uri ? [uri] : [];
        return { supplied, uri, uris, selection: uris, ...named };
    }

    const selection = Array.isArray(supplied[1])
        ? supplied[1]
        : supplied[0] !== undefined ? [supplied[0]] : [];

    const uri = supplied.find(arg => arg instanceof Uri);
    const selectedUris = selection.filter(item => item instanceof Uri);
    const uris = selectedUris.length ? selectedUris : uri ? [uri] : [];

    return { supplied, uri, uris, selection };
}
