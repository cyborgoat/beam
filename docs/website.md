# Beam website

The site at `beam.x21labs.com` is a Next.js App Router static export in `apps/website`. It uses Radix Tabs and the neutral x21labs palette. During deployment, `apps/website/scripts/stage-release-assets.mjs` mirrors the latest published GitHub Release installers into `apps/website/out/downloads/<tag>/` along with `/downloads/latest.json` and `/downloads/latest/<platform>` redirects so visitors download directly from Cloudflare Pages' global CDN (falling back to GitHub Releases in local dev or if the CDN manifest is unavailable). The same deploy runs `apps/website/scripts/stage-plugin-assets.mjs` to publish `/plugins/catalog.json` and versioned `/plugins/<id>/<version>/<id>.beam-plugin` packages, with detail pages under `/plugins` and Install CTAs that open `beam://plugin/install?id=<id>`.

Platform detection updates the hero download button’s label, icon, and direct installer link; the navbar download button stays compact with just the detected OS icon and `Download`. The site displays the latest release version in both the hero and Download section, and all installer choices remain available.

## Visual design

Use the shared off-white canvas, near-black text, and thin gray rules across the site. Keep the muted blue lighting inside the charcoal launcher frames. Align the header (with `Features`, `Plugins`, `Shortcuts`, and `FAQ` links on `>= 640px`), hero, examples, 6-card highlights, interactive keyboard shortcuts (`ShortcutsSection` with macOS/Windows toggle), responsive searchable Settings overview (`SettingsOverview`), downloads, and first-run install FAQ (`FaqSection` covering macOS Gatekeeper and Windows SmartScreen) to the same content width. The hero pairs one primary action with a 60fps live-typing showcase video (`HeroShowcase`, with play/pause control and reduced-motion poster fallback).

Keep the example screenshots visually synced with the hero demo video (unified charcoal shell, `All`/`Apps`/`Files`/`Images` scopes, grouped results with pinned Search Web, searchable Actions panel with Open in Terminal, compact searchable Settings window, muted scattered-beam glyph, and Geist typography) and keep website icons synced with `src-tauri/icons/icon.png`. Use narrow captures on phones so result names stay legible. Give each example tab one distinct workflow (`Apps`, `Files`, `Actions`, `Settings`) and auto-scroll smoothly between tabs while pausing on hover, focus, or reduced motion.

## Local development

In a trusted `beam-plugins` checkout run `pnpm install --frozen-lockfile` and `pnpm build`. In Beam, set `BEAM_PLUGINS_DIR` to the directory containing the catalog package folders, for example `export BEAM_PLUGINS_DIR=/path/to/beam-plugins/plugins`. Relative paths resolve from the Beam repository root. CI sets this variable automatically. [Building and installing a plugin](plugin-developer-guide.md#local-development) requires only the plugin checkout and an installed copy of Beam.

For plugin installation, run `pnpm tauri dev` alongside `pnpm --filter @x21labs/beam-site dev`. Select a package in the [local plugin catalog](http://localhost:3000/plugins) and choose **Install in Beam**. At startup, the website validates the archives and stages the local catalog, previews and downloads. Rebuild the changed plugin in its checkout and restart the website to pick up edits. To browse the local catalog in development, set the registry URL to `http://localhost:3000/plugins/catalog.json`. Clearing the field restores the public x21labs catalog. The generated `apps/website/public/plugins/` directory is reserved for these files.

Run `pnpm install --frozen-lockfile`, then `pnpm --filter @x21labs/beam-site dev` from the repository root. `pnpm --filter @x21labs/beam-site build` exports the site to `apps/website/out`.

## Cloudflare setup

1. Create a separate Cloudflare Pages Direct Upload project named `beam`, with `main` as its production branch.
2. In the Pages project’s Custom domains settings, attach `beam.x21labs.com`. If Cloudflare prompts for a DNS record, add a CNAME from `beam` to `beam-9x9.pages.dev` in the `x21labs.com` zone, then select **Check DNS records** in Pages to start certificate validation.
3. Add `CLOUDFLARE_ACCOUNT_ID` and a Cloudflare API token with account-scoped Cloudflare Pages Edit access as `CLOUDFLARE_API_TOKEN` to the repository’s `website-production` GitHub environment.

## Publish the website

Pushing or merging a PR into `main` on `x21labs/beam` automatically builds, stages the latest release installers, and deploys the website to Cloudflare Pages via [.github/workflows/website.yml](../.github/workflows/website.yml) (workflow jobs are guarded to `x21labs/beam` so forks do not run deployments). Completing the `Build and release Beam` desktop workflow also triggers a website redeploy automatically so new releases are mirrored to the CDN right away. Versioned `site-v*` tags and manual `workflow_dispatch` runs are also supported.

```sh
git tag -a site-v0.2.0 -m "Beam website v0.2.0"
git push upstream site-v0.2.0
```

The website workflow builds and deploys the tagged commit. Desktop installer releases continue to use `v` tags. To roll back the site, promote an earlier production deployment from Cloudflare Pages, then ship the correction with a new website tag.

## Plugin pages

Pushes to `main` that change `plugins/**`, the build scripts, dependencies, lockfile or workspace configuration in [x21labs/beam-plugins](https://github.com/x21labs/beam-plugins) trigger [Publish Beam plugins](https://github.com/x21labs/beam-plugins/actions/workflows/publish-plugins.yml). After the plugin checks pass, this requests a run of [Deploy Beam website](https://github.com/x21labs/beam/actions/workflows/website.yml) on Beam’s `main` branch. A separate job checks out the latest upstream plugin `main`, runs a frozen install, tests and builds the packages without deployment credentials. The deployment job receives only the archive artifact and checkout SHA. The existing production concurrency group serializes deployments.

Store `BEAM_WEBSITE_DISPATCH_TOKEN` in the plugin repository as an Actions secret. Use a fine-grained token owned by `x21labs` limited to `x21labs/beam` with **Actions → Read and write**. Cloudflare credentials stay in the Beam deployment workflow. If the request fails, check the secret and retry **Publish Beam plugins** on `main`. If the website build fails, inspect the Beam workflow logs. Validation, packaging, and installer staging must succeed before Cloudflare receives the export.

Plugin detail pages share their screenshot gallery with desktop Settings. The website build copies the preview images referenced by each plugin’s showcase into the exported site under `/plugin-previews/`.

The homepage highlights downloadable plugins and the Plugins directory lists every package in the generated registry. Both pages tell visitors that more plugins are coming.

The site derives every page from the same generated catalog. Production checks versions against the live catalog before deploying. A network failure or invalid archive stops publication. Compare the catalog’s `revision` to the plugin commit and each `sha256` with the downloaded file. The versioned archive and legacy `plugin.zip` are byte-identical.
