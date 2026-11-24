import { useEffect, useRef, useState } from 'react';
import { baseName } from '../api.js';

// Battle-Network "Custom" chip menu, opened from the custom gauge. Drawn from the chip_menu screenshot
// (public/status/chip_menu.png, 150x202 game px) with chip icons dropped into the CHIP SELECT slots.
// It sits over the sidebar, flush with its top, exactly as wide as it: game px are scaled by
// width / MENU_W (App keeps the sidebar at least MIN_WIDTH wide while it's open).
//
// Chips: the top row (5) = the workspace repos; the bottom row (3) = Claude skills. Pick a skill and one
// or more repos (they queue in the right column), then OK runs the skill on each repo (onRun).
export const MENU_W = 150;
export const MIN_WIDTH = MENU_W * 2; // 2x minimum keeps the pixel art clean
const MENU = { src: '/status/chip_menu.png?v=4', w: MENU_W, h: 202, topPad: 4, cornerR: 2.5 }; // 4 empty rows on top; bottom corner radius (game px)
const ICONS = { src: '/status/chip_icons.png?v=1', size: 15, count: 64 }; // native 15x15 icons
const ARTS = { src: '/status/chip_arts.png?v=1', w: 70, h: 60, count: 17 };

// Game-px positions inside the menu image.
const REPO_SLOTS = [[14, 137], [34, 137], [54, 137], [74, 137], [94, 137]];
const SKILL_SLOTS = [[14, 167], [34, 167], [54, 167]];
const QUEUE_SLOTS = [[124, 37], [124, 57], [124, 77], [124, 97], [124, 117]];
const ART_WINDOW = { x: 10, y: 15, w: 92, h: 99 }; // the black BATTLE CHIP window; art fills it
const OK_BTN = { x: 116, y: 145, w: 30, h: 24 };

// Skill chips (bottom row). `skill` = the slash command run in Claude Code.
export const SKILL_CHIPS = [
  { id: 'skill:review-mega', kind: 'skill', skill: 'review-mega', name: 'MegaReview', icon: 9, art: 5, code: 'M' }, // AreaGrab chip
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
        left: px(ART_WINDOW.x), top: px(ART_WINDOW.y), width: px(ART_WINDOW.w), height: px(ART_WINDOW.h),
        backgroundImage: `url(${ARTS.src})`,
        backgroundSize: `${px(cw * ARTS.count)}px ${px(ch)}px`,
        backgroundPosition: `${-px(chip.art * cw + (cw - ART_WINDOW.w) / 2)}px ${-px((ch - ART_WINDOW.h) / 2)}px`,
      }}
    />
  );
}

