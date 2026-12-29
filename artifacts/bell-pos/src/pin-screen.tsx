// The centred Bell sign-in with a dial pad, matching the staff sign-in on the terminal.
import { useEffect, useState } from 'react';
import { ArrowLeft, Moon, Radio, Sun } from 'lucide-react';
import { useBrand } from '@/brand';

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'clear', '0', 'enter'];

export function PinScreen({ eyebrow, title, instruction, min, max, card = false, dark, themeControl, busy, error, onSubmit, testId }: {
  eyebrow: string; title: string; instruction: string; min: number; max: number;
  /** Also take a staff card from a keyboard wedge reader, which types letters too. */
  card?: boolean;
  dark: boolean;
  themeControl?: { onToggle: () => void; testId: string };
  busy: boolean; error: string; onSubmit: (code: string) => void; testId: string;
}) {
  const [code, setCode] = useState('');
  const storeLogo = useBrand()?.logo;
  // The back office sign-in keeps the Bell logo.
  const logo = storeLogo && !window.location.pathname.endsWith('/office') ? storeLogo : `${import.meta.env.BASE_URL}${dark ? 'bell-logo.png' : 'bell-logo-light.png'}`;
  const limit = card ? 40 : max;
  const press = (key: string) => {
    if (busy) return;
    if (key === 'clear') setCode('');
    else if (key !== 'enter') setCode((current) => current.length < limit ? current + key : current);
    else if (code.length >= min) { onSubmit(code); setCode(''); }
  };
  useEffect(() => {
    const type = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if ((card ? /^[0-9a-z-]$/i : /^\d$/).test(event.key)) press(event.key);
      else if (event.key === 'Backspace') setCode((current) => current.slice(0, -1));
      else if (event.key === 'Enter') { event.preventDefault(); press('enter'); }
    };
    window.addEventListener('keydown', type);
    return () => window.removeEventListener('keydown', type);
  });

  return <div className="kiosk-shell">
    <main className="kiosk-screen pin-screen" data-testid={testId}>
      <a className="kiosk-back" href={import.meta.env.BASE_URL}><ArrowLeft size={18} /> Back to POS</a>
      {themeControl && <button type="button" className="pin-theme-toggle" aria-label={dark ? 'Switch to light theme' : 'Switch to dark theme'} aria-pressed={dark} data-testid={themeControl.testId} onClick={themeControl.onToggle}>{dark ? <Sun size={17} /> : <Moon size={17} />}</button>}
      <div className="pin-card">
        <div className="pin-brand"><img src={logo} alt="Bell" /></div>
        <div className="eyebrow">{eyebrow}</div>
        <h1>{title}</h1>
        <p className="pin-instruction">{instruction}</p>
        <div className="pin-dots" style={{ flexWrap: 'wrap' }} aria-label={`${code.length} characters entered`}>{Array.from({ length: Math.max(min, code.length) }, (_, index) => <i key={index} className={index < code.length ? 'filled' : ''} />)}</div>
        <div className="pin-keypad">{KEYS.map((key) => <button type="button" key={key} className={`pin-key ${key === 'enter' ? 'pin-enter' : ''} ${key === 'clear' ? 'pin-clear' : ''}`} data-testid={`pin-key-${key}`} disabled={key === 'enter' && (code.length < min || busy)} onClick={() => press(key)}>{key === 'clear' ? 'Clear' : key === 'enter' ? 'Enter' : key}</button>)}</div>
        {card && <div className="swipe-hint"><Radio size={17} /><span>Keyboard wedge or card swipe ready</span></div>}
        {error && <div className="pin-error" role="alert">{error}</div>}
      </div>
    </main>
  </div>;
}
