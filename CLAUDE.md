# Workbench (pet-ide): notes for Claude

Browser IDE ("Workbench"), themed with the Eli Lilly palette (see the top of `src/styles.css`). See README.md for setup and features.

## Working preferences (the owner's standing rules)

- **Never commit, push, or suggest/offer commits or commit messages.** The owner handles git. No destructive git commands.
- If a file changed on disk looks wrong, say so; don't undo it.
- **Don't restart the dev server without asking.** It kills every terminal open inside the IDE (they're PTYs owned by the server).
  To test server changes, start a throwaway copy: `PORT=5399 node server/index.js`, test, then kill it.
- Lots of visual iteration: make one change, screenshot it, report. Keep the previous state easy to revert
  (theme colours are CSS variables at the top of `src/styles.css`).

## Running

- `npm run dev` → `node server/index.js`: Express + Vite middleware on `127.0.0.1:5317` (localhost only; host/origin checked).
- **Frontend changes hot-reload. Server changes (`server/*.js`) need a restart.** An `/api` route the running server
  doesn't know returns a JSON 404 (`src/api.js` turns HTML responses into an "out of date, restart" error).
- No test suite and no ESLint config at the root. Verify UI changes with Playwright screenshots
  (`localStorage` `pet.sidebarWidth` sets the sidebar width).

## Layout

- `server/index.js`: fs API (`/api/fs/*`), workspace (`~/.pet-ide/workspace.json`), git (`/api/git/status|show|review-targets`),
  PTY terminals (`/pty` websocket), events (`/events`, `/api/notify`, `/api/status`). `server/code.js`: file list, search, TS project, lint.
- `src/App.jsx`: app state, menus, shortcuts (`shortcutRef`), Run panel wiring (`runSkills`, `beginDev`), notifications / alerts.
- `src/components/`
  - `TopBar.jsx` (header: brand `APP_NAME` / `BrandMark`, `MenuBar`, project status, Run button, notifications bell)
  - `RunPanel.jsx` (the Run drawer: `ACTIONS` = skills; review targets or Jira tickets; dev flow asks repo + base branch)
  - `TerminalPanel.jsx` (xterm; the `run` prop opens tabs that type a command)
  - `EditorArea.jsx` (Monaco)
  - `Sidebar`, `SearchPanel`, `QuickOpen`, `TeamsView` (mock provider; plan in `docs/teams-integration.md`)
- `server/jira.js`: Jira Cloud (`/api/jira/boards|board|transition`, plus a read-only `/api/jira/proxy` for the megadev helper).
  Credentials come from `.env` (`JIRA_BASE_URL`, `JIRA_EMAIL`, `JIRA_API_TOKEN`, optional `JIRA_BOARD_ID`), parsed into the module
  only, never `process.env`, so PTYs don't inherit the token. PTYs get `PET_IDE_URL` instead.
- `src/jira.js` (`useJiraBoard`: polling, optimistic moves) + `src/components/JiraBoard.jsx`: the JIRA tab of the bottom panel.
  `TerminalPanel.jsx` owns the bottom bar (active tickets) and ticket-scoped terminals ("work items", saved in `pet.workItems`;
  Claude tabs start with `--session-id` and come back with `claude --resume`).
- `skills/megadev/`: `/megadev <KEY>` (ticket → worktree `<repo>-worktrees/<KEY>` → dev → isolated `claude -p "/review-mega --local"` → fixes).
  `jira.mjs` is its read-only Jira helper. Keep the worktree path in sync with `worktreeFor` in `TerminalPanel.jsx`.
- `src/reviewTargets.js`: turns `/api/git/review-targets` (worktrees + `gh pr list`) into Run panel targets and builds the `claude` command.
- `src/reviewWatch.js`: polls `~/code-reviews/` for the finished report, parses `## Verdict:`, fires an alert (the bell).
- `skills/review-mega/`: source of the MegaReview skill; `npm run install-skills` copies it to `~/.claude/skills` (it must be user-level).
  Keep the Run panel integration in sync with its arguments (`<branch>`, `--local`, `--base`, `--style`) and report path/naming.

## Run panel

- Opened with Alt+R, **Go ▸ Run…** or the header's Run button; it's a drawer over the sidebar (`.runp`), `.run-dim` dims the rest.
- Actions: `ACTIONS` in `RunPanel.jsx` (`skill` = slash command). Display names ("Code review", "Start development") are
  separate from the skill names (`review-mega`, `megadev`), which stay as they are.

## Theme

Eli Lilly palette: Bright Red `#FF413B` (primary actions, focus, selection), Lilly Black `#494949` (strong borders),
Dark Black `#222222` (chrome), White. Dark UI built from the neutrals; keep red for the primary action and active markers.
The Monaco theme is `workbench-dark` in `src/monaco.js`; the xterm theme is `THEME` in `TerminalPanel.jsx`.
