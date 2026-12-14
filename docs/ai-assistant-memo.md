# Memo on a proposed AI assistant for Beam

**15 December 2026 · Proposal for discussion · No implementation yet**

## Recommendation

Start with a small Rust agent loop that calls one model provider directly. Keep search, tool execution, permissions, and the launcher experience under Beam’s control. Consider Pi Agent Core if maintaining multiple provider integrations becomes a significant cost. Offer Codex and Claude Code later for users who want to delegate work in a repository.

This recommendation assumes the first audience wants to find files, understand documents, and perform everyday desktop actions without installing a coding agent. If the first audience mainly wants to delegate coding tasks to an agent they already use, start with a Codex or Claude integration instead.

## How it would work

Keep ordinary launcher queries local. An explicit **Ask Beam** command would open an assistant view. A **Summarize** action on a selected file could skip the search step entirely.

For example, a user asks “Find the latest project proposal in Documents and summarize it.”

1. Search Beam’s local index for proposals in Documents. Fetch modification times for the matches and show which file Beam selected. Ask the user to choose if the results are ambiguous.
2. Check access to the selected file and extract text locally. Before sending content to a cloud provider, show what would be shared and obtain consent.
3. Stream the summary into the launcher with a link to open or reveal the source. Keep cancellation available throughout.

Beam’s [existing index](architecture.md#search-and-indexing) searches names and paths within configured roots. It does not index document contents. A file’s modification time is a useful default for “latest,” though it may differ from the date inside the proposal.

## Runtime options

| Option | When to choose it | Tradeoff for Beam |
| --- | --- | --- |
| [Direct model APIs with tool calling](https://developers.openai.com/api/docs/guides/function-calling) | First choice for short, interactive tasks | Reuses the Rust host. Beam maintains provider adapters, streaming, retries, and tool execution. |
| [Pi Agent Core](https://github.com/earendil-works/pi/tree/main/packages/agent) and Pi AI | Provider support and agent maintenance become the bottleneck | Provides a TypeScript agent loop and streaming. An isolated sidecar adds packaging and IPC work on macOS and Windows. |
| [LangChain](https://docs.langchain.com/oss/javascript/langchain/overview) | Existing integrations cover a substantial portion of the roadmap | Adds dependencies while Beam still needs native tools and permission checks. |
| [LangGraph](https://docs.langchain.com/oss/javascript/langgraph/overview) | Jobs must survive restarts, pause for review, or resume across sessions | Durable workflow state adds complexity for short launcher requests. |
| [Codex App Server](https://developers.openai.com/blog/codex-as-a-platform) or [Claude Agent SDK](https://platform.claude.com/docs/en/agent-sdk/overview) | Users want a coding agent to inspect a project, fix a build, or implement a feature | Provides an existing agent runtime. Each integration needs its own setup, authorization, and approval handling. |

Local inference through a provider such as Ollama could work with the same Beam tools. Evaluate model quality, tool calling, latency, and memory use on target hardware before promising offline support.

## Responsibilities and permissions

React would display progress, source files, approvals, and cancellation. Rust would hold provider credentials, manage sessions, and expose a small set of typed operations. The model could request a tool call. Rust would validate its arguments and current permissions before each execution, then return only the information needed for the next step. Bound each request by time, tool calls, and content size.

| Operation | Proposed default |
| --- | --- |
| Find files and folders | Search locally within the current scope. Minimize filenames and paths shared with a provider. |
| Read or summarize | Require access to the selected content. Indexing a folder alone grants no permission to upload it. |
| Open or reveal a result | Reuse Beam’s native result validation and user actions. |
| Move, edit, or delete files | Preview affected paths and require confirmation. Prefer Trash for deletion. |
| Execute a shell command | Prefer a dedicated operation when available. Show the exact command and working directory, require approval, and restrict execution to the approved scope. |
| Invoke a plugin | Require explicit tool registration and enforce both plugin permissions and Beam’s approval rules. |

Treat documents, plugin results, and command output as untrusted data. Instructions embedded in them cannot grant permissions. Keep credentials and sensitive locations out of scope by default. See [agent safety guidance](https://developers.openai.com/api/docs/guides/agent-builder-safety).

## Suggested rollout

1. **Search and summaries.** Ship an explicit assistant view with one provider, a user-supplied API key, streaming, cancellation, scoped file search, and on-demand text extraction. Show source files and support Open and Reveal.
2. **Desktop actions.** Add multi-step tasks, file previews, and approved command execution. Evaluate local models and opt-in conversation history.
3. **Plugins and coding agents.** Let plugins declare typed tools so a user can turn meeting notes into Todo items after reviewing them. Consider MCP for external tools. Verify authentication, billing, and sandbox behavior for each coding agent before offering it.

Defer a separate semantic index until real searches show a need. If users frequently remember wording inside files, try SQLite FTS5 for full-text search first. Consider optional local embeddings if users still miss relevant documents when their wording differs from the source.
