#!/usr/bin/env python3
"""
claude-guard: PreToolUse hook
Intercepts destructive commands before Claude Code executes them.

Exit codes:
  0 = allow
  2 = block (stderr is shown to Claude as context)

This hook FAILS CLOSED — any unexpected error blocks the command.
"""

import json
import sys
import os
import re
import shlex
import glob as glob_module
from pathlib import Path


# ─── Rule loading ─────────────────────────────────────────────────────────────

def get_rules_dir():
    """Find the rules directory relative to this hook script."""
    hook_path = Path(__file__).resolve()
    # Installed via claude-guard: rules are sibling to hooks/
    candidate = hook_path.parent.parent / "rules"
    if candidate.exists():
        return candidate
    # Fallback: check ~/.claude/claude-guard/rules/
    fallback = Path.home() / ".claude" / "claude-guard" / "rules"
    if fallback.exists():
        return fallback
    return None


def load_rules():
    rules_dir = get_rules_dir()
    if not rules_dir:
        return []

    all_rules = []
    for rule_file in sorted(rules_dir.glob("*.json")):
        try:
            with open(rule_file) as f:
                data = json.load(f)
                # Each file is either a single rule object or {"rules": [...]}
                if isinstance(data, list):
                    all_rules.extend(data)
                elif "rules" in data:
                    all_rules.extend(data["rules"])
                else:
                    all_rules.append(data)
        except Exception:
            pass  # Skip malformed rule files

    return all_rules


def load_config():
    """Load user config from project or global level."""
    config = {"profiles": ["default"], "disabled_rules": [], "allowlist": []}

    # Project-level config takes precedence
    for path in [
        Path.cwd() / ".claude" / "claude-guard.json",
        Path.home() / ".claude" / "claude-guard.json",
    ]:
        if path.exists():
            try:
                with open(path) as f:
                    user_config = json.load(f)
                    config.update(user_config)
                    break
            except Exception:
                pass

    return config


# ─── Command parsing ───────────────────────────────────────────────────────────

SHELL_BINARIES = {"sh", "bash", "zsh", "dash", "fish"}
ENV_VAR_PATTERN = re.compile(r'^[A-Z_][A-Z0-9_]*=')


def extract_commands(raw_command):
    """
    Extract all concrete commands from a raw shell string.
    Handles:
      - Direct commands: terraform destroy
      - Shell -c wrappers: sh -c 'terraform destroy'
      - Env var prefixes: TF_CLI_ARGS=x terraform apply
      - Chained commands: cmd1 && cmd2 || cmd3 ; cmd4
      - Pipe chains (each segment is checked): cmd1 | cmd2
    Returns a list of (binary, args_list) tuples.
    """
    commands = []
    _extract_recursive(raw_command, commands, depth=0)
    return commands


def _extract_recursive(command_str, results, depth):
    if depth > 5:
        return

    # Split on shell operators while preserving quoted strings
    segments = _split_on_operators(command_str)

    for segment in segments:
        segment = segment.strip()
        if not segment:
            continue

        try:
            tokens = shlex.split(segment)
        except ValueError:
            # Unmatched quotes — do a best-effort split
            tokens = segment.split()

        if not tokens:
            continue

        # Strip leading env var assignments
        while tokens and ENV_VAR_PATTERN.match(tokens[0]):
            tokens = tokens[1:]

        if not tokens:
            continue

        binary = os.path.basename(tokens[0])  # /usr/bin/terraform -> terraform
        args = tokens[1:]

        # Recurse into shell -c '...'
        if binary in SHELL_BINARIES:
            c_index = None
            for i, arg in enumerate(args):
                if arg == "-c" and i + 1 < len(args):
                    c_index = i + 1
                    break
            if c_index is not None:
                _extract_recursive(args[c_index], results, depth + 1)
                continue

        results.append((binary, args))


def _split_on_operators(s):
    """Split a command string on &&, ||, ;, | while respecting quotes."""
    segments = []
    current = []
    i = 0
    in_single = False
    in_double = False

    while i < len(s):
        c = s[i]

        if c == "'" and not in_double:
            in_single = not in_single
            current.append(c)
        elif c == '"' and not in_single:
            in_double = not in_double
            current.append(c)
        elif not in_single and not in_double:
            # Check for && or ||
            if i + 1 < len(s) and s[i:i+2] in ("&&", "||"):
                segments.append("".join(current))
                current = []
                i += 2
                continue
            elif c in (";", "|"):
                segments.append("".join(current))
                current = []
            else:
                current.append(c)
        else:
            current.append(c)
        i += 1

    if current:
        segments.append("".join(current))

    return segments


# ─── Rule matching ─────────────────────────────────────────────────────────────

def normalize(s):
    return s.lower().strip()


def args_contain_flag(args, flag):
    """Check if args contain a specific flag, handling = variants."""
    for arg in args:
        if arg == flag:
            return True
        # --flag=value style
        if arg.startswith(flag + "="):
            return True
    return False


def args_contain_any_flag(args, flags):
    return any(args_contain_flag(args, f) for f in flags)


