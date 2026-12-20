# Beam FAQ

## Is Beam free?

Yes. Beam is open source under the [MIT license](../LICENSE).

## Which computers can run Beam?

Beam supports Apple silicon and Intel Macs, and Windows x64 PCs. [Download Beam](https://beam.x21labs.com/#download).

## Why do I see a security warning when installing Beam?

Beam is under development. Apple hasn’t notarized the Mac app, and the Windows installer is unsigned. Check the download source and follow the [installation guide](https://beam.x21labs.com/docs/install) for your platform. Stop if your computer reports malware or a damaged file.

## How do I open Beam?

Press **Option+Space** on macOS or **Alt+Space** on Windows. To change the shortcut, open **Settings → General → Hotkeys** from the menu bar or system tray.

## What if the shortcut does nothing?

Look for Beam in the menu bar or system tray. If it isn’t there, launch Beam from your applications. If **Open Beam** works from the menu, [record a different shortcut](configuration.md#change-a-shortcut) and try again.

## Can I keep an editor open while searching?

Choose **Pop Out** in a supported plugin. Beam opens a separate window that stays visible while you search or switch applications. Opening the same document again selects its existing tab. Beam remembers the window size and position. Save your work before quitting because open tabs and drafts are held in memory.

## Does Beam work offline?

Yes. You can launch apps, search local files, preview documents and use Calculator offline. Web searches, plugin downloads and update checks need an internet connection.

## What does Beam search on my computer?

Beam finds installed apps automatically. File search uses names and paths. Beam doesn’t index document contents. Choose folders and file types in **Settings → Search Scope**. The [file search guide](https://beam.x21labs.com/docs/file-search) shows how to narrow results.

## Can I turn off search history?

Yes. Beam stores ranking history on your computer. In **Settings → General → Search Ranking**, turn off **Learn from opened items** and **Remember search preferences** to stop recording and using that history. Choose **Clear search history** to erase existing entries.

## Why can’t I find a file?

Search for part of the file name without filters. Check that its folder and file type are enabled in **Settings → Search Scope**. See the [file search checklist](file-search.md#why-is-a-file-missing) to refresh the index.

## How do I report a bug?

[Check open issues](https://github.com/x21labs/beam/issues) for an existing report. Include your Beam version, operating system, steps to reproduce, expected behavior and actual result. Remove personal data and private file paths from screenshots or logs.
