# Plugin Developer Guide

Beam plugins are hot-swappable TypeScript packages that run in a sandboxed Web Worker and render through Beam’s native launcher UI. The bundled **Todo** plugin is the reference implementation: it uses only the public `@beam/plugin-sdk` and the standard host APIs.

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

1. **Bundled** — `src-tauri/resources/extensions/<id>/` (shipped with the app)
2. **User / override** — `<app_data_dir>/extensions/<id>/` (wins when IDs match)

Drop a valid plugin folder into the user extensions directory, or use **Settings → Extensions → Install Plugin from Folder…**. Changes under the user directory hot-reload via a filesystem watcher (`beam://extensions-changed`).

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
- Preferences use the same control kinds as built-in extensions (`text`, `toggle`, `select`, …)

## Permissions

Declare only what you need. The host rejects undeclared calls.

| Permission | Host capability |
| --- | --- |
| `storage` | Per-plugin key/value storage in `beam.sqlite` (`plugin_kv`) |
| `files:pick` | Native file picker; copies into `extension-data/<id>/files/` |
| `files:open` | Open / reveal managed files |
| `clipboard` | Copy text to the clipboard |
| `open_url` | Open `http://` or `https://` URLs |

Todo v1 uses `storage` and `clipboard` only.

## Authoring with the SDK

Start with [Tally](../examples/tally/README.md) to build and install a plugin outside the Beam workspace. It demonstrates a typed command, a Settings value, a shortcut, a confirmation, and persistent storage. The bundled Todo plugin shows how to apply the same contract to a multi-screen workflow.

Extensions in this repository depend on the public SDK and their own dependencies. The plugin build rejects imports from desktop host code and sibling extensions. The launcher build rejects imports from extension source. The manifest and compiled worker bundle are the integration points for bundled and user-installed extensions.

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
pnpm build:plugins   # builds extensions/* and stages into src-tauri/resources/extensions/
pnpm tauri dev
```

For live iteration without rebuilding Beam:

1. Copy `src-tauri/resources/extensions/todo/` to `<app_data_dir>/extensions/todo/`
2. Edit `manifest.json` or replace `dist/index.js`
3. Beam reloads the open session when code or permissions change. Settings-only changes reach the active worker through `preferences_change`. The worker keeps its state when the bundle and settings match.

For the default Beam app identifier, the user extensions folder is `~/Library/Application Support/com.x21labs.beam/extensions` on macOS and `%APPDATA%\com.x21labs.beam\extensions` on Windows. Use the corresponding app identifier if you run a separate development build.

Use **Reload Plugins** for a manual scan, or **Install Plugin from Folder…** to copy a build into Beam's user extensions directory. **Plugin Load Issues** lists rejected folders and their errors even when no Settings page could be loaded. A running plugin's error appears in the launcher, where you can reload or return to Beam search.

## Security model (v1)

- Plugin JS runs in a Blob Worker with network globals shadowed (`fetch`, `WebSocket`, …)
- All side effects go through permission-checked Tauri commands
- Storage and files are isolated by `plugin_id`
- CSP allows `worker-src 'self' blob:` only for this host path

## Reference

- SDK sources: [`packages/plugin-sdk`](../packages/plugin-sdk)
- Todo plugin: [`extensions/todo`](../extensions/todo)
- Host loader: [`src-tauri/src/extensions/plugins.rs`](../src-tauri/src/extensions/plugins.rs)
- UI renderer: [`src/plugins/ExtensionView.tsx`](../src/plugins/ExtensionView.tsx)
