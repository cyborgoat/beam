# Beam plugin SDK

Build TypeScript plugins for the [Beam launcher](https://beam.x21labs.com). Start a new project with Node.js 24 or later and pnpm 12.28.0.

```sh
pnpm create @x21labs/beam-plugin my-plugin
cd my-plugin
pnpm install --frozen-lockfile
pnpm build
```

The shorter `pnpm create beam-plugin my-plugin` command also works. In Beam, choose **Settings → Plugins → Install from File…** and select `my-plugin.beam-plugin`. Open the launcher and type `my-plugin Ada`.

The starter includes the SDK. To add it to an existing TypeScript project, run the following command.

```sh
pnpm add -D --save-exact @x21labs/beam-plugin-sdk
```

Import `definePlugin`, `defineCommand` and view types from `@x21labs/beam-plugin-sdk`. Build tools can import `validateManifest` and `packageFiles` from `@x21labs/beam-plugin-sdk/manifest`. Bundle the worker and its SDK into an IIFE at `dist/index.js`.

Use [registered commands](https://github.com/x21labs/beam/blob/main/docs/plugin-developer-guide.md#register-saved-commands) and `storage` for saved entries with aliases, arguments and Favorites. Request `search:live` only to compute results as the user types.

For launcher forms, set `dirty` and `confirmLeave: {}` to offer Save, Discard and Cancel before leaving. Validate the normal `form_submit` event and change screens only after a successful save.

Use `defineWidget` to offer [desktop cards](https://github.com/x21labs/beam/blob/main/docs/plugin-developer-guide.md#desktop-widgets) backed by one plugin storage record. Register the card at module scope alongside your commands.

For AI tools that propose changes, use `toolReview` and `reviewField` to provide a structured local preview and a readable text fallback. See [Presenting a proposed change](https://github.com/x21labs/beam/blob/main/docs/plugin-developer-guide.md#presenting-a-proposed-change).

Omit `canGoBack` on root views. Beam handles Escape and Back at the root. For nested views, return `canGoBack: navigation.canGoBack` and `navigationKey: navigation.key` from a `createNavigation(root)` stack. Handle `pop` by unwinding one screen.

The SDK manages the protocol version 1 handshake and event acknowledgements. Use `render` to return a view. Use `init` and `onEvent` for host operations.

Beam supports Chat, Transform, Grid, Calendar and Table views, shared controls, navigation and cancellable HTTP. Keep manifest `apiVersion` at `1`. Check the [capabilities and connection requirements](https://github.com/x21labs/beam/blob/main/docs/plugin-developer-guide.md#workspace-views-and-controls) before using these features.

Try the [three-view walkthrough](https://github.com/x21labs/beam-plugins/tree/main/examples/views) to explore List, Form and Detail in one installable plugin. The [examples index](https://github.com/x21labs/beam-plugins/tree/main/examples) covers persistence, confirmations, rich text and error handling. See [beam-plugins](https://github.com/x21labs/beam-plugins) for screenshots and catalog submission instructions.

Set [`primaryCommand`](https://github.com/x21labs/beam/blob/main/docs/plugin-developer-guide.md#choose-the-main-command) to the command ID that opens on an exact plugin name. Single-command plugins get this behavior automatically. Add optional `alternateNames` for other exact names. All commands remain searchable by title.

Use [grouped aliases](https://github.com/x21labs/beam/blob/main/docs/plugin-developer-guide.md#grouped-aliases) to give a plugin a search prefix. Set `aliasGroup.alias`, declare single-word shortcuts in `aliasGroup.subcommands` and omit individual command aliases. Map command IDs to multiword shortcuts in the optional top-level `subcommandPaths`. Leave shared parent paths unassigned. When multiple commands match, Beam waits for a selection or more typing. A complete shortcut passes the remaining text to its handler as `ctx.argument` if the command accepts arguments.

Command aliases, group prefixes and search item aliases share one case-insensitive namespace. A disabled plugin keeps its saved alias and releases the name for reuse. If the name is taken, edit either alias before enabling it again.

For [Beam AI references](https://github.com/x21labs/beam/blob/main/docs/plugin-developer-guide.md#declaring-agent-tools), pair `mentionItems` with the optional `mentionBrowser` for paged results and folder navigation. Keep the ID lookup available so the composer can verify saved references before sending.

Use `keybinding` with the SDK’s `shortcuts` constants for keyboard actions. The `shortcut` array displays hints only. Enter runs the primary action.

An unmasked text field can set `insertText: { label, value }` to offer a button that inserts a literal string at the caret or replaces selected text. The worker receives the usual `form_change` event.

Use `settingsRowMenu: true` on a list for per-row ellipsis menus in embedded Settings. Workers that read registered commands with `ctx.searchItems.list()` should refresh their saved records on `preferences_change`, even when preference values match. Preserve any unsaved edits.

The package version identifies the Beam release that shipped the SDK. The plugin manifest's `apiVersion` identifies the worker protocol. See the [plugin developer guide](https://github.com/x21labs/beam/blob/main/docs/plugin-developer-guide.md) for permissions, views and packaging.

Set `workspace.multiple` to opt into [workspace switching](https://github.com/x21labs/beam/blob/main/docs/plugin-developer-guide.md#searchable-libraries-and-workspace-files). Beam manages one approved parent location. Check `ctx.workspace.hasLocation()`, use `choices()` to discover its direct subfolders and call `activate(id)` or `create(name)` to switch. Keep labels and commands in the plugin. Store recovery keys in `tab.resumeArgument`.

Workspace-backed Markdown document forms can use [local images](https://github.com/x21labs/beam/blob/main/docs/plugin-developer-guide.md#local-markdown-images). Opt in with `markdownImages: { workspace, folder }`. Beam provides Rich text and Source, renders Mermaid diagrams inline and saves pasted images beside the document by default. Set `assetFolder` to opt into a shared image directory. Use `rebaseMarkdownImages(body, fromFolder, toFolder)` when moving a document.

## Calendar and capture capabilities

`CalendarView.headerActions` displays compact controls beside the filter. Widget renderers can use `context.month` to return a month grid with command links and colored dots. When `context.rowLeading` is true, give a list row a short `leading.label` and an optional `leading.color` in #RRGGBB format. On earlier hosts, include the label in `detail` instead. A `Reminder` can include a repeat rule with an optional inclusive end and excluded dates.

Declare `screen:capture` and a `capture` mode on an argument-free command to start a host-owned screenshot or recording from the launcher. Use `captureSettings.actions` to select the actions on the bar. Bind your own preference keys and option labels to native capture defaults with `captureSettings`. Screen data stays outside the worker.

## Workspaces and sidebars

Return a `Sidebar` in a command view for virtual lists, trees, search and context actions. Handle `SidebarEvent` in the worker. Set `previewTab: true` with a `documentId` on a leaf to offer temporary tabs in a detached editor. Access local files separately through `ctx.workspace` with an explicit folder grant and declared extensions. See the [developer guide](https://github.com/x21labs/beam/blob/main/docs/plugin-developer-guide.md#plugin-sidebars).

Set `sidebar.workspaceFiles` to `{ workspace, sectionId, acceptDrops: true }` and provide `workspaceFolder` on folder rows for host-rendered attachments, external file drops and internal attachment moves. Beam copies external files up to 8 MiB each. Moves and copies both refuse collisions. Files outside the manifest’s extensions stay private to the host.

With `workspace:write`, set `workspaceFiles.trashAttachments` to offer confirmed removal of attachments. Set `workspaceFiles.renameAttachments` to enable renaming and `workspaceFiles.moveFolders` for folder moves. Use `copyRelativePath` when row titles are filenames. For private image tabs, set `imageTabArgument` to a fixed new-tab argument that opens a clean detail view with the same workspace and sidebar. For prompted row actions, use `rename: "file"` or `rename: "folder"` with the full current name in `promptValue`. Set `workspaceRevision` on the file action for a workspace document row to let Beam apply user edits to the full filename, including its extension. For plugin rows, check for the `sidebarConfirmation` capability and set `SidebarAction.confirmation`. Check `event.confirmed` and the supplied `event.value` before acting.

For an unsaved tab, supply `tab.sidebarDraft` with a section, optional parent row, relative folder and proposed filename. Beam shows the tab in that tree until you return a saved `documentId` or close the tab. Use `tab.newTabArgument` to pass the current location to the next tab.

Use `workspaceNameError(value)` to check a single name and throw an error from a prompted sidebar action to keep its input open. Workspace commands can reveal, rename and trash subfolders with `revealFolder`, `renameFolder` and `trashFolder`. Beam confirms folder removal and mixed folder changes.
