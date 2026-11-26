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

execFileSync(
  gitleaksBin,
  ["detect", "--source", process.cwd(), "--no-git", "--config", ".gitleaks.toml", "--redact"],
  { stdio: "inherit" }
);
