import { useEffect, useRef, useState } from 'react';
import { loadReviewTargets, refMatchesTicket } from '../reviewTargets.js';
import { isBranchName, jiraApi } from '../jira.js';
import { loadLocal } from '../api.js';

// Battle-Network "Custom" chip menu, opened from the custom gauge. Drawn from the chip_menu screenshot
// (public/status/chip_menu.png, 150x202 game px) with chip icons dropped into the CHIP SELECT slots.
// It sits over the sidebar, flush with its top, exactly as wide as it: game px are scaled by
// width / MENU_W (App keeps the sidebar at least MIN_WIDTH wide while it's open).
//
// Chips: the top row (5) = review targets (open PRs and local changes in the workspace's repos and worktrees,
// see reviewTargets.js); the bottom row (3) = Claude skills. Pick a skill and one or more targets (they queue in
// the right column), then OK runs the skill on each target (onRun).
export const MENU_W = 150;
export const MIN_WIDTH = MENU_W * 2; // 2x minimum keeps the pixel art clean
// Higher-quality menu art (chip_menu_hq.png, 362x477 px). Positions stay in "game px" (150 wide), i.e. the image's
// px / HQ (362 / 150). The old art (chip_menu.png) is still in public/status.
const HQ = 362 / 150;
const MENU = { src: '/status/chip_menu_hq.png?v=1', w: MENU_W, h: 477 / HQ, topPad: 0, cornerR: 2.5 }; // corner radius (game px)
const ICONS = { src: '/status/chip_icons.png?v=1', size: 15, count: 64 }; // native 15x15 icons
const ARTS = { src: '/status/chip_arts.png?v=1', w: 70, h: 60, count: 17 };

// Game-px positions inside the menu image.
// Measured on the image in image px, converted here. "+ 0.65": the 15px icon is drawn 1px up-left of this point.
const g = (v) => v / HQ;
const slotAt = (x, y) => [g(x) + 0.65, g(y) + 0.65];
const REPO_SLOTS = [31, 79, 126, 173, 220].map((x) => slotAt(x, 315));
const SKILL_SLOTS = [31, 79, 126].map((x) => slotAt(x, 386));
const QUEUE_SLOTS = [79, 126, 173, 221, 268].map((y) => slotAt(291, y));
const ART_WINDOW = { x: g(27), y: g(31), w: g(208), h: g(225) }; // the black BATTLE CHIP window (inset a little); art fills it
const OK_BTN = { x: g(273), y: g(342), w: g(62), h: g(46) };
const CODE_LABEL = { top: g(357 - 315) + 0.35, h: g(19) }; // the dark label box under each slot (from the button's top)

// Skill chips (bottom row). `skill` = the slash command run in Claude Code.
// `mode` = what the top row holds while the skill is picked: 'review' = review targets, 'dev' = Jira tickets.
export const SKILL_CHIPS = [
  { id: 'skill:review-mega', kind: 'skill', skill: 'review-mega', name: 'MegaReview', icon: 9, art: 5, code: 'M', mode: 'review' }, // AreaGrab chip
  { id: 'skill:megadev', kind: 'skill', skill: 'megadev', name: 'BeginDev', icon: 27, art: 6, code: 'D', mode: 'dev' }, // star chip
];
// Jira ticket chips (top row while BeginDev is picked) borrow these looks in order.
const TICKET_LOOKS = [
  { icon: 52, art: 9 },
  { icon: 53, art: 10 },
  { icon: 54, art: 13 },
  { icon: 55, art: 14 },
  { icon: 56, art: 16 },
];
// Repo chips (top row) borrow these looks in order.
const REPO_LOOKS = [
  { icon: 1, art: 0 },
  { icon: 4, art: 1 },
  { icon: 16, art: 8 },
  { icon: 20, art: 11 },
  { icon: 28, art: 15 },
];
const MAX_REPOS = QUEUE_SLOTS.length - 1; // the first queue slot holds the skill

function Icon({ chip, px }) {
  return (
    <span
      className="chipm-icon"
      style={{
        width: px(ICONS.size), height: px(ICONS.size),
        backgroundImage: `url(${ICONS.src})`,
        backgroundSize: `${px(ICONS.size * ICONS.count)}px ${px(ICONS.size)}px`,
        backgroundPositionX: -px(chip.icon * ICONS.size),
      }}
    />
  );
}

