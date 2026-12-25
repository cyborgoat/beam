# Develop Beam

Use this guide to change the desktop launcher, native search or website. If you want to add a command that works in an installed copy of Beam, start with [Build your first plugin](build-a-plugin.md).

## Set up your machine

Use Node.js 24, pnpm 12.28.0 and stable Rust. Install the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) for macOS or Windows. Check the pinned package manager in [package.json](../package.json) if you switch branches.

```sh
git clone https://github.com/x21labs/beam.git
cd beam
pnpm install --frozen-lockfile
pnpm tauri dev
```

The first native build can take a while. When Beam opens, type an app name, check that results appear and open Settings from the menu bar or tray. A checkout of the plugin catalog is optional.

## Find the right code

| Area | Starting point |
| --- | --- |
| Launcher, results and keyboard behavior | [src/App.tsx](../src/App.tsx) |
| Settings and search scope | [Settings shell](../src/Preferences.tsx) and [pages](../src/preferences) |
| Native commands and windows | [src-tauri/src/lib.rs](../src-tauri/src/lib.rs) |
| Search, filtering and ranking | [src-tauri/src/core](../src-tauri/src/core) |
| Plugin runtime and views | [src/plugins](../src/plugins) |
| Plugin SDK and manifest types | [packages/plugin-sdk](../packages/plugin-sdk) |
| Website and documentation | [apps/website](../apps/website) and [docs](../docs) |

Read the [architecture guide](architecture.md) for the boundary between React, Rust, SQLite and plugin workers. Keep optional plugin commands and examples in the [plugin repository](https://github.com/x21labs/beam-plugins). The host discovers plugin capabilities from manifest metadata.

## Change a native command

When the Rust command interface changes, regenerate the TypeScript bindings from the repository root. Review the change to `src/bindings.ts` and update the caller.

```sh
cargo run --manifest-path src-tauri/Cargo.toml -- --export-bindings
```

## Run the checks

Run the checks for the areas you changed from the repository root. The frontend build checks TypeScript and produces the desktop web assets. Rust tests exercise native behavior.

```sh
pnpm build
node --test tests/*.test.mjs
cargo test --locked --manifest-path src-tauri/Cargo.toml
```

For SDK work, build and test the package.

```sh
pnpm --filter @x21labs/beam-plugin-sdk build
pnpm --filter @x21labs/beam-plugin-sdk test
```

Use `pnpm tauri build` to create an installer for the host platform. See the [release process](releases.md) for version and packaging details.

## Work on the website

```sh
pnpm --filter @x21labs/beam-site dev
```

Open [localhost:3000](http://localhost:3000). Development uses the published plugin catalog by default. For a static build, point `BEAM_PLUGINS_DIR` at a built catalog’s `plugins` directory and run `pnpm --filter @x21labs/beam-site build`. See the [website guide](website.md#local-development) for local plugin previews and deployment.

## Contribute a change

1. Fork [x21labs/beam](https://github.com/x21labs/beam) and create a branch for one change. If you cloned upstream directly, add your fork as a separate remote.
2. Reproduce the behavior, make the change and update the relevant documentation. Include a focused test for fixes when practical.
3. Open a pull request against `main`. Describe the behavior, the operating systems you checked and the commands you ran. Include before and after screenshots for UI changes.

To report a bug, [open an issue](https://github.com/x21labs/beam/issues/new) with your Beam version, OS, steps to reproduce, expected result and actual result. Remove private paths and personal data from examples.
