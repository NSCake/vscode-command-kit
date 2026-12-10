import { describe, expect, it } from 'vitest';
import type { StatusBarItem } from 'vscode';
import { fakeContext } from '../support/context';
import { load } from '../support/load';

describe('status bar items', () => {
    it('creates an item for a static property, shown on init and disposed with it', async () => {
        const { cmd, commandClass, status, Commands, mock } = await load();
        let textSeenByConstructor: string | undefined;

        @commandClass
        class Xcode extends Commands {
            @status({ text: '$(layers) Xcode', tooltip: 'Change Xcode', command: 'test.xcode-select' })
            static item: StatusBarItem;

            constructor() {
                super();
                textSeenByConstructor = Xcode.item.text;
            }

            @cmd('test.xcode-select') select() {}
        }

        const item = mock.statusBarItems[0];
        expect(Xcode.item).toBe(item);
        expect(item).toMatchObject({ text: '$(layers) Xcode', tooltip: 'Change Xcode', command: 'test.xcode-select' });
        expect(item.visible).toBe(false);

        const registration = Commands.init(fakeContext());
        expect(textSeenByConstructor).toBe('$(layers) Xcode');
        expect(item.visible).toBe(true);

        registration.dispose();
        expect(item.disposed).toBe(true);
    });

    it('passes id, alignment and priority through', async () => {
        const { status, mock, vscode } = await load();

        class Items {
            @status({ text: 'Right', id: 'test.right', alignment: 'right', priority: 5 })
            static right: StatusBarItem;
        }

        expect(Items.right).toBe(mock.statusBarItems[0]);
        expect(mock.statusBarItems[0]).toMatchObject({
            id: 'test.right',
            alignment: vscode.StatusBarAlignment.Right,
            priority: 5,
        });
    });

    it('rejects instance properties', async () => {
        const { status } = await load();

        expect(() => {
            class Items {
                // @ts-expect-error: only static properties are supported
                @status({ text: 'Nope' }) item!: StatusBarItem;
            }
            return new Items();
        }).toThrow(/static/);
    });
});
