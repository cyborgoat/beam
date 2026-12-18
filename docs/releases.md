# Releases

Pushing a version tag such as `v0.1.0` to the source repository (`x21labs/beam`) starts the [desktop workflow](../.github/workflows/desktop.yml). It builds installers and publishes them to [GitHub Releases](https://github.com/x21labs/beam/releases) after all three builds pass. Workflow jobs are guarded to `x21labs/beam` so forked repositories do not run release Actions.

| Platform | Download |
| --- | --- |
| macOS with Apple silicon | `Beam-<version>-macos-arm64.dmg` |
| macOS with Intel | `Beam-<version>-macos-x64.dmg` |
| Windows x64 | `Beam-<version>-windows-x64.exe` |

## Publish a version

Update the root `package.json`, `src-tauri/tauri.conf.json`, the Beam package in `src-tauri/Cargo.toml` and `src-tauri/Cargo.lock`, and the fallback in `apps/website/lib/release.ts`. Run `node --test tests/releaseVersion.test.mjs` before committing and tagging. For version `0.1.0`, the tag is `v0.1.0`.

```sh
git tag -a v0.1.0 -m "Beam v0.1.0"
git push upstream v0.1.0
```

The workflow publishes after all three installers build and upload successfully. It can resume a draft if an upload is interrupted. A rerun verifies the assets on an already-published release without replacing them.

macOS builds are signed ad hoc and are not notarized. Windows installers are unsigned. The operating system may warn about or block these installers depending on its security settings. See the [FAQ](faq.md) for how to allow Beam on macOS and Windows. [macOS signing](https://v2.tauri.app/distribute/sign/macos/) · [Windows signing](https://v2.tauri.app/distribute/sign/windows/)

## macOS DMG window

The Finder window for the `.dmg` uses a custom light background and icon layout from [`src-tauri/dmg/`](../src-tauri/dmg/) via `bundle.macOS.dmg` in [tauri.conf.json](../src-tauri/tauri.conf.json). The committed asset is a Retina multi-resolution TIFF so labels stay sharp; the light canvas keeps Finder’s “Beam” / “Applications” names readable. The background includes a short Gatekeeper tip that matches the FAQ (unsigned / not notarized). Release builds set `TAURI_BUNDLER_DMG_IGNORE_CI=true` on macOS so Tauri still applies that layout in GitHub Actions.

## Plugin SDK

After a successful desktop release, [Publish Beam plugin SDK](../.github/workflows/publish-sdk.yml) checks out the released commit, runs the SDK tests and builds the npm package. It compares the compiled JavaScript, type declarations, manifest helpers and exports with the latest published SDK. Unchanged builds skip publishing. A changed SDK uses the new Beam version, while the manifest API version remains independent.

The [npm package](https://www.npmjs.com/package/@x21labs/beam-plugin-sdk) trusts the GitHub Actions workflow `x21labs/beam` / `publish-sdk.yml` for direct publishing through OIDC. Keep that trust configuration in sync if the workflow moves. No npm token is needed in GitHub. Retry a failed release by rerunning its workflow. A manual run on `main` performs the same checks without publishing.

To inspect the package locally, run `pnpm --filter @x21labs/beam-plugin-sdk build` and `npm pack --dry-run ./packages/plugin-sdk/dist`. The workspace package stays private. Only the generated directory is published. Plugin authors update their exact SDK dependency explicitly.

Beam 0.1.0 and SDK 0.1.0 introduce five additional views and optional connection capabilities on worker API v1. Verify shared manifest fixtures, worker sessions and native permission checks before tagging. Once npm serves the new SDK, update and verify the starter lockfile. The [two CLI packages](https://github.com/x21labs/beam-plugins/tree/main/tools) share a separate release cycle. For this release, publish the scoped generator at 0.1.2 first, then the short command at 0.1.2 with its exact generator dependency. Existing plugin archives can continue using their bundled SDK.

## Plugin distribution

Calculator and Quicklinks ship with the desktop app. Bump the matching versions in `manifest.json` and `package.json` in [beam-plugins](https://github.com/x21labs/beam-plugins) for each package update and verify the exported catalog and versioned `.beam-plugin` archive before merging. Changes under `plugins/` on the upstream `main` branch automatically trigger the [website workflow](website.md#plugin-pages). Check the website run for the final deployment result.

When a plugin adopts [grouped aliases](plugin-developer-guide.md#grouped-aliases), verify its full shortcuts on a supporting Beam build. Check that the command names remain searchable on earlier builds and document the fallback in the plugin package. A plugin catalog deployment does not update the desktop host or publish the SDK.

Public releases must increase the semantic version whenever archive contents change. The website compares the SHA-256 digest with the current published entry. An identical rebuild is allowed. For rollback, restore the last good sources and release them with a higher version. For local testing use **Install from File…** to replace the same version.

### Packaging downloadable plugins

1. In the plugin checkout run `pnpm install --frozen-lockfile`, `pnpm test` and `pnpm build`. Run `node --test scripts/archives.test.mjs` to compare the packaged files with the build outputs.
2. Run the [website build](website.md#local-development) against those archives. Check the catalog revision and SHA-256 after deployment. The production job verifies manifest fields, sizes, static WebP previews and version progression before uploading. Keep the worker within 4 MiB, the unpacked package within 32 MiB and the public download within 25 MiB.
3. After an SDK release, follow the [upgrade checklist](https://github.com/x21labs/beam-plugins#sdk-upgrades) to update the workspace, standalone examples and generator. A desktop build continues to work without the catalog checkout.
