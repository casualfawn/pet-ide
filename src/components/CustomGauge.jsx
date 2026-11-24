import { useEffect, useLayoutEffect, useState } from 'react';

// Battle-Network custom gauge for the top bar, from public/status/custom_gauge.png (cut from the
// customgague_mm2 screenshot): 4 cells of 181x21 px. Cell 0 = empty gauge; cells 1-3 = the "full"
// animation (3 = solid bar, the resting frame).
// Any width: each frame is drawn as 5 pieces - left cap, a repeating 10px bar segment, the centre label,
// another repeating segment, right cap - so the pixels and the square pattern stay exact.
// Charging: a green bar grows inside the window. Full: animates for FULL_ANIM_MS, then rests; hovering
// replays it. Clicking opens the chip menu (onOpen).
const SHEET = { src: '/status/custom_gauge.png?v=4', cellW: 181, cellH: 21 };
const PIECES = { left: [0, 18], tileL: [18, 28], center: [28, 140], tileR: [140, 150], right: [150, 181] };
const TILE = 10;
const WINDOW = { left: 11, top: 11, baseWidth: 159, height: 6 }; // inner window at the base width
const FILL = '#00f800'; // same green as the sheet's full frames
const FULL_FRAME_MS = 140; // speed of the full animation
const FULL_ANIM_MS = 3000; // how long it animates on becoming full, before resting
const REST_FRAME = 3;
const MIN_W = 341;
const MAX_W = 381; // centred mode's widest (tried 461 and 560; raise it for a longer gauge)
const GAP = 40; // keep at least this much clear of the PET

// Demo until it's wired to tests / CI: charges over CHARGE_MS; `recharge` changing restarts it.
const CHARGE_MS = 12000;

// Placement (trial): 'left' = starts LEFT_GAP after the PET, LEFT_W wide (ends before the background's
// tower); 'center' = centred in the header, as wide as fits beside the PET (up to MAX_W).
const ALIGN = 'center';
const LEFT_W = 461;
const LEFT_GAP = 16; // 'left' mode: distance from the PET

// Gauge width (snapped so each side gets whole 10px segments) and its left edge within the top bar.
function useGaugeLayout() {
  const [layout, setLayout] = useState({ width: MIN_W, left: null });
  useLayoutEffect(() => {
    const snap = (target) => SHEET.cellW + Math.floor((Math.max(MIN_W, target) - SHEET.cellW) / (2 * TILE)) * 2 * TILE;
    const measure = () => {
      const bar = document.querySelector('.topbar')?.getBoundingClientRect();
      const pet = document.querySelector('.pet-wrap')?.getBoundingClientRect();
      if (!bar || !pet) return;
      if (ALIGN === 'left') {
        setLayout({ width: snap(LEFT_W), left: Math.round(pet.right - bar.left + LEFT_GAP) });
      } else {
        const room = 2 * (bar.left + bar.width / 2 - pet.right - GAP);
        setLayout({ width: snap(Math.min(MAX_W, room)), left: null });
      }
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, []);
  return layout;
}

export default function CustomGauge({ value = null, title, onOpen, recharge = 0 }) {
  const driven = value != null;
  const [demo, setDemo] = useState(0); // 0..1 ambient charge
  const level = driven ? Math.max(0, Math.min(1, value)) : demo;
  const full = level >= 1;
  const { width, left } = useGaugeLayout();
  const tiles = (width - SHEET.cellW) / 2; // px of repeated segment on each side

  // Ambient charge (only when nothing drives the gauge).
  useEffect(() => {
    if (driven) return;
    const t0 = performance.now();
    let raf;
    const tick = (now) => {
      const v = Math.min(1, (now - t0) / CHARGE_MS);
      setDemo(v);
      if (v < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [driven, recharge]);

  // Full: animate cells 1-3 for a few seconds after filling, and while hovered; otherwise rest.
  const [burst, setBurst] = useState(false);
  const [hovered, setHovered] = useState(false);
  useEffect(() => {
    if (!full) return;
    setBurst(true);
    const t = setTimeout(() => setBurst(false), FULL_ANIM_MS);
    return () => clearTimeout(t);
  }, [full]);
  const animating = full && (burst || hovered);
  const [frame, setFrame] = useState(1);
  useEffect(() => {
    if (!animating) return;
    setFrame(1);
    const t = setInterval(() => setFrame((f) => (f % 3) + 1), FULL_FRAME_MS);
    return () => clearInterval(t);
  }, [animating]);

  const cell = !full ? 0 : animating ? frame : REST_FRAME;
  const piece = ([a, b]) => ({
    width: b - a,
    backgroundImage: `url(${SHEET.src})`,
    backgroundRepeat: 'no-repeat',
    backgroundPosition: `${-(cell * SHEET.cellW + a)}px 0`,
  });
  const windowW = WINDOW.baseWidth + 2 * tiles;
  const fillW = Math.round(level * windowW); // whole pixels, like the sprite
  return (
    <button
      className={`cg ${full ? 'cg-full' : ''}`}
      title={title || (full ? 'Custom gauge full: open chip select (Alt+R)' : `Custom gauge ${Math.round(level * 100)}%: open chip select (Alt+R)`)}
      onClick={() => onOpen?.()}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      style={{ width, height: SHEET.cellH, ...(left != null && { left, transform: 'translateY(calc(-50% + 2px))' }) }}
    >
      <span className="cg-row">
        <span className="cg-piece" style={piece(PIECES.left)} />
        <Tile seg={PIECES.tileL} w={tiles} cell={cell} />
        <span className="cg-piece" style={piece(PIECES.center)} />
        <Tile seg={PIECES.tileR} w={tiles} cell={cell} />
        <span className="cg-piece" style={piece(PIECES.right)} />
      </span>
      {!full && fillW > 0 && (
        <span className="cg-fill" style={{ left: WINDOW.left, top: WINDOW.top, height: WINDOW.height, width: fillW, background: FILL }} />
      )}
    </button>
  );
}

// A run of the 10px segment, `w` px long (a multiple of 10): one span per segment, each showing the
// segment from this cell, so the pattern is exact.
function Tile({ seg: [a], w, cell }) {
  const n = Math.round(w / TILE);
  if (n <= 0) return null;
  return Array.from({ length: n }, (_, i) => (
    <span
      key={i}
      className="cg-piece"
      style={{ width: TILE, backgroundImage: `url(${SHEET.src})`, backgroundRepeat: 'no-repeat', backgroundPosition: `${-(cell * SHEET.cellW + a)}px 0` }}
    />
  ));
}
