import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const candidates = [
  "gitleaks",
  path.join(
    process.env.LOCALAPPDATA ?? "",
    "Microsoft",
    "WinGet",
    "Packages",
    "Gitleaks.Gitleaks_Microsoft.Winget.Source_8wekyb3d8bbwe",
    "gitleaks.exe"
  ),
];

let gitleaksBin = null;
for (const c of candidates) {
  if (c === "gitleaks") {
    if (spawnSync("gitleaks", ["version"], { encoding: "utf8" }).status === 0) {
      gitleaksBin = c;
      break;
    }
  } else if (fs.existsSync(c)) {
    gitleaksBin = c;
    break;
  }
}

if (!gitleaksBin) {
  console.error("FAIL: gitleaks binary not found on PATH or standard WinGet path.");
  process.exit(1);
}

// 1. Ensure no secret/env files are tracked or staged in git (ignoring .env.example template).
const trackedRaw = execFileSync("git", ["ls-files", "-z"], { encoding: "utf8" });
const trackedFiles = trackedRaw.split("\0").filter(Boolean);
const forbiddenTracked = trackedFiles.filter((filePath) => {
  const base = path.basename(filePath);
  if (base === ".env.example") return false;
  return (
    base === ".env" ||
    base.startsWith(".env.") ||
    /\.(pem|key|p8|p12|jks|keystore)$/i.test(base)
  );
});

if (forbiddenTracked.length > 0) {
  console.error("FAIL: Forbidden secret or env file(s) tracked in git:", forbiddenTracked.join(", "));
  process.exit(1);
}

// 2. Scan git commit history & staged changes (respects .gitignore automatically).
execFileSync(
  gitleaksBin,
  ["git", "--config", ".gitleaks.toml", "--redact", process.cwd()],
  { stdio: "inherit" }
);

execFileSync(
  gitleaksBin,
  ["git", "--staged", "--config", ".gitleaks.toml", "--redact", "--no-banner", process.cwd()],
  { stdio: "inherit" }
);

// 3. Scan modified and untracked non-ignored working-tree files (skips gitignored .env.local).
const dirtyRaw = execFileSync(
  "git",
  ["ls-files", "--modified", "--others", "--exclude-standard", "-z"],
  { encoding: "utf8" }
);
const dirtyFiles = dirtyRaw.split("\0").filter((p) => p && fs.existsSync(p));
for (const filePath of dirtyFiles) {
  execFileSync(
    gitleaksBin,
    ["dir", "--config", ".gitleaks.toml", "--redact", "--no-banner", path.resolve(filePath)],
    { stdio: "inherit" }
  );
}
