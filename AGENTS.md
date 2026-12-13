# Beam Agent Guidelines

## After Feature Implementations and Refactors

- **Update documentation:** Keep relevant docs in sync with code and behavior changes (`README.md`, `docs/architecture.md`, `docs/ui-ux.md`, `docs/releases.md`, `docs/faq.md`).
- **Clean up leftovers and duplicates:** Remove dead code, unused CSS rules/wrappers, orphaned imports or assets, duplicate helpers, and macOS `.DS_Store` files left behind by refactors.
- **Verify builds and tests:** Run `pnpm build` for frontend changes and `cargo test --locked --manifest-path src-tauri/Cargo.toml` for Rust changes before committing.

## Releases

- Keep version numbers in sync across `src-tauri/tauri.conf.json`, `package.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, and `apps/website/lib/release.ts`.
- Desktop releases are triggered by pushing a matching `v*` tag to `x21labs/beam` (`upstream`).
