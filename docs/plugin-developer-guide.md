# Beam plugin developer guide

Plugins are TypeScript Web Workers. They describe views and handle events. Beam renders the UI and controls access to storage, files and the clipboard.

| I need to… | Go to |
| --- | --- |
| Register commands | [Manifest](#manifestjson) · [Grouped aliases](#grouped-aliases) · [Permissions](#permissions) |
| Design a view | [Layouts](#compact-layouts) · [Keyboard](#platform-shortcuts) · [Editors](#detachable-editors) · [Workspace controls](#workspace-views-and-controls) |
| Connect data | [HTTP](#http-and-connections) · [Libraries](#searchable-libraries-and-workspace-files) · [AI tools](#declaring-agent-tools) · [Reviews](#presenting-a-proposed-change) |
| Ship a plugin | [Troubleshooting](#troubleshooting) · [SDK dependencies](#sdk-dependencies) · [Registry](#publishing-previews-and-configuring-a-registry) |

## Write your first command

Follow [Build your first plugin](build-a-plugin.md) to generate, install and edit the greeting. The [generator](https://www.npmjs.com/package/@x21labs/create-beam-plugin) also accepts `pnpm create beam-plugin my-plugin`. No global tools or Beam checkout are required.

### Make your first edit

Edit the source, run `pnpm build` and reinstall the archive. The [SDK guide](sdk.md) turns the greeting into a counter.

| File | What to change |
| --- | --- |
| `manifest.json` | Name, plugin ID, version, commands, aliases and permissions visible to Beam |
| `src/index.ts` | Command state, views and actions |
| `package.json` and `pnpm-lock.yaml` | Build commands and pinned dependencies |
| `vite.config.ts` and `package-plugin.mjs` | How the worker is compiled and packaged |
| `dist/index.js` and `*.beam-plugin` | Generated output. Edit the sources and rebuild to replace these files. |

### How the command runs

Beam searches the manifest before starting a worker. Use stable command IDs (`show` in the starter) as handler keys. Users can change aliases such as `my-plugin`.

Follow the [command lifecycle](sdk.md#follow-the-lifecycle). The starter reads `ctx.argument`, initializes `upper: false` and renders a detail view. Its primary action flips `upper`. Beam handles Back at the root.

For another command, add a distinct ID to `manifest.json` and a matching `defineCommand` to `src/index.ts`. Start with no permissions. Register one `defineCommand` per manifest command in `definePlugin({ commands })`.

### Troubleshooting

| Symptom | What to check |
| --- | --- |
| The generator rejects the name | Use a new folder name beginning with a lowercase letter. The generator preserves existing files. |
| Build fails | Run `pnpm typecheck` from the generated folder. For manifest errors, check the field named in the error against the [manifest rules](#manifestjson). |
| Installation fails | Select the generated archive. Check **Settings → Plugins → Plugin Load Issues** and resolve conflicting aliases or missing files. |
| The command opens but fails | Match the manifest command ID to the handler key. Check the displayed error and reload the plugin. |
| An action seems unresponsive | Check `event.type` and `event.actionId`. Inside an async action handler, temporarily use `await ctx.showToast(event.actionId)` to see which action fired. Remove the diagnostic before sharing. |
| An API call is denied | Declare the [required permission](#permissions), rebuild, and reinstall the package. |
| You still see old behavior | Check the path printed by the build. Beam runs the installed copy, so editing the project alone does not update it. |

### Share your plugin

Send the generated `.beam-plugin` file to someone who uses Beam. They can install it through **Install from File…** without installing Node.js. Keep the plugin ID stable and bump the manifest version for updates. To request a listing in the public directory, follow [Submit a plugin](https://github.com/x21labs/beam-plugins#submit-a-plugin).

## Folder layout

```
my-plugin/
  manifest.json
  package.json
  tsconfig.json
  src/
    index.ts
  dist/
    index.js          # IIFE bundle (entry)
```

Beam loads installed packages from `<app_data_dir>/plugins/<id>/`. Beam AI is the only worker loaded from app resources. Its ID is reserved.

Name the installed directory after the manifest ID. Drop a valid plugin folder into the user plugins directory, or use **Settings → Plugins** to install from a registry or a downloaded package. Changes under the user directory hot-reload via a filesystem watcher (`beam://plugins-changed`). Official CDN installs use `beam://plugin/install?id=<id>`.

## `manifest.json`

```json
{
  "apiVersion": 1,
  "id": "example",
  "name": "Example",
  "primaryCommand": "list",
  "alternateNames": ["Example Records"],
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

- `apiVersion` must be `1`
- Plugin and command IDs must match `^[a-z][a-z0-9_-]{0,39}$`. The plugin IDs `core` and `ai-chat` are reserved.
- Set `entry` to `dist/index.js` when using the starter or catalog build.
- Preferences use the same control kinds as built-in plugins (`text`, `toggle`, `select`, …)

### Register saved commands

Declare `"permissions": ["storage"]` and `"registeredCommands": { "commandId": "invoke" }` in the manifest. Add the handler to `definePlugin({ commands: { manage, invoke } })`. Give it an ID distinct from launcher commands and settings handlers. Beam matches and ranks saved commands locally and resolves their Favorites without starting a worker.

Call `ctx.searchItems.list()`, `.save(item)` or `.remove(item)` from an editor command. Each returns the updated list. A `SearchItem` has a stable lowercase ID, name, alias, enabled flag, icon, opaque string data and version. Start at version 0 and keep the versions returned by writes. Use `registeredCommands.initial` for up to 32 starter records. Deleting the last saved command keeps the collection empty.

Once a worker uses `ctx.searchItems`, a registry refresh can send `preferences_change` even when toggle values are unchanged. Reread saved records without writing them back. Keep the current filter, unsaved field values and original draft version so concurrent edits are detected.

Use `subtitle` for display and `keywords` for extra search terms. Set `acceptsArgument: true` to accept optional text after an exact alias. For required input, set `argumentPrompt` to the prompt label. Beam accepts an inline argument or asks for one before activation, including from Favorites.

On activation, parse `ctx.argument` as JSON of type `RegisteredCommandInput`. It contains the selected record’s `id`, opaque `data` and submitted `argument` (or `null`). Validate the payload and perform the action in the handler. Normal permissions apply to each operation.

The optional `registeredCommands` fields `matchNames`, `matchKeywords`, `fuzzy`, `showSubtitle`, `showIcons`, `prompt` and `inlineArguments` each name a toggle preference from the manifest. Omitted switches are on. With prompts off, commands that require input appear only with an inline argument.

### Live search and embedded settings

Plain text form fields can offer an insertion button with `insertText: { label, value }`. Beam inserts the single-line value at the caret or replaces selected text, respects the field length limit and sends a normal `form_change`. Masked fields cannot use this option.

Declare `search:live` and pass `onSearch` to `definePlugin`. Wait for the user to enable live search. Beam creates a separate worker without a command RPC channel. It receives the nonempty launcher query in **All**, preferences, enabled manifest command aliases and an abort signal. Keep matching local, avoid logging queries and return up to 20 results promptly. A stalled search instance is terminated after one second.

Each `SearchResult` needs an enabled manifest command ID and title. Set `instant` for an immediate answer. An optional action can request `copy` with clipboard permission, `url` with open_url permission or `prompt` with a label. Effects require user activation. A prompt resubmits the query with `itemId` and `argument`.

Set `settingsView` to a distinct handler ID outside the launcher commands. Register it under `commands` in `definePlugin`. The host mounts it with `presentation: "settings"` and renders list and form views directly inside the settings page. Add `allowUpload: true` to an icon picker to support custom images.

Set `settingsRowMenu: true` on a list to combine each row’s primary, open, trailing and other actions in one ellipsis menu in Settings. Beam removes duplicate action IDs. List-wide actions stay separate and launcher rows keep their usual controls.

### Desktop widgets

Declare up to eight optional cards with unique IDs in the manifest. Each needs the `storage` permission and one record key. Use a record suitable for display on a shared screen. Never put secrets, private drafts or sensitive content on a card. Keys starting with `draft:` are reserved.

```json
{
  "permissions": ["storage"],
  "widgets": [
    { "id": "overview", "title": "Overview", "description": "Show the saved count", "storageKey": "count" }
  ]
}
```

Beam automatically lists each declaration under **Settings → Widgets** and supplies visibility and pin commands in search and Actions. Use distinct titles for sibling widgets. Window controls stay in the host. Register the same ID at module scope alongside your commands.

```ts
import { defineWidget } from "@x21labs/beam-plugin-sdk";

defineWidget("overview", {
  render({ record }) {
    return { text: `${Number(record ?? 0)} items` };
  },
});
```

The synchronous handler receives the raw record or `null`, `size` (`small` or `medium`) and the plugin’s toggle, select and number preferences. Return plain text, progress from 0 to 1, or rows with unique IDs and titles. When `context.page` is present, return up to `page.limit` rows starting at `page.offset` in stable order and set `hasMore` when another page exists. Beam scrolls rows and loads more near the bottom. For older hosts, omit new fields and limit rows to three for Small and five for Medium. An optional `summary` appears in the header. Row `open` and footer `primary` and `secondary` links use a label, an enabled command ID from the same plugin and an optional argument accepted by that command.

When `context.rowLeading` is true, a widget row can provide `leading: { label, color }` for an aligned short label before the title. Keep labels within 16 characters and use an optional #RRGGBB marker. Provide a plain `detail` fallback for older hosts.

When `context.trailingSection` is true, return `trailingSection: { label, start }` to group the final rows under a collapsible divider. Use a label of up to 64 characters. Set `start` to the zero-based index of the first grouped row in the full filtered list, even when it falls on a later page. The section starts expanded. Send the same rows without the divider on older hosts.

For a month grid return `month: { value, days }` in place of rows, progress or text. Use the requested `context.month` (YYYY-MM) or the current local month when absent. Supply one entry per date in order, with a `date` (YYYY-MM-DD), a `colors` array of up to three #RRGGBB values and an `open` command link. Beam handles month navigation within the card. A day click opens its link in the launcher.

When `context.selections` is present, a card may return up to two `controls`. Each has a stable `id`, a `label`, up to 1,000 unique `{ value, label }` options and a `selected` array of option values. Use `kind: "filter"` with a plural label and `allLabel` for multi-select (empty means all), or `kind: "sort"` with one selected value. Beam shows native menus and remembers choices per card. Read `context.selections[id]` on every render and completion. Ignore removed options, apply filters before paging, and return the effective selection. Commands opened by the widget can read the saved choices at initialization with `JSON.parse(ctx.preferences["widget.selections"] ?? "{}")`. The snapshot does not modify plugin settings.

With `storage` and `workspace:read`, a widget may declare `"source": {"kind":"workspace","flags":["starred"]}` instead of a storage key. Parse its read-only record as `WorkspaceWidgetIndex`. It contains `connected`, `watching` and `items`. Each entry has an opaque ID, filename stem, modification time in milliseconds and the matching declared flags. Paths, bodies, tags and drafts stay private. Render an empty state when disconnected and use `refreshAt` if watching is unavailable.

For a plugin-owned storage record, set a row’s `complete` to `{ label: "Complete" }` with optional `confirm` text. Implement `complete(context, rowId)` to return a replacement string for the same key. Revalidate the row and preserve other data. Beam rejects stale writes. Handle `agent_data_change` in open commands to reload saved data while preserving unsaved edits.

Workers receive no command RPC and exit after each response. Storage changes trigger a render. Set `refreshAt` to the next time the displayed content will change, such as an event boundary or local midnight. Use a Unix timestamp in milliseconds. Omit it when only saved data affects the view. Beam bounds the delay to one minute through one day.

### Choose the main command

Set `primaryCommand` to a local ID from `commands`. Beam uses the only command automatically. With several commands, omitting the field keeps ordinary command results. A disabled main command has no fallback.

In **All**, typing `Example` or `Example Records` shows **Example** as the plugin result and runs `list` on Enter. Typing `My records` finds the same command by title. The plugin name supplies no command argument.

Use `alternateNames` for complete, case-insensitive names (1–64 characters each, single line). They require a main command and do not reserve aliases. Prefixes rank normally. Explicit shortcuts take priority. Use [grouped aliases](#grouped-aliases) for subcommands and arguments.

### Open without launcher text

Set `"acceptsArgument": false` on a command to open it in its own initial state. Beam still finds it by name, alias or grouped shortcut. Its `ctx.argument` is empty. A grouped shortcut stops matching if the user adds extra words after it. Omit `searchExample.argument` for that command.

Omitting the flag keeps the default behavior. Commands that accept arguments receive the text after their shortcut.

### Grouped aliases

Declare `aliasGroup` alongside `commands` to give the plugin a search prefix. Use local command IDs as keys in `subcommands`. Omit individual command aliases when using a group.

```json
{
  "commands": [
    { "id": "list", "name": "List records" },
    { "id": "add", "name": "Add record" }
  ],
  "aliasGroup": {
    "alias": "rec",
    "subcommands": {
      "list": ["list", "show"],
      "add": ["new"]
    }
  },
  "subcommandPaths": {
    "list": ["items browse"],
    "add": ["items create"]
  }
}
```

Typing `rec` or `rec items` lists both commands. Each command appears once with a matching shortcut. When several commands match, users must select one with an arrow key or click before pressing Enter. Typing `rec items b` narrows the list to one command, which Enter can open immediately.

- `rec show Open Items` and `rec list Open Items` open `list` with the argument `Open Items`.
- `rec items create Open Items` and `rec new Open Items` open `add` with the title `Open Items`. Beam preserves the case and internal spacing of the argument.
- `rec Buy milk` has no matching subcommand and never sends `Buy milk` to a handler.

Declare at least one single-word shortcut in `aliasGroup.subcommands`. The optional top-level `subcommandPaths` maps command IDs to multiword shortcuts relative to the prefix. Older versions of Beam ignore that field, so keep a useful single-word shortcut available. Each declared array must contain at least one shortcut. Put the preferred wording first.

Each word must match `^[A-Za-z][A-Za-z0-9_-]{0,31}$`. Separate words with a single space and keep each path within 223 characters excluding the group prefix. Matching ignores case. The prefix must be unique among active aliases. Each shortcut must be unique within the group. A path cannot also be a parent of another path, so declaring `items` alongside `items browse` is invalid. Users can edit the prefix and shortcuts on the plugin’s **Commands** tab.

Beam routes the command before starting the worker. Keep handling ordinary command launches with no argument so users can open commands by name. The worker API stays at v1.

## Permissions

Declare only what you need. The host rejects undeclared calls.

| Permission | Host capability |
| --- | --- |
| `storage` | Per-plugin key/value storage in `beam.sqlite` (`plugin_kv`) |
| `workspace:read` | Choose a folder, list and read files matching the declared extensions |
| `workspace:write` | Create, edit, rename, move and trash files within the read grant |
| `files:pick` | Native file picker; copies into `plugin-data/<id>/files/` |
| `files:open` | Open or reveal managed files and show image thumbnails in grids |
| `screen:capture` | Request a native capture through an explicit launcher command. The worker receives no image or file path. |
| `reminders` | Schedule desktop alerts for saved items. Requires `storage`. |
| `calendar:read` | Read a managed UTF-8 iCalendar attachment with `ctx.readCalendar(fileId)` |
| `network` | Connect to approved HTTPS domains or POST to the configured endpoint |
| `clipboard` | Copy text to the clipboard |
| `open_url` | Open `http://` or `https://` URLs |


## Authoring with the SDK

Start with the [three-view walkthrough](https://github.com/x21labs/beam-plugins/tree/main/examples/views). Follow one interaction from a control through `onEvent` to the next render. Then choose a [standalone example](https://github.com/x21labs/beam-plugins/tree/main/examples) for persistent state and confirmations or for rich text, navigation and error handling. Each folder builds independently with the published SDK.

Downloadable plugins depend on the public SDK and their own dependencies. Keep imports within the package, the SDK, and independent dependencies. The catalog builder rejects imports from sibling plugins. CI builds without a Beam checkout. The launcher build rejects imports from plugin source. The manifest and compiled worker bundle are the integration points for bundled and user-installed plugins.

The repository build and website share [manifest checks](../scripts/plugin-manifest.mjs). Reserve `core` and `ai-chat` for Beam. Use unique command IDs and preference keys. Aliases start with a letter and contain up to 32 ASCII letters, digits, underscores or hyphens. Enabled plugins reserve their group prefix or enabled command aliases, plus aliases for enabled search items. Disabling an item keeps its saved alias available for editing. Beam blocks installs, updates, resets and reactivation that would produce an active conflict. For a plugin copied directly into the plugins folder, Beam disables the conflicting plugin so its alias can be edited.

Beam 0.2.9 adds native capture commands. The host handles display selection, recording, preview, clipboard and saving. The worker never receives captured pixels or a destination path.

With `screen:capture`, set `acceptsArgument: false` and declare `capture` on a command without a panel. Supported modes are `bar`, `display`, `area`, `gif-display` and `gif-area`. An optional top-level `captureSettings` object selects the toolbar actions and binds plugin preferences. Omit it for all four actions, preview, balanced quality, a 30-second limit and a visible GIF pointer.

```json
{
  "captureSettings": {
    "actions": ["area", "gif-area"],
    "finish": { "preference": "destination", "values": { "Review": "preview", "Paste": "copy" } },
    "duration": "seconds",
    "cursor": "pointer"
  }
}
```

Use unique direct modes in `actions`. Map every option of a declared select preference to `preview`, `copy` or `save` for `finish`, or to `small`, `balanced` or `high` for `quality`. Reference a number preference bounded within 5–60 seconds for `duration` and a toggle for `cursor`. Bindings are optional. The host owns permission checks, countdown, preview and export.

Use `ctx.storage.setJson(key, withReminders(data, reminders))` with a plain object and the complete list of alerts owned by that record. The SDK reserves `$beamReminders` in the saved object. Supply a unique item `id`, an inline `commandId` accepting arguments, local `at` in YYYY-MM-DDTHH:mm format, a short `title` and an optional `subtitle`. The command receives `beam:reminder:<id>` on Open. Avoid sensitive content. Saving an empty list or removing the record cancels its alerts. Use the same helper for reviewed storage effects. Changing the time schedules a new alert. Changing just the title preserves dismissal and snooze.

To repeat, add `repeat: { frequency, start, until, except }`. The local `start` uses the same format as `at` and can be up to 24 hours later. Choose `daily`, `weekly`, `monthly` or `yearly`. Optional `until` is an inclusive date and `except` lists skipped dates (YYYY-MM-DD). Missing dates are skipped. Keep repeating IDs within 110 bytes and omit `@` from all reminder IDs in the record. Opening an occurrence supplies `beam:reminder:<id>@YYYY-MM-DD` using the event date.

A form field of kind `checklist` takes a JSON string value containing up to 100 rows with unique string `id`, `title` (up to 200 characters) and boolean `completed`. Decode changes with `parseChecklist(event.value)`. Use `placeholder` for the add button.

### Worker timeouts

The SDK announces protocol v1 and event acknowledgements at startup. Beam validates messages, views and RPC arguments.

| Operation | Deadline |
| --- | --- |
| Ready | 10 s |
| First render | 35 s, extended once to 305 s from the first authorized picker request |
| SDK request | 30 s by default, 100 s for HTTP, 5 min for file or folder pickers |
| Acknowledged event | Beam stops unresponsive workers after 35 s, with longer allowances for HTTP and native pickers |

Render before requesting a file when possible. Return promptly from handlers. Start long work separately and call `ctx.rerender()` on completion. Return state after saving. Throwing shows an error and keeps the previous view usable.

### Views and actions

| View | What Beam renders |
| --- | --- |
| `ListView` | Searchable sections, an optional filter, a selection, and row actions |
| `FormView` | Typed fields, validation messages, a submit action, and extra actions |
| `DetailView` | Metadata, text, attachments, and actions |
| `ChatView` | Message history, rich content, sources, attachments and a multiline composer |
| `TransformView` | Editable input and selectable output in resizable stacked or split panes |
| `GridView` | Searchable sections of icons, emoji, color swatches or managed thumbnails |
| `CalendarView` | Month picker with event markers and a selected-day agenda |
| `TableView` | Sortable columns, paged rows, trend lines and row actions |

A tap on a list row selects it. Double-click runs its optional `openAction` and falls back to its primary or first action. Enter runs the selected primary action. An actionable leading indicator dispatches its action with the row ID. Supply a stable accessible `leading.label` and set `leading.checked` when it represents a toggle.

Use `FormView.statusBadge` for a short, persistent state beside the form title. Supply a `label` and optional `icon` and semantic `color`, for example `{ label: "Ready", icon: "circle-check", color: "green" }`. Keep the label meaningful without color.

In a composer with a text title field, supply `statusBadge.checkbox` with a boolean `checked` and an `actionId` referencing a unique non-submit action in `actions`. Beam shows a round checkbox before the editable title and strikes through the title when checked. The action label names the control. Return the updated composer with the same navigation key to keep editing in place.

Set `confirmLeave: {}` and a boolean `dirty` on a launcher form to offer Save, Discard and Cancel when leaving or hiding. Give each screen a distinct `navigationKey`. Save sends the normal `form_submit` event. Stay on the same screen with errors on failure and navigate away only after a successful save. Set `confirmLeave.cancelActionId` to route an explicit cancel action through this prompt. Handle `pop` to discard. Set `confirmLeave.parentDirty` on a nested form that covers an edited parent. Sensitive forms, tabs and forms with recovery use their own flows.

A launcher `FormView` can promote up to two entries from `actions` using `footerActionIds`. The first button shows its label and shortcut. The second requires an icon and shows its label on hover. Each ID must reference one distinct action other than `submitActionId`. Both dispatch an `action` event and honor confirmation. Masked fields are sent on submission and, for opted-in private drafts, on suspension.

To give the footer action ⌘Enter or Ctrl+Enter while editing, assign it `shortcuts.submit` and bind the primary submit action to `shortcuts.save`. Forms without that footer binding keep the usual submit shortcut.

### Open a command from Settings

To provide a plugin action above Management and in the installed plugin menu, add a top-level `settingsAction` to the manifest. Give it a unique `commandId`, a `label` of up to 48 characters and a one-line `description` of up to 160 characters. Register that ID with `definePlugin` and omit it from the manifest’s searchable `commands`. Beam launches the worker with no argument. Opening the action should display a view. Require explicit confirmation in that view before destructive work.

### Compact layouts

These compact layouts use the same action IDs and handlers as the standard controls.

- Detail metadata uses aligned label and value rows by default. Use `metadataStyle: "inline"` for short, read-only summaries. Set `composition: { kind: "inspector", icon: "server" }` to show a title, optional header `actions` and `footnote`. Each metadata entry accepts `monospace` and `actions`. In a split list, action events include the previewed item ID.
- Lists accept `headerActions` next to the filter. A grid with `compact: true` is a single-click icon picker. Keep labels short and supply a primary action on each item.
- Set `composition: { kind: "centered", icon: "key" }` on a short prompt or form. Field labels become placeholders. Use descriptive labels and reserve the toolbar for secondary actions. In centered sensitive forms, changing a select field clears the masked inputs immediately.
- For a grouped form, use `composition: { kind: "grouped", icon: "server", titleField: "name", toggle: { field: "favorite", icon: "star" }, groups: [[["host", "port"]], [["notes"]]] }`. The title is a text field. The optional toggle is a checkbox. Include each remaining field ID exactly once, in sections of rows with one or two fields each. Text areas can start folded with `collapsed: true`. Beam confirms before discarding edits on Back.

### Platform shortcuts

Import `shortcuts` from `@x21labs/beam-plugin-sdk` and set the action's `keybinding` to a shared default. Beam uses the same binding to draw the keycaps and run the action in the plugin and its Actions panel.

| SDK default | macOS | Windows |
| --- | --- | --- |
| `shortcuts.delete` | ⌘⌫ | Delete |
| `shortcuts.search`, `filter` | ⌘F, ⌘⇧F | Ctrl+F, Ctrl+Shift+F |
| `shortcuts.new`, `edit`, `open` | ⌘N, ⌘E, ⌘O | Ctrl+N, Ctrl+E, Ctrl+O |
| `shortcuts.save`, `submit` | ⌘S, ⌘Enter | Ctrl+S, Ctrl+Enter |
| `shortcuts.copy`, `duplicate`, `refresh` | ⌘C, ⌘D, ⌘R | Ctrl+C, Ctrl+D, Ctrl+R |
| `shortcuts.rename` | Use Actions. Return runs the primary action. | F2 |

Give delete actions a confirmation naming the item and check `event.confirmed` before removing it. Only offer a delete shortcut when the target is clear. For forms that save an item, set `keybinding: shortcuts.save` on the action matching `submitActionId`. Editor forms already use Save. Both accept `shortcuts.submit` as well.

With the `enterSubmit` capability, a non-editor form using `layout: "composer"` can set `keybinding: "Enter"` on its submit action. Enter submits from the title or body and Shift+Enter adds a line in the body. Tags, checklist rows and pickers keep their own Enter behavior. The standard Save shortcut still works. Use `confirmLeave` to protect unsaved edits.

In list and grid views, Search focuses the search field and selects its text. Filter opens the main list or calendar filter, falling back to the first filter control in a list. Views without a search field can bind Search to their own action. Embedded Settings lists support Search and declared action shortcuts while focused. Use the same action ID for an inline button and its menu entry. The row takes precedence over view actions, and only the first action claiming a shortcut gets the binding. Row actions wait for current search results. Only the primary Enter gesture is queued.

Keep bindings distinct within a view. For a custom action use a modified key code such as `mod+shift+KeyI`. Beam maps `mod` to Command on macOS and Ctrl on Windows. Only Windows Delete and F2 can run as unmodified plugin shortcuts. Leave ordinary typing, selected text and nonempty filters to native editing. Beam's Actions shortcut, overlay navigation and form submission take precedence. The `shortcut` array displays hints such as Enter and Escape. Only `keybinding` registers an action shortcut. Beam never infers a binding from the action ID.

For a destructive action, supply `confirmation` with a title, description, and confirm label. Beam sends an event with `confirmed: true` after approval. Check that field and verify the target still exists before writing.

Use the context APIs for persistence and feedback. A missing storage key returns `null`. Handle malformed data separately so a failed read cannot trigger a write of an empty store. Render current preferences from the render context. The SDK updates this context on `preferences_change` and passes the event to the command so it can update dependent state if needed.

## Local development

To work on an existing catalog plugin, clone [beam-plugins](https://github.com/x21labs/beam-plugins) anywhere. It installs a pinned [SDK from npm](https://www.npmjs.com/package/@x21labs/beam-plugin-sdk) and includes a packager. Use Node.js 24 or later and pnpm 12.28.0. The installed Beam app can load the resulting files directly.

```bash
git clone https://github.com/x21labs/beam-plugins.git
cd beam-plugins
pnpm install --frozen-lockfile
pnpm build
```

Run `pnpm build <folder>` from the plugin repository root to build a single package. In Beam, open **Settings → Plugins → Install from File…** and select `plugins/<folder>/<id>.beam-plugin`. Reinstall the file after editing and rebuilding, even if the version is unchanged. The [website dev server](website.md#local-development) uses published plugins by default. Set `BEAM_PLUGINS_DIR` for a local plugin preview or static website build.

For faster local iteration with a plugin you already installed, follow these steps.

1. Install the built package once, then find its directory under `<app_data_dir>/plugins/<id>/`.
2. Edit the installed `manifest.json` or replace `dist/index.js` with the rebuilt worker.
3. Beam reloads the open session when code or permissions change. Settings-only changes reach the active worker through `preferences_change`. The worker keeps its state when the bundle and settings match.

For the default Beam app identifier, the user plugins folder is `~/Library/Application Support/com.x21labs.beam/plugins` on macOS and `%APPDATA%\com.x21labs.beam\plugins` on Windows. Use the corresponding app identifier if you run a separate development build.

Choose **Plugins → Install from File…** to install a `.beam-plugin` file. A Beam package is a ZIP archive containing `manifest.json` and the compiled `dist/` directory at its root. **Plugin Load Issues** lists rejected folders and their errors even when no Settings page could be loaded. A running plugin's error appears in the launcher, where you can reload or return to Beam search.

## SDK dependencies

The manifest version controls catalog updates. The SDK version identifies the Beam release that published the library. The manifest’s `apiVersion` selects the worker protocol.

1. Choose a published SDK version and run `pnpm add -D --save-exact @x21labs/beam-plugin-sdk@<version>` in your standalone project. Commit the lockfile. The SDK is bundled into your worker, so existing installations keep their original SDK until you ship a new archive.
2. Check `ctx.capabilities` for features specific to the current surface, such as `standaloneWindow`, `screenColor` and `maskedFields`. The SDK handles the version 1 handshake and pairs each host event with a response.
3. Rebuild and reinstall. Check empty input, successful actions, cancellation and rejected requests. Catch expected errors in `onEvent` and return recoverable state, such as a field error. Keep the last saved state if a write fails.
4. Keep plugin and command IDs stable. Increase the semantic version for changed public bundles, including SDK changes. Build metadata alone does not enable an update. Test an upgrade over the previous version with saved data before submitting it.

## Security model (v1)

- Plugin JS runs in a Blob Worker with network globals shadowed (`fetch`, `WebSocket`, …)
- Treat network restrictions as best effort. Install only packages you trust. The host validates RPC permissions. Deleting a managed file requires `files:pick` or `storage`.
- Storage and files are isolated by `plugin_id`
- Release builds require HTTPS and same-origin registry assets. A replacement with the same plugin ID can reuse saved data, even when switching sources.
- CSP allows `worker-src 'self' blob:` only for this host path

## Reference

- SDK sources: [`packages/plugin-sdk`](../packages/plugin-sdk)
- Host loader: [`src-tauri/src/plugins/dynamic/mod.rs`](../src-tauri/src/plugins/dynamic/mod.rs)
- UI renderer: [`src/plugins/PluginView.tsx`](../src/plugins/PluginView.tsx)

## Publishing previews and configuring a registry

The builder discovers `plugins/<folder>/manifest.json`. The site reads the packaged manifest for commands and aliases. Declare optional assets alongside the manifest.

| Asset | Requirements |
| --- | --- |
| `"iconFile": "icon.webp"` | Static 128 × 128 WebP, up to 24 KiB. Takes precedence over cached art. Falls back to the `icon` glyph. Bump the version when replacing it. |
| `"showcase": "showcase.json"` | Up to 64 KiB. Include an `about` paragraph, up to eight `examples` with input and description, and up to eight `previews` with label, file and alt text. |
| `previews/*.webp` | Static WebP, up to 1 MiB and 3072 × 3072 px each. Use letters, numbers, underscores or hyphens before the extension. |

Capture the actual interface with sample data, consistent dimensions and short labels. Both desktop and website use the gallery. Publication rejects invalid previews. The desktop skips unreadable installed images.

### Registry checks

Include a lowercase hexadecimal SHA-256 digest of the archive in each catalog entry’s `sha256` field. Beam checks this value before extraction. The official registry requires it. Beam installs validated packages directly. The plugin overview identifies newly requested permissions. Each static domain still needs a separate grant in the plugin’s Settings.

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

| Field | Rule |
| --- | --- |
| `commandId` | A declared command. Beam supplies the current alias or the group prefix and first subcommand. |
| `description` | 1–240 plain-text characters. Omit the alias. |
| `argument` | Optional single line, at most 223 UTF-16 code units. [Reader](https://github.com/x21labs/beam-plugins/blob/main/examples/reader/manifest.json) omits it. |
| `preview` | Optional static `value`, `task` or `excerpt` with 1–160 plain-text characters. Never reads plugin data. Hide text already in the command. |

The example shows `rec Example entry`. If the query exceeds 256 UTF-16 code units, show the command name. Without an alias, use the name and opening instructions and hide argument-specific previews.

Prefer the manifest example, then distinct catalog examples in compact rows. Otherwise use the first command’s alias or name.

## Resizable plugin views

Set `preferredHeight: 600` in `definePlugin` or override it per view. Without a hint the layout stays compact.

- The hint limits automatic height in logical pixels, including header and footer. Start at 420 px and grow with content up to 820 px within the workspace. Smaller hints lower the starting height to a minimum of 300 px.
- Scroll overflow internally. In resizable forms, `editor: true` expands the text area to fill available space.
- Remember manual height per plugin. Double-click the grip to restore automatic sizing.

Use `layout: "composer"` with `editor: true` for a title, multiline body and compact options. The first text input and first text area become the title and body. A text field can offer `suggestions: ["one", "two"]` while still accepting other values.

For a writing surface, set `editor: true` and `layout: "document"` on a form. Use a text area for the body, an optional text input for the title and an optional select for the destination. The first field of each kind takes that role. Beam shows toolbar actions in the header and the body label and word count below the editor. Detail views also accept a `toolbar` array. When a toolbar action is also the primary action, its shortcut remains active and the footer omits the duplicate button. For a Markdown document with a title and body, set `markdownDocument: true` to group the destination and tags under the title and show word and character counts and save status. Enter moves from title to body. Set `autoFocus: false` on a prefilled title to start in the body. Ordinary forms keep their labeled controls.

In a Markdown list, Enter continues the list, Tab nests the item and Shift+Tab outdents it. Outside lists, Tab inserts a tab or indents selected lines. Type `/` at the start of an empty paragraph for block commands. With `markdownImages`, local link and media completion uses the active folder and inserts relative Markdown. Attachment metadata stays in the host until the user inserts a link.

Markdown documents open in rich text. Beam loads MDXEditor when needed, offers a Source toggle and falls back to Source on unsupported input. A rich-text edit may normalize the document’s Markdown syntax. Keep the same body field and handle `form_change` in the same way in either editor. Beam renders fenced `mermaid` blocks in Rich text. Editing a diagram updates the ordinary Markdown body.

### Local Markdown images

In a workspace-backed Markdown form, include the current destination in the form. Use an empty string for a draft at the workspace root. When the destination changes, update the folder in the same render as the Markdown body.

```ts
const images = ctx.capabilities.includes("markdownImages") ? {
  markdownImages: {
    workspace: listing.workspace,
    folder: draft.folder,
  },
} : {};

return { ...form, ...images, layout: "document", markdownDocument: true };
```

By default, Beam saves pasted and imported images beside the document. The picker reuses a file already in the destination folder. To use a shared directory, set `markdownImages.assetFolder` to a workspace-relative path such as `"media/images"`. In that mode, the picker links to existing workspace files in place.

The host uses the workspace read grant for display. A write grant enables pasting and Insert Image. You can keep the manifest’s Markdown-only extensions. Beam handles the picker, immediate image copies and local rendering. Workers get editable Markdown through normal form changes. Image bytes stay in the host. Local links, including absolute paths and relative paths outside the workspace, display without another prompt. Generic Markdown readers and AI chat do not load local images from Markdown.

Use `rebaseMarkdownImages(body, fromFolder, toFolder)` from the SDK when a draft changes folders. For a saved move, read the document, compute the new body and call `ctx.workspace.markdown.update` with the original revision, filename, tags and new folder if links changed. Show the exact proposed text before reviewing an AI edit. The helper preserves code, ordinary links and absolute destinations. Generic `ctx.workspace.move` always preserves file bytes.

### Plugin sidebars

Set `view.sidebar` on an inline or detached view. A sidebar can display virtual data without filesystem access. Beam remembers its width, collapsed state and expanded items by plugin and sidebar ID. Narrow views use an overlay. The right-hand Beam AI panel has its own controls.

```ts
const sidebar: Sidebar = {
  id: "navigation", title: "Browse", search: "",
  actions: [{ id: "add", label: "Add", prompt: "Name" }],
  sections: [{ id: "recent", kind: "list", items: [{ id: "a", title: "First" }] }],
};
```

Use `kind: "tree"` for nested `children`. Supply unique item IDs. Items can include an icon, badge, document ID, context actions, `draggable` and `dropTarget`. Set `selected` to highlight an item. A `chooseTarget` item action presents available destinations. Set `rootLabel` to include a top-level choice with an empty string value. Handle `sidebar_select`, `sidebar_expand`, `sidebar_search`, `sidebar_action` and `sidebar_drop` in the command. A prompt or chosen target arrives as the action value. Root drops omit the target ID. Validate event IDs before applying changes. Reuse immutable sidebar objects between renders so typing can skip transferring the model. Limits are 128 sections, 20,000 total items, 64 levels and 32 actions per menu.

To include files outside the plugin’s declared extensions, set `sidebar.workspaceFiles` to `{ workspace: listing.workspace, sectionId: "files", acceptDrops: true }` and use that ID for a tree section. Set `workspaceFolder` on each folder row to its exact path from `listing.folders`. Beam displays attachments under those rows and at the section root. Image previews and file reveals stay in the host. Workers receive no attachment list, bytes or attachment events.

With `workspace:write`, `acceptDrops` lets users copy external files into a mapped folder or the root and move existing attachments by dragging or choosing **Move to**. External copies have an 8 MiB limit. Internal moves preserve file bytes and leave document links unchanged. Both operations keep the filename and refuse collisions. Declared file types appear in normal workspace searches. Drags of plugin-provided rows still use `sidebar_drop`.

Set `trashAttachments: true` in `workspaceFiles` with `workspace:write` to offer **Move to Trash** on host attachment rows. Beam confirms the path and checks the file revision. No attachment event reaches the worker.

Set `moveFolders: true` to enable dragging folder rows and choosing a parent from **Move to**. Give each folder its exact `workspaceFolder` and handle the folder and document mappings in `agent_data_change`. Set `copyRelativePath: true` when document titles are filenames to offer **Copy Relative Path**.

For tabbed editors, supply a fixed `imageTabArgument` in `workspaceFiles`. On receiving that argument in the new-tab command, return a clean detail view with the same workspace and sidebar, without a document ID or draft. Beam renders the image in the tab. The worker gets only the fixed argument.

Set `renameAttachments: true` in the same object to allow inline attachment renames with write access. For plugin rows, add `rename: "file"` or `rename: "folder"` to a prompted action with the full current name in `promptValue`. Beam selects the stem and lets users edit the entire filename. To let Beam handle a document rename across extensions, supply the row’s `documentId` and the file action’s `workspaceRevision` from the listing. Beam validates the original path and revision and refreshes both indexes. Otherwise, Beam sends the full new name in `sidebar_action.value`. Check the original revision before calling `ctx.workspace.rename` within your grant.

For a plugin row, check `ctx.capabilities.includes("sidebarConfirmation")` before offering a sidebar action with `confirmation`. Supply `title`, `description`, `confirmLabel` and an optional string `value` such as the displayed revision. Confirmation sends `sidebar_action` with `confirmed: true` and that value. Cancellation sends nothing. Check the flag and revision before changing the item. Use a separate action for a prompt or destination picker.

Set `promptValue` on a prompted action to prefill and select the current name. Throw an error from the command’s `sidebar_action` handler to display it beside the input and let the user retry. Use `style: "destructive"` for destructive menu actions. When row IDs change, supply `sidebar.remappedIds` with old IDs mapped to their replacements or `null` for removed rows. Beam transfers expansion state.

## Detachable editors

To use `standaloneWindow`, declare a top-level presentation in your manifest. Both command IDs must refer to declared commands in the same plugin.

```json
{
  "presentation": {
    "mode": "detachable",
    "window": { "layout": "tabs", "width": 900, "height": 680, "minWidth": 480, "minHeight": 360 },
    "newTabCommand": "create",
    "openTabCommand": "browse"
  }
}
```

- Check `ctx.capabilities.includes("standaloneWindow")` before returning `tab: { title, documentId, dirty }` on an inline editor. Omit the document ID for unsaved drafts. Omit tab metadata on inline search views. Once the window exists, Beam automatically routes eligible editors to it.
- Set `tab.workspace` to the opaque token returned by `ctx.workspace.list()` to share index reads across tabs. Choose a stable `documentId` yourself. A sidebar item can reference it to show unsaved changes. Pass a plugin-defined string to `ctx.tabs.create(argument)` to initialize a new tab. The plugin validates and interprets `ctx.argument`.
- Set `tab.newTabArgument` for tabs created with the tab bar or keyboard. An explicit `ctx.tabs.create(argument)` takes precedence.
- For an unsaved file, omit `documentId` and supply `tab.sidebarDraft` such as `{ sectionId: "files", parentId: "reports", folder: "Reports", filename: "April.txt", untitledSuffix: ".txt" }`. Omit `parentId` for the section root. Omit `filename` to use the numbered tab label and optional suffix. The relative folder supplies the path tooltip. Beam shows open drafts in the same workspace and activates their tabs on click. On Save, write the file, refresh the tree and replace `sidebarDraft` with the saved `documentId`.

- Set `previewTab: true` and `documentId` on a sidebar leaf to let a detached editor open it directly with the open-tab command. One click previews the document. Double-clicking the row or tab, editing the document or explicitly calling `ctx.tabs.open(id)` keeps it open. The next file replaces a clean preview. Inline views and other selectable items still receive `sidebar_select`.
- To open a document in its own window from the first visit, set `tab.openInWindow: true` on an inline editor form or detail view. Use the same document ID for editing and reading. Beam keeps the launcher list visible while it checkpoints the document and opens the window. If the transfer fails, Beam shows the document inline with the error. Older hosts ignore this flag and offer **Pop Out**. When a launcher side conversation is mounted, Beam preserves it and sends the source command an action with ID `transferred` after a successful handoff. Return to the list without deleting the transferred draft or its recovery copy.
- Implement `exportState(state)` with a JSON-serializable draft and revision. Implement `restoreState(snapshot, ctx)` to recreate the state and check current permissions. Keep serialized transfers under 4 MiB including the enclosing JSON. Skip transient indexes, credentials and handles. Beam waits for queued edits and restores the cursor separately.
- In `ctx.presentation === "tab"`, keep tab metadata on every view, including nested ones. The new command starts a blank document. The open command receives `ctx.documentId` for an existing document. The same open command runs in `"picker"` mode to search and display results. Use `ctx.openDocuments` to mark open IDs and `await ctx.tabs.open(id)` to activate a document. Active tabs may also request `ctx.tabs.create()` or `ctx.tabs.close()`.
- Handle `tab_save` during close. Save the active document, refresh its ID and revision, and render with `dirty: false` only after success. On failure, keep the draft dirty and show an error. Keep normal saves in the editor. Closing a tab goes through Beam’s unsaved-change prompt.

## Rich views and icons

Build [Reader](https://github.com/x21labs/beam-plugins/blob/main/examples/reader/README.md) for a working offline example. API v1 exposes `ctx.capabilities` in command and render contexts.

- Use `iconPicker("badge", "Badge icon", state.icon)` from `@x21labs/beam-plugin-sdk` in a form. Handle its string value with `form_change`. It is a select with `style: "icons"`. `builtinIcons` lists available names. Ordinary dropdowns and segmented controls also accept an optional `icon` on each option.
- Set `DetailView.bodyFormat` to `"markdown"`, `"code"` or the default `"text"`. Split rich bodies into sections up to 256 KiB each. Code accepts `language` and `lineNumbers`. Unknown languages and blocks longer than 32,768 JS string units use plain code. Users can copy a block directly.
- Markdown supports tables, task lists, footnotes and fenced code. Label code fences with the language for syntax highlighting. Use a `mermaid` fence for an inert diagram or a `math` fence for an equation. Inline math accepts `$…$` or `\(…\)`. Display math accepts `$$…$$` or `\[…\]`. Mermaid configuration directives are disabled. Invalid diagrams fall back to source. Raw HTML is skipped and images display alt text. Only absolute HTTP(S) links with the plugin's `open_url` permission are interactive.
- Pass `status: { kind: "loading", message: "Loading…" }` to replace the body temporarily. Other kinds are `empty` and `error`. Provide a retry action when appropriate and clear the status when content is available.

### Workspace views and controls

- **calendarAgenda** — Set `CalendarView.agenda` to group events from the selected date onward. Use `headerActions` for compact buttons. Enable `showCounts` for dots colored by the first event of the day that distinguish days with 1–2, 3–5 or 6+ events and show the exact total on hover or keyboard navigation. Send all dated events for markers. Use the same `filter` and segmented `controls` as list views. Handle `date_change`, `filter_change` and `control_change`.
- **sectionDisclosure** — Set `ListSection.disclosure` to `{ expanded: false, toggleActionId: "toggle" }` and send all items. Toggle `expanded` in the plugin when the matching action arrives. Beam shows the count and excludes collapsed rows from selection. Supply an optional `disclosure.action` for a text button beside the expanded heading. Destructive actions require confirmation. For a calendar, set `completedSection` to `{ title, disclosure }` to group completed events below the selected date range. Older hosts ignore these fields.
- **batchActions** — On list and calendar views, supply `batchActions` with action IDs, labels, and optional shortcuts. The host sends an `action` event with `itemIds` in displayed order for multi-selection. Set an action’s optional `completed` boolean to target only matching rows. Use `{count}` in labels or confirmation text. Destructive batch actions require a confirmation. Supply `batchNote` on rows to flag consequences. Check `confirmed` and validate every target before saving.
- **draftRecovery** — With storage permission, supply `recovery: { key, value }` on each dirty editor view. Use a stable `draft:` key with a unique suffix and a serialized value under 2 MiB. Carry the key in transfer snapshots. The host debounces storage writes for 500 ms and flushes before transfers and on quit. Use `ctx.storage.list()` and `getJson` to find inactive drafts. Check the source identity and revision before saving. Call `ctx.storage.remove(key)` after successful saves, undoing all edits or intentional discard. A confirmed host discard removes the copy and sends `draft_discard` before leaving. Sensitive sessions and masked inputs cannot supply recovery data.
- **passwordGenerator** — Set `generator: { length: 20, groups: ["Uppercase", "Lowercase", "Numbers", "Symbols"], excludeSimilar: false }` on a masked text field in a sensitive session. The host holds the chosen password until submission or private draft suspension. Legacy `generator: true` uses these defaults. Clipboard permission enables temporary copies.
- **screenColor** — Add `pickColor: { id, label, keybinding, launchCommand }` to one ordinary text field. Include the action in the form’s actions for keyboard access. Set the optional `launchCommand` only for a dedicated picker command. Selection sends an action with the matching ID and a `#RRGGBB` payload. Cancellation sends nothing. The plugin chooses how to display the value and whether to copy it.

Workspace views use manifest API v1. Every new view requires a title. The [SDK types](../packages/plugin-sdk/src/schema.ts) define the complete payloads.

- **Chat** takes `messages` with stable IDs, roles and rich bodies. Enter sends `chat_submit` with `value`. Shift+Enter inserts a line break. Set `stopAction` during a response and handle its action ID to abort the request. Update the same message ID for each partial response. Keep `navigationKey` stable during a conversation and change it when starting a new one to reset the draft and scroll position. Message actions carry the message ID as `itemId`. Sources use `open_url`. When `chatActivity` is available, attach `activity` entries to a message for collapsible thinking text or tool inputs, status and output. Tool entries are display-only. Set `active` to false when thinking ends or a stream stops.
- **Standalone chat** is available with detachable presentation metadata and the `chatPanel` capability. Return `tab` with `panel: true`, a stable `documentId`, a title and `dirty: false`. Set the dedicated command’s `panelId` to that same document ID (a valid slug). Beam mounts it directly in the window through `init`. Leave `panelId` off the inline command so it stays in the launcher with or without an argument. Implement `exportState` and `restoreState` to move an inline conversation through the **Open in** action once streaming stops. Return `setupRequired: true` with an empty status message to display the setup prompt and a shortcut to plugin settings. An existing panel receives `panel_open` with a serialized `snapshot` for a transfer or without one for a direct launch. Await pending saves on `panel_close`. Keep session tabs in the chat view.
- **Chat sessions** are optional. Supply `sessions.activeId`, an array of `sessions.items` with distinct IDs, titles, update times in Unix milliseconds and an `open`, `closed` or `archived` state. Keep the active item open. Set `updatedAt` to zero for empty drafts. The host renders open tabs and a history menu. Its `select`, `close`, `archive`, `restore` and `delete` actions pass the session ID as `itemId`. Provide an optional `sessions.rename` action to enable Rename in the history menu. It receives `itemId` and a trimmed title of up to 100 characters as the string `payload`. Use an action confirmation for permanent deletion. The plugin owns persistence through `ctx.storage`. Beam keeps unsent drafts in memory for open tabs.
- **Transform** takes `value` and a `result` with a text, Markdown or code body. Echo `transform_change.value` into state. Run or Command/Ctrl+Enter sends `transform_submit` with the current input. Set `debounceMs` for automatic submission and `layout: "split"` for side-by-side panes. Cancel obsolete work when input changes.
- **Grid** takes 1–12 `columns` and `sections` of list items. Handle `search_change` as in a list. Items support `emoji`, six-digit hex `swatch`, a leading icon or `imageFileId` from the managed file picker. Beam generates thumbnails from static PNG, JPEG or WebP files up to 512 KiB and 2048 × 2048 pixels.
- **Calendar** takes a local `date` in YYYY-MM-DD format and `events` with list item fields, a date and an optional display time. Convert timestamps into the desired timezone before rendering. Handle `date_change.value` to update the selected date. With `calendarRead`, use `files:pick` and `calendar:read` to import a managed .ics file up to 2 MiB. The worker parses its contents. Beam does not request system calendar access.
- **Table** takes `columns` with IDs and labels, plus `rows` with list item fields and `cells` keyed by column ID. Cells accept strings or numbers. Supply up to 256 numbers per `trend`. Beam sorts the supplied rows locally and displays 50 per page by default. Set `pageSize` from 1 to 200. Grid, agenda and table rows support `selection_change` and item actions.

With `sortControl`, set `style: "sort"` on a toolbar combobox to show a compact sort button and a checked menu without a search field.

With `viewControls`, any view can place `action`, `combobox`, `tabs` and `segmented` controls in its `controls` array. Choices take an ID, accessible label, current string value and label/value options. Echo `control_change` events using `controlId` and `value`. In split transforms, two comboboxes in order appear above the input and result. You can put an action between them for an operation that uses both sides. Beam preserves its ID, payload, disabled state and confirmation. Your handler owns any changes to the two values. Other arrangements keep their declared toolbar order. A single combobox in Chat or Transform appears in the header.

With `viewStatus`, set `status.kind` to `loading`, `error`, `empty` or `progress` and include a message. Optional `progress` ranges from 0 to 1.

Forms support `time` and `datetime` with `timeFields`. Use local HTML input values. With `choiceFields`, use `checkbox` with string values `"true"` or `"false"`, `slider` with numeric bounds and a string value, or select styles `radio` and `combobox`.

For nested screens, keep `createNavigation(root)` in command state. Call `push(next)` when opening a screen and render `current`. Supply `navigationKey: navigation.key` and `canGoBack: navigation.canGoBack`. Beam remembers selection and scroll position by key. A nested screen receives `pop` when the user goes back. Call `navigation.pop()` to unwind one screen. At the root, a missing or false `canGoBack` returns control to the host. The same rule applies to embedded Settings views.

### HTTP and connections

For a fixed allowlist, declare `network` and 1–16 unique lowercase DNS names in `networkDomains`. Each domain requires approval in the installed plugin’s Settings. Only exact HTTPS hosts on port 443 are supported. Redirects are disabled.

For a user-configured service, declare `network` and set `networkEndpointPreference` to the key of a text preference. An empty default starts with no profile or network destination and requires the user to save a profile in Settings. Check the configured preferences before sending a request. A nonempty default must be a canonical HTTPS URL with a DNS name or HTTP with an explicit non-default port on `127.0.0.1`, `localhost` or `[::1]`. Omit credentials, query strings and fragments. Users may also enter HTTP or HTTPS URLs for other hosts in Settings. Use HTTPS for remote services because HTTP exposes request contents and tokens.

With `networkEndpointPreference`, the optional `networkProfiles` object customizes Settings. Its `label` and `apiKeyLabel` are display labels of 1–48 characters. Set `summaryPreference` to the key of a separate text preference to display its saved value under each profile name. Choose a non-sensitive field. Set `endpointSuffix` to a fixed path such as `/query` to accept a base URL in Settings. The suffix must end any nonempty default URL and contain at most 128 characters, with slash-prefixed segments of letters, digits, underscores or hyphens. Beam adds the suffix once and passes the full URL to the worker.

On hosts advertising `networkEndpoint`, Beam allows POST only to the active profile’s exact URL without a separate grant. Beam attaches a saved token automatically. Use `authenticated: true` only to require a token. OAuth is unavailable in endpoint mode. Each profile has its own plugin preferences, 1–90 second timeout, proxy policy and optional token. Loopback requests always bypass proxies. Workers receive declared preferences and an opaque `ctx.preferences["network.profileId"]` for separating local state. Handle `preferences_change` by cancelling pending requests and clearing provider-specific state. Chat views include a profile selector when more than one profile exists.

After the first render, check for `http` and call `ctx.http(url, options)`. It returns the numeric `status` and UTF-8 `body`. GET is the default. POST accepts a JSON string up to 1 MiB. Responses are limited to 4 MiB and 90 seconds. Handle non-success HTTP statuses explicitly.

Pass an AbortSignal as `signal` and receive incremental text through `onChunk`. Chunks can split lines or JSON records. For cancellable work, start the request in the event handler and return promptly. Awaiting it inside the handler queues subsequent events behind it. Catch failures, ignore stale results and call `ctx.rerender()` after updating the active state. The host cancels pending requests on worker teardown.

For static domains, users can save a bearer token in Settings. Set `authenticated: true` to have Beam send it to that domain. The worker has no credential lookup method. For OAuth, declare `oauth` with `domain`, `authorizeUrl`, `tokenUrl`, `clientId` and a string array of `scopes`. Both endpoints must use declared domains and have no query or fragment. The client must support authorization code with PKCE and a loopback redirect at `http://127.0.0.1:<dynamic-port>/callback`. Only the access token is saved. Disconnect and sign in again after expiry.


### Searchable libraries and workspace files

- Set `split: true` on a list. Handle `selection_change` by returning `preview: { itemId, detail }`. The host only shows a preview for the current item. Keep a full view or edit action available for narrow windows. Use `libraryFilter` for groups and pins and `matchesQuery` for local search.
- Forms can supply `editor: true` for ⌘S or Ctrl+S, a `notice`, and a `toolbar` of actions. Set `dirty` while there are unsaved edits to confirm before Back sends `pop`.
- Declare `"permissions": ["workspace:read", "workspace:write"]` and `"workspace": {"extensions":["txt","json"]}` in the manifest. Omit write permission for read-only tools. Declare 1–64 unique lowercase alphanumeric extensions without dots. Use `["*"]` for all file types only if needed. Beam displays the requested scope when choosing a folder. Changing the scope requires a new grant.
- Use `ctx.locale` for the interface language at mount. Keep translations in the plugin package.
- Opt in with `workspace.multiple: true` and check the `workspaceSwitching` capability. `ctx.workspace.choose()` requests one parent location. `hasLocation()` reports whether it is configured. `choices()` lists direct subdirectories by opaque ID, folder name, availability and active state. Use `create(name)` to create and activate a child directory, `activate(id)` to switch and `revealRoot(id)` to reveal it. Use `sidebar.titleActionId` to invoke a header action from the title.
- With `workspace.multiple`, Beam shows the parent path, picker and access controls. Set `workspace.locationLabel` to customize the heading. Use `settingsView` for the child list and its actions. Legacy grants keep their existing scope until the user approves a parent.
- Use `tab.resumeArgument` for a short recovery key passed to `newTabCommand` after switching. Keep bodies in `view.recovery`. Validate the recovery key against the active workspace before restoring. Dirty tabs require a staged recovery copy and resume argument. Clean documents reopen by ID.
- Use `await ctx.workspace.choose()` to request access. Beam keeps the folder for compatible updates and reinstalls with retained data. Settings can reconnect or disconnect the folder. `status()` returns a workspace token or null. `list()` and `search(query, refresh)` return relative paths, opaque IDs and a revision for every file. Use the listing revision for moves, renames and Trash, even when content decoding fails. Listen for `workspace_change` to refresh. The launcher’s search scope is independent.
- Use `readText(id)` or `readBytes(id)` to obtain a body or Uint8Array and a revision. Pass that revision to `writeText(id, revision, text)` or `writeBytes(id, revision, bytes)`. Content transfers are limited to 8 MiB. Larger files support listing and organization.
- Call `createFolder(workspace, parent, name)` or `createFile({workspace, folder, name, content})` with an existing relative directory. The root is the empty string. Use `move(id, revision, {workspace, folder})`, `rename(id, revision, name)`, `trash(id, revision)` and `reveal(id)` for file actions. Moving and renaming return a new ID. Reconcile open drafts using `agent_data_change.documents`.
- Use `workspaceNameError(input, label)` for an optional validation message before submitting a single file or folder name. Handle native errors, including name collisions. Forms can return `errors` keyed by field ID.
- Call `ctx.workspace.revealFolder(workspace, folder)` to locate a directory. Write access enables `renameFolder(workspace, folder, name)` and `trashFolder(workspace, folder)` for subfolders. Rename returns the new path or `null` on cancellation. Trash returns a boolean indicating whether the change completed. Beam confirms every trash operation and any rename affecting undeclared file types. Those files remain outside the grant. Symbolic links and special files prevent either change.
- On a folder change, `agent_data_change.folder` supplies `{ workspace, from, to }` with relative paths and `to: null` for removals. Apply the folder change to unsaved destinations and use `documents` to update saved IDs. Tool workers retain their separate Markdown-only review flow.
- With storage permission, use `ctx.workspace.flags.set(id, name, enabled)`, `get(id, name)` and `list(name)`. Flags follow Beam-managed moves. Reviewed storage changes can use `workspaceFlagKey(id, name)` and the string `"1"` or null.
- Structured Markdown uses `ctx.workspace.markdown.read(id)`, `create(input, header)`, `update(id, revision, input)` and `open(id)`. The index searches Markdown bodies and YAML tags up to 256 KiB. Other file types support filename search. The editor owns recovery state and conflict handling.

### List controls and form outputs

- With `listControls`, supply `ListView.controls` in display order. Use `{ kind: "filter", filter }` for a searchable `ListFilter` or `{ kind: "action", action, disabled? }` for a button. Give filters unique IDs and set their values to the selected option. Selections dispatch `filter_change` and buttons dispatch `action`. A list item can expose a `trailingAction` next to its text. Set `trailingAction.showOnHover` to reveal that button on hover, selection or focus. It remains visible on devices without hover.
- With `trackSelection`, set `trackSelection: true` on a list to receive `selection_change` without displaying a split preview.
- With `formOutputs`, supply `FormView.outputs` as rows with `label`, `value`, optional `highlighted` and optional `action`. Each action renders its icon or label and dispatches the usual action event.

### Item context menus

Beam uses the row’s primary, additional, open and trailing actions on lists, calendars, grids and tables. Give each action a unique ID. Groups, keyboard shortcuts, destructive styling and confirmation apply to the menu too. View-wide actions remain in Actions. Right-clicking a selected group offers its batch actions.

### Color fields

A form can include `{ kind: "color", id: "accent", label: "Accent", value: "#336699" }`. Supply six hexadecimal digits prefixed with `#`. Beam renders a swatch, channel-colored sliders and editable RGB numbers. Changes arrive through `form_change` as six-digit hex colors.

## Declaring agent tools

Beam adds **Beam AI** and **⌘J / Ctrl+J** to plugin views that declare tools, including detached editors. The host owns the side chat, model connection, approvals and history. All tabs in one editor window share a single conversation. Picker views are excluded. No extra command or keyboard handler is needed.

The chat composer lists enabled plugins from the provider directory and discovers actions through `tools/list` on demand. Give each tool an optional `title` for the inline mention and `aliases` for additional search terms. The SDK emits the title and `_meta["beam.x21labs.com/aliases"]`. Beam falls back to the tool name and keeps the original MCP identifier for execution. Tool discovery does not execute actions.

For saved item mentions, pass an optional asynchronous `mentionItems({ query, ids }, ctx)` to `definePlugin` alongside `tools`. Search saved data across filters and return up to 40 matches as `{ id, title, detail? }`. Use the same string IDs your tools return as `id` and accept as the `id` argument. Beam converts them to temporary references for the model. When `ids` is supplied, return those records by ID regardless of query or ranking so Beam can verify the selection. Omit missing items. This local lookup has read-only access. Keep secrets, drafts and document bodies out of suggestions.

For paged references, add `mentionBrowser: { folders, page(request, ctx) }` alongside `mentionItems`. The host requests `recent`, `items`, `folders`, `children` or `search` through `request.view`. Use `query`, optional `parentId`, optional `cursor` and `limit` (1–7) to return `{ items, nextCursor? }`. Omit the cursor at the end. The SDK’s `mentionPage(items, request)` helper slices an ordered collection. Older hosts continue calling `mentionItems`.

Set `folders: true` for hierarchical data. Return folders as `{ id, kind: "folder", title, detail? }` with a workspace-bound ID, relative path title and optional count. Rank exact path matches first. For a children request resolve the parent ID against the current source. Support folder IDs in `mentionItems` verification and in a search tool’s `id` argument. Restrict folder searches to descendants, including returned metadata. Reject stale folders and return individual item IDs for later reads. A folder mention grants no additional access.

After a successful tool write or undo, Beam sends an optional `{ type: "agent_data_change" }` event to open views of the affected plugin. Each successful write triggers a refresh immediately. For notes, the optional `documents` map links previous document IDs to their current IDs, or `null` after removal. A folder operation can affect several IDs. In `onEvent`, reload the saved data from your own storage, preserve search and selection where possible, and check for conflicts before replacing a draft. Treat the latest saved fields as the new baseline. Keep locally edited fields, clear dirty state when values match and flag a conflict if both sides changed the same field differently. Handle repeat refreshes idempotently. The event has no model or conversation data.

Set `"tools": true` in the manifest and pass a map of tools to `definePlugin`. Keep the existing command entry points so the plugin works when tools are off. Tool names must be unique in the plugin. The combined plugin ID, two underscores and tool name must fit in 64 lowercase letters, digits, underscores or hyphens.

```ts
import { defineTool } from "@x21labs/beam-plugin-sdk";

export const tools = {
  lookup: defineTool({
    title: "Find record",
    aliases: ["lookup", "search records"],
    description: "Find a record by ID and return a title.",
    properties: { id: { type: "string" } },
    required: ["id"],
    access: "search",
    async execute({ id }, ctx) {
      const title = await ctx.get("title-" + String(id));
      return { data: { id, title } };
    },
  }),
};
```

The worker starts in a separate instance for tool calls. Avoid module-level side effects. Beam uses an internal MessagePort for MCP discovery and calls. Supported fields are strings, booleans and string arrays. Declare `search` for limited metadata, `private` for contents, `write` for edits and `destructive` for removals. Never return private text as search metadata.

Read only the data needed for each call through `ctx.get` or scoped `ctx.workspace(request)`. Accessing workspace files from a tool requires a Markdown-only grant. Workspace operations cover Markdown searches, document reads and reviewed Markdown or folder changes. Command-only binary operations are unavailable to tool workers. For a storage edit, return `{ data, change: { label, detail, effect: { kind: "storage", key, before, after } } }`. Use the exact value read from storage for `before` and a string or null for `after`. Show every affected item in the review. Include `changeType` and `affectedIds` to reveal created rows and highlight changes. Single-record storage deletions with `changeType: "delete"` and one affected ID can share a deletion checklist for the same tool and storage key. The host handles approval and rejects stale edits. Keep tool descriptions and input schemas free of user data because they are sent during model requests.

### Presenting a proposed change

Use `toolReview` to add a local, read-only preview to a write or destructive tool result. It returns both `review` and a plain-text `detail`. Keep `label` short for the activity history. Supply human-readable names and dates, leaving internal IDs, storage snapshots and revisions in the effect.

```ts
import { reviewField, toolReview } from "@x21labs/beam-plugin-sdk";

const preview = toolReview({
  action: "Update record",
  title: "Project plan",
  summary: ["Workspace"],
  sections: [
    { kind: "fields", fields: [reviewField("Status", "Ready", "Draft", "green")] },
    { kind: "tags", title: "Labels", values: ["Design"], previous: ["Draft"] },
  ],
});
return { data: {}, change: { label: "Update record · Project plan", ...preview, effect } };
```

- Use `summary` for brief context. Put consequences in `warnings` so they remain visible when collapsed.
- Use `fields` for labeled values, `text` for long content, `tags` for chips and `list` for affected items. A list item can include a read-only `checked` state. All strings render as plain text.
- Pass the proposed value first and the saved value as `previous` for edits. The helper drops unchanged fields, text and tags. Use an empty string or array to show a removal. Beam compares changed lines, words and tags locally. Use one `text` section with `previous` to compare a multi-line checklist.
- Return one proposal per independently selectable operation. Keep related effects that must happen together in one proposal. Beam controls selection, confirmation and execution. Missing or invalid review metadata falls back to `detail`.

### Sensitive inline commands

Check for `maskedFields`, `sensitiveSession` and `temporaryClipboard` in `ctx.capabilities` before collecting secrets. If a required capability is missing, stop before collecting secrets.

Set `sensitiveSession: true` on every view. Users can keep the plugin on screen while switching apps. Five minutes of inactivity discards the worker and unsaved inputs. By default, hiding the launcher does the same. The command restarts without its initial argument on idle lock or a return within 10 seconds. After 10 seconds hidden, Beam returns to main search. Clipboard writes through `ctx.copyText` still require the clipboard permission. Beam attempts to clear them after 30 seconds if the clipboard is unchanged. Clipboard managers may keep copies.

In a detail record or split preview, set `selectable: true` on a metadata value to allow partial text selection. Sensitive records disable selection by default. Copying a selection uses the temporary clipboard and requires clipboard permission. Keep credentials and masked values unselectable. Older hosts ignore this option, so keep a field action for copying the whole value.

For commands with a detachable presentation, check for the `privateSession` capability before setting the view property of the same name. Omit `tab` and `recovery`. Beam can move the live session to a single window and focus it on repeated opens.

- Use `"locked"` on entry screens that support a separate window. Typed credentials are discarded on transfer or hide.
- Use `"open"` to allow a 60-second in-memory return after leaving. Use `"draft"` only for grouped item editors. On `session.suspend` actions, clear reveals and timers. Drafts can read `payload.maskedValues` and `payload.dirty` to retain edits in worker memory. Conceal protected content in the next render.
- Handle `session.resume` by checking stored data and returning a locked view on any mismatch or read failure. Omit the property on recovery and destructive prompts. Manual lock should discard unlocked state immediately.

Use `{ kind: "text", masked: true, id: "secret", label: "Secret", value: "" }` without suggestions. The input keeps edits locally until submission or private draft suspension. Read `event.maskedValues?.secret` on `form_submit`. Change the navigation key to reset the input. Masking does not encrypt storage.

### Reviewed transfers

SDK v1 plugins with storage and tools can declare an optional transfer capability. Use the same versioned format slug on both ends. The key identifies one plugin-owned storage record.

```json
"transfer": {
  "format": "example-record-v1",
  "direction": "source",
  "key": "records:v1",
  "description": "Export open records."
}
```

Register a `TransferHandler` as `transfer` alongside `tools` in `definePlugin`. It receives a request and an immutable serialized snapshot. See the [SDK contracts](../packages/plugin-sdk/src/tools.ts).

- A source answers `scan` with unique IDs, string fields, optional warnings and a next cursor until complete. Mark ineligible rows disabled. Keep private content in `privateValues` so the reviewer can withhold it from destination previews. On `remove`, return a serialized replacement and exactly the selected IDs.
- A destination declares `"direction": "destination"`. For `preview`, return the same IDs in order, proposed values, warnings and editable fields, with the display title first. Reject duplicates and invalid edits. For `create`, validate selected values and return one new ID per row and the serialized replacement, including reminders.
- Keep all phases free of side effects. The host rechecks both snapshots and applies approved effects atomically. Ordinary search tools can expose a string `cursor` and return `nextCursor` for bounded pages.
