import { execFileSync } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import { mkdirSync, writeFileSync, unlinkSync, existsSync } from "node:fs";

const windows = process.platform === "win32";
if (!windows && process.platform !== "darwin") throw Error("Beam Reader supports Windows and macOS.");
const dir = join(homedir(), ".beam-reader");
const name = "com.x21labs.beam_reader";
const binary = join(dir, windows ? "relay.exe" : "relay");
const file = join(dir, "host.json");
const uninstall = process.argv.includes("--uninstall");
const host = JSON.stringify({
  name, description: "Beam Reader", type: "stdio", path: binary,
  allowed_origins: ["chrome-extension://nmnebplgicceoeaccamniohofindkjmd/"],
});
if (!uninstall) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  execFileSync("rustc", ["--edition", "2021", "-O", join(import.meta.dirname, "relay.rs"), "-o", binary]);
  writeFileSync(file, host);
}
for (const browser of ["Google/Chrome", "Microsoft/Edge"]) {
  if (windows) {
    const key = ["HKCU", "Software", ...browser.split("/"), "NativeMessagingHosts", name].join("\\");
    execFileSync("reg.exe", uninstall ? ["delete", key, "/f"] : ["add", key, "/ve", "/t", "REG_SZ", "/d", file, "/f"]);
  } else {
    const path = join(homedir(), "Library/Application Support", browser === "Microsoft/Edge" ? "Microsoft Edge" : browser, "NativeMessagingHosts");
    const target = join(path, name + ".json");
    if (!uninstall) {
      mkdirSync(path, { recursive: true });
      writeFileSync(target, host);
    } else if (existsSync(target)) unlinkSync(target);
  }
}
if (uninstall) {
  for (const path of [file, binary, join(dir, "session")]) if (existsSync(path)) unlinkSync(path);
}
console.log(uninstall ? "Beam Reader disconnected. Remove the extension from your browser." : "Restart Beam or refresh Settings → Beam AI → Web Pages. Load this folder unpacked in Chrome or Edge.");
