# Plugin Developer Guide

[Build a first command](#write-your-first-command) or [install an existing plugin from source](#local-development).

Beam plugins are hot-swappable TypeScript packages that run in a Web Worker and render through Beam’s native launcher UI. Use the public `@x21labs/beam-plugin-sdk` and declare permissions in the package manifest.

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
  "id": "example",
  "name": "Example",
  "version": "1.0.0",
  "description": "Browse saved records.",
  "icon": "check-square",
  "entry": "dist/index.js",
  "permissions": ["storage", "clipboard"],
  "preferences": [],
  "commands": [
    {
      "id": "list",
      "name": "My records",
      "subtitle": "View saved records",
      "label": "Open Command",
      "keywords": ["example", "records"]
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
| `notes:folder` | Request a folder and work with its Markdown files through `ctx.notes` |
| `files:pick` | Native file picker; copies into `plugin-data/<id>/files/` |
| `files:open` | Open / reveal managed files |
| `clipboard` | Copy text to the clipboard |
| `open_url` | Open `http://` or `https://` URLs |


## Write your first command

Start in a [beam-plugins checkout](#local-development). This example displays a name from the launcher query and lets you switch the greeting to uppercase. It runs offline and requests no permissions.

Create `plugins/greeting/src/`. Put the following files in `plugins/greeting/`.

### `package.json`

```json
{
  "name": "@beam/plugin-greeting",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "scripts": {
    "typecheck": "tsc --noEmit",
    "build": "node ../../scripts/build.mjs ."
  }
}
```

### `tsconfig.json`

```json
{
  "extends": "../../tsconfig.base.json",
  "include": ["src"]
}
```

### `manifest.json`

Beam indexes this file before starting the worker. Keep the plugin ID stable across upgrades and choose a command alias that is free on your system.

```json
{
  "apiVersion": 1,
  "id": "greeting",
  "name": "Greeting",
  "version": "0.1.0",
  "description": "Greet someone by name.",
  "entry": "dist/index.js",
  "permissions": [],
  "commands": [{ "id": "show", "name": "Show Greeting", "alias": "greet" }]
}
```

### `src/index.ts`

The key `show` must match the manifest command ID. Beam passes the text after the alias to `init`. Keep `render` synchronous and perform side effects in `init` or `onEvent`.

```ts
import { defineCommand, definePlugin } from "@x21labs/beam-plugin-sdk";

const toggle = { id: "toggle", label: "Toggle Uppercase" };

definePlugin({
  commands: {
    show: defineCommand<{ message: string; upper: boolean }>({
      init(ctx) {
        const name = ctx.argument?.trim() || "world";
        return { message: `Hello, ${name}!`, upper: false };
      },
      render({ message, upper }) {
        return {
          kind: "detail",
          title: "Greeting",
          metadata: [{ label: "Message", value: upper ? message.toUpperCase() : message }],
          primaryAction: toggle,
          actions: [toggle],
        };
      },
      async onEvent(event, state, ctx) {
        if (event.type === "pop") return ctx.popToRoot();
        if (event.type === "action" && event.actionId === toggle.id) {
          return { ...state, upper: !state.upper };
        }
      },
    }),
  },
});
```

### Build and try it

1. Run `pnpm install` from the plugin repository root to register the new workspace package. Then run `pnpm build greeting`.
2. In the installed Beam app, open **Settings → Plugins → Install from File…** and choose `plugins/greeting/greeting.beam-plugin`.
3. Type `greet Ada` and open the command. Check that **Hello, Ada!** appears. Press Enter to toggle case and Esc to return. Try `greet` alone to check the fallback.
4. Edit the source, rebuild, and reinstall the archive. For a catalog release, bump the manifest version, document usage in the plugin folder, and commit the updated lockfile with the sources. Leave generated bundles out of Git.

If you prefer a project outside this workspace, copy a [standalone example](https://github.com/x21labs/beam-plugins/tree/main/examples) and keep its build scripts and lockfile. The examples install the SDK directly from npm.

## Authoring with the SDK

Start with [Tally](https://github.com/x21labs/beam-plugins/blob/main/examples/tally/README.md) to build a plugin in its own pnpm workspace. Running `pnpm install` and then `pnpm build` in `examples/tally` creates `tally.beam-plugin` in that folder. Install it through **Settings → Plugins → Install from File…**. Tally demonstrates a typed command, a Settings value, a shortcut, a confirmation, and persistent storage.

Downloadable plugins depend on the public SDK and their own dependencies. Keep imports within the package, the SDK, and independent dependencies. The catalog builder rejects imports from Beam host code and sibling plugins. The launcher build rejects imports from plugin source. The manifest and compiled worker bundle are the integration points for bundled and user-installed plugins.

The repository build and website share [manifest checks](../scripts/plugin-manifest.mjs). Reserve `core`, `calculator` and `quicklinks` for Beam. Use unique command IDs and preference keys. Aliases start with a letter and contain up to 32 ASCII letters, digits, underscores or hyphens. Beam rejects an installation that conflicts with an existing alias, including a Quicklink.

The SDK announces protocol v1 and event acknowledgements on startup. Beam also accepts legacy v1 workers without a version field. The host validates messages, views and RPC arguments. SDK requests time out after 30 seconds, or five minutes for the file picker.

Call `definePlugin` in the worker entry point and register one `defineCommand` per manifest command ID. Use `init` to load persistent state, a synchronous `render` to describe the current view, and `onEvent` to handle interaction. Return the next state after saving it. Throwing from an event leaves the prior view usable and shows an error.

| View | What Beam renders |
| --- | --- |
| `ListView` | Searchable sections, an optional filter, a selection, and row actions |
| `FormView` | Typed fields, validation messages, a submit action, and extra actions |
| `DetailView` | Metadata, text, attachments, and actions |

A tap on a list row selects it. Double-click runs its optional `openAction` and falls back to its primary or first action. Enter runs the selected primary action. An actionable leading indicator dispatches its action with the row ID. Supply a stable accessible `leading.label` and set `leading.checked` when it represents a toggle.

### Platform shortcuts

Import `shortcuts` from `@x21labs/beam-plugin-sdk` and set the action's `keybinding` to a shared default. Beam uses the same binding to draw the keycaps and run the action in the plugin and its Actions panel.

| SDK default | macOS | Windows |
| --- | --- | --- |
| `shortcuts.delete` | ⌘⌫ | Delete |
| `shortcuts.new`, `edit`, `open` | ⌘N, ⌘E, ⌘O | Ctrl+N, Ctrl+E, Ctrl+O |
| `shortcuts.save`, `submit` | ⌘S, ⌘Enter | Ctrl+S, Ctrl+Enter |
| `shortcuts.copy`, `duplicate`, `refresh` | ⌘C, ⌘D, ⌘R | Ctrl+C, Ctrl+D, Ctrl+R |
| `shortcuts.rename` | Use Actions. Return runs the primary action. | F2 |

Give delete actions a confirmation naming the item and check `event.confirmed` before removing it. Only offer a delete shortcut when the target is clear. For forms that save an item, set `keybinding: shortcuts.save` on the action matching `submitActionId`. Editor forms already use Save. Both accept `shortcuts.submit` as well.

Keep bindings distinct within a view. For a custom action use a modified key code such as `mod+shift+KeyI`. Beam maps `mod` to Command on macOS and Ctrl on Windows. Only Windows Delete and F2 can run as unmodified plugin shortcuts. Leave ordinary typing, selected text and nonempty filters to native editing. Beam's Actions shortcut, overlay navigation and form submission take precedence. The legacy `shortcut` array supplies display labels.

For a destructive action, supply `confirmation` with a title, description, and confirm label. Beam sends an event with `confirmed: true` after approval. Check that field and verify the target still exists before writing. This also prevents new bundles from silently applying these actions on older v1 hosts. Existing v1 manifests and events still load. Executable bindings, confirmations, and indicator labels require a Beam build that includes these SDK fields.

Use the context APIs for persistence and feedback. A missing storage key returns `null`. Handle malformed data separately so a failed read cannot trigger a write of an empty store. Render current preferences from the render context. The SDK updates this context on `preferences_change` and passes the event to the command so it can update dependent state if needed.

## Local development

Clone [beam-plugins](https://github.com/x21labs/beam-plugins) anywhere. It installs a pinned [SDK from npm](https://www.npmjs.com/package/@x21labs/beam-plugin-sdk) and includes a packager. Use Node.js 24 or later and pnpm 12.28.0. The installed Beam app can load the resulting files directly.

```bash
git clone https://github.com/x21labs/beam-plugins.git
cd beam-plugins
pnpm install --frozen-lockfile
pnpm build
```

Run `pnpm build <folder>` from the plugin repository root to build a single package. In Beam, open **Settings → Plugins → Install from File…** and select `plugins/<folder>/<id>.beam-plugin`. Reinstall the file after editing and rebuilding, even if the version is unchanged. Only [website development](website.md#local-development) and catalog staging need `BEAM_PLUGINS_DIR`.

For live iteration without rebuilding Beam, follow these steps.

1. Install the built package once, then find its directory under `<app_data_dir>/plugins/<id>/`.
2. Edit the installed `manifest.json` or replace `dist/index.js` with the rebuilt worker.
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
- Host loader: [`src-tauri/src/plugins/dynamic/mod.rs`](../src-tauri/src/plugins/dynamic/mod.rs)
- UI renderer: [`src/plugins/PluginView.tsx`](../src/plugins/PluginView.tsx)

## Publishing previews and configuring a registry

The website discovers each `plugins/<folder>/manifest.json` in the plugin checkout. Add an optional `showcase.json` with an `about` paragraph, `examples` containing input and description, and `previews` containing label, file, and alt text. Set `"showcase": "showcase.json"` in the manifest to include the showcase and its listed images in the archive. The host supports up to eight examples and eight static WebP previews, up to 1 MiB and 3072 × 3072 pixels each. Keep the JSON file within 64 KiB. Use filenames containing only letters, numbers, hyphens and underscores before the `.webp` extension. Place the named WebP files under `previews/` alongside the manifest. Capture the real interface with example data, use consistent dimensions within a gallery and keep labels short. The website and desktop both use these images. A failed image is skipped without hiding the remaining previews. Commands and default aliases come from the manifest.

In **Settings → Plugins → Registry → Registry settings**, enter the full HTTPS catalog URL. Clear it and save to restore [Beam’s default catalog](https://beam.x21labs.com/plugins/catalog.json). Browsing, updates, and install links use this selection. The host expects the same JSON format as the generated catalog. Serve the catalog and packages directly without redirects. Use same-origin absolute or relative URLs for packages and previews. The package manifest ID, version and permissions must match its catalog entry. Only a strictly newer semantic version enables Update. Use Install from File for same-version development builds.

For a local install from the [development website](website.md#local-development), run both development servers. To browse local packages in a debug build, enter `http://localhost:3000/plugins/catalog.json` in Registry settings. All builds default to the public x21labs registry when the field is empty. Release builds require HTTPS.

## Show a search example in Overview

Add a top-level `searchExample` to a v1 manifest to show a compact command hint in the installed plugin’s Overview, below the screenshot gallery if present. Beam reads this metadata without starting the worker. The query is selectable. Typing and execution happen in the launcher.

```json
{
  "commands": [{ "id": "add", "name": "Add record", "alias": "rec" }],
  "searchExample": {
    "commandId": "add",
    "argument": "Example entry",
    "preview": { "kind": "value", "text": "Example entry" },
    "description": "Press Enter to create a record with this title."
  }
}
```

Use a declared command ID and a short, plain-text instruction (1–240 characters). Beam supplies the current alias, so leave it out of the description. The optional argument is a single line of up to 223 UTF-16 code units, leaving room for the alias and space. The example above displays `rec Example entry`. Without an alias, Beam shows the command name and replaces argument-specific instructions with directions for opening the command. [Reader](https://github.com/x21labs/beam-plugins/blob/main/examples/reader/manifest.json) demonstrates a command without an argument. An optional `preview` shows a sample result inline when its text is not already in the command. Choose `value`, `task` or `excerpt` and provide 1–160 characters of plain text. Samples are static and never read plugin data. Beam hides an argument-specific preview when its alias is removed. The manifest example takes precedence over catalog examples, which appear in compact rows when distinct. Without either, Beam uses the first command and its current alias or name.

## Resizable plugin views

Set `preferredHeight: 600` in `definePlugin` to request a resizable panel for all commands, or set it on an individual list, form or detail view. A view can override the plugin default. Beam sizes the panel to its content with some extra padding. The hint sets the automatic height limit in logical pixels, including the header and footer. Longer content scrolls inside the panel. Beam respects the available workspace and remembers manual height adjustments per plugin. Double-clicking the grip restores automatic sizing. Without a hint, the panel keeps its compact automatic layout. In a resizable form with `editor: true`, the text area grows to fill the available space.

Check `ctx.capabilities` for `preferredHeight`, `document`, `composer` and `suggestions`. On older hosts omit unsupported layout hints and keep ordinary labeled fields. Use `layout: "composer"` with `editor: true` for a title, multiline body and compact options. The first text input and first text area become the title and body. A text field can offer `suggestions: ["one", "two"]` while still accepting other values.

For a writing surface, set `editor: true` and `layout: "document"` on a form. Use a text area for the body, an optional text input for the title and an optional select for the destination. The first field of each kind takes that role. Beam shows toolbar actions in the header and the body label and word count below the editor. Enter moves from title to body. Set `autoFocus: false` on a prefilled title to start in the body. Ordinary forms keep their labeled controls.

Plugins with the `notes:folder` permission show a **Notes folder** section in Settings. Users can choose, change or disconnect the folder there without deleting files.

## Rich views and icons

Build [Reader](https://github.com/x21labs/beam-plugins/blob/main/examples/reader/README.md) for a working offline example. API v1 exposes `ctx.capabilities` in command and render contexts. Older hosts give the updated SDK an empty list. Keep a readable plain-text body as a fallback.

- Use `iconPicker("badge", "Badge icon", state.icon)` from `@x21labs/beam-plugin-sdk` in a form. Handle its string value with `form_change`. It is a select with `style: "icons"` and falls back to a dropdown on older hosts. `builtinIcons` lists available names. Ordinary dropdowns and segmented controls also accept an optional `icon` on each option. The capability is `icons`.
- Set `DetailView.bodyFormat` to `"markdown"`, `"code"` or the default `"text"`. Check for `markdown` and `code` respectively. Split rich bodies into sections up to 256 KiB each. Code accepts `language` and `lineNumbers`. Unknown languages and blocks longer than 32,768 JS string units use plain code. Users can copy a block directly.
- Markdown supports tables, lists and fenced code. Raw HTML is skipped and images display alt text. Only absolute HTTP(S) links with the plugin's `open_url` permission are interactive.
- With `detailStatus`, pass `status: { kind: "loading", message: "Loading…" }` to replace the body temporarily. Other kinds are `empty` and `error`. Provide a retry action when appropriate and clear the status when content is available.

Future network requests, managed file editing and navigation are described in the [architecture roadmap](architecture.md#future-plugin-capabilities). These capabilities have no SDK methods yet.

### Searchable libraries and note editing

Check `ctx.capabilities` for `split`, `editor` and `notes` on older hosts.

- Set `split: true` on a list. Handle `selection_change` by returning `preview: { itemId, detail }`. The host only shows a preview for the current item. Keep a full view or edit action available for narrow windows. Use `libraryFilter` for groups and pins and `matchesQuery` for local search.
- Forms can supply `editor: true` for ⌘S or Ctrl+S, a `notice`, and a `toolbar` of actions. Set `dirty` while there are unsaved edits to confirm before Back sends `pop`.
- Declare `notes:folder`. Call `ctx.notes.search(query, true)` to scan or refresh. A null response means no grant. Offer a button that calls `ctx.notes.choose()`, then search again. Reuse the index with `search(query)` while typing. Refresh on `notes_change` and offer a manual refresh if `watching` is false.
- Use `read(id)` to obtain a body and revision. Pass that revision to `save(id, revision, body)`, `rename(id, revision, title)` or `trash(id, revision)`. Retain drafts on error and confirm destructive actions. Use `create(results.notebook, folder, title, body)` with a folder from the latest results. Use `open(id)` for an external editor or `open(id, true)` to reveal the file.

With the `noteMetadata` capability, search items include `tags` and an optional `metadataError`. The results also include all available tags for suggestions. Search terms beginning with `#` match tags. Use `readDocument(id)` for a Markdown body, original YAML header, tags and revision. Use `createDocument(input, header?)` or `updateDocument(id, revision, input)` with `{ notebook, folder, title, body, tags }`. Both return the resulting file ID. Retain the extension in the title when updating. Pass the header when copying a document to keep unrelated YAML. Use `createFolder(notebook, parent, name)` to create a single child under an existing relative folder and refresh before using its returned path. The empty parent string denotes the root.

With the `tags` capability, use a form field such as `{ kind: "tags", id: "labels", label: "Labels", value: "one,two,", suggestions: ["three"] }`. Each comma completes a chip. Use `parseTags(value)` to include any pending input on save. Fall back to a text field on older hosts. Document destinations and tag inputs support `autoFocus`. Detail views can set `metadataStyle: "inline"` for compact, wrapping metadata.

### Launcher result groups

To surface matching files in launcher search, declare `notes:folder` and opt in with a manifest entry such as the following.

```json
{
  "searchProvider": { "source": "markdown", "commandId": "list", "itemLabel": "Page", "actionLabel": "Open Page" }
}
```

Set the optional Boolean `searchProvider.showMetadata` to display the parent folder and tags in the launcher subtitle. The command must exist in the manifest. Beam passes the relative path as its argument when the user opens a result. Without this declaration the folder permission alone does not publish content.

The host marks providers with `searchable_content` and supplies `PluginSearchResult` rows separately from commands. Beam uses the plugin name for the heading, the stable `plugin:<id>` key for ordering and the declared item label for the row. Users can move each group in General settings.

Future SDK providers should publish bounded local records for the host to search and validate before opening. Plugin workers do not run for each launcher query. There is currently no public record publishing API. Declaring a command or storage permission alone does not expose saved content.

### List controls and form outputs

- With `listControls`, supply `ListView.controls` in display order. Use `{ kind: "filter", filter }` for a searchable `ListFilter` or `{ kind: "action", action, disabled? }` for a button. Give filters unique IDs and set their values to the selected option. Selections dispatch `filter_change` and buttons dispatch `action`. A list item can expose a `trailingAction` next to its text. Keep a query or Actions fallback for older hosts.
- With `trackSelection`, set `trackSelection: true` on a list to receive `selection_change` without displaying a split preview.
- With `formOutputs`, supply `FormView.outputs` as rows with `label`, `value`, optional `highlighted` and optional `action`. Each action renders its icon or label and dispatches the usual action event. On older hosts show the values in a form notice and expose actions through the menu.

### Color fields

When `ctx.capabilities.includes("colorField")`, a form can include `{ kind: "color", id: "accent", label: "Accent", value: "#336699" }`. Supply six hexadecimal digits prefixed with `#`. Beam renders a swatch, channel-colored sliders and editable RGB numbers. Changes arrive through `form_change` as six-digit hex colors. Use a text field on older hosts.
