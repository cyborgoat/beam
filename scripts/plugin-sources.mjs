import path from "node:path";

// The catalog checkout is an explicit input to website and staging builds.
export function pluginSources(beamRoot) {
  const source = process.env.BEAM_PLUGINS_DIR;
  if (!source) {
    throw new Error("Set BEAM_PLUGINS_DIR to the plugins/ directory of a beam-plugins checkout. To build installable bundles, run pnpm build in beam-plugins.");
  }
  return path.resolve(beamRoot, source);
}
