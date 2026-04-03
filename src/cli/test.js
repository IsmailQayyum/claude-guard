import { execFileSync } from "child_process";
import path from "path";
import { fileURLToPath } from "url";
import { dirname } from "path";
import chalk from "chalk";

const __dirname = dirname(fileURLToPath(import.meta.url));
const HOOK_SCRIPT = path.resolve(__dirname, "../../hooks/pre-tool-use.py");

export function testCommand(command) {
  console.log();
  console.log(chalk.dim(`  Testing: ${chalk.bold(command)}`));
  console.log();

  const input = JSON.stringify({
    tool_name: "Bash",
    tool_input: { command },
  });

  try {
    const result = execFileSync("python3", [HOOK_SCRIPT], {
      input,
      encoding: "utf8",
      stdio: ["pipe", "pipe", "pipe"],
    });

    console.log(chalk.green("  ✓ ALLOWED") + chalk.dim(" — this command would pass through"));
    console.log();
  } catch (err) {
    if (err.status === 2) {
      console.log(chalk.red("  ✗ BLOCKED") + " — claude-guard would stop this command");
      console.log();
      if (err.stderr) {
        const lines = err.stderr.trim().split("\n");
        for (const line of lines) {
          console.log("  " + chalk.dim(line));
        }
      }
      console.log();
    } else {
      console.log(
        chalk.yellow("  ? ERROR") +
          " — hook exited with code " +
          err.status
      );
      if (err.stderr) console.log(chalk.dim(err.stderr));
      console.log();
    }
  }
}
