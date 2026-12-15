# Plugin Developer Guide

Beam plugins are hot-swappable TypeScript packages that run in a Web Worker and render through Beam’s native launcher UI. The **Todo** plugin is the reference implementation: it uses only the public `@beam/plugin-sdk` and the standard host APIs. Todo is not bundled with the desktop app by default; install it from [beam.x21labs.com/plugins/todo](https://beam.x21labs.com/plugins/todo), Settings → **Plugins**, or **Plugins → Install from File…** with a downloaded `.beam-plugin` package.

## Folder layout

```
my-plugin/
  manifest.json
  package.json
  src/
    index.ts
  dist/
    index.js          # IIFE bundle (entry)
```

Beam discovers plugins from:

1. **Bundled** — `src-tauri/resources/plugins/<id>/` (optional; Beam can ship with none)
2. **User / override** — `<app_data_dir>/plugins/<id>/` (wins when IDs match)

Name the installed directory after the manifest ID. Drop a valid plugin folder into the user plugins directory, or use **Settings → Plugins** to install from a registry or a downloaded package. Changes under the user directory hot-reload via a filesystem watcher (`beam://plugins-changed`). Official CDN installs use `beam://plugin/install?id=<id>`.

## `manifest.json`

```json
{
  "apiVersion": 1,
  "id": "todo",
  "name": "Todo",
  "version": "1.0.0",
  "description": "Manage tasks with priority, due dates, lists, and notes.",
  "icon": "check-square",
  "entry": "dist/index.js",
  "permissions": ["storage", "clipboard"],
  "preferences": [],
  "commands": [
    {
      "id": "list",
      "name": "My Todos",
      "subtitle": "View, filter, and manage your tasks",
      "label": "Open Command",
      "keywords": ["todo", "tasks"]
    }
  ]
}
```

Rules:

- `apiVersion` must be `1`
- `id` is a slug: `[a-z0-9-]`, max 40 characters; reserved IDs (`core`, `calculator`, `quicklinks`) are rejected
- `entry` must resolve to a file inside the plugin root (path traversal is rejected)
- Preferences use the same control kinds as built-in plugins (`text`, `toggle`, `select`, …)

## Permissions

Declare only what you need. The host rejects undeclared calls.

| Permission | Host capability |
| --- | --- |
| `storage` | Per-plugin key/value storage in `beam.sqlite` (`plugin_kv`) |
| `files:pick` | Native file picker; copies into `plugin-data/<id>/files/` |
| `files:open` | Open / reveal managed files |
| `clipboard` | Copy text to the clipboard |
| `open_url` | Open `http://` or `https://` URLs |

Todo v1 uses `storage` and `clipboard` only.

## Authoring with the SDK

Start with [Tally](../examples/tally/README.md) to build a plugin in its own pnpm workspace. Running `pnpm install` and then `pnpm build` in `examples/tally` creates `tally.beam-plugin` in that folder. Install it through **Settings → Plugins → Install from File…**. Tally demonstrates a typed command, a Settings value, a shortcut, a confirmation, and persistent storage. The Todo plugin shows how to apply the same contract to a multi-screen workflow.

Plugins in this repository depend on the public SDK and their own dependencies. The plugin build rejects imports from desktop host code and sibling plugins. The launcher build rejects imports from plugin source. The manifest and compiled worker bundle are the integration points for bundled and user-installed plugins.

The repository build and website share [manifest checks](../scripts/plugin-manifest.mjs). Reserve `core`, `calculator` and `quicklinks` for Beam. Use unique command IDs and preference keys. Aliases start with a letter and contain up to 32 ASCII letters, digits, underscores or hyphens. Beam rejects an installation that conflicts with an existing alias, including a Quicklink.

The SDK announces protocol v1 and event acknowledgements on startup. Beam also accepts legacy v1 workers without a version field. The host validates messages, views and RPC arguments. SDK requests time out after 30 seconds, or five minutes for the file picker.

Call `definePlugin` in the worker entry point and register one `defineCommand` per manifest command ID. Use `init` to load persistent state, a synchronous `render` to describe the current view, and `onEvent` to handle interaction. Return the next state after saving it. Throwing from an event leaves the prior view usable and shows an error.

| View | What Beam renders |
| --- | --- |
| `ListView` | Searchable sections, an optional filter, a selection, and row actions |
| `FormView` | Typed fields, validation messages, a submit action, and extra actions |
| `DetailView` | Metadata, text, attachments, and actions |

A tap on a list row selects it. Double-click runs its optional `openAction` and falls back to its primary or first action. Enter runs the selected primary action. An actionable leading indicator dispatches its action with the row ID. Supply a stable accessible `leading.label` and set `leading.checked` when it represents a toggle.

Actions are visible in Beam's shared Actions panel. To give an action an executable shortcut, set `keybinding` to a modified key code such as `mod+KeyE` or `mod+shift+KeyD`. Beam maps `mod` to Command on macOS and Ctrl on Windows. Use distinct bindings per view and leave standard text-editing chords available in text fields. Beam's Actions shortcut, overlay navigation, and form submission take precedence. The original `shortcut` array still supplies display labels, including the legacy add and edit bindings.

For a destructive action, supply `confirmation` with a title, description, and confirm label. Beam sends an event with `confirmed: true` after approval. Check that field and verify the target still exists before writing. This also prevents new bundles from silently applying these actions on older v1 hosts. Existing v1 manifests and events still load. Executable bindings, confirmations, and indicator labels require a Beam build that includes these SDK fields.

Use the context APIs for persistence and feedback. A missing storage key returns `null`. Handle malformed data separately so a failed read cannot trigger a write of an empty store. Render current preferences from the render context. The SDK updates this context on `preferences_change` and passes the event to the command so it can update dependent state if needed.

## Local development

From the Beam repo root:

```bash
pnpm build:plugins   # builds plugins/* (does not stage into the app bundle by default)
pnpm tauri dev
```

For live iteration without rebuilding Beam:

1. Copy `plugins/todo/` (after `pnpm build:plugins`) to `<app_data_dir>/plugins/todo/`, or choose a packaged build in **Plugins → Install from File…**.
2. Edit `manifest.json` or replace `dist/index.js`
3. Beam reloads the open session when code or permissions change. Settings-only changes reach the active worker through `preferences_change`. The worker keeps its state when the bundle and settings match.

For the default Beam app identifier, the user plugins folder is `~/Library/Application Support/com.x21labs.beam/plugins` on macOS and `%APPDATA%\com.x21labs.beam\plugins` on Windows. Use the corresponding app identifier if you run a separate development build.

Choose **Plugins → Install from File…** to install a `.beam-plugin` file or a legacy ZIP. A Beam package is a ZIP archive containing `manifest.json` and the compiled `dist/` directory at its root. **Plugin Load Issues** lists rejected folders and their errors even when no Settings page could be loaded. A running plugin's error appears in the launcher, where you can reload or return to Beam search.

## Security model (v1)

- Plugin JS runs in a Blob Worker with network globals shadowed (`fetch`, `WebSocket`, …)
- Treat network restrictions as best effort. Install only packages you trust. The host validates RPC permissions. Deleting a managed file requires `files:pick` or `storage`.
- Storage and files are isolated by `plugin_id`
- Release builds require HTTPS and same-origin registry assets. Beam prompts before switching sources because the replacement can reuse saved data.
- CSP allows `worker-src 'self' blob:` only for this host path

## Reference

- SDK sources: [`packages/plugin-sdk`](../packages/plugin-sdk)
- Todo plugin: [`plugins/todo`](../plugins/todo)
- Host loader: [`src-tauri/src/plugins/dynamic/mod.rs`](../src-tauri/src/plugins/dynamic/mod.rs)
- UI renderer: [`src/plugins/PluginView.tsx`](../src/plugins/PluginView.tsx)

## Publishing previews and configuring a registry

The website discovers each `plugins/<folder>/manifest.json`. Add an optional [showcase.json](../plugins/todo/showcase.json) with an `about` paragraph, `examples` containing input and description, and `previews` containing label, file, and alt text. Place the named WebP files under `previews/` alongside the manifest. Commands and default aliases come from the manifest.

In **Settings → Plugins → Change registry**, enter the full HTTPS catalog URL. Clear it and save to restore [Beam’s default catalog](https://beam.x21labs.com/plugins/catalog.json). Browsing, updates, and install links use this selection. The host expects the same JSON format as the generated catalog. Serve the catalog and packages directly without redirects. Use same-origin absolute or relative URLs for packages and previews. The package manifest ID, version and permissions must match its catalog entry. Use semantic versions so Beam can identify newer releases.

For a local install from the [development website](website.md#local-development), run both development servers. To browse the same packages in a debug build, set the registry to `http://localhost:3000/plugins/catalog.json`. Release builds require HTTPS.
