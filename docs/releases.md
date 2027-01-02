# Releases

## Publishing

Pushing a version tag such as `v0.2.14` to the source repository (`x21labs/beam`) starts the [desktop workflow](../.github/workflows/desktop.yml). It builds installers and publishes them to [GitHub Releases](https://github.com/x21labs/beam/releases) after all three builds pass. Workflow jobs are guarded to `x21labs/beam` so forked repositories do not run release Actions.

| Platform | Download |
| --- | --- |
| macOS with Apple silicon | `Beam-<version>-macos-arm64.dmg` |
| macOS with Intel | `Beam-<version>-macos-x64.dmg` |
| Windows x64 | `Beam-<version>-windows-x64.exe` |

## Publish a version

Update the root `package.json`, `src-tauri/tauri.conf.json`, the Beam package in `src-tauri/Cargo.toml` and `src-tauri/Cargo.lock`, and the fallback in `apps/website/lib/release.ts`. Run `node --test tests/releaseVersion.test.mjs` before committing and tagging. For version `0.2.14`, the tag is `v0.2.14`.

```sh
git tag -a v0.2.14 -m "Beam v0.2.14"
git push upstream v0.2.14
```

The three build jobs validate the release version, packaged architecture and built-in Beam AI worker. They reject bundled plugin archives. Windows and Intel Mac jobs also verify that first launch and restart leave the downloaded plugin list and live search grants empty. The Intel runner cross-compiles the Apple silicon DMG and checks its contents without launching it.

[Verify Beam](../.github/workflows/verify.yml) runs on pull requests and manual dispatch. Windows checks app discovery, custom folders and live updates. macOS runs the full suites, including plugin updates, rollback, removal and reinstall. The website deployment compares the published catalog, download manifest and all three installers with the staged files.

The release job publishes after the required checks pass. It can resume a draft if an upload is interrupted. A rerun verifies the assets on an already-published release without replacing them.

macOS builds are signed ad hoc and are not notarized. Windows installers are unsigned. The operating system may warn about or block these installers depending on its security settings. If installer prompts change, update the steps in the [installation guide](https://beam.x21labs.com/docs/install). [macOS signing](https://v2.tauri.app/distribute/sign/macos/) · [Windows signing](https://v2.tauri.app/distribute/sign/windows/)

## Agent smoke check

Check that Test Connection sends only the text prompt. Verify that a rejected plugin request shows an error in the conversation. Use compatible fixture providers to check a multi-page transfer. Edit and deselect records, verify Copy preserves originals, then move a selection and undo it. Change one snapshot while review is open and verify neither side commits. Interrupt a lookup and confirm Retry rediscovers tools.

Verify that the launcher starts fresh and a new conversation appears in the open window’s sidebar. Send two prompts, then check that the third streams once in the window. Repeat with a successful edit followed by another prompt. Verify that Undo follows the conversation. Check that read-only requests and plugin side chats stay inline.

When a package declares a previous ID, publish the compatible host first. Verify the update using a fixture with saved preferences, a connected folder and a widget. Check the old detail URL and confirm Update All offers a single upgrade.

## Desktop widget smoke check

On Windows, place a linked group and a separate widget on one display. Lock the PC until the display sleeps. Unlock it and check that both return to their positions and respond to the first header drag. Repeat the lock cycle to verify the new positions.

In Settings → Widgets, collapse a plugin and verify that searching for one of its widgets reveals the switch. Clear the search to restore the collapsed section. Check the size options and Remove Widget in a desktop card’s context menu.

Enable two different-sized cards from the switches in Actions. Verify they stay independent when switched off and on. Confirm that Hide All followed by Show All preserves the separation. Drag the cards together. Check the glow on both, pull away to clear it, then release on the preview. Drag either header and check that both move with an 8-point gap. Collapse a member and check that the bar keeps its width and shows the plugin icon, name and widget title. Drag the bar, then click it to expand. Check that the switch remains on and that the group closes and reopens the space. Drag two stacks together, check both horizontal and vertical previews, hide and restore a middle card, restart Beam to verify the arrangement, then test the chain button and Option/Alt-drag. Confirm that scrolling and pending confirmations survive movement. Right-click one card and change its size. Verify that its neighbor keeps its own size and checkmark. Switch the resized card off in Settings and confirm the other stays visible. Restore the card and verify the group after relaunch and a display change.

For changes to desktop widgets, check both macOS and Windows with a newly installed test plugin. Confirm its widgets appear automatically. Verify that clicking a row leaves the current app focused, opening a command summons Beam, a moved card returns after relaunch and disabling or uninstalling the plugin closes it. Use a plugin with multiple widgets to check independent visibility and shared group pinning across restarts, both launcher commands and contextual Actions. Check that Hide All matches the tray and that showing one restores only the previously visible set plus the requested widget. Pin and unpin twice, then reveal the desktop and verify that the widgets are still visible in place. Verify recovery after disconnecting a display.

## Native capture smoke check

Use a non-sensitive test display on macOS and Windows. Check the compact toolbar, session overrides in Options, permission denial, mixed display scales, selection bounds and full-display capture. Confirm that the countdown is visible and the stop control stays out of the GIF. Check preview, save cancellation, animated clipboard paste and attachment cleanup on clipboard replacement and exit.

On Windows, move the pointer across a static, colorful desktop during both screenshot and GIF capture. Check full-display and area captures with the cursor enabled and disabled. The background should remain visible from the first frame without black flashes or cursor trails.

## macOS DMG window

The Finder window for the `.dmg` uses a custom light background and icon layout from [`src-tauri/dmg/`](../src-tauri/dmg/) via `bundle.macOS.dmg` in [tauri.conf.json](../src-tauri/tauri.conf.json). The committed asset is a Retina multi-resolution TIFF so labels stay sharp; the light canvas keeps Finder’s “Beam” / “Applications” names readable. The background includes a short Gatekeeper tip for macOS users. Release builds set `TAURI_BUNDLER_DMG_IGNORE_CI=true` on macOS so Tauri still applies that layout in GitHub Actions.

## Plugin SDK

After a successful desktop release, [Publish Beam plugin SDK](../.github/workflows/publish-sdk.yml) checks out the released commit, runs the SDK tests and builds the npm package. It compares the compiled JavaScript, type declarations, manifest helpers and exports with the latest published SDK. Unchanged builds skip publishing. A changed SDK uses the new Beam version, while the manifest API version remains independent.

The [npm package](https://www.npmjs.com/package/@x21labs/beam-plugin-sdk) trusts the GitHub Actions workflow `x21labs/beam` / `publish-sdk.yml` for direct publishing through OIDC. Keep that trust configuration in sync if the workflow moves. No npm token is needed in GitHub. Retry a failed release by rerunning its workflow. A manual run on `main` performs the same checks without publishing.

To inspect the package locally, run `pnpm --filter @x21labs/beam-plugin-sdk build` and `npm pack --dry-run ./packages/plugin-sdk/dist`. The workspace package stays private. Only the generated directory is published. Plugin authors update their exact SDK dependency explicitly.

For a breaking SDK change, verify consumers against the built SDK before releasing. In a separate plugin checkout run `pnpm verify:candidate <path-to-sdk-dist>`. After npm publication, sync the plugin pins and lockfiles, compare archives with the last compatible plugin commit and verify the published SDK. The website waits for a catalog build with the workspace API before deploying the new manifest format.

## Release notes

### Beam 0.2.14

- On Windows, linked and separate widgets return to their saved positions after the display sleeps. You can drag them by the header after unlocking.
- Widgets can group rows in a collapsible section at the end of the list.
- Beam checks for newer edits before closing a tab, moving an editor to another window or discarding a draft.
- Plugin lists remember your place when you return. Scrolling a split preview leaves the list position intact. A queued Enter press is cancelled when you change screens.
- Restart Plugin opens a fresh session after a failed resume. If an editor tab or Settings form stops responding, you can still copy your work.
- When Beam AI asks which sources to search, it suggests up to three matches.

### Beam 0.2.13

- Type `@` in Beam AI to browse enabled sources, choose a folder or search a plugin directly. In side chat, the current plugin appears first.
- Choose one parent location for plugins that support multiple workspaces. Switch between subfolders with independent tabs and draft recovery. Existing folder access stays limited to the folder you approved.
- In supported Markdown editors, press Enter to continue a list, Tab to nest it or Shift+Tab to move back. Type `/` for block commands or `[[` to find local files.
- Grouped commands show their choices before running. Select a result or type a more specific command.
- Beam AI chats have larger text and a font size preference. Test Connection checks a model reply. Tool errors appear in chat.
- Plugin settings support row menus and live updates. Plugins can make ordinary text selectable while keeping sensitive values masked.

Update Beam before installing the latest workspace plugins.

### Beam 0.2.12

- In longer Beam AI chats, your new message starts near the middle of the window so you can see the reply as it arrives.
- Detached editors and the separate Beam AI window open unpinned. Turn on **Always on Top** to keep a window above other apps until you turn it off or close the window. Switching tabs keeps your choice.
- In supported plugin views, press **Ctrl+F** to search or **Ctrl+Shift+F** to open filters. On Mac, use **Command** in place of **Ctrl**. Action hints and sort labels show what’s available.
- Windows now recognizes **Delete** for selected items in plugin lists, including the numeric keypad key with Num Lock off. You can still use Delete to edit search text.
- Plugins can offer collapsible sections, round checkboxes beside editable titles and forms that save with **Enter**.

### Beam 0.2.11

- **Windows installer updated.** Screen capture now waits for the first desktop image and keeps the background visible when only the pointer moves. If you installed the earlier Windows build of 0.2.11, download and run the installer again to get this fix.
- Beam AI loads actions from relevant sources on demand. When an unclear request could lead to a broad search, you can choose sources, add details or select **Just answer**. Changes still require approval.
- Expand **Thinking** to see stages before and after tool calls. Clearer activity highlights make it easier to follow work in progress.
- Beam AI checks which edits were saved and offers a shortcut to the plugin’s main view after supported edits. Transfer reviews load editors as you need them.
- Workspace sidebars align nested folders and let you name new files and groups inline.
- Plugin updates can now carry your setup across multiple package renames, even if you skipped an intermediate version.

### Beam 0.2.10

- Beam AI saves launcher conversations in your profile’s history. Switch between chats in the collapsible window sidebar while drafts and replies stay active.
- Your third launcher prompt opens the chat window. If a tool saves a change sooner, your next message opens it. The reply streams in the window, and plugin side chats stay in place.
- Beam AI can work through multi-step requests across compatible plugins. Review and edit proposed transfers, choose whether to copy or move selected items, and undo supported changes.
- Drag desktop widgets together to link them. Use the top-left pin to keep the whole group above other apps. Settings groups visibility switches by plugin, and the widget’s right-click menu handles resizing and removal.
- Dismiss and Snooze clear reminders immediately.
- Compatible plugin updates can carry settings, folder access and widget placements across a package ID change. Update Beam before installing a renamed plugin.
- **Plugin SDK 0.2.10** adds reviewed transfers, package rename metadata and support for asynchronous editor state exports. Manifest API version 1 stays the same.

### Beam 0.2.9

- Drag a widget or a stack beside another stack to link them. Right-click to link horizontally or vertically. Relinking a collapsed card keeps the gap even when a neighboring column is taller.
- List widgets show their plugin icon. Supported widgets can show aligned times and color markers or an interactive month with event dots.
- Plugins can schedule repeating reminders with an end date and exceptions.
- Start a screenshot or GIF from a compatible launcher command. Choose a display or area, watch the three-second countdown before recording, then copy, save or discard the result. Beam keeps the image and destination path out of plugin code.
- **Plugin SDK 0.2.9** adds native capture actions and preference bindings, calendar header actions, month grids, leading row labels and repeating reminders. Manifest API version 1 is unchanged.

### Beam 0.2.8

- When you leave a supported launcher form, choose **Save**, **Discard** or **Cancel**. Beam also asks before hiding the launcher or opening another item. If a required field is missing, the editor stays open with the error.
- Long notes and code have more space in launcher forms. Older password generator fields work again.
- Supported desktop widgets remember their own filters and sort order. Opening the full view carries those choices into the launcher.
- Private editors can move to a separate window without another unlock. For commands that support a 60-second return, open the command explicitly to resume. The normal launcher shortcut opens search.
- **Plugin SDK 0.2.8** adds form leave confirmation, widget selection menus and private session transfers.

### Beam 0.2.7

- Compatible plugin updates and reinstalls keep the workspace folder without prompting, including rebuilt local packages and switches between local packages and the official registry. Changes involving a different custom registry still require confirmation.
- In supported file trees, right-click a file or folder to rename it in place or copy its relative path. You can edit file extensions. Changing an extension leaves the contents unchanged.
- Move an entire folder by dragging it onto another folder or choosing **Move to**. Drop it on blank space to return it to the root.
- Supported editors open images in the same preview tab as documents. Double-click to keep a tab open and click the image to toggle between fit and actual size.
- **Plugin SDK 0.2.7** adds sidebar options for inline renaming, relative paths, folder moves and image tabs.

### Beam 0.2.6

- Beam AI has a floating message field in the launcher, separate chat window and plugin side panels. It grows with multiline drafts and keeps the latest reply visible above it.
- In supported file trees, right-click a saved file and choose **Move to Trash**. Check the path before confirming. Beam checks that the file revision still matches your selection.
- **Plugin SDK 0.2.6** adds confirmation dialogs for sidebar actions and an option to let users move attachments to Trash. Attachment names and contents stay private to Beam.

### Beam 0.2.5

- Beam AI can continue a cut-off answer up to twice automatically. Choose **Continue** below the latest text reply for another segment. Beam checks suspicious endings with your selected model and keeps tools off during checks and continuations.
- When a conversation exceeds the model’s input limit, Beam can summarize earlier messages, text files and webpages. Originals stay in local history. Extra model requests may incur charges. Beam asks before each additional batch of eight summary requests.
- A live status row above the composer shows the current step and elapsed time while you scroll. Choose **Stop** to interrupt recovery.

- Markdown editors save images beside the document by default. Workspace file trees can preview images, reveal attachments, copy files in from Finder or File Explorer and move attachments between folders.
- Workspace editors can show open drafts in the file tree, prefill rename prompts and explain invalid names beside the input.
- Plugins can reveal, rename and trash subfolders. Beam confirms folder removal and changes affecting files outside a plugin’s permission. Beam AI retains its existing Markdown-only review rules.
- **Plugin SDK 0.2.5** adds workspace folder actions, attachment drops, draft rows and chat progress metadata. Workspace listings now require a revision on every file. The manifest API remains at version 1.

### Beam 0.2.4

- Markdown documents open in **Rich text**. Switch to **Source** for the exact Markdown. Rich text replaces the separate Preview mode.
- Edit highlighted code and choose **Copy** to copy a block without its Markdown fences. Pan and zoom Mermaid diagrams freely. Only **Edit diagram** opens their source.
- In supported workspace editors, paste an image or choose **Insert Image**. Beam saves pasted and imported pictures immediately, even if you later discard the draft. Click an image to zoom.
- Markdown tables use a more compact layout. Hover over a table or focus a cell in **Rich text** to reveal editing controls.
- Beam remembers workspace folders during compatible plugin updates and reinstalls when you keep saved data. Changes to the installation source or local worker require confirmation.
- **Plugin SDK 0.2.4** adds `markdownImages` for local pictures and `rebaseMarkdownImages` for adjusting relative image links when moving a document. Remove `markdownPreview` from existing forms and use `markdownDocument` for the built-in editor.

### Beam 0.2.3

- **Before upgrading, save open drafts.** The new folder permissions replace the old Markdown folder grant. After upgrading Beam, install the current versions of affected plugins in **Settings → Plugins** and reconnect their folders. Files on disk stay in place.
- Keep one Beam AI chat per editor window as you open and switch files. Esc and Back keep the panel open within a plugin. To collapse it, click **×** or press **⌘J** on macOS or **Ctrl+J** on Windows. The panel starts at 320 px and remembers your chosen width.
- In supported sidebars, click a file once for a temporary tab. Double-click the file or its tab to keep it open. Editing a preview keeps it open automatically.
- Markdown editing and preview share the same responsive layout. Use **Tab** to insert a tab or indent selected lines and **Shift+Tab** to outdent.
- Plugin SDK 0.2.3 adds custom sidebars and scoped access to text and binary files. Review the requested file types and read or write access before selecting a folder. Beam AI keeps its existing reviewed Markdown and folder operations.

### Beam 0.2.2

- Open Markdown notes directly in a dedicated tabbed window from supported plugins. Switch between **Preview** and **Edit** without saving, or pin the editor above other apps with the lock in the footer.
- Browse nested folders, create notes and groups, and drag a file to move it. Beam moves the saved file and keeps unsaved changes in its tab. Press **⌘B** or **Ctrl+B** to toggle the file tree, including while Beam AI is open.
- Read tall Mermaid diagrams at full size. Pinch on a trackpad or hold **Ctrl** and use the mouse wheel to zoom. Drag to pan or choose **Show full diagram** to expand it inline.

### Beam 0.2.1

- **Ask Beam AI about a screenshot.** Paste it with **⌘V** or **Ctrl+V**, drag an image into chat or use the paperclip. Preview the image before sending it to a vision-capable model. Beam saves the prepared image with the chat and includes it in follow-ups.
- Read Mermaid diagrams, LaTeX equations and highlighted code in Beam AI and plugin Markdown. Expand diagrams, inspect their source and wrap long code lines.
- Open **Thinking** when your provider supplies it. Thinking text stays in memory while the conversation is open.
- Enable **Web Search** under **Beam AI → Tools** and choose Brave Search, Tavily, Exa or a custom endpoint. Turn it on per conversation to search, read top results and open numbered sources.
- Use the lock beside the composer to keep the expanded Beam AI window above other windows.
- See progress and color-coded results when testing model or search connections.
- Open **Tools** in Beam AI to turn tool calls on or off for all chats and profiles. Turning them back on restores your plugin selections.

### Beam 0.2.0

Beam has a new look. The tangerine app icon, search bar and macOS menu bar now share the same three-beam shape. Look for the monochrome version when you open the launcher.

- **Retry a search** without losing your query, filters or scope. Press **Enter** to retry when no result is selectable.
- **Preview files from search and Favorites.** Actions now offers Preview only for formats Beam can try to display. For other files, **Shift+Space** shows how to open them. If opening a file fails, the error stays visible in the preview.
- **Search apps** without being prompted to add a file search folder.

[Watch the launcher tour](https://beam.x21labs.com/launcher/beam-demo.mp4) to see how to preview a PDF and check a deadline with Beam AI. The [refreshed demos](https://beam.x21labs.com/#features) also show how Beam AI, optional plugins and desktop widgets work together.

### Beam 0.1.31

- Beam AI and Quick AI now share one launcher command. Type `ai` to start inline. Choose **↗ Open in Separate Window** to continue with the same chat and unsent draft. Existing chat aliases and Favorites carry over.
- On macOS, the expanded chat stays on the current Space, even over a full-screen app. You can close the floating chat and summon Beam again.
- Choose **Test Connection** on the selected Beam AI profile to check for a reply from the model. This sends a short prompt and uses your API key if configured. Your provider may charge for the request.
- To update a Beam AI API key, enter it in the masked field and choose **Save**.
- Clearing an optional reminder on macOS now lets you save the form.
- Launcher search filters out unrelated commands, files and folders that matched scattered letters. You can still search by initials or compact abbreviations.
- Video results show **Enter** to open the file in your default player. Inline video playback is unavailable.

### Beam 0.1.30

- Try your first search in a three-step tour right below the search bar. Skip it anytime or replay it from **Settings → General → Help → Tutorial**.
- Choose a language, add a search folder or turn off **Open at login** in the tour. Changes take effect immediately and stay saved if you skip the rest.
- Browse plugins or set up Beam AI from the final step. Both are optional.
- During the tour, **Tab** moves between controls. Press **Command+J** on Mac or **Ctrl+J** on Windows to open Quick AI.

### Beam 0.1.29

- Windows finds more apps installed on secondary drives and picks up changes while Beam is running. Use **Search Scope → Add Folder → Add Application Folder** for apps Windows does not register clearly.
- New installations open Beam at login by default. Change this in **Settings → General → Startup**.
- **Plugins** opens on **Registry**, followed by **Installed**. Each tab keeps its own search without separate status and permission filters. Install and update buttons show download progress in place.
- New plugins show their desktop widgets automatically. Plugins tagged **Beam AI** in Beam and on the website enable tool calls unless you previously turned them off.
- Settings checks for plugin updates automatically and shows a red dot beside **Plugins** when an update is available. **Check for Updates** still refreshes the list immediately.

### Beam 0.1.28

- Start a new chat or open chat history directly from the top bar in Beam AI and Quick AI.
- Review short AI edits side by side. Longer passages highlight changed words with red − for removals and green + for additions. Expand the preview to read the full text.
- Open plugin views now stay in sync when you approve or undo an AI edit, including across windows. Update supported plugins to keep unsaved edits and avoid saving confirmed changes twice.
- Collapse a widget to a full-width bar showing its icon, plugin name and title. In **Settings → Widgets**, each plugin’s card groups its widget descriptions, switches and pin controls. Use **…** for size and placement.
- Widgets can now show note titles from a folder you’ve authorized. The read-only index excludes note bodies.
- Beam AI now reads public HTTPS pages only. Existing page snapshots stay in their chats.

### Beam 0.1.27

- Use Beam in English or Simplified Chinese. Beam follows your system language by default. Choose **Settings → General → Language** to switch immediately or return to **Follow system**.
- The language setting applies to Beam’s interface, including the launcher, settings, tray menu and desktop widget controls. Commands, aliases, plugin names and plugin content stay unchanged. Beam AI still chooses the language of its replies.

### Beam 0.1.26

- Manage desktop widgets from one row per widget in **Actions**. Turn one on to connect it to a nearby widget or group. Drag a header to move a row or stack together. Click the broken chain to connect to the nearest available widget. Click a linked chain to detach, or hold Option on Mac or Alt on Windows as you start dragging.
- Collapse a widget to a small letter button. Click the letter to expand or drag it to move. Right-click a card or letter to resize it, hide it or open widget settings. Scroll longer widget lists and hover over a row to highlight it.
- Type **@** in a plugin’s AI sidebar to find saved items, including items outside the current filter, alongside plugins and tools. This replaces **@current**. Update supported plugins in Settings to use item mentions.
- Beam AI can check the current local time. Chat activity shows readable actions and status while keeping internal arguments and provider reasoning out of view.
- Right-click a supported plugin row for its actions. Calendar views keep navigation and the Today shortcut together as lists grow.
- Fixed a flash when opening Beam AI directly from the search bar.

### Beam 0.1.25

- Paste a public HTTPS link into Beam AI to read the page. Ask follow-up questions using the saved snapshot, or expand the links beside a source and choose **Read in chat**. Beam asks before following a suggested link.
- Find saved plugin commands in search and Favorites without granting live search access.
- On macOS, the launcher now floats at a lower window level so it can display Mandarin input candidates above the search field.

### Beam 0.1.24

- Choose **Reset Settings** in **Settings → General** to start over with your plugins and their data intact. **Erase All Data** also removes downloaded plugins, saved data and connection keys. Both choices require confirmation and restart Beam. Updating Beam keeps your data.
- Favorites load faster and stay pinned when a command is renamed. Keyboard shortcuts and the Actions menu now act on the same result.
- Beam AI stays built in. When you uninstall a downloaded plugin, you can keep its data for a later reinstall or delete it. The Restore Bundled option has been removed.
- Beam stops plugin workers when their work ends or is canceled. Escape returns to the launcher from a plugin’s main screen and goes back one screen in nested views.

### Beam 0.1.23

**Before updating**, save any Beam AI conversations you need and make sure you have your connection details and API keys. You’ll need to recreate saved connection profiles and reenter keys. Recreating a profile won’t restore its previous chat history.

- Manage all desktop widgets in **Settings → Widgets**. Expand a plugin to see its widgets and adjust each one. Reenable your widgets after updating. Size, position and pin settings start from defaults.
- Hide a widget from its header or pin it above other apps on the current desktop. Hiding a widget keeps its layout and pin state across restarts.
- Search for a widget’s toggle commands or open **Actions** with Command+K on Mac or Ctrl+K on Windows. Pinning a hidden widget also shows it.
- Use **Hide All** and **Show All** in Settings or the tray to temporarily hide and restore the widgets you had visible.

### Beam 0.1.22

- Beam AI is built in. Fresh installs start without downloaded plugins. Choose plugins under **Settings → Plugins → Registry**. Upgrading keeps your existing plugins and data.
- Add desktop widgets from a supported plugin’s Settings tab. Choose Small or Medium, drag a card by its header, and hide or show all cards from Beam’s menu bar or system tray.
- Use widget actions directly on the desktop. Beam checks for newer changes before saving an edit and keeps reminders in sync.
- Plugin editors can display a status badge beside the title and put frequently used actions in the footer. Check for plugin updates under **Settings → Plugins** to get the new controls.

### Beam 0.1.21

- Escape and Back now handle one layer at a time. Close a menu, clear a filter or step out of a nested view and return to the launcher with keyboard focus restored.
- Use **Test Connection** on new or saved Beam AI profiles to check the endpoint without sending a key or a prompt. Redirect, proxy, timeout and server errors include suggested next steps.
- Find plugins by command, alias or keyword. Filter by status and permission, review version and permission changes before updating, and turn off live search from the Installed menu.
- Existing installations can use **Settings → Plugins → Check for Updates** to get the latest navigation support. Review live search access after updating a worker.

### Beam 0.1.20

- Restored plugin browsing, installation and updates through [catalog.json](https://beam.x21labs.com/plugins/catalog.json). Upgrade from v0.1.19 if the registry returns HTTP 404.
- Fixed copying plugin results on macOS. Beam now uses the system clipboard after checking the plugin’s permission.
- New installations include updated default plugins that return to search when you press Escape. On existing installations, update the plugins in **Settings → Plugins**. Review live search access after updating.
- If you still use v0.1.18 or earlier, open [Beam v0.1.19](https://github.com/x21labs/beam/releases/tag/v0.1.19) once before moving to a later build. It transfers saved website shortcuts into plugin storage. Later builds leave the old records untouched and skip this transfer.

### Beam 0.1.19

- Preinstalled plugins can be updated, removed and reinstalled from the registry. Upgrading Beam respects your removals. Beam AI stays built in.
- Review which plugins can read what you type in main search. Turn live search on or off in each plugin’s settings. Only the verified copies included with Beam start with access.
- Plugin authors can return live search results and embed forms and lists directly in Settings.
- Beam returns to main search after 10 seconds hidden. Save edits before switching away or use **Keep on screen** to keep working.
- Type a plugin’s exact name to open its main command ahead of a same-named app. Command rows identify the plugin they belong to. Authors can set `primaryCommand` and `alternateNames` in the manifest.
- Click a launcher result once to select it and again to open it. Enter still opens the highlighted result immediately.
- Beam can download up to three plugin installs or updates at once. Additional downloads wait in a queue. Track each download and retry failed updates separately.
- On Windows, the screen color picker hides the pointer and centers the magnifier over the sampled pixel where screen space allows.

### Beam 0.1.18

- On Windows, click the desktop and summon Beam to open it on the monitor under the pointer. When an app has focus, Beam still opens on that app’s monitor.
- Windows reminders preserve keyboard focus, and the screen color picker adjusts to each monitor’s display scaling.
- Beam AI shows live tool activity and keeps your latest question in view. Expand proposed changes to compare values, skip individual edits and review related deletions together.
- Plugins can show batch actions and calendar dots with counts on hover. Open views can refresh as soon as you approve a change.
- On macOS, a pinned launcher stays in its Space when you switch desktops. Summon Beam in another Space to bring the same session there.
- Plugin command menus in search now focus on running, pinning and configuring the command. The Web row and web search shortcut remain available.

See [GitHub Releases](https://github.com/x21labs/beam/releases) for the full release history.

## Plugin distribution

Desktop installers include Beam AI. Local builds and release builds use the same resources. Downloadable plugins ship through the registry independently of the desktop release.

For changes to downloadable archives, bump the matching versions in `manifest.json` and `package.json` in [beam-plugins](https://github.com/x21labs/beam-plugins). Verify the exported catalog and versioned `.beam-plugin` archive before merging. Documentation-only edits outside the archive need no version bump. Changes under `plugins/` on the upstream `main` branch automatically trigger the [website workflow](website.md#plugin-pages). Check the website run for the final deployment result.

When a plugin adopts [grouped aliases](plugin-developer-guide.md#grouped-aliases), verify its full shortcuts and command names. Check that disabling the plugin releases its prefix and that a conflict blocks reactivation. A plugin catalog deployment does not update the desktop host or publish the SDK.

Public releases must increase the semantic version whenever archive contents change. The website compares the SHA-256 digest with the current published entry. An identical rebuild is allowed. For rollback, restore the last good sources and release them with a higher version. For local testing use **Install from File…** to replace the same version.

### Packaging downloadable plugins

1. In the plugin checkout run `pnpm install --frozen-lockfile`, `pnpm test` and `pnpm build`. Run `node --test scripts/archives.test.mjs` to compare the packaged files with the build outputs.
2. Run the [website build](website.md#local-development) against those archives. Check the catalog revision and SHA-256 after deployment. The production job verifies manifest fields, sizes, static WebP previews and version progression before uploading. Keep the worker within 4 MiB, the unpacked package within 32 MiB and the public download within 25 MiB.
3. After an SDK release, the [SDK upgrade workflow](https://github.com/x21labs/beam-plugins/actions/workflows/update-sdk.yml) checks npm daily, compares the SDK with the tagged Beam build and verifies every consumer. Review the generated branch or pull request using the [upgrade checklist](https://github.com/x21labs/beam-plugins#sdk-upgrades). The CLI packages keep their own release cycle. A desktop build continues to work without the catalog checkout.
