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

macOS uses an accessory app with a pure-alpha template menu bar glyph (`trayTemplate@2x.png`) and discovers app bundles in `/Applications`, `/System/Applications`, `/System/Library/CoreServices/Applications`, and `~/Applications`. On bare `tauri dev` / cargo binaries, opening Settings also assigns Beam’s PNG via `setApplicationIconImage` so the Dock shows the app logo instead of a generic executable glyph. Windows discovers shortcuts and executables in the Start Menu (`%ProgramData%` and `%APPDATA%`) and uses the system tray. On both platforms, the tray menu starts with **Open Beam**. **Check for Updates…** in the tray menu and **Settings → General → Help → Updates** checks GitHub Releases for a newer version. Live index counts appear in Settings. The Tauri opener delegates Open and Reveal to the operating system. Rust checks the path against the current index and scope before executing an action.

The [preferences module](../src-tauri/src/preferences.rs) (internal name; UI says Settings) tracks the saved shortcut and the active OS registration. At startup Beam tries the saved shortcut, then Alt/Option+Space and its Shift variant. An unavailable saved shortcut stays visible in Settings alongside the active fallback. A conflicting edit leaves the current registration in place. Appearance changes apply to both windows and propagate through `beam://preferences-changed`. **Open at login** uses `tauri-plugin-autostart` (macOS Launch Agent, Windows `HKCU\…\Run`) and registers with `--background` so login starts stay tray-only; the toggle reads and writes OS registration rather than SQLite.

## Search and indexing

- Startup seeds existing default user folders (`Desktop`, `Documents`, `Downloads`) once on first launch via Tauri's cross-platform path resolver, hydrates a cached index in the background, and then scans app locations and watched roots. File indexing follows ignore rules, limits each root to five levels, and skips symlink traversal. The Files scope includes folders.
- The [Rust index](../src-tauri/src/index.rs) pre-classifies each entry into a `FileCategory` and lowercase extension during `prepare()`, then gives queries a shared snapshot so scanning and database writes can run alongside search. `SearchFilters` (preset categories, normalized custom extensions, and `search_all_files`) filter results instantaneously at search time without re-scanning disk. Exact names, prefixes, and substrings outrank fuzzy name and path matches. Nucleo scores within each match tier, and recent opens break score ties. Empty queries use recency and then prioritize apps. Rust returns up to 50 results.
- React issues a monotonic query ID, keeps prior results visible while the next query is in flight to avoid dropdown height flicker, and accepts the response for the active request. Paths identify indexed items and namespaced IDs identify commands. The highlight survives a refresh that reorders results.
- The [watcher](../src-tauri/src/watch.rs) batches filesystem events over 250 milliseconds. The indexer reconciles affected paths with the filesystem, commits the changes to SQLite, then publishes the next snapshot and emits `launcher://index-updated`. Indexing falls back to a full scan when changes are too broad to reconcile safely. If the native watcher cannot start, the polling fallback checks every two seconds.
- Result artwork is fetched lazily through the [local icon protocol](../src-tauri/src/icons/mod.rs), which validates each path against the index and current scope. macOS resolves a file’s opener through NSWorkspace. Windows uses Shell associations and resolves Start Menu shortcuts to their target or packaged app identity. Only rendered artwork is cached in memory. Summoning Beam refreshes file association lookups.

## Persistence and IPC

`beam.sqlite` lives in Tauri's application data directory. Its WAL-mode database stores configured roots, cached item names and paths, the 100 most recent opens, saved appearance and launcher shortcut, search filter toggles, custom extensions, the one-time `defaults_seeded` flag, and `tutorial_completed` (both migrated idempotently on open). Existing installs that already have `defaults_seeded` skip the first-run tour when `tutorial_completed` is added. File search uses names and paths. Indexed items carry a name, path, and category.

