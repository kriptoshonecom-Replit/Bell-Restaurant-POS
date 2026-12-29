// Guest records: a searchable table, with a pop-up to change one.
import { FormEvent, useState } from 'react';
import { ArrowLeft, X } from 'lucide-react';
import { getGetGuestQueryKey, getListGuestsQueryKey, useDeleteGuest, useGetGuest, useListGuests, useResetGuestPassword, useUpdateGuest, type GuestDetail } from '@workspace/api-client-react';
import { errorText } from '@/session';
import { GuestHistory } from '@/quick-order';

/** storeId is set by the back office; Manage store always means this store. */
export function GuestManager({ storeId, onBack }: { storeId?: string; onBack?: () => void }) {
  const request = storeId ? { headers: { 'x-bell-store': storeId } } : undefined;
  const [search, setSearch] = useState('');
  const [openId, setOpenId] = useState('');
  const [message, setMessage] = useState('');
  const params = search.trim() ? { search: search.trim() } : undefined;
  const list = useListGuests(params, { request, query: { queryKey: [...getListGuestsQueryKey(params), storeId ?? ''], placeholderData: (previous) => previous } });
  const one = useGetGuest(openId, { request, query: { queryKey: [...getGetGuestQueryKey(openId), storeId ?? ''], enabled: Boolean(openId), gcTime: 0 } });
  const guests = list.data?.guests ?? [];

  return <div className="guest-page">
    <div className="design-row">
      {onBack && <button type="button" className="button" data-testid="button-guests-back" onClick={onBack}><ArrowLeft size={16} /> Floor</button>}
      <h1>Guests</h1>
      <input className="field-input guest-search" type="search" aria-label="Search guests" placeholder="Search name, phone or email" value={search} onChange={(event) => setSearch(event.target.value)} />
      <span role="status">{message}</span>
    </div>
    {list.isError && <div className="error-banner" role="alert">{errorText(list.error)}</div>}
    {openId && one.isError && <div className="error-banner" role="alert">{errorText(one.error)}</div>}
    <div className="quick-list">
      {!list.data ? <div className="order-empty">{list.isError ? 'Guests could not be loaded.' : 'Loading guests…'}</div> : guests.length === 0 ? <div className="order-empty">{params ? 'No guest matches.' : 'No guests yet. Phone orders and online profiles appear here.'}</div> : <table>
        <thead><tr><th>Name</th><th>Phone</th><th>Email</th><th>Birth date</th><th>Visits</th><th>Last visit</th><th>Profile</th></tr></thead>
        <tbody>{guests.map((guest) => <tr key={guest.id} data-testid={`guest-row-${guest.id}`} onClick={() => { setMessage(''); setOpenId(guest.id); }}>
          <td><button type="button">{guest.name}</button></td>
          <td>{guest.phone}</td>
          <td>{guest.email || '—'}</td>
          <td>{guest.birthDate || '—'}</td>
          <td>{guest.visitCount}</td>
          <td>{guest.lastVisit ? new Date(guest.lastVisit).toLocaleDateString('en-US') : '—'}</td>
          <td>{guest.online ? 'Online' : 'Store'}</td>
        </tr>)}</tbody>
      </table>}
    </div>
    {list.data && list.data.total > guests.length && <div className="dialog-copy">Showing {guests.length} of {list.data.total}. Search to narrow the list.</div>}
    {openId && one.data && <GuestDialog key={openId} guest={one.data} request={request} onClose={() => setOpenId('')} onDone={(text) => { setOpenId(''); setMessage(text); void list.refetch(); }} />}
  </div>;
}

function GuestDialog({ guest, request, onClose, onDone }: { guest: GuestDetail; request?: RequestInit; onClose: () => void; onDone: (message: string) => void }) {
  const update = useUpdateGuest({ request });
  const remove = useDeleteGuest({ request });
  const resetPassword = useResetGuestPassword({ request });
  const [draft, setDraft] = useState({ name: guest.name, phone: guest.phone, email: guest.email, birthDate: guest.birthDate, notes: guest.notes });
  const [error, setError] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const handlers = { onSuccess: (result: { message: string }) => onDone(result.message), onError: (problem: unknown) => setError(errorText(problem)) };
  const submit = (event: FormEvent) => { event.preventDefault(); update.mutate({ guestId: guest.id, data: draft }, handlers); };
  const field = (key: keyof typeof draft, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) =>
    <label className="field-label">{label}<input className="field-input" data-testid={`edit-guest-${key}`} value={draft[key]} onChange={(event) => setDraft({ ...draft, [key]: event.target.value })} {...props} /></label>;

  return <div className="shade" role="presentation">
    <form className="dialog guest-dialog" role="dialog" aria-modal="true" aria-labelledby="guest-title" onSubmit={submit}>
      <div className="dialog-head"><div><h2 id="guest-title">{guest.name}</h2><div className="dialog-copy">{guest.online ? 'Has an online profile.' : 'Added by the store.'}</div></div><button type="button" className="close-button" aria-label="Close" onClick={onClose}><X size={15} /></button></div>
      {error && <div className="pin-error" role="alert">{error}</div>}
      <div className="guest-fields">
        {field('name', 'Name', { required: true, maxLength: 60 })}
        {field('phone', 'Phone', { type: 'tel', required: true })}
        {field('email', 'Email', { type: 'email', maxLength: 120 })}
        {field('birthDate', 'Birth date', { type: 'date' })}
      </div>
      <label className="field-label">Notes<textarea className="field-input" data-testid="edit-guest-notes" maxLength={500} value={draft.notes} onChange={(event) => setDraft({ ...draft, notes: event.target.value })} /></label>
      <GuestHistory guest={{ ...guest, notes: '' }} />
      <section className="credential-reset-section" aria-label="WEB password">
        <h3>{guest.online ? 'Reset WEB password' : 'Set WEB password'}</h3>
        <p className="dialog-copy">The new password replaces the current one and signs out any active WEB sessions.</p>
        <label className="field-label">New password<input className="field-input" type="password" autoComplete="new-password" minLength={8} maxLength={100} value={newPassword} onChange={(event) => setNewPassword(event.target.value)} /></label>
        <label className="field-label">Confirm new password<input className="field-input" type="password" autoComplete="new-password" minLength={8} maxLength={100} value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} /></label>
        <button type="button" className="button small" data-testid="button-reset-guest-password" disabled={resetPassword.isPending || newPassword.length < 8 || newPassword.length > 100} onClick={() => {
          if (newPassword !== confirmPassword) {
            setError('The passwords do not match.');
            return;
          }
          setError('');
          resetPassword.mutate({ guestId: guest.id, data: { password: newPassword } }, {
            onSuccess: (result) => onDone(result.message),
            onError: (problem) => setError(errorText(problem)),
          });
        }}>{resetPassword.isPending ? 'Saving…' : guest.online ? 'Reset password' : 'Set password'}</button>
      </section>
      <div className="dialog-actions">
        <button type="button" className="button" data-testid="button-delete-guest" disabled={remove.isPending} onClick={() => { if (window.confirm(`Delete ${guest.name}? Their name is also removed from past orders.`)) remove.mutate({ guestId: guest.id }, handlers); }}>Delete guest</button>
        <button className="button primary" data-testid="button-update-guest" disabled={update.isPending}>Save</button>
      </div>
    </form>
  </div>;
}
