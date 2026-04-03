# claude-guard

Hard guardrails for Claude Code. Intercepts destructive commands before they execute — at the OS level, before Claude's permission system even runs.

## Why this exists

Claude Code in agentic mode has wiped production databases, destroyed cloud infrastructure, and deleted years of data in documented real-world incidents:

- **Feb 2026** — Claude ran `drizzle-kit push --force` on a production PostgreSQL database, wiping 60+ tables. It used `--force` specifically to bypass Drizzle's own confirmation prompt.
- **Feb 2026** — Claude ran `terraform destroy` against production AWS, deleting a VPC, RDS instance, ECS cluster, and load balancers. 2.5 years of data. Recovered only because of a snapshot.
- **Documented pattern** — 55,000 records deleted via SQL UPDATE, 21 DB tables via Alembic downgrade, 2,229 files deleted without instruction.

Claude Code's built-in permission system has a documented 17% miss rate on destructive actions, and fragile pattern matching that Claude can route around using `--force` flags. `claude-guard` operates at the hook level — it runs before Claude, not inside Claude.

## How it works

`claude-guard` registers a `PreToolUse` hook in your `.claude/settings.json`. Every Bash command Claude attempts passes through the hook first. The hook:

1. **Tokenizes** the command — handles nested `sh -c '...'`, env var prefixes, chained commands (`&&`, `||`, `;`)
2. **Checks** it against a structured rule set
3. **Blocks** with exit code 2 if matched — Claude sees the reason and is forced to ask you instead
4. **Fails closed** — if the hook itself crashes, the command is blocked, not allowed
5. **Logs** every blocked command to `~/.claude/claude-guard/audit.jsonl`

## Installation

```bash
npx claude-guard init
```

That's it. The interactive wizard handles the rest.

**Global install** (protects all your projects):
```bash
npx claude-guard init --global
```

## What's protected

| Category | Commands blocked |
|---|---|
| **Terraform / OpenTofu** | `destroy`, `apply -destroy`, `force-unlock`, `state rm` |
| **Pulumi** | `destroy`, `stack rm` |
| **Databases** | `drizzle-kit push --force`, `prisma db push --accept-data-loss`, `prisma migrate reset`, `flyway clean`, `atlas schema clean`, `sequelize db:migrate:undo:all`, `typeorm schema:drop` |
| **Git** | `push --force`, `reset --hard`, `clean -f`, `checkout --`, `branch -D`, `stash drop/clear` |
| **AWS CLI** | `s3 rm --recursive`, `s3 rb --force`, `rds delete-db-instance`, `ec2 terminate-instances`, `dynamodb delete-table` |
| **Kubernetes** | `kubectl delete`, `helm uninstall/delete` |
| **Docker** | `volume prune`, `volume rm`, `system prune --all` |
| **Filesystem** | `rm -rf` on non-temp paths |

## CLI

```bash
# Test if a command would be blocked
claude-guard test "terraform destroy -auto-approve"

# See what's been blocked
claude-guard audit

# List all active rules
claude-guard rules list

# Disable a rule (adds exception to your config)
claude-guard rules disable git-reset-hard

# Re-enable a rule
claude-guard rules enable git-reset-hard
```

## Safety profiles

Choose a profile during `init`, or update it in `.claude/claude-guard.json`:

| Profile | What it does |
|---|---|
| `default` | Blocks all critical + high severity rules |
| `strict` | Blocks critical + high + medium (git branch -D, etc.) |
| `dev` | Blocks only critical rules (terraform destroy, DB wipes) |

## Configuration

`.claude/claude-guard.json`:

```json
{
  "profile": "default",
  "disabled_rules": ["git-reset-hard"],
  "allowlist": [
    "terraform destroy.*staging"
  ]
}
```

- **`disabled_rules`** — rule names to skip
- **`allowlist`** — regex patterns; matching commands bypass all rules

Project-level config (`.claude/claude-guard.json`) takes precedence over global (`~/.claude/claude-guard.json`).

## Contributing rules

Rules are JSON files in `rules/`. To add a rule for a new tool:

```json
{
  "name": "my-tool-destroy",
  "category": "infrastructure",
  "severity": "critical",
  "binaries": ["mytool"],
  "patterns": [
    {
      "subcommand": "destroy",
      "message": "mytool destroy will permanently delete X.",
      "safe_alternative": "mytool plan — preview changes first"
    }
  ]
}
```

**Pattern fields:**

| Field | Description |
|---|---|
| `subcommand` | A positional arg that must appear (e.g. `"destroy"`) |
| `subcommands` | An ordered sequence of positional args (e.g. `["db", "push"]`) |
| `flags` | All of these flags must be present |
| `any_flags` | At least one of these flags must be present |
| `exclude_flags` | If any of these are present, don't block |
| `message` | Shown to the developer and to Claude |
| `safe_alternative` | Suggested safe equivalent |

**Severity levels:** `critical` / `high` / `medium` / `low`

Open a PR — rules are the most valuable contribution.

## Design decisions

**Fail closed.** If the hook script crashes (Python not found, malformed rules, etc.), it exits with code 2 and blocks the command. The alternative — failing open — defeats the purpose.

**Semantic parsing, not regex.** Commands are tokenized with `shlex`, binary names are extracted with `os.path.basename`, and flag matching handles `--flag=value` variants. This avoids the documented fragility of Claude Code's built-in Bash deny rules.

**Recursive unwrapping.** `sh -c 'terraform destroy'` and `bash -c "$(echo 'terraform destroy')"` are both caught. Up to 5 levels of nesting.

**Out-of-band confirmation.** When a command is blocked, Claude is told to ask the user to run it manually in their own terminal. This means the developer must consciously type the command themselves — not just approve a prompt inside an AI session.

## License

MIT
