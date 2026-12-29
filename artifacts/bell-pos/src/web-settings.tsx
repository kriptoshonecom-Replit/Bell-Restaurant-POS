// Manage store → the online ordering page: what it says and whether it is open.
import { FormEvent, useState } from 'react';
import { getGetMenuSetupQueryKey, getGetWebSettingsQueryKey, useGetMenuSetup, useGetWebSettings, useSaveWebSettings, type WebSettings } from '@workspace/api-client-react';
import { errorText } from '@/session';

export function WebSettingsPanel({ onNotice }: { onNotice: (text: string, tone?: 'success' | 'error') => void }) {
  const settings = useGetWebSettings({ query: { queryKey: getGetWebSettingsQueryKey(), gcTime: 0, refetchOnWindowFocus: false } });
  return <>
    {settings.isError && <div className="error-banner" role="alert">{errorText(settings.error)}</div>}
    {settings.data ? <WebForm initial={settings.data} onNotice={onNotice} /> : !settings.isError && <div className="dialog-copy">Loading settings…</div>}
  </>;
}

/** Which menus guests see. All ticked is stored as "all", so new menus appear by themselves. */
function OnlineMenus({ chosen, onChange }: { chosen: string[]; onChange: (menuIds: string[]) => void }) {
  const setup = useGetMenuSetup({ query: { queryKey: [...getGetMenuSetupQueryKey(), 'store'] } });
  if (setup.isError) return <div className="error-banner" role="alert">{errorText(setup.error)}</div>;
  if (!setup.data) return <div className="dialog-copy">Loading menus…</div>;
  const menus = setup.data.menus.filter((menu) => menu.active);
  const shown = menus.filter((menu) => !chosen.length || chosen.includes(menu.id)).map((menu) => menu.id);
  const toggle = (id: string, on: boolean) => {
    const next = on ? [...shown, id] : shown.filter((entry) => entry !== id);
    onChange(next.length === menus.length ? [] : next);
  };
  return <fieldset className="web-menus">
    <legend>Menus guests see online</legend>
    {menus.map((menu) => <label className="web-check" key={menu.id}><input type="checkbox" data-testid={`web-menu-${menu.id}`} checked={shown.includes(menu.id)} disabled={shown.length === 1 && shown[0] === menu.id} onChange={(event) => toggle(menu.id, event.target.checked)} /> {menu.name}</label>)}
    <div className="dialog-copy">At least one menu stays on. Only items marked available are shown.</div>
  </fieldset>;
}

function WebForm({ initial, onNotice }: { initial: WebSettings; onNotice: (text: string, tone?: 'success' | 'error') => void }) {
  const save = useSaveWebSettings();
  const [draft, setDraft] = useState(initial);
  const [live, setLive] = useState(initial.published);
  const set = (patch: Partial<WebSettings>) => setDraft({ ...draft, ...patch });
  const address = new URL(`${import.meta.env.BASE_URL}order`, window.location.origin).href;
  const defaultHours = initial.defaultHours ?? '';
  const submit = (event: FormEvent) => {
    event.preventDefault();
    // Unchanged text is not an override, so later banner changes still reach the page.
    const hours = draft.hours.trim() === defaultHours ? '' : draft.hours;
    save.mutate({ data: { ...draft, hours } }, { onSuccess: (result) => { onNotice(result.message); setLive(draft.published); }, onError: (error) => onNotice(errorText(error), 'error') });
  };
  return <form className="manager-form" onSubmit={submit}>
    <label className="web-check"><input type="checkbox" data-testid="web-published" checked={draft.published} onChange={(event) => set({ published: event.target.checked })} /> Publish the page and accept online orders</label>
    <label className="field-label">Headline<input className="field-input" data-testid="web-headline" maxLength={80} placeholder="Order ahead, pick up hot" value={draft.headline} onChange={(event) => set({ headline: event.target.value })} /></label>
    <label className="field-label">About<textarea className="field-input" maxLength={500} value={draft.about} onChange={(event) => set({ about: event.target.value })} /></label>
    <label className="field-label">Opening hours<textarea className="field-input" data-testid="web-hours" rows={4} maxLength={200} value={draft.hours || defaultHours} onChange={(event) => set({ hours: event.target.value })} /></label>
    {draft.hours && draft.hours.trim() !== defaultHours
      ? <div className="dialog-copy">You are showing your own hours. <button type="button" className="button small" data-testid="button-default-hours" onClick={() => set({ hours: '' })}>Use banner hours</button> then press Save.</div>
      : <div className="dialog-copy">These are the hours set for your banner. Edit them to show your own online.</div>}
    <label className="field-label">Ready for pickup in (minutes)<input className="field-input" data-testid="web-pickup" type="number" min={5} max={240} required value={draft.pickupMinutes || ''} onChange={(event) => set({ pickupMinutes: Number(event.target.value) })} /></label>
    <OnlineMenus chosen={draft.menuIds} onChange={(menuIds) => set({ menuIds })} />
    <div className="dialog-copy">The page shows your store name, address, phone and the menu items that are available. Guests create a profile, then pay online or at pickup. Orders wait in Quick Orders View until someone sends them to the kitchen.</div>
    <button className="button primary" data-testid="button-save-web" disabled={save.isPending}>Save</button>
    {live && <div className="dialog-copy">Page address: <a href={address} target="_blank" rel="noreferrer">{address}</a></div>}
  </form>;
}
