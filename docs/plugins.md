# Plugins and commands

Beam includes [Beam AI](ai-chat.md). Choose any additional plugins from the [plugin directory](https://beam.x21labs.com/plugins) or a package you trust. App upgrades keep your existing plugins and data.

## Install a plugin

1. Open **Settings → Plugins → Registry**.
2. Search for a plugin and open its overview. Review the examples, screenshots and access it requests.
3. Choose **Install**. A spinner and download percentage replace the button while Beam downloads and checks the package.
4. Find the plugin under **Installed**. Try a command from its overview in the launcher.

Beam shows the plugin’s desktop widgets automatically. The **Beam AI** tag means a plugin provides AI tools. Installing one enables tool calls for all selected integrations unless you turned them off. Enabled tools can share private data with your model. Review access in **Settings → Beam AI → Tools**.

For a local build, choose **Install from File…** and select the generated `.beam-plugin` archive. To build one yourself, follow [Build your first plugin](build-a-plugin.md).

## Search plugins

In **Settings → Plugins**, search for a name, command, shortcut or keyword. Registry opens first. Installed is the second tab. Each tab keeps its own search. **Update All** includes plugins outside the search results.

Open a plugin to review its requested permissions. Check or change **Allow live search** in the plugin’s Settings tab. You can also turn it off from the plugin menu in **Installed**. New permissions appear next to updates.

Press ↓ in the search field to focus the first match or Enter to open it. Escape or Back returns to the previous plugin view. Leaving the detail page restores focus to the plugin row.

## Find a command

In **All**, type a plugin’s full name or an alternate name to see its main command as **Best Match**. The row shows the plugin name and **Plugin** on the right. Press Enter to open it. You can also search for the main command by its own title.

Other commands show their plugin’s name on the right. When a shortcut hint occupies that space, the plugin name appears beside the title. Plugins with several commands can leave the main command unset.

Right-click an item in a list, calendar, grid or table to see its actions. In a list that supports multiple selection, right-click a selected item to act on the group.

## Customize command aliases

Open the installed plugin’s **Commands** tab and give a command an alias. A plugin with grouped commands has one main alias. Type it in Beam to see the available subcommands. Some have several words. If several commands match, press ↓ for the first or ↑ for the last, or click a command. Press Enter to open your selection. You can also keep typing until only one command matches and press Enter. When customizing a shortcut, use spaces between words and commas between alternatives.

Plugins can register saved items as commands. You can find them by name, assign aliases or pin them to Favorites without granting live search access. Each enabled alias belongs to one command or group. If Beam reports a conflict, choose **Fix alias** in Installed or rename the existing alias. Disabling a plugin frees its alias while keeping the saved value.

**Reset to Defaults** re-enables a plugin and restores its default settings and command aliases. Saved items and files are kept.

## Desktop widgets

Open **Settings → Widgets** or search Beam for **Widgets**. Click a plugin’s header to expand or collapse its widget list. The header shows how many widgets are on. Beam remembers which sections you leave open. Use each widget’s switch to show or hide it.

List widgets show the plugin icon beside the title. In a month widget, use the arrows to browse months, click the month name to return to today and click a day to open it.

Scroll inside a widget to see more rows. Hover over a row to highlight it. Use its title to open it or its check button to complete it when available.

When you turn on a widget, Beam restores its place in a saved group. New and detached widgets stay separate until you drag them into a group.

To group widgets, drag a header above, below or beside another widget and release when both glow. Drag any header to move the whole group. Join stacks side by side, add a widget beside one member or link rows vertically. Beam remembers groups across restarts.

Click the chain on a grouped widget to **Detach widget**. To pull a single widget out in one motion, hold **Option** on macOS or **Alt** on Windows as you start dragging its header. This skips snapping for that drag. The remaining widgets close the gap.

Beam closes the gap when you detach or hide a widget. A taller widget in the next column leaves the spacing in your column unchanged. A group takes the pin setting of the widget or group you join. Detached widgets keep that setting.

To free up space temporarily, click **Collapse widget** in the header. The widget becomes a slim bar with its icon, plugin name and title. It keeps its width, pin setting and place in the group. Drag the bar to move it or click anywhere on it to expand. Reopening a hidden widget or restarting Beam restores the full card.

Right-click the card or its collapsed bar to open the native widget menu. You can also Control-click on macOS. Choose **Small** or **Medium** under **Size**. A checkmark shows the current size. Each widget keeps its own size, even in a group. Other widgets in the group may move to make room. **Remove Widget** clears the placement and its display preferences. The plugin’s data stays intact. Use **Edit Widgets…** to open Settings.

Click the pin to keep a widget above other apps on this desktop. In a group, only the top-left visible widget shows the pin. Its setting applies to every member, including hidden widgets. You can also change it from any member in launcher Actions. Beam remembers visibility, size, position and pinning across restarts. Anyone who can see your screen can read a visible widget.

Search for the widget’s name or **Toggle Always on Top**. Open **Actions** (⌘K on macOS or Ctrl+K on Windows) in the plugin or on a launcher result. Under **Widgets**, click the name or switch to show or hide a widget. The pin keeps it above other apps and also shows it if hidden. The menu stays open so you can adjust several widgets. With the search field empty, use ↑ and ↓ to choose a row, ← and → to choose the switch or pin, and Enter to toggle it.

**Hide All** in Widgets settings and **Hide Widgets** in the tray temporarily hide the same set of widgets for this session. **Show All**, **Show Widgets** or showing a single widget restores the previously visible widgets. Individually hidden widgets stay hidden until you explicitly show them. Disabling a plugin suspends its widgets. Uninstalling it removes their placements.

## Live search

**Allow live search** lets a plugin read everything you type in the main launcher search box in **All**. That can include private text. New installations require your consent before a plugin can receive queries.

Open the plugin’s **Settings** tab to grant or revoke access. Recheck this permission after an update changes the worker code or after a local reinstall. When access is off, you can still open ordinary commands explicitly.

## Edit in a separate window

Some plugins open documents directly in a separate window. For inline editors, choose **Pop Out** or press **Command+Shift+Enter** on Mac or **Ctrl+Shift+Enter** on Windows. The window stays open while you use Beam for another search.

- Use the sidebar button to show or hide a plugin’s navigation. In a separate editor window, **⌘B** on Mac or **Ctrl+B** on Windows also toggles it. The sidebar docks on the left when there’s room and opens over the content in narrow views. Beam AI stays open independently on the right and keeps the same conversation when you change files.
- In sidebars that support previews, click a file once to open a temporary tab. Its title appears in italics. Switching files replaces it. Double-click the file or tab to keep it open. Editing a file also keeps its tab open.
- In file trees that accept drops, drag files from Finder or File Explorer onto a folder or onto blank space for the root. Beam copies files up to 8 MiB each and reports any name conflicts. Click an image attachment to preview it or another attachment to reveal it. Right-click an image to reveal it too.
- In supported editors, images share the document preview tab. Double-click a file to keep it open. Choose **Copy Relative Path** to copy a file or folder path from the workspace root.
- Drag a folder into another folder or choose **Move to** to move the whole subtree. Drop on blank space to move it to the root.
- Drag an attachment within the tree to move it to another folder, or right-click and choose **Move to**. Drop on blank space to return it to the root. Update links to the moved file manually.
- In supported trees, right-click a file or folder and choose **Rename**. The filename is fully editable, with the portion before the extension selected. Changing the extension leaves the contents unchanged. Press Enter to apply the name or Escape to cancel. Update any links that use the old name.
- In supported trees, right-click a saved file or folder and choose **Move to Trash**. Check the path before confirming. Moving a folder to Trash includes its contents.
- In editors that show unsaved files, hover over a **Draft** row to check its proposed path. Click the row to return to that tab. Saving creates the file and discarding removes the draft.
- Click **+** to create a tab or the magnifying glass to open a saved document. **⌘P** on Mac or **Ctrl+P** on Windows also opens the document picker.
- Folder-backed editors open unpinned. Click the lock in the bottom-right corner to keep the window above other apps. The lock applies to all tabs until you click it again or close the window.
- Click a tab to switch documents. Opening the same document twice selects the existing tab.
- Move or resize the window as needed. Beam remembers its position and size.

Save before quitting. Editors that support [draft recovery](faq.md#can-plugins-recover-unfinished-edits) keep a separate local copy of unfinished edits. Recovering a draft still requires saving it to update the original file.

## Edit Markdown and insert images

Documents open in **Rich text**. Select text to format it or use **Source** to edit the Markdown directly. Switching modes alone leaves your text unchanged. A rich-text edit can normalize whitespace, list markers, code fences and reference-style links. Use Source when exact formatting matters. If the editor cannot import a document, Beam opens it in Source.

Type `/` at the start of an empty paragraph for formatting commands. Enter continues a list, Tab nests the item, Shift+Tab moves it out and Shift+Enter starts another line in the same item. Press Enter on a blank item to exit a level.

In workspace-backed editors, type `[[` or `[label](` to find documents and attachments. Type `![[` or `![alt](` for media. Use arrows and Enter or Tab to insert a relative Markdown link, or Escape to keep your text. In rich text, click a link to open the document, play supported media, open a PDF or reveal other files.

For syntax highlighting in **Rich text**, add a supported language such as `js` or `python` after the opening code fence. Colors update as you type. Choose **Copy** in the upper right of a code block to copy its current contents, including indentation and line breaks, without the Markdown fences.

Hover over a table or focus a cell to reveal its controls. Use the handles above columns and beside rows to insert or remove them. The column menu also controls text alignment. The **+** buttons add a row at the bottom or a column on the right. To remove the whole table, open **Table actions** (**…**) at the upper left and choose **Delete table**. Use **Tab** and **Shift+Tab** to move between cells.

A fenced `mermaid` block displays a diagram. Choose **Edit diagram** to open its source and see the drawing update as you type. Clicking or panning the diagram keeps the source closed. Choose **Done** or press Escape to finish. If the diagram cannot render, you can still choose **Edit diagram** to fix the source.

In a workspace editor with image support, paste a screenshot into the body or click **Insert Image**. Selecting text first uses it as the image description. By default, Beam saves images immediately beside the document, using the selected folder for a draft. Insert Image links to a picture already there and copies one selected elsewhere. Plugins can also choose a shared image folder. Removing a link or discarding a draft leaves the file on disk.

In Source, write `![Diagram](diagram.png)` for a path relative to the document. Use angle brackets for spaces, as in `![Diagram](</Users/me/Pictures/Diagram A.png>)`. Absolute paths such as `C:/Pictures/diagram.png` depend on the computer. Beam displays linked local images outside the workspace without prompting. Use Insert Image to make a portable copy.

Click an image to enlarge it, click again to switch between fit and actual size, and press Escape to close. Beam supports PNG, JPEG, WebP and GIF up to 8 MiB and shows the first frame of animations. Check the path and choose **Retry** if an image is missing. Web images and raw HTML are disabled.

## Workspace folders

When upgrading from Beam 0.2.2 or earlier, save your drafts first. After upgrading Beam, install the latest versions of your folder-based plugins from **Settings → Plugins → Registry**. Reconnect their folders to grant access under the new permission model. Your files stay in place.

Plugins with multiple workspaces use one parent location. Each visible, direct subfolder becomes a workspace. Files directly in the parent stay outside the index. Beam keeps the active folder if it belongs to that location. Otherwise, it opens a sole subfolder or lets you choose among several. A previous standalone folder stays available until you choose a parent. Choose its parent to keep using it alongside its siblings. Changing the location leaves all files in place.

Switching changes the active folder for search, widgets and Beam AI. Finish pending side chats before switching. The new folder starts a fresh side chat and keeps earlier conversations in Chat History. Confirm **Revoke access** to disconnect the location and its subfolders.

Check the allowed file types and whether the plugin can edit, move or trash files. An asterisk (`*`) means all file types. Access includes subfolders. Choose a dedicated folder if you want to share only a few files.

When a plugin offers folder actions, moving a folder to Trash affects everything inside it. Beam asks first. It also asks before renaming folders containing files outside the plugin’s permission. Confirming moves those files with their folder without expanding the plugin’s access.

Beam automatically keeps the folder for the same plugin ID, file types and write access when you update or reinstall from the same source. This includes rebuilt local packages and switching between a local package and the official registry. Only install files you trust. A local replacement with matching access inherits the folder immediately. Switching to or from a different custom registry requires confirmation. A change to file types or write permission requires choosing a folder again.

Go to **Settings → Plugins** and select the plugin to change or disconnect its folder. Uninstalling with saved data keeps the folder choice for a future reinstall. Disconnecting or selecting **Also delete saved data** forgets it. Your workspace files stay in place. Launcher search folders are managed separately.

## Review connections

For plugins that use online services, select the installed plugin in Settings. Allow only the domains you want it to use. Choose **Disconnect** to remove an existing connection.

## Update a plugin

Beam checks for updates to installed plugins when you open Settings and reuses the result for 15 minutes. A red dot beside **Plugins** means an update is available. Choose **Check for Updates** to refresh immediately.

Open **Settings → Plugins** to review new versions and permissions. Choose **Update** for one plugin or **Update All** for all available updates. The dot clears when no updates remain.

If **Update** is missing, compare the installed version with the registry version. Beam offers updates only for newer versions. To reinstall the same version, use **Install from File…** with a trusted package. A replacement with the same ID can reuse saved data. See [workspace folders](#workspace-folders) for when Beam asks to reuse a folder.

## Resolve a problem

If a plugin stops responding, check whether your last action took effect before repeating it. Choose **Restart Plugin** to reopen it. For installation failures, check **Plugin Load Issues** in Settings. Check the registry URL if the expected plugin is missing.
