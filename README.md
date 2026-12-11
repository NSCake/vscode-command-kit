# vscode-command-kit

Organize a VS Code extension's commands and agent tools into classes, and declare them in a `commands.jsonc` you can comment and group, instead of in `package.json`.

```ts
// src/commands/ipa-commands.ts
import { cmd, CmdArgs, Commands } from 'vscode-command-kit';

export class IPACommands extends Commands {
    @cmd('myext.ipa.unpack', { progress: 'Unpacking IPA…' })
    async unpack(args: CmdArgs) {
        for (const ipa of args.uris) { … }
    }
}
```

```jsonc
// commands.jsonc
{
    "$schema": "./node_modules/vscode-command-kit/schema/commands.schema.json",
    "commands": [
        // IPA Management //
        {
            "command": "myext.ipa.unpack",
            "title": "Unpack IPA",
            "icon": "$(archive)",
            "menus": { "explorer/context": { "when": "resourceExtname == .ipa", "group": "7_modification" } }
        }
    ]
}
```

`command-kit sync` copies `commands.jsonc` into `package.json`'s `contributes.commands`, `menus` and `keybindings`.

## Setup

```sh
npm install vscode-command-kit
npx command-kit init --types src/generated/commands.d.ts
```

`init` creates `commands.jsonc` from `package.json`, or converts an existing array-form `commands.jsonc`. It moves the menu items and keybindings of the declared commands into it, adds `command-kit sync` to the `prepare` script, and syncs. It's safe to run again.

Then register commands when the extension activates:

```ts
import { Commands } from 'vscode-command-kit';
import './commands/ipa-commands'; // A side-effect import is enough

export function activate(context: vscode.ExtensionContext) {
    Commands.init(context);
}
```

And sync on every build, so `package.json` and the generated types stay current:

```js
// webpack.config.js
const { CommandKitWebpackPlugin } = require('vscode-command-kit/build');
plugins: [new CommandKitWebpackPlugin()]

// esbuild.js
const { commandKitEsbuildPlugin } = require('vscode-command-kit/build');
plugins: [commandKitEsbuildPlugin()]
```

Run `npx command-kit check` in CI to fail when `package.json` is out of date.

## Commands

`@cmd(id, options?)` makes a method the handler for a command. `Commands.init(context)` registers every `@cmd` method in every class that has been imported, so modules only imported for their commands need a side-effect import (`import './commands/ipa-commands'`).

- **Instances:** each class with instance `@cmd` methods is instantiated once, by `Commands.init()`, and its commands are called on that instance. Get it with `IPACommands.instance()`. Static `@cmd` methods are called on the class. Extending `Commands` is optional; it adds `this.outputChannel`, `this.withProgress()` and `Commands.context`.
- **Arguments:** every handler receives one `CmdArgs` object:
  - `supplied`: the arguments exactly as VS Code supplied them
  - `uri`: the first `Uri`, like the file a context menu was opened on
  - `uris`: every selected file, for explorer multi-selections; otherwise `[uri]`
  - `selection`: every selected item, for multi-selections in trees and the explorer
  - `token` and `progress`: for commands with a `progress` option

  Calling a command with a single plain object passes named arguments: `execute('myext.convert', { uri, format: 'json' })` gives `args.format`; type them with `CmdArgs<{ format?: string }>`.
- **Results:** handlers' return values are returned to `executeCommand()` callers. That's what makes a command usable as a `${command:…}` variable in `launch.json` and `tasks.json`, a picker that other commands or extensions call, or something tests can assert on.
- **Progress:** `{ progress: 'Title' }` shows a notification while the command runs. `{ progress: { title, location: 'window' } }` shows a status bar spinner instead (or `'scm'`, or `{ viewId }`), and `cancellable: true` adds a cancel button to notifications.
- **Errors:** a cancellation is ignored. Other errors are logged with their stack to an output channel named after the extension, and shown as an error message (long ones are summarized, with a Show Output button). Pass `Commands.init(context, { onError })` to handle them yourself.
- **Internal commands:** commands that are only invoked programmatically don't need to be in `commands.jsonc`; mark them `@cmd('myext.internal', { internal: true })`.
- **Validation:** when the extension runs from a debug or test host, `Commands.init()` logs commands in `package.json` without a handler, and handlers for commands that aren't in `package.json`. `Commands.drift()` returns the same lists.
- **Typed IDs:** with `"typesFile"` set in `commands.jsonc`, `command-kit sync` generates a declaration file that makes `@cmd()` reject IDs that aren't declared, and makes `execute()` autocomplete them.

