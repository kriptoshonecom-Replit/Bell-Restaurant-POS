import { useBrand } from '@/brand';
import { useEffect, useRef, useState } from 'react';
import { version } from '../package.json';

const IDLE_MS = 10_000;
const SPEED = 110; // pixels per second

const dateText = (now: Date) => now.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
const timeText = (now: Date) => now.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });

/** The screensaver's date and time, for the foot of the welcome screen. */
export function WelcomeClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const clock = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(clock);
  }, []);
  return <span data-testid="welcome-clock">{dateText(now)} · <strong>{timeText(now)}</strong></span>;
}

/** Covers a locked or signed-out terminal after a short idle spell. A tap or key wakes it. */
export function Screensaver({ terminal }: { terminal: string }) {
  const storeLogo = useBrand()?.logo;
  const [idle, setIdle] = useState(false);
  const [now, setNow] = useState(() => new Date());
  const logo = useRef<HTMLImageElement>(null);

  useEffect(() => {
    let timer = window.setTimeout(() => setIdle(true), IDLE_MS);
    const restart = () => { window.clearTimeout(timer); timer = window.setTimeout(() => setIdle(true), IDLE_MS); };
    // Keys also reach the screen underneath, so a card swipe wakes and signs in at once.
    const key = () => { setIdle(false); restart(); };
    window.addEventListener('keydown', key, true);
    window.addEventListener('pointerdown', restart, true);
    window.addEventListener('pointermove', restart, true);
    // A click on the screensaver restarts the countdown through the pointer events above.
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('pointerdown', restart, true);
      window.removeEventListener('pointermove', restart, true);
    };
  }, []);

  useEffect(() => {
    if (!idle) return;
    setNow(new Date());
    const clock = window.setInterval(() => setNow(new Date()), 1000);
    // Keeps the logo clear of the information line at the bottom.
    const footer = 50;
    let x = Math.random() * Math.max(0, window.innerWidth - 220);
    let y = Math.random() * Math.max(0, window.innerHeight - footer - 100);
    const angle = () => (25 + Math.random() * 40) * (Math.PI / 180);
    let dx = Math.cos(angle()) * (Math.random() < 0.5 ? -1 : 1);
    let dy = Math.sin(angle()) * (Math.random() < 0.5 ? -1 : 1);
    let last = performance.now();
    let frame = requestAnimationFrame(function move(time) {
      const element = logo.current;
      if (element) {
        const step = (SPEED * Math.min(time - last, 50)) / 1000;
        const maxX = window.innerWidth - element.offsetWidth;
        const maxY = window.innerHeight - footer - element.offsetHeight;
        x += dx * step;
        y += dy * step;
        // Each edge sends it back at a slightly different angle.
        if (x <= 0 || x >= maxX) { x = Math.min(Math.max(x, 0), maxX); const a = angle(); dx = Math.cos(a) * (x <= 0 ? 1 : -1); dy = Math.sin(a) * Math.sign(dy); }
        if (y <= 0 || y >= maxY) { y = Math.min(Math.max(y, 0), maxY); const a = angle(); dy = Math.sin(a) * (y <= 0 ? 1 : -1); dx = Math.cos(a) * Math.sign(dx); }
        element.style.transform = `translate(${x}px, ${y}px)`;
      }
      last = time;
      frame = requestAnimationFrame(move);
    });
    return () => { window.clearInterval(clock); cancelAnimationFrame(frame); };
  }, [idle]);

  if (!idle) return null;
  // Waking on click (not pointer down) keeps the tap from pressing a button underneath.
  return <div className="screensaver" data-testid="screensaver" role="button" aria-label="Wake terminal" onClick={() => setIdle(false)}>
    <img ref={logo} src={storeLogo ?? '/bell-logo.png'} alt="Bell" />
    <div className="screensaver-info" data-testid="screensaver-info">
      <span>{dateText(now)}</span>
      <span aria-hidden="true">·</span>
      <strong>{timeText(now)}</strong>
      <span aria-hidden="true">·</span>
      <span>Bell POS v{version} · {terminal}</span>
    </div>
  </div>;
}
