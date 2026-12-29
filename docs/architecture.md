# Architecture

React owns query, selection, active view and Actions state in Tauri’s system WebView. Rust owns windows, filesystem access, search and persistence. For interaction rules see the [design spec](ui-ux.md). For differences between `main` and installers see [release notes](releases.md#release-notes).

```mermaid
flowchart LR
    OS["Native shortcut, tray, and folder picker"] --> Host["Tauri host"]
    UI["React launcher"] <-->|"Typed commands and events"| Host
    Host --> Index["Rust index and ranking"]
    FS["Application and configured folders"] --> Watch["Filesystem watcher"]
    Watch --> Index
    Index <--> SQLite["Local SQLite database"]
```

## Native host

### Launcher lifecycle

The [Tauri entry point](../src-tauri/src/lib.rs) registers commands and wires up the [launcher window](../src-tauri/src/launcher_window.rs), [tray](../src-tauri/src/tray.rs) and [browser integration](../src-tauri/src/browser.rs). Beam prewarms a transparent launcher and reuses a resizable Settings window.

| Event | Host and WebView behavior |
| --- | --- |
| Startup | Show once the UI signals ready, with a short main-thread fallback. `--background` and `--hidden` suppress display. |
| Shortcut, Open Beam, second instance or Dock/Finder reopen | Emit `launcher://summoned`. Target the focused display, falling back to the pointer. On Windows skip desktop hosts because the shell spans monitors. |
| Resize | React measures content. Resize once with the search bar fixed in place. |
| Blur | Recheck focus and `set_launcher_keep_visible` before hiding. The launcher stores pinned plugin IDs locally. Native and WebView pickers suppress dismissal. |
| `launcher://hide-requested` | While a launcher form guards unsaved edits, defer native hide, close and unpinned focus loss until the user decides. The launcher releases the guard before completing an approved hide. |
| `launcher://hidden` | Clear search and unmount private inputs. Private sessions lock immediately unless the current view explicitly supports a 60-second return. After 10 seconds hidden, unmount the launcher’s plugin stack. Check the deadline on summon and targeted opens in case sleep delayed the timer. |
| Settings | Stay open on blur and own the folder picker. Switch to regular macOS activation or clear Windows `skipTaskbar`. Restore tray-only presence after the last Settings or plugin window closes. |

On macOS the non-activating `NSPanel` uses `NSFloatingWindowLevel` to leave input method candidates visible above the launcher, with `MoveToActiveSpace | Transient | FullScreenAuxiliary | IgnoresCycle`. Keep it in its Space during transitions. On summon, check `isOnActiveSpace` before toggling focus to move the session intact.

### Platform integration

The launcher uses the [shared SVG mark](../src/ui/beam-mark.svg) as a CSS mask. The [icon generator](../scripts/build-icons.mjs) renders the desktop, macOS menu bar and website assets from that same source. Builds use the checked-in exports.

- **macOS** uses accessory mode and `trayTemplate@2x.png`. Development binaries set the Dock PNG via `setApplicationIconImage` when Settings opens. Scan `/Applications`, `/System/Applications`, `/System/Library/CoreServices/Applications` and `~/Applications`.
- **Windows** uses the common and per-user Start Menu folders plus separately saved application folders. [Discovery](../src-tauri/src/core/indexer/windows_apps/native.rs) also reads App Paths and installation records from both registry views for the current user and machine. It checks local executable paths, including secondary drives, and can match a unique product executable in the installation directory or its `bin` subfolder. It never uses uninstall commands. All sources share maintenance filtering and deduplication by target and arguments, with Start Menu shortcuts preferred.
- **Both** put Open Beam first in the tray. Tray and About check GitHub Releases and link to [downloads](https://beam.x21labs.com/#download) for updates. Settings shows live index counts. Rust validates paths against scope and index before Tauri delegates Open and Reveal to the OS.

[Preferences](../src-tauri/src/preferences.rs) separates saved and registered shortcuts. Try the saved binding, Alt/Option+Space, then its Shift variant. Display an unavailable binding alongside its fallback. Conflicts preserve the current registration. Broadcast appearance via `beam://preferences-changed`.

`tauri-plugin-autostart` registers the current executable with `--background` via Launch Agent or `HKCU\…\Run`. Register once when seeding a new profile, skipping resets. Read subsequent status from the OS. Development builds skip automatic registration. An explicit opt-in uses the same login entry name and arguments with the executable from the default installation directory, since the development executable requires Vite.

The Beam AI button transfers search text into the composer as a draft. The `ai` alias sends its argument once. The launcher, plugin side panel and separate window use the same `chat` command. Existing window Favorites move to that command when Beam opens the database. The destination owns focus as soon as it mounts. Back returns directly to search.

### Desktop widgets

Rust tracks each header drag from the initial pointer offset. It moves the complete group on one display, maintaining 8-point gaps between siblings. Snapping engages within 16 points and releases beyond 22. A candidate join places the moving group beside an exposed card or a whole row or column. The host accepts it only when it fits without overlaps and reproduces the preview without moving stationary cards. Only releasing a drag with a snap preview creates a link. The chain button detaches one member. The stationary group supplies the pin state on join. A pin change updates all saved members in one transaction, including hidden cards. The topmost visible row’s leftmost member owns the desktop pin. Preview, membership and pin updates go directly to widget windows to preserve scroll and pending confirmations. On macOS, a pin change sets the window level directly and keeps the widget stationary during Show Desktop.

SQLite stores the anchor and a tree of nested rows and columns per group. Each branch aligns its visible children on a common edge. Snapping and reflow measure the 8-point gap against the cards in the incoming branch’s path, so a taller neighboring column or wider neighboring row leaves no extra space. The membership table remains authoritative for placement deletions. Groups saved without a tree load as a single line with their original order, edge and anchor. Moving or detaching commits membership and positions together on release. Hidden or temporarily unavailable members retain their order without taking space. Removing a placement cascades to membership and dissolves groups with fewer than two members. An explicit show or pin that makes a card visible triggers layout before the window appears. Saved members return in order. Standalone cards return to their own position or a free space without joining a group. Startup, Show All and changes to already visible cards preserve independent placement.

The host derives the Widgets settings sections, launcher commands and contextual Actions from validated manifest declarations. Settings controls visibility and remembers each plugin’s expanded state locally. Only the originating widget window can resize or remove its placement. Rust supplies stable widget command IDs to search, Favorites and Actions so renaming a widget preserves saved shortcuts. Settings and Actions use the same [widget subscription](../src/widgets/watchWidgets.ts). It subscribes before reading state and discards responses superseded by another refresh. SQLite stores each configured card’s size, optional physical coordinates, visibility and pin state. A session-wide tray override temporarily hides cards without changing saved visibility. The desktop window manager reconciles these placements against enabled providers on startup, registry changes, resume and tray actions. It creates non-focusing Tauri windows behind normal windows or above them when pinned on macOS and Windows and constrains saved positions to the available work area.

Optional footer menus store selections per widget placement in SQLite. A change resets paging for that card. The host passes selections to each render and completion and includes a snapshot when opening a command. Removing the placement clears its selections.

The native context menu reads the current placement and routes selections to the originating widget. Its commands use the same window and revision checks as the header. Collapse keeps the selected width and reduces the window height to 38 logical pixels. The native size determines the space it occupies in a group. The webview keeps the card mounted, and the saved size and visibility stay unchanged. Recreating the window clears the temporary state.

A window label identifies one plugin and card. Each page render or completion starts a short-lived sandboxed worker with one storage record and a limited preference snapshot. The host renders validated card data. Storage writes invalidate matching cards. A widget that declares the read-only workspace index uses the same scoped folder grant and watcher as the editor. The host projects readable file titles, opaque IDs, edit times and selected plugin-defined flags into its record. Folder, file and flag changes invalidate that record. Completions recheck installation, worker identity and the previous record before updating storage and reminders together. Open commands receive the existing data-change event. See the [widget contract](plugin-developer-guide.md#desktop-widgets).

### Scheduled reminders

A storage record can own a set of local reminders. Rust checks the plugin permission and target command, then reconciles the schedule and the record inside one SQLite transaction for manual writes, approved tool changes and undo. A foreign key removes schedules when data is purged. The scheduler checks the clock and enabled commands every second, including after sleep. It creates a non-focusing window only when reminders are due. Snooze uses elapsed time. Other reminders follow the local wall clock.

### Standalone plugin windows

A detachable command with the `privateSession` capability can use a [single private window](../src/plugins/privateWindow.ts). Its original worker stays in the launcher process. The native transfer carries only a random channel name. Window-scoped events carry validated views and input, including sensitive fields. The host never exports the private worker or creates a recovery snapshot. Closing the window or leaving the command can [retain the worker in memory](../src/plugins/privateSessions.ts) for 60 seconds. A timer and a deadline check on explicit reopen enforce expiry. The host checks the plugin revision and waits for the worker to revalidate storage before showing content.

The [window manager](../src-tauri/src/editor_windows.rs) creates one native window for each plugin with validated detachable presentation metadata. It saves only bounds under the application data directory. The launcher queues a worker checkpoint behind pending edits, then passes the snapshot and text selection through a single-use native transfer scoped to the destination. The new worker checks the bundle revision before mounting. The launcher releases its worker only after the destination acknowledges the restored document. Failed handoffs leave the original editor available. The native command resolver routes validated `panelId` commands straight to the window manager without mounting a launcher worker. A chat panel uses one worker in that window to manage its own session tabs. Repeated transfers deliver a snapshot to the existing panel and wait for a checkpoint before releasing the launcher.

[EditorWindow](../src/plugins/EditorWindow.tsx) keeps a worker per tab, a temporary picker and one optional Beam AI worker for the window. The chat stays mounted as tabs open, switch and close. The editor loads a sidebar preview before replacing the previous clean preview. Double-clicking or editing keeps the tab open. Only the foreground view owns focus. Document identity is plugin-scoped and can change on creation or move without replacing the tab. A stopped worker leaves its last view available for copying.

On macOS, the pending transfer remembers whether it came from the launcher. Expanding Beam AI from the launcher uses a nonactivating panel on both regular and full-screen Spaces. Beam moves the WebView into a native `NSPanel` before it receives the draft. The original Tauri window keeps its Objective-C class so AppKit and WebKit can remove their observers during teardown. An existing visible editor keeps its presentation until it accepts the transfer. The panel uses `MoveToActiveSpace` and `FullScreenAuxiliary` and takes keyboard focus without promoting Beam to the Dock. Other chat entry points use the foreground app’s presentation options. A chat already in its own full-screen Space keeps that Space. The source waits for native presentation to finish before releasing its draft.

The launcher and expanded chat share a saved pin. In the launcher it prevents hiding on blur. In the expanded chat it changes the window level. On macOS, the editor applies that level to both the native panel and its Tauri owner so detaching the panel preserves the setting.

The panel’s close button uses the original window delegate. Cancelling leaves the panel intact. On approval, Beam clears the panel delegate and returns the WebView to Tauri before destroying the editor. Close and quit wait for dirty tabs. The macOS delegate intercepts Dock and Quit menu termination requests that bypass Tauri exit events.

**Recovery** is opt-in. Sensitive views and masked fields are ineligible. SQLite writes the latest plugin-scoped draft after 500 ms idle and flushes on checkpoints or quit. Detached editors keep the key. Hide active drafts from storage listings. Removing a copy cancels pending writes under the same database lock.

## Search and indexing

- First launch and Reset to Defaults use Tauri’s path resolver to find Desktop, Documents, Downloads, Pictures, Music and Videos (Movies on macOS). Beam includes only existing directories. At startup, Beam loads the cached index in the background and then scans app locations and watched roots. Full scans and incremental updates cover every depth in watched folders, respect ignore rules and skip symlink traversal. The five-level limit applies only to app discovery. The Files scope includes folders.
- [Search folder settings](../src-tauri/src/search_folders.rs) resolve platform media folders and Windows Roaming on demand. Browsing returns a draft path. Saving expands a leading `~` or Windows `%APPDATA%`, validates a readable directory and compares resolved paths for duplicates. The index checks for a stale root list before committing the replacement in one SQLite transaction. Search immediately uses the committed roots. A queued scan updates watches and cached records. The same transaction sets `defaults_seeded`, so even an empty list survives restarts.
- The [Rust index](../src-tauri/src/index.rs) prepares category, extension, lowercase name, app initials and compact ASCII letter masks. Search reads an immutable snapshot. Each Rayon worker reuses a Nucleo matcher and scratch buffers. Letter masks reject impossible subsequences before scoring. Unicode candidates bypass this shortcut and app typos remain eligible. Scope, root and query filters apply before insertion into bounded heaps. Workers merge only their best candidates.
- For files and folders, [search](../src-tauri/src/core/search.rs) checks Nucleo match positions separately for each query word in names and fallback paths. Skipping more than two characters requires a word boundary, including a lowercase-to-uppercase transition. Explicit paths containing either slash direction retain unrestricted fuzzy matching.
- **All** shows up to 20 apps, 20 ordinary commands, 10 folders and 10 files. Explicit aliases, instant answers and the web action have independent limits. Dedicated scopes keep the 50-item indexed limit. Full paths accept either slash direction. Multi-word searches can put the basename or stem at either end. Exact parent phrases favor the nearest matching component, followed by partial and scattered matches.
- Rust keeps match tiers internal. [Title classification](../src-tauri/src/core/title.rs) recognizes full titles, words, prefixes, initials, compact abbreviations and a single edit for queries of at least four characters. The [Rust launcher](../src-tauri/src/plugins/results.rs) sends ordered rows with section headings to React. Exact plugin entries lead strong app, command, folder and file matches. Favorites follow pin order. Strong results precede loose substring, fuzzy, metadata and path hits. It preserves native order within each group. Explicit aliases and instant answers lead, followed by one Best Match if available. Web stays separate.
- Run `cargo test --release --locked --manifest-path src-tauri/Cargo.toml --lib search_latency -- --ignored --nocapture` to compare native p50 and p95 across synthetic indexes of 10,000, 100,000 and 250,000 items. Each query has three warmups and 30 timed samples. Measure launcher IPC and layout separately in a release WebView.
- [Adaptive ranking](../src-tauri/src/core/ranking.rs) adds bounded bonuses within each match tier before both the per-chunk and final cutoffs. General use contributes up to 48 Nucleo points and query-specific choices up to 80. Each successful open decays the previous weight with a 14-day half-life and adds one. Search applies the same decay to the stored weight at read time. Empty queries use recency, then prefer apps. Search workers share an immutable snapshot and perform no database reads. Writers serialize through the index database mutex and publish changes after commit.
- React issues a monotonic query ID, keeps prior results visible while the next query is in flight to avoid dropdown height flicker, and accepts the response for the active request. Paths identify indexed items and namespaced IDs identify commands. The highlight survives a refresh that reorders results.
- The [watcher](../src-tauri/src/watch.rs) batches filesystem events over 250 milliseconds. macOS watches directories up to the discovery depth and skips app bundle contents. Windows uses recursive folder watches and registry change notifications. A Windows app change reconciles all app sources together to preserve shortcut priority and limits file updates to affected paths. App watches stay active even when the user removes all file search folders. The indexer checks apps before files so an app in overlapping folders keeps its type. It reconciles affected paths with the filesystem, commits the changes to SQLite, then publishes the next snapshot and emits `launcher://index-updated`. Indexing falls back to a full scan when changes are too broad to reconcile safely. If the native watcher cannot start, the polling fallback checks every two seconds.
- Result artwork is fetched lazily through the [local icon protocol](../src-tauri/src/icons/mod.rs), which validates each path against the index and current scope. macOS resolves a file’s opener through NSWorkspace. Windows uses Shell associations and resolves Start Menu shortcuts to their target or packaged app identity. Only rendered artwork is cached in memory. Summoning Beam refreshes file association lookups.

### Filtered search and previews

The [query parser](../src-tauri/src/core/filters.rs) separates extension, type, parent folder and local modification date operators from the words passed to the matcher. Filters run before the per-chunk cutoff. File modification timestamps load on demand and live on the indexed object. File change events invalidate those objects. Explicit aliases and the browser action remain available during filtered searches.

[Launcher commands](../src-tauri/src/launcher.rs) store favorite paths or command IDs and names in SQLite. Empty searches resolve installed command titles by stable ID so favorites survive renames. They recheck scope, file types and command availability. Search and Favorites derive each item's `previewable` flag from the same category and extension rules as the native preview reader. On request, the reader validates the indexed file and resolved root and reads a bounded byte range. Text renders as plain UTF-8. PDF.js loads only for local PDF previews and renders one page at a time.

## Persistence and IPC

`beam.sqlite` lives in Tauri's application data directory. Its WAL-mode database stores configured roots, cached item names and paths, local search ranking history and preferences, saved appearance and launcher shortcut, search filter toggles, custom extensions, the one-time `defaults_seeded` flag, and `tutorial_completed`. The launcher tracks the current tour step in memory. Skip and Done persist completion, and replay clears it without changing startup, language or search folders. New databases start with the current schema. File search uses names and paths. Indexed items carry a name, path, and category.

[Ranking storage](../src-tauri/src/db/ranking.rs) retains up to 1,000 paths for general usage and 2,000 search and path pairs. Each record has a weight and the last open time. Entries stop contributing after 180 days of inactivity and are pruned on startup. For nonempty queries up to 256 UTF-8 bytes, Beam normalizes case and whitespace and stores `SHA-256(installation key || SHA-256(normalized query))`. The random key and paths are stored locally in SQLite. This avoids storing the query text and does not encrypt the database. Clearing history deletes both kinds of record and rotates the key.

[Tauri Specta bindings](../src/bindings.ts) expose search, index status (including live app/file counts, active filters, and OS application roots), preferences (including `complete_tutorial` / `restart_tutorial` / `set_open_at_login`), search filter updates (`set_search_filters`), media folder paths, folder selection, save, removal and reset, a full refresh, result actions, plugin settings and command execution (including web search), and window sizing and hiding. React calls `launcher_ready` after the first paint so the host can open the search bar on launch; it also listens for summon and index updates to restore focus or request fresh results. Change command types in Rust and regenerate the bindings using the [project README](../README.md#development).

## Explicit reset

[Reset](../src-tauri/src/reset.rs) checks the Settings window and requires an exact confirmation for erasure. The editor quit guard handles save, discard and cancel before SQLite records a request. Beam consumes that request once on restart, before starting the index or plugin watchers. Settings reset clears host tables in one transaction and uses normal first-run defaults. Erasure clears known credential slots, closes SQLite and removes only Beam-managed paths. Neither operation traverses a granted workspace or indexed folder. The launcher clears UI preferences on the first successful startup after reset.

## Command registry

The [registry](../src-tauri/src/plugins/registry.rs) owns the in-process core commands plus **dynamic plugins** discovered from disk. The launcher combines indexed items with built-in and plugin commands. Indexed items keep their existing native validation. The registry rechecks scope, enablement, command identity, version, and action before dispatch. Configuration changes commit to SQLite and replace the in-memory snapshot before `beam://plugins-changed` refreshes the launcher.

A registry snapshot pairs a sorted plugin list with an ID index. Preferences changes share the immutable list. Favorites store only stable IDs. One SQLite query retrieves the ordered pins and any matching indexed records. The registry resolves commands directly against one snapshot, including widget commands and plugin settings. Removing or disabling a command suppresses its result. Reinstalling a retained plugin makes matching IDs available again. Search and invocation use the same title, panel and alias matching rules.

[Registered commands](../src-tauri/src/plugins/dynamic/registered.rs) compile saved metadata into command specs when a registry snapshot loads. They use the same matcher, alias namespace, Settings list and Favorites lookup as manifest commands. A snapshot revision guards activation against edits. Beam supplies the selected ID, opaque data and submitted argument to a private command handler. Only opt-in live workers receive launcher queries. Their results reference enabled manifest commands.

Desktop builds package Beam AI. At startup Beam recovers interrupted plugin operations and loads existing installations. The only privileged worker is Beam AI.

## Beam AI

The shared Markdown reader loads on demand for chat, detail, split and transform views. It uses GFM, explicit-language Lowlight highlighting, local KaTeX fonts and a time-limited Mermaid worker. Diagrams are inert SVG images. Rendering never grants web access. The host resolves numbered citations only against the reply’s source list.

Markdown document forms load MDXEditor on demand. Lexical nodes render local pictures and math. Fenced code uses the reader’s Lowlight renderer behind a native textarea. Unknown languages and blocks over 32,768 characters stay plain. Mermaid code blocks use the reader’s isolated diagram worker and update after a brief pause in typing. The Source textarea retains its native selection and undo history. Both editors share the form body string. Only user edits dispatch changes, which keeps document recovery, tab promotion and save handling in the existing form lifecycle. Import errors fall back to Source.

A workspace plugin opts into local images with `markdownImages`. The host binds the workspace token and current folder to the plugin session. Dedicated desktop commands validate the grant, decode bounded raster files and return display data only to the UI. There is no image RPC for workers. A local path in Markdown may point outside the workspace, including in a plugin-supplied document. Displaying it grants no read access to the plugin or Beam AI. Paste and Insert Image create unique files beside the document by default. Plugins can opt into a shared image directory. Worker file operations still enforce the manifest extensions. The SDK rebases relative image links as a text operation using Markdown token offsets.

The chat transport separates provider thinking from answer text and filters temporary handles before display. A conversation owns the in-memory text by reply ID. Only its live window handoff can carry that text. The serialized message list, copy action and subsequent model prompts exclude it.

The worker handles streaming and buffered Chat Completions through the same provider adapter. Explicit length stops and confirmed incomplete endings permit up to two text-only continuations. Suspect endings get one tool-free classification per segment. A manual continuation appends one segment. These requests share cancellation with the active turn and cannot execute tool calls.

The outgoing context can shrink independently of the saved conversation. On a recognized context error or local request overflow, summarize whole older exchanges before reducing the current text attachments and pages. Keep the current prompt, images and active tool exchanges together. Store the rolling summary on the final covered assistant message so earlier branches exclude it. Treat summaries as untrusted data. The host asks before each additional eight summary requests. Recovery retries the failed model step without repeating tool execution.

Web Search requires agent tools, the global Web Search switch, an active provider and the conversation’s opt-in. The global switch starts off. Changing it invalidates the provider revision while preserving saved keys. The [native adapters](../src-tauri/src/plugins/dynamic/web_search.rs) bind separate credential-store entries to the selected service, format and URL. The broker sends only query text and the expected profile and provider revision. A turn assigns citation numbers, deduplicates results and restricts `read_search_result` to the top three matches from each search. Search page reads use the public reader. Only source labels, URLs and activity summaries persist alongside the answer.

On Send, the built-in worker extracts explicit links from the user's message and asks the host broker for snapshots. Reading user-pasted URLs is independent of plugin tool access. The worker stores bounded snapshots in message metadata and supplies them as untrusted references on model turns. Each snapshot keeps up to 40 labeled HTTPS links within a 16 KiB budget. The worker gives the model link IDs, labels and hostnames. A tool-capable model can request one saved destination per turn through `follow_link`. The worker resolves IDs against this chat and rejects invented URLs. Both this tool and **Read in chat** require confirmation before Beam requests the linked page.

The [native reader](../src-tauri/src/ai/mod.rs) checks the model profile and [validates public HTTPS destinations](../src-tauri/src/ai/public.rs) on every request and redirect. It pins the resolved public addresses and sends no browser cookies or model credentials.

Build `packages/ai-chat` into a reserved app resource. Only the built-in worker receives a turn-scoped channel to the [broker](../src/ai/broker.ts). A send or explicit retry allows 32 model requests including auxiliary requests, 128 tool calls and eight calls per batch. Independent read-only providers can run concurrently. Each worker handles one RPC at a time. Three consecutive batches without new successful calls stop the loop. A live conversation retains a private decision log for safe retries. Resuming rediscovers permissions and requires fresh provider reads before new edits. Every model request includes a fresh local clock reading. When agent tools are enabled, the broker exposes a read-only `get_current_time` function even without plugins.

### From prompt to commit

1. **Scope.** A fresh install declaring tools enables global tool calls only if the user has never set the switch. Settings and the host’s chat controls share that switch and refresh on `beam://agent-settings`. Each integration starts selected unless it has a saved override. The launcher and Beam AI window select plugins across profiles. Side panels filter them per conversation. Each turn captures view type and conversation exclusions. The broker resolves the active provider from allowed plugins and adds temporary workspace guidance. Unselected tools and shortcuts stay out of requests.
2. **Discover.** Mentions and execution share internal MCP discovery (`server/discover`, `tools/list`, `tools/call`). Close metadata workers after discovery. Resolve mentions against a fresh catalog on send and recheck access at use. External MCP servers are unsupported.
3. **Attach.** A separate read-only `beam/mentionItems` lookup finds saved items in the active plugin. Recheck chosen IDs and titles before sending. The worker gives the model temporary references and resolves them within the originating provider and turn. Filter streamed identifiers before saving or rendering text. Read only picked or dropped files and pasted images. Store UTF-8 snapshots, UTF-16 mention offsets and prepared stills. Render file labels and image thumbnails, fetching full content for preview or editing.
4. **Review.** Isolated tool workers read within scope and propose changes. The broker validates [review metadata](../packages/plugin-sdk/src/review.ts). The dialog receives presentation data, a change category and the provider name. It computes line and word differences locally. Exclude review sections from history and model results.
5. **Authorize.** [Rust](../src-tauri/src/plugins/dynamic/agent.rs) checks plugin, source and model permissions when issuing and consuming single-use tickets. Verify affected folder paths independently. Before reusing approval for a dependent deletion rebuilt after a skip, compare storage version, target and visible preview.
6. **Refresh.** Subscribe before the command worker mounts. Rust emits a scoped notification after each successful change and returns the same notification with the commit or undo result. Each live session deduplicates by change ID and checks the plugin revision. The worker receives only the affected item IDs, change type and document moves, with successive moves composed while refreshes are pending.
7. **Undo.** After confirmation, undo the latest batch in the live conversation, starting with the last change. Keep bounded, single-use tickets in native memory. Compare expected storage values or resulting note revisions and reject occupied destinations. Keep tickets and snapshots private from workers and models.

### Linked storage transfers

The broker pairs selected, manifest-validated source and destination providers by format. It reads immutable scoped snapshots, follows bounded cursors and validates row identities and editable fields. Private fields stay in the reviewer until approval. The model receives the operation and counts. Native code consumes two scoped tickets, verifies access and both snapshots and commits writes and reminder rows in one SQLite transaction. Copy only checks the source. Move uses a single linked inverse. Notifications follow commit. No transfer state is persisted in chat history beyond ordinary activity summaries.

### Conversations and history

A validated tools flag enables one side chat per launcher plugin session or detached editor window. Each surface owns panel visibility independently of the plugin navigation stack. Collapsing the panel keeps the worker mounted. Launcher and side panels share inline logic and profile history. The separate window owns the session index. Inline workers write per-conversation records. SQLite saves emit profile-scoped ID invalidations so other workers can refresh idle messages without changing focus. Message revisions distinguish streaming checkpoints that share a timestamp.

The launcher counts saved prompts and checks successful write receipts from the host broker. On the third prompt or the first send after a write, it validates the composer, flushes history and hands the selected chat and draft to the native window manager. Only the destination submits the prompt after claiming and acknowledging the transfer. Live Undo tickets change window ownership on acknowledgement and stay outside persisted history.

The [native image preparer](../src-tauri/src/ai/images.rs) decodes one input at a time off the UI thread. It bounds dimensions and allocation, corrects orientation and re-encodes a still without source metadata. Drafts retain the prepared copy and thumbnail. Sent images live inside profile-scoped user message metadata so archiving, deletion and branching follow the conversation. Only user messages with images use an array of Chat Completions content parts. Inline PNG or JPEG data URLs go to the model, and embedded instructions are untrusted. The built-in chat reserves an extra 4 MiB for encoded images in streaming requests and conversation records. Other plugins retain their normal limits.

Check archives on startup, hourly and when history opens. Coordinate profile session indexes and pending inline records. Register active, busy and draft IDs without draft text. Use last message time until first read or restore.

Serialize updates under the database lock. Confirmed batch deletion removes both copies in one transaction and invalidates IDs across windows so late saves cannot revive them.

## Native capture commands

The manifest declares an argument-free capture mode and the `screen:capture` permission. Optional `captureSettings` binds declared preference keys and select labels to native defaults. The host resolves these bindings and passes only normalized settings and the offered actions to the capture surface. The command registry returns a typed outcome to the visible launcher. The host rechecks the active plugin revision and permission before starting a capture. Workers have no capture RPC.

One transient webview owns selection, recording controls and export. The host uses ScreenCaptureKit on macOS and DXGI desktop duplication on Windows. It validates the pixel rectangle before allocating an encoder buffer and excludes recording controls from frames. Only the capture webview can request the in-memory result over the no-store preview scheme. Clipboard changes and app exit release the temporary GIF attachment.

## Repeating alerts

The saved plugin record owns the repeat rule. A SQLite index tracks records with recurring reminders. On a local date change the host refreshes nearby occurrences, retaining dismissals and snoozes for unchanged times. Each occurrence has its own dated ID. A reviewed storage change uses the same transaction as a direct edit.

## Hot-swappable plugins

[beam-plugins](https://github.com/x21labs/beam-plugins) owns downloadable packages and examples. Catalog workers bundle the workspace’s pinned SDK. Beam owns the SDK, core commands, Beam AI, runtime and catalog tooling. Website staging consumes archives. Desktop builds require no catalog checkout or archives.

### Worker lifecycle

1. The [loader](../src-tauri/src/plugins/dynamic/manifest.rs) reads Beam AI only from `resources/plugins/ai-chat` and discovers installed packages under `<app_data_dir>/plugins`. The built-in ID is reserved. Beam indexes manifest and registered command metadata locally. With permission, separate live workers process launcher queries concurrently. Each receives a read-only snapshot of preferences and enabled manifest command aliases. Responses expire with the query or plugin revision. The host validates requested effects on user activation.
2. `Outcome::OpenView` mounts a [Blob Worker](../src/plugins/runtime.ts). [PluginView](../src/plugins/PluginView.tsx) renders eight declarative JSON view types. Chat, Transform, Calendar, Grid and Table load on demand. Chat uses the shadcn scroller. The shell handles shortcuts and confirmation. Renderers share controls, rich content, attachments and status. Collapsible progress and tool details are display data.
3. The [SDK protocol](../packages/plugin-sdk/src/protocol.ts) validates nested views, messages and RPC arguments and defines permissions and return types. Rust checks plugin ID, enabled state, revision and grants for storage, file and URL requests. Revisions detect stale requests and confer no permissions. SQLite scopes `plugin_kv` and `plugin_files` by plugin ID.
4. The watcher batches filesystem changes and reuses unaffected manifests when directories are identifiable. Settings changes reuse discovered plugins. Registry events include ID, change kind and revision. Compare code, permissions and preferences. Deliver preference changes in place. Before replacing a worker, disable controls and drain pending writes.

Rust handles password generation, temporary copies and color sampling. AppKit samples on macOS. Windows magnifies an in-memory desktop snapshot. Only the chosen sRGB hex value reaches the worker.

### Installation and updates

| Stage | Rules |
| --- | --- |
| Resolve | Use the [default catalog](https://beam.x21labs.com/plugins/catalog.json) or the HTTPS override in `plugin_registry`. Resolve relative assets against its origin and enforce same-origin URLs. [Website links](third-party-plugins.md) use the selected registry via `beam://plugin/install?id=<id>`. |
| Select | The [Settings catalog](../src/plugins/usePluginCatalog.ts) shares a 15-minute check across the sidebar and plugin manager. An installed version change invalidates its update action. Compute Install, Update or neither locally. Request the displayed version and require refresh on catalog change. `update_plugins_from_catalog` matches selected IDs and versions against one fresh catalog. |
| Download | Share three slots across direct, web and batch installs. Verify each ZIP’s SHA-256 before separate extraction. Custom registries may omit the digest. Retain original progress indexes and report updated and skipped counts plus errors by ID. |
| Validate | Check semantic precedence before download and again at activation. Batch updates require an installed copy at both checks. File installs bypass version gating. Check identity, version and permissions. Alias conflicts abort activation. |
| Activate | The [lifecycle module](../src-tauri/src/plugins/dynamic/lifecycle.rs) serializes final checks and directory swaps under the database lock. Workspace transfers that need confirmation prompt before the final swap. Fresh installs seed visible, unpinned medium widgets and initialize tool access from the validated manifest in the same transaction. Updates preserve user choices. Record provenance in `plugin_installs` and journal backups in `plugin_operations` through purge. Before discovery recover incomplete swaps and clean committed backups. |
| Uninstall | Remove the package, installation record, widget placements, live search access and active folder grant. Keep saved records, files and the inactive folder choice unless the user selects deletion. Reinstall through the usual catalog or file flow. |

Validate `icon.webp` on load. Each window reloads installed artwork at startup and after changes, preferring it to cached entries even on same-version installs. Settings requests `plugin_showcase` by ID without starting a worker. Rust checks containment, size and static WebP dimensions. Use catalog URLs when local images are absent.

Debug builds also allow a local registry. For website development, Vite on port 2326 accepts install POSTs from localhost or 127.0.0.1 on port 3000. The launcher passes the ID to the debug host for validated installation against a fixed local catalog. Saved registry selection stays intact.

### Plugin configuration

Optional modules supply an icon, description, grouped fields and configurable commands through the Rust `Plugin` trait (built-ins) or plugin manifest preferences (dynamic). The Installed list, plugin sidebar entries, Settings search matches and standard controls are generated from this metadata. A manifest can embed a worker-owned list or form through `settingsView`. Plugin controls use shadcn's Base UI composition with Beam's theme. The [plugin settings hook](../src/plugins/usePlugins.ts) serializes settings refreshes and edits. Catalog downloads run independently. [Plugin access controls](../src/plugins/PluginAccess.tsx) show permissions and manage domain and workspace grants. Dynamic plugins show source and version, declared permissions, and Install, Update, or Uninstall actions. Loader diagnostics are available under Installed even for a plugin that failed to load. Core launcher commands resolve to a typed Settings section, including About and installed plugin pages. The tray and launcher open the same About section. It reads the running package version and uses fixed GitHub profile destinations for x21labs and cyborgoat. Use `PreferencesSection::BrowsePlugins` or `PreferencesSection::Plugin(id)` for direct navigation.

The manifest loader resolves [the main command](plugin-developer-guide.md#choose-the-main-command) and normalizes exact plugin names once. In **All**, a matching command carries `plugin_match: "entry"` through ranking and the ordinary command limit. React uses the plugin name for display. The command ID, title, version and actions remain stable for invocation and favorites. Other manifest commands carry `"command"` so the UI can identify the owner.

SQLite stores overrides in `plugin_preferences` and `command_preferences`. An optional `aliasGroup` gives the plugin a search prefix. The `command_subaliases` table stores the prefix override under the plugin’s empty command key and synonym overrides under each command ID. The prefix lists suggestions without selecting a default action. A command with `acceptsArgument: false` keeps its search matches and opens without launcher text. Search and invocation use the same matcher. Each query word can match a different part of the command metadata. Fuzzy subsequences stay within a single word so unrelated keywords cannot contribute stray letters. Only an exact alias or complete grouped shortcut passes trailing text to a command that accepts arguments. Commands inherit availability from their plugin. Plugin-owned commands live in `plugin_items`. An existing `plugin_item_sets` row distinguishes an empty collection from a new install. Only enabled items in enabled plugins claim aliases. Settings changes, resets, installs and updates check this rule before committing. Disk discovery disables conflicting plugins while preserving their settings. During a reload, unchanged plugins keep their aliases. Exact first-token aliases take priority over fuzzy matches.

### Plugin images and rich views

Icon fields accept built-in glyphs and optional image uploads. Rust validates and normalizes uploaded icons to 128×128 PNGs when saving plugin items. The data is scoped to each plugin and removed on purge.

The launcher loads Settings, the plugin view host, rich detail rendering and the PDF preview on demand. The host advertises optional v1 capabilities at mount. Workers still send declarative views and the host owns Markdown rendering, link permissions and code copying.

### Maintenance boundaries

[SandboxWorker](../src/plugins/sandbox.ts) owns the Blob URL, deadlines, cancellation and termination. Each caller handles its own messages. Search and widgets never get the command RPC dispatcher. AI tool workers use a private port. Command workers send a version 1 ready message with event acknowledgements. A response from a replaced worker cannot advance the active session.

The [plugin session](../src/plugins/runtime.ts) tracks startup, revision changes and late replies. The first outstanding action starts a 35-second deadline. Typing more text does not extend it. Acknowledgements advance the deadline while work remains. HTTP requests and native pickers have longer deadlines. An unresponsive worker is stopped without replaying actions. [PluginView](../src/plugins/PluginView.tsx) composes the [keyboard](../src/plugins/usePluginKeyboard.ts), [focus](../src/plugins/usePluginFocus.ts), [filter](../src/plugins/usePluginFilter.tsx) and [action](../src/plugins/usePluginActions.ts) hooks. The native host enforces permissions.

[Settings](../src/Preferences.tsx) owns navigation and shared state. The [page components](../src/preferences) handle their own controls. Shortcut recording stays mounted in the shell so switching sections can end the native recording session.

Shared synthetic [manifest cases](../tests/fixtures/plugin-manifests.json) exercise the SDK and desktop loader. Add a case to both validation paths when changing the contract. Catalog publication adds stricter release rules, including semantic versions.

### Plugin rendering

The desktop owns typography, pane layout, scrolling and focus. The host lays out controls by kind and order without inspecting plugin IDs, action names or translated labels. Plugins define what each action does.

### Plugin connections and navigation

Rust checks revision and permission per request. Disable redirects, bound UTF-8 responses and deliver ordered chunks over Tauri channels. Disconnect and worker teardown cancel requests.

- **Static HTTPS domains** need individual grants tied to plugin, domain and bundle. The OS credential store holds grants and optional bearer tokens. The host alone handles OAuth code exchange with PKCE.
- **Configured POST endpoints** require the active profile and full URL on every request. Fixed paths affect base URL entry only. Apply per-profile timeouts and proxies, always bypassing proxies for loopback.
- **Profiles** live in SQLite. A blank default permits zero profiles and no destination. Activate the first saved profile. Settings sorts independently, edits by ID and reads only the declared inactive summary. Every profile uses its own preference namespace and credential slot keyed by profile ID. Renaming a profile preserves both. Workers see declared preferences and opaque profile ID only. Emit `preferences_change` even for equal values on switch.
- **Keys** bind to exact endpoint, profile and bundle in the OS credential store. SQLite records presence only. Skip lookup for keyless profiles and require matching credentials otherwise.

Settings can test Beam AI with a cancellable, non-streaming Chat Completions POST. The host supplies one fixed prompt. The request must match the active saved profile ID, endpoint, model and worker revision. The host uses the normal credential lookup and applies the usual endpoint, timeout, redirect and proxy rules. The host checks up to 256 KiB for nonempty reply text. Only status, elapsed time, a reply flag or a sanitized error reaches the UI.

For nested screens the SDK keeps navigation state in the worker. Nested views report `canGoBack: true` and `navigationKey`. A missing flag denotes the root. Launcher and Settings use the same back-step decision in `src/plugins/navigation.ts`. The shell tracks selection and scroll position by navigation key. Tables paginate locally and the image renderer requests managed thumbnails as they become visible.

### Document editing limits

The host supports [tabbed editors](#standalone-plugin-windows), optional recovery copies and prompts for unsaved changes. Markdown libraries support explicit saves and detect conflicting revisions. Managed attachments and folder grants limit access to specific files or directories.

The SDK has no general-purpose file editor with shared undo and redo or incremental loading for large documents. Plugins that edit other formats must manage their own editing state within the available permissions.

### Plugin workspaces and sidebars

Plugins supply declarative sidebar models for inline and detached views. The host handles layout and input. A plugin handles events, including drops, and chooses the operation. Sidebars have no implicit filesystem privileges. Tabs share a [metadata index](../src/plugins/workspace.ts) and watcher per plugin revision and workspace. Sidebar models are independent of document drafts and Beam AI.

The [workspace service](../src-tauri/src/plugins/dynamic/workspace.rs) checks plugin identity, revision, read and write permissions, approved folder and declared extensions. Scope changes invalidate the grant. The [folder transfer](../src-tauri/src/plugins/dynamic/workspace/retention.rs) rebinds a matching grant to the installed revision in the package transaction. An uninstall that keeps data records the path, origin, file types, write access and worker digest in `workspace_bookmarks`. Only `workspace_grants` authorizes file access. With unchanged file types and write access, local rebuilds, same-source updates and switches between local packages and the official registry inherit the folder automatically. A source change involving a custom registry requires confirmation. Beam rechecks the folder and worker digest against the installed package after that prompt.

The native watcher and app-owned file operations invalidate matching views. The plugin chooses flag names and the host transfers flag associations on moves. Reviewed AI operations remain limited to Markdown and approved folder changes.

The editor composes unsaved sidebar rows from open tab metadata, keyed by tab identity and scoped to a plugin revision and workspace. These rows remain outside the disk index. Sidebar prompt errors return to their originating input through the worker event acknowledgement.

Folder commands inspect the entire subtree. Native confirmation covers every removal and every rename affecting files outside the grant. Beam releases the workspace lock during the dialog and rechecks the grant and subtree before committing. Only workspace-relative folder changes and ID mappings for permitted files go to the worker.

File trees can opt into a separate host-only attachment index. Native scans record visible names and revisions outside the extension grant for these trees. Beam handles preview, reveal, external copies and internal attachment moves. Image tabs use an opaque plugin argument to mount the shared sidebar. The host keeps image paths and bytes out of worker messages and tracks open images through file and folder changes. Folder moves check both workspace directories, reject cycles and collisions, and reuse the folder rename notifications to remap open documents. External copies check the workspace token, write access, destination folder, filename and byte limit. Moves use the same revision and destination checks for every file type. The host and worker select sources from separate indexes and share the native operation that refuses to replace an existing file. The plugin and its tools keep the same extension grant. Sidebar renames validate the indexed source and revision and refuse to overwrite another file. After a user edits an extension, the new extension determines whether the file appears in the plugin index or the host attachment index. When a tree enables attachment removal, Beam confirms the path and checks the host index, write access and file revision before moving the file to the system Trash.

Scanning skips symlinks and Windows reparse points. Only Markdown files up to 256 KiB are content indexed. Commands read and write up to 8 MiB of UTF-8 or binary data at a time. Native writes check the content revision and stage replacements in the destination directory. Moves preserve bytes and refuse collisions. File IDs can change when a path changes.

The structured Markdown API separates YAML front matter from body text. It indexes tags and verifies that editing tags preserves unrelated YAML values. The raw Markdown API remains available. Plugins can create a child directory under a scanned parent.
