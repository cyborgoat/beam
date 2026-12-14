# FAQ

Short answers for installing and opening Beam. Current release builds are **not code-signed or notarized** (macOS is ad-hoc signed only; Windows installers are unsigned), so the OS may warn before the first launch. That does not mean the download is automatically malicious — it means Apple or Microsoft has not verified the publisher.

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

### Beam does not appear when I press the shortcut

On macOS the default shortcut is **Option+Space**; on Windows it is **Alt+Space**. If that combination is taken, Beam tries the same keys with Shift. Open **Settings…** from the menu bar or tray to record a new shortcut under **General → Hotkeys**.

### Where is Settings?

Use **Settings…** in the macOS menu bar or Windows tray menu. While Settings is open, Beam also appears in the Dock or taskbar.

### Still stuck?

Check the [release notes](https://github.com/x21labs/beam/releases) for your version, or [open an issue](https://github.com/x21labs/beam/issues) with your OS version and the exact warning text.

## Plugins

### Why does Beam ask to replace a plugin?

A different registry or local file can supply a plugin with the same ID. Accept only if you trust the source with the existing settings, files and data. To start fresh, uninstall and choose to delete saved data before reinstalling.

### Can I remove Calculator or Quicklinks?

Both come with Beam. Disable either in its settings. Disabling Quicklinks keeps your saved links. Downloadable plugins have an **Uninstall** action and keep saved data by default.
