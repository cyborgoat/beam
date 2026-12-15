# Architecture

Beam runs in a single Tauri desktop application. Rust owns the native window, filesystem access, search, and persistence. React renders in the system WebView and owns presentation state, including the query, active view, highlighted result ID, and action menu.

```mermaid
flowchart LR
    OS["Native shortcut, tray, and folder picker"] --> Host["Tauri host"]
    UI["React launcher"] <-->|"Typed commands and events"| Host
    Host --> Index["Rust index and ranking"]
    FS["Configured folders"] --> Watch["Filesystem watcher"]
    Watch --> Index
    Index <--> SQLite["Local SQLite database"]
```

## Native host

[The Tauri host](../src-tauri/src/lib.rs) creates a hidden, prewarmed transparent launcher and a reusable, resizable Settings window (`840×640`, minimum `740×540`). On a normal launch the host shows the launcher once the UI signals ready (with a short main-thread fallback), unless the process was started with `--background` or `--hidden`. The shortcut, **Open Beam** menu item, single-instance re-open, and macOS Dock/Finder reopen also show the launcher on the display containing the mouse cursor and emit `launcher://summoned`. On macOS, the launcher window is promoted to a non-activating `NSPanel` (`CanJoinAllSpaces | FullScreenAuxiliary`, `NSStatusWindowLevel`) so it can appear over any Space or full-screen app without stealing activation or switching Spaces. React measures its visible content so the host resizes the window in a single step while keeping the search bar in place. Closing or losing focus hides the launcher until the user summons it again. Settings stays open when focus moves away and owns the native folder picker. Opening Settings switches macOS from accessory to a regular activation policy (Dock icon) and clears Windows `skipTaskbar` so Settings appears on the taskbar; closing Settings restores tray-only presence.

macOS uses an accessory app with a pure-alpha template menu bar glyph (`trayTemplate@2x.png`) and discovers app bundles in `/Applications`, `/System/Applications`, `/System/Library/CoreServices/Applications`, and `~/Applications`. On bare `tauri dev` / cargo binaries, opening Settings also assigns Beam’s PNG via `setApplicationIconImage` so the Dock shows the app logo instead of a generic executable glyph. Windows discovers shortcuts and executables in the Start Menu (`%ProgramData%` and `%APPDATA%`) and uses the system tray. On both platforms, the tray menu starts with **Open Beam**. **Check for Updates…** in the tray menu and the update buttons under **Settings → General → Help** and **Settings → About** check GitHub Releases for a newer version. Live index counts appear in Settings. The Tauri opener delegates Open and Reveal to the operating system. Rust checks the path against the current index and scope before executing an action.

The [preferences module](../src-tauri/src/preferences.rs) (internal name; UI says Settings) tracks the saved shortcut and the active OS registration. At startup Beam tries the saved shortcut, then Alt/Option+Space and its Shift variant. An unavailable saved shortcut stays visible in Settings alongside the active fallback. A conflicting edit leaves the current registration in place. Appearance changes apply to both windows and propagate through `beam://preferences-changed`. **Open at login** uses `tauri-plugin-autostart` (macOS Launch Agent, Windows `HKCU\…\Run`) and registers with `--background` so login starts stay tray-only; the toggle reads and writes OS registration rather than SQLite.

## Search and indexing

- Startup seeds existing default user folders (`Desktop`, `Documents`, `Downloads`) once on first launch via Tauri's cross-platform path resolver, hydrates a cached index in the background, and then scans app locations and watched roots. File indexing follows ignore rules, limits each root to five levels, and skips symlink traversal. The Files scope includes folders.
- The [Rust index](../src-tauri/src/index.rs) pre-classifies each entry into a `FileCategory` and lowercase extension during `prepare()`, then gives queries a shared snapshot so scanning and database writes can run alongside search. `SearchFilters` (preset categories, normalized custom extensions, and `search_all_files`) filter results instantaneously at search time without re-scanning disk. Exact names, prefixes, and substrings outrank fuzzy name and path matches. Nucleo scores within each match tier, and recent opens break score ties. Empty queries use recency and then prioritize apps. Rust returns up to 50 results.
- React issues a monotonic query ID, keeps prior results visible while the next query is in flight to avoid dropdown height flicker, and accepts the response for the active request. Paths identify indexed items and namespaced IDs identify commands. The highlight survives a refresh that reorders results.
- The [watcher](../src-tauri/src/watch.rs) batches filesystem events over 250 milliseconds. The indexer reconciles affected paths with the filesystem, commits the changes to SQLite, then publishes the next snapshot and emits `launcher://index-updated`. Indexing falls back to a full scan when changes are too broad to reconcile safely. If the native watcher cannot start, the polling fallback checks every two seconds.
- Result artwork is fetched lazily through the [local icon protocol](../src-tauri/src/icons/mod.rs), which validates each path against the index and current scope. macOS resolves a file’s opener through NSWorkspace. Windows uses Shell associations and resolves Start Menu shortcuts to their target or packaged app identity. Only rendered artwork is cached in memory. Summoning Beam refreshes file association lookups.

