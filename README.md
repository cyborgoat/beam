<p align="center">
  <img src="src-tauri/icons/icon.png" width="112" height="112" alt="Beam app icon">
</p>

<h1 align="center">Beam</h1>

<p align="center">
  <a href="https://github.com/x21labs/beam/releases"><img src="https://img.shields.io/badge/GitHub-Releases-0F766E?style=flat-square&amp;logo=github" alt="GitHub Releases"></a>
  <a href="docs/releases.md"><img src="https://img.shields.io/badge/Platforms-macOS%20%7C%20Windows-334155?style=flat-square" alt="Platforms: macOS and Windows"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-334155?style=flat-square" alt="MIT license"></a>
</p>

<p align="center">Beam is a free, open-source keyboard launcher for macOS and Windows. Launch apps, search local files offline and run commands from one search bar.</p>

<p align="center">
  <a href="#download"><strong>Download Beam</strong></a> ·
  <a href="https://beam.x21labs.com/docs/install">Getting started</a> ·
  <a href="https://beam.x21labs.com/plugins">Plugins</a> ·
  <a href="#beam-ai">Beam AI</a>
</p>

<p align="center">
  <a href="https://beam.x21labs.com/launcher/beam-demo.mp4">
    <picture>
      <source media="(prefers-reduced-motion: reduce)" srcset="apps/website/public/launcher/beam-demo-poster.webp">
      <img src="docs/media/beam-demo.gif" width="800" alt="Beam calculates a total, finds Project Brief.pdf with a file filter and copies its path from Actions.">
    </picture>
  </a>
</p>

<p align="center"><a href="https://beam.x21labs.com/launcher/beam-demo.mp4">Watch the 11-second tour</a> · <a href="https://beam.x21labs.com/examples/documents.mp4">Preview PDFs and Markdown in 6 seconds</a></p>

## What can I do with Beam?

Press **Option+Space** on macOS or **Alt+Space** on Windows to open Beam. Start typing, use the arrow keys to choose a result and press **Enter**.

| Task | Try it in Beam |
| --- | --- |
| Find a downloaded PDF | Type `invoice ext:pdf in:downloads`. Replace `invoice` with part of the file name. |
| Check a file before opening it | Press Shift+Space to preview a PDF, image, text file or source code. |
| Start a terminal in a project | Select a folder, press Command+K on Mac or Ctrl+K on Windows and choose **Open in Terminal**. |
| Calculate and copy a result | Type `2 * (3 + 4)` and press Enter to copy `14`. |
| Search a website | On a fresh install, type `wiki lunar eclipse` to search Wikipedia with Quicklinks. |
| Keep a command close at hand | Choose **Pin to Favorites** in Actions. Clear the search field to see it. |

