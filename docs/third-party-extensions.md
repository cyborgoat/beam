# Memo: Third-party extensions

Status: Deferred. This memo records the direction for future work.

## Current support

Calculator and Quicklinks are built-in Rust modules registered by Beam. Each has a dedicated Settings page, and users can create their own Quicklinks. Adding another module today requires changing Beam’s source and rebuilding the app. Third-party package installation and a public developer API are future capabilities. [Built-in extension architecture](architecture.md#built-in-extensions)

## Future direction

- Define a versioned package with a stable extension ID, Beam compatibility, commands, and settings metadata. Start with declarative commands for actions such as opening URLs and accepting typed arguments.
- Add **Install from File** so developers can test and share packages. Beam would validate each package, register its commands at runtime, show its configuration under **Settings → Extensions**, and let users disable, update, or uninstall it.
- Publish a developer guide with a working example that covers writing a manifest, installing locally, testing commands and settings, and packaging an extension for distribution. Consider a public catalog once local installation works.
- If extensions later need to execute code, define an isolated runtime and a permissioned host API. Beam should manage account credentials and initiate connected-service requests after explicit command activation.
