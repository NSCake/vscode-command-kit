import { describe, expect, it } from 'vitest';
import { fakeContext } from '../support/context';
import { legacyDecorators, load } from '../support/load';

describe('registration', () => {
    it('registers decorated commands on init, not before', async () => {
        const { cmd, commandClass, Commands, mock } = await load();

        @commandClass
        class Things extends Commands {
            @cmd('test.a') a() {}
            @cmd('test.b') b() {}
        }

        expect(mock.registered.size).toBe(0);
        Commands.init(fakeContext());
        expect([...mock.registered.keys()]).toEqual(['test.a', 'test.b']);
    });

    it('calls instance methods on an instance of their class', async () => {
        const { cmd, commandClass, Commands, execute } = await load();

        @commandClass
        class Counter extends Commands {
            count = 41;

            @cmd('test.increment')
            increment() {
                return ++this.count;
            }
        }

        Commands.init(fakeContext());
        expect(await execute('test.increment')).toBe(42);
        expect(Counter.instance().count).toBe(42);
    });

    it('creates one instance per class, eagerly, on init', async () => {
        const { cmd, commandClass, Commands, execute } = await load();
        const constructed: string[] = [];

        @commandClass
        class First extends Commands {
            constructor() { super(); constructed.push('First'); }
            @cmd('test.first.a') a() { return this; }
            @cmd('test.first.b') b() { return this; }
        }

        @commandClass
        class Second extends Commands {
            constructor() { super(); constructed.push('Second'); }
            @cmd('test.second') a() {}
        }

        expect(constructed).toEqual([]);
        Commands.init(fakeContext());
        expect(constructed).toEqual(['First', 'Second']);

        const a = await execute('test.first.a');
        const b = await execute('test.first.b');
        expect(a).toBe(b);
        expect(a).toBeInstanceOf(First);
        expect(First.instance()).toBe(a);
        expect(constructed).toEqual(['First', 'Second']);
    });

    it('calls static methods with the class as `this`', async () => {
        const { cmd, commandClass, Commands, execute } = await load();

        @commandClass
        class Statics extends Commands {
            static greeting = 'hi';
            @cmd('test.static') static greet() { return this.greeting; }
        }

        Commands.init(fakeContext());
        expect(await execute('test.static')).toBe('hi');
    });

    it('works with classes that do not extend Commands', async () => {
        const { cmd, commandClass, Commands, execute } = await load();

        @commandClass
        class Plain {
            name = 'plain';
            @cmd('test.plain') run() { return this.name; }
        }

        Commands.init(fakeContext());
        expect(await execute('test.plain')).toBe('plain');
    });

    it('unregisters commands when disposed, allowing init again', async () => {
        const { cmd, commandClass, Commands, mock } = await load();

        @commandClass
        class Things extends Commands {
            @cmd('test.thing') thing() {}
        }

        const context = fakeContext();
        const registration = Commands.init(context);
        expect(context.subscriptions).toContain(registration);
        expect(() => Commands.init(fakeContext())).toThrow(/already/);

        registration.dispose();
        expect(mock.registered.size).toBe(0);

        Commands.init(fakeContext());
        expect([...mock.registered.keys()]).toEqual(['test.thing']);
    });

    it('rejects a command ID that is decorated twice', async () => {
        const { cmd, commandClass, Commands } = await load();

        @commandClass
        class One extends Commands {
            @cmd('test.dupe') first() {}
        }

        @commandClass
        class Two extends Commands {
            @cmd('test.dupe') second() {}
        }

        expect(() => Commands.init(fakeContext())).toThrow(/test\.dupe.*One\.first.*Two\.second/);
    });

    it.runIf(legacyDecorators)('does not need @commandClass with legacy decorators', async () => {
        const { cmd, Commands, execute } = await load();

        class Undecorated extends Commands {
            value = 'legacy';
            @cmd('test.undecorated') run() { return this.value; }
        }

        Commands.init(fakeContext());
        expect(await execute('test.undecorated')).toBe('legacy');
    });

    it.skipIf(legacyDecorators)('explains that standard decorators need @commandClass', async () => {
        const { cmd, Commands } = await load();

        class Undecorated extends Commands {
            @cmd('test.undecorated') run() {}
        }

        expect(() => Commands.init(fakeContext())).toThrow(/@commandClass.*test\.undecorated/s);
    });

    it('executes commands by ID and returns their result', async () => {
        const { cmd, commandClass, Commands, execute } = await load();

        @commandClass
        class Math extends Commands {
            @cmd('test.add') add(args: any) { return args.supplied[0] + args.supplied[1]; }
            @cmd('test.addAsync') async addAsync(args: any) { return args.supplied[0] + args.supplied[1]; }
        }

        Commands.init(fakeContext());
        expect(await execute('test.add', 2, 3)).toBe(5);
        expect(await execute('test.addAsync', 2, 3)).toBe(5);
    });
});
