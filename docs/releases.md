# Releases

Pushing a version tag such as `v0.1.3` to the source repository (`x21labs/beam`) starts the [desktop workflow](../.github/workflows/desktop.yml). It builds installers and publishes them to [GitHub Releases](https://github.com/x21labs/beam/releases) after all three builds pass. Workflow jobs are guarded to `x21labs/beam` so forked repositories do not run release Actions.

| Platform | Download |
| --- | --- |
| macOS with Apple silicon | `Beam-<version>-macos-arm64.dmg` |
| macOS with Intel | `Beam-<version>-macos-x64.dmg` |
| Windows x64 | `Beam-<version>-windows-x64.exe` |

## Publish a version

Set the version in [Tauri's configuration](../src-tauri/tauri.conf.json), commit it with the release changes, and push a tag that matches it. For version `0.1.0`, the tag is `v0.1.0`.

```sh
git tag -a v0.1.0 -m "Beam v0.1.0"
git push upstream v0.1.0
```

The workflow publishes after all three installers build and upload successfully. It can resume a draft if an upload is interrupted. A rerun verifies the assets on an already-published release without replacing them.

macOS builds are signed ad hoc and are not notarized. Windows installers are unsigned. The operating system may warn about or block these installers depending on its security settings. See the [FAQ](faq.md) for how to allow Beam on macOS and Windows. [macOS signing](https://v2.tauri.app/distribute/sign/macos/) · [Windows signing](https://v2.tauri.app/distribute/sign/windows/)

## macOS DMG window

The Finder window for the `.dmg` uses a custom light background and icon layout from [`src-tauri/dmg/`](../src-tauri/dmg/) via `bundle.macOS.dmg` in [tauri.conf.json](../src-tauri/tauri.conf.json). The committed asset is a Retina multi-resolution TIFF so labels stay sharp; the light canvas keeps Finder’s “Beam” / “Applications” names readable. The background includes a short Gatekeeper tip that matches the FAQ (unsigned / not notarized). Release builds set `TAURI_BUNDLER_DMG_IGNORE_CI=true` on macOS so Tauri still applies that layout in GitHub Actions.

## Plugin distribution

Calculator and Quicklinks ship with the desktop app. Bump the manifest version in [beam-plugins](https://github.com/x21labs/beam-plugins) for each package update and verify the exported catalog and versioned `.beam-plugin` archive before merging. Changes under `plugins/` on the upstream `main` branch automatically trigger the [website workflow](website.md#plugin-pages). Check the website run for the final deployment result.

For an intentional same-version replacement, the catalog and website include both the Beam and plugin commit IDs in `?rev=` to bypass cached downloads. Existing installations only offer Update for newer versions. Use Install from File to replace an installed copy at the same version.

### Packaging downloadable plugins

The website build compiles the plugins and stages the catalog automatically. The website discovers packages from their manifests. Desktop builds run independently of catalog builds. For local testing, package each plugin's manifest.json and dist/index.js at the archive root with the .beam-plugin extension. For packages declaring a showcase, also include `showcase.json` and its referenced `previews/*.webp` images. The website staging script includes these automatically.
