import fs from "node:fs";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";

const ROOT = process.cwd();
const GATE_SQL_PATH = path.join(ROOT, "scripts", "verify-security-gates.sql");

function findLocalSupabaseDbContainer() {
  const dockerBins = [
    "docker",
    "C:\\Users\\piyus\\AppData\\Local\\Programs\\DockerDesktop\\resources\\bin\\docker.exe",
    "C:\\Program Files\\Docker\\Docker\\resources\\bin\\docker.exe",
  ];
  let dockerCmd = "docker";
  for (const candidate of dockerBins) {
    if (candidate === "docker" || fs.existsSync(candidate)) {
      const probe = spawnSync(candidate, ["ps", "--format", "{{.Names}}"], {
        encoding: "utf8",
      });
      if (probe.status === 0) {
        dockerCmd = candidate;
        const lines = probe.stdout
          .split(/\r?\n/)
          .map((s) => s.trim())
          .filter(Boolean);
        const match = lines.find((name) => name.startsWith("supabase_db_"));
        if (match) return { dockerCmd, containerName: match };
      }
    }
  }
  return { dockerCmd, containerName: null };
}

export function runSql(sql) {
  const dbUrl = process.env.SUPABASE_DB_URL;
  const hasPsql = spawnSync("psql", ["--version"], { encoding: "utf8" }).status === 0;

  if (hasPsql && dbUrl) {
    return execFileSync("psql", [dbUrl, "-v", "ON_ERROR_STOP=1", "-q", "-t", "-A", "-c", sql], {
      encoding: "utf8",
    });
  }

  const { dockerCmd, containerName } = findLocalSupabaseDbContainer();
  if (!containerName) {
    throw new Error(
      "No local Supabase Postgres container found (supabase_db_*). Start Docker/Supabase with `npm run supabase:start` or set SUPABASE_DB_URL with psql."
    );
  }

  return execFileSync(
    dockerCmd,
    [
      "exec",
      "-i",
      containerName,
      "psql",
      "-U",
      "postgres",
      "-d",
      "postgres",
      "-v",
      "ON_ERROR_STOP=1",
      "-q",
      "-t",
      "-A",
    ],
    {
      input: sql,
      encoding: "utf8",
    }
  );
}

if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, "/")}` || process.argv[1]?.endsWith("run-security-gates.mjs")) {
  const gateSql = fs.readFileSync(GATE_SQL_PATH, "utf8");
  runSql(gateSql);
  console.log("PASS: All database RLS, private bucket, policy, and SECURITY DEFINER gates passed.");
}
