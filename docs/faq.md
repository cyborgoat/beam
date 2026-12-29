# Beam FAQ

## Is Beam free?

Yes. Beam is open source under the [MIT license](../LICENSE).

## Which computers can run Beam?

Beam supports Apple silicon and Intel Macs, and Windows x64 PCs. [Download Beam](https://beam.x21labs.com/#download).

## How do I install Beam?

On a Mac, open the DMG and drag Beam into Applications. On Windows, run the x64 installer and follow the prompts. [See installation steps](install.md).

## Can I skip or replay the first-run tour?

Yes. **Skip** keeps your changes. To replay the [three-step tour](quickstart.md#take-the-first-run-tour), open **Settings → General → Help** and choose **Show** beside **Tutorial**. If you already finished an earlier tour, updating Beam won’t start it again.

## How do I stop Beam from opening at login?

Turn off **Open at login** in step two of the tour or under **Settings → General → Startup**. New installations start Beam in the menu bar or system tray at sign-in. Replaying the tour keeps your choice.

## Where is my desktop widget?

New plugins show their widgets automatically. Open [Settings → Widgets](plugins.md#desktop-widgets) and find the plugin’s card. If widgets are temporarily hidden, choose **Show All**. If you chose **Hide Widget** in the right-click menu, turn that widget back on individually. Make sure the plugin and widget are on. If you see a narrow bar with the widget’s name, click it to expand the card. Unpinned cards sit behind app windows while Beam runs. Reveal the desktop or click the pin to keep a card on top. If it was on another monitor, open the widget’s **…** menu in Settings and choose **Reset Position**.

## How do I stack widgets?

When you turn on a widget, Beam restores its place in a saved group or connects it to the nearest widget or group with room on that display. Click a broken chain to connect to the nearest available widget. Drag a widget or stack beside another stack to put them side by side. You can also drop above or below an exposed edge. Release when the group glows. Right-click for **Link Horizontally** or **Link Vertically** to find the closest available space in that direction. Drag any header to move the whole group. To separate a widget, click its chain button or hold Option on Mac or Alt on Windows while starting a drag. Hiding a widget temporarily closes the gap and preserves its place.

## Do reminders work with Beam hidden?

Yes. Leave Beam running in the tray. If you quit, pending reminders appear the next time you start Beam. Up to three stay visible at once. Snooze waits ten minutes. Choose **Dismiss** or **×** to clear just that alert. Titles and subtitles can be seen by anyone viewing your screen.

## Can plugins see my screen?

A plugin can declare a screen capture command. Starting that command from the launcher opens Beam’s capture controls or starts the selected mode. Only Beam handles the pixels, preview, clipboard and file picker. On macOS, screen capture requires macOS 12.3 or newer and permission for Beam under **System Settings → Privacy & Security**.

Before recording, a ring counts down for three seconds. Press Esc to cancel or use the square button to stop early. In the preview, choose **Discard**, **Save As** or **Copy**. Cancelling the save dialog returns to the preview.

Copying an animated GIF also puts a temporary file on the clipboard for apps that paste attachments. Paste before changing the clipboard or quitting Beam. Choose **Save As** for a permanent copy.

## How do I open Beam?

Press **Option+Space** on macOS or **Alt+Space** on Windows. To change the shortcut, open **Settings → General → Hotkeys** from the menu bar or system tray.

## Which monitor does Beam open on in Windows?

Beam opens on the monitor with the focused app. If you click the desktop wallpaper first, Beam uses the monitor under the pointer.

## Does Beam follow me between macOS Spaces?

A plugin with **Keep on screen** enabled stays in the Space where you opened it. Press **Option+Space** in another Space or full-screen app to bring the same session there.

## What if the shortcut does nothing?

Look for Beam in the menu bar or system tray. If it isn’t there, launch Beam from your applications. If **Open Beam** works from the menu, [record a different shortcut](configuration.md#change-a-shortcut) and try again.

## Can I retry a failed search?

Choose **Retry** to run the same search again with your filters and scope intact. If nothing is selectable, **Enter** also retries. If the search succeeds but a file is missing, [check which folders and file types Beam searches](file-search.md#why-is-a-file-missing).

## Why is Preview missing from Actions?

Beam offers **Preview** for files it can try to show, including PDFs, common images and text. For videos and other unsupported formats, **Shift+Space** explains how to open the file. Press **Enter** to use its default app. See [preview limits](file-search.md#preview-a-file).

## What if a plugin and an app have the same name?

In **All**, an exact plugin name or alternate name puts its main command ahead of the app. Explicit shortcuts still take priority. Use **Apps** to find just the application. Shorter searches follow the usual ranking.

## How do I keep a plugin visible when switching apps?

Click the padlock beside **Actions** to keep the window on screen. Click it again to hide Beam when it loses focus. Beam remembers your choice per plugin. Some editors ask you to save changes before Beam hides. Choose **Cancel** to keep editing. Beam normally closes the launcher session after 10 seconds hidden. Private commands lock after five idle minutes and usually lock immediately on hide. Some support a 60-second return. In that case the shortcut opens search, and you can open the command again to resume. Use the command’s lock action to end access immediately.

## Can I keep an editor open while searching?

Some plugins open documents in a separate window automatically. For inline editors, choose **Pop Out**. In folder-backed editors, click the lock at the bottom right to keep the editor above other windows. Opening the same document again selects its existing tab. An italic tab title marks a temporary preview. Double-click the file or its tab to keep it open when you switch files. Editing also keeps it open. Beam remembers the window size and position. Save your work before quitting. Some editors also support [draft recovery](#can-plugins-recover-unfinished-edits).

## Can a plugin read files outside my search scope?

You can give a plugin its own [workspace folder](plugins.md#workspace-folders). Check the file types and read or write access when choosing the folder. **Settings → Plugins** lets you disconnect it independently of file search. Beam AI’s workspace tools require a Markdown-only grant and keep the existing review step for changes.

## Why does a draft appear in the sidebar before I save?

In supported editors, the **Draft** badge shows where the new file will go. Hover over the row to check the path. The file appears on disk when you save. Pasted images can already be on disk because the editor saves them separately.

## Do I need to choose my workspace folder again after updating?

Beam keeps your [folder choice](plugins.md#workspace-folders) for compatible updates and reinstalls. Rebuilt local packages and switches between local packages and the official registry inherit it silently. Beam asks before transferring access to or from a different custom registry. If you disconnected it, deleted saved data, or an earlier version already cleared the folder, choose it once in Settings. A change to file types or write permission also requires a new choice.

## Where do pasted Markdown images go?

Beam saves pasted pictures immediately beside the document, even in a draft. **Insert Image** links to images in the same folder and copies images from elsewhere. Plugins may choose a shared folder instead. Undoing the insertion or discarding the draft leaves the image on disk. Existing image folders and links are unchanged.

You can also [write a local path](plugins.md#edit-markdown-and-insert-images) in Source. Beam displays supported pictures outside the workspace without an extra permission prompt. The plugin sees the link text. Displaying the image does not give the plugin or Beam AI the file contents.

## What happens when I move an attachment?

In supported file trees, drag an attachment to another folder or choose **Move to** from its context menu. The file keeps its name and the source folder no longer contains a copy. Beam leaves document text unchanged, so update links to the new location manually. If a file with that name already exists, both files stay in place. If you choose **Move to Trash** and confirm, Beam moves the attachment to the system Trash. Links to that attachment remain in your document.

## What if Beam AI stops halfway through a reply?

Choose **Continue** under the latest text answer to request one more segment. Beam automatically continues up to twice when it detects a length cutoff. If the chat exceeds the model’s input limit, Beam can [summarize earlier messages and large attachments](ai-chat.md#when-a-chat-exceeds-the-models-input-limit) while retaining the originals locally. Your provider may charge for these requests.

## Why does Beam AI report HTTP 301?

The server redirected the request. Enter its final Base URL in **Settings → Beam AI**. Check the scheme and API path, then choose **Test Connection**. Beam keeps redirects disabled. The [test](ai-chat.md#test-a-connection) sends a short prompt with the profile’s model and optional API key. If you receive 401 or 403, check the key and your access to that model.

## Does Beam work offline?

Yes. You can launch apps, search local files, preview documents and run local plugin commands offline. Web searches, hosted models, plugin downloads and update checks need an internet connection.

## What does Beam search on my computer?

Beam finds installed apps automatically. File search uses names and paths. Beam doesn’t index document contents. Choose folders and file types in **Settings → Search Scope**. The [file search guide](https://beam.x21labs.com/docs/file-search) shows how to narrow results.

## Why is a Windows app on another drive missing?

Beam checks Start Menu shortcuts and Windows registrations across local drives. Some apps have no shortcut or clear launch target. Check that **Applications** is enabled in **Settings → Search Scope**, then use **Add Folder → Add Application Folder** to select the app’s installation folder. Choose **Refresh** to check again immediately.

## Can I turn off search history?

Yes. Beam stores ranking history on your computer. In **Settings → General → Search Ranking**, turn off **Learn from opened items** and **Remember search preferences** to stop recording and using that history. Choose **Clear search history** to erase existing entries.

## Why can’t I find a file?

Search for part of the file name without filters. Check that its folder and file type are enabled in **Settings → Search Scope**. See the [file search checklist](file-search.md#why-is-a-file-missing) to refresh the index.

## How do I report a bug?

[Check open issues](https://github.com/x21labs/beam/issues) for an existing report. Include your Beam version, operating system, steps to reproduce, expected behavior and actual result. Remove personal data and private file paths from screenshots or logs.

## Can Beam AI search the web?

Yes. [Set up Web Search](ai-chat.md#search-the-web) with Brave Search, Tavily, Exa or a compatible custom service, including SearXNG JSON. Use a model that supports tool calls. Turn on **Web Search** under **Settings → Beam AI → Tools** and in the chat’s **Tools** menu. Beam can send model-generated queries and read top results automatically. The launcher’s browser search works without a provider key.

## Why is Thinking missing from a reply?

Only providers that return thinking text can show it. Click **Thinking** to expand it during or after the reply. Beam keeps this text in memory while the chat is open and leaves it out of saved history.

## Can I follow links from a page in Beam AI?

Ask for a destination by name or expand the links beside the source and choose **Read in chat**. Beam asks before reading the linked page. If the list misses a menu item, open the page yourself and paste its exact URL. Scripted controls without a link address may be missing.

## Why couldn’t Beam AI read my link?

Beam [reads public HTTPS pages](ai-chat.md#read-webpages) without browser cookies. Pages that require a login or load content with JavaScript may return a sign-in screen or an empty document. You can paste the text you want to share with your model into the chat.

## Can I use Beam without AI?

Yes. Disable [Beam AI](ai-chat.md) in **Settings → Beam AI** or leave it unconfigured. Beam needs a connection profile, base URL and model before it can send a chat.

## Which plugins come with Beam?

Beam AI is built in. Choose additional plugins under **Settings → Plugins → Registry**. Upgrading keeps the plugins you already have.

## What does the red dot beside Plugins mean?

At least one installed plugin has an [update available](plugins.md#update-a-plugin). Beam checks automatically in Settings. You choose which updates to install.

## Can I start over without losing plugin data?

Yes. Choose **Settings → General → Reset Settings…** to keep installed plugins, their settings and data. **Erase All Data…** also removes local plugin data and saved connections. Both restart Beam. See [Reset Beam](configuration.md#reset-beam) for the full list.

## Can plugins read my searches?

Only plugins with **Allow live search** enabled receive what you type in the main launcher in **All**. Beam matches saved commands locally. A plugin receives the argument you submit when you run its command. Check each plugin’s Settings tab to turn live access off. See [Live search](plugins.md#live-search).

## Can plugins recover unfinished edits?

Editors that support recovery keep local copies separate from your saved files. The last half-second of typing may be lost in a crash. Explicitly discarding a draft removes its recovery copy. Recovery is unavailable for sensitive views and masked inputs.

## What does a plugin receive when I pick a screen color?

Beam returns the selected color as a hex value. Press Escape to cancel. On Windows the temporary desktop image used for magnification stays in native memory and is released when the picker closes.

## Where did my older chats go?

With the same Beam AI profile selected, open **Chat History → Archived** from the top bar and choose a chat to restore it. Beam archives inactive conversations after three days by default and never deletes them automatically. Pin a chat to keep it in Recent, or change the interval in **Settings → Beam AI → Auto-archive inactive chats**.

## Can I paste screenshots into Beam AI?

Yes. Focus the message field and press **⌘V** or **Ctrl+V**. Click the thumbnail to preview the image before sending. Choose a model that supports vision. A successful **Test Connection** verifies text replies only. [See supported formats and limits](ai-chat.md#attach-images-and-text-files).

## Why can my model chat but fail to use plugins?

Use **Settings → Beam AI → Test Tools** with your saved model profile. Check that both the global tool switch and the integrations you need are enabled. A successful text test only verifies a text reply. [Review interrupted tasks](ai-chat.md#edit-or-retry-a-prompt) before requesting more changes.

## What can an AI model see?

Your provider receives conversation text, text file names and contents, and prepared images, including on follow-ups. Image names and thumbnails stay local. Installing a plugin tagged **Beam AI** enables tool calls for all selected integrations unless you turned them off. Enabled tools also share definitions, command names and potentially private results without another prompt. Edits still require review. [Check what your provider receives](ai-chat.md#what-your-provider-receives) before sharing sensitive data.

Open **Tools** in chat and switch **Allow agent tool calls** on or off for all chats and profiles. The [plugin side panel](ai-chat.md#beam-ai-inside-a-plugin) also lets you narrow access under **This conversation only**. Type `@` in the panel to search saved items in supported plugins. Selecting an item shares its title and a temporary reference when you send. Unsaved edits stay in the editor.

[Deleting chats from local history](ai-chat.md#organize-chat-history) keeps your connections. Your provider may retain copies.
