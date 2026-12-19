# Beam FAQ

## About Beam

### What is Beam?

Beam is a free desktop launcher for macOS and Windows, published by x21labs under the [MIT license](../LICENSE). Open it with Option+Space on a Mac or Alt+Space on Windows. Type an app name, search for a file or enter a calculation. Press Enter to use the selected result.

### Is Beam cross-platform?

Yes. Beam ships for macOS on Apple silicon and Intel Macs and for Windows x64. There is no official Linux installer. On macOS, Beam uses the menu bar and reveals files in Finder. On Windows, it uses the system tray and File Explorer. See the [platform shortcut table](../README.md#usage).

### Does Beam work offline?

App launching, local file search, previews, favorites and Calculator work offline. Web searches open in your browser. The online plugin directory, plugin downloads and update checks require a connection. You can install a local `.beam-plugin` file from **Settings → Plugins → Install from File…**.

### Does Beam search inside documents?

Built-in file search matches names and paths. On first launch, Beam includes Desktop, Documents, Downloads, Pictures, Music and Videos (Movies on macOS) where available. Add other folders and file types in **Settings → Search Scope**. Use `ext:pdf in:downloads` to find PDFs in Downloads and press Shift+Space to preview a match. See the [file search guide](https://beam.x21labs.com/guides/file-search) for date and folder filters.

### How do I change search folders?

Open **Settings → Search Scope → Search Folders**. Choose **Add Folder** or the pencil beside a path. Paste a full path, such as `D:\Projects` or `~/Projects` on macOS, or choose **Browse**. Press Enter or **Save** to apply. Escape cancels the edit. The × button removes a folder from search and leaves its files on disk.

Beam includes subfolders. If a parent folder remains listed, removing a nested entry leaves its files searchable through the parent. You can remove every editable folder and keep searching apps and commands. Beam remembers your changes after restart. To show or hide the folders marked **Apps · Automatic**, toggle **Applications** in **Result Types**.

**Reset to Defaults** replaces your editable folders with the available first-launch folders after confirmation. Adding or resetting folders keeps your file filters unchanged. If a media file is missing, enable the matching category in **Result Types**.

### Why is a newly installed app missing?

Beam updates app results automatically while it runs. On macOS, check that the app is in Applications or your home folder’s Applications directory. On Windows, check that it has a shortcut or executable under Start Menu → Programs. In **Settings → Search Scope**, make sure **Applications** is enabled under **Result Types**. Select **Refresh** to scan again.

### How do I find downloads saved by a Windows app?

In **Search Scope → Add Folder**, choose **Browse Roaming** to open the Windows Roaming folder. Select the app’s specific downloads or documents folder, then save the path. You can also paste a path such as `%APPDATA%\MyApp\Downloads` in **Add Folder**. Replace `MyApp` with the folder your app uses. Beam does not add all of Roaming to file search by default.

## Download and install

### Where do I get Beam?

Download the latest installer from [beam.x21labs.com](https://beam.x21labs.com) or [GitHub Releases](https://github.com/x21labs/beam/releases).

| Platform | File |
| --- | --- |
| macOS (Apple silicon) | `Beam-<version>-macos-arm64.dmg` |
| macOS (Intel) | `Beam-<version>-macos-x64.dmg` |
| Windows (x64) | `Beam-<version>-windows-x64.exe` |

See [Releases](releases.md) for how tags publish these assets.

### How do I install on macOS?

1. Open the `.dmg`.
2. Drag **Beam** into **Applications**.
3. Eject the disk image, then open Beam from Applications (not from the `.dmg`).

### How do I install on Windows?

Run the `.exe` installer and follow the prompts. Prefer installing for your user account if the installer offers that choice.

## macOS warnings (“unidentified developer” / Gatekeeper)

### Why does macOS say Beam is damaged, can’t be opened, or is from an unidentified developer?

Beam’s macOS builds are signed **ad hoc** and are **not notarized**. Gatekeeper treats apps without Developer ID + notarization as untrusted until you allow them once.

### How do I allow Beam on macOS?

1. Try opening Beam from **Applications**. If macOS shows a block dialog, click **Done** or **Move to Trash** (do not trash it yet if you still want to install).
2. Open **System Settings → Privacy & Security**.
3. Scroll to the security section near the bottom. You should see a note that Beam was blocked.
4. Click **Open Anyway**, then confirm **Open** in the follow-up dialog.

After you allow it once, normal launches from Applications should work. If the “Open Anyway” row is missing, open Beam again from Applications so macOS records the blocked attempt, then return to Privacy & Security.

On older macOS versions the same control lives under **System Preferences → Security & Privacy → General**.

### The DMG mentions Privacy & Security — is Beam notarized?

No. The installer background and this FAQ only explain how to **allow** an unsigned / non-notarized build. They do not claim Apple notarization or a Developer ID signature.

## Windows warnings (SmartScreen)

### Why does Windows say the app is unrecognized or unsafe?

The Windows installer is **unsigned**. SmartScreen warns when it does not recognize the publisher.

### How do I run the installer anyway?

1. If SmartScreen shows **Windows protected your PC**, click **More info**.
2. Click **Run anyway**.
3. If Microsoft Defender or another antivirus quarantines the file, restore it from the quarantine UI when you trust the download source (GitHub Releases or beam.x21labs.com).

## After install

### Why are Search and Settings blank after login?

If you previously enabled **Open at login** from a development build, your computer may be launching a copy that needs the Vite server. Quit Beam from the menu bar or tray, then open the installed app. Under **Settings… → General → Startup**, turn **Open at login** off and back on to register that copy for your next sign-in.

### Beam does not appear when I press the shortcut

On macOS the default shortcut is **Option+Space**; on Windows it is **Alt+Space**. If that combination is taken, Beam tries the same keys with Shift. Open **Settings…** from the menu bar or tray to record a new shortcut under **General → Hotkeys**.

### Where is Settings?

Use **Settings…** in the macOS menu bar or Windows tray menu. While Settings is open, Beam also appears in the Dock or taskbar.

### Still stuck?

Check the [release notes](https://github.com/x21labs/beam/releases) for your version, or [open an issue](https://github.com/x21labs/beam/issues) with your OS version and the exact warning text.

## Plugins

### What should I do when a plugin stops responding?

Choose **Back to Search** to leave the command or **Restart Plugin** to open it again. Unsaved edits may be lost. Beam never retries the last action automatically. Check whether a save or other change already happened before repeating it. If the problem returns, open **Plugin Settings** and check permissions or disable the plugin.

### Why did an update stop for a permission check?

Beam asks before a plugin gains new permissions or requests additional domains. If you cancel, the installed version stays in place. **Update All** continues with the next plugin. If a download fails its integrity check, refresh the registry and retry. Report repeated failures to the publisher.

### Why does a plugin ask me to allow a domain again?

Network access is tied to the installed plugin build. After an update or reinstall, review the domains in the plugin’s Settings. Choose **Allow** for public requests, choose **Use token** to enter a bearer token if required, or use **Sign in** when offered. Beam stores connections in the operating system credential store. Use **Disconnect** to remove one. After an OAuth access token expires, disconnect and sign in again.

### Where does the development registry come from?

The [website dev server](website.md#local-development) mirrors the published catalog by default. Set `BEAM_PLUGINS_DIR` to preview unpublished archives. Run `pnpm --filter @x21labs/beam-site dev` alongside `pnpm tauri dev`. For local testing, set the registry URL to `http://localhost:3000/plugins/catalog.json` in Settings → Plugins → Registry. Clear it to restore the x21labs catalog in any build. A local build does not publish that catalog. Installed packages that include a showcase can display screenshots and examples offline. Older packages may need the registry to load screenshots.

### How do I update my plugins?

Open **Settings → Plugins** and choose **Check for Updates**. Use **Update** beside a plugin or **Update All** to include all available updates, even when the list is filtered. Beam checks each package separately. If you decline a source change, Beam skips that plugin and continues. Use **Retry Failed** to retry eligible failures.

To check for a new version of Beam itself, use **Settings → About**.

### Why is there no Update button for a plugin?

Beam shows **Update** only for a newer semantic version. Equal, older or incomparable versions have no update action, even if the source changed. To try a same-version development build, choose **Install from File…**. Only install packages you trust with the plugin’s existing data.

### Can I remove Calculator or Quicklinks?

Both come with Beam. Disable either in its settings. Disabling Quicklinks keeps your saved links. Downloadable plugins have an **Uninstall** action and keep saved data by default.

### Why is Wikipedia already in Quicklinks?

Beam adds **Search Wikipedia** with the alias `wiki` if you have never saved a Quicklink, Quicklinks is enabled and the alias is available. Try `wiki lunar eclipse`. You can edit, disable or delete the link in Settings. Deleting it keeps it removed across restarts.

### Do I need to use gh for Quicklinks?

No. Aliases are optional. The GitHub search template suggests `gh` when available. Choose your own alias or find a link by its name with name matching enabled.

### Where are Quicklink icons stored?

Beam saves a local 128 × 128 PNG copy in its database. Choose a static PNG, JPEG or WebP up to 512 KB and 2048 × 2048 pixels. You can move the original after saving. To restore a built-in icon, edit the link, click **Remove**, choose a glyph and save.

### How do I change plugin shortcuts?

Open **Settings → Plugins**, choose an installed plugin and select the **Commands** tab. If the plugin supports subcommands, edit the main alias and separate synonyms with commas. Clearing the main alias turns off the group and keeps your subcommands for later.

Type the main alias to see the plugin’s commands. Start a subcommand to narrow the results or select one from the list. Only text after a complete subcommand becomes an argument.

Start each alias or subcommand with a letter from A to Z. Use up to 32 letters, digits, underscores or hyphens. Beam ignores case. Press Enter to save a valid change or Escape to discard the edit.

### Why did a plugin shortcut change after an update?

A plugin can switch from individual aliases to a shared prefix. Open its **Commands** tab to see the current shortcuts. If a command takes text, type its subcommand before the text. You can also search by the command’s full name.

### Why can’t I enable a plugin or Quicklink?

Disabling a plugin or Quicklink frees its alias. If another item has taken it, Beam shows both names and keeps the item disabled. Select **Fix alias** or try enabling the saved link to open the editor. Edit or clear the alias, then enable the item again. Use the plugin’s **Commands** tab or edit the saved link under **Quicklinks → Settings**.

### How do I reset a plugin?

Open the installed plugin in Settings, select the **Settings** tab and scroll to **Management**. Choose **Reset to Defaults** and confirm. Beam enables the plugin and restores its preferences, command aliases and subcommands. Your plugin data and files stay in place. Quicklinks also restores Wikipedia, enables saved links and clears other link aliases. If another plugin uses a default alias, change that alias first. A conflict cancels the entire reset.

### How does Beam choose Best Match?

Explicit aliases and instant answers come first. Beam highlights the first strong match across applications, commands, folders and files, in that order. Loose matches appear later, and Search Web stays at the bottom. You can adjust how Beam learns from your choices in **Settings → General → Search Ranking**.

For example, `settings` finds System Settings first on macOS, followed by the Settings command from Beam and then matching folders. Use `beam settings` to go straight to Beam’s preferences. App and command titles also support words, initials, abbreviations and a typo in queries of four or more characters.

### How do I find the right file when several have the same name?

In **All**, Beam shows up to 10 folders and 10 files. Try `holiday memories images` or `images holiday memories` to find an Images folder inside Holiday Memories. The search considers the whole eligible index each time, including items left out of the earlier list. Switch to **Files** for up to 50 indexed results. Opening an item teaches Beam your preference among similar matches when learning is enabled.

### Can I turn off search history?

In **Settings → General → Search Ranking**, turn off **Learn from opened items** to pause frequency and recency ranking. Turn off **Remember search preferences** to pause learning which item you choose for each query. Each switch pauses both collection and use of its history. **Clear search history** erases both sets of choices and keeps your switch settings.

Beam stores opened paths and hashed search preferences locally. Only successful opens of indexed apps, folders and files count. Highlighting, copying, revealing and opening a terminal do not count. Files opened outside Beam do not affect ranking.
