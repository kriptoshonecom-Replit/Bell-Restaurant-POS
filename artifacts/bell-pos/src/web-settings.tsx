// Manage store → the online ordering page: what it says and whether it is open.
import { FormEvent, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { getGetWebSettingsQueryKey, useGetWebSettings, useSaveWebSettings, type WebSettings } from '@workspace/api-client-react';
import { errorText } from '@/session';

export function WebSettingsPage({ onBack }: { onBack: () => void }) {
  const settings = useGetWebSettings({ query: { queryKey: getGetWebSettingsQueryKey(), gcTime: 0, refetchOnWindowFocus: false } });
  return <div className="guest-page">
    <div className="design-row">
      <button type="button" className="button" data-testid="button-web-back" onClick={onBack}><ArrowLeft size={16} /> Floor</button>
      <h1>Online ordering page</h1>
    </div>
    {settings.isError && <div className="error-banner" role="alert">{errorText(settings.error)}</div>}
    {settings.data && <WebForm initial={settings.data} />}
  </div>;
}

function WebForm({ initial }: { initial: WebSettings }) {
  const save = useSaveWebSettings();
  const [draft, setDraft] = useState(initial);
  const [live, setLive] = useState(initial.published);
  const [message, setMessage] = useState('');
  const set = (patch: Partial<WebSettings>) => { setDraft({ ...draft, ...patch }); setMessage(''); };
  const address = new URL(`${import.meta.env.BASE_URL}order`, window.location.origin).href;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    save.mutate({ data: draft }, { onSuccess: (result) => { setMessage(result.message); setLive(draft.published); }, onError: (error) => setMessage(errorText(error)) });
  };
  return <form className="web-form" onSubmit={submit}>
    <label className="web-check"><input type="checkbox" data-testid="web-published" checked={draft.published} onChange={(event) => set({ published: event.target.checked })} /> Publish the page and accept online orders</label>
    <label className="field-label">Headline<input className="field-input" data-testid="web-headline" maxLength={80} placeholder="Order ahead, pick up hot" value={draft.headline} onChange={(event) => set({ headline: event.target.value })} /></label>
    <label className="field-label">About<textarea className="field-input" maxLength={500} value={draft.about} onChange={(event) => set({ about: event.target.value })} /></label>
    <label className="field-label">Opening hours<textarea className="field-input" maxLength={200} placeholder="Mon–Fri 11–22" value={draft.hours} onChange={(event) => set({ hours: event.target.value })} /></label>
    <label className="field-label">Ready for pickup in (minutes)<input className="field-input" data-testid="web-pickup" type="number" min={5} max={240} required value={draft.pickupMinutes || ''} onChange={(event) => set({ pickupMinutes: Number(event.target.value) })} /></label>
    <div className="dialog-copy">The page shows your store name, address, phone and the menu items that are available. Guests create a profile and pay at pickup. Orders wait in Quick Orders View until someone sends them to the kitchen.</div>
    <button className="button primary" data-testid="button-save-web" disabled={save.isPending}>Save</button>
    {message && <div className="status-message" role="status">{message}</div>}
    {live && <div className="dialog-copy">Page address: <a href={address} target="_blank" rel="noreferrer">{address}</a></div>}
  </form>;
}