// The chip's art scaled to cover the whole black window (cropped at the sides, centred).
function Art({ chip, px }) {
  const s = Math.max(ART_WINDOW.w / ARTS.w, ART_WINDOW.h / ARTS.h);
  const cw = ARTS.w * s, ch = ARTS.h * s;
  return (
    <span
      className="chipm-art"
      style={{
        '--s': px(1), // scale, for the screen bezel (.chipm-art::after)
        borderRadius: px(2.5),
        left: px(ART_WINDOW.x), top: px(ART_WINDOW.y), width: px(ART_WINDOW.w), height: px(ART_WINDOW.h),
        backgroundImage: `url(${ARTS.src})`,
        backgroundSize: `${px(cw * ARTS.count)}px ${px(ch)}px`,
        backgroundPosition: `${-px(chip.art * cw + (cw - ART_WINDOW.w) / 2)}px ${-px((ch - ART_WINDOW.h) / 2)}px`,
      }}
    />
  );
}

// App places it: `left` / `top` (just right of the always-present chip rail, under its top cap) and `width`.
export default function ChipMenu({ open, onClose, onRun, onBeginDev, width, left = 0, top = 0, projects = [] }) {
  const [skill, setSkill] = useState(null); // skill chip id
  const [repos, setRepos] = useState([]); // repo chip ids, in order
  const [hover, setHover] = useState(null);
  // BeginDev, after OK: Lan asks in his text box. { issues, repo (null = ask which), base }
  const [ask, setAsk] = useState(null);
  const ref = useRef(null);
  // The slot rail + the menu together fill `width` exactly.
  const scale = width / MENU_W;
  const px = (v) => v * scale;

  // Height left in the sidebar under the menu, for the dialogue window (it shrinks to fit, or hides).
  const [sidebarH, setSidebarH] = useState(0);
  useEffect(() => {
    if (!open) return;
    const sb = ref.current?.parentElement;
    if (!sb) return;
    const ro = new ResizeObserver(() => setSidebarH(sb.clientHeight));
    ro.observe(sb);
    setSidebarH(sb.clientHeight);
    return () => ro.disconnect();
  }, [open]);
  const talkRoom = sidebarH - top - px(MENU.h - MENU.topPad);

  // Top row: review targets (PRs and local changes across the workspace's repos and their worktrees), scanned
  // each time the menu opens. See reviewTargets.js for what each one runs.
  const [scan, setScan] = useState({ loading: false, targets: [], notes: [], repos: 0 });
  useEffect(() => {
    if (!open) return;
    let live = true;
    setScan((s) => ({ ...s, loading: true }));
    loadReviewTargets(projects)
      .then((r) => live && setScan({ loading: false, ...r }))
      .catch((e) => live && setScan({ loading: false, targets: [], notes: [e.message], repos: 0 }));
    return () => {
      live = false;
    };
  }, [open, projects]);
  // Jira tickets for BeginDev: the board's open tickets that haven't been started, i.e. no branch or worktree
  // named after them in the workspace's repos (scan.refs) and not started from the IDE (pet.workItems).
  const [jira, setJira] = useState({ loading: false, issues: [], error: null });
  useEffect(() => {
    if (!open) return;
    let live = true;
    setJira((j) => ({ ...j, loading: true }));
    jiraApi
      .board(loadLocal('pet.jiraBoard', null))
      .then((d) => live && setJira({ loading: false, issues: d.configured ? d.issues : [], error: d.configured ? null : 'Jira is not set up (.env)' }))
      .catch((e) => live && setJira({ loading: false, issues: [], error: e.message }));
    return () => {
      live = false;
    };
  }, [open]);
  const started = loadLocal('pet.workItems', {});
  const newTickets = jira.issues
    .filter((i) => i.category !== 'done' && !i.subtask && !started[i.key] && !(scan.refs || []).some((r) => refMatchesTicket(r, i.key)))
    // mine first, then not-yet-started statuses (On Deck / To Do) before in-progress ones; board order otherwise
    .sort((a, b) => (b.assignee?.me ? 1 : 0) - (a.assignee?.me ? 1 : 0) || (a.category === 'new' ? 0 : 1) - (b.category === 'new' ? 0 : 1));

  const mode = SKILL_CHIPS.find((c) => c.id === skill)?.mode || 'review';
  const repoChips =
    mode === 'dev'
      ? newTickets.slice(0, REPO_SLOTS.length).map((i, n) => ({
          id: `ticket:${i.key}`, kind: 'ticket', issue: i, name: i.key,
          code: /[a-z]/i.test(i.summary?.[0] || '') ? i.summary[0].toUpperCase() : '*',
          detail: `${i.summary}\n${i.status}${i.assignee ? ` · ${i.assignee.name}` : ' · unassigned'}`,
          ...TICKET_LOOKS[n % TICKET_LOOKS.length],
        }))
      : scan.targets.slice(0, REPO_SLOTS.length).map((t, i) => ({ ...t, ...REPO_LOOKS[i % REPO_LOOKS.length] }));
  const hiddenTargets = (mode === 'dev' ? newTickets.length : scan.targets.length) - repoChips.length;
  const all = [...repoChips, ...SKILL_CHIPS];
  const byId = (id) => all.find((c) => c.id === id);

  // Keyboard (latest handler, so it sees current chips/queue): a chip's code letter picks it like a click,
  // Enter = OK, Esc closes. Captured so letters don't also type into the editor.
  const keyRef = useRef(null);
  keyRef.current = (e) => {
    // Lan is asking (BeginDev after OK): the keyboard belongs to his text box. Esc goes back to chip select.
    if (ask) {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setAsk(null);
      }
      return;
    }
    if (e.key === 'Escape') return onClose();
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      return ok();
    }
    if (!/^[a-z*]$/i.test(e.key)) return;
    const letter = e.key.toUpperCase();
    const matches = all.filter((c) => c.code === letter);
    if (!matches.length) return;
    e.preventDefault();
    e.stopPropagation();
    // Several chips can share a letter: take the first one not queued yet; if all are, un-queue the last.
    const queued = [skill, ...repos];
    const chip = matches.find((c) => !queued.includes(c.id)) || matches[matches.length - 1];
    pick(chip);
    setHover(chip.id);
  };

  useEffect(() => {
    if (!open) return;
    setSkill(null);
    setRepos([]);
    setHover(null);
    setAsk(null);
    const onKey = (e) => keyRef.current?.(e);
    // Clicks on the gauge (toggles it) or the sidebar resizer don't count as "outside".
    const onDown = (e) => ref.current && !ref.current.contains(e.target) && !e.target.closest('.cg, .resizer-x, .chip-rail') && onClose();
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('mousedown', onDown, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('mousedown', onDown, true);
    };
  }, [open, onClose]);

  if (!open) return null;
  const queue = [skill, ...repos].filter(Boolean);
  // Art window: the hovered chip, else the last queued one, else empty.
  const shown = byId(hover) || byId(queue[queue.length - 1]);
  const pick = (chip) => {
    if (chip.kind === 'skill') {
      const next = skill === chip.id ? null : chip.id;
      // The top row swaps between review targets and Jira tickets with the skill: drop picks of the other kind.
      if ((SKILL_CHIPS.find((c) => c.id === next)?.mode || 'review') !== mode) setRepos([]);
      setSkill(next);
    } else setRepos((r) => (r.includes(chip.id) ? r.filter((x) => x !== chip.id) : r.length < MAX_REPOS ? [...r, chip.id] : r));
  };
  const ready = skill && repos.length > 0;
  const ok = () => {
    if (!ready) return;
    const s = byId(skill);
    // BeginDev: the menu stays up and Lan asks for the repo (if there's more than one) and the base branch.
    if (s.mode === 'dev') {
      setAsk({ issues: repos.map((r) => byId(r).issue), repo: projects.length === 1 ? projects[0].path : null, base: 'main' });
      return;
    }
    onRun?.(repos.map((r) => ({ skill: s.skill, skillName: s.name, target: byId(r) })));
    onClose();
  };
  const askKeys = ask?.issues.map((i) => i.key).join(', ');
  const askOk = ask && isBranchName(ask.base);
  const startDev = () => {
    if (!askOk || !ask.repo) return;
    onBeginDev?.({ issues: ask.issues, repo: ask.repo, base: ask.base.trim() });
    onClose();
  };
  // What goes under Lan's words while he asks: repo buttons, or the branch field (Enter starts megadev).
  const askUi = ask && (
    <div className="chipm-ask">
      {!ask.repo ? (
        projects.map((p) => (
          <button key={p.path} type="button" className="chipm-ask-opt" title={p.path} onClick={() => setAsk({ ...ask, repo: p.path })}>
            ▸ {p.name || p.path.split(/[\\/]/).filter(Boolean).pop()}
          </button>
        ))
      ) : (
        <form
          className="chipm-ask-form"
          onSubmit={(e) => {
            e.preventDefault();
            startDev();
          }}
        >
          <span className="chipm-ask-prompt">&gt;</span>
          <input
            className={`chipm-ask-input ${askOk ? '' : 'bad'}`}
            value={ask.base}
            autoFocus
            spellCheck={false}
            aria-label={`Base branch for ${askKeys}`}
            onFocus={(e) => e.target.select()}
            onChange={(e) => setAsk({ ...ask, base: e.target.value })}
          />
        </form>
      )}
    </div>
  );
  const text = Math.round(px(5));

  const slot = (chip, [x, y], extra = '') => (
    <button
      key={chip.id + extra}
      className={`chipm-slot ${extra} ${!extra && queue.includes(chip.id) ? 'used' : ''}`}
      style={{ left: px(x - 1), top: px(y - 1) }}
      title={
        chip.kind === 'skill'
          ? `${chip.name}: Claude skill /${chip.skill}`
          : chip.kind === 'ticket'
            ? `${chip.name}: ${chip.detail}\n→ /megadev ${chip.name} (in a new worktree)`
            : `${chip.name}\n${chip.detail}\n→ /review-mega ${chip.args}`
      }
      onMouseEnter={() => setHover(chip.id)}
      onMouseLeave={() => setHover(null)}
      onClick={() => pick(chip)}
    >
      <Icon chip={chip} px={px} />
      {!extra && <span className="chipm-code" style={{ top: px(CODE_LABEL.top), lineHeight: `${px(CODE_LABEL.h)}px`, fontSize: text }}>{chip.code}</span>}
    </button>
  );

  // What Lan says in the dialogue window under the menu (reacts to the picks).
  const sk = byId(skill);
  const names = repos.map((r) => byId(r).name).join(', ');
  const line = ask
    ? !ask.repo
      ? `Which repo should we build ${askKeys} in?`
      : askOk
        ? `Which branch should we base ${askKeys} on? Type it and hit Enter to jack in!`
        : "Hmm, that doesn't look like a branch name. Try again?"
    : mode === 'dev'
    ? ready
      ? `${sk.name} on ${names}! Hit OK, then pick the branch to build on!`
      : jira.loading && !jira.issues.length
        ? 'Pulling your tickets from Jira…'
        : jira.error
          ? `Couldn't reach Jira: ${jira.error}`
          : !newTickets.length
            ? 'Every open ticket already has a branch. Nothing new to start!'
            : `${sk.name} loaded! Which ticket should we start?${hiddenTargets > 0 ? ` (${hiddenTargets} more didn't fit)` : ''}`
    : ready
    ? `${sk.name} on ${names}! Hit OK and let's jack in!`
    : sk
      ? `${sk.name} loaded! Which repo should we run it on?`
      : repos.length
        ? `Target locked: ${names}. Now pick a skill chip!`
        : scan.loading && !scan.targets.length
          ? 'Scanning your repos for PRs and local changes…'
          : !scan.targets.length
            ? scan.notes.length
              ? `Couldn't scan the repos: ${scan.notes[0]}`
              : scan.repos
                ? 'No open PRs or local changes to review right now!'
                : 'No git repos in the workspace yet!'
            : `Found ${scan.targets.length} target${scan.targets.length > 1 ? 's' : ''}${hiddenTargets > 0 ? ` (${hiddenTargets} didn't fit)` : ''}. Pick a skill chip, then a PR or local changes! (BeginDev starts a Jira ticket.)`;
  const r = px(MENU.cornerR);

  return (
    <div className="chipm" ref={ref} role="dialog" aria-label="Chip select" style={{ width, left, top, '--s': scale }}>
      {/* Holder bar above the menu: the grey top of the bracket the menu hangs from (joins the rail's top cap). */}
      <div className="chipm-holder" style={{ top: -top, height: top }} />
      <div className="chipm-col" style={{ width: px(MENU_W) }}>
      {/* The art's 4 empty top rows are cropped off, so the frame's corners can be rounded (all but the
          top-left, which the art already rounds). */}
      <div className="chipm-frame" style={{ height: px(MENU.h - MENU.topPad), borderRadius: r }}>
        <div className="chipm-inner" style={{ top: -px(MENU.topPad), width: px(MENU_W), height: px(MENU.h), backgroundImage: `url(${MENU.src})` }}>
          {shown && <Art chip={shown} px={px} />}
          {shown && (
            <span className="chipm-name" style={{ left: px(ART_WINDOW.x), right: px(MENU_W - ART_WINDOW.x - ART_WINDOW.w), top: px(ART_WINDOW.y + ART_WINDOW.h) - text * 1.8, fontSize: text }}>
              {shown.name}
            </span>
          )}

          {repoChips.map((chip, i) => slot(chip, REPO_SLOTS[i]))}
          {SKILL_CHIPS.map((chip, i) => slot(chip, SKILL_SLOTS[i]))}
          {queue.map((id, i) => slot(byId(id), QUEUE_SLOTS[i], 'queued'))}

          <button
            className={`chipm-ok ${ready ? 'ready' : ''}`}
            style={{ left: px(OK_BTN.x), top: px(OK_BTN.y), width: px(OK_BTN.w), height: px(OK_BTN.h) }}
            title={ready ? `Run /${sk.skill} on ${names}` : 'Pick a skill (bottom row) and a repo (top row)'}
            onClick={ok}
          />
        </div>
      </div>
      {UNDER_MENU === 'talk' && <NaviTalk text={line} prompt={askUi} scale={scale} room={talkRoom} />}
      {UNDER_MENU === 'anim' && <LoopAnim scale={scale} room={talkRoom} />}
      {UNDER_MENU === 'fill' &&
        (talkRoom / TALK_GAME_H >= TALK_MIN_SCALE ? (
          // the dialogue fills the window under the menu (no animation)
          <LoopAnim scale={scale} room={talkRoom} fill>
            <NaviTalk text={line} prompt={askUi} scale={scale} room={talkRoom} fill={fillArea(scale, talkRoom)} />
          </LoopAnim>
        ) : (
          <NaviTalk text={line} prompt={askUi} scale={scale} room={talkRoom} />
        ))}
      {UNDER_MENU === 'both' &&
        (talkRoom / TALK_GAME_H >= TALK_MIN_SCALE ? (
          // room for both: the dialogue floats over the animation
          <LoopAnim scale={scale} room={talkRoom}>
            <NaviTalk text={line} prompt={askUi} scale={scale} room={talkRoom} overlay />
          </LoopAnim>
        ) : (
          // too short for the dialogue under the menu: animation alone there (if it fits), dialogue beside the menu
          <>
            <LoopAnim scale={scale} room={talkRoom} />
            <NaviTalk text={line} prompt={askUi} scale={scale} room={talkRoom} />
          </>
        ))}
      </div>
    </div>
  );
}

// Dialogue window: Lan's mugshot (public/status/mugshot_1.png: 5 cells of 51x61; 0 = mouth closed,
// 1-2 = mouth open, 4 = eyes closed) next to a text box. The text types out while his mouth moves; when it
// finishes he rests (mouth closed) and blinks now and then.
// What fills the space under the menu: 'anim' = the looping data-stream animation, 'talk' = Lan's dialogue,
// 'both' = the animation with Lan's dialogue overlaid on it, 'fill' = the window holds just Lan's dialogue,
// filling it.
const UNDER_MENU = 'fill';
const FILL_PAD = 8; // 'fill': px between the window's edges and the dialogue
// 'fill': the space the dialogue gets inside the window (below the menu's tuck, above the bottom bar, padded;
// the top padding also leaves room for the LAN tag that sticks up above the text box).
const fillArea = (scale, room) => ({
  w: MENU_W * scale - 2 * FILL_PAD,
  h: room - RAIL.top - 2 * FILL_PAD - Math.max(0, 7 * scale - FILL_PAD),
});
const LOOP_MIN_ROOM = 24; // px of space under the menu below which there's no animation
const TALL_EXTRA = 40; // spare px beyond the dialogue's height that counts as a tall (full-screen) area
const OVERLAY_SIZE = 0.92; // Lan's dialogue size when it floats over the animation (relative to the menu's scale)

// Looping animation from long_animation_1 + 2 (public/status/long_anim.png: 44 cells of 146x92, cut from the
// centre of each grid cell). Fills the sidebar's width (with the dialogue's margins), shrinks to fit the
// height left under the menu, centred in that space; hidden if there's barely any room.
const LOOP = { src: '/status/long_anim.png?v=1', w: 146, h: 92, frames: 44, frameMs: 70 };

function LoopAnim({ scale, room, children, fill = false }) {
  const [frame, setFrame] = useState(0);
  useEffect(() => {
    if (fill) return;
    const t = setInterval(() => setFrame((f) => (f + 1) % LOOP.frames), LOOP.frameMs);
    return () => clearInterval(t);
  }, [fill]);
  // Fills the whole area under the menu, edge to edge: each frame is scaled to cover it (cropped, centred).
  // It starts a little above the menu's bottom edge (tucked under it), so the menu's rounded bottom corners
  // show animation rather than empty space.
  const tuck = Math.ceil((MENU.cornerR + 1) * scale);
  if (room < LOOP_MIN_ROOM) return null;
  const w = MENU_W * scale, h = Math.floor(room) + tuck;
  const c = Math.max(w / LOOP.w, h / LOOP.h);
  const cw = LOOP.w * c, ch = LOOP.h * c;
  return (
    // Two layers: the animation (clipped, under the menu) and the overlay (e.g. Lan's dialogue, above
    // everything, so its name tag can overlap the menu's bottom edge).
    <div className={`chipm-loop-wrap ${fill ? 'fill' : ''} ${!fill && children && room > TALK_GAME_H * scale + TALL_EXTRA ? 'tall' : ''}`} style={{ '--s': scale, width: w, height: h, marginTop: -tuck }}>
      <div className="chipm-loop">
        {!fill && (
          <span
            style={{
              backgroundImage: `url(${LOOP.src})`,
              backgroundSize: `${cw * LOOP.frames}px ${ch}px`,
              backgroundPosition: `${-(frame * cw + (cw - w) / 2)}px ${-(ch - h) / 2}px`,
            }}
          />
        )}
      </div>
      {/* Cap-style bar along the bottom, matching the rail: it lines up with the rail's bottom cap, like the
          holder bar does with its top cap. */}
      <div className="chipm-loop-base" style={{ height: RAIL.top }} />
      {/* Lower-right corner piece: a tall, thin grey post on the bottom bar (animation only). */}
      {!fill && <div className="chipm-loop-corner" style={{ width: 4, bottom: RAIL.top }} />}
      {/* Horizontal bar, same thickness, across the window from the post's top. */}
      {!fill && <div className="chipm-loop-cross" style={{ height: 4, bottom: `calc(${RAIL.top}px + 85% - 2px - 4px)` }} />}
      {/* centred in the visible part (below the tuck, above the bottom bar) */}
      {children && (
        <div className="chipm-loop-over" style={fill ? { top: tuck, bottom: RAIL.top, right: 0 } : { top: tuck, bottom: RAIL.top, right: 4 }}>
          {children}
        </div>
      )}
    </div>
  );
}

const MUG = { src: '/status/mugshot_1.png?v=2', w: 51, h: 61, frames: 5 };
const TALK = [0, 1, 2, 1]; // mouth cycle while talking
const TALK_MS = 110;
const TYPE_MS = 28;

// Game px of height the window needs at a given scale: top margin 6 + portrait 61 + borders ~4 + bottom gap 4.
const TALK_GAME_H = 6 + MUG.h + 4 + 4;
const TALK_MIN_SCALE = 0.75; // below this it moves beside the menu instead
function NaviTalk({ text, scale: menuScale, room, overlay = false, fill = null, prompt = null }) {
  // Under the menu at the menu's scale when there's room; shrunk to fit the height left if it's a bit
  // short; and if there's no real room (small windows) it moves beside the menu, over the dimmed editor.
  const fitScale = room > 0 ? Math.min(menuScale, room / TALK_GAME_H) : 0;
  const side = fitScale < TALK_MIN_SCALE;
  // Floating over the animation it's drawn a bit smaller, so more of the animation shows around it.
  const scale = side ? Math.min(menuScale, 2) : overlay ? fitScale * OVERLAY_SIZE : fitScale;
  const [shown, setShown] = useState(0); // characters typed so far
  const [frame, setFrame] = useState(0);
  const talking = shown < text.length;
  // The text box keeps its size: long lines scroll inside it, following the text as it types.
  const textRef = useRef(null);
  useEffect(() => {
    const el = textRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [shown]);

  useEffect(() => {
    setShown(0);
    const t = setInterval(() => setShown((n) => (n >= text.length ? n : n + 1)), TYPE_MS);
    return () => clearInterval(t);
  }, [text]);

  useEffect(() => {
    if (talking) {
      let k = 0;
      const t = setInterval(() => setFrame(TALK[++k % TALK.length]), TALK_MS);
      return () => clearInterval(t);
    }
    // Idle: mouth closed, a blink every few seconds.
    setFrame(0);
    let t1, t2;
    const blink = () => {
      t1 = setTimeout(() => {
        setFrame(4);
        t2 = setTimeout(() => {
          setFrame(0);
          blink();
        }, 140);
      }, 2200 + Math.random() * 2500);
    };
    blink();
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, [talking]);

  // Over the animation the portrait is shrunk to the text box's height so the two line up.
  const mugK = overlay ? 0.88 : 1;
  let w = Math.round(MUG.w * scale * mugK), h = Math.round(MUG.h * scale * mugK);
  if (fill) {
    // Filling the window: portrait and text box both as tall as the space (portrait at most ~40% of the width).
    const border = 3 * menuScale; // the portrait's border, top + bottom
    h = Math.max(10, Math.round(Math.min(fill.h - border, ((fill.w * 0.4) * MUG.h) / MUG.w)));
    w = Math.round((h * MUG.w) / MUG.h);
  }
  if (fill) {
    return (
      <div className="chipm-talk fill" style={{ '--s': menuScale, margin: FILL_PAD, width: fill.w, height: fill.h }}>
        <span
          className="chipm-mug"
          style={{ width: w, height: h, backgroundImage: `url(${MUG.src})`, backgroundSize: `${w * MUG.frames}px ${h}px`, backgroundPositionX: -frame * w }}
        />
        <div className="chipm-bubble" style={{ height: h + 3 * menuScale }}>
          <span className="chipm-speaker">LAN</span>
          <p ref={textRef}>
            {text.slice(0, shown)}
            {talking && <span className="chipm-caret">▌</span>}
          </p>
          {prompt}
        </div>
      </div>
    );
  }
  return (
    <div
      className={`chipm-talk ${side ? 'side' : ''} ${overlay && !side ? 'overlay' : ''}`}
      // Lots of room under the menu (tall windows): centre the window in that space instead of hugging the menu.
      // (Overlaid on the animation, the overlay container centres it instead.)
      style={{ '--s': scale, ...(!side && !overlay && { marginTop: Math.max(6 * scale, (room - (TALK_GAME_H - 6) * scale) / 2) }) }}
    >
      <span
        className="chipm-mug"
        style={{ width: w, height: h, backgroundImage: `url(${MUG.src})`, backgroundSize: `${w * MUG.frames}px ${h}px`, backgroundPositionX: -frame * w }}
      />
      <div className="chipm-bubble" style={{ height: overlay ? h + 4 : h }}> {/* +4: the portrait's border, so the two are the same height */}
        <span className="chipm-speaker">LAN</span>
        <p ref={textRef}>
          {text.slice(0, shown)}
          {talking && <span className="chipm-caret">▌</span>}
        </p>
        {prompt}
      </div>
    </div>
  );
}

// The chip rail: the chip menu's holder on the sidebar's left edge, shown with the menu (it slides in alongside it).
// Clicking it puts the menu away. RAIL = its size in screen px: width, how far the menu tucks under it, and the top
// cap above the menu.
export const RAIL = { w: 18, tuck: 4, top: 12, tab: 13 }; // tab = how far the pull tab sticks out (closed)

export function ChipRail({ open, onToggle }) {
  return (
    <button
      type="button"
      className={`chip-rail ${open ? 'open' : ''}`}
      style={{ width: RAIL.w }}
      title={open ? 'Close chip select (Alt+R)' : 'Chip select (Alt+R)'}
      aria-label="Chip select"
      aria-expanded={open}
      onClick={onToggle}
    >
      {/* Grey metal end caps, in the chip menu's colours (the top one lines up with the menu's holder bar). */}
      <span className="chip-rail-cap top" style={{ height: RAIL.top }} aria-hidden="true" />
      <span className="chip-rail-cap bottom" style={{ height: RAIL.top }} aria-hidden="true" />
    </button>
  );
}
