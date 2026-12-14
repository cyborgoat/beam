# Memo: Third-party extensions

Status: Local install + hot-reload shipped for TypeScript plugins. A public catalog and signed distribution remain future work.

## Current support

- **Built-in Rust modules:** Calculator and Quicklinks remain in-process registry modules with dedicated Settings pages.
- **Hot-swappable plugins:** TypeScript plugins using `@beam/plugin-sdk` load from bundled resources or `<app_data_dir>/extensions`, run in a sandboxed Blob Worker, and render through Beam’s native `ExtensionView`. Users can **Install Plugin from Folder…**, **Reload Plugins**, set optional command aliases, and disable, uninstall, or restore extensions from Settings. The bundled **Todo** plugin is the reference implementation. See the [Plugin developer guide](plugin-developer-guide.md) and [architecture](architecture.md#hot-swappable-plugins).

## Future direction

- Publish a signed package format and optional public catalog for discovery and updates.
- Expand the host API carefully (credentials, networked services) only after explicit activation and clearer sandbox boundaries.
- Keep account credentials and connected-service requests initiated by Beam after the user opens a command, not during root search.
