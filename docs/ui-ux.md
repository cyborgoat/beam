# UI and UX

Beam’s identity centers on a dotless five-ray scattered light beam: full-color on a dark squircle for the [app icon](../src-tauri/icons/icon.png), a pure-alpha template glyph for the macOS menu bar ([trayTemplate@2x.png](../src-tauri/icons/trayTemplate@2x.png)), and a quiet, background-free muted mask inside the launcher search bar.

Beam defaults to System theme (follows the OS appearance). Dark uses calm neutral charcoal-gray surfaces with soft blue accents reserved for focus, selection indicators, and primary actions. Light uses clean neutral off-white surfaces with subtle gray contrast. The launcher search bar, results dropdown, and Actions popover share a unified translucent frosted-glass surface with hairline inset borders.

## Design tokens

The [stylesheet](../src/styles.css) is the source for theme values. The [native window](../src-tauri/tauri.conf.json) is transparent. The search bar, dropdown, and Actions menu provide their own translucent glass surfaces, hairline borders, and shadows.

| Dark theme role | Color |
| --- | --- |
| Window canvas | `#16171A` |
| Sidebar | `#191A1E` |
| Panel | `#1E2024` |
| Translucent launcher surface | `rgb(28 30 34 / 84%)` |
| Raised surface | `#27292F` |
| Primary text | `#F2F3F5` |
| Secondary text | `#989CA6` |
| Accent | `#8CB4F8` |
| Keyboard focus | `#A8C7FA` |
| Selected row | `#2D313A` |

Use Geist Sans (self-hosted via the `geist` package) with a light weight scale and Lucide icons. Use 6 px radii for keycaps, 9 px for controls and icon tiles, 10 px for rows, and 14 px for panels and the search field. The 696 px-wide window fits the visible content up to 472 px tall. Let long result and folder lists scroll within their panels. Truncate long paths visually and keep the full path available in the tooltip.

## Views and states

- **Search** opens automatically when Beam launches (unless started with `--background` / `--hidden`) and summons centered on the display under the cursor (including across macOS Spaces and over full-screen apps). Esc, the global shortcut, or clicking away hides it until the next summon. The empty state is a standalone translucent bar; the muted, background-free scattered-beam glyph anchors the left edge beside the “Search Beam…” placeholder, and the Search scope button opens Settings at Search Scope. Typing expands the single unified frosted-glass shell downward (`launcher-shell`) with a GPU-composited entrance, keeping prior results visible between keystrokes so the dropdown height stays stable, with `All`, `Apps`, and `Files` scope pills, a priority-ranked list with a left-aligned label and subtle divider above each result group, plus an icon, name, and short category label on indexed rows, and an instant neutral selection highlight. A pinned **Web** row stays visible under the scrolling local results and offers **Search Web** (Google in the default browser) for the query, or **Open** when the query looks like a URL (`https://…` or `example.com`), with a `⌘↵` / `Ctrl+↵` hint.
- **Result icons** use the native app or folder artwork, or the default opener’s icon for a file. Show a question mark when artwork is unavailable. Icons are decorative, and their asynchronous loading leaves row dimensions and keyboard focus stable.
- **Settings commands** work in All and Apps. Use `settings` or `hotkeys` for General, `theme` for Appearance, `indexing` for Search Scope, `plugins` for the catalog and `version` for About. Type a plugin name with `settings` or `configure` to open its Settings tab. Disabled plugins remain configurable.
- **Settings** opens from the menu bar or tray in a resizable `840×640` window (`740×540` minimum) with a searchable sidebar and compact, borderless groups on a plain canvas. While Settings is open, Beam shows in the macOS Dock and the Windows taskbar so the window is easy to find among other apps; closing Settings returns to tray-only. Groups use Title Case labels, title-only rows (no subtitle annotations), denser ~36px rows, and inset dividers that stop short of the group edges. **General** stacks **Hotkeys** (Open Beam plus launcher shortcuts; click a shortcut field to record, with **Reset defaults** in the page header), **Startup** (Open at login and Default terminal), and **Help** (Tutorial and Updates). **Appearance** presents a three-column Theme picker (Dark, Light, System) with mini search-bar previews and an Opacity slider for the launcher. **Search Scope** groups a live Index Overview (status pill and watched folder / app / file counts), Result Types (preset checkboxes, removable custom extension chips, and a **Search all file types** switch), and Watched Folders with **Add folder** and **Reset defaults**.
- **Tutorial** is a compact tip panel docked under the search field on first install (and when replayed from **Settings… → General → Help → Tutorial**). The search bar and results stay interactive so users can practice typing, navigating, and opening Actions while the tip advances (auto-advance on a typed query or when Actions opens). The final step points to **Settings…** in the menu bar or tray and to the folder button on the right of the search bar for Search Scope. **Skip** or **Done** marks the tour complete; `Esc` keeps normal launcher behavior. Hiding Beam mid-tour shows the tip again on the next summon.
- **Actions** is a searchable non-modal panel anchored above the footer (shared by root search and plugin views). It shows the selected item’s name, grouped actions with icons and shortcut keycaps (`Open`, `Reveal in Finder`/`File Explorer`, `Open in Terminal` for files and folders, `Copy Path`, `Copy Name`, and `Search Scope…`), and a live `Search for actions…` filter input. Shortcut chords work while the panel is open, and Enter runs the highlighted action. Copying displays an inline toast in the subbar. A reindex that removes the item from the results dismisses the panel.
- **Plugin views** replace the root search field when a plugin command returns `OpenView`. The top bar keeps a back control (`Esc` pops), an in-view filter input, and an optional right-side filter popover anchored inside the 696px shell. List rows can show priority rings, date meta, and accessory chips; forms and detail screens reuse Beam tokens. The footer shows a command pill on the left and the same primary action + Actions trigger pattern as root search.
- **Feedback** distinguishes indexing, searching, empty results, and errors. Show errors above the footer in panels or as a compact alert in the collapsed bar. Give disabled controls a distinct style and respect reduced motion for progress indicators.

