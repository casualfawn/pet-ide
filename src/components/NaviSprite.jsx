import { useEffect, useRef, useState } from 'react';

// Bump ?v= whenever a strip is re-cut, so browsers don't keep a stale copy (wrong cells = wrong size).
// Sprite strips cut from the source sheets (public/sprites): equal-width cells, transparent background,
// frames aligned to each other. `left`/`bottom` = source px from the cell's bottom-left corner to the
// navi's back foot, so every sheet plants him on the same spot. `scale` = on-screen size per variant
// (the rips come at different resolutions).
const VARIANTS = {
  megaman: {
    scale: 0.7,
    dashMs: [100, 70], // per frame: dash in, dash out
    sheets: {
      dash: { src: '/sprites/dash_1.png?v=4', cellW: 106, cellH: 119, frames: 4, left: 12, bottom: 14 },
      buster: { src: '/sprites/buster_1.png?v=4', cellW: 144, cellH: 86, frames: 5, left: 0, bottom: 0 },
      sword: { src: '/sprites/sword_1.png?v=4', cellW: 134, cellH: 107, frames: 7, left: 8, bottom: 0 },
      throw: { src: '/sprites/throw_1.png?v=1', cellW: 107, cellH: 97, frames: 5, left: 14, bottom: 0 },
    },
    // Thrown on throw frame 3: leaves the hand (source px right of / above the back foot on the throw
    // sheet), arcs dist screen px to the right and lands on the floor, spinning through its frames
    // (spinMs each), then bursts into `boom` (centred on the bomb, frames centred in their cells).
    bomb: {
      src: '/sprites/throw_1_bomb.png?v=1', cellW: 25, cellH: 29, frames: 3, scale: 0.75,
      hand: [92, 48], dist: 120, peak: 40, flightMs: 380, spinMs: 60,
      // Flashes through its frames (frameMs each, cycling) for flashMs.
      boom: { src: '/sprites/throw_1_explosion.png?v=1', cellW: 90, cellH: 90, frames: 4, scale: 0.6, frameMs: 50, flashMs: 1000 },
    },
  },
  // Shadow cross fusion: a single streak frame for the dash (quicker), same buster/sword shape.
  shadow: {
    scale: 0.57,
    dashMs: [70, 70],
    sheets: {
      dash: { src: '/sprites/dash_1_shadow.png?v=1', cellW: 111, cellH: 127, frames: 2, left: 22, bottom: 0 },
      buster: { src: '/sprites/buster_1_shadow.png?v=1', cellW: 205, cellH: 111, frames: 5, left: 20, bottom: 0 },
      sword: { src: '/sprites/sword_1_shadow.png?v=1', cellW: 217, cellH: 157, frames: 7, left: 32, bottom: 0 },
    },
  },
  // Colonel cross fusion: a single streak frame for the dash, 6-frame sword.
  colonel: {
    scale: 0.72,
    dashMs: [70, 70],
    sheets: {
      dash: { src: '/sprites/dash_1_col.png?v=1', cellW: 68, cellH: 105, frames: 2, left: 4, bottom: 4 },
      buster: { src: '/sprites/buster_1_col.png?v=1', cellW: 129, cellH: 83, frames: 5, left: 0, bottom: 0 },
      sword: { src: '/sprites/sword_1_col.png?v=1', cellW: 133, cellH: 108, frames: 6, left: 15, bottom: 0 },
    },
  },
};
// Preload so the first swap to another sheet doesn't blink.
for (const v of Object.values(VARIANTS)) for (const s of [...Object.values(v.sheets), v.bomb, v.bomb?.boom].filter(Boolean)) new Image().src = s.src;

// Testing: which variant shows, and the loop (replays after LOOP_GAP_MS with him gone; 0 = no loop),
// cycling through LOOP_SEQS.
const VARIANT = 'megaman';
const LOOP_GAP_MS = 1000;
const LOOP_SEQS = ['throw'];

const f = (sheet, i, ms) => ({ sheet, i, ms });
const range = (a, b) => Array.from({ length: b - a + 1 }, (_, k) => a + k);

function sequences(v) {
  const n = v.sheets.dash.frames;
  const [inMs, outMs] = v.dashMs;
  const DASH_IN = range(0, n - 1).reverse().map((i) => f('dash', i, inMs)); // streak -> stand
  // The reverse. Starts at frame 1 (the stand before it already shows frame 0).
  const DASH_OUT = range(1, n - 1).map((i) => f('dash', i, outMs));
  const STAND = (ms) => [f('dash', 0, ms)];
  // Buster: frame 0, then frames 1-4 four times.
  const BUSTER = [f('buster', 0, 120), ...Array.from({ length: 4 }, () => range(1, 4).map((i) => f('buster', i, 70))).flat()];
  // Sword: one quick swing through all its frames, holding the follow-through a moment.
  const last = v.sheets.sword.frames - 1;
  const SWORD = [...range(0, last - 1).map((i) => f('sword', i, 50)), f('sword', last, 160)];
  // Throw: wind-up, release on frame 3 (the bomb launches), follow-through.
  const THROW = v.sheets.throw && [f('throw', 0, 90), f('throw', 1, 90), f('throw', 2, 90), { ...f('throw', 3, 110), event: 'throw' }, f('throw', 4, 300)];
  return {
    dash: [...DASH_IN, ...STAND(1600), ...DASH_OUT],
    buster: [...DASH_IN, ...STAND(500), ...BUSTER, ...STAND(1000), ...DASH_OUT], // pause after landing, idle before leaving
    sword: [...DASH_IN, ...STAND(500), ...SWORD, ...STAND(1000), ...DASH_OUT],
    ...(THROW && { throw: [...DASH_IN, ...STAND(500), ...THROW, ...STAND(1000), ...DASH_OUT] }),
  };
}
const SEQ = Object.fromEntries(Object.entries(VARIANTS).map(([k, v]) => [k, sequences(v)]));

