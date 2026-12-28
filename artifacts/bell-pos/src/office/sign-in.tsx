// The administrator's dial pad, styled like the staff sign-in.
import { useEffect, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { useOfficeSignIn } from '@workspace/api-client-react';
import { errorText } from '@/session';

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'clear', '0', 'enter'];

export function AdminSignIn({ onSignIn }: { onSignIn: (token: string) => void }) {
  const signIn = useOfficeSignIn();
  const [code, setCode] = useState('');
  // Follow the theme chosen on the terminal; dark is the default.
  useEffect(() => { document.documentElement.classList.toggle('dark', localStorage.getItem('bell-theme') !== 'light'); }, []);

  const press = (key: string) => {
    if (signIn.isPending) return;
    if (key === 'clear') { setCode(''); signIn.reset(); return; }
    if (key !== 'enter') { setCode((current) => current.length < 32 ? current + key : current); return; }
    if (code.length < 8) return;
    signIn.mutate({ data: { code } }, { onSuccess: (session) => onSignIn(session.token), onSettled: () => setCode('') });
  };
  useEffect(() => {
    const type = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (/^\d$/.test(event.key)) press(event.key);
      else if (event.key === 'Backspace') setCode((current) => current.slice(0, -1));
      else if (event.key === 'Enter' && !(event.target instanceof HTMLButtonElement)) press('enter');
    };
    window.addEventListener('keydown', type);
    return () => window.removeEventListener('keydown', type);
  });

  return <div className="kiosk-shell">
    <main className="kiosk-screen pin-screen">
      <a className="kiosk-back" href={import.meta.env.BASE_URL}><ArrowLeft size={18} /> Back to POS</a>
      <div className="pin-card">
        <div className="pin-brand"><img src={`${import.meta.env.BASE_URL}bell-logo.png`} alt="Bell" /></div>
        <div className="eyebrow">BELL ADMINISTRATOR</div>
        <h1>Back office.</h1>
        <p className="pin-instruction">Enter your administrator password.</p>
        <div className="pin-dots" style={{ flexWrap: 'wrap' }} aria-label={`${code.length} digits entered`}>{Array.from({ length: Math.max(8, code.length) }, (_, index) => <i key={index} className={index < code.length ? 'filled' : ''} />)}</div>
        <div className="pin-keypad">{KEYS.map((key) => <button type="button" key={key} className={`pin-key ${key === 'enter' ? 'pin-enter' : ''} ${key === 'clear' ? 'pin-clear' : ''}`} data-testid={`admin-key-${key}`} disabled={key === 'enter' && (code.length < 8 || signIn.isPending)} onClick={() => press(key)}>{key === 'clear' ? 'Clear' : key === 'enter' ? 'Enter' : key}</button>)}</div>
        {signIn.isError && <div className="pin-error" role="alert">{errorText(signIn.error)}</div>}
      </div>
    </main>
  </div>;
}
