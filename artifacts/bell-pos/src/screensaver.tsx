import { useBrand } from '@/brand';
import { useEffect, useState } from 'react';
import { version } from '../package.json';

const IDLE_MS = 10_000;
const SWING_INTERVAL_MS = 15_000;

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
  const [swingCount, setSwingCount] = useState(0);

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
    return () => window.clearInterval(clock);
  }, [idle]);

  useEffect(() => {
    if (!idle) return;
    let repeat: number | undefined;
    const firstSwing = window.setTimeout(() => {
      setSwingCount((count) => count + 1);
      repeat = window.setInterval(() => setSwingCount((count) => count + 1), SWING_INTERVAL_MS);
    }, Math.random() * SWING_INTERVAL_MS);
    return () => {
      window.clearTimeout(firstSwing);
      if (repeat !== undefined) window.clearInterval(repeat);
    };
  }, [idle]);

  if (!idle) return null;
  // Waking on click (not pointer down) keeps the tap from pressing a button underneath.
  return <div className="screensaver" data-testid="screensaver" role="button" aria-label="Wake terminal" onClick={() => setIdle(false)}>
    <div className="screensaver-lockup" role="img" aria-label="Bell">
      <img key={swingCount} className={`screensaver-bell${swingCount ? ' swinging' : ''}`} src="/bell-mark.png" alt="" />
      {storeLogo
        ? <img className="screensaver-store-logo" src={storeLogo} alt="" />
        : <span className="screensaver-wordmark" aria-hidden="true" />}
    </div>
    <div className="screensaver-info" data-testid="screensaver-info">
      <span>{dateText(now)}</span>
      <span aria-hidden="true">·</span>
      <strong>{timeText(now)}</strong>
      <span aria-hidden="true">·</span>
      <span>Bell POS v{version} · {terminal}</span>
    </div>
  </div>;
}
