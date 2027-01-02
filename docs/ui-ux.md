# Beam design spec

Beam is a keyboard launcher for macOS and Windows. A user should be able to summon it, act on the right item and return to work without losing a draft or moving focus unexpectedly.

This spec describes `main`. See [release notes](releases.md#release-notes) for shipped behavior and [architecture](architecture.md) for implementation details.

| When designing… | Check… |
| --- | --- |
| [Visual style](#design-tokens) | Are colors, typography, contrast and sizing consistent with the active theme? |
| [Search and results](#views-and-states) | Does Enter act once on the intended result, even while the list updates? |
| [Keyboard and focus](#keyboard-and-focus) | Can someone complete the action without a mouse and return to the original control? |
| [Plugin views](#plugins) | What survives blur, Escape, closing a tab or a failed save? |
| [Editors](#tabbed-plugin-windows) | Can users save, discard or cancel before the window closes? |
| [Beam AI](#beam-ai) | Can a user see what will change, skip an edit and cancel safely? |

## Design tokens

The [Beam mark](../src/ui/beam-mark.svg) defines the same three 45° beams and right-angle opening for every icon. Keep its 16-pixel silhouette centered on a transparent 22-pixel canvas. The [app icon](../src-tauri/icons/icon.png) uses solid tangerine (`#FF800A`) on charcoal (`#16141C`). Keep both fills flat. The search bar uses the primary text color and macOS tints the [menu bar template](../src-tauri/icons/trayTemplate@2x.png).

After editing the mark, run `node scripts/build-icons.mjs` from the repository root to regenerate the desktop icons, menu bar template and website icons. Refresh the website link preview separately so its launcher and app icon match.

Default to System. Fill primary actions and checked switches with the theme accent. Give active scope pills a soft tint. Use muted rose for destructive actions and errors. Pair index status text with a checkmark, spinner or alert.

The [base stylesheet](../src/styles/base.css) defines the palette. [styles.css](../src/styles.css) loads shared styles in order, grouped by feature. The [native launcher window](../src-tauri/tauri.conf.json) is transparent. The launcher, Actions menu and filter popover blur and softly desaturate the background. The opacity slider defaults to 95%. App and plugin artwork, file previews, syntax highlighting and plugin-provided colors retain their original colors.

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

Use self-hosted Geist Sans (`geist`) with light weights and Lucide icons. Round keycaps at 6 px, controls and icon tiles at 9 px, rows at 10 px, panels and the search field at 14 px. The launcher is 696 px wide. Ordinary results grow to 472 px high, then scroll internally.

## Views and states

### Launcher

| State | Expected behavior |
| --- | --- |
| Summon | Show on launch unless started with `--background` or `--hidden`. Center on the focused window’s display, including full-screen apps. On the Windows desktop, follow the pointer. |
| Empty | Show a translucent bar with the mark and “Search Beam…” on the left. Show [Favorites](#favorites-and-file-previews) when available. |
| Typing | Expand `launcher-shell` downward with a composited transition. Keep the last results visible until replacements arrive. Offer All, Apps and Files. Keep Search Scope in Settings and Actions. |
| Beam AI | The **Beam AI** button, ⌘J or Ctrl+J turns the query into an unsent draft. Tab also works outside the first-run tour. |
| Blur | Clear ordinary search, selection, prompts and scope. [Plugin sessions](#plugins) have separate retention rules. |
| Feedback | Distinguish indexing, searching, no matches and errors. Offer Retry on search failure. Suggest adding a folder only for a completed search that includes files and has no search folders. Place alerts above the footer or inside the collapsed bar. Differentiate disabled controls. Respect reduced motion. |

### Results

- Rank explicit aliases and instant answers first. **Best Match** highlights the first strong match. Exact plugin names and declared alternate names lead apps, commands, folders and files. Keep prefixes and weaker matches in their usual groups. Learning breaks ties within a group.
- Display the main command once under the plugin name with **Plugin** on the right. Keep its icon and subtitle. Searching by command title shows the command name. Put the owner on the right of command rows, or beside the title when a shortcut hint takes that space.
- **All** allows 20 apps, 20 ordinary commands, 10 folders and 10 files. **Files** expands indexed results to 50. Pin **Web** below the scrolling results. Show **Open** for URLs such as `example.com` and **Search Web** otherwise, with the platform shortcut.
- Use a left-aligned group heading and subtle divider. Highlight selection immediately in a neutral tone. Show name and category. Give titles priority over muted command sources and descriptions. Expose truncated titles on hover.
- Under file and folder names, left-truncate the parent path so nearby folders stay visible. Hover reveals the full path. Load decorative native icons asynchronously without shifting rows or focus. Use the file opener’s icon for files and a question mark if unavailable.

### Actions

Use the same [launcher actions](../src/launcherActions.ts) for the panel and direct shortcuts. Resolve the open panel’s target before the selected result. Ignore repeated action keys and preserve text editing in the filter. While a new query is pending, allow explicit web search and withhold actions on stale rows.

Anchor this non-modal menu above the footer in search and plugins. Show the item name, grouped icons and keycaps, and a live **Search for actions…** filter. Keep the highlighted action visible. Enter runs it. Reindexing away the target closes the menu.

- Files and folders offer Open, Reveal, Open in Terminal, Copy Path, Copy Name and Search Scope. Shift+Space previews a file. Plain Space types in the filter.
- Commands offer their own actions, Pin or Unpin and Configure Plugin. Web search stays on its own row and shortcut.
- Show copy and favorite confirmations in the subbar during search or the empty field after clearing, including after removing the last pin.

### Settings

Open from the tray or menu bar. Show the Dock or taskbar entry while open, then return to tray-only. Use a resizable 840 × 640 window, minimum 740 × 540. Use borderless groups, title-only rows around 36 px, Title Case labels and inset dividers. Filter the sidebar by section, label and keyword.

| Destination | Search in All or Apps | Layout and behavior |
| --- | --- | --- |
| General | `beam settings`, `hotkeys` | Stack Hotkeys, Search Ranking, Startup and Help. Click to record. Put Reset Hotkeys in the header. Learning and search preferences default on independently. Confirm history clearing. Enable Open at login on first launch of the installed app. Keep the switch editable and in sync with the tour. Include Default terminal and Tutorial. |
| Appearance | `theme` | Preview Dark, Light and System in three columns above launcher opacity. |
| Search Scope | `indexing` | Live counts, Search Folders and Result Types. |
| Plugins | `plugins` | Show the catalog. A plugin name with `settings` or `configure` opens its settings even when disabled. |
| About | `version` | Show version and update check. Also offer update checks from the tray. |

Use each destination’s icon. In [Search Scope](configuration.md#choose-folders-and-file-types), show each folder once in a scrollable list. Keep names visible and use the result path treatment. Mark nested folders, link disabled media types to Result Types and control **Apps · Automatic** through **Applications**. On Windows the **Add Folder** menu also offers **Add Application Folder**. Mark custom application folders **Apps** and show **Apps off** as a link to Result Types when disabled. For a shared folder, keep separate file and app actions in one menu.

Add and edit share a native picker, path validation, Save and Cancel. Remove immediately. Confirm reset to the [initial folders](file-search.md#add-a-search-folder), retaining presets, custom extensions and Search all file types. Windows **Browse Roaming** selects an app subfolder.

### Reset Beam

Place the two reset choices at the end of General. Describe what each keeps before the user confirms. Focus Cancel for a settings reset. For a full erase, focus the confirmation field and enable **Erase and Restart** only for an exact `ERASE`. Escape returns focus to the initiating button. Cancelling an editor save prompt cancels the reset.

### Tutorial

Dock the first-run panel below search. Reserve at least 276 px for a 22 px heading, 16 px instructions, keycaps and navigation. Keep search usable. In **Meet Beam**, show the active launcher and Actions shortcuts. Advance on a new search or Next. **Make it yours** immediately applies language, startup and folder changes. **Extend Beam** uses the Beam AI logo and opens the plugin registry or Beam AI connection settings on request.

Tab moves between controls during the tour. Keep ⌘J or Ctrl+J available for Beam AI. Esc works normally. Preserve the step when hiding the launcher or opening Settings. Skip and Done save completion. Replay from General → Help.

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
| Backspace | Go back one level from a plugin list, detail view, command prompt, Actions or filter menu when its search field is empty. After deleting text, release the key and press again. Plugin forms and the main search keep normal editing behavior. |
| Click any launcher result | Select it, including the automatically highlighted first row. Click the same row again to open it, with no time limit. |
| Right-click a local result | Show Actions for that result |

Right-click a list, calendar, grid or table item for its actions. Keep a multi-selection when clicking within it and show batch actions. Put view-wide commands in Actions.

Embedded Settings lists can show an ellipsis on each actionable row. The menu targets that row and includes its keyboard shortcuts and inline actions. Keep list-wide actions separate.

Expandable section headings show a chevron and row count. Show the optional inline action at the right only while expanded. Collapsed rows stay out of keyboard navigation and multi-selection.

Keep the calendar month at the top of the left column, with **Today** beside the month arrows. The agenda scrolls independently on the right. Allow the calendar itself to scroll when the panel is too short to show six weeks.

Use [platform shortcuts](plugin-developer-guide.md#platform-shortcuts) for plugin actions and their keycaps. In lists, detail views and Actions, ⌘⌫ on macOS or Delete on Windows requests deletion of the current item when supported. Windows also accepts keypad Del with Num Lock off. A nonempty search field keeps its editing keys. Ignore deletion requests while plugin search results are updating. Selected text takes priority over copying the item. Enter confirms the selected action and Esc cancels.

Launcher rows emphasize matching title characters while preserving the original ranking. Only the selected row displays shortcut hints. Updated items in plugin lists receive a brief highlight while the list keeps its scroll position.

The search input exposes its expansion state, listbox, and active option to assistive technology. Keep the keyboard focus treatment distinct from a selected row. Selecting a result returns keyboard focus to the search field. Closing Actions, a filter, a prompt or a preview restores focus to the underlying view. Opening a plugin clears the launcher query. Back or Esc from the last plugin screen returns to empty search. Restarting Beam AI never resends the initial question. Keep index status and errors available to assistive technology.

If Enter arrives before search results, Beam waits for the current response and runs the highlighted result once. An explicit choice must still match the same item. Changing the query, scope, selection or view, hiding Beam, or receiving no match cancels the pending action. Plugin lists that acknowledge search events also wait for their updated rows.

Use [Base UI Menu](https://base-ui.com/react/components/menu) for menu semantics and keyboard navigation. The [coss UI Command examples](https://coss.com/ui/docs/components/command) informed the compact layout and shortcut treatment.

## About

**About Beam** in the menu bar or tray and the launcher’s About command open **Settings → About**. The icon, installed version and desktop update check sit above the copyright line. The x21labs and cyborgoat links open their respective GitHub profiles in the system browser.

## Plugins

Escape and Back dismiss one layer per press. Close overlays, clear a multi-selection, then clear any plugin search before leaving a screen. Confirm before leaving an edited form. Launcher forms that opt into save confirmation offer **Save**, **Discard** and **Cancel** before Back, Esc, a targeted open or a hide. Keep invalid edits visible with the error. Handle nested edits one at a time. At the root, the launcher restores search focus, embedded Settings returns to the plugin row and a standalone editor keeps its tab open. In a list, use ↑ and ↓ to select and Enter to run the primary action. Grid navigation wraps within the same column.

### Window and focus

`OpenView` replaces root search. Drag the title or unused header or footer space to move the window. Keep inputs, controls and the center resize grip independent. **Pop Out** releases the original editor only after a [successful transfer](architecture.md#standalone-plugin-windows). Grow to the height limit, then scroll above the fixed footer. Drag the grip or use arrows when focused. Double-click or Enter restores automatic height. Remember launcher height and padlock state per plugin. Each detached window starts unpinned and shares its lock across tabs until the window closes.

| Event | What happens |
| --- | --- |
| Blur or open a link, file or Settings | Hide unless **Keep on screen** is locked. Reopening before 10 seconds restores an ordinary plugin or Beam AI. |
| Hidden for 10 seconds | Close the entire launcher session, discard unsaved input and stop inline replies without prompting. Return to focused, empty search with Favorites. Leave separate windows alone. |
| Summon a pinned view | Refocus if inactive, hide if focused. On macOS keep it in its Space until explicitly summoned elsewhere, including over full-screen apps. |
| Hide a private command or idle five minutes | Lock after five idle minutes. On hide, discard inputs by default. Resumable private views return to main search and allow explicit reopening within 60 seconds with protected fields concealed. |
| Esc in a form | Check dirty state even after focus leaves an input. Dim only the rounded launcher during confirmation. |
| Crash, timeout or render failure | Offer Back to Search, Restart Plugin (original command) and Plugin Settings. Keep the view open for recoverable errors. In embedded Settings, offer Restart Plugin when loading fails. |

In plugin lists and grids, ⌘F / Ctrl+F selects the search text. ⌘⇧F / Ctrl+Shift+F opens the main filter or the first available list filter. Show the active sort order when space permits. Include platform shortcuts in action tooltips. Row buttons that appear on hover also appear on selection or focus.

The host handles Back, Actions, confirmations and focus restoration. Use themed Base UI controls. Keep Back and search in the header, with filters anchored inside the right edge. Show the command name at bottom left and primary action plus Actions at right. Keep a primary creation shortcut visible alongside the selected row’s Enter action.

### Selecting multiple rows

Lists and agendas support ⌘/Ctrl-click to toggle, Shift-click or Shift+↑/↓ for ranges and ⌘/Ctrl+A for visible results outside text fields. Show the count in the footer and operations in Actions. Esc clears selection. Preserve row checkbox behavior, priority rings, date metadata and chips.

### Form actions

Show a static form status beside the header title. Use round completion controls for list rows and composer titles. Place the composer checkbox immediately before the editable title. When checked, show a filled circle with a check and strike through the title while keeping it editable.

Keep primary submission on the right. A form can replace the command badge with a labeled secondary action on the left. Keep its shortcut visible when space permits. A divider separates the labeled action from an optional icon button with an accessible name and hover label. Destructive actions use a red hover state and should ask for confirmation.

### Agenda and field controls

| Control | Design |
| --- | --- |
| Calendar | Switch views with a segmented control. One blue dot per occupied date, with shades for 1–2, 3–5 and 6+ items. Hover or arrow to reveal the count. Enter selects. Group the agenda from that date forward and navigate in visible order. |
| Document | Title and body share a surface. Enter moves to body. ⌘/Ctrl+S saves. For Markdown, put formatting and the Source toggle in the header. Show the destination under the title and the word count above the footer. |
| Form | Pair 32 px controls. Give dates and tags full rows. Show Choose date until focus. Suggest existing tags and complete chips on Enter or comma. Tab and Shift+Tab skip visibility icons and grouped header toggles. |
| Detail | Muted labels, hairline dividers, wrapping values and adjacent actions. Allow compact metadata above the body. Use inspectors for interactive previews, centered prompts for one decision and grouped forms for editing. Highlight only focused or hovered icon choices. In sensitive records, allow text selection only on designated values. Selected text takes priority over the field’s copy shortcut. |
| Masked input | Submit values with the form. Dice opens a generator. Apply fills only that field. Attempt to clear temporary copies after 30 seconds if unchanged. Other clipboard managers may retain copies. |
| Eyedropper | Hide the launcher, then restore focus and pin state after pick or cancel. On Windows replace the pointer with an 11 × 11 magnifier scaled to the display. Keep it onscreen at edges. Each cell is one physical pixel. Outline the sampled center in black and white. |
| Transform | Drag the divider or focus and arrow. ⌘/Ctrl+Enter runs. Tint input lightly and support right-to-left in both panes. Put a single selector in the header or pairs above panes, with a center button only if supplied. |
| Grid and table | Navigate grid search with arrows. Table headings toggle sorting. Paginate rows. |

### Desktop widgets

In Actions, show a Widgets section with one row per widget. Use the name and switch for visibility and a separate pin button for always on top. Keep the panel open as state changes. Preserve individual commands for searches such as “hide” or “pin”.

When a user enables a widget, restore its saved group slot or keep it independent. Keep the full header draggable during refresh. Preview a join with an outline and soft inset glow on every participating card. Align nested rows and columns with 8-point gaps. Drag to an exposed edge and release to group, then drag any member’s header to move them together. Show the chain on each member and the group pin only on the top-left visible card. Launcher Actions can change the shared pin from any member. Only grouped cards show the chain button, which detaches the widget. Keep the state visible on hover and explain the Option/Alt-drag shortcut in the tooltip. Detaching a member closes interior gaps.

List widgets can group their final rows under a labeled divider. Start the section expanded. Clicking the divider toggles those rows and rotates the chevron. Keep the choice through refreshes in the same widget window.

Settings → Widgets has one independently collapsible section per plugin. Keep the plugin icon, name and enabled count visible. Remember the expanded sections and temporarily expand matches during search. Each row shows the widget title, description and a single visibility switch. Search matches plugin names, titles and descriptions.

List widgets show the plugin icon beside the title. Rows can put a short label and color marker before the title to distinguish a sequence from a checklist. Small cards measure 266 × 178 logical pixels and show about three rows at once. Medium cards measure 324 × 258 and show about five. Scroll the content between the fixed header and footer. Highlight the full row on hover or keyboard focus. Keep row actions inline. The header has controls for grouping, pinning and collapsing. Collapse retains the selected width in a 38-pixel-high bar with the plugin icon, plugin name and widget title. Drag the bar to move it or click anywhere on it to expand. Right-click the card or bar to choose Small or Medium, open widget settings or remove the widget. Mark the current size with a checkmark. Use a native menu so it can extend beyond the window. Keep command links in the footer. When filter and sort menus share this space, display the filter name or selection count and use icon buttons with tooltips for sorting and command links. Keep the header and row space unchanged. Row completion stays on the desktop, with an inline confirmation when requested. Only opening a command should summon the launcher.

### Reminders and checklists

Stack up to three 340 px alerts at top right in the work area. Windows uses the foreground app’s monitor at arrival. The footer’s **Dismiss** button and the header’s **×** both clear only that alert. Remove dismissed and snoozed alerts immediately, wake the scheduler and restore the alert if the change fails. Give footer buttons a visible outline and all controls distinct hover and pressed states. Preserve keyboard focus through display, updates, snooze and dismissal. Only **Open** brings Beam forward.

Keep the native picker visible. Clicking or editing an empty reminder starts one hour ahead in local time. Tabbing through leaves it empty. Clearing the picker unsets the value and allows saving by button or keyboard. In forms, order tags under the title, compact options, counted inline checklist and notes. Enter adds a step, Backspace removes an empty one and Alt+↑/↓ reorders.

When a composer opts into Enter to submit, show ↵ beside its primary action. Enter in the title or body finishes the edit. Shift+Enter inserts a newline in the body. Keep Enter available to the focused control in tags, checklists and pickers.

### Chat

Use the same 16 px default for Beam AI messages and the composer in all three views. Apply **Settings → Beam AI → Chat font size** to open chats without restarting the conversation. Scale Markdown, code and mention highlights with the text. Keep toolbar controls compact.

Tell users in the composer that Beam reads up to five public HTTPS links when they send a message. Show a source for each attempted page, including unreadable, skipped and shortened results. Show a collapsible link list beside each source. The title opens the destination in the browser. **Read in chat** starts a summary after confirmation. Show the destination URL and model before requesting a linked page. Focus **Skip** initially. Skipping a page continues the chat. Keep tool reviews separate from page sharing.

Switch directly between launcher search and the composer, preserving the query on entry. Back or Esc returns to search. Offer Open Settings before composing if setup is required. A panel command opens or focuses the standalone window. Transfer after a reply finishes or stops.

Use a floating pill for the Beam AI composer in the launcher, separate window and plugin side panels. Keep the paperclip on the left and Send or Stop on the right. Let multiline drafts grow upward and end the scrolling conversation above the composer.

- Keep the lock beside the composer in the launcher and the expanded Beam AI window. Keep the two locks independent. Open each new chat window unpinned. Unlocking the expanded window restores normal stacking and keeps the chat open. Place a single selector in the header. Empty chats show welcome text and keys. Filter **Chat actions** from the ellipsis or Actions shortcut.
- Enter sends, Shift+Enter adds a line. Anchor each question above the streaming reply. Scroll up to pause following and use **Latest message** to resume. Expanding details never executes tools.
- The Beam AI window sidebar lists recent and archived conversations. Switching chats preserves drafts and running replies. See [Beam AI](#beam-ai) for shared controls.

### Plugin management

| Surface | Design |
| --- | --- |
| Registry | First and default tab. Tag plugins that declare tools with **Beam AI**. Allow HTTPS catalog selection, clearing to default and local `.beam-plugin` installation. Cache icons on refresh only for matching IDs and glyphs. Preserve custom badges and manifest or view icons. Clear cache on registry change. |
| Installed | Second tab. List built-ins first with a badge. Select a row for its overview. Support per-tab search, offline access, row toggles and Plugin Load Issues. Sidebar search filters installed icons. Sidebar and Configure Plugin go straight to settings. |
| Overview | Start with an optional gallery. Support label clicks, arrows, Home and End. Show packaged examples and images offline. Registry supplies pre-install previews. Link shortcuts to Commands and Customization to Edit Settings. Highlight new permissions. |
| Commands | Between Overview and Settings when available. Clearing an alias preserves search by name. Disabled items release aliases but keep values. Identify conflicts by owner. **Fix alias** lets users replace or clear before enabling. |
| Settings | Put preferences above Management. Mirror settings, reset, eligible restore and uninstall options in **⋯**. Custom actions above Management and in **⋯** open launcher views. |

Separate **Main alias** from **Subcommands** with live previews and comma-separated synonyms. Reject duplicates, invalid words and shortcuts that double as parent groups inline without changing saved values. List commands in manifest order and show one matching shortcut per command. When multiple grouped commands match, clear the selection and show **Select a command**. Down selects the first and Up the last. A click selects a row. Enter opens the selection or a sole match. Editing the query clears the previous choice. Only complete shortcuts take arguments.

**Try it in Beam** pairs selectable commands with short instructions. Use **After installation** until installed. Prefer `searchExample`, then catalog examples, then the first command.

List registered and manifest commands together in **Commands**. Resolve pinned commands locally and collect required input before launching the handler. Show **Allow live search** for plugins declaring query access. Start new installs with access off. Explain that private text may be included. Mount declarative plugin lists and forms inside the Settings tab. Keep the user on that tab while editing and show destructive confirmations before dispatch.

Show list actions with icons beside the Settings section heading. Keep per-row actions in the row menu when requested. For plugins with several workspaces, show the parent path and access controls once above the child list. Confirm revocation for the whole location.

### Installs and updates

Show one red dot beside **Plugins** in the Settings sidebar when any installed plugin has an update. Include a localized tooltip and accessible label. Keep the dot until no updates remain, regardless of the search query.

**Check for Updates** refreshes the registry immediately. **Update All** includes eligible plugins outside the search results and skips active downloads. Replace each Install or Update button with a spinner and download percentage in the row and overview. Show just the spinner when the size is unknown. Keep it spinning through verification and activation. Allow more requests during transfer.

Registry and website updates require a newer version. Same-version local reinstalls refresh artwork. Reuse a compatible workspace folder automatically. If the source or local code changes, show the path and requested access before installation. Cancellation preserves the current installation. Failure preserves the installed copy and other transfers. Offer **Retry Failed** for available updates, or identify a single plugin and version with Retry and Dismiss.

Confirm reset before enabling and restoring settings and aliases. Keep data and files. Uninstall keeps saved data and the workspace folder choice by default. Deleting saved data forgets the choice and leaves the workspace files untouched. Confirm completion in the open overview and offer Install for catalog items. Beam AI stays installed and has no uninstall action.

### Connections

- Show static domains and status under Network access. Offer Allow, Use token (masked), Sign in when supported and Disconnect to revoke.
- With no endpoint default, start blank. Sort profiles alphabetically. Selecting activates and edits. Add Profile starts a draft, Save Profile validates and activates, Cancel preserves the prior profile. Rename or delete via **…** without activating. Keep at least one saved profile. Show the header selector for multiple profiles.
- Mark the selected connection profile with a checkmark. Show **Test Connection** only on the selected saved Beam AI profile row, before the **…** menu. Enable it once the endpoint, model and network settings are valid. Show progress and results below the profile name.
- Model and Web Search tests share a blue **Cancel test** button with a shimmer while running. Skip the animation for reduced motion. Pair each result with text and a green check, red alert or muted cancellation icon. Clear stale results when the connection or key changes.
- Store URL, preferences, timeout and proxy per profile. Automatic uses system settings, Direct bypasses proxies, Custom accepts HTTP or HTTPS. Loopback always goes direct.
- For fixed paths accept base or complete URLs. Use short placeholders. Allow keyless setup. For a saved key, fill the field with a fixed-length mask and leave the placeholder empty. Reveal only new input. Enable **Save** when the user enters a nonblank key. Saving updates the system credential store. Confirm profile and key changes briefly. Destination changes, updates and reinstalls clear access.

### Tabbed plugin windows

**Pop Out** moves a supported editor into a standard window. Keep the native title bar and place the horizontal tab strip, new tab button and document picker above the content. Label unnamed drafts **Untitled** and number additional unnamed drafts. A dot marks unsaved changes. Keep inactive editors mounted and restore focus, selection and scroll when switching. The standalone editor fills its window without a launcher resize grip.

Plugin sidebars appear on the left and dock when the center view has room. Otherwise the sidebar opens over the content. Keep the right-hand Beam AI panel independent. One editor window shares the same chat across all document tabs, including drafts and running replies. Preserve sidebar width, expansion and collapse state by plugin and sidebar.

In workspace file trees, reserve space for the folder arrow on every row. Align sibling icons and labels, including drafts and attachments, and indent each child level by 14 px. Show new names in an inline row at the root or inside the chosen folder, expanding it if necessary. For creation and renaming, focus the name field with a thin blue outline and a text-colored caret.

When a sidebar supports temporary tabs, a single click opens a file with an italic tab label. Switching to another file replaces the preview. Double-clicking the file or its tab keeps it open. Protect the first edit immediately, even before the worker confirms it.

Keep sidebar context menus text-first. Align labels on the left and submenu arrows at the right edge. Group open and reveal actions together, followed by move and path actions, then rename and trash. Use the same row height throughout.

Show unsaved files in their proposed location with an italic name and a **Draft** badge. Expand the destination and keep keyboard focus in the editor. Clicking the row returns to its tab. Keep rejected names editable with the reason beside the field. Choosing **Rename** turns only the row label into a text field. Keep its icon, indentation and height in place. On file rows, select the stem and keep the extension editable in the same field. Enter submits and Escape cancels.

When dragging files, highlight the destination and show its relative path. Label a drag from another app as a copy and an attachment drag within the tree as a move. Use the workspace root for blank space. Offer **Move to** for attachments and movable folders. Disable the current parent and prevent dropping a folder into itself or a descendant. Report failures with the filename and reason. Use image and paperclip icons to distinguish previewable images from other attachments. In tabbed image previews, share the temporary tab with documents and keep unsaved work and the conversation open. Show image dimensions and toggle fit or actual size on click. For file actions that require confirmation, show the path and focus Cancel. Keep the workspace root and unsaved drafts out of the trash menu.

Open Markdown documents in Rich text. Keep the title, metadata, status and footer in place when switching to Source. Center a spinner in the body while the editor loads. Use the same body bounds and base typography for both modes. Give the document 94% of the space left after sidebars, with at least 16 px of padding on each side. Preserve the editor selection and scroll each mode independently. Keep Insert Image and the Source toggle available at narrow widths. Show local pictures at up to their natural size within the document width. For modal previews, Escape dismisses a zoomed picture first.

Highlight supported fenced code as the user types. Fit Mermaid diagrams to the available width. Only **Edit diagram** opens the code above the drawing. Clicking, dragging, zooming and moving focus leave the editing state unchanged. Update the drawing while the user types and close the code field on **Done** or Escape.

Workspace sidebars can turn their title into a switch button. Preserve each folder’s sidebar, open documents and active tab. Block a switch when recovery fails or a side chat is busy or has an unsent draft.

Markdown completion opens above the caret when space permits and below it otherwise. Arrow keys navigate, Enter or Tab accepts and Escape keeps the typed text. List indentation changes structure in both editing modes.

Use the same compact Markdown tables in readers and editors. Set 14 px text, 6 px vertical and 12 px horizontal padding, subtle dividers and a lightly tinted header. Let columns fit their content and scroll wide tables horizontally. In Rich text, show the handles and add buttons on hover or focus without moving the cells. Keep controls visible on devices without hover. Outline the focused cell and put **Delete table** in **Table actions**.

Let the plugin define section order, labels, search results, context actions and drop behavior. Keep the sidebar toggle visible when Beam AI needs the space. Keep Beam AI at the right edge of the toolbar and the window lock at the right edge of the footer.

Use ⌘ on macOS and Ctrl on Windows with Shift+Enter to detach, T or N to create, S to save, W to close the active tab and 1–9 to select a tab. Ctrl+Tab and Ctrl+Shift+Tab cycle tabs on both platforms. Escape dismisses the picker or nested view. Closing the last tab closes the window. Save, Discard and Cancel resolve pending edits before a tab, window or Beam itself closes. Confirmation dialogs focus the primary action. Enter confirms and Esc cancels. For editable documents the default is Save. Tab to another button to use it instead.

### Calendar controls and capture surfaces

Calendar views can place compact actions beside the filter. Dots use the first event’s semantic color when supplied. Month widgets use arrows for local navigation, the month name for today and day buttons for opening the associated command. Up to three colored dots fit under each date.

Screen capture starts on the display under the pointer. The compact bar groups direct Full and Area actions by output format. Options expands in place with display, output and applicable recording controls. Changes last for the session. Drag a rectangle, move it or resize from a corner. Enter accepts the selection and Escape cancels. A three-second countdown pairs each digit with a shrinking progress ring. With reduced motion enabled, only the digit changes. The same compact timer shows elapsed time, Stop and Cancel during recording. The preview footer puts the format, dimensions and file size on the left and groups Discard, Save As and Copy on the right. Copy is the primary action. Cancelling the save dialog keeps the result available.

## Favorites and file previews

The empty launcher shows Favorites when pins are available. Pin or unpin from Actions. Active searches keep their regular ranking and show a pin beside saved items. Filters such as `ext:pdf`, `in:downloads`, `type:folder` and `modified:today` work alongside search words.

Shift+Space previews a supported file. After keyboard selection, Space also previews it. For known unsupported formats, omit the preview action and shortcut hints. Shift+Space explains how to open the file in its default app. While typing normally, Space separates words. Space or Esc closes the preview without resetting the query. PDFs have previous and next page controls. If opening a file fails, show the error inside the preview.

## Beam AI

Show one **Beam AI** launcher command with the default alias `ai`. Keep “Quick AI” as a search term. The launcher and supported plugins open chat inline. All three views share the same chat controls. The five strands on the graphite tile adapt the [x21labs](https://www.x21labs.com/) Convergence artwork for small sizes. Edit the [SVG master](../packages/ai-chat/icon.svg) and export a 128×128 lossless WebP beside it. The website and desktop share this file.

### Composer and history

- When history exceeds half the visible conversation height, reserve the lower half as the user starts a follow-up. Keep the space through submission so the prompt starts at the midpoint. Follow the growing reply unless the user scrolls away. Leave short conversations at the top.
- Keep references inline. Start with the active source in side chat and **All plugins** elsewhere. Show a breadcrumb and up to seven rows per page. Enter or click selects a folder, while → or its chevron browses the contents. Esc steps back through the picker before leaving the composer.
- Support the paperclip, file drops and pasting screenshots. Show removable thumbnails alongside text files in the draft. Preview the prepared image at fit or actual size from the draft or sent message. Allow sending an image without text. Preserve text, mentions and attachments when switching chats or transferring a draft.
- List pins first. Select reveals checkboxes and a count. Select All skips pins, drafts and running replies. Esc exits selection. Switching Recent and Archived clears it. Confirm deletion once and warn for selected pins.

### Side panel and access

Toggle the panel with ⌘J / Ctrl+J in tool-enabled views, including detached editors. The toolbar and Actions menu open or focus the chat. The top-right × collapses it. Esc in chat dismisses local menus first, then returns focus to the plugin. Keep the panel open through plugin navigation until the user collapses it or exits the plugin.

Make space on the right and grow to at least 700 px tall where possible. Overlay on narrow screens and respect reduced motion. Remember divider width (300–520 px, default 320 px). Support drag and arrows. Preserve original plugin height. Collapsing restores plugin focus while requests continue.

Keep **New Chat** in the top bar. Show **Chat History** inline and a sidebar toggle in the separate window. Dock the 240 px history sidebar at widths of 760 px or more and use an overlay below that. In inline chats, show **↗ Open in Separate Window** before **…**. Disable it while a reply is running. Anchor the history popover to its own button. Keep **Open in Separate Window** (when available) and **Beam AI Settings** under **…**. [Beam AI](ai-chat.md) defaults on. Installing a plugin with tools enables tool calls unless the user turned them off.

Put **Allow agent tool calls** at the top of **Tools** in every chat. Show that it applies across chats and profiles and [explain data sharing](ai-chat.md#what-your-provider-receives) before enabling. Restore previous plugin selections and include Web Search in the count when enabled. Individual plugin switches in the launcher and Beam AI window apply across profiles. Disabling a plugin cancels its pending edits. Label the side panel’s plugin switches **This conversation only**. Manage open-only shortcuts in Settings.

In **Settings → Beam AI → Tools**, show a single **Web Search** switch, initially off. Reveal the provider fields and explain automatic page reading when enabled. Keep the per-conversation **Web Search** switch in chat **Tools** on one line with the destination in a tooltip. New chats start with it off. If setup is missing, link to **Settings → Beam AI → Tools**. Place compact numbered sources below the answer.

Keep **Thinking** separate from **Activity**, collapsed initially, and preserve manual expansion during streaming. Label stages inside the same disclosure by the preceding action. Animate the current status with a high-contrast shimmer and a subtle icon pulse. Respect reduced motion. Pin one compact activity row above the composer during generation, including while thinking, checking an answer, continuing or summarizing. Show elapsed time and available counts. Announce stage changes without reading timer ticks. Keep Stop accessible.

Use the same Markdown theme in chat and plugin views. Keep wide tables, equations and code within the reading column. Show diagrams at natural size in a scrollable area up to 65% of the window height. Offer inline zoom, Fit and a full-height toggle for tall diagrams alongside Source, Copy and Expand. Support trackpad pinch, Ctrl+wheel zoom and drag to pan both inline and in the expanded preview. Preserve normal scrolling for two-finger swipes and unmodified wheel input. Escape closes the preview. Show readable source while a block is incomplete or cannot render.

### Activity and approval

| Stage | Required feedback |
| --- | --- |
| Reply | Open Activity for tool actions, with readable summaries and no raw inputs. Shimmer only the current step or use static text for reduced motion. Keep that step visible when collapsed. Count repeats and preserve each result and failure. |
| Clarify | Show one question above the composer with up to three checked matches. Prioritize and retain all explicit mentions. Keep checked sources visible when **More sources** is collapsed. Offer optional details, **Just answer** and **Continue**. Pause timers and motion, show **Waiting for your input** and keep Stop accessible. |
| Review | Pause elapsed time and replace animation with **Waiting for your approval**. Expand a single edit. Collapse batch details with separate checkboxes and disclosure buttons. Keep provider, action, title, summary and warnings visible. |
| Choose | For short fields, show the saved value, an arrow and the proposed value. Label cleared fields **Removed**. For longer text, use red − and green + in the margin, highlight changed words and offer the full text. Update the selected count and keep buttons visible while scrolling. Recheck dependencies after skips. Confirm related single-item deletions from one tool in a separate checklist. Review other destructive operations individually. |
| Transfer | Show both plugin names, a Move or Copy selector, editable rows, warnings and the selected count. Start focus on Cancel. Expand editable rows on demand and preserve edits when rows collapse. Keep the selection when an edit requires correction. |
| Recovery | Keep Continue text-only. Retry restores tools after safe failures. Show Resume task separately after a decision so retrying the explanation cannot repeat a change. |
| Finish | Stream the answer below Activity, collapse on completion and place Copy Response and, for the latest eligible text reply, Continue below the answer. Show summary and cutoff notices outside the copied text. Answer lookups directly. Group successful edits’ Open cards by destination. |
| Hand off | Open requires a click for manual steps. Confirm before replacing an edited form, draft or active Beam AI reply. Cancel preserves the current view and contents. |
