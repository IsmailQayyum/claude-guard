import chalk from "chalk";
import ora from "ora";
import { input, confirm, select } from "@inquirer/prompts";
import path from "path";
import os from "os";
import {
  installHook,
  getSettingsPath,
  writeConfig,
  getConfigPath,
} from "../installer/index.js";

const PROFILES = {
  default: {
    description: "Recommended — blocks all critical and high severity rules",
    disabled_rules: [],
  },
  strict: {
    description: "Strictest — blocks medium severity rules too (git branch -D, etc.)",
    disabled_rules: [],
    strict: true,
  },
  dev: {
    description: "Relaxed — blocks only critical rules (terraform destroy, DB wipes)",
    disabled_rules: [
      "git-reset-hard",
      "git-clean-force",
      "git-checkout-discard",
      "git-branch-delete-force",
      "git-stash-drop",
      "git-stash-clear",
      "docker-system-prune-all",
      "helm-uninstall",
      "helm-delete",
    ],
  },
};

export async function initCommand(options) {
  console.log();
  console.log(chalk.bold("  claude-guard setup"));
  console.log(chalk.dim("  Hard guardrails for Claude Code\n"));

  // Scope: global or project
  let isGlobal = options.global;
  if (!options.global) {
    isGlobal = await select({
      message: "Where should claude-guard be installed?",
      choices: [
        {
          name: `Project only  ${chalk.dim("(.claude/settings.json in current directory)")}`,
          value: false,
        },
        {
          name: `Global        ${chalk.dim("(~/.claude/settings.json — applies to all projects)")}`,
          value: true,
        },
      ],
    });
  }

  // Profile selection
  const profileName = await select({
    message: "Which safety profile?",
    choices: Object.entries(PROFILES).map(([name, p]) => ({
      name: `${name.padEnd(10)} ${chalk.dim(p.description)}`,
      value: name,
    })),
    default: options.profile || "default",
  });

  const profile = PROFILES[profileName];

  // Confirm
  const settingsPath = getSettingsPath(isGlobal);
  console.log();
  console.log(
    chalk.dim(`  Will write to: ${settingsPath}`)
  );
  console.log();

  const confirmed = await confirm({
    message: "Proceed with installation?",
    default: true,
  });

  if (!confirmed) {
    console.log(chalk.yellow("\n  Cancelled."));
    return;
  }

  // Install hook
  const spinner = ora("Installing hook...").start();
  try {
    const result = installHook(settingsPath);

    if (!result.installed && result.reason === "already_installed") {
      spinner.warn(chalk.yellow("Hook already installed in " + settingsPath));
    } else {
      spinner.succeed("Hook installed into " + chalk.bold(settingsPath));
    }
  } catch (err) {
    spinner.fail(chalk.red("Failed to install hook: " + err.message));
    process.exit(1);
  }

  // Write config
  const configSpinner = ora("Writing config...").start();
  try {
    const configPath = getConfigPath(isGlobal);
    writeConfig(configPath, {
      profile: profileName,
      disabled_rules: profile.disabled_rules,
      allowlist: [],
    });
    configSpinner.succeed("Config written to " + chalk.bold(getConfigPath(isGlobal)));
  } catch (err) {
    configSpinner.fail(chalk.red("Failed to write config: " + err.message));
    process.exit(1);
  }

  // Summary
  console.log();
  console.log(chalk.green("  ✓ claude-guard is active"));
  console.log();
  console.log("  " + chalk.bold("What's protected:"));
  console.log("  " + chalk.dim("• terraform destroy / pulumi destroy / tofu destroy"));
  console.log("  " + chalk.dim("• drizzle-kit push --force, prisma db push --accept-data-loss"));
  console.log("  " + chalk.dim("• git push --force, git reset --hard"));
  console.log("  " + chalk.dim("• aws s3 rm --recursive, kubectl delete"));
  console.log("  " + chalk.dim("• docker volume prune, helm uninstall"));
  console.log("  " + chalk.dim("• ...and more (run: claude-guard rules list)"));
  console.log();
  console.log("  " + chalk.bold("Useful commands:"));
  console.log("  " + chalk.cyan("claude-guard audit") + chalk.dim("          — see blocked command history"));
  console.log("  " + chalk.cyan('claude-guard test "terraform destroy"') + chalk.dim(" — test any command"));
  console.log("  " + chalk.cyan("claude-guard rules list") + chalk.dim("      — see all active rules"));
  console.log();
}
