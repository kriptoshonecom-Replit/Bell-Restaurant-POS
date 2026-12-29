import { CSSProperties, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { LogOut, Moon, Settings, Sun } from 'lucide-react';
import { chime, KdsSettingsDialog, useKdsSettings } from '@/kitchen-settings';
import { useBumpKitchenItems, useListKitchenTickets, useReadyKitchenItems, useSignIn, getListKitchenTicketsQueryKey } from '@workspace/api-client-react';
import { errorText, setToken, useKept } from '@/session';
import { PinScreen } from '@/pin-screen';
import { Cloche } from '@/ready-alert';
import { applySurfaceTheme, readSurfaceTheme, saveSurfaceTheme } from '@/surface-theme';

export default function Kitchen() {
  useEffect(() => {
    document.title = 'Bell POS KDS';
    return () => { document.title = 'Bell POS'; };
  }, []);

  const queryClient = useQueryClient();
  const signIn = useSignIn();
  const [signedIn, setSignedIn] = useKept('signedIn', false);
  const [station, setStation] = useKept('station', 'All');
  const tickets = useListKitchenTickets({ query: { enabled: signedIn, refetchInterval: 4000, queryKey: getListKitchenTicketsQueryKey() } });
  const bump = useBumpKitchenItems();
  const ready = useReadyKitchenItems();
  const [settings, setSettings, resetSettings] = useKdsSettings();
  const [isDark, setIsDark] = useState(() => readSurfaceTheme('kds'));
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [refused, setRefused] = useState('');
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const signOut = () => { setToken(null); setSignedIn(false); setSettingsOpen(false); };
  // An expired sign-in, or an account without kitchen access, goes back to the PIN form.
  useEffect(() => {
    const status = (tickets.error as { status?: number } | null)?.status;
    if (status === 401 || status === 403) signOut();
  }, [tickets.error]);
  const seen = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!signedIn || !tickets.data) { seen.current = null; return; }
    const fresh = seen.current && tickets.data.some((ticket) => !seen.current!.has(ticket.id));
    seen.current = new Set(tickets.data.map((ticket) => ticket.id));
    if (fresh && settings.sound) chime();
  }, [signedIn, tickets.data]);
  useEffect(() => {
    applySurfaceTheme(isDark);
    saveSurfaceTheme('kds', isDark);
  }, [isDark]);
  if (!signedIn) return <PinScreen testId="screen-kitchen-pin" eyebrow="KITCHEN DISPLAY" title="Open the pass." instruction="Enter your staff PIN or swipe your card to continue." min={4} max={8} card dark={isDark} themeControl={{ testId: 'button-kds-theme', onToggle: () => setIsDark((value) => !value) }}
    busy={signIn.isPending} error={signIn.isError ? errorText(signIn.error) : refused}
    onSubmit={(code) => { setRefused(''); signIn.mutate({ data: { code } }, { onSuccess: (session) => {
      if (!session.staff.isKitchen && !session.staff.isManager && !session.staff.roles.some((role) => role.permissions.includes('kds'))) {
        setRefused('This account does not have kitchen display access.');
        return;
      }
      setToken(session.token);
      // Drop an error left over from the previous sign-in before reading tickets again.
      queryClient.removeQueries({ queryKey: getListKitchenTicketsQueryKey() });
      setSignedIn(true);
    } }); }} />;

  const all = tickets.data ?? [];
  const stations = ['All', ...new Set(all.flatMap((ticket) => ticket.items.map((item) => item.station)))];
  const age = (sentAt: string) => Math.max(0, Math.floor((now - new Date(sentAt).getTime()) / 1000));
  const isReady = (ticket: (typeof all)[number]) => ticket.items.every((item) => item.voided || item.ready);
  const urgency = (ticket: (typeof all)[number]) => {
    if (isReady(ticket)) return '';
    const minutes = age(ticket.sentAt) / 60;
    if (settings.lateMinutes && minutes >= settings.lateMinutes) return 'late';
    return settings.warnMinutes && minutes >= settings.warnMinutes ? 'warn' : '';
  };
  const shown = all
    .map((ticket) => ({ ...ticket, items: ticket.items.filter((item) => station === 'All' || item.station === station) }))
    .filter((ticket) => ticket.items.length)
    .sort((a, b) => (settings.readyLast ? Number(isReady(a)) - Number(isReady(b)) : 0)
      || (settings.sort === 'name' ? a.label.localeCompare(b.label, undefined, { numeric: true }) : 0)
      || (settings.sort === 'newest' ? -1 : 1) * a.sentAt.localeCompare(b.sentAt));
  const toMake = shown.flatMap((ticket) => ticket.items).filter((item) => !item.voided && !item.ready);
  const totals = new Map<string, number>();
  for (const item of toMake) totals.set(item.name, (totals.get(item.name) ?? 0) + item.quantity);
  return <main className="kitchen-screen">
    <header><h1>Kitchen display</h1><div className="section-tabs">{stations.map((name) => <button key={name} className={`section-tab ${station === name ? 'active' : ''}`} onClick={() => setStation(name)}>{name}</button>)}</div>
      <div className="kds-tools">
        <button className="button small" type="button" aria-label={`Switch to ${isDark ? 'light' : 'dark'} theme`} aria-pressed={isDark} title={`Switch to ${isDark ? 'light' : 'dark'} theme`} data-testid="button-kds-theme" onClick={() => setIsDark((value) => !value)}>{isDark ? <Sun size={15} /> : <Moon size={15} />}</button>
        <button className="button small" data-testid="button-kds-settings" onClick={() => setSettingsOpen(true)}><Settings size={15} /> Settings</button>
        <button className="button small" data-testid="button-kds-sign-out" onClick={signOut}><LogOut size={15} /> Sign out</button>
      </div></header>
    {settings.counters && <div className="kds-counters" data-testid="kds-counters">
      <span><b>{shown.filter((ticket) => !isReady(ticket)).length}</b> open tickets</span>
      <span><b>{toMake.reduce((sum, item) => sum + item.quantity, 0)}</b> items to make</span>
      <span className="late"><b>{shown.filter((ticket) => urgency(ticket) === 'late').length}</b> late</span>
    </div>}
    {settings.allDay && totals.size > 0 && <div className="kds-counters" data-testid="kds-totals">{[...totals].sort((a, b) => b[1] - a[1]).map(([name, quantity]) => <span key={name}><b>{quantity}</b> {name}</span>)}</div>}
    {settingsOpen && <KdsSettingsDialog settings={settings} set={setSettings} reset={resetSettings} onClose={() => setSettingsOpen(false)} />}
    {tickets.isError && <div className="error-banner" role="alert">{errorText(tickets.error, 'Lost contact with the server. Retrying…')}</div>}
    {shown.length === 0 && !tickets.isLoading && <p>No tickets waiting.</p>}
    <div className={`kitchen-tickets ${settings.textSize === 'large' ? 'large' : ''}`} style={settings.columns === 'auto' ? undefined : { gridTemplateColumns: `repeat(${Number(settings.columns)},minmax(0,1fr))` }}>{shown.map((ticket) => <article className={`kitchen-ticket ${urgency(ticket)}`} key={ticket.id} data-testid="kitchen-ticket">
      <h2>{ticket.label}{settings.timer !== 'off' && <span className="kds-timer">{settings.timer === 'minutes' ? `${Math.floor(age(ticket.sentAt) / 60)} min` : `${Math.floor(age(ticket.sentAt) / 60)}:${String(age(ticket.sentAt) % 60).padStart(2, '0')}`}</span>}</h2>
      <div className="kitchen-item-list" role="region" aria-label="Ticket items; scroll to see more" data-testid="kitchen-ticket-items" style={{ '--kds-visible-lines': Number(settings.visibleLines) } as CSSProperties}>
        {ticket.items.map((item) => <div className={`kitchen-item ${item.voided ? 'voided' : item.ready ? 'is-ready' : ''}`} key={item.id}>
          <strong>{item.voided ? 'VOID · ' : item.ready && 'READY · '}{item.quantity} × {item.name}</strong>
          <span>{item.seatNumber ? `${ticket.quick ? 'Party' : 'Seat'} ${item.seatNumber}` : ticket.quick ? 'Shared' : 'Table'} · {item.station}{item.details && ` · ${item.details}`}</span>
        </div>)}
      </div>
      <div className="kitchen-actions">
        <button className="button primary" data-testid="button-ready" disabled={ready.isPending || ticket.items.every((item) => item.voided || item.ready)} onClick={() => ready.mutate({ data: { itemIds: ticket.items.map((item) => item.id) } }, { onSuccess: () => void tickets.refetch() })}><Cloche /> Ready</button>
        <button className="button" data-testid="button-bump" disabled={bump.isPending} onClick={() => bump.mutate({ data: { itemIds: ticket.items.map((item) => item.id) } }, { onSuccess: () => void tickets.refetch() })}>Done</button>
      </div>
      {ready.isError && ready.variables.data.itemIds[0] === ticket.items[0].id && <div className="error-banner" role="alert">{errorText(ready.error)}</div>}
    </article>)}</div>
  </main>;
}
