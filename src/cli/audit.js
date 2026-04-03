import fs from "fs";
import path from "path";
import os from "os";
import chalk from "chalk";

const AUDIT_LOG = path.join(os.homedir(), ".claude", "claude-guard", "audit.jsonl");

const SEVERITY_COLOR = {
  blocked: chalk.red,
  allowed: chalk.green,
};

export function auditCommand(options) {
  if (!fs.existsSync(AUDIT_LOG)) {
    console.log(chalk.dim("\n  No audit log found. claude-guard hasn't blocked anything yet.\n"));
    return;
  }

  const raw = fs.readFileSync(AUDIT_LOG, "utf8").trim();
  if (!raw) {
    console.log(chalk.dim("\n  Audit log is empty.\n"));
    return;
  }

  const lines = raw.split("\n").filter(Boolean);
  const entries = lines
    .map((line) => {
      try {
        return JSON.parse(line);
      } catch {
        return null;
      }
    })
    .filter(Boolean);

  const last = parseInt(options.last, 10) || 20;
  const shown = entries.slice(-last);

  if (options.json) {
    console.log(JSON.stringify(shown, null, 2));
    return;
  }

  console.log();
  console.log(
    chalk.bold(`  Last ${shown.length} blocked commands`) +
      chalk.dim(` (${entries.length} total)`)
  );
  console.log();

  for (const entry of shown) {
    const ts = new Date(entry.ts).toLocaleString();
    const color = SEVERITY_COLOR[entry.action] || chalk.white;

    console.log(
      "  " +
        chalk.dim(ts) +
        "  " +
        color(entry.action.toUpperCase().padEnd(7)) +
        "  " +
        chalk.bold(entry.rule || "unknown")
    );
    console.log(
      "  " +
        chalk.dim("command:") +
        " " +
        chalk.yellow(truncate(entry.command, 80))
    );
    if (entry.message) {
      console.log("  " + chalk.dim("reason:") + "  " + entry.message);
    }
    if (entry.cwd) {
      console.log("  " + chalk.dim("cwd:") + "     " + chalk.dim(entry.cwd));
    }
    console.log();
  }
}

function truncate(str, n) {
  return str.length > n ? str.slice(0, n - 3) + "..." : str;
}
