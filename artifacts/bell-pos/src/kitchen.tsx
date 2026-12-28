import { FormEvent, useEffect, useState } from 'react';
import { useBumpKitchenItems, useListKitchenTickets, useReadyKitchenItems, useSignIn, getListKitchenTicketsQueryKey } from '@workspace/api-client-react';
import { errorText, setToken, useKept } from '@/session';
import { Cloche } from '@/ready-alert';

export default function Kitchen() {
  const signIn = useSignIn();
  const [signedIn, setSignedIn] = useKept('signedIn', false);
  const [code, setCode] = useState('');
  const [station, setStation] = useKept('station', 'All');
  const tickets = useListKitchenTickets({ query: { enabled: signedIn, refetchInterval: 4000, queryKey: getListKitchenTicketsQueryKey() } });
  const bump = useBumpKitchenItems();
  const ready = useReadyKitchenItems();
  // An expired sign-in goes back to the PIN form.
  useEffect(() => {
    if ((tickets.error as { status?: number } | null)?.status === 401) setSignedIn(false);
  }, [tickets.error]);
  // Follow the theme chosen on the terminal; dark is the default.
  useEffect(() => { document.documentElement.classList.toggle('dark', localStorage.getItem('bell-theme') !== 'light'); }, []);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    signIn.mutate({ data: { code } }, { onSuccess: (session) => { setToken(session.token); setCode(''); setSignedIn(true); } });
  };

  if (!signedIn) return <main className="kitchen-screen">
    <form className="dialog" onSubmit={submit}>
      <h2>Kitchen display</h2>
      <label className="field-label" htmlFor="kitchen-code">Staff PIN or card</label>
      <input id="kitchen-code" className="field-input" data-testid="input-kitchen-code" type="password" autoFocus autoComplete="off" required minLength={4} value={code} onChange={(event) => setCode(event.target.value)} />
      {signIn.isError && <div className="error-banner" role="alert">{errorText(signIn.error)}</div>}
      <div className="dialog-actions"><button className="button primary" data-testid="button-kitchen-sign-in">Open</button></div>
    </form>
  </main>;

  const all = tickets.data ?? [];
  const stations = ['All', ...new Set(all.flatMap((ticket) => ticket.items.map((item) => item.station)))];
  const shown = all
    .map((ticket) => ({ ...ticket, items: ticket.items.filter((item) => station === 'All' || item.station === station) }))
    .filter((ticket) => ticket.items.length);
  return <main className="kitchen-screen">
    <header><h1>Kitchen display</h1><div className="section-tabs">{stations.map((name) => <button key={name} className={`section-tab ${station === name ? 'active' : ''}`} onClick={() => setStation(name)}>{name}</button>)}</div></header>
    {tickets.isError && <div className="error-banner" role="alert">{errorText(tickets.error, 'Lost contact with the server. Retrying…')}</div>}
    {shown.length === 0 && !tickets.isLoading && <p>No tickets waiting.</p>}
    <div className="kitchen-tickets">{shown.map((ticket) => <article className="kitchen-ticket" key={ticket.id} data-testid="kitchen-ticket">
      <h2>{ticket.label}<span>{Math.max(0, Math.floor((Date.now() - new Date(ticket.sentAt).getTime()) / 60000))} min</span></h2>
      {ticket.items.map((item) => <div className={`kitchen-item ${item.voided ? 'voided' : item.ready ? 'is-ready' : ''}`} key={item.id}>
        <strong>{item.voided ? 'VOID · ' : item.ready && 'READY · '}{item.quantity} × {item.name}</strong>
        <span>{item.seatNumber ? `${ticket.quick ? 'Party' : 'Seat'} ${item.seatNumber}` : ticket.quick ? 'Shared' : 'Table'} · {item.station}{item.details && ` · ${item.details}`}</span>
      </div>)}
      <div className="kitchen-actions">
        <button className="button primary" data-testid="button-ready" disabled={ready.isPending || ticket.items.every((item) => item.voided || item.ready)} onClick={() => ready.mutate({ data: { itemIds: ticket.items.map((item) => item.id) } }, { onSuccess: () => void tickets.refetch() })}><Cloche /> Ready</button>
        <button className="button" data-testid="button-bump" disabled={bump.isPending} onClick={() => bump.mutate({ data: { itemIds: ticket.items.map((item) => item.id) } }, { onSuccess: () => void tickets.refetch() })}>Done</button>
      </div>
      {ready.isError && ready.variables.data.itemIds[0] === ticket.items[0].id && <div className="error-banner" role="alert">{errorText(ready.error)}</div>}
    </article>)}</div>
  </main>;
}