### Status bar items

`@status` creates a status bar item in a static property. `Commands.init()` shows it.

```ts
class XcodeCommands extends Commands {
    @status({ text: '$(layers) Xcode', tooltip: 'Change Xcode', command: 'myext.xcode-select', id: 'myext.xcode' })
    static statusItem: vscode.StatusBarItem;
}
```

### Legacy and standard decorators

Both work, with the same features. With TypeScript's `experimentalDecorators` (legacy decorators), nothing else is needed. With standard decorators (the default since TypeScript 5), add `@commandClass` to each class with `@cmd` methods, because standard method decorators can't see their class; `Commands.init()` throws if it's missing. `@commandClass` does nothing with legacy decorators, so it's always safe to add.

One language difference: standard decorators' arguments can't reference the class being decorated (`@status({ text: MyCommands.title })`), because the class isn't initialized yet.

With esbuild and standard decorators, set a `target` (like `target: 'node20'`). Without one, esbuild assumes `esnext` and leaves decorators as they are, which VS Code's Node can't run yet; VS Code's own esbuild template doesn't set one. TypeScript, webpack with ts-loader, and esbuild with `experimentalDecorators` all lower decorators regardless.

## Agent tools

Agent (language model) tools work like commands: declare them in the `"tools"` of `commands.jsonc`, and handle each with a `@tool` method. `Commands.init()` registers them. Once `commands.jsonc` has a `"tools"` key, `sync` manages `contributes.languageModelTools`, and `init` moves existing tools there.

```jsonc
"tools": [
    {
        // Like command groups, a group's other keys are defaults for the tools in it
        "group": "Apps",
        "tags": ["myext"],
        "canBeReferencedInPrompt": true,
        "tools": [
            {
                "name": "myext_getApp",
                "displayName": "Get App",
                "modelDescription": "Downloads an app by bundle ID and returns the path of its IPA. Use myext_searchApps first if you only know the app's name.",
                "inputSchema": {
                    "type": "object",
                    "properties": { "bundleId": { "type": "string", "description": "The app's bundle ID" } },
                    "required": ["bundleId"]
                }
            }
        ]
    }
]
```

```ts
class AppCommands extends Commands {
    @cmd('myext.getApp')
    @tool('myext_getApp', { confirm: input => `Download ${input.bundleId}?` })
    async getApp(args: ToolArgs<'myext_getApp'>) {
        // A command can prompt for what it wasn't given; a tool's input is all it gets
        const bundleId = args.bundleId ?? await pickApp();
        return { path: await download(bundleId, args.token) };
    }
}
```

- **Input:** the method receives the tool's input as named arguments, in the same `CmdArgs` shape commands get, plus the cancellation `token`. So one method can be both a command and a tool; `args.invokedBy` is `'command'` or `'tool'`. Pass `args.toolInvocationToken` along when invoking other tools.
- **Results:** the return value is the tool's result for the model: a string as text, other values as JSON, and a `LanguageModelToolResult` or `LanguageModelTextPart` as-is. Returning nothing reports `Done.`.
- **Errors:** a thrown error goes back to the model, which sees its message, so say what went wrong and what to do instead. It's also logged to the output channel, but not shown to the user.
- **Confirmation:** VS Code asks the user before running a tool from an extension. `confirm` replaces its generic message, as a string (titled with the tool's display name), `{ title, message }`, or a function of the input. `invocationMessage` sets the progress message shown in chat.
- **Typed inputs:** with `"typesFile"` set, `sync` generates each tool's input type from its `inputSchema`, so `ToolArgs<'myext_getApp'>` types `args`, `confirm` gets a typed `input`, and `@tool()` rejects names that aren't declared.
- **Validation:** the drift checks also report tools without a handler, and handlers for tools that aren't declared (which VS Code won't register).

## commands.jsonc

The [schema](schema/commands.schema.json) gives VS Code completions and validation through `"$schema"`, and documents every key.

