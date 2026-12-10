# Releases

The [desktop workflow](../.github/workflows/desktop.yml) builds installers for pull requests, pushes to `main`, and manual runs. Those installers are available as artifacts on the corresponding Actions run. A pushed version tag publishes the same installers to [GitHub Releases](https://github.com/x21labs/beam/releases).

| Platform | Download |
| --- | --- |
| macOS with Apple silicon | `Beam-<version>-macos-arm64.dmg` |
| macOS with Intel | `Beam-<version>-macos-x64.dmg` |
| Windows x64 | `Beam-<version>-windows-x64.exe` |

## Publish a version

Set the version in [Tauri's configuration](../src-tauri/tauri.conf.json), commit it with the release changes, and push a tag that matches it. For version `0.1.0`, the tag is `v0.1.0`.

```sh
git tag -a v0.1.0 -m "Beam v0.1.0"
git push origin v0.1.0
```

The workflow publishes after all three installers build and upload successfully. It can resume a draft if an upload is interrupted. A rerun verifies the assets on an already-published release without replacing them.

macOS builds are signed ad hoc and are not notarized. Windows installers are unsigned. The operating system may warn about or block these installers depending on its security settings. [macOS signing](https://v2.tauri.app/distribute/sign/macos/) · [Windows signing](https://v2.tauri.app/distribute/sign/windows/)
