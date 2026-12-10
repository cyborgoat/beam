# Beam

Beam is a keyboard-first desktop launcher for finding and opening apps, files, and folders on macOS and Windows.

## Run locally

Install Node.js (22.12+), pnpm, Rust, and the [Tauri system prerequisites](https://v2.tauri.app/start/prerequisites/). Then run:

```sh
pnpm install
pnpm tauri dev
```

Open Beam from its tray icon or use Option+Space on macOS and Alt+Space on Windows. Beam tries the same shortcut with Shift if the first combination is occupied.

Type a query to expand the results. Use the **Indexed folders** button at the right of the search bar to add a directory. Beam searches filenames and paths up to five levels deep and respects ignore rules. It refreshes the index at startup and watches indexed folders for files and folders that are created, renamed, moved, or deleted. **Refresh index** runs a full scan on demand.

Use the arrow keys to move between results, Enter to open the selected item, and Command+K or Ctrl+K to reveal it in Finder or File Explorer.

## Checks and builds

- `pnpm build` checks types and builds the frontend.
- `cargo check --manifest-path src-tauri/Cargo.toml` checks the Rust host.
- `pnpm tauri build` builds desktop bundles for the host platform.
- `cargo run --manifest-path src-tauri/Cargo.toml -- --export-bindings` regenerates the TypeScript IPC bindings.

## Project documentation

See [Beam’s architecture and UI guidelines](docs/README.md) for the current implementation and design decisions.
