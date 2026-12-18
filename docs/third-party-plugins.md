# Memo: Third-party plugins

Status: Local package install, CDN catalog install, and `beam://` deep-link install are shipped for TypeScript plugins. Signed packages remain future work.

## Current support

- **Built-in Rust modules:** Calculator and Quicklinks remain in-process registry modules with dedicated Settings pages.
- **Hot-swappable plugins:** TypeScript plugins using `@x21labs/beam-plugin-sdk` load from optional bundled resources or `<app_data_dir>/plugins`, run in a Blob Worker, and render through Beam’s native `PluginView`. Users can install from the registry or a local package, customize [command aliases and subcommands](faq.md#how-do-i-change-plugin-shortcuts), and disable, uninstall, or restore plugins from Settings. Browse packages at [beam.x21labs.com/plugins](https://beam.x21labs.com/plugins). See the [Plugin developer guide](plugin-developer-guide.md) and [architecture](architecture.md#hot-swappable-plugins).

## Catalog & install

- Catalog: `https://beam.x21labs.com/plugins/catalog.json`
- Packages: `https://beam.x21labs.com/plugins/<id>/<version>/<id>.beam-plugin`
- Deep link: `beam://plugin/install?id=<id>` (uses the configured HTTPS registry, defaulting to `beam.x21labs.com`). Beam stages and checks the package before asking for confirmation. Updates require a newer semantic version regardless of source. Beam asks before a different source can reuse saved data. Manual file installs prompt separately and allow same-version builds.

## Future direction

- Publish a signed package format for stronger distribution guarantees.
- Extend the existing per-domain connection controls with token renewal when supported.
- Keep account credentials and connected-service requests initiated by Beam after the user opens a command, not during root search.
