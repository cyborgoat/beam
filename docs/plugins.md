# Plugins and commands

Beam includes [Beam AI](ai-chat.md). Choose any additional plugins from the [plugin directory](https://beam.x21labs.com/plugins) or a package you trust. App upgrades keep your existing plugins and data.

## Install a plugin

1. Open **Settings → Plugins → Registry**.
2. Search for a plugin and open its overview. Review the examples, screenshots and access it requests.
3. Choose **Install**. Beam checks the package and installs it if validation succeeds.
4. Find the plugin under **Installed**. Try a command from its overview in the launcher.

For a local build, choose **Install from File…** and select the generated `.beam-plugin` archive. To build one yourself, follow [Build your first plugin](build-a-plugin.md).

## Browse by access or status

In **Settings → Plugins**, search for a name, command, shortcut or keyword. Installed and Registry keep separate searches and filters. Use **Updates** to see available versions. **Update All** still includes updates hidden by your filters.

The permission filter shows what a plugin requests. Choose **Live access** under Installed to see grants. Open the plugin menu to turn off live search, or review and enable it in the plugin’s settings. New permissions appear next to updates.

Press ↓ in the search field to focus the first match or Enter to open it. Escape or Back returns to the previous plugin view. A nonempty plugin filter clears first. Leaving the detail page restores focus to the plugin row.

## Find a command

In **All**, type a plugin’s full name or an alternate name to see its main command as **Best Match**. The row shows the plugin name and **Plugin** on the right. Press Enter to open it. You can also search for the main command by its own title.

Other commands show their plugin’s name on the right. When a shortcut hint occupies that space, the plugin name appears beside the title. Plugins with several commands can leave the main command unset.

## Customize command aliases

Open the installed plugin’s **Commands** tab and give a command an alias. A plugin with grouped commands has one main alias. Type it in Beam to see the available subcommands.

Plugins can register saved items as commands. You can find them by name, assign aliases or pin them to Favorites without granting live search access. Each enabled alias belongs to one command or group. If Beam reports a conflict, choose **Fix alias** in Installed or rename the existing alias. Disabling a plugin frees its alias while keeping the saved value.

**Reset to Defaults** re-enables a plugin and restores its default settings and command aliases. Saved items and files are kept.

## Desktop widgets

Open **Settings → Widgets** or search Beam for **Widgets**. Expand an installed plugin to see its widgets. Turn one on to show it on the desktop. Expand the widget to choose **Small** or **Medium**, reset its position or remove its saved placement. Removing a widget preserves the plugin’s data.

Drag the header to move a widget. Click the pin to keep it above other apps on this desktop. Click **Hide** to put it away until you show it again. Beam remembers visibility, size, position and pinning across restarts. Anyone who can see your screen can read a visible widget.

Search for the widget’s name or **Toggle Always on Top**. You can also use **Actions** (⌘K on macOS or Ctrl+K on Windows by default) in the plugin or on its launcher results. Pinning a hidden widget shows it immediately.

**Hide All** in Widgets settings and **Hide Widgets** in the tray temporarily hide the same set of widgets for this session. **Show All**, **Show Widgets** or showing a single widget restores the previously visible widgets. Individually hidden widgets stay hidden until you explicitly show them. Disabling a plugin suspends its widgets. Uninstalling it removes their placements.

## Live search

**Allow live search** lets a plugin read everything you type in the main launcher search box in **All**. That can include private text. New installations require your consent before a plugin can receive queries.

Open the plugin’s **Settings** tab to grant or revoke access. Recheck this permission after an update changes the worker code or after a local reinstall. When access is off, you can still open ordinary commands explicitly.

## Edit in a separate window

In a supported editor, choose **Pop Out** or press **Command+Shift+Enter** on Mac or **Ctrl+Shift+Enter** on Windows. The window stays open while you use Beam for another search.

- Click **+** to create a tab or the magnifying glass to open a saved document.
- Click a tab to switch documents. Opening the same document twice selects the existing tab.
- Move or resize the window as needed. Beam remembers its position and size.

Save before quitting. Editors that support [draft recovery](faq.md#can-plugins-recover-unfinished-edits) keep a separate local copy of unfinished edits. Recovering a draft still requires saving it to update the original file.

## Review connections

For plugins that use online services, select the installed plugin in Settings. Allow only the domains you want it to use. Choose **Disconnect** to remove an existing connection.

## Update a plugin

Open **Settings → Plugins** and choose **Check for Updates**. Review new permissions in the plugin overview. Choose **Update** for one plugin or **Update All** for all available updates.

If **Update** is missing, compare the installed version with the registry version. Beam offers updates only for newer versions. To reinstall the same version, use **Install from File…** with a trusted package. A replacement with the same ID can reuse saved data. Reconnect any Markdown folder after a local reinstall.

## Resolve a problem

If a plugin stops responding, check whether your last action took effect before repeating it. Choose **Restart Plugin** to reopen it. For installation failures, check **Plugin Load Issues** in Settings. Check the registry URL if the expected plugin is missing.
