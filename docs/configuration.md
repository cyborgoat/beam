# Configuration

Type `beam settings` in the launcher or open **Settings** from the menu bar or system tray. Search settings by name, or select a page in the sidebar.

## AI connections and access

In **Settings → Beam AI**, [connect a model](ai-chat.md) or disable Beam AI. Choose **Tools** to allow agent tool calls and manage access separately for each plugin.

## Change a shortcut

1. Open **General → Hotkeys** and select **Open Beam**.
2. Press the combination you want to use. Choose a different combination if another app already uses it.
3. Close Settings and try the shortcut twice. Beam should appear and then hide.

You can also change shortcuts for Actions, web search, revealing a file, copying a path and opening a terminal. **Reset Hotkeys** in the General header restores the defaults. See the [keyboard reference](shortcuts.md).

## Start at login

In the installed app, turn on **General → Startup → Open at login**. Beam starts in the menu bar or tray at sign-in. Use your shortcut to bring up the launcher. The startup switch is disabled in development builds.

## Adjust the appearance

Choose **Appearance** and select **System**, **Light** or **Dark**. System follows the operating system’s theme. Move the opacity slider toward 100% if the desktop shows through the launcher too strongly.

## Choose folders and file types

Use **Search Scope → Search Folders** to add, edit or remove a folder. Removing a path stops Beam from searching it and leaves your files on disk. **Reset to Defaults** restores the default folder list and keeps your file type choices.

In **Result Types**, enable the categories you want. Add a custom extension such as `.sketch` for a design tool. Toggle **Applications** to control folders marked **Apps · Automatic**. Use **Refresh** to rescan.

## Manage search history

In **General → Search Ranking**, **Learn from opened items** influences the order of results. **Remember search preferences** helps Beam remember your choices for a query. Turn off both to stop recording and using this history. Choose **Clear search history** to erase earlier entries.

## Choose a terminal

Search Settings for `Default terminal` and choose an available terminal. Select a project folder in Beam and run **Open in Terminal** from Actions to check the result.

**Automatic** uses Apple Terminal on macOS. On Windows, Beam tries Windows Terminal first and falls back to Command Prompt. To use PowerShell or WSL, select the appropriate default profile in Windows Terminal. You can also choose Alacritty or Warp on either platform if installed.

## Set up a Quicklink

1. Open **Settings → Quicklinks** and choose **Add Quicklink**.
2. Enter a name, such as **GitHub search**, and the URL `https://github.com/search?q={query}`.
3. Give it an unused alias such as `gh` and save it.
4. Open Beam and type `gh beam`. Press **Enter** to search GitHub in your browser.

The `{query}` placeholder takes the text after the alias. For a bookmark, enter the site URL without a placeholder.

## Customize Calculator

Open **Settings → Calculator** to choose the prefix, automatic detection and decimal formatting. Pick what Enter copies, such as the raw result or the full expression, and whether Beam hides after copying. Test with `calc 10 / 3`.
