# Beam project documentation

Beam is a keyboard-first desktop launcher for apps, files, and folders. These notes capture how the application works and the choices that should carry forward as it grows.

| Document | What it covers |
| --- | --- |
| [Architecture](architecture.md) | The native host, React UI, Rust search and indexing, storage, and IPC |
| [UI and UX](ui-ux.md) | Logo, dark theme, component styles, keyboard behavior, and accessibility |
| [Project README](../README.md) | Setup, usage, and build commands |
| [Original design spec](../DESIGN_SPEC.md) | Product goals, planned capabilities, and performance targets |

Update the relevant page when a code change affects an interface, behavior, or design convention described here. Record the reason for a decision when the code alone leaves it unclear.

## Verification baseline

- Native filesystem tests have exercised file creation, renames, moves, and deletions on macOS. Windows launcher and filesystem behavior still need a native smoke test.
- The [performance budgets](../DESIGN_SPEC.md#13-non-negotiable-performance-budgets) are targets. Hotkey latency, end-to-end search latency at 250,000 entries, startup time, and memory use still need measurements.
