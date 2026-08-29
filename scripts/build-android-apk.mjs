import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function run(command, args, cwd = root) {
  const result = spawnSync(command, args, { cwd, stdio: "inherit" });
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
