import path from "node:path";

// Resolve relative overrides from Beam even when pnpm runs a website script.
export function pluginSources(beamRoot) {
  return path.resolve(beamRoot, process.env.BEAM_PLUGINS_DIR || "../x21labs/beam-plugins/plugins");
}
