# Beam AI

Choose **Quick AI** in the launcher or a plugin to open Beam AI inline. Open **Beam AI** directly for a separate window with tabs. All three views share model profiles and conversation history. Beam AI starts enabled and makes no model requests until you configure a connection and send a message.

## Connect a model

1. Open **Settings → Beam AI**. Give the connection a name. Use **Add Profile** to set up another connection.
2. Enter the **Base URL** for an OpenAI-compatible Chat Completions server. For a local server listening on port 1234, this might be `http://127.0.0.1:1234/v1`. Beam appends `/chat/completions`.
3. Enter the exact **Model** identifier your server provides. Add the API key if the provider requires one, then choose **Save Profile**.
4. Open Beam and type `ai Give me three ideas for a team lunch`. Press **Enter** to send it. Type follow-ups below the answer or choose **… → Open in Separate Window** to continue in a larger window.

In any chat, open the top-right **…** menu for **New Chat**, **Chat History** and **Beam AI Settings**. You can also open the menu with the Actions shortcut (⌘K or Ctrl+K by default).

To review a question first, type it in Beam’s search bar and press **Tab**. Beam AI opens inline with an editable draft. Press **Enter** to send it.

Use the profile selector to switch models. Each profile has its own connection settings. Beam keeps API keys in your system credential store. Choose **Replace** to change a saved key.

If you used the downloadable version, your conversations and profiles carry over. Re-enter saved keys once for the built-in version.

## Follow a reply

Beam shows what it’s doing from the moment you send a message. If the model shares thinking or calls tools, **Activity** opens automatically. The current step shimmers as Beam works. Expand individual steps to inspect details, or collapse **Activity** to see just the current step.

When Beam needs your approval, the animation and tool timer pause while you review the proposed changes. The answer appears below **Activity** as the model writes it. When the reply finishes, **Activity** collapses. Reopen the summary above the answer to inspect the steps, or choose **Copy Response** at the bottom left of the answer.

## Work with plugins

Start with a model that supports tool calls. [Install a plugin](plugins.md) and enable its commands. In **Settings → Beam AI → Tools**, turn on **Allow agent tool calls**. Each plugin has one switch shared across chats and model profiles.

- **Integrations** can look up information and propose edits. Try asking what’s due tomorrow with a task plugin that supports AI tools.
- **Open in Beam** offers a button to open a command, sometimes with fields filled in. You complete the action yourself.

A single change opens with its details visible. Depending on the integration, you can compare previous and proposed values, inspect affected items and choose **Show full content** to read longer text. For a batch of edits, expand a change to inspect it. Warnings stay visible even when details are collapsed. Clear the checkboxes for edits you want to skip and apply the rest. Deletions have a separate review. When the same tool proposes several individual deletions together, uncheck any items to keep and confirm the remaining count. Other destructive actions need individual approval. Cancel to leave the pending proposal unapplied.

## Mention an integration

Type `@` at the start of a message or after a space. Search by plugin, action, or alias. Use the arrow keys and Enter or Tab to select a suggestion. Esc closes the suggestions. You can put several mentions next to different instructions in a single message.

A plugin mention lets the model choose an action. An action mention gives it a more specific preference for this message. It can still look up a record or use another enabled integration to finish the request. Mentions never grant access or approve a change. Edit a mention to turn it back into ordinary text. With the caret directly after a mention, Backspace selects it and a second Backspace removes it. Beam ranks matches by relevance, active integration and local usage. It keeps counts by plugin and action on this device.

Hover over a prompt or use Tab to copy it or edit it in a new conversation. The new draft keeps the earlier turns, mentions and file snapshots. The original chat stays intact. **Retry** requests a text response after a failed or stopped reply. It disables tools for that request so a previous edit cannot run twice.

## Attach text files

Choose the paperclip or drop files into any Beam AI conversation. Add a message describing what you want. Click a filename to preview its contents. Use the × beside a draft attachment to remove it before sending.