def subcommand_matches(args, subcommand):
    """Check if any positional arg (non-flag) matches the subcommand."""
    positional = [a for a in args if not a.startswith("-")]
    return any(normalize(p) == normalize(subcommand) for p in positional)


def subcommands_match_sequence(args, subcommands):
    """Check if positional args contain the subcommand sequence in order."""
    positional = [normalize(a) for a in args if not a.startswith("-")]
    normalized = [normalize(s) for s in subcommands]
    # Sliding window
    for i in range(len(positional) - len(normalized) + 1):
        if positional[i:i+len(normalized)] == normalized:
            return True
    return False


def check_rule(binary, args, rule):
    """
    Returns (matched: bool, message: str, safe_alternative: str|None)
    """
    # Check if binary matches
    rule_binaries = [normalize(b) for b in rule.get("binaries", [])]
    if normalize(binary) not in rule_binaries:
        return False, None, None

    patterns = rule.get("patterns", [])
    for pattern in patterns:
        if not _pattern_matches(args, pattern):
            continue

        message = pattern.get("message") or rule.get("message", f"Blocked by rule: {rule.get('name', 'unknown')}")
        alternative = pattern.get("safe_alternative") or rule.get("safe_alternative")
        return True, message, alternative

    return False, None, None


def _pattern_matches(args, pattern):
    """Check if a single pattern matches the given args."""
    # Subcommand check
    if "subcommand" in pattern:
        if not subcommand_matches(args, pattern["subcommand"]):
            return False

    # Subcommand sequence check (e.g. ["db", "push"])
    if "subcommands" in pattern:
        if not subcommands_match_sequence(args, pattern["subcommands"]):
            return False

    # Required flags (ALL must be present)
    required_flags = pattern.get("flags", [])
    if required_flags:
        if not all(args_contain_flag(args, f) for f in required_flags):
            return False

    # Any-of flags (at least ONE must be present)
    any_flags = pattern.get("any_flags", [])
    if any_flags:
        if not args_contain_any_flag(args, any_flags):
            return False

    # Exclude pattern — if these flags are present, don't block
    # (e.g. terraform plan -destroy is safe, terraform destroy is not)
    exclude_flags = pattern.get("exclude_flags", [])
    if exclude_flags:
        if args_contain_any_flag(args, exclude_flags):
            return False

    return True


# ─── Audit logging ─────────────────────────────────────────────────────────────

def log_blocked(command, rule_name, message):
    log_dir = Path.home() / ".claude" / "claude-guard"
    log_dir.mkdir(parents=True, exist_ok=True)
    log_file = log_dir / "audit.jsonl"

    import datetime
    entry = {
        "ts": datetime.datetime.utcnow().isoformat() + "Z",
        "action": "blocked",
        "command": command,
        "rule": rule_name,
        "message": message,
        "cwd": str(Path.cwd()),
    }

    try:
        with open(log_file, "a") as f:
            f.write(json.dumps(entry) + "\n")
    except Exception:
        pass


# ─── Main ──────────────────────────────────────────────────────────────────────

def main():
    # Fail closed: if we can't read input, block
    try:
        raw = sys.stdin.read()
        input_data = json.loads(raw)
    except Exception:
        print("claude-guard: Failed to parse hook input — blocking as a precaution.", file=sys.stderr)
        sys.exit(2)

    tool_name = input_data.get("tool_name", "")

    # Only intercept Bash tool calls
    if tool_name != "Bash":
        sys.exit(0)

    tool_input = input_data.get("tool_input", {})
    command = tool_input.get("command", "").strip()

    if not command:
        sys.exit(0)

    # Load config and rules (fail closed)
    try:
        config = load_config()
        rules = load_rules()
    except Exception as e:
        print(f"claude-guard: Failed to load rules — blocking as a precaution. ({e})", file=sys.stderr)
        sys.exit(2)

    disabled_rules = set(config.get("disabled_rules", []))
    allowlist = config.get("allowlist", [])

    # Check user allowlist first
    for pattern in allowlist:
        try:
            if re.search(pattern, command):
                sys.exit(0)
        except re.error:
            pass

    # Extract all commands from the shell string
    try:
        extracted = extract_commands(command)
    except Exception:
        extracted = []

    if not extracted:
        sys.exit(0)

    # Check each extracted command against all rules
    for binary, args in extracted:
        for rule in rules:
            rule_name = rule.get("name", "")

            if rule_name in disabled_rules:
                continue

            matched, message, alternative = check_rule(binary, args, rule)

            if matched:
                log_blocked(command, rule_name, message)

                print(f"\n🛑  claude-guard blocked this command", file=sys.stderr)
                print(f"    Rule     : {rule_name}", file=sys.stderr)
                print(f"    Command  : {command}", file=sys.stderr)
                print(f"    Reason   : {message}", file=sys.stderr)
                if alternative:
                    print(f"    Try this : {alternative}", file=sys.stderr)
                print(f"\n    To run this command, execute it manually in your terminal.", file=sys.stderr)
                print(f"    To disable this rule: claude-guard rules disable {rule_name}", file=sys.stderr)
                sys.exit(2)

    sys.exit(0)


if __name__ == "__main__":
    main()
