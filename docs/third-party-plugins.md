# Plugin distribution and trust

For installation steps, see [Plugins and commands](plugins.md). For the worker runtime and permission checks, see [Hot-swappable plugins](architecture.md#hot-swappable-plugins).

## Where packages come from

The default registry is `https://beam.x21labs.com/plugins/catalog.json`. Its package URLs follow `https://beam.x21labs.com/plugins/<id>/v<version>/<id>.beam-plugin`.

A link such as `beam://plugin/install?id=<id>` resolves the plugin ID through the registry selected in **Settings → Plugins → Registry → Registry settings**. Changing that selection also changes the source for browsing and updates. Clear the URL to restore the default.

## What Beam checks

Release builds require HTTPS and same-origin registry assets. Beam checks the package ID, version and permissions against the catalog. The default registry requires a SHA-256 digest. For custom registries, Beam verifies the digest when supplied. A digest checks the download against the catalog. Beam does not verify a publisher signature, so use a registry you trust.

Registry updates require a newer semantic version. **Install from File…** also accepts same-version builds. A replacement with the same plugin ID can reuse saved data across sources. To start fresh, uninstall the old copy and choose to delete its data first. Beam keeps the [workspace folder](plugins.md#workspace-folders) across compatible updates and reinstalls. Only install local packages you trust. Rebuilt packages and switches between local packages and the official registry inherit matching folder access automatically. A source change involving a custom registry requires confirmation. Changes to file types or write access require a new folder grant.

For catalog format, preview assets and local testing, see [Publishing previews and configuring a registry](plugin-developer-guide.md#publishing-previews-and-configuring-a-registry).