Attach up to five UTF-8 text files totaling 256 KiB per message. Beam accepts plain text, Markdown, CSV, JSON, logs and common source code formats. Binary files, PDFs and office documents are unsupported. Long conversations or smaller models can leave less room for files.

## Quick AI inside a plugin

In a plugin with AI tools, select **Quick AI** in the toolbar or Actions menu, or press **⌘J** on macOS or **Ctrl+J** on Windows. The side panel uses your active model profile. Opening the panel sends nothing.

With the current integration enabled, the model gets the plugin name, ID and view type to help interpret your request. Beam leaves your search query, selection and unsaved drafts out of this automatic context. Choose `@current` to share the saved title and ID of the selected item when you send. If the selection changes, remove the mention or select the original item again. Tools can read saved data. You can ask about another enabled integration in the same conversation. Use **Tools** in the side panel to limit integrations for just this conversation.

Use **… → New Chat** to start over, or **… → Chat History** to switch between recent and archived conversations for your current profile. Open **…** beside a saved conversation to rename, archive, restore or delete it. Deletion requires confirmation and removes the local conversation from this profile. Unsent drafts stay with each conversation during the session. Choose **… → Open in Separate Window** to move the selected conversation and draft to the full window. Finish or stop the current reply first.

Drag the divider or focus it and use the left and right arrow keys. Double-click the divider to reset to 360 px. Beam remembers the width and fits it to the available space.

Press **Esc** to collapse the panel. Reopen it to continue, including any unsent draft. Each editor tab has its own chat. Leaving the plugin or closing its tab ends the session and discards unsent text. Find sent messages in **Beam AI** history under the same profile.

## Undo a change

Use **Undo** beneath the conversation to review and reverse supported changes from the latest applied batch. This includes task and list edits, pins and creating, editing or moving notes. Undoing creation removes the new item. Created notes go to Trash. Deletes and folder operations have no undo.

Undo is available only in this chat session. Closing or transferring the chat, changing access or applying another batch can clear it. Beam checks for newer data and reports skipped changes. Tasks and lists share one saved snapshot, so changing another task can also prevent undo.

## What your provider receives

When you send a message, your configured provider receives conversation text. This includes the names and text of attached files, even with tools off. Beam keeps a snapshot in this profile’s local chat history and sends it again on follow-ups, including after reopening a chat. Changing or removing the original file leaves the snapshot intact. Beam does not send the local path. Check attachments for secrets before sending. With tools on, it also receives the available tool definitions and command names. Enabled integrations can send results, including private text such as note bodies, to the active model without another prompt. These settings apply across conversations and model profiles. Newly installed plugins start selected.

A provider may retain what you send. Later replies can quote shared content. Use a local model if you want to keep the conversation on your computer and check how that server handles requests.

## Organize chat history

Open **… → Chat History**. Beam moves conversations to **Archived** after three days without activity. Sending a message, opening the conversation to read it, or restoring it restarts that timer. Background tabs can be archived. Active conversations, pinned chats, unsent drafts and running replies are protected. Archiving keeps messages and attachments on this device.

Choose **Pin** from a conversation’s menu to keep it at the top. Use **Settings → Beam AI → History & privacy** to choose Never, 3, 7, 14 or 30 days. The interval applies across profiles. Each profile has its own history.

For permanent local removal, choose **Select** in Recent or Archived. **Select All** stays within that tab and skips pins. You can check a pinned chat individually. Review the count and confirm **Delete Selected** once. Escape exits selection mode. Beam never automatically deletes chats.

## Turn off access or clear history

Turn off a plugin under **Settings → Beam AI → Tools** to prevent future calls. Turn off **Allow agent tool calls** to hide all integrations and keep chatting.

To remove local conversations across profiles, disable Beam AI in **Settings → Beam AI** and choose **Clear chat history**. This preserves your connection profiles and keys. It cannot delete content already received by a provider.
