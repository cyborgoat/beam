# Tally

Tally is a small Beam extension built outside the launcher workspace. It stores a counter, reads a label from Settings, and declares its shortcut and reset confirmation through the SDK.

From the Beam repository root, pack the local SDK and copy the example into a scratch directory.

```sh
tally_demo=$(mktemp -d)
pnpm --filter @beam/plugin-sdk pack --pack-destination "$tally_demo"
cp -R examples/tally "$tally_demo/tally"
cd "$tally_demo/tally"
pnpm add ../beam-plugin-sdk-1.0.0.tgz
pnpm build
mkdir -p "$tally_demo/install/dist"
cp manifest.json "$tally_demo/install/"
cp dist/index.js "$tally_demo/install/dist/"
```

In Beam, use **Settings → Extensions → Install Plugin from Folder…** and select the scratch `install` folder. Search for **Tally Counter**. Press Enter or ⌘/Ctrl+Shift+I to increment. Change the label under **Settings → Tally**. **Actions → Reset Count** prompts before saving zero.

For live iteration, build again and replace `dist/index.js` inside Beam’s installed `example-tally` folder. Find the folder and troubleshoot loader errors using the [plugin developer guide](../../docs/plugin-developer-guide.md).

The keyboard binding and confirmation require a Beam build with the new v1 action fields. The reset handler checks for confirmation before writing, including when the bundle runs in an older host.
