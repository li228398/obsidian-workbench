# Workflow Automation Scripts

This directory contains automation scripts ensuring that after every code modification:
1. Auto backup plugin package
2. Auto commit to Git
3. Auto update memory files

## Scripts Overview

| Script | Purpose | When to Use |
|--------|---------|-------------|
| `work.ps1` | Complete workflow (backup + commit + memory) | After every code modification |
| `backup-plugin.ps1` | Backup plugin package and source snapshot | After build |
| `pre-commit` | Git pre-commit hook reminder | Auto triggered on commit |

## Usage

### Method 1: Run workflow script (Recommended)

```powershell
cd C:\Users\22839\TencentDev\HighlightBlock\HighlightBlockPlugin
.\scripts\work.ps1 -Message "feat(views): add new feature"
```

### Method 2: VS Code Tasks

Press `Ctrl+Shift+P` -> `Tasks: Run Task` -> Select task

## Git Commit Convention

Three business categories:

### 1. Rules Update (Rules / Configuration)
- `rules(regex):` - Modify regex rules
- `config(theme):` - Modify theme config

### 2. Plugin Modification
- `feat(views):` - New feature
- `fix(core):` - Bug fix
- `refactor(types):` - Code refactoring
- `style(styles):` - Code style
- `perf(cache):` - Performance optimization

### 3. Other
- `chore(workflow):` - Build/tooling
- `docs:` - Documentation
- `workflow(backup):` - Workflow scripts

See `docs/GIT_COMMIT_CONVENTION.md` for full spec.

## Backup Directory Structure

```
plugin-history-backup/
├── CHANGELOG.md              # All backup history with business categories
└── YYYY-MM-DD/               # Date folder
    ├── <hash>-<time>/        # Plugin package (per commit)
    ├── source-snapshot/      # Source code snapshots (per commit hash)
    │   ├── <hash>.zip
    │   └── modified-files.txt
    └── daily-source/         # Daily latest source (independent folder)
        ├── source-YYYYMMDD-HHMMSS.zip
        ├── latest.zip        # Latest version
        └── latest-info.txt
```

Key points:
- `daily-source/` is independent, NOT nested in plugin package folder
- `latest.zip` always points to the most recent source
- 3 most recent daily snapshots are kept

## Anti-Forget Mechanism

To prevent missing memory updates and Git commits:

1. **workflow script** - Run `.\scripts\work.ps1` after every change
2. **pre-commit hook** - Reminds to update memory before commit
3. **VS Code tasks** - One-click complete workflow

## Workflow Principles

1. **After code changes** - Must use `work.ps1` to complete commit
2. **Before build** - Backup current version to `plugin-history-backup/`
3. **After build** - Commit `ObsidianPluginPackage/` updates
4. **End of conversation** - Run `update memory` to log changes
