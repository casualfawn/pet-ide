import { useEffect, useRef, useState } from 'react';

// "Jack-in" splash shown on page load. ~2.4s; any key or click skips it.
// Timeline (also driven by CSS animation delays in styles.css → .boot-*):
//   0.00  PET boots, screen flickers on
//   0.25  system lines type in
//   0.85  "JACK IN!" slams in
//   1.35  "MEGAMAN.EXE, EXECUTE!"
//   1.90  beam flash, overlay wipes away
const TOTAL_MS = 2450;
const EXIT_MS = 1900;

const LINES = ['PET OS ......... OK', 'LINK SIGNAL .... OK', 'NAVI SYNC ...... 100%'];

export default function BootScreen({ onDone }) {
  const [leaving, setLeaving] = useState(false);
  const doneRef = useRef(false);

  useEffect(() => {
    const finish = () => {
      if (doneRef.current) return;
      doneRef.current = true;
      onDone();
    };
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const tLeave = setTimeout(() => setLeaving(true), reduced ? 600 : EXIT_MS);
    const tDone = setTimeout(finish, reduced ? 900 : TOTAL_MS);
    const skip = (e) => {
      e.preventDefault();
      e.stopPropagation();
      setLeaving(true);
      setTimeout(finish, 220);
    };
    window.addEventListener('keydown', skip, true);
    window.addEventListener('mousedown', skip, true);
    return () => {
      clearTimeout(tLeave);
      clearTimeout(tDone);
      window.removeEventListener('keydown', skip, true);
      window.removeEventListener('mousedown', skip, true);
    };
  }, [onDone]);

  return (
    <div className={`boot ${leaving ? 'boot-leaving' : ''}`} role="presentation">
      <div className="boot-grid" />
      <div className="boot-center">
        <div className="boot-pet">
          <img src="/status/pet_icon.png" alt="" />
          <img className="boot-pet-lit" src="/status/pet_icon_lit.png" alt="" />
        </div>
        <div className="boot-lines">
          {LINES.map((l, i) => (
            <div key={l} className="boot-line" style={{ '--i': i }}>
              {l}
            </div>
          ))}
        </div>
        <div className="boot-jack">
          <span className="boot-jack-text" data-text="JACK IN!">JACK IN!</span>
          <span className="boot-streak" />
        </div>
        <div className="boot-exe">
          MEGAMAN<span className="boot-dot">.</span>EXE, <b>EXECUTE!</b>
        </div>
      </div>
      <div className="boot-beam" />
      <div className="boot-skip">PRESS ANY KEY</div>
    </div>
  );
}
