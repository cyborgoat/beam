import type { PluginFieldSpec, PluginManifest } from "./schema.js";

// A manifest on disk may omit defaults that the desktop fills during loading.
type PackageManifest = Omit<PluginManifest, "preferences"> & {
  preferences?: (Omit<PluginFieldSpec, "default"> & { default?: string })[];
};

/** Validate a parsed manifest, throwing a field-specific error on failure. */
export function validateManifest(input: unknown, folder: string): PackageManifest;
/** Return the relative paths that an installable bundle may contain. */
export function packageFiles(manifest: PackageManifest, showcase?: unknown): string[];