export default function ChipMenu({ open, onClose, onRun, width, projects = [] }) {
  const [skill, setSkill] = useState(null); // skill chip id
  const [repos, setRepos] = useState([]); // repo chip ids, in order
  const [hover, setHover] = useState(null);
  const ref = useRef(null);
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
  const talkRoom = sidebarH - px(MENU.h - MENU.topPad);

  const repoChips = projects.slice(0, REPO_SLOTS.length).map((p, i) => ({
    id: `repo:${p.path}`, kind: 'repo', path: p.path, name: p.name || baseName(p.path),
    code: (p.name || baseName(p.path) || '?')[0].toUpperCase(), ...REPO_LOOKS[i % REPO_LOOKS.length],
  }));
  const all = [...repoChips, ...SKILL_CHIPS];
  const byId = (id) => all.find((c) => c.id === id);

  // Keyboard (latest handler, so it sees current chips/queue): a chip's code letter picks it like a click,
  // Enter = OK, Esc closes. Captured so letters don't also type into the editor.
  const keyRef = useRef(null);
  keyRef.current = (e) => {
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
    const onKey = (e) => keyRef.current?.(e);
    // Clicks on the gauge (toggles it) or the sidebar resizer don't count as "outside".
    const onDown = (e) => ref.current && !ref.current.contains(e.target) && !e.target.closest('.cg, .resizer-x') && onClose();
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('mousedown', onDown, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('mousedown', onDown, true);
    };
  }, [open, onClose]);

  if (!open) return null;
  const queue = [skill, ...repos].filter(Boolean);
  const shown = byId(hover) || byId(queue[queue.length - 1]);
  const pick = (chip) => {
    if (chip.kind === 'skill') setSkill((s) => (s === chip.id ? null : chip.id));
    else setRepos((r) => (r.includes(chip.id) ? r.filter((x) => x !== chip.id) : r.length < MAX_REPOS ? [...r, chip.id] : r));
  };
  const ready = skill && repos.length > 0;
  const ok = () => {
    if (!ready) return;
    const s = byId(skill);
    onRun?.(repos.map((r) => ({ skill: s.skill, skillName: s.name, path: byId(r).path, repo: byId(r).name })));
    onClose();
  };
  const text = Math.round(px(5));

  const slot = (chip, [x, y], extra = '') => (
    <button
      key={chip.id + extra}
      className={`chipm-slot ${extra} ${!extra && queue.includes(chip.id) ? 'used' : ''}`}
      style={{ left: px(x - 1), top: px(y - 1) }}
      title={chip.kind === 'skill' ? `${chip.name}: Claude skill /${chip.skill}` : `${chip.name}\n${chip.path}`}
      onMouseEnter={() => setHover(chip.id)}
      onMouseLeave={() => setHover(null)}
      onClick={() => pick(chip)}
    >
      <Icon chip={chip} px={px} />
      {!extra && <span className="chipm-code" style={{ top: px(19), lineHeight: `${px(7)}px`, fontSize: text }}>{chip.code}</span>}
    </button>
  );

  // What Lan says in the dialogue window under the menu (reacts to the picks).
  const sk = byId(skill);
  const names = repos.map((r) => byId(r).name).join(', ');
  const line = ready
    ? `${sk.name} on ${names}! Hit OK and let's jack in!`
    : sk
      ? `${sk.name} loaded! Which repo should we run it on?`
      : repos.length
        ? `Target locked: ${names}. Now pick a skill chip!`
        : 'Pick a skill chip, then a repo to run it on!';
  const r = px(MENU.cornerR);

  return (
    <div className="chipm" ref={ref} role="dialog" aria-label="Chip select" style={{ width }}>
      {/* The art's 4 empty top rows are cropped off, so the frame's corners can be rounded (all but the
          top-left, which the art already rounds). */}
      <div className="chipm-frame" style={{ height: px(MENU.h - MENU.topPad), borderRadius: `0 ${r}px ${r}px ${r}px` }}>
        <div className="chipm-inner" style={{ top: -px(MENU.topPad), width, height: px(MENU.h), backgroundImage: `url(${MENU.src})` }}>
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
      <NaviTalk text={line} scale={scale} room={talkRoom} />
    </div>
  );
}

// Dialogue window: Lan's mugshot (public/status/mugshot_1.png: 5 cells of 51x61; 0 = mouth closed,
// 1-2 = mouth open, 4 = eyes closed) next to a text box. The text types out while his mouth moves; when it
// finishes he rests (mouth closed) and blinks now and then.
const MUG = { src: '/status/mugshot_1.png?v=1', w: 51, h: 61, frames: 5 };
const TALK = [0, 1, 2, 1]; // mouth cycle while talking
const TALK_MS = 110;
const TYPE_MS = 28;

// Game px of height the window needs at a given scale: top margin 6 + portrait 61 + borders ~4 + bottom gap 4.
const TALK_GAME_H = 6 + MUG.h + 4 + 4;
const TALK_MIN_SCALE = 0.75; // below this it moves beside the menu instead
function NaviTalk({ text, scale: menuScale, room }) {
  // Under the menu at the menu's scale when there's room; shrunk to fit the height left if it's a bit
  // short; and if there's no real room (small windows) it moves beside the menu, over the dimmed editor.
  const fitScale = room > 0 ? Math.min(menuScale, room / TALK_GAME_H) : 0;
  const side = fitScale < TALK_MIN_SCALE;
  const scale = side ? Math.min(menuScale, 2) : fitScale;  const [shown, setShown] = useState(0); // characters typed so far
  const [frame, setFrame] = useState(0);
  const talking = shown < text.length;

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

  const w = Math.round(MUG.w * scale), h = Math.round(MUG.h * scale);
  return (
    <div
      className={`chipm-talk ${side ? 'side' : ''}`}
      // Lots of room under the menu (tall windows): centre the window in that space instead of hugging the menu.
      style={{ '--s': scale, ...(!side && { marginTop: Math.max(6 * scale, (room - (TALK_GAME_H - 6) * scale) / 2) }) }}
    >
      <span
        className="chipm-mug"
        style={{ width: w, height: h, backgroundImage: `url(${MUG.src})`, backgroundSize: `${w * MUG.frames}px ${h}px`, backgroundPositionX: -frame * w }}
      />
      <div className="chipm-bubble" style={{ minHeight: h }}>
        <span className="chipm-speaker">LAN</span>
        <p>
          {text.slice(0, shown)}
          {talking && <span className="chipm-caret">▌</span>}
        </p>
      </div>
    </div>
  );
}
