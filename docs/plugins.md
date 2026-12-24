# Plugins and commands

Beam includes Calculator, Quicklinks and [Beam AI](ai-chat.md). Install additional commands from the [plugin directory](https://beam.x21labs.com/plugins) or from a package you trust.

## Install a plugin

1. Open **Settings → Plugins → Registry**.
2. Search for a plugin and open its overview. Review the examples, screenshots and access it requests.
3. Choose **Install**. Beam checks the package and installs it if validation succeeds.
4. Find the plugin under **Installed**. Try a command from its overview in the launcher.

For a local build, choose **Install from File…** and select the generated `.beam-plugin` archive. To build one yourself, follow [Build your first plugin](build-a-plugin.md).

The catalog restarted at version 0.0.1 with Beam 0.1.10. If you have a higher development version, download the package from its directory page and use **Install from File…** over the existing copy. Reconnect any notes folder when prompted. Automatic updates resume when the registry version exceeds the installed version.

## Customize command aliases

Open the installed plugin’s **Commands** tab and give a command an alias. A plugin with grouped commands has one main alias. Type it in Beam to see the available subcommands.

Enabled commands and Quicklinks share aliases. If Beam reports a conflict, choose **Fix alias** in Installed or rename the existing alias. Disabling a plugin frees its alias while keeping the saved value.

## Edit in a separate window

In a supported editor, choose **Pop Out** or press **Command+Shift+Enter** on Mac or **Ctrl+Shift+Enter** on Windows. The window stays open while you use Beam for another search.

- Click **+** to create a tab or the magnifying glass to open a saved document.
- Click a tab to switch documents. Opening the same document twice selects the existing tab.
- Move or resize the window as needed. Beam remembers its position and size.

Save drafts before quitting. Open tabs and unsaved edits are held in memory.

## Review connections

For plugins that use online services, select the installed plugin in Settings. Allow only the domains you want it to use. Choose **Disconnect** to remove an existing connection.

## Update a plugin

Open **Settings → Plugins** and choose **Check for Updates**. Update one plugin or select **Update All**. You can start additional downloads while others run. Beam downloads up to three packages at once and queues the rest. Review new permissions in the plugin overview before updating. Beam reports any failures and continues with the remaining updates.

## Resolve a problem

If a plugin stops responding, check whether your last action took effect before repeating it. Choose **Restart Plugin** to reopen it. For installation failures, check **Plugin Load Issues** in Settings. Check the registry URL if the expected plugin is missing.
