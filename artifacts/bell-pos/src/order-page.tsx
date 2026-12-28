// The public ordering page. Guests create a profile, order, and pay at pickup.
import { FormEvent, useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  getGetWebGuestQueryKey, getGetWebStoreQueryKey, useGetWebGuest, useGetWebStore, usePlaceWebOrder, useRegisterWebGuest, useSignInWebGuest,
  type WebItem, type WebOrderPlaced,
} from '@workspace/api-client-react';
import { errorText, money, setToken, useKept } from '@/session';
import { useBrand } from '@/brand';

type Line = { key: string; menuItemId: string; name: string; priceCents: number; choices: string; modifierOptionIds: string[]; quantity: number };

export function OrderPage() {
  const qc = useQueryClient();
  const logo = useBrand()?.logo;
  // Dark, as the Bell wordmark expects, unless this browser chose the light theme.
  useEffect(() => { document.documentElement.classList.toggle('dark', localStorage.getItem('bell-theme') !== 'light'); }, []);
  const store = useGetWebStore({ query: { queryKey: getGetWebStoreQueryKey(), refetchInterval: 60_000 } });
  const [signedIn, setSignedIn] = useKept('signedIn', false);
  const me = useGetWebGuest({ query: { queryKey: getGetWebGuestQueryKey(), enabled: signedIn, retry: false, refetchInterval: 30_000 } });
  const [cart, setCart] = useKept<Line[]>('cart', []);
  const [choosing, setChoosing] = useState<WebItem | null>(null);
  const [placed, setPlaced] = useState<WebOrderPlaced | null>(null);
  const [error, setError] = useState('');
  const place = usePlaceWebOrder();

  const signOut = () => { setToken(null); setSignedIn(false); qc.removeQueries({ queryKey: getGetWebGuestQueryKey() }); };
  const expired = (me.error as { status?: number } | null)?.status === 401;
  const account = signedIn && !expired ? me.data : undefined;

  const add = (item: WebItem, ids: string[]) => {
    const options = item.modifierGroups.flatMap((group) => group.options).filter((option) => ids.includes(option.id));
    const key = `${item.id}:${[...ids].sort().join(',')}`;
    setPlaced(null);
    setError('');
    setCart((lines) => lines.some((line) => line.key === key)
      ? lines.map((line) => line.key === key ? { ...line, quantity: Math.min(10, line.quantity + 1) } : line)
      : [...lines, { key, menuItemId: item.id, name: item.name, priceCents: item.priceCents + options.reduce((sum, option) => sum + option.priceCents, 0), choices: options.map((option) => option.name).join(', '), modifierOptionIds: ids, quantity: 1 }]);
  };
  const order = () => {
    setError('');
    place.mutate({ data: { items: cart.map(({ menuItemId, quantity, modifierOptionIds }) => ({ menuItemId, quantity, modifierOptionIds })) } }, {
      onSuccess: (result) => { setPlaced(result); setCart([]); void me.refetch(); },
      onError: (problem) => { if ((problem as { status?: number }).status === 401) signOut(); setError(errorText(problem)); },
    });
  };

  if (!store.data) return <main className="web-page">{store.isError ? <div className="error-banner" role="alert">{errorText(store.error)}</div> : <p>Loading…</p>}</main>;
  const data = store.data;
  const categories = [...new Set(data.items.map((item) => item.category))];
  const total = cart.reduce((sum, line) => sum + line.priceCents * line.quantity, 0);

  return <main className="web-page">
    <header className="web-head">
      <img src={logo ?? `${import.meta.env.BASE_URL}bell-logo.png`} alt="" />
      <div><h1>{data.name}</h1>{data.headline && <p>{data.headline}</p>}</div>
    </header>
    {!data.published ? <p data-testid="web-closed">Online ordering is not open right now.</p> : <>
      <div className="web-info">
        {data.about && <p>{data.about}</p>}
        <p>{[data.address, data.phone].filter(Boolean).join(' · ')}</p>
        {data.hours && <p>{data.hours}</p>}
      </div>
      <div className="web-body">
        <section aria-label="Menu">
          {categories.map((category) => <div key={category}>
            <h2>{category}</h2>
            {data.items.filter((item) => item.category === category).map((item) => <div className="web-item" key={item.id}>
              <div><strong>{item.name}</strong>{item.description && <span>{item.description}</span>}</div>
              <b>{money(item.priceCents)}</b>
              <button type="button" className="button" aria-label={`Add ${item.name}`} onClick={() => item.modifierGroups.length ? setChoosing(item) : add(item, [])}>Add</button>
            </div>)}
          </div>)}
        </section>
        <aside>
          {placed && <div className="status-message" role="status" data-testid="web-placed">Order #{placed.number} received: {money(placed.totalCents)}. Ready in about {placed.pickupMinutes} minutes. Pay when you pick up.</div>}
          <h2>Your order</h2>
          {cart.length === 0 ? <p>Nothing added yet.</p> : <>
            {cart.map((line) => <div className="web-line" key={line.key}>
              <span>{line.quantity} × {line.name}{line.choices && <small>{line.choices}</small>}</span>
              <b>{money(line.priceCents * line.quantity)}</b>
              <button type="button" className="button small" aria-label={`Remove one ${line.name}`} onClick={() => setCart(cart.flatMap((entry) => entry.key !== line.key ? [entry] : entry.quantity > 1 ? [{ ...entry, quantity: entry.quantity - 1 }] : []))}>−</button>
            </div>)}
            <div className="web-line"><strong>Subtotal</strong><b>{money(total)}</b></div>
            <p>Tax is added. Pay when you pick up.</p>
          </>}
          {error && <div className="error-banner" role="alert">{error}</div>}
          {account ? <>
            <button type="button" className="button primary" data-testid="button-place-order" disabled={!cart.length || place.isPending} onClick={order}>{place.isPending ? 'Sending…' : 'Place pickup order'}</button>
            <p>Signed in as {account.name} · <button type="button" className="web-link" onClick={signOut}>Sign out</button></p>
            {account.orders.length > 0 && <><h2>Your orders</h2>{account.orders.map((past) => <div className="web-line" key={`${past.number}${past.at}`}><span>#{past.number} · {past.status}<small>{new Date(past.at).toLocaleDateString('en-US')} · {past.summary}</small></span><b>{money(past.totalCents)}</b></div>)}</>}
          </> : signedIn && !expired ? <p>Loading your profile…</p> : <ProfileForm onSignedIn={(token) => { setToken(token); qc.removeQueries({ queryKey: getGetWebGuestQueryKey() }); setSignedIn(true); if (expired) void me.refetch(); }} />}
        </aside>
      </div>
    </>}
    {choosing && <Choices item={choosing} onClose={() => setChoosing(null)} onAdd={(ids) => { add(choosing, ids); setChoosing(null); }} />}
  </main>;
}

function ProfileForm({ onSignedIn }: { onSignedIn: (token: string) => void }) {
  const register = useRegisterWebGuest();
  const signIn = useSignInWebGuest();
  const [fresh, setFresh] = useState(true);
  const [draft, setDraft] = useState({ name: '', phone: '', email: '', birthDate: '', password: '' });
  const [error, setError] = useState('');
  const handlers = { onSuccess: (result: { token: string }) => onSignedIn(result.token), onError: (problem: unknown) => setError(errorText(problem)) };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setError('');
    if (fresh) register.mutate({ data: draft }, handlers);
    else signIn.mutate({ data: { phone: draft.phone, password: draft.password } }, handlers);
  };
  const field = (key: keyof typeof draft, label: string, props: React.InputHTMLAttributes<HTMLInputElement>) =>
    <label className="field-label">{label}<input className="field-input" data-testid={`web-${key}`} value={draft[key]} onChange={(event) => setDraft({ ...draft, [key]: event.target.value })} {...props} /></label>;
  return <form className="web-profile" onSubmit={submit}>
    <h2>{fresh ? 'Create your profile to order' : 'Sign in'}</h2>
    {fresh && field('name', 'Name', { required: true, maxLength: 60, autoComplete: 'name' })}
    {field('phone', 'Phone', { type: 'tel', required: true, autoComplete: 'tel' })}
    {fresh && field('email', 'Email', { type: 'email', required: true, maxLength: 120, autoComplete: 'email' })}
    {fresh && field('birthDate', 'Birth date (optional)', { type: 'date', autoComplete: 'bday' })}
    {field('password', fresh ? 'Password (8 characters or more)' : 'Password', { type: 'password', required: true, minLength: fresh ? 8 : 1, maxLength: 100, autoComplete: fresh ? 'new-password' : 'current-password' })}
    {error && <div className="error-banner" role="alert">{error}</div>}
    <button className="button primary" data-testid="button-web-profile" disabled={register.isPending || signIn.isPending}>{fresh ? 'Create profile' : 'Sign in'}</button>
    <button type="button" className="web-link" onClick={() => { setFresh(!fresh); setError(''); }}>{fresh ? 'I already have a profile' : 'Create a new profile'}</button>
  </form>;
}

function Choices({ item, onClose, onAdd }: { item: WebItem; onClose: () => void; onAdd: (ids: string[]) => void }) {
  const [picked, setPicked] = useState<string[]>(() => item.modifierGroups.flatMap((group) => group.required ? [group.options.find((option) => option.id === group.defaultOptionId)?.id ?? group.options[0].id] : []));
  return <div className="shade" role="presentation">
    <form className="dialog guest-dialog" role="dialog" aria-modal="true" aria-label={item.name} onSubmit={(event) => { event.preventDefault(); onAdd(picked); }}>
      <div className="dialog-head"><h2>{item.name}</h2></div>
      {item.modifierGroups.map((group) => <fieldset key={group.id}>
        <legend>{group.name}</legend>
        {group.options.map((option) => <label key={option.id}>
          <input type={group.selectionMode === 'single' ? 'radio' : 'checkbox'} name={group.id} checked={picked.includes(option.id)}
            onClick={() => { if (group.selectionMode === 'single' && !group.required && picked.includes(option.id)) setPicked(picked.filter((id) => id !== option.id)); }}
            onChange={(event) => setPicked(group.selectionMode === 'single'
              ? [...picked.filter((id) => !group.options.some((entry) => entry.id === id)), option.id]
              : event.target.checked ? [...picked, option.id] : picked.filter((id) => id !== option.id))} />
          {option.name}{option.priceCents > 0 && ` (+${money(option.priceCents)})`}
        </label>)}
      </fieldset>)}
      <div className="dialog-actions"><button type="button" className="button" onClick={onClose}>Cancel</button><button className="button primary" data-testid="button-add-choice">Add</button></div>
    </form>
  </div>;
}
