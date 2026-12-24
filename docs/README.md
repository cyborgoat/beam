# Beam documentation

[Search the guides](https://beam.x21labs.com/docs) · [Project overview](../README.md) · [Release notes](releases.md#release-notes)

## Start using Beam

| Goal | Guides |
| --- | --- |
| Get started | [Installation](install.md) · [Quickstart](quickstart.md) · [FAQ](faq.md) |
| Find and open items | [Launcher](using-beam.md) · [File search and previews](file-search.md) · [Shortcuts](shortcuts.md) |
| Customize Beam | [Settings](configuration.md) · [Plugins and commands](plugins.md) |
| Use Beam AI | [Connect a model](ai-chat.md) · [Review changes](ai-chat.md#review-changes) · [Privacy](ai-chat.md#what-your-provider-receives) |

## Build and contribute

| Goal | Guides |
| --- | --- |
| Build a plugin | [Tutorial](build-a-plugin.md) · [SDK guide](sdk.md) · [API reference](plugin-developer-guide.md) · [Distribution and trust](third-party-plugins.md) |
| Change Beam | [Development](development.md) · [Design spec](ui-ux.md) · [Architecture](architecture.md) |
| Publish | [Desktop and SDK](releases.md) · [Website](website.md) |

Update the guide that owns the behavior and link to it elsewhere. Keep interaction rules in the design spec, implementation decisions in architecture and walkthroughs in user guides.

## Verification baseline

- Native filesystem tests have exercised file creation, renames, moves, and deletions on macOS. Windows launcher and filesystem behavior still need a native smoke test.
- The macOS default-app lookup uses Launch Services. To check it from a logged-in macOS session, run `cargo test --locked --manifest-path src-tauri/Cargo.toml resolves_a_text_files_default_application -- --ignored`.
