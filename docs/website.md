# Beam website

The site at `beam.x21labs.com` is a Next.js App Router static export in `apps/website`. It uses shadcn/ui and the neutral x21labs palette. The download section looks up the latest public Beam release on GitHub. Each link remains usable through GitHub Releases when direct installer links are unavailable.

Platform detection only changes the download button’s label and icon. The installer choices are always available.

## Visual design

Use the shared off-white canvas, near-black text, and thin gray rules across the site. Keep the muted blue lighting inside the charcoal launcher frames. Align the header, hero, examples, and downloads to the same content width. The hero pairs one primary action with a mixed app, file, and folder search.

Capture the desktop frontend with sample paths and native icons. Use narrow captures on phones so result names stay legible. Give each example tab one distinct workflow and keep the gallery still until the visitor selects a tab or swipes.

## Local development

Run `pnpm install --frozen-lockfile`, then `pnpm --filter @x21labs/beam-site dev` from the repository root. `pnpm --filter @x21labs/beam-site build` exports the site to `apps/website/out`.

## Cloudflare setup

1. Create a separate Cloudflare Pages Direct Upload project named `beam`, with `main` as its production branch.
2. In the Pages project’s Custom domains settings, attach `beam.x21labs.com`. If Cloudflare prompts for a DNS record, add a CNAME from `beam` to `beam-9x9.pages.dev` in the `x21labs.com` zone, then select **Check DNS records** in Pages to start certificate validation.
3. Add `CLOUDFLARE_ACCOUNT_ID` and a Cloudflare API token with account-scoped Cloudflare Pages Edit access as `CLOUDFLARE_API_TOKEN` to the repository’s `website-production` GitHub environment.

## Publish a website version

Update `apps/website/package.json`, commit the site changes, and push a matching `site-v` tag. For the initial version, use `site-v0.1.0`.

```sh
git tag -a site-v0.1.0 -m "Beam website v0.1.0"
git push origin site-v0.1.0
```

The website workflow builds and deploys the tagged commit. Desktop installer releases continue to use `v` tags. To roll back the site, promote an earlier production deployment from Cloudflare Pages, then ship the correction with a new website tag.
