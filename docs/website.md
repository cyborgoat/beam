# Beam website

The site at `beam.x21labs.com` is a Next.js App Router static export in `apps/website`. It uses Radix Tabs and the neutral x21labs palette. During deployment, `apps/website/scripts/stage-release-assets.mjs` mirrors the latest published GitHub Release installers into `apps/website/out/downloads/<tag>/` along with `/downloads/latest.json` and `/downloads/latest/<platform>` redirects so visitors download directly from Cloudflare Pages' global CDN (falling back to GitHub Releases in local dev or if the CDN manifest is unavailable).

Platform detection updates the hero download button’s label, icon, and direct installer link; the navbar download button stays compact with just the detected OS icon and `Download`. The site displays the latest release version in both the hero and Download section, and all installer choices remain available.

## Visual design

Use the shared off-white canvas, near-black text, and thin gray rules across the site. Keep the muted blue lighting inside the charcoal launcher frames. Align the header (with `Features`, `Shortcuts`, and `FAQ` anchor links on `>= 640px`), hero, examples, 6-card highlights, interactive keyboard shortcuts (`ShortcutsSection` with macOS/Windows toggle), 3-column searchable Settings overview (`SettingsOverview`), downloads, and first-run install FAQ (`FaqSection` covering macOS Gatekeeper and Windows SmartScreen) to the same content width. The hero pairs one primary action with a 60fps live-typing showcase video (`HeroShowcase`, with play/pause control and reduced-motion poster fallback).

Keep the example screenshots visually synced with the hero demo video (unified charcoal shell, `All`/`Apps`/`Files`/`Images` scopes, grouped results with pinned Search Web, searchable Actions panel with Open in Terminal, compact searchable Settings window, muted scattered-beam glyph, and Geist typography) and keep website icons synced with `src-tauri/icons/icon.png`. Use narrow captures on phones so result names stay legible. Give each example tab one distinct workflow (`Apps`, `Files`, `Actions`, `Settings`) and auto-scroll smoothly between tabs while pausing on hover, focus, or reduced motion.

## Local development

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
