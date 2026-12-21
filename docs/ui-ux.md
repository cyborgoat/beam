# UI and UX

Beam’s identity centers on a dotless five-ray scattered light beam: full-color on a dark squircle for the [app icon](../src-tauri/icons/icon.png), a pure-alpha template glyph for the macOS menu bar ([trayTemplate@2x.png](../src-tauri/icons/trayTemplate@2x.png)), and a quiet, background-free muted mask inside the launcher search bar.

Beam defaults to System and follows the OS appearance. Dark uses charcoal surfaces, fog-gray text and silver controls. Light keeps the blue accent. Primary actions and checked switches use the accent fill. Active search scope pills use a soft tint. Errors and destructive actions use a muted rose tint. Index status pairs a label with a checkmark, spinner or alert icon.

## Design tokens

The [stylesheet](../src/styles.css) defines the palette. The [native launcher window](../src-tauri/tauri.conf.json) is transparent. The launcher, Actions menu and filter popover blur and softly desaturate the background. The opacity slider defaults to 95%. App and plugin artwork, file previews, syntax highlighting and plugin-provided colors retain their original colors.

| Role | Dark | Light |
| --- | --- | --- |
| Window | `#151515` | `#F7F9FC` |
| Launcher base | `#1A1A1B` | `#FFFFFF` |
| Sidebar | `#19191A` | `#F0F4F9` |
| Panel | `#202021` | `#FFFFFF` |
| Raised surface | `#29292B` | `#EDF1F7` |
| Primary text | `#F2F2F3` | `#17202E` |
| Secondary text | `#A1A1A6` | `#556377` |
| Selected row | `#363638` | `#E1E8F3` |
| Accent | `#D4D4D8` | `#3160BA` |
| Error text | `#F07178` | `#B83B45` |

Use Geist Sans (self-hosted via the `geist` package) with a light weight scale and Lucide icons. Use 6 px radii for keycaps, 9 px for controls and icon tiles, 10 px for rows, and 14 px for panels and the search field. The 696 px-wide window fits the visible content up to 472 px tall. Let long result and folder lists scroll within their panels. Truncate long paths visually and keep the full path available in the tooltip.

## Views and states

