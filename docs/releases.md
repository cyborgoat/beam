# Releases

Pushing a version tag such as `v0.1.18` to the source repository (`x21labs/beam`) starts the [desktop workflow](../.github/workflows/desktop.yml). It builds installers and publishes them to [GitHub Releases](https://github.com/x21labs/beam/releases) after all three builds pass. Workflow jobs are guarded to `x21labs/beam` so forked repositories do not run release Actions.

| Platform | Download |
| --- | --- |
| macOS with Apple silicon | `Beam-<version>-macos-arm64.dmg` |
| macOS with Intel | `Beam-<version>-macos-x64.dmg` |
| Windows x64 | `Beam-<version>-windows-x64.exe` |

## Publish a version

Update the root `package.json`, `src-tauri/tauri.conf.json`, the Beam package in `src-tauri/Cargo.toml` and `src-tauri/Cargo.lock`, and the fallback in `apps/website/lib/release.ts`. Run `node --test tests/releaseVersion.test.mjs` before committing and tagging. For version `0.1.18`, the tag is `v0.1.18`.

```sh
git tag -a v0.1.18 -m "Beam v0.1.18"
git push upstream v0.1.18
```

The workflow publishes after all three installers build and upload successfully. It can resume a draft if an upload is interrupted. A rerun verifies the assets on an already-published release without replacing them.

macOS builds are signed ad hoc and are not notarized. Windows installers are unsigned. The operating system may warn about or block these installers depending on its security settings. When signing changes, update the website notice, FAQ and [installation guide](https://beam.x21labs.com/docs/install). [macOS signing](https://v2.tauri.app/distribute/sign/macos/) · [Windows signing](https://v2.tauri.app/distribute/sign/windows/)

## macOS DMG window

The Finder window for the `.dmg` uses a custom light background and icon layout from [`src-tauri/dmg/`](../src-tauri/dmg/) via `bundle.macOS.dmg` in [tauri.conf.json](../src-tauri/tauri.conf.json). The committed asset is a Retina multi-resolution TIFF so labels stay sharp; the light canvas keeps Finder’s “Beam” / “Applications” names readable. The background includes a short Gatekeeper tip for macOS users. Release builds set `TAURI_BUNDLER_DMG_IGNORE_CI=true` on macOS so Tauri still applies that layout in GitHub Actions.

## Plugin SDK

After a successful desktop release, [Publish Beam plugin SDK](../.github/workflows/publish-sdk.yml) checks out the released commit, runs the SDK tests and builds the npm package. It compares the compiled JavaScript, type declarations, manifest helpers and exports with the latest published SDK. Unchanged builds skip publishing. A changed SDK uses the new Beam version, while the manifest API version remains independent.

The [npm package](https://www.npmjs.com/package/@x21labs/beam-plugin-sdk) trusts the GitHub Actions workflow `x21labs/beam` / `publish-sdk.yml` for direct publishing through OIDC. Keep that trust configuration in sync if the workflow moves. No npm token is needed in GitHub. Retry a failed release by rerunning its workflow. A manual run on `main` performs the same checks without publishing.

To inspect the package locally, run `pnpm --filter @x21labs/beam-plugin-sdk build` and `npm pack --dry-run ./packages/plugin-sdk/dist`. The workspace package stays private. Only the generated directory is published. Plugin authors update their exact SDK dependency explicitly.

## Release notes

### Beam 0.1.18

- On Windows, click the desktop and summon Beam to open it on the monitor under the pointer. When an app has focus, Beam still opens on that app’s monitor.
- Windows reminders preserve keyboard focus, and the screen color picker adjusts to each monitor’s display scaling.
- Beam AI shows live tool activity and keeps your latest question in view. Expand proposed changes to compare values, skip individual edits and review related deletions together.
- Plugins can show batch actions and calendar dots with counts on hover. Open views can refresh as soon as you approve a change.
- On macOS, a pinned launcher stays in its Space when you switch desktops. Summon Beam in another Space to bring the same session there.
- Plugin command menus in search now focus on running, pinning and configuring the command. The Web row and web search shortcut remain available.

### Beam 0.1.17

- Added SDK support for multi-day agendas, local recovery copies, an optional generator in masked inputs and interactive screen color selection on macOS and Windows.
- Beam AI archives inactive chats after three days by default. Change the interval in History & privacy, pin chats you want to keep in Recent, or select several chats to delete with one confirmation.

### Beam 0.1.16

- **Quick AI** opens Beam AI inline. Use the **…** menu for **New Chat**, **Chat History** and **Beam AI Settings**. Choose **Open in Separate Window** to move the conversation and draft to a tab. Existing profiles, chats and the `ai` alias carry over.
- Starting a new conversation keeps your other drafts available. Moving a chat to its own window keeps the other drafts in the launcher.
- Searching for the former **AI Chat** name opens Beam AI without sending a message.

### Beam 0.1.15

- Click Quick AI or press Tab in the search bar to open your search as a draft. Press Enter to send it. Search Scope is available in Settings and Actions.
- Plugins can schedule local desktop reminders while Beam runs in the tray. Open the item, snooze for ten minutes or dismiss the alert.
- Plugin forms support inline checklists with keyboard editing and reordering.

### Beam 0.1.14

If you installed the earlier v0.1.14 build, [download and reinstall Beam](https://beam.x21labs.com/#download) to get these changes. The update checker only detects higher versions.

- Drag a plugin’s title bar or footer to move Beam with the padlock open or closed.
- Clicking away clears ordinary search. Plugins resume on the next summon, and the padlock beside Actions keeps a plugin visible while you switch apps.
- Private commands restart with empty inputs after hiding or five minutes of inactivity.
- Fixed keyboard navigation in plugin forms. Tab and Shift+Tab now move between fields without stopping on password visibility or favorite icons.

### Beam 0.1.13

- Plugins can offer masked inputs and private sessions. Switch apps to paste multiple fields without unlocking again. Hiding Beam or leaving it idle for five minutes closes the session.
- For private sessions, Beam attempts to clear copied text after 30 seconds if the clipboard has not changed.
- Detail views now use aligned rows. Plugins can place actions beside a preview field, group related form inputs and open a dedicated command from Settings.

### Beam 0.1.12

- Beam opens on the display containing the focused window, including when you resume an open plugin on another monitor.
- In any Beam chat, type `@` to mention an integration or action. Attach up to five text files with the paperclip or drag and drop. Their contents stay with the conversation for follow-up questions.
- Resize Ask AI, mention a saved selection with `@current`, branch from a prompt or retry an interrupted reply without running tools again.
- Review the latest supported changes with **Undo**. Open plugin lists highlight updated items.
- Launcher results highlight title matches and show shortcut hints on the active row.

### Beam 0.1.11

- Press ⌘J on macOS or Ctrl+J on Windows to **Ask AI** alongside a plugin that provides AI tools. Esc collapses the panel. Reopen it to resume the conversation or continue in the full AI Chat window.
- Choose integrations from the chat toolbar, manage conversations from the history menu, and see elapsed time while tools run. The timer pauses during approval prompts.
- Quick AI clears submitted launcher queries to prevent repeat requests. Larger plugin panels give lists and editors more room.
- The SDK adds `agent_data_change` so plugins can refresh open views as soon as an approved edit completes.

### Beam 0.1.10

The refreshed Beam 0.1.10 installers keep open plugins and Quick AI visible when you switch apps. Use the launcher shortcut to refocus the plugin or hide it while focused. Opening a terminal or transferring a chat to its own window resets the launcher for your next search. Chat shows progress while tools run and the model prepares a reply. If you installed an earlier 0.1.10 build, [download and reinstall Beam](https://beam.x21labs.com/#download) to get these fixes. The update check only detects higher versions.

Beam 0.1.10 includes AI Chat in the launcher and a dedicated window. Connect an OpenAI-compatible model in **Settings → AI**. Your existing chats and profiles carry over. Re-enter any saved API keys once.

Turn on **Allow agent tool calls** in **Settings → AI → Tools** to work with compatible plugins. Enabled integrations can send results, including private text, to the active model across chats and profiles without an extra prompt. Turn off any plugin you don’t want to share data from. You still choose which edits to apply and confirm destructive actions separately. Other plugins can offer an Open button for steps you complete yourself.

Beam 0.1.9 makes plugin lists and forms more compact and moves the quick chat input to the bottom of the launcher. Pressing **Esc** in an edited form now keeps the discard prompt open until you choose. Plugin commands can opt out of receiving launcher text so partial command names leave their input blank.

Beam 0.1.8 lets chat plugins open in the launcher or a dedicated window with tabs and saved history. You can switch connection profiles and configure a model, API key, timeout and proxy for each one. Beam stores keys in the system credential store. Plugin packages can include their own icons. Beam installs selected packages after validation without a second confirmation, so review permissions before installing.

Beam 0.1.7 keeps the highlighted action in view as you navigate and lets you press **Shift+Space** to preview a file from Actions. Copying a favorite’s path or removing the last favorite now shows a confirmation even when the search field is empty. Settings search finds shortcuts and file types by their labels. If an opacity change fails to save, the preview returns to the saved value. The development notice now appears only on the website.

Beam 0.1.6 refines Dark and Light appearances with calm slate neutrals and a soft blue accent, removes redundant launcher shell outlines, keeps the search bar logo muted, uses soft-tinted plugin icon tiles, and shows matching section or plugin icons for Beam Settings search results.

Beam 0.1.4 adds opt-in tabbed plugin windows. Check the desktop release first, then confirm the matching SDK was published before upgrading dependent plugins. Before publishing a plugin built against a local SDK, remove any development links and verify the archive against the pinned npm package. Check native window placement, tab switching and canceling a quit with a dirty tab on macOS and Windows.

Beam 0.1.1 adds grouped shortcuts to the plugin SDK. The worker API stays at v1. The [two CLI packages](https://github.com/x21labs/beam-plugins/tree/main/tools) have a separate release cycle. Existing plugin archives can continue using their bundled SDK.

## Plugin distribution

Calculator, Quicklinks and Beam AI ship with the desktop app. Bump the matching versions in `manifest.json` and `package.json` in [beam-plugins](https://github.com/x21labs/beam-plugins) for each package update and verify the exported catalog and versioned `.beam-plugin` archive before merging. Changes under `plugins/` on the upstream `main` branch automatically trigger the [website workflow](website.md#plugin-pages). Check the website run for the final deployment result.

When a plugin adopts [grouped aliases](plugin-developer-guide.md#grouped-aliases), verify its full shortcuts and command names. Check that disabling the plugin releases its prefix and that a conflict blocks reactivation. A plugin catalog deployment does not update the desktop host or publish the SDK.

Public releases must increase the semantic version whenever archive contents change. The website compares the SHA-256 digest with the current published entry. An identical rebuild is allowed. For rollback, restore the last good sources and release them with a higher version. For local testing use **Install from File…** to replace the same version.

### Packaging downloadable plugins

1. In the plugin checkout run `pnpm install --frozen-lockfile`, `pnpm test` and `pnpm build`. Run `node --test scripts/archives.test.mjs` to compare the packaged files with the build outputs.
2. Run the [website build](website.md#local-development) against those archives. Check the catalog revision and SHA-256 after deployment. The production job verifies manifest fields, sizes, static WebP previews and version progression before uploading. Keep the worker within 4 MiB, the unpacked package within 32 MiB and the public download within 25 MiB.
3. After an SDK release, the [SDK upgrade workflow](https://github.com/x21labs/beam-plugins/actions/workflows/update-sdk.yml) checks npm daily, compares the SDK with the tagged Beam build and verifies every consumer. Review the generated branch or pull request using the [upgrade checklist](https://github.com/x21labs/beam-plugins#sdk-upgrades). The CLI packages keep their own release cycle. A desktop build continues to work without the catalog checkout.

## Built-in Beam AI rollout

Build the worker from `packages/ai-chat` with the desktop release. Check both a fresh profile and an upgrade with existing chat history. Existing downloadable files remain in place for older clients. The built-in worker owns the ID on new clients.

Website deployment checks the latest published desktop tag for the built-in package. Only once it ships does the workflow set `BEAM_BUILTIN_PLUGINS=ai-chat` and omit the old catalog listing, page and archive. The successful desktop release triggers website staging again. To preview this locally, set the same variable alongside `BEAM_PLUGINS_DIR`.
