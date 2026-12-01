# Workbench

A browser IDE: Monaco editor, real terminals, git changes, code search, a Jira board,
and a Run panel that starts Claude Code skills (like a multi-agent code review) on your PRs, local changes and Jira tickets.
It runs locally: a small Node server (filesystem, PTY terminals, git) serves a React app at <http://localhost:5317>.

## Requirements

- **Node.js** 20+ and **npm**
- **git**
- **GitHub CLI** (`gh`), signed in (`gh auth login`). Used to list open PRs for the Run panel.
- **Claude Code CLI** (`claude`), for the Run panel's skills
- Windows, macOS or Linux. The terminal uses PowerShell on Windows (pwsh if installed), `$SHELL` elsewhere.
  `node-pty` ships prebuilt binaries; if `npm install` has to build it, you need your platform's C++ build tools.

## Setup

```sh
git clone <this repo>
cd pet-ide
npm install
npm run install-skills   # copies skills/review-mega into ~/.claude/skills (see below)
npm run dev              # http://localhost:5317
```

Then add project folders from **File ▸ Add Project Folder…**.

`npm start` builds the frontend and runs the server in production mode instead (no Vite).

## Where things live (outside the repo)

| Path | What |
|---|---|
| `~/.pet-ide/workspace.json` | Your project list (re-add folders on a new machine) |
| `~/.claude/skills/review-mega/` | The MegaReview skill, installed from `skills/` |
| `~/code-reviews/<repo>/` | MegaReview reports (kept out of the reviewed repos on purpose) |

## Run panel (MegaReview, megadev)

**Alt+R** (or the **Run** button in the header, or **Go ▸ Run…**) slides the Run panel out over the sidebar.

- **Code review: targets.** Scanned from every repo in the workspace (several project folders in one repo count once) and its worktrees:
  - `repo #12`: an open PR. If a worktree has its branch checked out, the review runs there and includes unpushed work; otherwise it's reviewed straight from GitHub.
  - `name local`: a worktree with uncommitted or unpushed changes and no PR. Runs `/review-mega --local`.
  - Hover a target for the PR title, branches, change counts, and the exact command.
- **Start development** lists Jira tickets that haven't been started; **Next** asks for the repo and base branch, then runs `/megadev`.
- Pick an action and one or more targets, then **Run review** / Enter. Each one opens a terminal tab running `claude '/review-mega <args>'`.
- When a report appears in `~/code-reviews/`, the notifications bell rings with the verdict; click the notification to open the report.

**MegaReview** (`skills/review-mega/SKILL.md`) is read-only: a scope check, five isolated reviewer agents
(correctness, downstream impact, structure, security, performance), and a verifier agent that re-checks every
finding (running tests in a throwaway worktree) before the report is written. It never posts to GitHub and never edits your code.

It has to be a **user-level** skill (`~/.claude/skills`), because `claude` runs inside the repo being reviewed, not inside pet-ide.
After editing `skills/review-mega/`, run `npm run install-skills` again (add `-- --force` to overwrite a copy you changed locally).

## Keyboard shortcuts

| Keys | Action |
|---|---|
| Alt+O | Open file (`name:line` jumps) |
| Alt+F | Search in files |
| Alt+R | Run panel |
| Alt+T / Ctrl+\` | Toggle terminal |
| Alt+A / Alt+D | Previous / next tab |
| Alt+Q / Alt+E | Previous / next project |
| Alt+W | Close tab |
| Ctrl+B | Toggle sidebar |
| F12 / Alt+F12 / Shift+F12 | Definition / peek / references |

Full list: **Help ▸ Keyboard Shortcuts**.