- **Search** opens automatically when Beam launches (unless started with `--background` / `--hidden`) and summons centered on the display under the cursor (including across macOS Spaces and over full-screen apps). Esc, the global shortcut, or clicking away hides it until the next summon. The empty state is a standalone translucent bar; the muted, background-free scattered-beam glyph anchors the left edge beside the “Search Beam…” placeholder, and the Search scope button opens Settings at Search Scope. Typing expands the single unified frosted-glass shell downward (`launcher-shell`) with a GPU-composited entrance, keeping prior results visible between keystrokes so the dropdown height stays stable, with `All`, `Apps`, and `Files` scope pills, a priority-ranked list with a left-aligned label and subtle divider above each result group, plus an icon, name, and short category label on indexed rows, and an instant neutral selection highlight. A pinned **Web** row stays visible under the scrolling local results and offers **Search Web** (Google in the default browser) for the query, or **Open** when the query looks like a URL (`https://…` or `example.com`), with a `⌘↵` / `Ctrl+↵` hint.
- **File and folder results** show the parent path under the name. Long paths truncate from the left to keep the nearest folders visible. Hover over the row for the full path.
- **Result icons** use the native app or folder artwork, or the default opener’s icon for a file. Show a question mark when artwork is unavailable. Icons are decorative, and their asynchronous loading leaves row dimensions and keyboard focus stable.
- **Settings commands** work in All and Apps. Use `beam settings` or `hotkeys` for General, `theme` for Appearance, `indexing` for Search Scope, `plugins` for the catalog and `version` for About. Type a plugin name with `settings` or `configure` to open its Settings tab. Disabled plugins remain configurable. Each result uses its matching Settings section icon or plugin icon.
- **Settings** opens from the menu bar or tray in a resizable `840×640` window (`740×540` minimum) with compact, borderless groups on a plain canvas. The sidebar matches settings by section, row label and keyword. While Settings is open, Beam shows in the macOS Dock and the Windows taskbar so the window is easy to find among other apps; closing Settings returns to tray-only. Groups use Title Case labels, title-only rows (no subtitle annotations), denser ~36px rows, and inset dividers that stop short of the group edges. **General** stacks **Hotkeys** (Open Beam plus launcher shortcuts; click a shortcut field to record, with **Reset Hotkeys** in the page header), **Search Ranking** (learning and local history), **Startup** (Open at login and Default terminal), and **Help** (Tutorial). Check for desktop updates from **About** or the tray menu. In development, **Open at login** shows the current registration with a disabled switch and a hint to use the installed app. **Appearance** presents a three-column Theme picker (Dark, Light, System) with mini search-bar previews and an Opacity slider for the launcher. **Search Scope** shows live index counts, then **Search Folders** and **Result Types**. A single scrollable list shows each directory once. Compact rows keep the folder name visible and truncate long paths from the left. Hover to see the full path. File search folders have edit and remove controls. **Applications** in **Result Types** controls the **Apps · Automatic** rows. Add and edit share a path field with a native picker, inline validation and explicit Save or Cancel. Removing a row takes effect immediately. **Reset to Defaults** asks for confirmation before replacing the list.
- First launch and **Reset to Defaults** include Desktop, Documents, Downloads, Pictures, Music and Videos (Movies on macOS) where available. On Windows, **Browse Roaming** in the folder editor opens a picker for an app subfolder. Nested folder rows identify overlapping parents. A media hint links to **Result Types** when the matching filter is off. Presets, custom extensions and **Search all file types** stay independent of the folder list.
- **Best Match** highlights the first strong result below explicit aliases and instant answers. Beam groups strong matches by applications, commands, folders and files, then shows weaker matches in the same sequence. Titles use the available row width first. A distinct command source appears beside the title in muted text, and descriptions use the remaining space. Hover over a truncated title to see it in full. Enter opens the highlighted result. **All** shows up to 20 apps, 20 ordinary commands, 10 folders and 10 files. **Files** expands the indexed list to 50.
- **General → Search Ranking** lets users pause learning from opened items and remembering search preferences independently. Both start enabled. A confirmation dialog protects **Clear search history**. Learning can decide which equally strong indexed result in a group becomes Best Match.
- **Tutorial** appears in a panel docked under the search field on first install (and when replayed from **Settings… → General → Help → Tutorial**). The panel reserves at least 276px of height for a 22px heading, 16px instructions, shortcut keys, and navigation. The search bar and results stay interactive so users can practice typing, navigating, and opening Actions while the tip advances (auto-advance on a typed query or when Actions opens). The final step points to **Settings…** in the menu bar or tray and to the folder button on the right of the search bar for Search Scope. **Skip** or **Done** marks the tour complete; `Esc` keeps normal launcher behavior. Hiding Beam mid-tour shows the tip again on the next summon.
- **Actions** is a searchable non-modal panel anchored above the footer (shared by root search and plugin views). It shows the selected item’s name, grouped actions with icons and shortcut keycaps (`Open`, `Reveal in Finder`/`File Explorer`, `Open in Terminal` for files and folders, `Copy Path`, `Copy Name`, and `Search Scope…`), and a live `Search for actions…` filter input. Arrow keys keep the highlighted action in view and Enter runs it. Shift+Space opens Preview for a file while plain Space types in the filter. Copy and favorite confirmations appear in the subbar during a search and in the search field when the query is empty, even after the last favorite is removed. A reindex that removes the item from the results dismisses the panel.
- **Plugin views** replace the root search field when a plugin command returns `OpenView`. Clicking outside an open plugin, including Quick AI, leaves it visible and gives the other app focus. The global shortcut refocuses the current session, or hides it if focused. Opening another window from the launcher successfully clears the search, selection, scope and plugin stack. A tab transfer carries the draft into the new window. Other handoffs preserve unsaved work for the next summon. The top bar keeps a back control (`Esc` pops), an in-view filter input, and an optional right-side filter popover anchored inside the 696px shell. List rows can show priority rings, date meta, and accessory chips; forms and detail screens reuse Beam tokens. The footer shows the command name on the left and the primary action and Actions trigger on the right. When a list declares the standard creation shortcut as its primary action, that shortcut stays visible beside the selected row’s Enter action.
- **Document editors** keep the title and body on one writing surface. Preview actions appear in the header. An optional tag field accepts Enter or comma to complete chips and suggests existing values. The destination and word count sit above the footer. Compact forms pair 32 px controls and give dates and tags a full row. Empty dates show **Choose date** until the native editor receives focus. Detail views can show compact metadata above the body. Enter moves from the title to the body, and ⌘S or Ctrl+S saves.
- **Resizable plugin views** grow with the content until they reach their height limit. Longer content scrolls above the fixed footer. Drag the center grip vertically or focus it and use the arrow keys. Double-click or press Enter to restore automatic sizing. Beam remembers the height separately for each plugin.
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
| Backspace | Go back one level from a plugin list, detail view, Quicklink prompt, Actions or filter menu when its search field is empty. After deleting text, release the key and press again. Plugin forms and the main search keep normal editing behavior. |
| Click a file or folder | Open it immediately |
| Right-click a local result | Show Actions for that result |
| Click / double-click an app, command or web result | Highlight / open the result |

