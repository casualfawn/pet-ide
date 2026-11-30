# PET IDE

A Mega Man Battle Network–themed browser IDE: Monaco editor, real terminals, git changes, code search,
and a Battle Chip menu that runs Claude Code skills (like a multi-agent code review) on your PRs and local changes.
It runs locally: a small Node server (filesystem, PTY terminals, git) serves a React app at <http://localhost:5317>.

## Requirements

- **Node.js** 20+ and **npm**
- **git**
- **GitHub CLI** (`gh`), signed in (`gh auth login`). Used to list open PRs for the chip menu.
- **Claude Code CLI** (`claude`), for the chip menu's skills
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

## Battle Chip menu (MegaReview)

**Alt+R** (or click the CUSTOM gauge, or **Go ▸ Chip Select…**) opens the chip menu over the sidebar.

- **Top row: review targets.** Scanned from every repo in the workspace (several project folders in one repo count once) and its worktrees:
  - `repo #12`: an open PR. If a worktree has its branch checked out, the review runs there and includes unpushed work; otherwise it's reviewed straight from GitHub.
  - `name local`: a worktree with uncommitted or unpushed changes and no PR. Runs `/review-mega --local`.
  - Hover a chip for the PR title, branches, change counts, and the exact command.
- **Bottom row: skills.** Currently **MegaReview** (`/review-mega`).
- Pick a skill and up to 4 targets (or type their letters), then **OK** / Enter. Each one opens a terminal tab running `claude '/review-mega <args>'`.
- When a report appears in `~/code-reviews/`, the PET flashes with the verdict; click the alert to open the report.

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
| Alt+R | Chip select |
| Alt+T / Ctrl+\` | Toggle terminal |
| Alt+A / Alt+D | Previous / next tab |
| Alt+Q / Alt+E | Previous / next project |
| Alt+W | Close tab |
| Ctrl+B | Toggle sidebar |
| F12 / Alt+F12 / Shift+F12 | Definition / peek / references |

Full list: **Help ▸ Keyboard Shortcuts**.

## Art

The sprites, chip art, PET and menu graphics in `public/` are from Capcom's *Mega Man Battle Network* series
and belong to Capcom. They're used here for a personal, non-commercial fan project.
