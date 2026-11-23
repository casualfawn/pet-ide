import { useEffect, useState } from 'react';

// Battle-Network custom gauge for the top bar, from public/status/custom_gauge.png (cut from the
// customgague_mm2 screenshot): 4 cells of 181x21 px. Cell 0 = empty gauge; cells 1-3 = the "full"
// animation. While charging, a green bar grows inside the empty gauge's window.
const SHEET = { src: '/status/custom_gauge.png?v=2', cellW: 301, cellH: 21, frames: 4 }; // widened: 10px segments repeated each side
const WINDOW = { left: 11, top: 11, width: 279, height: 6 }; // the gauge's inner window (cell px)
const FILL = '#00f800'; // same green as the sheet's full frames
const FULL_FRAME_MS = 260; // speed of the full animation (cells 1-3)

// Demo until it's wired to tests / CI: charges over CHARGE_MS, full until clicked, then recharges.
const CHARGE_MS = 12000;

export default function CustomGauge({ value = null, title }) {
  const driven = value != null;
  const [demo, setDemo] = useState(0); // 0..1 ambient charge
  const [run, setRun] = useState(0);
  const level = driven ? Math.max(0, Math.min(1, value)) : demo;
  const full = level >= 1;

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
  }, [driven, run]);

  // Full: loop cells 1-3.
  const [fullFrame, setFullFrame] = useState(1);
  useEffect(() => {
    if (!full) return;
    const t = setInterval(() => setFullFrame((f) => (f % 3) + 1), FULL_FRAME_MS);
    return () => clearInterval(t);
  }, [full]);

  const cell = full ? fullFrame : 0;
  const fillW = Math.round(level * WINDOW.width); // whole pixels, like the sprite
  return (
    <button
      className={`cg ${full ? 'cg-full' : ''}`}
      title={title || (full ? 'Custom gauge full' : `Custom gauge ${Math.round(level * 100)}%`)}
      onClick={() => !driven && full && setRun((r) => r + 1)}
      style={{ width: SHEET.cellW, height: SHEET.cellH }}
    >
      <span className="cg-sprite" style={{ backgroundImage: `url(${SHEET.src})`, backgroundPositionX: -cell * SHEET.cellW }} />
      {!full && fillW > 0 && (
        <span className="cg-fill" style={{ left: WINDOW.left, top: WINDOW.top, height: WINDOW.height, width: fillW, background: FILL }} />
      )}
    </button>
  );
}