Use [platform shortcuts](plugin-developer-guide.md#platform-shortcuts) for plugin actions and their keycaps. In lists, detail views and Actions, ⌘⌫ on macOS or Delete on Windows requests deletion of the current item when supported. A nonempty search field keeps its editing keys. Selected text takes priority over copying the item. Confirmation opens on Cancel. In Quicklinks settings, focus a saved link's controls to edit, duplicate or delete that link.

The search input exposes its expansion state, listbox, and active option to assistive technology. Keep the keyboard focus treatment distinct from a selected row. Selecting a result returns keyboard focus to the search field. Closing Actions, a filter, a prompt or a preview restores focus to the underlying view. Leaving a plugin returns to the highlighted launcher result and selects the previous query so typing replaces it. Keep index status and errors available to assistive technology.

If Enter arrives before search results, Beam waits for the current response and runs the highlighted result once. An explicit choice must still match the same item. Changing the query, scope, selection or view, hiding Beam, or receiving no match cancels the pending action. Plugin lists that acknowledge search events also wait for their updated rows.

Use [Base UI Menu](https://base-ui.com/react/components/menu) for menu semantics and keyboard navigation. The [coss UI Command examples](https://coss.com/ui/docs/components/command) informed the compact layout and shortcut treatment.

## About

**About Beam** in the menu bar or tray and the launcher’s About command open **Settings → About**. The icon, installed version and desktop update check sit above the copyright line. The x21labs and cyborgoat links open their respective GitHub profiles in the system browser.

## Plugins

The plugin shell owns Back, Actions, confirmation and focus restoration. In launcher forms, Esc still checks for unsaved changes after a click moves focus off a field. Confirmation dialogs dim only the rounded launcher surface, leaving the surrounding desktop visible. Shared Base UI controls use Beam theme tokens. A single selector in Chat or Transform sits in the header.

Chat plugins can offer separate commands for the launcher and a standalone panel. In the launcher, the search field moves down to become the composer beneath the conversation. Back or Esc returns it to the top. Reduced motion skips the transition. A dedicated panel command opens or focuses the window directly. After the reply finishes or stops, use the **Open in** action named for the plugin to continue in its window. Chats that require setup offer **Open Settings** before showing the composer.

Chat keeps Actions beside the multiline composer. Empty conversations show a welcome message and keyboard hints. Enter sends and Shift+Enter adds a line. Each new question anchors the conversation while the reply streams beneath it. Scroll up to pause automatic scrolling and choose **Latest message** to resume. Chat views can show open conversations in a horizontal tab strip. Switching tabs keeps each unsent draft in memory. Closing a tab clears its draft. Use **…** on the right to open recent or archived chats, archive a chat, restore it or delete it. Expand thinking or tool rows to inspect details supplied by the plugin. Opening a row never executes a tool.

In a transform view, drag the divider or focus it and use the arrow keys. Command/Ctrl+Enter runs the transformation. Split transforms with paired selectors place them above their respective panes, with a central button only when supplied by the plugin. The input has a subtle tint, and both panes support right-to-left text. Grid search supports arrow navigation. Calendar dates use arrow keys and Enter. Table column headings toggle sort order and pagination limits the number of rows displayed.

**Settings → Plugins** opens **Installed**. Built-ins appear first with a badge. Search each tab, click a row for its overview, switch a plugin on or off, or use **⋯** for Settings, Reset to Defaults and eligible uninstall or restore actions. Installed plugins remain available offline. On a registry refresh, Beam caches optional catalog icons for the launcher and Settings. Only matching plugin IDs and glyphs use the artwork. Custom badges and plugins without artwork retain their manifest or view icons. Changing registries clears the cache. The sidebar also lists all installed plugins with icons. Selecting one opens its Settings tab directly. Settings search filters this list. **Configure Plugin** opens plugin settings directly. **Plugin Load Issues** appears under Installed when needed.

Use **Check for Updates** in the Plugins header to refresh the registry. **Update All (N)** covers every eligible installed plugin, including those hidden by search. Progress shows the current plugin and its position in the queue. The summary identifies any failures and offers **Retry Failed** for updates still available. For a single failed download, Beam identifies the plugin and version and offers **Retry** and **Dismiss**.

The overview lists permissions and highlights additions in an update. Installation proceeds automatically after validation. Beam reports failures and continues with the next item in a batch. For static domains, the **Network access** section shows each domain and connection state. Choose **Allow** for public access, **Use token** to reveal a password field, or **Sign in** when offered. **Disconnect** revokes the connection.

Plugins without a default endpoint start with a blank first-profile form. After setup, plugins with a configurable endpoint list profiles alphabetically in Settings. Select a row to activate it and edit its settings. **Add Profile** opens a blank draft. **Save Profile** validates and activates it. **Cancel** keeps the previous profile unchanged. Use a row’s **…** menu to rename or delete it without switching first. The last profile cannot be deleted. Successful profile and API key changes show a brief confirmation. The chat header keeps a compact selector when multiple profiles exist. Each profile stores its own URL, plugin preferences, timeout and proxy mode. **Automatic** uses system settings, **Direct** bypasses proxies and **Custom** accepts an HTTP or HTTPS proxy URL. Local loopback connections always go directly to the server.

When a plugin specifies a fixed endpoint path, enter the base URL or paste the complete URL. The base URL and API key fields use short inline placeholders. Leave the optional **API Key** field blank if the service needs no key. The eye button reveals only newly entered text. Choose **Save**, **Replace** or **Remove** to manage the key in the system credential store. Changing the destination or reinstalling or updating the plugin clears saved access.

On a crash, render failure or timeout, Beam offers **Back to Search**, **Restart Plugin** and **Plugin Settings**. Restart reopens the original command. Recoverable action errors leave its view open.

Use **Registry** to discover plugins. During installs and updates, a spinner and progress bar below the list show the download, verification and installation stages. Beam shows bytes received and adds a percentage when the server reports the package size. Open **Registry settings** to set an HTTPS catalog URL or clear it to restore the default. **Install from File…** accepts a local `.beam-plugin` or legacy ZIP package.

Plugin overviews start with a gallery when screenshots are available. Choose a label or focus it and use the left and right arrows, Home or End. Calculator and Quicklinks include their images offline. Installed plugins can supply screenshots and command examples in their packages for offline use. The registry provides previews before installation and for older packages. **Customization** summarizes saved preferences and links to **Edit Settings**.

Under **Try it in Beam**, each row pairs a selectable command with a short instruction. Registry entries use **After installation** until installed. Calculator shows the formatted result inline. Calculator keeps the editable formatting preview in Settings. Quicklinks adapts to saved links. It uses the current Wikipedia shortcut, then falls back to another enabled template, a custom search or a website. When no link is usable, the Overview explains how to set one up. The example respects inline arguments, prompting, name matching and aliases. Installed plugins use their manifest’s `searchExample`, catalog examples or the first available command, in that order. **Create Quicklink** opens a blank draft. The Settings link below starter templates opens the full manager. Inside a draft, use **Add search parameter** and edit the example term to preview the encoded URL. The icon grid supports search, arrow keys, Enter and Escape. GitHub, Google, YouTube and Wikipedia templates open editable drafts. Saving a draft adds the link.

Registry and website installs only update a plugin when the available semantic version is newer. Same-version local builds can be installed manually. Reinstalling refreshes the packaged artwork. A failed validation leaves the installed plugin unchanged.

The **Management** section at the bottom of each plugin’s Settings tab groups **Reset to Defaults** with any available restore and uninstall actions. Confirm to enable the plugin and restore settings and aliases. Saved data and files are kept. **Uninstall** keeps data by default and offers permanent deletion. The overview stays open with confirmation and an Install button when the plugin is in the catalog. **Restore Bundled** removes an override and keeps the bundled copy and saved data. Built-ins cannot be removed. Disabling Quicklinks retains saved links. Calculator uses Enter to copy and leaves the launcher open by default. An explicit invalid expression shows a message with its primary action disabled. The web shortcut remains available. Plugin view commands open an in-launcher plugin view instead of leaving Beam.

Installed plugins with commands have a **Commands** tab between **Overview** and **Settings**. The overview lists shortcuts and links to the editor. Settings contains plugin preferences and management actions. Commands in enabled plugins stay searchable by name after their aliases are cleared. Disabled plugins and Quicklinks keep their saved aliases and release them for reuse. When enabling an item would cause a conflict, **Fix alias** opens the relevant shortcut editor. The error identifies the owner. Save a replacement or clear the alias, then enable the item.

For plugins that declare an alias group, **Main alias** and **Subcommands** appear in separate sections. The subcommand rows show shortcut previews and accept comma-separated synonyms. Typing the main alias lists the plugin’s subcommands in manifest order. A partial subcommand filters the list. Each matching command gets one row showing all its synonyms. Selecting a suggestion opens that command. Only a complete subcommand accepts an inline argument. Invalid tokens and duplicates show an inline error and leave the saved setting intact.

Parameterized Quicklinks accept an inline argument after the alias, or switch the search field into argument entry when prompting is enabled. Enter opens the encoded URL and Escape restores the previous query and selection. A changed or unavailable link requires reopening the command.

### Tabbed plugin windows

**Pop Out** moves a supported editor into a standard window. Keep the native title bar and place the horizontal tab strip, new tab button and document picker above the content. Label unnamed drafts **Untitled** and number additional unnamed drafts. A dot marks unsaved changes. Keep inactive editors mounted and restore focus, selection and scroll when switching. The standalone editor fills its window without a launcher resize grip.

Use ⌘ on macOS and Ctrl on Windows with Shift+Enter to detach, T or N to create, S to save, W to close the active tab and 1–9 to select a tab. Ctrl+Tab and Ctrl+Shift+Tab cycle tabs on both platforms. Escape dismisses the picker or nested view. Closing the last tab closes the window. Save, Discard and Cancel resolve pending edits before a tab, window or Beam itself closes.

## Favorites and file previews

The empty launcher shows Favorites when pins are available. Pin or unpin from Actions. Active searches keep their regular ranking and show a pin beside saved items. Filters such as `ext:pdf`, `in:downloads`, `type:folder` and `modified:today` work alongside search words.

Shift+Space previews the highlighted file. After keyboard selection, Space also previews it. While typing normally, Space separates words. Space or Esc closes the preview without resetting the query. PDFs have previous and next page controls.

## AI Chat

Settings → AI opens connection settings. AI Chat starts enabled. The launcher and tabbed chat share the **Allow agent tool calls** switch, which starts off. Turning it on reveals the plugin switches and restores previous selections. Open **Settings → AI → Tools** from the toolbar to manage integrations. The count includes enabled shortcuts. Each plugin has one switch shared across model profiles. Turning it off cancels pending edits for that plugin. Turning it back on restores access.

A saved API key appears as a fixed mask. Choose **Replace** to type a new key. Cancelling leaves the original in the credential store.

Answers appear above the activity summary. Successful edits can show a labeled Open card, grouped by destination. A normal lookup returns the answer directly. For a manual step, the card opens the suggested command when clicked.

Enabled integrations can share results, including private text, with the active model across chats and profiles without a separate prompt. A status above the composer stays visible while tools run and the model prepares its reply. The review checklist lets the user expand changes and deselect individual edits. Beam checks dependencies again when a change is skipped. Each destructive operation gets its own confirmation. An **Open** action hands control back to the user.
