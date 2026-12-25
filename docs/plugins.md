# Plugins and commands

Beam includes [Beam AI](ai-chat.md) and preinstalls a set of standard plugins. You can update, uninstall and reinstall the standard plugins. Upgrading Beam keeps your installed versions and respects removals. Install additional commands from the [plugin directory](https://beam.x21labs.com/plugins) or from a package you trust.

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

Enabled commands and saved plugin items share aliases. If Beam reports a conflict, choose **Fix alias** in Installed or rename the existing alias. Disabling a plugin frees its alias while keeping the saved value.

**Reset to Defaults** re-enables a plugin and restores its default settings and command aliases. Saved items and files are kept.

## Desktop widgets

In **Settings → Plugins → Installed**, open a plugin’s **Settings** tab. If it offers **Desktop Widgets**, switch on a card and choose **Small** or **Medium**. Cards start off. Anyone who can see your desktop can read a visible card.

Drag the header to move a card. Beam remembers its position and size. Choose **Reset Position** in the same settings to bring it back to your primary display. Hover over a card and click **×** to remove it without deleting the plugin’s data.

Use **Hide Widgets** in the Beam menu bar or system tray to hide all cards for this session. Choose **Show Widgets** to bring them back. Disabling a plugin suspends its cards. Uninstalling it removes their placements.

## Live search

**Allow live search** lets a plugin read everything you type in the main launcher search box in **All**. That can include private text. Verified plugins included with Beam may start with this permission enabled. Other installations require your consent.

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
