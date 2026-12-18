# Beam documentation

Beam is a free, open-source desktop launcher for macOS and Windows. It searches a local index of apps, files and folders. You can preview files, run calculations, open a terminal and search websites from the same search bar.

## Start using Beam

1. [Choose an installer](faq.md#download-and-install) for an Apple silicon Mac, Intel Mac or Windows x64 PC.
2. Press **Option+Space** on macOS or **Alt+Space** on Windows. Type an app name and press Enter.
3. Try the [file search guide](https://beam.x21labs.com/guides/file-search) for filters and previews or check the [shortcut table](../README.md#usage) for Finder, File Explorer and terminal actions.
4. Explore [Calculator and Quicklinks](../README.md#built-in-plugins), [browse optional plugins](https://beam.x21labs.com/plugins) and [customize plugin shortcuts](faq.md#how-do-i-change-plugin-shortcuts).
5. [Build your first plugin](https://beam.x21labs.com/guides/build-a-plugin) with TypeScript and run it in your installed copy of Beam.

Adding commands to an existing plugin? Start with [grouped aliases](plugin-developer-guide.md#grouped-aliases), then follow the [migration checklist](plugin-developer-guide.md#migrate-an-existing-plugin) to keep existing command IDs and test the new shortcuts.

## Project reference

| Document | What it covers |
| --- | --- |
| [Architecture](architecture.md) | The native host, React UI, Rust search and indexing, storage, and IPC |
| [Plugin developer guide](plugin-developer-guide.md) | Hot-swappable plugins, manifest, permissions, and SDK examples |
| [Third-party plugins memo](third-party-plugins.md) | Registry selection, source changes, package installs and signing plans |
| [UI and UX](ui-ux.md) | Logo, dark theme, component styles, keyboard behavior, and accessibility |
| [FAQ](faq.md) | Platform support, offline use, installation, search history and troubleshooting |
| [Releases](releases.md) | Desktop installers, release tags, and GitHub publishing |
| [Website](website.md) | Site development, deployment tags, and Cloudflare hosting |
| [Project README](../README.md) | Setup, usage, and build commands |
| [Original design spec](../DESIGN_SPEC.md) | Product goals, planned capabilities, and performance targets |

Update the relevant page when a code change affects an interface, behavior, or design convention described here. Record the reason for a decision when the code alone leaves it unclear.

## Verification baseline

- Native filesystem tests have exercised file creation, renames, moves, and deletions on macOS. Windows launcher and filesystem behavior still need a native smoke test.
- The macOS default-app lookup uses Launch Services. To check it from a logged-in macOS session, run `cargo test --manifest-path src-tauri/Cargo.toml resolves_a_text_files_default_application -- --ignored`.
- The [performance budgets](../DESIGN_SPEC.md#13-non-negotiable-performance-budgets) are targets. Hotkey latency, end-to-end search latency at 250,000 entries, startup time, and memory use still need measurements.
