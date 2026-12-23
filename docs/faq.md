# Beam FAQ

## Is Beam free?

Yes. Beam is open source under the [MIT license](../LICENSE).

## Which computers can run Beam?

Beam supports Apple silicon and Intel Macs, and Windows x64 PCs. [Download Beam](https://beam.x21labs.com/#download).

## Why do I see a security warning when installing Beam?

Beam is under development. Apple hasn’t notarized the Mac app, and the Windows installer is unsigned. Check the download source and follow the [installation guide](https://beam.x21labs.com/docs/install) for your platform. Stop if your computer reports malware or a damaged file.

## Do reminders work with Beam hidden?

Yes. Leave Beam running in the tray. If you quit, pending reminders appear the next time you start Beam. Up to three stay visible at once. Snooze waits ten minutes. Dismiss clears only the alert. Titles and subtitles can be seen by anyone viewing your screen.

## How do I open Beam?

Press **Option+Space** on macOS or **Alt+Space** on Windows. To change the shortcut, open **Settings → General → Hotkeys** from the menu bar or system tray.

## Does Beam follow me between macOS Spaces?

A plugin with **Keep on screen** enabled stays in the Space where you opened it. Press **Option+Space** in another Space or full-screen app to bring the same session there.

## What if the shortcut does nothing?

Look for Beam in the menu bar or system tray. If it isn’t there, launch Beam from your applications. If **Open Beam** works from the menu, [record a different shortcut](configuration.md#change-a-shortcut) and try again.

## How do I keep a plugin visible when switching apps?

Click the padlock beside **Actions** to keep the window on screen. Click it again to hide Beam when it loses focus. Beam remembers your choice per plugin. Private commands still lock when you hide Beam or leave it idle for five minutes.

## Can I keep an editor open while searching?

Choose **Pop Out** in a supported plugin. Beam opens a separate window that stays visible while you search or switch applications. Opening the same document again selects its existing tab. Beam remembers the window size and position. Save your work before quitting because open tabs and drafts are held in memory.

## Does Beam work offline?

Yes. You can launch apps, search local files, preview documents and use Calculator offline. Web searches, hosted models, plugin downloads and update checks need an internet connection.

## What does Beam search on my computer?

Beam finds installed apps automatically. File search uses names and paths. Beam doesn’t index document contents. Choose folders and file types in **Settings → Search Scope**. The [file search guide](https://beam.x21labs.com/docs/file-search) shows how to narrow results.

## Can I turn off search history?

Yes. Beam stores ranking history on your computer. In **Settings → General → Search Ranking**, turn off **Learn from opened items** and **Remember search preferences** to stop recording and using that history. Choose **Clear search history** to erase existing entries.

## Why can’t I find a file?

Search for part of the file name without filters. Check that its folder and file type are enabled in **Settings → Search Scope**. See the [file search checklist](file-search.md#why-is-a-file-missing) to refresh the index.

## How do I report a bug?

[Check open issues](https://github.com/x21labs/beam/issues) for an existing report. Include your Beam version, operating system, steps to reproduce, expected behavior and actual result. Remove personal data and private file paths from screenshots or logs.

## Can I use Beam without AI?

Yes. Disable [Beam AI](ai-chat.md) in **Settings → Beam AI** or leave it unconfigured. Beam needs a connection profile, base URL and model before it can send a chat. If you used the legacy AI Chat plugin, your profiles and conversations carry over. Re-enter saved API keys once because the built-in worker has a new credential identity.

## Can plugins recover unfinished edits?

Editors that support recovery keep local copies separate from your saved files. The last half-second of typing may be lost in a crash. Explicitly discarding a draft removes its recovery copy. Recovery is unavailable for sensitive views and masked inputs.

## What does a plugin receive when I pick a screen color?

Beam returns the selected color as a hex value. Press Escape to cancel. On Windows the temporary desktop image used for magnification stays in native memory and is released when the picker closes.

## Where did my older chats go?

Open **… → Chat History → Archived** under the same Beam AI profile and choose a chat to restore it. Beam archives inactive conversations after three days by default and never deletes them automatically. Pin a chat to keep it in Recent, or change the interval in **Settings → Beam AI → History & privacy**.

## What can an AI model see?

With tools off, chats send conversation text and any files you attach to the configured provider. The filename and text remain in the local conversation and are sent again when you follow up. Preview files before sending. Deleting a chat removes its local snapshots. Turning on tools also sends available tool definitions and command names. Enabled integrations can send results, including private text, to the active model across all chats and profiles without another prompt. You still review edits and confirm destructive actions separately. Providers may retain content, and model responses can quote it in later turns.

Use **Tools** in the launcher or the Beam AI window to toggle AI integrations across all chats and profiles. In a plugin’s **Quick AI** panel, the switches only narrow access for that conversation. The active integration shares its name, ID and view type with the model. The side panel never automatically attaches your selection, query or unsaved work. Choosing `@current` explicitly includes the saved item’s title and ID in that request. **Settings → Beam AI → Tools** also controls open-only shortcuts and the global opt-in. To clear local chats across profiles, disable Beam AI and choose **Clear chat history**. This keeps your connections and cannot erase data already sent to a provider.
