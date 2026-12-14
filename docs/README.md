# Beam project documentation

Beam is a keyboard-first desktop launcher for apps, files, and folders. These notes capture how the application works and the choices that should carry forward as it grows.

| Document | What it covers |
| --- | --- |
| [Architecture](architecture.md) | The native host, React UI, Rust search and indexing, storage, and IPC |
| [Plugin developer guide](plugin-developer-guide.md) | Hot-swappable plugins, manifest, permissions, and Todo reference |
| [Third-party plugins memo](third-party-plugins.md) | Registry selection, source changes, package installs and signing plans |
| [UI and UX](ui-ux.md) | Logo, dark theme, component styles, keyboard behavior, and accessibility |
| [FAQ](faq.md) | Unsigned installers, Gatekeeper / SmartScreen prompts, and first-run install steps |
| [Releases](releases.md) | Desktop installers, release tags, and GitHub publishing |
| [Website](website.md) | Site development, deployment tags, and Cloudflare hosting |
| [Project README](../README.md) | Setup, usage, and build commands |
| [Original design spec](../DESIGN_SPEC.md) | Product goals, planned capabilities, and performance targets |

Update the relevant page when a code change affects an interface, behavior, or design convention described here. Record the reason for a decision when the code alone leaves it unclear.

## Verification baseline

- Native filesystem tests have exercised file creation, renames, moves, and deletions on macOS. Windows launcher and filesystem behavior still need a native smoke test.
- The macOS default-app lookup uses Launch Services. To check it from a logged-in macOS session, run `cargo test --manifest-path src-tauri/Cargo.toml resolves_a_text_files_default_application -- --ignored`.
- The [performance budgets](../DESIGN_SPEC.md#13-non-negotiable-performance-budgets) are targets. Hotkey latency, end-to-end search latency at 250,000 entries, startup time, and memory use still need measurements.
