# PET IDE: notes for Claude

Mega Man Battle Network–themed browser IDE. See README.md for setup and features.

## Working preferences (the owner's standing rules)

- **Never commit, push, or suggest/offer commits or commit messages.** The owner handles git. No destructive git commands.
- If a file changed on disk looks wrong, say so; don't undo it.
- **Don't restart the dev server without asking.** It kills every terminal open inside the IDE (they're PTYs owned by the server).
  To test server changes, start a throwaway copy: `PORT=5399 node server/index.js`, test, then kill it.
- Lots of visual iteration: make one change, screenshot it, report. Keep the previous state easy to revert
  (most looks are switched by a constant at the top of the component, e.g. `UNDER_MENU`, `PET_ICON_V2`).

## Running

- `npm run dev` → `node server/index.js`: Express + Vite middleware on `127.0.0.1:5317` (localhost only; host/origin checked).
- **Frontend changes hot-reload. Server changes (`server/*.js`) need a restart.** An `/api` route the running server
  doesn't know returns a JSON 404 (`src/api.js` turns HTML responses into an "out of date, restart" error).
- No test suite and no ESLint config at the root. Verify UI changes with Playwright screenshots
  (`localStorage` `pet.bootAnim=false` skips the boot animation; `pet.sidebarWidth` sets the sidebar width).

## Layout

- `server/index.js`: fs API (`/api/fs/*`), workspace (`~/.pet-ide/workspace.json`), git (`/api/git/status|show|review-targets`),
  PTY terminals (`/pty` websocket), events (`/events`, `/api/notify`, `/api/status`). `server/code.js`: file list, search, TS project, lint.
- `src/App.jsx`: app state, menus, shortcuts (`shortcutRef`), chip menu wiring (`runChips`), notifications / PET alerts.
- `src/components/`
  - `TopBar.jsx` (status, PET icon, `CustomGauge`)
  - `ChipMenu.jsx` (chip menu, `ChipRail`, Lan's dialogue `NaviTalk`, `LoopAnim`)
  - `TerminalPanel.jsx` (xterm; the `run` prop opens tabs that type a command)
  - `NaviSprite.jsx` (navi animations in the terminal)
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
- `src/reviewTargets.js`: turns `/api/git/review-targets` (worktrees + `gh pr list`) into chip-menu targets and builds the `claude` command.
- `src/reviewWatch.js`: polls `~/code-reviews/` for the finished report, parses `## Verdict:`, fires a PET alert.
- `skills/review-mega/`: source of the MegaReview skill; `npm run install-skills` copies it to `~/.claude/skills` (it must be user-level).
  Keep the chip integration in sync with its arguments (`<branch>`, `--local`, `--base`, `--style`) and report path/naming.

## Chip menu specifics

- Everything is positioned in "game px" on a 150-wide menu (`MENU_W`), scaled by `width / MENU_W` via `px()`.
  The art is `public/status/chip_menu_hq.png` (362×477); positions are measured in image px and converted with `g()`
  (`REPO_SLOTS`, `SKILL_SLOTS`, `QUEUE_SLOTS`, `ART_WINDOW`, `OK_BTN`). The old art `chip_menu.png` is kept.
- Skills: `SKILL_CHIPS` in `ChipMenu.jsx` (`skill` = slash command; `icon` / `art` = cell indexes in `chip_icons.png` / `chip_arts.png`).
- Under the menu: `UNDER_MENU` = `'fill'` (Lan's dialogue fills the window), `'both'` (animation + dialogue overlay), `'anim'`, `'talk'`.
- It lives in the sidebar (`CHIP_MENU_AT = 'sidebar'` in App); `.chip-dim` dims the rest.

## Sprites

`public/sprites` and `public/status` hold cut sprite strips: one horizontal strip per animation, fixed cell size,
documented in comments where each is used. They were cut from sprite sheets with Playwright canvas scripts
(background keying, flood fill from the border to keep interior colours, foot-anchored alignment); these scripts aren't in the repo.
Pixel art uses `image-rendering: pixelated`; the HQ chip menu uses `auto` (it's drawn smaller than native).
