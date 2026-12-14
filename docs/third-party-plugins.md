# Memo: Third-party plugins

Status: Local package install, CDN catalog install, and `beam://` deep-link install are shipped for TypeScript plugins. Signed packages remain future work.

## Current support

- **Built-in Rust modules:** Calculator and Quicklinks remain in-process registry modules with dedicated Settings pages.
- **Hot-swappable plugins:** TypeScript plugins using `@beam/plugin-sdk` load from optional bundled resources or `<app_data_dir>/plugins`, run in a Blob Worker, and render through Beam’s native `PluginView`. Users can install from the registry or a local package, set optional command aliases, and disable, uninstall, or restore plugins from Settings. The **Todo** plugin is the reference implementation and is distributed from [beam.x21labs.com/plugins](https://beam.x21labs.com/plugins). See the [Plugin developer guide](plugin-developer-guide.md) and [architecture](architecture.md#hot-swappable-plugins).

## Catalog & install

- Catalog: `https://beam.x21labs.com/plugins/catalog.json`
- Packages: `https://beam.x21labs.com/plugins/<id>/<version>/<id>.beam-plugin`
- Deep link: `beam://plugin/install?id=<id>` (uses the configured HTTPS registry, defaulting to `beam.x21labs.com`). Beam stages and checks the package before asking for confirmation. A source change requires confirmation even from Settings because the replacement will reuse saved data. Each local replacement prompts because local packages lack a verified publisher.

## Future direction

- Publish a signed package format for stronger distribution guarantees.
- Expand the host API carefully (credentials, networked services) only after explicit activation and clearer sandbox boundaries.
- Keep account credentials and connected-service requests initiated by Beam after the user opens a command, not during root search.