Local file search works offline and matches names and paths. You choose which folders and file types Beam indexes. See the [file search guide](https://beam.x21labs.com/docs/file-search), [keyboard shortcuts](#usage) and [plugin directory](https://beam.x21labs.com/plugins).

## Beam AI

Ask Beam AI to plan tomorrow’s work. In this [14-second demo](https://beam.x21labs.com/ai/todos.mp4), Beam proposes three tasks. Select just two and Beam adds them to your work list.

<p align="center">
  <a href="https://beam.x21labs.com/ai/todos.mp4">
    <picture>
      <source media="(prefers-reduced-motion: reduce)" srcset="apps/website/public/ai/todos-poster.webp">
      <img src="docs/media/review-tasks.gif" width="720" alt="Beam AI proposes three tasks. The user deselects printing and applies the other two changes.">
    </picture>
  </a>
</p>

Type `@` in a chat to choose an enabled plugin or action. In a plugin’s Quick AI panel, choose `@current` to reference a saved task or note. Undo supported changes during the same session. Attach UTF-8 text files with the paperclip or drop them into the chat. Sent files stay with the conversation and are shared with your configured model on follow-ups.

Open **Settings → Beam AI** to connect an OpenAI-compatible model or disable Beam AI. Use `ai` for a quick question. The **…** menu opens chat history or moves the conversation into a separate window. Beam archives inactive chats after three days by default. Pin a chat to keep it in Recent or change the interval in **History & privacy**. In a plugin with AI tools, choose **Quick AI** or press ⌘J / Ctrl+J to chat alongside your work.

To let a tool-capable model work with enabled plugins, open **Settings → Beam AI → Tools** and switch on **Allow agent tool calls**. Choose which plugins are available with one switch per plugin. You can inspect proposed edits, choose which to apply and revoke access at any time. See the [setup guide](docs/ai-chat.md) and [privacy FAQ](docs/faq.md#what-can-an-ai-model-see).

## Download

Get Beam from the [download page](https://beam.x21labs.com/#download) or [GitHub Releases](https://github.com/x21labs/beam/releases).

- **macOS** — Choose the Apple silicon or Intel `.dmg` for your Mac. Drag Beam into Applications, eject the disk image and open Beam from Applications.
- **Windows** — Download the x64 `.exe` and run the installer.

Beam is under development. The macOS build is signed ad hoc and isn’t notarized. The Windows installer is unsigned. See the [installation guide](https://beam.x21labs.com/docs/install) for help with Gatekeeper, SmartScreen and your first search.

## Installation from source

Install Node.js 22.12 or newer, the pnpm version in [package.json](package.json), Rust, and the [Tauri system prerequisites](https://v2.tauri.app/start/prerequisites/). From the repository root, run:

```sh
pnpm install --frozen-lockfile
pnpm tauri dev
```

Beam opens the search bar when it launches. Clicking away clears search and hides Beam. Open plugins resume when you summon Beam again. To keep a plugin visible while switching apps, click the padlock beside **Actions**. Beam remembers the choice for each plugin. Press Esc or choose Back to return to empty search. Pass `--background` or `--hidden` to start quietly in the tray only. In the installed app, turn on **Settings… → General → Startup → Open at login** to start Beam in the tray when you sign in. On first install, Beam also shows a short interactive tip under the search field; replay it anytime from **Settings… → General → Help → Tutorial**.

## Usage

Type an app name such as `Calculator`, use the arrow keys to highlight a match, and press Enter to open it. File and folder results show the parent path below the name. Hover to see the full path, click once to open the file or folder, or right-click for Actions. Beam finds installed apps automatically and searches your personal folders. Use **Settings… → Search Scope** or **Actions → Search Scope…** to manage watched folders and file types.

Choose **Quick AI** on the right of the search bar or press **Tab**. Your search becomes an editable draft. Press Enter to send it.

| Action | macOS | Windows |
| --- | --- | --- |
| Show or hide Beam | Option+Space | Alt+Space |
| Move between results | ↑ / ↓ | ↑ / ↓ |
| Open the selected result | Enter | Enter |
| Preview the selected file | Shift+Space | Shift+Space |
| Search the query in your browser | Command+Enter | Ctrl+Enter |
| Open the searchable Actions panel | Command+K | Ctrl+K |
| Reveal in Finder / File Explorer | Shift+Command+R | Ctrl+Shift+R |
| Copy path | Shift+Command+C | Ctrl+Shift+C |
| Open in Terminal | Shift+Command+T | Ctrl+Shift+T |
| Go back from a plugin search, Quicklink prompt or Actions with an empty field | ⌫ | Backspace |
| Dismiss Actions, clear search, or hide Beam | Esc | Esc |

Type `beam settings`, `appearance`, `search scope`, `plugins`, or `about` in Beam and press Enter to jump to that Settings page. Try `calculator settings` or `configure quicklinks` to manage a specific installed plugin, even when disabled. Beam ranks results automatically. Explicit aliases and instant answers stay first, and Search Web stays pinned at the bottom. **About** shows the installed version, a desktop update check and GitHub links for x21labs and cyborgoat.

**Best Match** highlights the first strong result. Beam shows strong matches for apps, commands, folders and files in that order. Try `vsc` for Visual Studio Code, `msg` for Messages or `chrome` for Google Chrome. A loose fuzzy match or a keyword alone comes after clear matches. Each command shows its source beside the result type.

**All** shows up to 20 apps, 20 ordinary commands, 10 folders and 10 files. Switch to **Files** for a longer list. Add parent folders in either order, such as `holiday memories images` or `images holiday memories`, to find `Holiday Memories/Images` even if it was missing from the shorter search. Manage learning and clear local history in **Settings → General → Search Ranking**.

If the global launcher shortcut is occupied, Beam tries the same combination with Shift. For files and folders, use **Actions** to open or reveal a result, copy its path or name, or jump to **Search Scope…**. For plugin commands, use **Actions** to run the command, pin or unpin it, or configure the plugin.

**Open in Terminal** starts in the selected folder or the folder containing a selected file. Set your **Default terminal** in **Settings → General → Startup**. Beam supports Apple Terminal, Alacritty, and Warp on macOS, and Windows Terminal, Command Prompt, Alacritty, and Warp on Windows. **Automatic** uses Apple Terminal on macOS and prefers Windows Terminal on Windows, with Command Prompt as a fallback. When using Windows Terminal, configure PowerShell or a WSL distribution as its default profile to use that shell from Beam.

## Favorites, filters and previews

Choose **Actions → Pin to Favorites** on an app, file, folder or command. Clear the search field to see your favorites, newest first. Choose **Unpin from Favorites** to remove one. Pinned commands open without saving the arguments you typed.

Combine keywords and filters in any order. Try `invoice ext:pdf in:downloads`, `type:folder projects` or `type:image modified:today`. Folder filters match a parent folder name or a slash-separated path. Use `modified:yesterday` or a local date such as `modified:2026-12-15`. Supported types are `app`, `folder`, `file`, `document`, `text`, `image`, `audio`, `video` and `archive`. Your search scope and enabled file types still apply.

Press **Shift+Space** for the highlighted file, or **Space** after moving the selection with the arrow keys. **Actions → Preview** does the same. Beam displays UTF-8 text and code up to 128 KiB, plus common images and PDFs up to 16 MiB. Use Space or Esc to return and Enter to open.

## Features and settings

- **Unified expanding launcher with grouped results.** Typing expands the translucent search bar into a single shell and organizes matches by category (`Applications`, `Folders`, `Documents`, `Text & Code`, `Images`, `Audio & Video`, `Archives`) with item counts and native app or file-opener icons.
- **Searchable Actions panel and quick shortcuts.** Press `Command+K` (`Ctrl+K` on Windows) to open the anchored Actions panel and filter actions by typing, or trigger **Reveal** (`Shift+Command+R` / `Ctrl+Shift+R`) and **Copy Path** (`Shift+Command+C` / `Ctrl+Shift+C`) directly with inline toast confirmation. Every query keeps a pinned **Search Web** row under the scrolling results (Google in your default browser); press `Command+Enter` / `Ctrl+Enter`, or open a typed URL such as `example.com`.
- **Ready out of the box.** On first launch, Beam indexes installed apps plus Desktop, Documents, Downloads, Pictures, Music and Videos (Movies on macOS) where available. An interactive tip appears so you can practice search and Actions without leaving the launcher.
- **Custom search scope and file types.** In **Settings → Search Scope**, paste a path or browse for a folder. Edit or remove any file search folder. The same list shows automatic app folders, controlled by **Result Types → Applications**. Use **Result Types** to enable file categories, add extensions such as `.sketch` or `.blend`, or search all file types.
- **Keep search results current.** Beam detects apps added to or removed from Applications folders on macOS and Start Menu folders on Windows while it runs. In personal folders, Beam searches names and paths at every depth, respects ignore rules, and watches for additions, moves, renames, and deletions. Use **Refresh** for a full scan on demand.
- **Make the launcher yours.** Open **Settings…** from the menu bar or tray to click directly on the global hotkey field and record a new shortcut in a live recording dialog, switch between Dark, Light, and System themes, enable **Open at login**, and configure Search Scope. Beam persists all settings across restarts.

## Built-in plugins

Open **Settings → Plugins → Installed** to enable or disable plugins, open an overview, or use **⋯** for settings and management. Plugin overviews show packaged screenshots offline and summarize current preferences with an **Edit Settings** link. Built-ins have a small badge. Select an installed plugin in the Settings sidebar to open its own Settings page, or use **Actions → Configure Plugin**. Use **Registry** to browse packages or change the catalog URL through Registry settings.

- **Calculator** evaluates arithmetic like `2 * (3 + 4)` as you type. Press Enter to copy the answer. Use `=` or `calc` to request an explicit calculation. Customize the prefix, alias, automatic detection, and errors. Preview decimal places and separators in Settings. Expressions use a period for decimal input. Choose whether to copy the raw result, the displayed number, the expression, or both, and whether to hide Beam after copying.
- **Quicklinks** let you launch a website by name. On a fresh install, type `wiki lunar eclipse` and press Enter to search Wikipedia. Click **Add Quicklink** and enter a name and an HTTP or HTTPS address. For a site search, use a URL such as `https://github.com/search?q={query}`. Select the link, press Enter, type your search term, then press Enter to open it in the browser. Escape returns to the original search. Give the link an alias like `gh` to type `gh beam` directly. Choose an icon from the searchable grid or upload a static PNG, JPEG, or WebP up to 512 KB and 2048 × 2048 pixels. Each link has an optional prompt and individual switch. Configure name, domain, and fuzzy matching on the Quicklinks page.
Try the examples from Calculator’s Overview in Beam, or edit a calculation in its Settings preview. In Quicklinks, start from a search template and preview the destination before saving. Both plugins come with Beam.

## Downloadable plugins

Updated plugins can show a multi-day agenda, recover unfinished edits, generate passwords in masked fields and let you select a screen color. See the [SDK controls](docs/plugin-developer-guide.md#workspace-views-and-controls).

Plugins can schedule local reminders. Leave Beam running in the tray to see reminders in the top-right corner, even when the launcher is hidden. You can open the item, snooze for ten minutes or dismiss it.

Try the [interactive starter](https://beam.x21labs.com/docs/build-a-plugin), then create your own plugin with `pnpm create @x21labs/beam-plugin my-plugin`. Follow the [first command tutorial](docs/plugin-developer-guide.md#write-your-first-command) to build and install it using your existing Beam app.

In a supported editor, choose **Pop Out** or press **⌘⇧Enter** (Windows **Ctrl+Shift+Enter**) to move your draft into a resizable window. Use **+** to start another tab or the magnifying glass to open a document. Beam keeps the launcher available while you work.

If a command crashes or stops responding, use **Restart Plugin** to reopen it. Check whether the last action took effect before repeating it. **Plugin Settings** opens its configuration.

For plugins that use online services, open **Settings → Plugins**, select the installed plugin and allow each domain you trust. **Disconnect** removes that connection. See the [view and connection guide](docs/plugin-developer-guide.md#workspace-views-and-controls) for SDK capabilities.

Open an installed plugin’s **Commands** tab to edit aliases. Plugins that support subcommands show a main alias and editable synonyms. Type the main alias in Beam to see the available commands. Pick a result or type a subcommand followed by any arguments.

Use **Check for Updates** in **Settings → Plugins** to refresh the list. Choose **Update** for one plugin or **Update All** for every installed plugin with a newer semantic version. Beam downloads up to three plugins at once and validates each package before installation. Check the overview for permissions before installing. A replacement with the same ID can reuse saved data, including when you change sources. To start fresh, uninstall and choose to delete saved data first.

Browse [available plugins](https://beam.x21labs.com/plugins) in the catalog or choose **Plugins → Install from File…** to install a local `.beam-plugin` package. Each package documents its commands and shortcuts.

Enabled plugins and Quicklinks share one set of aliases. Disabling an item frees its alias and keeps the saved value. If another item takes the alias, choose **Fix alias** in Installed to edit the saved shortcut before enabling the plugin again. Subcommands only need to be unique within their group. Matching ignores case. **Reset to Defaults** enables the selected plugin and restores its settings and command defaults, including aliases. Quicklinks restores Wikipedia with the alias `wiki`, enables all saved links and clears other link aliases. Saved links, icons, and prompts are retained. Plugin authors can follow the [grouped alias migration guide](docs/plugin-developer-guide.md#migrate-an-existing-plugin).

## Development

Run these commands from the repository root.

| Command | What it does |
| --- | --- |
| `pnpm build:plugins` | Run the [catalog packager](docs/plugin-developer-guide.md#local-development) from a trusted checkout selected by `BEAM_PLUGINS_DIR`. Install its dependencies first. |
| `pnpm build` | Type-check and build the desktop frontend without a plugin checkout |
| `node --test tests/*.test.mjs` | Check launcher result ordering and platform shortcuts with Node.js 24 or later |
| `cargo test --manifest-path src-tauri/Cargo.toml` | Run Rust tests |
| `pnpm tauri build` | Build installers for the host platform |
| `cargo run --manifest-path src-tauri/Cargo.toml -- --export-bindings` | Regenerate the TypeScript IPC bindings |

For changes, open a pull request and run the frontend build and Rust tests locally. To report a bug, [open an issue](https://github.com/x21labs/beam/issues) with your OS and steps to reproduce.

## Project documentation

Browse the [Beam documentation](https://beam.x21labs.com/docs) or start with the [Quickstart](docs/quickstart.md), [configuration guide](docs/configuration.md), [SDK guide](docs/sdk.md) or [contributor guide](docs/development.md).

- [Architecture](docs/architecture.md) covers Tauri, search, indexing, and persistence.
- [Plugin developer guide](docs/plugin-developer-guide.md) covers hot-swappable plugins, the SDK, and [standalone examples](https://github.com/x21labs/beam-plugins/tree/main/examples).
- [UI and UX](docs/ui-ux.md) records the visual and keyboard conventions.
- [FAQ](docs/faq.md) covers platform support, shortcuts, offline use and local search history.
- [Releases](docs/releases.md) explains how pushing a version tag starts the installer builds and publishes them to GitHub.

## License

[MIT](LICENSE) © 2026 x21labs.
