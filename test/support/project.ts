import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach } from 'vitest';

const created: string[] = [];

afterEach(() => {
    for (const dir of created.splice(0)) {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

/** Create a temporary project directory containing `files` */
export function project(files: Record<string, string | object>) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'command-kit-'));
    created.push(root);

    const write = (file: string, content: string | object) => {
        const full = path.join(root, file);
        fs.mkdirSync(path.dirname(full), { recursive: true });
        fs.writeFileSync(full, typeof content === 'string' ? content : `${JSON.stringify(content, null, 4)}\n`);
    };

    for (const [file, content] of Object.entries(files)) {
        write(file, content);
    }

    return {
        root,
        write,
        read: (file: string) => fs.readFileSync(path.join(root, file), 'utf8'),
        json: (file: string) => JSON.parse(fs.readFileSync(path.join(root, file), 'utf8')),
        exists: (file: string) => fs.existsSync(path.join(root, file)),
        mtime: (file: string) => fs.statSync(path.join(root, file)).mtimeMs,
    };
}

/** A package.json for an extension */
export function packageJSON(contributes: object = {}, extra: object = {}) {
    return {
        name: 'my-extension',
        version: '1.0.0',
        engines: { vscode: '^1.95.0' },
        ...extra,
        contributes,
    };
}
