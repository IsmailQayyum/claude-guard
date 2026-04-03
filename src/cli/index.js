import { program } from "commander";
import { initCommand } from "./init.js";
import { auditCommand } from "./audit.js";
import { testCommand } from "./test.js";
import { rulesCommand } from "./rules.js";
import { createRequire } from "module";
import { fileURLToPath } from "url";
import { dirname, join } from "path";

const __dirname = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const pkg = require(join(__dirname, "../../package.json"));

export function run() {
  program
    .name("claude-guard")
    .description("Hard guardrails for Claude Code — intercepts destructive commands before they run")
    .version(pkg.version);

  program
    .command("init")
    .description("Set up claude-guard in your project or globally")
    .option("-g, --global", "Install globally into ~/.claude/settings.json")
    .option("-p, --profile <name>", "Apply a safety profile (default, strict, dev)", "default")
    .action(initCommand);

  program
    .command("audit")
    .description("Show a log of commands claude-guard has blocked")
    .option("-n, --last <n>", "Show last N entries", "20")
    .option("--json", "Output as JSON")
    .action(auditCommand);

  program
    .command("test <command>")
    .description("Test whether a command would be blocked (dry run)")
    .action(testCommand);

  program
    .command("rules")
    .description("Manage claude-guard rules")
    .option("list", "List all active rules")
    .option("disable <name>", "Disable a rule by name")
    .option("enable <name>", "Re-enable a disabled rule")
    .action(rulesCommand);

  program.parse();
}
