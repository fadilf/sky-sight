import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

// --dev: build "Sky Sight Dev" (com.anonymous.skysight.dev, see app.config.js), which installs
// next to the real app instead of over it. `--clean` makes prebuild regenerate android/ so a
// switch between variants never reuses the other variant's package name.
const dev = process.argv.includes("--dev");
const env = { ...process.env, ...(dev ? { APP_VARIANT: "dev" } : {}) };

function run(command, args, cwd = root) {
  const result = spawnSync(command, args, { cwd, stdio: "inherit", env });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

run(process.execPath, ["scripts/verify-brand-assets.mjs"]);
run(process.execPath, [
  "node_modules/expo/bin/cli",
  "prebuild",
  "--platform",
  "android",
  "--no-install",
  "--clean",
]);
if (process.platform === "win32") {
  run(
    "cmd.exe",
    ["/d", "/s", "/c", ".\\gradlew.bat", "assembleRelease", "--no-daemon", "--console=plain"],
    resolve(root, "android")
  );
} else {
  run(
    "./gradlew",
    ["assembleRelease", "--no-daemon", "--console=plain"],
    resolve(root, "android")
  );
}