## Keyboard and focus

| Input | Behavior |
| --- | --- |
| Global shortcut | Summon Beam and select the current search text |
| ↑ / ↓ or Ctrl+P / Ctrl+N | Move the highlight with focus in the search field |
| Enter | Open the highlighted result |
| ⌘Enter / Ctrl+Enter | Search the current query in the default browser (Google), or open a typed URL |
| ⌘K / Ctrl+K | Toggle the highlighted result's searchable Actions panel |
| ⇧⌘R / Ctrl+Shift+R | Reveal the highlighted result in Finder / File Explorer |
| ⇧⌘C / Ctrl+Shift+C | Copy the highlighted result's full path |
| Escape | Close Actions, clear the query, hide Beam, or cancel shortcut recording |
| Click / double-click on a row | Highlight / open the result |

The search input exposes its expansion state, listbox, and active option to assistive technology. Keep the keyboard focus treatment distinct from a selected row. Return focus to the search input after dismissing Actions. Keep index status and errors available to assistive technology.

Use [Base UI Menu](https://base-ui.com/react/components/menu) for menu semantics and keyboard navigation. The [coss UI Command examples](https://coss.com/ui/docs/components/command) informed the compact layout and shortcut treatment.

## Plugins

**Plugins** opens the selected registry. Choose **Change registry** to save a custom HTTPS catalog URL or clear it to restore the default. Select a plugin to open its **Overview** with previews, usage examples, commands, permissions, and Install or Update. Installed sidebar entries and **Configure Plugin** open **Settings** directly. Choose **Install from File…** on the Plugins page to install a downloaded `.beam-plugin` or legacy ZIP package. **Plugin Load Issues** appears here when a plugin fails to load.

Calculator and Quicklinks have offline overviews. Each plugin Overview features one compact, centered Beam search example with selectable text. Additional examples appear in simple rows below it. Calculator shows the formatted result, Quicklinks shows the destination, and plugins can supply a sample value, task or excerpt. Calculator keeps the editable formatting preview in Settings. Quicklinks adapts to saved links. It uses the current Wikipedia shortcut, then falls back to another enabled template, a custom search or a website. When no link is usable, the Overview explains how to set one up. The example respects inline arguments, prompting, name matching and aliases. Installed plugins use their manifest’s `searchExample`, catalog examples or the first available command, in that order. **Create Quicklink** opens a blank draft. The Settings link below starter templates opens the full manager. Inside a draft, use **Add search parameter** and edit the example term to preview the encoded URL. The icon grid supports search, arrow keys, Enter and Escape. GitHub, Google, YouTube and Wikipedia templates open editable drafts. Saving a draft adds the link.

When a plugin ID moves between registries or comes from a local package, Beam asks before replacing it and explains that saved data will be reused. Cancel leaves the installed plugin unchanged.

Every installed plugin has **Reset to Defaults** in its Settings tab. Confirm to enable the plugin and restore settings and aliases. Saved data and files are kept. **Uninstall** keeps data by default and offers permanent deletion. The overview stays open with confirmation and an Install button when the plugin is in the catalog. **Restore Bundled** removes an override and keeps the bundled copy and saved data. Built-ins cannot be removed. Disabling Quicklinks retains saved links. The All scope shows Beam commands first, followed by applications, folders, and files. Within a category, exact names and prefixes rank above weaker matches. Instant answers and explicit aliases lead the command results. The web action stays pinned at the bottom. Calculator uses Enter to copy and leaves the launcher open by default. An explicit invalid expression shows a message with its primary action disabled. The web shortcut remains available. Plugin commands such as **My Todos** open an in-launcher plugin view instead of leaving Beam.

Plugin text fields, selects, and command aliases share a right-hand control column. Commands in enabled plugins stay searchable by name. Adding an alias gives the command a launcher shortcut, and clearing the field removes the shortcut.

Parameterized Quicklinks accept an inline argument after the alias, or switch the search field into argument entry when prompting is enabled. Enter opens the encoded URL and Escape restores the previous query and selection. A changed or unavailable link requires reopening the command.

In **My Todos**, click a row to select it or double-click it to open details. The checkbox toggles completion. Completed tasks move to **Completed** by default, and **All Tasks → Show Completed** controls their visibility. Enter opens details by default and follows any saved **Primary Enter action** preference.

| Shortcut in Todo | Action |
| --- | --- |
| Enter on task details | Edit task |
| ⌘N / Ctrl+N | Add todo |
| ⌘E / Ctrl+E | Edit task |
| ⌘Enter / Ctrl+Enter | Toggle completion in the list or details, or save a form |
| ⌘⇧D / Ctrl+Shift+D | Open delete confirmation |
| Esc | Dismiss a popup or return to the previous screen |

The delete dialog names the task and starts on **Cancel**. Returning to the list restores the query, filter, and selected task. If the selected task leaves the visible results, the highlight moves to the nearest row.
