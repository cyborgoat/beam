# Beam documentation

Beam is a free, open-source desktop launcher for macOS and Windows. It searches a local index of apps, files and folders. You can preview files, run calculations, open a terminal and search websites from the same search bar.

[Search the documentation](https://beam.x21labs.com/docs) or read the guides here.

## Start using Beam

1. [Install Beam](install.md) and try the [Quickstart](quickstart.md).
2. Explore [the launcher](using-beam.md), [file search and previews](file-search.md) and [keyboard shortcuts](shortcuts.md).
3. [Configure Beam](configuration.md) and [manage plugins and commands](plugins.md).
4. Find answers in [FAQ and troubleshooting](faq.md).

## Build and contribute

- [Build your first plugin](build-a-plugin.md) and extend it with the [SDK guide](sdk.md).
- [Develop Beam](development.md) to run the desktop app, work on the website and contribute changes.

Adding commands to an existing plugin? Start with [grouped aliases](plugin-developer-guide.md#grouped-aliases), then follow the [migration checklist](plugin-developer-guide.md#migrate-an-existing-plugin) to keep existing command IDs and test the new shortcuts.

## Project reference

| Document | What it covers |
| --- | --- |
| [Architecture](architecture.md) | The native host, React UI, Rust search and indexing, storage, and IPC |
| [Plugin developer guide](plugin-developer-guide.md) | Hot-swappable plugins, manifest, permissions, and SDK examples |
| [Third-party plugins memo](third-party-plugins.md) | Registry selection, source changes, package installs and signing plans |
| [UI and UX](ui-ux.md) | Logo, dark theme, component styles, keyboard behavior, and accessibility |
| [FAQ](faq.md) | Platform support, shortcuts, offline use, search scope and history |
| [Releases](releases.md) | Desktop installers, release tags, and GitHub publishing |
| [Website](website.md) | Site development, deployment tags, and Cloudflare hosting |
| [Project README](../README.md) | Setup, usage, and build commands |
| [Original design spec](../DESIGN_SPEC.md) | Product goals, planned capabilities, and performance targets |

Update the relevant page when a code change affects an interface, behavior, or design convention described here. Record the reason for a decision when the code alone leaves it unclear.

## Verification baseline

- Native filesystem tests have exercised file creation, renames, moves, and deletions on macOS. Windows launcher and filesystem behavior still need a native smoke test.
- The macOS default-app lookup uses Launch Services. To check it from a logged-in macOS session, run `cargo test --manifest-path src-tauri/Cargo.toml resolves_a_text_files_default_application -- --ignored`.
- The [performance budgets](../DESIGN_SPEC.md#13-non-negotiable-performance-budgets) are targets. Hotkey latency, end-to-end search latency at 250,000 entries, startup time, and memory use still need measurements.
