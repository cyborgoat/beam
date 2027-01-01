# Beam AI

Choose **Beam AI** in the launcher or a supported plugin to start chatting inline. Select **↗ Open in Separate Window** in the top right to move the conversation and draft into a window with a collapsible history sidebar. Both views share model profiles and chat history. Beam AI starts enabled. It contacts your model when you test a connection or send a message.

Change **Chat font size** in **Settings → Beam AI**. The default is 16 px. Pick a size from 13 to 24 px to update messages and drafts immediately in the launcher, plugin side panels and the separate chat window. The setting applies across model profiles on this device.

## Test a connection

In **Settings → Beam AI**, save your profile and select it. Choose **Test Connection** on the selected row to send one message, `Reply with OK.`, to the profile’s endpoint. The test uses the saved API key if present. If you enter a new key, choose **Save** before testing.

Beam checks for a nonempty text reply and shows the HTTP status and elapsed time. The test uses the profile’s timeout and proxy settings. It sends no chat history, attachments or tools and creates no conversation. Your provider may charge for the request.

Tool support is checked during chat. If a model rejects a plugin request, Beam shows the error in the conversation.

For both model and [Web Search](#search-the-web) tests, blue means the request is in progress. Choose **Cancel test** to stop waiting. A green check confirms success. A red alert explains what went wrong.

For a redirect, enter the final Base URL. For 401 or 403, check your API key and access to the model. For 404, check the API path and model name. If HTTP 200 comes back without text, check that the endpoint supports non-streaming Chat Completions.

## Connect a model

1. Open **Settings → Beam AI**. Give the connection a name. Use **Add Profile** to set up another connection.
2. Enter the **Base URL** for an OpenAI-compatible Chat Completions server. For a local server listening on port 1234, this might be `http://127.0.0.1:1234/v1`. Beam appends `/chat/completions`.
3. Enter the exact **Model** identifier your server provides. Add the API key if the provider requires one, then choose **Save Profile**.
4. Open Beam and type `ai Give me three ideas for a team lunch`. Press **Enter** to send it. Type follow-ups below the answer or select **↗ Open in Separate Window** to continue in a larger window.

Opening Beam AI in the launcher starts a fresh chat. Use **Chat History** (clock) to resume a saved conversation. The separate window shows the same history in its sidebar. Switch chats to return to a draft or check a running reply. Use the sidebar button to hide or show the list. On narrow windows the list opens over the chat.

Beam opens or focuses that window when you send your third prompt, or on your next send after a tool successfully changes saved data, whichever comes first. The reply streams there. Reopening a conversation keeps its prompt count. Retry, Continue and following a page link do not add prompts. Lookups, declined changes and failed actions do not trigger an early move. Plugin side chats stay inline until you move them yourself.

Use **New Chat** (pencil) in the top bar to start another conversation. Open **…** for **Beam AI Settings** and, when chatting inline, **Open in Separate Window**. The Actions shortcut (⌘K or Ctrl+K by default) opens the same menu.

To review a question first, type it in Beam’s search bar and click the **Beam AI** button. You can also press **Tab** after completing or skipping the first-run tour. Beam AI opens inline with an editable draft. Press **Enter** to send it.

Hiding the launcher for 10 seconds stops inline replies and clears unsent drafts. Use the lock beside the composer to keep Beam on screen while switching apps. The separate window opens unpinned and stays open when you switch apps. Click its lock to keep it above other windows. This applies to all chats in that window until you unlock or close it.

Use the profile selector to switch models. Each profile has its own connection settings. Beam keeps API keys in your system credential store. To change a saved key, type a new one in the masked field and choose **Save**. Leaving the field blank keeps the saved key. Renaming a profile preserves its history. Recreating one with the same name and endpoint starts with empty history.

## Follow a reply

When the conversation fills more than half the chat area, starting a follow-up makes room below the previous reply. Your sent message starts near the middle. Beam follows the answer as it grows. Scroll up to pause following and choose **Latest** to catch up.

The status row above the composer stays visible while you scroll. It shows what Beam is doing, how long the current step has taken and counts for steps such as processing file sections. Choose **Stop** to interrupt a request, including a check or summary.

If your model sends thinking text, click **Thinking** to read it during or after the reply. One collapsed section groups the initial analysis and later stages by the actions they follow. The active status shimmers while Beam works, unless you prefer reduced motion. Beam keeps this text in memory while the conversation is open. Closing and reopening the chat clears it. **Copy Response** and follow-up requests omit it.

**Activity** opens for tool calls and shows action summaries and status. Raw arguments stay hidden. Collapse **Activity** to see just the current step.

When Beam needs your approval, the animation and tool timer pause while you review the proposed changes. The answer appears below **Activity** as the model writes it. When the reply finishes, **Activity** collapses. Reopen the summary above the answer to inspect the steps, or choose **Copy Response** at the bottom left of the answer.

### Continue a long answer

When the provider reports that a text reply reached its length limit, Beam requests up to two more segments and joins them into the same answer. If a reply appears to end unexpectedly, for example inside a code block, Beam can ask the same model to check the question and end of the reply. It continues automatically only if the model confirms the cutoff.

Checks can miss an interruption or mistake a deliberate fragment for an unfinished answer. Choose **Continue** below the latest text answer to request one more segment. **Continue** only extends text. Check the join when copying code. Beam stops on a filtered response. For incomplete tool calls it can request a smaller replacement step up to twice. It discards the incomplete batch before trying again.

### When a chat exceeds the model’s input limit

Beam can summarize older messages with your selected model and retry the request. It keeps the original messages and attachments in local history and saves a rolling summary for future turns. Older images are represented by the surrounding discussion. If the current message is still too large, Beam can summarize its text files and webpage snapshots in sections. The question and current images stay intact.

A notice below the reply tells you when Beam used a summary. Summaries can miss details. For precise quotations or analysis, send the relevant passage or image again. If the request still exceeds the limit, shorten the prompt, remove attachments or choose a model with a larger context window.

Your provider may charge for checks, continuations, summaries and retries. Each send allows up to eight automatic summary requests, including attempts that need smaller sections. Beam asks before each additional group of eight.

### Read formatted answers

Beam displays Markdown tables, task lists, footnotes, math and Mermaid diagrams in current and saved replies. Ask for a fenced `mermaid` block to see a diagram. Diagrams open at 100%. Spread two fingers on the trackpad to zoom in or pinch to zoom out. With a mouse, hold **Ctrl** and turn the scroll wheel over the diagram. Two-finger swipes and the wheel alone scroll normally. Drag to pan or choose **Show full diagram** to see its full height in the conversation. Use **−** and **+** to zoom in steps, **Fit** to see the whole diagram, or click the percentage to return to 100%.

Choose **Expand** to zoom, drag and fit the diagram to the window, **Source** to inspect the definition, or **Copy** to copy the Mermaid code. Press Esc to leave the expanded view.

Ask for LaTeX between `$…$` or `\(…\)` for inline math and `$$…$$` or `\[…\]` for equations on a separate line. Use the copy icon beside a displayed equation to get the LaTeX. Code blocks with a supported language label get syntax highlighting. Use **Wrap lines** for long lines or **Copy** to copy the code.

## Can Beam AI search my computer?

Beam AI has no direct access to the launcher’s file index. Use [file search](file-search.md) to find a document, then [attach an image or supported text file](#attach-images-and-text-files) to share its contents. Enabled plugin tools can search the data they have permission to read. Beam AI does not connect to external MCP servers or run arbitrary shell commands.

## Work with plugins

Start with a model that supports tool calls. [Install a plugin](plugins.md) tagged **Beam AI**. This enables tool calls unless you previously switched them off.

If the chat toolbar says **Tools off**, open it and turn on **Allow agent tool calls**. This restores your previous plugin selections across all chats and model profiles. Selected plugins can share private data with the model. Review access under **Settings → Beam AI → Tools**.

- **Integrations** can look up information and propose edits. Try asking what’s due tomorrow with a task plugin that supports AI tools.
- **Open in Beam** offers a button to open a command, sometimes with fields filled in. You complete the action yourself.

### Narrow a search

Beam can answer simple questions directly and use a focused lookup to resolve small uncertainties. When the scope is unclear and the search could involve many records, documents or sources, Beam can ask one question above the composer. For example, “Summarize my recent work” might need a date range and a choice of sources. Name the sources and time period in your message to request a specific comparison directly.

- Beam checks up to three likely matches for you. Sources you explicitly mentioned with `@` come first and stay visible even if you named more than three.
- Choose **More sources** to see the other enabled sources. Anything you check stays visible when you choose **Show less**. If there are no suggestions, select a source here or choose **Just answer**.
- Adjust the checks and optionally add details such as “Only unfinished items from last week.” Press **Continue** or Enter in the details field to use the checked sources for the rest of this reply.
- Choose **Just answer** to use the information already available without further tool calls. **Stop** or Escape in the chat cancels the request.
- The timer and animation pause while you decide. Your choice applies to this request only. Beam still asks separately before applying changes.

### Review changes

| Proposal | What to do |
| --- | --- |
| One change | Details open automatically. An arrow leads from the saved value to the proposed value. **Removed** means the field will be cleared. In longer text, red − and green + mark changed lines. Choose **Show full content** to read the surrounding text. |
| Several changes | Expand any row. Warnings stay visible. Uncheck edits to skip them and apply the rest. |
| Deletions | Review separately. When one tool proposes several individual deletions, uncheck items to keep and confirm the remaining count. Other destructive actions require individual approval. |

Cancel to leave the pending proposal unapplied. Once Beam applies a change, it is saved. Open plugin views receive the update immediately. If you also edited the same item, check for any unsaved changes or conflicts in the editor.

After a successful edit, the **Open** card takes you to the plugin’s primary command when it’s enabled. Beam skips the card for destructive actions and for the plugin you’re already chatting inside.

## Mention an integration

Type `@` at the start of a message or after a space. A plugin side chat starts in that plugin when enabled. The launcher and separate chat window start in **All plugins**. Choose a source or type its name followed by a space and your search. Inside a plugin you can search directly by title. **Actions** lists available tools. **Mention** lets the model choose the action.

- Browse up to seven suggestions at a time. Use ↑ and ↓ to navigate, Enter to choose and Page Up or Page Down to switch pages. Esc goes back one level and closes the picker at the top. If you have typed a search, Esc dismisses it and keeps your text. With an empty search, ← or Backspace also goes back.
- In supporting plugins, choose **All items** or **Folders**. Click a folder or press Enter to reference it. Use its chevron or → to browse inside. You can also type the relative folder path followed by `/` after the plugin name.
- Folder references cover descendants. Beam looks up matching saved records as needed. Selecting a folder saves a reference, without attaching copies of its contents. The provider receives the relative folder title and a temporary reference on send. Enabled tools may return private contents during the reply.
- Suggestions stay local. Multiple references can appear in one message. If a saved reference becomes unavailable, select it again or remove the mention.

- **Plugin mention** lets the model choose an action. **Action mention** suggests a specific step. The model can still look up a record or use other enabled tools. Mentions never grant access or approve changes.
- Edit a mention to turn it into text. Immediately after it, press Backspace once to select and again to remove.
- Suggestions use relevance, the active integration and local usage counts per plugin and action.

### Edit or retry a prompt

Hover over a prompt to copy it or edit it in a new conversation. The new draft keeps the earlier turns, mentions and file snapshots. The original chat stays intact. **Retry** reconnects to enabled tools after a failed lookup or interrupted plan. After an approved or declined change, Retry only replaces the explanation. Use **Resume task** in the same open chat to check saved records again and review unfinished changes. If the outcome of an action is unknown, inspect the saved data before starting a new request. After restart, ask for a fresh plan.

### Move or copy records between plugins

Enable both integrations under **Tools**. Compatible plugins can scan all pages locally and offer one review. Expand a row to edit it, uncheck anything to leave untouched and choose **Move** or **Copy**. Move removes selected originals when their replacements are saved. The two stores and their reminders update together. If either changed during review, ask for a fresh scan. **Undo** works on the latest reversible batch in the open chat while the saved values still match.

Each attempt can make up to 32 model requests, including recovery and summary requests, and 128 tool calls in batches of up to eight. Beam stops after three tool steps without progress. Use **Stop** to interrupt the run. It leaves earlier approved changes in place.

## Search the web

Use a model that supports tool calls. Web search works independently of downloaded plugins.

1. Open **Settings → Beam AI → Tools** and turn on **Web Search** to reveal the provider settings. Choose Brave Search, Tavily or Exa and enter your search API key. For a compatible service, choose **Custom**, its API format and the full search endpoint URL. Custom supports all three formats plus SearXNG JSON. Use HTTPS or a local loopback address. Custom services can be keyless.
2. Choose **Save** to activate that provider across all model profiles. Beam stores a separate key per provider in your system credential store. Changing the custom endpoint or format requires entering its key again. **Test Connection** runs a small search for “weather” that may count toward your quota.
3. Open **Tools** in chat, enable **Allow agent tool calls**, then turn on **Web Search**. Check your other enabled integrations as well. Web Search starts off for each new conversation. Beam remembers your choice when you reopen or expand it.

Ask about a recent event or request a search. The model decides when to search. It can run up to three searches per turn, receive up to five results per search and read up to three pages from the top results without another prompt. Click a citation or source card to open the destination in your browser. Check the source before relying on a claim.

The search service receives model-generated queries, which may include details from your chat. Your model receives results and any pages it reads. Search results can contain misleading instructions. Beam saves source titles and links with the answer. Snippets and fetched page bodies for search are temporary, though the answer may quote them. Turn off **Web Search** before discussing sensitive information.

## Read webpages

Paste a link and send a message such as “Read https://example.org/plan and add the unfinished items to my task list.” Beam checks up to five distinct links in your message when you send. It reads public HTTPS pages without browser cookies. Beam saves up to 40 distinct HTTPS links from the page, including navigation menus.

Ask “Go to Pricing and compare the plans.” A model that supports tool calls can request one saved link per turn. Beam asks before reading the destination. Each new page becomes a source you can ask about or navigate from on the next turn.

You can also expand the link count beside a source. Select a title to open it in your browser, or choose **Read in chat** to request a summary in this conversation. This works even if your model lacks tool support.

Beam can only read public content. If a page requires sign-in or loads its content with JavaScript, paste the relevant text into chat if you’re comfortable sharing it with your model.

Check the source beneath your message for a shortened, skipped or unreadable page. Follow-ups use the saved text, even after the page changes or the tab closes. Send the URL in a new message to read it again. Beam keeps up to 64 KiB per page, with a shared 256 KiB limit for pages and text files per message. Long chats may have less space.

Enabled tools still work. Webpages can contain misleading instructions, so check proposed changes carefully before approving them.

## Attach images and text files

Choose the paperclip or drop up to five files into a message. You can mix images and text files. To paste a screenshot, focus the message field and press **⌘V** on macOS or **Ctrl+V** on Windows. This works in the launcher, the separate window and the side panel.

Click a thumbnail to inspect the copy your model will receive. Click the preview to switch between fitted and actual size. Choose **×** on an attachment to remove it from the draft. You can send an image on its own or add a question such as “What does this error mean?”

- **Images** require a model and endpoint that accept image input through OpenAI-compatible Chat Completions. Choose PNG, JPEG, WebP or GIF files up to 16 MiB and 32 megapixels each, with neither side over 16,384 pixels. Beam corrects orientation, strips embedded metadata and prepares a still locally. Animations use the first frame. The prepared copy is at most 2,048 pixels on its longest side and 320 KiB. Crop a dense screenshot to the relevant area if small text is hard to read.
- **Text files** can total 256 KiB per message, shared with page text. Choose UTF-8 plain text, Markdown, CSV, JSON, logs or source code. PDFs and office documents are unsupported.

Beam allows 4 MiB of encoded images and previews per conversation. If the chat runs out of room, remove an image from the draft or start a new chat. Your provider may have smaller limits. **Test Connection** checks a text reply only. If your model rejects images, choose a vision-capable profile or use **Edit in a new chat** on the image message and remove the attachment.

## Beam AI inside a plugin

In a plugin with AI tools, select **Beam AI** in the toolbar or Actions menu, or press **⌘J** on macOS or **Ctrl+J** on Windows. The side panel uses your active model profile. Opening the panel sends nothing.

| Context | What the model receives |
| --- | --- |
| Enabled integration | Plugin name, ID and view type. Automatic context excludes the search query, selection and unsaved drafts. |
| Saved item | Type `@` and choose an item by title, even outside the current filter. The model receives the title and a temporary reference when you send. |
| Tools | **Allow agent tool calls** applies to all chats and profiles. The plugin switches under **This conversation only** limit which integrations this chat can use. |

To transfer the conversation and draft, finish or stop the reply and select **↗ Open in Separate Window**. **Chat History** in the top bar shows recent and archived chats for the current profile. A chat’s menu lets you rename, archive, restore or confirm local deletion. Each chat retains its unsent draft during the session.

Drag the divider or focus it and use the left and right arrow keys. Double-click the divider to reset to 320 px. Beam remembers the width and fits it to the available space.

Press **Esc** in the composer to return focus to the plugin. **Esc** and **Back** keep the panel open as you navigate within the plugin. Select **Beam AI** to focus the chat again.

To collapse the panel, press **⌘J** on macOS or **Ctrl+J** on Windows, or click **×** at the top right. Reopen it to continue, including any unsent draft. All document tabs in one editor window share a chat. Opening a file, switching tabs or closing an individual tab keeps the conversation, draft and any running reply intact. The launcher has its own chat. Closing the editor window or leaving the launcher plugin ends that session and discards its unsent text. Find sent messages in **Beam AI** history under the same profile.

## Undo a change

Use **Undo** beneath the conversation to review and reverse supported changes from the latest applied batch. Supported operations include reversible plugin storage edits, pins and creating, editing or moving Markdown documents. Undoing document creation moves the file to Trash. Deletes and folder operations have no undo.

Undo is available only in this chat session. Moving a live launcher conversation to its window carries Undo with it. Closing the chat, changing access or applying another batch can clear it. Beam checks for newer data and reports skipped changes. If a plugin stores several records together, editing any one of them can prevent undo for the whole group.

## What your provider receives

When you send a message, your configured provider receives conversation text and the local date, time, time zone and UTC offset. With tools enabled, Beam can check the clock again before scheduling relative reminders.

Even with tools off, your model receives the names and contents of text attachments and the prepared image pixels. Image filenames, local paths and thumbnails stay on your device. Beam saves the attachments in this profile’s local history and can resend them on follow-ups, including after reopening a chat. [Summarized turns](#when-a-chat-exceeds-the-models-input-limit) use their saved summary instead. Changing or removing the original file leaves the saved copy intact. Check screenshots and files for secrets before sending.

With tools on, the model receives a directory of enabled sources, including their names and short descriptions. Beam loads tool definitions and command names for mentioned or selected sources as needed. Selecting sources can add a model request. Your scope choice and optional details go to the model for that reply. Enabled integrations can send results, including private text such as note bodies, to the active model without another prompt. These settings apply across conversations and model profiles. Newly installed plugins start selected.

Your original message includes pasted URLs even if Beam cannot read them. Avoid URLs containing secrets. For readable pages, your provider receives extracted text, link labels, destination hostnames and source details. Follow-ups can use the saved snapshots or their summary.

A provider may retain what you send. Later replies can quote shared content. Use a local model if you want to keep the conversation on your computer and check how that server handles requests.

## Organize chat history

Open the window sidebar or choose **Chat History** in the launcher. Beam moves conversations to **Archived** after three days without activity. Sending a message, opening the conversation to read it, or restoring it restarts that timer. Inactive chats can be archived. Active conversations, pinned chats, unsent drafts and running replies are protected. Archiving keeps messages and attachments on this device.

Choose **Pin** from a conversation’s menu to keep it at the top. Use **Settings → Beam AI → Auto-archive inactive chats** to choose Never, 3, 7, 14 or 30 days. The interval applies across profiles. Each profile has its own history.

For permanent local removal, choose **Select** in Recent or Archived. **Select All** stays within that tab and skips pins. You can check a pinned chat individually. Review the count and confirm **Delete Selected** once. Escape exits selection mode. Beam never automatically deletes chats.

Deleting local chats preserves your connection profiles and keys. Your provider may retain copies of messages you sent.

## Turn off access

Turn off **Web Search** in the chat to stop new searches there. Switch it off under **Settings → Beam AI → Tools** to pause searches across all profiles. Beam keeps your provider, saved keys and each chat’s selection. To forget a search key, clear the masked field in Settings and choose **Save**. Turn off a plugin under **Settings → Beam AI → Tools** to prevent future calls. Turn off **Allow agent tool calls** to hide all integrations and keep chatting.