// Opening the panel plays the dash; `fire` changing (Enter in the terminal) plays the buster.
// While testing (LOOP_GAP_MS) the panel loops LOOP_SEQS instead; an Enter plays the buster, then the loop resumes.
export default function NaviSprite({ fire = 0, variant = VARIANT }) {
  const [frame, setFrame] = useState(null); // null = not on screen
  const timer = useRef(null);
  const loopIdx = useRef(0);
  const seqs = SEQ[variant] || SEQ.megaman;
  const v = VARIANTS[variant] || VARIANTS.megaman;

  // Thrown bomb / its explosion: { kind: 'bomb' | 'boom', x, y, i } relative to the back foot
  // (screen px; x = centre, y = bottom of the bomb). null = none.
  const [bombAt, setBombAt] = useState(null);
  const raf = useRef(0);
  const launchBomb = () => {
    const b = v.bomb;
    if (!b) return;
    cancelAnimationFrame(raf.current);
    const x0 = b.hand[0] * v.scale, y0 = b.hand[1] * v.scale;
    const t0 = performance.now();
    const tick = (now) => {
      const ms = now - t0;
      if (ms < b.flightMs) {
        const t = ms / b.flightMs;
        // Straight line from hand to floor plus a parabolic hump.
        setBombAt({ kind: 'bomb', x: x0 + b.dist * t, y: y0 * (1 - t) + 4 * b.peak * t * (1 - t), i: Math.floor(ms / b.spinMs) % b.frames });
      } else {
        // Landed: burst where it touched down, flashing between its frames, then nothing.
        const since = ms - b.flightMs;
        if (since >= b.boom.flashMs) {
          setBombAt(null);
          return;
        }
        setBombAt({ kind: 'boom', x: x0 + b.dist, y: 0, i: Math.floor(since / b.boom.frameMs) % b.boom.frames });
      }
      raf.current = requestAnimationFrame(tick);
    };
    raf.current = requestAnimationFrame(tick);
  };

  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    // Variants without a sequence (e.g. no throw sheet) fall back to the buster.
    const nextLoop = () => seqs[LOOP_SEQS[loopIdx.current++ % LOOP_SEQS.length]] || seqs.buster;
    let seq = fire ? seqs.buster : LOOP_GAP_MS ? nextLoop() : seqs.dash;
    const play = () => {
      let k = 0;
      const step = () => {
        if (k >= seq.length) {
          setFrame(null);
          cancelAnimationFrame(raf.current);
          setBombAt(null);
          if (LOOP_GAP_MS) {
            seq = nextLoop();
            timer.current = setTimeout(play, LOOP_GAP_MS);
          }
          return;
        }
        const fr = seq[k++];
        if (k === 1) {
          cancelAnimationFrame(raf.current);
          setBombAt(null);
        }
        if (fr.event === 'throw') launchBomb();
        setFrame(fr);
        timer.current = setTimeout(step, fr.ms);
      };
      step();
    };
    play();
    return () => {
      clearTimeout(timer.current);
      cancelAnimationFrame(raf.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fire, seqs]);

  if (!frame) return null;
  const s = v.sheets[frame.sheet];
  // Bomb or explosion sprite; the explosion is centred on the bomb's middle.
  const fx = bombAt && (bombAt.kind === 'boom' ? v.bomb.boom : v.bomb);
  const bw = fx && Math.round(fx.cellW * fx.scale), bh = fx && Math.round(fx.cellH * fx.scale);
  const fxBottom = bombAt && (bombAt.kind === 'boom' ? Math.round((v.bomb.cellH * v.bomb.scale) / 2 - bh / 2) : Math.round(bombAt.y));
  const w = Math.round(s.cellW * v.scale);
  const h = Math.round(s.cellH * v.scale);
  return (
    <div className="navi-sprite" aria-hidden="true">
      <div
        className="navi-frames"
        style={{
          width: w,
          height: h,
          marginLeft: -Math.round(s.left * v.scale),
          marginBottom: -Math.round(s.bottom * v.scale),
          backgroundImage: `url(${s.src})`,
          backgroundSize: `${w * s.frames}px ${h}px`,
          backgroundPositionX: -frame.i * w,
        }}
      />
      {bombAt && (
        <div
          className="navi-bomb"
          style={{
            width: bw,
            height: bh,
            left: Math.round(bombAt.x - bw / 2),
            bottom: fxBottom,
            backgroundImage: `url(${fx.src})`,
            backgroundSize: `${bw * fx.frames}px ${bh}px`,
            backgroundPositionX: -bombAt.i * bw,
          }}
        />
      )}
    </div>
  );
}
