import fs from "fs";
import path from "path";
import os from "os";
import { fileURLToPath } from "url";
import { dirname } from "path";

const __dirname = dirname(fileURLToPath(import.meta.url));

/**
 * Returns the path to the installed pre-tool-use.py hook.
 */
export function getHookScriptPath() {
  return path.resolve(__dirname, "../../hooks/pre-tool-use.py");
}

/**
 * Returns the target settings.json path for global or project installs.
 */
export function getSettingsPath(global = false) {
  if (global) {
    return path.join(os.homedir(), ".claude", "settings.json");
  }
  return path.join(process.cwd(), ".claude", "settings.json");
}

/**
 * Reads and parses a settings.json, returning an empty object if missing.
 */
function readSettings(settingsPath) {
  if (!fs.existsSync(settingsPath)) return {};
  try {
    return JSON.parse(fs.readFileSync(settingsPath, "utf8"));
  } catch {
    return {};
  }
}

/**
 * Writes settings.json, creating parent directories as needed.
 */
function writeSettings(settingsPath, data) {
  fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
  fs.writeFileSync(settingsPath, JSON.stringify(data, null, 2) + "\n");
}

/**
 * Installs the claude-guard PreToolUse hook into a settings.json.
 * Idempotent — safe to call multiple times.
 */
export function installHook(settingsPath) {
  const hookScript = getHookScriptPath();

  if (!fs.existsSync(hookScript)) {
    throw new Error(`Hook script not found at: ${hookScript}`);
  }

  const settings = readSettings(settingsPath);

  // Ensure hooks structure exists
  if (!settings.hooks) settings.hooks = {};
  if (!settings.hooks.PreToolUse) settings.hooks.PreToolUse = [];

  // Check if already installed
  const alreadyInstalled = settings.hooks.PreToolUse.some(
    (h) =>
      (typeof h === "string" && h.includes("claude-guard")) ||
      (typeof h === "object" && JSON.stringify(h).includes("claude-guard"))
  );

  if (alreadyInstalled) {
    return { installed: false, reason: "already_installed", settingsPath };
  }

  // Add the hook entry
  settings.hooks.PreToolUse.push({
    matcher: "Bash",
    hooks: [
      {
        type: "command",
        command: `python3 "${hookScript}"`,
      },
    ],
  });

  writeSettings(settingsPath, settings);
  return { installed: true, settingsPath };
}

/**
 * Removes the claude-guard hook from a settings.json.
 */
export function uninstallHook(settingsPath) {
  if (!fs.existsSync(settingsPath)) return { removed: false };

  const settings = readSettings(settingsPath);

  if (!settings.hooks?.PreToolUse) return { removed: false };

  const before = settings.hooks.PreToolUse.length;
  settings.hooks.PreToolUse = settings.hooks.PreToolUse.filter(
    (h) =>
      !(typeof h === "string" && h.includes("claude-guard")) &&
      !(typeof h === "object" && JSON.stringify(h).includes("claude-guard"))
  );

  const removed = settings.hooks.PreToolUse.length < before;
  if (removed) writeSettings(settingsPath, settings);

  return { removed };
}

/**
 * Writes or updates the claude-guard config file.
 */
export function writeConfig(configPath, config) {
  fs.mkdirSync(path.dirname(configPath), { recursive: true });
  fs.writeFileSync(configPath, JSON.stringify(config, null, 2) + "\n");
}

/**
 * Returns the config path for global or project installs.
 */
export function getConfigPath(global = false) {
  if (global) {
    return path.join(os.homedir(), ".claude", "claude-guard.json");
  }
  return path.join(process.cwd(), ".claude", "claude-guard.json");
}