[Tauri Specta bindings](../src/bindings.ts) expose search, index status (including live app/file counts, active filters, and OS application roots), preferences (including `complete_tutorial` / `restart_tutorial` / `set_open_at_login`), search filter updates (`set_search_filters`), default scope reset (`reset_search_scope`), folder selection and removal, a full refresh, result actions, extension settings and command execution (including web search), and window sizing and hiding. React calls `launcher_ready` after the first paint so the host can open the search bar on launch; it also listens for summon and index updates to restore focus or request fresh results. Change command types in Rust and regenerate the bindings using the [project README](../README.md#development).

For future scope and timing targets, see the [original design spec](../DESIGN_SPEC.md).

## Built-in extensions

The [registry](../src-tauri/src/extensions/mod.rs) owns in-process Rust modules (Calculator, Quicklinks, Settings) plus **dynamic plugins** discovered from disk. Each search response pairs indexed results with local command rows. React puts command rows ahead of indexed items, prioritizes instant answers and explicit aliases within commands, and pins the web fallback. The index ranks applications ahead of folders and files for nonempty queries, then applies relevance within each category. Indexed items keep their existing native validation. The registry rechecks scope, enablement, command identity, version, and action before dispatch. Configuration changes commit to SQLite and replace the in-memory snapshot before `beam://extensions-changed` refreshes the launcher.

To add a built-in command, implement `Extension` and register the module in `Registry::new`. Keep root search local and bounded. Future connected services should start asynchronous requests only inside explicitly opened commands or scoped views.

### Hot-swappable plugins

Bundled plugins are optional resources. Beam can build without a bundled plugin, and plugin code communicates with the launcher through the versioned SDK contract.

Dynamic plugins live under `resources/extensions` (bundled) and `<app_data_dir>/extensions` (user installs / overrides). The loader in [`extensions/plugins.rs`](../src-tauri/src/extensions/plugins.rs) validates `manifest.json`, stages command metadata for root search (no JS during search), and returns `Outcome::OpenView` so the React launcher mounts a sandboxed Blob Worker via [`src/plugins/runtime.ts`](../src/plugins/runtime.ts). The worker posts a declarative JSON UI tree; [`ExtensionView`](../src/plugins/ExtensionView.tsx) renders List / Form / Detail with Beam’s native chrome. Host RPCs (`plugin_storage_*`, `plugin_pick_files`, …) are permission-checked and scoped by `plugin_id`. Plugin KV and managed files persist in `plugin_kv` / `plugin_files`. A `notify` watcher reloads the registry. The launcher compares the active bundle's code, permissions, and preferences on registry notifications. Preference changes are delivered to the existing worker. Replacing a worker disables its controls and waits for outstanding storage writes before mounting the successor. The extension shell handles action shortcuts and confirmations, while separate renderers present list, form, and detail views. See the [Plugin developer guide](plugin-developer-guide.md); **Todo** (`extensions/todo`) is the reference plugin.

### Extension configuration

Optional modules supply an icon, description, grouped fields and configurable commands through the Rust `Extension` trait (built-ins) or plugin manifest preferences (dynamic). The Settings sidebar and standard controls are generated from this metadata. The Calculator preview and Quicklinks manager add custom sections. The Extensions controls use shadcn's Base UI composition with Beam's theme. Settings refreshes and mutations share a queue. Dynamic plugins show source and version, declared permissions, and Install, Reload, or Uninstall actions. Loader diagnostics are available from the sidebar even for a plugin that failed to load. Use `PreferencesSection::Extension(id)` for direct navigation.

SQLite stores overrides in `extension_preferences` and `command_preferences`. Commands inherit availability from their extension. The `quicklink_details` table preserves icons and prompts separately from command overrides, and saved Quicklinks have their own enablement. Existing links use defaults until edited. Writes validate controls, check alias uniqueness against all commands, and commit before publishing the new registry snapshot. Exact first-token aliases take priority over fuzzy matches. The preview uses the same local evaluator and display formatter as launcher results.
