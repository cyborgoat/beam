# Tally

Tally is a small Beam plugin that saves a counter between sessions. Its [source](src/index.ts) and [manifest](manifest.json) live here alongside the generated plugin.

## Build and install

From the Beam repository root, run

```sh
cd examples/tally
pnpm install
pnpm build
```

The build creates **`examples/tally/tally.beam-plugin`** and prints its full path. In Beam, open **Settings → Plugins → Install from File…** and select that file.

The Overview shows a sample starting value of zero. Open the command to see your saved count.

## Try it

1. Search for **Tally Counter** in Beam and open it.
2. Press Enter or ⌘/Ctrl+Shift+I to add one. Reopen the command to see the saved count.
3. Change the counter label under **Settings → Tally**.
4. Choose **Actions → Reset Count** and confirm to return to zero.

## Edit the plugin

Tally has its own pnpm workspace and links to the [local SDK](../../packages/plugin-sdk). Edit [src/index.ts](src/index.ts) and run `pnpm build` again from this folder to refresh the package.

For live iteration, replace `dist/index.js` inside Beam’s installed `example-tally` folder. Find the folder and troubleshoot loader errors using the [plugin developer guide](../../docs/plugin-developer-guide.md).

The keyboard binding and confirmation require a Beam build with the new v1 action fields. The reset handler checks for confirmation before writing, including when the bundle runs in an older host.
