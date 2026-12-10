# Architecture

Beam runs in a single Tauri desktop application. Rust owns the native window, filesystem access, search, and persistence. React renders in the system WebView and owns presentation state, including the query, active view, highlighted path, and action menu.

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

[The Tauri host](../src-tauri/src/lib.rs) creates a hidden, prewarmed transparent launcher and a reusable Preferences window. The shortcut or **Open Beam** menu item shows the launcher and emits `launcher://summoned`. React measures its visible content so the host can resize the window while keeping the search bar in place. Closing or losing focus hides the launcher. Preferences stays open when focus moves away and owns the native folder picker. The single-instance handler summons the running launcher if a second process starts.

macOS uses an accessory app with a menu bar icon and discovers app bundles in the system and user Applications folders. Windows discovers shortcuts and executables in the Start Menu and uses the tray. The Tauri opener delegates Open and Reveal to the operating system. Rust checks the path against the current index and scope before executing an action.

The [preferences state](../src-tauri/src/preferences.rs) tracks the saved shortcut and the active OS registration. At startup Beam tries the saved shortcut, then Alt/Option+Space and its Shift variant. An unavailable saved shortcut stays visible in Preferences alongside the active fallback. A conflicting edit leaves the current registration in place. Appearance changes apply to both windows and propagate through `beam://preferences-changed`.

## Search and indexing

- Startup hydrates a cached index in the background, then scans app locations and user-selected roots. File indexing follows ignore rules, limits each root to five levels, and skips symlink traversal. The Files scope includes folders.
- The [Rust index](../src-tauri/src/index.rs) gives queries a shared snapshot so scanning and database writes can run alongside search. Nucleo fuzzy-matches names and paths. Name matches get a bonus, and recent opens break score ties. Empty queries use recency and then prioritize apps. Rust returns up to 50 results.
- React issues a monotonic query ID and accepts the response for the active request. The path is each result's identity. Keeping the highlight by path lets it survive a refresh that reorders results.
- The [watcher](../src-tauri/src/watch.rs) batches filesystem events over 250 milliseconds. The indexer reconciles affected paths with the filesystem, commits the changes to SQLite, then publishes the next snapshot and emits `launcher://index-updated`. Indexing falls back to a full scan when changes are too broad to reconcile safely. If the native watcher cannot start, the polling fallback checks every two seconds.
- Result artwork is fetched lazily through the [local icon protocol](../src-tauri/src/icons/mod.rs), which validates each path against the index and current scope. macOS resolves a file’s opener through NSWorkspace. Windows uses Shell associations and resolves Start Menu shortcuts to their target or packaged app identity. Only rendered artwork is cached in memory. Summoning Beam refreshes file association lookups.

## Persistence and IPC

`beam.sqlite` lives in Tauri's application data directory. Its WAL-mode database stores configured roots, cached item names and paths, the 100 most recent opens, and the saved appearance and launcher shortcut. File search uses names and paths. The payload for a search result contains its name, path, and kind.

[Tauri Specta bindings](../src/bindings.ts) expose search, index status, preferences, folder selection and removal, a full refresh, result actions, and window sizing and hiding. React listens for summon and index updates to restore focus or request fresh results. Change command types in Rust and regenerate the bindings using the [project README](../README.md#checks-and-builds).

For future scope and timing targets, see the [original design spec](../DESIGN_SPEC.md).
