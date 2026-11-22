import { useEffect, useRef } from 'react';

// Subtle animated layer over the cyberworld background image:
//  - chunky pixel "data packets" drifting up along vertical lanes
//  - every few seconds a "circuit trace": a light pulse runs a right-angle path and ends in a node blink
//  - a slow scan band (CSS)
// Cheap on purpose: ~15fps, few dozen squares, paused when the tab is hidden or motion is reduced.
const FPS = 15;
const CELL = 4; // px per "pixel"
const COLORS = ['79,195,255', '62,224,110', '120,170,255'];

// circuit traces
const TRACE_COLORS = ['255,170,60', '79,195,255']; // warm orange (matches the city lights) / cyan
const TRACE_MAX = 2; // at most this many at once
const TRACE_GAP = [2500, 6000]; // ms between new traces
const TRACE_SPEED = 3; // cells per frame
const TRACE_TAIL = 14; // cells of fading trail behind the head

export default function CyberBackground() {
  const canvasRef = useRef(null);

  useEffect(() => {
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    let w = 0;
    let h = 0;
    let packets = [];
    let traces = [];
    let nextTrace = 0;

    const spawn = (anywhere) => {
      const lanes = Math.max(1, Math.floor(w / (CELL * 6)));
      return {
        x: Math.floor(Math.random() * lanes) * CELL * 6,
        y: anywhere ? Math.random() * h : h + Math.random() * 80,
        len: 2 + Math.floor(Math.random() * 6), // trail length in cells
        speed: 0.6 + Math.random() * 1.6, // px per frame-tick (scaled below)
        c: COLORS[Math.floor(Math.random() * COLORS.length)],
        a: 0.12 + Math.random() * 0.22,
      };
    };

    // A trace is a list of grid cells along a random right-angle path.
    const spawnTrace = () => {
      const gw = Math.floor(w / CELL);
      const gh = Math.floor(h / CELL);
      let x = Math.floor(Math.random() * gw);
      let y = Math.floor(Math.random() * gh);
      const cells = [[x, y]];
      let horiz = Math.random() < 0.5;
      const segs = 3 + Math.floor(Math.random() * 4);
      for (let s = 0; s < segs; s++) {
        const len = 8 + Math.floor(Math.random() * 30);
        const dir = Math.random() < 0.5 ? -1 : 1;
        for (let i = 0; i < len; i++) {
          if (horiz) x += dir;
          else y += dir;
          if (x < 0 || y < 0 || x >= gw || y >= gh) break;
          cells.push([x, y]);
        }
        horiz = !horiz;
      }
      return {
        cells,
        head: 0,
        c: TRACE_COLORS[Math.floor(Math.random() * TRACE_COLORS.length)],
        a: 0.35 + Math.random() * 0.2,
        end: 0, // frames since the head reached the end (node blink + fade)
      };
    };

    const resize = () => {
      w = canvas.width = Math.ceil(window.innerWidth / CELL) * CELL;
      h = canvas.height = Math.ceil(window.innerHeight / CELL) * CELL;
      const n = Math.round((w * h) / 38000); // density scales with screen area
      packets = Array.from({ length: Math.min(70, Math.max(18, n)) }, () => spawn(true));
      traces = [];
    };
    resize();
    window.addEventListener('resize', resize);

    const drawTrace = (t) => {
      const head = Math.min(t.head, t.cells.length - 1);
      const done = t.head >= t.cells.length - 1;
      const outFade = done ? Math.max(0, 1 - t.end / 18) : 1; // whole trace fades after finishing
      for (let i = Math.max(0, head - TRACE_TAIL); i <= head; i++) {
        const k = 1 - (head - i) / TRACE_TAIL; // 1 at head → 0 at tail end
        const [cx, cy] = t.cells[i];
        ctx.fillStyle = `rgba(${t.c},${(t.a * k * k * outFade).toFixed(3)})`;
        ctx.fillRect(cx * CELL, cy * CELL, CELL, CELL);
      }
      // bright head pixel while moving; a 3x3 node that blinks twice at the end
      const [hx, hy] = t.cells[head];
      if (!done) {
        ctx.fillStyle = `rgba(255,255,255,${(t.a * 0.9).toFixed(3)})`;
        ctx.fillRect(hx * CELL, hy * CELL, CELL, CELL);
      } else if (Math.floor(t.end / 3) % 2 === 0) {
        ctx.fillStyle = `rgba(${t.c},${(t.a * outFade).toFixed(3)})`;
        ctx.fillRect((hx - 1) * CELL, (hy - 1) * CELL, CELL * 3, CELL * 3);
      }
    };

    const draw = () => {
      ctx.clearRect(0, 0, w, h);
      for (const p of packets) {
        for (let i = 0; i < p.len; i++) {
          const y = Math.round(p.y / CELL) * CELL + i * CELL;
          const fade = 1 - i / p.len;
          ctx.fillStyle = `rgba(${p.c},${(p.a * fade).toFixed(3)})`;
          ctx.fillRect(p.x, y, CELL, CELL);
        }
      }
      for (const t of traces) drawTrace(t);
    };

    let raf = 0;
    let last = 0;
    const tick = (t) => {
      raf = requestAnimationFrame(tick);
      if (t - last < 1000 / FPS) return;
      const dt = Math.min(4, (t - last) / (1000 / FPS));
      last = t;
      for (let i = 0; i < packets.length; i++) {
        const p = packets[i];
        p.y -= p.speed * CELL * 0.5 * dt;
        if (p.y + p.len * CELL < 0) packets[i] = spawn(false);
      }
      if (t >= nextTrace && traces.length < TRACE_MAX) {
        traces.push(spawnTrace());
        nextTrace = t + TRACE_GAP[0] + Math.random() * (TRACE_GAP[1] - TRACE_GAP[0]);
      }
      for (const tr of traces) {
        if (tr.head < tr.cells.length - 1) tr.head += TRACE_SPEED;
        else tr.end++;
      }
      traces = traces.filter((tr) => tr.end < 18);
      draw();
    };

    const onVis = () => {
      cancelAnimationFrame(raf);
      if (!document.hidden && !reduced) raf = requestAnimationFrame(tick);
    };
    draw();
    onVis();
    document.addEventListener('visibilitychange', onVis);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', resize);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, []);

  return (
    <div className="cyber-bg" aria-hidden="true">
      <canvas ref={canvasRef} className="cyber-bg-canvas" />
      <div className="cyber-bg-scan" />
    </div>
  );
}
