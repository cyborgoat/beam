# Build your first plugin

Create a TypeScript command that greets you by name. Beam draws the interface and handles keyboard navigation. Try the [interactive greeting](https://beam.x21labs.com/docs/build-a-plugin#demo) before you start.

## Create a standalone project

Install [Beam](install.md), Node.js 24 or later and pnpm 12.28.0. Open a terminal in the directory where you keep your projects. The generator pins the [Beam SDK](https://www.npmjs.com/package/@x21labs/beam-plugin-sdk) in `package.json`. The install step below downloads it. You can build a plugin without cloning Beam.

```sh
pnpm create @x21labs/beam-plugin my-plugin
cd my-plugin
pnpm install --frozen-lockfile
pnpm build
```

The shorter command `pnpm create beam-plugin my-plugin` generates the same project. Use either command once in a fresh directory.

The build checks TypeScript, validates the manifest and bundles the worker with the SDK. Look for `my-plugin.beam-plugin` in the new folder.

## Run it in Beam

1. Open **Settings → Plugins → Install from File…** and select the archive. The starter requests no permissions.
2. Open the launcher and type `my-plugin Ada`. Choose **My Plugin Greeting**. You should see **Hello, Ada!** beside Message.
3. Press **Enter** to toggle uppercase. Press **Esc** to return. Try the command with no name to see the default greeting.

## Change the greeting

Open `manifest.json`. The command alias `my-plugin` identifies what people type. The command ID `show` connects that entry to the handler in `src/index.ts`. In that handler, change the greeting in `init` to “Welcome”.

```ts
init(ctx) {
  const name = ctx.argument?.trim() || "world";
  return { message: `Welcome, ${name}!`, upper: false };
},
```

Here `init` reads the argument, `render` turns the state into a detail view, and `onEvent` flips `upper` when the action runs.

Run `pnpm build` again and reinstall the archive. You can reuse the same version while testing. Try `my-plugin Ada` again and check for **Welcome, Ada!**. If the greeting is unchanged, check that you installed the newly built file.

## Choose your next view

The [views example](https://github.com/x21labs/beam-plugins/tree/main/examples/views) contains three commands. Each starts with fresh data.

| View | When to use it |
| --- | --- |
| [List](https://github.com/x21labs/beam-plugins/blob/main/examples/views/src/list.ts) | Search a collection and act on one row. Keep each row ID stable while filtering. |
| [Form](https://github.com/x21labs/beam-plugins/blob/main/examples/views/src/form.ts) | Collect several values, validate on submit and show what to fix. |
| [Detail](https://github.com/x21labs/beam-plugins/blob/main/examples/views/src/detail.ts) | Present a result with metadata and a primary action. |

For related commands, use [grouped aliases](plugin-developer-guide.md#grouped-aliases). A prefix such as `rec` can list commands, `rec list` can show records, and `rec new First draft` can pass a title to a form.

## Share the bundle

Send the `.beam-plugin` archive to another Beam user. They can install it without Node.js. Keep the plugin ID stable and increase the manifest version when publishing updates. To request a listing, follow the [submission guide](https://github.com/x21labs/beam-plugins#submit-a-plugin).

Continue with the [SDK guide](sdk.md) to build a counter. See the [plugin reference](plugin-developer-guide.md) for permissions, storage and views or the [troubleshooting table](plugin-developer-guide.md#troubleshooting) for common build errors.
