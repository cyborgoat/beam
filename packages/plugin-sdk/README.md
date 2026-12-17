# Beam plugin SDK

Build TypeScript plugins for the [Beam launcher](https://beam.x21labs.com). The SDK provides typed worker commands, declarative views, storage, clipboard access and platform shortcuts.

```sh
pnpm add -D --save-exact @x21labs/beam-plugin-sdk
```

Import `definePlugin`, `defineCommand` and view types from `@x21labs/beam-plugin-sdk`. Build tools can import `validateManifest` and `packageFiles` from `@x21labs/beam-plugin-sdk/manifest`. Bundle the worker and its SDK into an IIFE at `dist/index.js`.

For a working project, clone [beam-plugins](https://github.com/x21labs/beam-plugins), run `pnpm install --frozen-lockfile`, then `pnpm build`. In the installed Beam app, choose **Settings → Plugins → Install from File…** and select the generated `.beam-plugin` archive.

The package version identifies the Beam release that shipped the SDK. The plugin manifest's `apiVersion` identifies the worker protocol. See the [plugin developer guide](https://github.com/x21labs/beam/blob/main/docs/plugin-developer-guide.md) for permissions, views and packaging.