## Persistence and IPC

`beam.sqlite` lives in Tauri's application data directory. Its WAL-mode database stores configured roots, cached item names and paths, the 100 most recent opens, saved appearance and launcher shortcut, search filter toggles, custom extensions, the one-time `defaults_seeded` flag, and `tutorial_completed` (both migrated idempotently on open). Existing installs that already have `defaults_seeded` skip the first-run tour when `tutorial_completed` is added. File search uses names and paths. Indexed items carry a name, path, and category.

[Tauri Specta bindings](../src/bindings.ts) expose search, index status (including live app/file counts, active filters, and OS application roots), preferences (including `complete_tutorial` / `restart_tutorial` / `set_open_at_login`), search filter updates (`set_search_filters`), default scope reset (`reset_search_scope`), folder selection and removal, a full refresh, result actions, plugin settings and command execution (including web search), and window sizing and hiding. React calls `launcher_ready` after the first paint so the host can open the search bar on launch; it also listens for summon and index updates to restore focus or request fresh results. Change command types in Rust and regenerate the bindings using the [project README](../README.md#development).

For future scope and timing targets, see the [original design spec](../DESIGN_SPEC.md).

## Built-in plugins

The [registry](../src-tauri/src/plugins/registry.rs) owns in-process Rust modules (Calculator, Quicklinks, Settings) plus **dynamic plugins** discovered from disk. Search responses separate indexed items, commands and plugin results. The launcher and General settings share one ordering function. SQLite stores stable group IDs in the search_group_order preference. An empty list restores defaults. Unknown plugin positions survive removal, and new plugin groups follow the last saved plugin or Beam Commands. Instant answers and explicit aliases stay first and web search stays last. The index ranks applications ahead of folders and files for nonempty queries, then applies relevance within each category. Indexed items keep their existing native validation. The registry rechecks scope, enablement, command identity, version, and action before dispatch. Configuration changes commit to SQLite and replace the in-memory snapshot before `beam://plugins-changed` refreshes the launcher.

To add a built-in command, implement `Plugin` and register the module in `Registry::new`. Keep root search local and bounded. Future connected services should start asynchronous requests only inside explicitly opened commands or scoped views.

### Hot-swappable plugins

Bundled plugins are optional resources. Beam ships without a default bundled plugin. Plugin code communicates with the launcher through the versioned SDK contract.

Dynamic plugins live under `resources/plugins` (optional bundled) and `<app_data_dir>/plugins` (user installs / overrides). The loader in [`plugins/dynamic/mod.rs`](../src-tauri/src/plugins/dynamic/mod.rs) validates `manifest.json`, stages command metadata for root search (no JS during search), and returns `Outcome::OpenView` so the React launcher mounts a Blob Worker via [`src/plugins/runtime.ts`](../src/plugins/runtime.ts). The worker posts a declarative JSON UI tree; [`PluginView`](../src/plugins/PluginView.tsx) renders List / Form / Detail with Beam’s native chrome. Host RPCs (`plugin_storage_*`, `plugin_pick_files`, …) are permission-checked and scoped by `plugin_id`. Plugin KV and managed files persist in `plugin_kv` / `plugin_files`. The watcher batches filesystem events and reuses unchanged manifests when it can identify the affected directories. Changes to settings reuse the discovered plugins. Notifications carry the affected plugin ID, change kind and revision. The launcher compares the active bundle's code, permissions, and preferences on registry notifications. Preference changes are delivered to the existing worker. Replacing a worker disables its controls and waits for outstanding storage writes before mounting the successor. The plugin shell handles action shortcuts and confirmations, while separate renderers present list, form, and detail views.

The [lifecycle module](../src-tauri/src/plugins/dynamic/lifecycle.rs) stages packages, checks catalog identity, version and permissions, then swaps directories under the database lock. SQLite records provenance in `plugin_installs`. A `plugin_operations` journal tracks backups through activation and purge. Alias conflicts abort activation. Startup restores incomplete swaps and cleans up committed backups before discovery.

The [SDK protocol](../packages/plugin-sdk/src/protocol.ts) defines RPC arguments, results, permission requirements and runtime checks for worker messages and nested views. Rust checks the plugin ID, enabled state, bundle revision and permission for storage, file and URL calls. The bundle revision detects stale requests and is not a credential.

During development the local website sends the plugin ID to the Vite server on port 1420. Only POST requests from localhost or 127.0.0.1 on port 3000 can trigger this path. The launcher forwards the request to the debug host, which uses the fixed local catalog for this install and asks for native confirmation. This leaves the saved registry selection intact.

Catalog plugins are published on the website CDN (`https://beam.x21labs.com/plugins/catalog.json`) as versioned `.beam-plugin` ZIP archives. All builds use that catalog by default. Debug builds also accept an explicit local registry URL. The host computes Install, Update or no action locally. It checks semantic version precedence before download and again at activation for both registry and website requests. Manual file installs bypass version gating. SQLite stores the optional HTTPS catalog URL in `plugin_registry`. The host resolves relative package and preview URLs against the catalog and enforces its origin. Uninstall records persist in `uninstalled_plugins` even when deleting saved data. Reinstall and Restore Bundled clear the record. Website Install links use `beam://plugin/install?id=<id>` (deep link) to download and install from the selected registry. See the [Plugin developer guide](plugin-developer-guide.md).

### Plugin configuration

Optional modules supply an icon, description, grouped fields and configurable commands through the Rust `Plugin` trait (built-ins) or plugin manifest preferences (dynamic). The Installed list, plugin sidebar entries, Settings search matches and standard controls are generated from this metadata. The Calculator preview and Quicklinks manager add custom sections. Plugin controls use shadcn's Base UI composition with Beam's theme. Settings refreshes and mutations share a queue. Dynamic plugins show source and version, declared permissions, and Install, Update, or Uninstall actions. Loader diagnostics are available under Installed even for a plugin that failed to load. Core launcher commands resolve to a typed Settings section, including About and installed plugin pages. About reads the running package version and exposes only fixed website, repository and license destinations. Use `PreferencesSection::BrowsePlugins` or `PreferencesSection::Plugin(id)` for direct navigation.

SQLite stores overrides in `plugin_preferences` and `command_preferences`. Commands inherit availability from their plugin. The `quicklink_details` table preserves icons and prompts separately from command overrides, and saved Quicklinks have their own enablement. Existing links use defaults until edited. Writes validate controls, check alias uniqueness against all commands, and commit before publishing the new registry snapshot. Exact first-token aliases take priority over fuzzy matches. The preview uses the same local evaluator and display formatter as launcher results.

### Quicklink images and rich views

Quicklink saves accept built-in names, an existing opaque `custom:` reference, or a transient `upload:` Base64 payload. Rust validates the image and stores a padded PNG in `quicklink_icons` in the same transaction as the link. Duplicates share references. Unreferenced images are deleted on settings writes. Settings and launcher results request PNGs through the `beam-icon` protocol. Plugin workers only select built-in glyphs.

The launcher loads Settings and rich detail rendering on demand. The host advertises optional v1 capabilities at mount. Workers still send declarative views and the host owns Markdown rendering, link permissions and code copying.

### Future plugin capabilities

- Forum clients need opt-in host requests with domain restrictions, credential isolation, cancellation and pagination. Start requests only after opening a command.
- Readers can add managed document access and incremental loading for large files. Use a navigation stack to preserve selection and scroll position across views.
- Editors need host-managed buffers, undo and redo, unsaved-change warnings, conflict detection and an explicit user-approved save operation. Current managed attachments do not grant arbitrary filesystem access.

### Local Markdown libraries

The native notes host stores a folder grant per plugin and checks the active session and permission on requests. Disconnecting, uninstalling or replacing a plugin from a different source revokes access. A local file reinstall also requires reconnecting. All and Files searches include up to eight results per opted-in Markdown provider from the connected folder when enabled. The host ranks title matches first, removes duplicate indexed paths and rechecks the grant and query when a result opens. Ordinary file indexing remains independent of the plugin.

The Markdown host scans recursively without following symlinks. It caches lowercase text in memory and uses file metadata to reuse unchanged entries. The worker receives relative paths and opaque IDs. File reads and writes validate paths against the grant. Saves check a SHA-256 content revision and replace the file using a temporary file in the same directory. Creation refuses name collisions. External file watchers signal the launcher to refresh.
