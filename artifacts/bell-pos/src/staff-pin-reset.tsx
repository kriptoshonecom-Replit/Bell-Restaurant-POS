import { FormEvent, useState } from 'react';
import { X } from 'lucide-react';

export type ResettableStaff = {
  id: string;
  name: string;
  isManager: boolean;
  isKitchen: boolean;
  active: boolean;
};

export function StaffPinResetDialog({ staff, busy, error, onClose, onReset }: {
  staff: ResettableStaff;
  busy: boolean;
  error: string;
  onClose: () => void;
  onReset: (pin: string) => void;
}) {
  const [pin, setPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [localError, setLocalError] = useState('');

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (pin !== confirmPin) {
      setLocalError('The PINs do not match.');
      return;
    }
    setLocalError('');
    onReset(pin);
  };

  return <div className="shade" role="presentation">
    <form className="dialog" role="dialog" aria-modal="true" aria-labelledby="reset-pin-title" onSubmit={submit}>
      <div className="dialog-head">
        <div>
          <h2 id="reset-pin-title">Reset PIN for {staff.name}</h2>
          <div className="dialog-copy">The current PIN will stop working. The employee’s role and active shift stay unchanged.</div>
        </div>
        <button type="button" className="close-button" aria-label="Close" onClick={onClose}><X size={15} /></button>
      </div>
      {(localError || error) && <div className="pin-error" role="alert">{localError || error}</div>}
      <label className="field-label">New PIN
        <input className="field-input" type="password" autoComplete="new-password" inputMode="numeric" pattern="[0-9]{4,8}" minLength={4} maxLength={8} required value={pin} onChange={(event) => setPin(event.target.value)} />
      </label>
      <label className="field-label">Confirm new PIN
        <input className="field-input" type="password" autoComplete="new-password" inputMode="numeric" pattern="[0-9]{4,8}" minLength={4} maxLength={8} required value={confirmPin} onChange={(event) => setConfirmPin(event.target.value)} />
      </label>
      <div className="dialog-actions">
        <button type="button" className="button" onClick={onClose} disabled={busy}>Cancel</button>
        <button type="submit" className="button primary" disabled={busy}>{busy ? 'Saving…' : 'Save new PIN'}</button>
      </div>
    </form>
  </div>;
}
