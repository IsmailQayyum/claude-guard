import fs from "fs";
import path from "path";
import os from "os";
import { fileURLToPath } from "url";
import { dirname } from "path";
import chalk from "chalk";

const __dirname = dirname(fileURLToPath(import.meta.url));
const RULES_DIR = path.resolve(__dirname, "../../rules");

const SEVERITY_COLOR = {
  critical: chalk.red,
  high: chalk.yellow,
  medium: chalk.blue,
  low: chalk.dim,
};

function loadAllRules() {
  const rules = [];
  for (const file of fs.readdirSync(RULES_DIR).filter((f) => f.endsWith(".json"))) {
    const data = JSON.parse(fs.readFileSync(path.join(RULES_DIR, file), "utf8"));
    const fileRules = data.rules || (Array.isArray(data) ? data : [data]);
    for (const rule of fileRules) {
      rules.push({ ...rule, _file: file });
    }
  }
  return rules;
}

function loadConfig() {
  for (const configPath of [
    path.join(process.cwd(), ".claude", "claude-guard.json"),
    path.join(os.homedir(), ".claude", "claude-guard.json"),
  ]) {
    if (fs.existsSync(configPath)) {
      return { path: configPath, data: JSON.parse(fs.readFileSync(configPath, "utf8")) };
    }
  }
  return { path: null, data: { disabled_rules: [] } };
}

function saveConfig(configPath, data) {
  fs.writeFileSync(configPath, JSON.stringify(data, null, 2) + "\n");
}

export function rulesCommand(options, cmd) {
  const args = cmd.args || [];
  const subcommand = args[0];

  if (!subcommand || subcommand === "list") {
    listRules();
  } else if (subcommand === "disable") {
    const ruleName = args[1];
    if (!ruleName) {
      console.log(chalk.red("  Usage: claude-guard rules disable <rule-name>"));
      return;
    }
    toggleRule(ruleName, false);
  } else if (subcommand === "enable") {
    const ruleName = args[1];
    if (!ruleName) {
      console.log(chalk.red("  Usage: claude-guard rules enable <rule-name>"));
      return;
    }
    toggleRule(ruleName, true);
  } else {
    console.log(chalk.red(`  Unknown subcommand: ${subcommand}`));
    console.log(chalk.dim("  Use: list | disable <name> | enable <name>"));
  }
}

function listRules() {
  const rules = loadAllRules();
  const { data: config } = loadConfig();
  const disabled = new Set(config.disabled_rules || []);

  const byCategory = {};
  for (const rule of rules) {
    const cat = rule.category || "other";
    if (!byCategory[cat]) byCategory[cat] = [];
    byCategory[cat].push(rule);
  }

  console.log();
  console.log(chalk.bold("  claude-guard rules") + chalk.dim(` (${rules.length} total)\n`));

  for (const [category, catRules] of Object.entries(byCategory)) {
    console.log("  " + chalk.bold(category.toUpperCase()));

    for (const rule of catRules) {
      const isDisabled = disabled.has(rule.name);
      const severityColor = SEVERITY_COLOR[rule.severity] || chalk.white;
      const status = isDisabled
        ? chalk.dim("[disabled]")
        : chalk.green("[active]  ");

      const name = isDisabled
        ? chalk.dim(rule.name.padEnd(35))
        : rule.name.padEnd(35);

      console.log(
        "    " +
          status +
          "  " +
          severityColor(rule.severity.padEnd(8)) +
          "  " +
          name +
          chalk.dim(rule.binaries?.join(", ") || "")
      );
    }
    console.log();
  }

  console.log(chalk.dim("  Disable a rule: claude-guard rules disable <name>"));
  console.log(chalk.dim("  Enable a rule:  claude-guard rules enable <name>"));
  console.log();
}

function toggleRule(ruleName, enable) {
  const rules = loadAllRules();
  const ruleExists = rules.some((r) => r.name === ruleName);

  if (!ruleExists) {
    console.log(chalk.red(`\n  Rule not found: ${ruleName}`));
    console.log(chalk.dim("  Run: claude-guard rules list\n"));
    return;
  }

  const { path: configPath, data: config } = loadConfig();

  if (!configPath) {
    console.log(chalk.red("\n  No claude-guard config found. Run: claude-guard init\n"));
    return;
  }

  const disabled = new Set(config.disabled_rules || []);

  if (enable) {
    disabled.delete(ruleName);
    console.log(chalk.green(`\n  ✓ Rule enabled: ${ruleName}\n`));
  } else {
    disabled.add(ruleName);
    console.log(chalk.yellow(`\n  ✓ Rule disabled: ${ruleName}\n`));
  }

  config.disabled_rules = Array.from(disabled);
  saveConfig(configPath, config);
}
