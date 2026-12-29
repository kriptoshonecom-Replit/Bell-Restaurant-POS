// Starting a quick order. A takeaway first asks where the order came from.
import { FormEvent, useEffect, useState } from 'react';
import { Check, Minus, Phone, Plus, Globe, Footprints, X } from 'lucide-react';
import { lookupGuest, useSavePhoneGuest, type GuestDetail } from '@workspace/api-client-react';
import { errorText, money } from '@/session';

export type QuickMode = 'quick_service' | 'takeaway';
const NEW = { name: '', phone: '', email: '', birthDate: '' };

export function QuickOrderDialog({ busy, modes, defaultMode, onClose, onWeb, onStart }: {
  busy: boolean;
  modes: QuickMode[];
  defaultMode: QuickMode;
  onClose: () => void;
  /** Web orders arrive by themselves; go and look at them. */
  onWeb: () => void;
  onStart: (mode: QuickMode, guestCount: number, guestId?: string) => void;
}) {
  const [step, setStep] = useState<'type' | 'call' | 'guest' | 'party'>('type');
  const initialMode = modes.includes(defaultMode) ? defaultMode : modes[0] ?? 'quick_service';
  const [mode, setMode] = useState<QuickMode>(initialMode);
  const modesKey = modes.join('|');
  const [count, setCount] = useState(1);
  const [number, setNumber] = useState('');
  const [found, setFound] = useState<GuestDetail | null>(null);
  const [draft, setDraft] = useState(NEW);
  const [guestId, setGuestId] = useState<string>();
  const [error, setError] = useState('');
  const [looking, setLooking] = useState(false);
  const save = useSavePhoneGuest();

  useEffect(() => {
    if (!modes.includes(mode)) {
      setMode(initialMode);
      setStep('type');
      setGuestId(undefined);
      setError('');
    }
  }, [modesKey, defaultMode, mode]);

  const find = async (phone: string) => {
    setError('');
    setLooking(true);
    try {
      const { guest } = await lookupGuest({ phone });
      setFound(guest);
      setDraft(guest ? { name: guest.name, phone: guest.phone, email: guest.email, birthDate: guest.birthDate } : { ...NEW, phone });
      setStep('guest');
    } catch (problem) {
      setError(errorText(problem));
    } finally {
      setLooking(false);
    }
  };
  // No phone system is connected yet, so a call can only be acted out.
  const simulate = () => {
    const phone = `555-01${String(Math.floor(Math.random() * 100)).padStart(2, '0')}`;
    setNumber(phone);
    void find(phone);
  };
  const saveGuest = (event: FormEvent) => {
    event.preventDefault();
    setError('');
    save.mutate({ data: { id: found?.id, ...draft } }, {
      onSuccess: (guest) => { setGuestId(guest.id); setStep('party'); },
      onError: (problem) => setError(errorText(problem)),
    });
  };
  const field = (key: keyof typeof NEW, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) =>
    <label className="field-label">{label}<input className="field-input" data-testid={`guest-${key}`} value={draft[key]} onChange={(event) => setDraft({ ...draft, [key]: event.target.value })} {...props} /></label>;

  const stepper = <>
    <div className="guest-stepper"><button type="button" className="step-button" data-testid="button-party-decrement" onClick={() => setCount(Math.max(1, count - 1))} aria-label="Remove a person"><Minus size={14} /></button><div><div className="guest-number" data-testid="value-party-count">{count}</div><div className="eyebrow" style={{ textAlign: 'center' }}>People</div></div><button type="button" className="step-button" data-testid="button-party-increment" onClick={() => setCount(Math.min(20, count + 1))} aria-label="Add a person"><Plus size={14} /></button></div>
    <div className="dialog-copy">How many people should this order be prepared for? Each gets a party number.</div>
    <div className="dialog-actions">
      <button type="button" className="button" data-testid="button-cancel-quick-order" onClick={onClose}>Cancel</button>
      <button type="button" className="button primary" data-testid="button-create-quick-order" disabled={busy} onClick={() => onStart(mode, count, guestId)}>{busy ? 'Starting…' : 'Start order'} <Check size={14} /></button>
    </div>
  </>;

  const title = step === 'type' ? 'Start a quick order' : step === 'call' ? 'Phone order' : step === 'guest' ? (found ? found.name : 'New guest') : 'Party size';
  const copy = step === 'type' ? 'Counter service or packed to go.' : step === 'call' ? 'Enter the caller’s number.' : step === 'guest' ? (found ? 'Returning guest. Check the details with the caller.' : 'Not in the system yet. Take their details.') : draft.name || 'Takeaway';

  return <div className="shade" role="presentation">
    <section className="dialog guest-dialog" role="dialog" aria-modal="true" aria-labelledby="quick-modal-title">
      <div className="dialog-head"><div><h2 id="quick-modal-title">{title}</h2><div className="dialog-copy">{copy}</div></div><button type="button" className="close-button" data-testid="button-close-quick-dialog" onClick={onClose} aria-label="Close"><X size={15} /></button></div>
      {error && <div className="pin-error" role="alert">{error}</div>}

      {step === 'type' && <>
        {modes.length === 0 ? <div className="simulator-note" role="status">No quick-order types are enabled. Turn on Quick service or Takeaway in this store’s service areas.</div> : <>
          <label className="field-label">Order type<select className="field-select" data-testid="select-quick-mode" value={mode} onChange={(event) => setMode(event.target.value as QuickMode)}>
            {modes.includes('quick_service') && <option value="quick_service">Quick service · dine in</option>}
            {modes.includes('takeaway') && <option value="takeaway">Takeaway · to go</option>}
          </select></label>
          {mode === 'quick_service' ? stepper : <>
            <div className="field-label">Order source</div>
            <div className="source-choices">
              <button type="button" className="button" data-testid="source-phone" onClick={() => { setError(''); setStep('call'); }}><Phone size={18} /> Phone</button>
              <button type="button" className="button" data-testid="source-web" onClick={onWeb}><Globe size={18} /> Web</button>
              <button type="button" className="button" data-testid="source-walk-in" onClick={() => { setGuestId(undefined); setStep('party'); }}><Footprints size={18} /> Walk-in</button>
            </div>
          </>}
        </>}
      </>}

      {step === 'call' && <form onSubmit={(event) => { event.preventDefault(); void find(number); }}>
        <label className="field-label">Phone number<input className="field-input" data-testid="input-caller" type="tel" autoFocus required value={number} onChange={(event) => setNumber(event.target.value)} /></label>
        <div className="dialog-actions">
          <button type="button" className="button" onClick={() => setStep('type')}>Back</button>
          <button className="button primary" data-testid="button-find-caller" disabled={looking}>{looking ? 'Looking…' : 'Find guest'}</button>
        </div>
        <button type="button" className="button simulate-call" data-testid="button-simulate-call" disabled={looking} onClick={simulate}><Phone size={15} /> Simulate incoming call</button>
        <div className="dialog-copy">Caller ID is not connected to a phone system yet.</div>
      </form>}

      {step === 'guest' && <form onSubmit={saveGuest}>
        <div className="guest-fields">
          {field('phone', 'Phone', { type: 'tel', required: true })}
          {field('name', 'Name', { required: true, maxLength: 60, autoFocus: !found })}
          {field('email', 'Email', { type: 'email', maxLength: 120 })}
          {field('birthDate', 'Birth date', { type: 'date' })}
        </div>
        {found && <GuestHistory guest={found} />}
        <div className="dialog-actions">
          <button type="button" className="button" onClick={() => setStep('call')}>Back</button>
          <button className="button primary" data-testid="button-save-guest" disabled={save.isPending}>Continue</button>
        </div>
      </form>}

      {step === 'party' && stepper}
    </section>
  </div>;
}

export function GuestHistory({ guest }: { guest: GuestDetail }) {
  return <div className="guest-history">
    {guest.notes && <p><strong>Note:</strong> {guest.notes}</p>}
    <h3>Usual order</h3>
    <p data-testid="guest-usual">{guest.usual.length ? guest.usual.map((item) => `${item.name} (${item.quantity})`).join(', ') : 'Nothing yet.'}</p>
    <h3>Last {guest.visits.length || 10} visits</h3>
    {guest.visits.length === 0 ? <p>No visits yet.</p> : <ul>{guest.visits.map((visit) => <li key={visit.orderId}><span>{new Date(visit.at).toLocaleDateString('en-US')}</span><span>{visit.summary}</span><b>{money(visit.totalCents)}</b></li>)}</ul>}
  </div>;
}