```jsonc
{
    "$schema": "./node_modules/vscode-command-kit/schema/commands.schema.json",
    "typesFile": "src/generated/commands.d.ts",
    "commands": [
        // Every command has an ID and a title, plus any of package.json's command keys:
        // shortTitle, category, icon and enablement
        { "command": "myext.open", "title": "Open…", "icon": "$(folder-opened)" },

        // A group's other keys are defaults for the commands in it
        {
            "group": "IDA",
            "category": "IDA",              // Shown as "IDA: Rename" in the command palette
            "enablement": "myext.idaRunning",
            "commands": [
                {
                    "command": "myext.ida.rename",
                    "title": "Rename",
                    "keybindings": { "key": "f2", "when": "editorTextFocus" }
                }
            ]
        },

        // Commands that need an argument from a menu or tree item can be hidden from the palette
        {
            "command": "myext.library.reveal",
            "title": "Reveal in Finder",
            "palette": false,
            "menus": {
                "view/item/context": [
                    { "when": "view == myext.library", "group": "inline" },
                    { "when": "view == myext.library", "group": "1_actions" }
                ]
            }
        }
    ]
}
```

- `palette`: `false` hides the command from the command palette; a when clause shows it only when the clause is true.
- `menus`: menu items by menu ID; each is an object or an array of objects with `when`, `group` and `alt`.
- `keybindings`: an object or an array of objects with `key`, `mac`, `linux`, `win`, `when` and `args`.

Once any command declares `menus` or `palette`, `sync` manages every menu item in `package.json` for the extension's own commands (those declared in `commands.jsonc`, and those removed from it since the last sync), and removes (and reports) ones that aren't declared there. The same goes for `keybindings`. Menu items and keybindings for other commands, like VS Code's own, are left alone, and nothing else in `package.json` is reformatted.

A plain array of commands (the original format) also works, but can't have `$schema` or `typesFile`; `command-kit init` converts it.

## For AI agents

When working on an extension that uses vscode-command-kit:

- Declare commands in `commands.jsonc`, never in `package.json`'s `contributes.commands`, or in its `menus` and `keybindings` for commands declared in `commands.jsonc`; `command-kit sync` overwrites those. The schema at `node_modules/vscode-command-kit/schema/commands.schema.json` documents every key.
- Handle each command with a `@cmd('<command>')` method in a class whose module is imported from the extension's entry point.
- Declare agent tools in the `"tools"` of `commands.jsonc` and handle each with a `@tool('<name>')` method. Write `modelDescription` and the input schema's descriptions for a model: what the tool does, what it returns, and when to use it. Throw errors whose messages say what to do next.
- Progress options go in the decorator (`@cmd(id, { progress })`), not in `commands.jsonc`.
- After editing `commands.jsonc`, run `npx command-kit sync` (or build), then `npx command-kit check` to verify. Errors are reported as `commands.jsonc:line:column: message`.
- If `typesFile` is set, a `@cmd` ID that isn't declared in `commands.jsonc` is a type error; declare it, or mark it `{ internal: true }` if it's only invoked programmatically.

## API

From `vscode-command-kit` (bundled into the extension):

- `cmd(id, options?)`, `tool(name, options?)`, `status(options)`, `commandClass`: decorators
- `Commands`: base class, with `init(context, options?)`, `instance()`, `drift(packageJSON?)`, `context` and `outputChannel`
- `execute(id, ...args)`: runs a command and returns its result
- Types: `CmdArgs`, `CommandOptions`, `ProgressOptions`, `InitOptions`, `CommandId`, `ContributedCommands`, `StatusBarItemOptions`, `CommandDrift`, `ToolArgs`, `ToolOptions`, `ToolConfirmation`, `ToolName`, `ToolInput`, `ContributedTools`

From `vscode-command-kit/build` (Node.js, at build time):

- `sync(options?)`, `check(options?)`, `init(options?)`, `parseManifest(text, fileName?)`
- `CommandKitWebpackPlugin`, `commandKitEsbuildPlugin(options?)`

`options` take `root` (default: the current directory, or the bundler's context), `manifest` (default `commands.jsonc`) and `packageJson` (default `package.json`).

## License

MIT
