// Public ordering storefront. Menu, account, and order flows use the existing Bell APIs.
import { FormEvent, useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowRight, Bell, Check, ChevronDown, Clock3, MapPin, Minus, Moon, Plus, ShoppingBag, Sun, UserRound, X } from 'lucide-react';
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
  const [isDark, setIsDark] = useState(() => localStorage.getItem('bell-theme') !== 'light');
  const store = useGetWebStore({ query: { queryKey: getGetWebStoreQueryKey(), refetchInterval: 60_000 } });
  useEffect(() => {
    document.documentElement.classList.toggle('dark', isDark);
    localStorage.setItem('bell-theme', isDark ? 'dark' : 'light');
  }, [isDark]);
  useEffect(() => {
    document.title = store.data?.name ? `${store.data.name} · WEB` : 'Bell POS WEB';
    return () => { document.title = 'Bell POS'; };
  }, [store.data?.name]);
  const [signedIn, setSignedIn] = useKept('signedIn', false);
  const me = useGetWebGuest({ query: { queryKey: getGetWebGuestQueryKey(), enabled: signedIn, retry: false, refetchInterval: 30_000 } });
  const [cart, setCart] = useKept<Line[]>('cart', []);
  const [choosing, setChoosing] = useState<WebItem | null>(null);
  const [placed, setPlaced] = useState<WebOrderPlaced | null>(null);
  const [error, setError] = useState('');
  const [activeCategory, setActiveCategory] = useState('');
  const place = usePlaceWebOrder();
  const signOut = () => { setToken(null); setSignedIn(false); qc.removeQueries({ queryKey: getGetWebGuestQueryKey() }); };
  const expired = (me.error as { status?: number } | null)?.status === 401;
  const account = signedIn && !expired ? me.data : undefined;
  const add = (item: WebItem, ids: string[]) => {
    const options = item.modifierGroups.flatMap((group) => group.options).filter((option) => ids.includes(option.id));
    const key = `${item.id}:${[...ids].sort().join(',')}`;
    setPlaced(null); setError('');
    setCart((lines) => lines.some((line) => line.key === key)
      ? lines.map((line) => line.key === key ? { ...line, quantity: Math.min(10, line.quantity + 1) } : line)
      : [...lines, { key, menuItemId: item.id, name: item.name, priceCents: item.priceCents + options.reduce((sum, option) => sum + option.priceCents, 0), choices: options.map((option) => option.name).join(', '), modifierOptionIds: ids, quantity: 1 }]);
  };
  const order = () => {
    setError('');
    place.mutate({ data: { items: cart.map(({ menuItemId, quantity, modifierOptionIds }) => ({ menuItemId, quantity, modifierOptionIds })) } }, {
      onSuccess: (result) => { setPlaced(result); setCart([]); void me.refetch(); window.scrollTo({ top: 0, behavior: 'smooth' }); },
      onError: (problem) => { if ((problem as { status?: number }).status === 401) signOut(); setError(errorText(problem)); },
    });
  };
  const categories = useMemo(() => store.data ? [...new Set(store.data.items.map((item) => item.category))] : [], [store.data]);
  useEffect(() => { if (categories.length && !categories.includes(activeCategory)) setActiveCategory(categories[0]); }, [categories, activeCategory]);
  if (store.isLoading && !store.data) return <main className="web-page"><div className="web-loading"><div className="web-skeleton web-skeleton-banner"/><div className="web-skeleton"/><div className="web-skeleton"/><div className="web-skeleton"/></div></main>;
  if (store.isError && !store.data) return <main className="web-page"><div className="web-error" role="alert" data-testid="status-menu-error"><span className="web-kicker">BELL WEB ORDERING</span><h1>Menu temporarily unavailable</h1><p>{errorText(store.error)}</p><button className="button primary" data-testid="button-retry-menu" onClick={() => void store.refetch()}>Try again</button></div></main>;
  if (!store.data) return null;
  const data = store.data;
  const total = cart.reduce((sum, line) => sum + line.priceCents * line.quantity, 0);
  const itemCount = cart.reduce((sum, line) => sum + line.quantity, 0);
  const removeOne = (key: string) => setCart((lines) => lines.flatMap((line) => line.key !== key ? [line] : line.quantity > 1 ? [{ ...line, quantity: line.quantity - 1 }] : []));
  return <main className="web-page">
    <header className="web-topbar"><a className="web-brand" href="/order" aria-label="Bell WEB ordering"><img src={logo ?? `${import.meta.env.BASE_URL}bell-logo.png`} alt="Bell"/><span className="web-brand-rule"/><span className="web-brand-label">WEB<br/><small>ORDERING</small></span></a><div className="web-topbar-right"><span className="web-pickup-chip"><Clock3 size={15}/> Pickup in about {data.pickupMinutes} min</span><a className="web-cart-jump" href="#your-order" data-testid="link-cart"><ShoppingBag size={17}/><span>Your bag</span><b>{itemCount}</b></a><button type="button" className="web-theme-toggle" aria-label={isDark ? 'Switch to light theme' : 'Switch to dark theme'} aria-pressed={isDark} title={isDark ? 'Switch to light theme' : 'Switch to dark theme'} data-testid="button-web-theme-toggle" onClick={() => setIsDark((dark) => !dark)}>{isDark ? <Sun size={17}/> : <Moon size={17}/>}</button></div></header>
    <section className="web-store-hero" aria-label="Store information">
      <div className="web-hero-copy"><span className="web-kicker">PICKUP • MADE FRESH</span><h1 data-testid="text-store-heading"><span>WEB</span> / {data.name}</h1>{data.headline && <p className="web-headline">{data.headline}</p>}<div className="web-store-meta">{data.address && <span><MapPin size={15}/>{data.address}</span>}{data.hours && <span><Clock3 size={15}/>{data.hours}</span>}</div></div>
      <div className="web-hero-note"><span className="web-note-mark"><Bell size={19}/></span><p>{data.about || 'Order ahead. We’ll have it ready when you arrive.'}</p>{data.phone && <a href={`tel:${data.phone}`} data-testid="link-store-phone">Questions? {data.phone}<ArrowRight size={14}/></a>}</div>
    </section>
    {!data.published ? <section className="web-unpublished" data-testid="web-closed"><span className="web-kicker">ONLINE PICKUP</span><h2>Ordering is taking a pause.</h2><p>Check back soon, or give the store a call.</p>{data.phone && <a href={`tel:${data.phone}`}>{data.phone}</a>}</section> : <>
      {placed && <section className="web-confirmation" role="status" data-testid="web-placed"><span className="web-confirm-icon"><Check size={21}/></span><div><span className="web-kicker">ORDER RECEIVED</span><h2>Thanks — we’ve got it.</h2><p>Order <b>#{placed.number}</b> · {money(placed.totalCents)} · ready in about {placed.pickupMinutes} minutes. Pay when you pick up.</p></div><button type="button" aria-label="Dismiss order confirmation" onClick={() => setPlaced(null)} data-testid="button-dismiss-confirmation"><X size={18}/></button></section>}
      <div className="web-section-heading"><div><span className="web-kicker">THE MENU</span><h2>Good things, made to order.</h2></div><span className="web-menu-count">{data.items.length} items</span></div>
      <div className="web-category-bar" role="tablist" aria-label="Menu categories">{categories.map((category) => <button type="button" role="tab" aria-selected={activeCategory === category} className={`web-category ${activeCategory === category ? 'active' : ''}`} key={category} onClick={() => setActiveCategory(category)} data-testid={`tab-category-${category.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`}>{category}<span>{data.items.filter((item) => item.category === category).length}</span></button>)}</div>
      <div className="web-layout">
        <section className="web-catalog" aria-label="Menu items">
          {categories.map((category) => <section className={`web-category-section ${activeCategory === category ? 'is-active' : ''}`} key={category} aria-label={category}>
            <div className="web-category-title"><span>{category}</span><i/></div>
            <div className="web-product-grid">{data.items.filter((item) => item.category === category).map((item) => <article className="web-product-card" key={item.id} data-testid={`card-product-${item.id}`}>
              <div className="web-product-index"><span>FROM THE KITCHEN</span><span>{String(data.items.filter((entry) => entry.category === category).findIndex((entry) => entry.id === item.id) + 1).padStart(2, '0')}</span></div>
              <div className="web-product-content"><h3 data-testid={`text-product-${item.id}`}>{item.name}</h3>{item.description && <p>{item.description}</p>}</div>
              <div className="web-product-bottom"><strong data-testid={`text-price-${item.id}`}>{money(item.priceCents)}</strong><button type="button" className="web-add-button" aria-label={`Add ${item.name}`} onClick={() => item.modifierGroups.length ? setChoosing(item) : add(item, [])} data-testid={`button-add-${item.id}`}><Plus size={17}/><span>Add</span></button></div>
            </article>)}</div>
          </section>)}
          {!data.items.length && <div className="web-empty-menu" data-testid="status-empty-menu"><span className="web-kicker">MENU IN THE WORKS</span><h3>Something good is coming.</h3><p>Check back a little later to see what’s cooking.</p></div>}
        </section>
        <aside className="web-sidebar" id="your-order">
          <section className="web-order-panel"><div className="web-panel-heading"><div><span className="web-kicker">PICKUP ORDER</span><h2>Your bag <span>{itemCount}</span></h2></div><ShoppingBag size={19}/></div>
            {cart.length === 0 ? <div className="web-cart-empty"><span className="web-empty-bag"><ShoppingBag size={21}/></span><strong>Your bag is waiting.</strong><p>Add a favorite from the menu to get started.</p></div> : <div className="web-cart-lines">{cart.map((line) => <div className="web-cart-line" key={line.key} data-testid={`row-cart-${line.menuItemId}`}><div className="web-cart-copy"><strong>{line.name}</strong>{line.choices && <small>{line.choices}</small>}<span>{money(line.priceCents)} each</span></div><div className="web-cart-controls"><button type="button" aria-label={`Remove one ${line.name}`} onClick={() => removeOne(line.key)} data-testid={`button-remove-${line.menuItemId}`}><Minus size={14}/></button><b>{line.quantity}</b><button type="button" aria-label={`Add one ${line.name}`} disabled={line.quantity >= 10} onClick={() => setCart((lines) => lines.map((entry) => entry.key === line.key ? { ...entry, quantity: Math.min(10, entry.quantity + 1) } : entry))} data-testid={`button-increase-${line.menuItemId}`}><Plus size={14}/></button></div><strong className="web-line-total">{money(line.priceCents * line.quantity)}</strong></div>)}</div>}
            <div className="web-subtotal"><span>Subtotal</span><strong data-testid="text-cart-subtotal">{money(total)}</strong></div><p className="web-tax-note">Tax added at pickup · pay when you arrive</p>{error && <div className="error-banner" role="alert" data-testid="status-order-error">{error}</div>}
            {account ? <><button type="button" className="web-checkout-button" data-testid="button-place-order" disabled={!cart.length || place.isPending} onClick={order}>{place.isPending ? 'Sending your order…' : <>Place pickup order <ArrowRight size={17}/></>}</button><div className="web-account-row"><span><UserRound size={15}/> {account.name}</span><button type="button" onClick={signOut} className="web-text-button" data-testid="button-sign-out">Sign out</button></div></> : signedIn && !expired ? <div className="web-profile-loading" data-testid="status-profile-loading"><span className="web-loading-dot"/> Loading your profile…</div> : <ProfileForm onSignedIn={(token) => { setToken(token); qc.removeQueries({ queryKey: getGetWebGuestQueryKey() }); setSignedIn(true); if (expired) void me.refetch(); }}/ >}
          </section>
          {account && <section className="web-history-panel"><div className="web-panel-heading"><div><span className="web-kicker">YOUR ACCOUNT</span><h2>Past orders</h2></div><ChevronDown size={17}/></div>{account.orders.length ? <div className="web-history-list">{account.orders.map((past) => <article className="web-history-row" key={`${past.number}${past.at}`} data-testid={`row-past-order-${past.number}`}><div className="web-history-main"><strong>#{past.number}</strong><span>{new Date(past.at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}</span><small>{past.summary}</small></div><div className="web-history-total"><b>{money(past.totalCents)}</b><span data-testid={`status-past-order-${past.number}`}>{past.status}</span></div></article>)}</div> : <p className="web-no-history" data-testid="status-no-past-orders">Your past orders will show up here.</p>}</section>}
          <div className="web-trust-note"><span><Check size={14}/></span><p>Prepared fresh by {data.name}. Pay in person at pickup.</p></div>
        </aside>
      </div>
    </>}
    {choosing && <Choices item={choosing} onClose={() => setChoosing(null)} onAdd={(ids) => { add(choosing, ids); setChoosing(null); }}/ >}
    <footer className="web-footer"><span>GOOD FOOD, GOOD PEOPLE.</span><span>POWERED BY <b>BELL</b> · WEB ORDERING</span></footer>
  </main>;
}

function ProfileForm({ onSignedIn }: { onSignedIn: (token: string) => void }) {
  const register = useRegisterWebGuest(); const signIn = useSignInWebGuest();
  const [fresh, setFresh] = useState(true); const [draft, setDraft] = useState({ name: '', phone: '', email: '', birthDate: '', password: '' }); const [error, setError] = useState('');
  const busy = register.isPending || signIn.isPending;
  const handlers = { onSuccess: (result: { token: string }) => onSignedIn(result.token), onError: (problem: unknown) => setError(errorText(problem)) };
  const submit = (event: FormEvent) => { event.preventDefault(); setError(''); if (fresh) register.mutate({ data: draft }, handlers); else signIn.mutate({ data: { phone: draft.phone, password: draft.password } }, handlers); };
  const field = (key: keyof typeof draft, label: string, props: React.InputHTMLAttributes<HTMLInputElement>) => <label className="web-field">{label}<input className="field-input" data-testid={`web-${key}`} value={draft[key]} onChange={(event) => setDraft({ ...draft, [key]: event.target.value })} {...props}/></label>;
  return <form className="web-profile" onSubmit={submit}><div className="web-profile-head"><span className="web-profile-icon"><UserRound size={17}/></span><div><span className="web-kicker">QUICK CHECKOUT</span><h3>{fresh ? 'Create your profile' : 'Welcome back'}</h3></div></div><p className="web-profile-intro">{fresh ? 'A few details, then your order is on its way.' : 'Sign in to place your pickup order.'}</p>
    {fresh && field('name', 'Name', { required: true, maxLength: 60, autoComplete: 'name', placeholder: 'Your name' })}{field('phone', 'Phone', { type: 'tel', required: true, autoComplete: 'tel', placeholder: 'For order updates' })}{fresh && field('email', 'Email', { type: 'email', required: true, maxLength: 120, autoComplete: 'email', placeholder: 'you@example.com' })}{fresh && field('birthDate', 'Birth date (optional)', { type: 'date', autoComplete: 'bday' })}{field('password', fresh ? 'Password · 8 characters minimum' : 'Password', { type: 'password', required: true, minLength: fresh ? 8 : 1, maxLength: 100, autoComplete: fresh ? 'new-password' : 'current-password', placeholder: 'Enter password' })}
    {error && <div className="error-banner" role="alert" data-testid="status-profile-error">{error}</div>}<button className="web-checkout-button" data-testid="button-web-profile" disabled={busy}>{busy ? 'One moment…' : fresh ? <>Create profile <ArrowRight size={17}/></> : <>Sign in <ArrowRight size={17}/></>}</button><button type="button" className="web-text-button web-profile-switch" onClick={() => { setFresh(!fresh); setError(''); }} data-testid="button-switch-profile-mode">{fresh ? 'Already have a profile? Sign in' : 'New here? Create a profile'}</button>
  </form>;
}

function Choices({ item, onClose, onAdd }: { item: WebItem; onClose: () => void; onAdd: (ids: string[]) => void }) {
  const [picked, setPicked] = useState<string[]>(() => item.modifierGroups.flatMap((group) => group.required ? [group.options.find((option) => option.id === group.defaultOptionId)?.id ?? group.options[0]?.id].filter((id): id is string => Boolean(id)) : []));
  const total = item.priceCents + item.modifierGroups.flatMap((group) => group.options).filter((option) => picked.includes(option.id)).reduce((sum, option) => sum + option.priceCents, 0);
  return <div className="shade" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}><form className="dialog guest-dialog web-choice-dialog" role="dialog" aria-modal="true" aria-label={`${item.name} choices`} onSubmit={(event) => { event.preventDefault(); onAdd(picked); }}>
    <div className="web-choice-top"><div><span className="web-kicker">MAKE IT YOURS</span><h2>{item.name}</h2><p>{item.description}</p></div><button type="button" className="web-close-button" aria-label="Close choices" onClick={onClose} data-testid="button-close-modifiers"><X size={18}/></button></div>
    <div className="web-choice-groups">{item.modifierGroups.map((group) => <fieldset key={group.id} className="web-choice-group"><div className="web-choice-group-head"><legend>{group.name}</legend><span>{group.required ? 'REQUIRED' : group.selectionMode === 'multiple' ? 'OPTIONAL · CHOOSE ANY' : 'OPTIONAL'}</span></div>{group.options.map((option) => <label className={`web-choice-option ${picked.includes(option.id) ? 'selected' : ''}`} key={option.id} data-testid={`choice-option-${option.id}`}><input type={group.selectionMode === 'single' ? 'radio' : 'checkbox'} name={group.id} checked={picked.includes(option.id)} onClick={() => { if (group.selectionMode === 'single' && !group.required && picked.includes(option.id)) setPicked(picked.filter((id) => id !== option.id)); }} onChange={(event) => setPicked(group.selectionMode === 'single' ? [...picked.filter((id) => !group.options.some((entry) => entry.id === id)), option.id] : event.target.checked ? [...picked, option.id] : picked.filter((id) => id !== option.id))}/><span className="web-choice-indicator">{picked.includes(option.id) && <Check size={13}/>}</span><span>{option.name}</span>{option.priceCents > 0 && <b>+{money(option.priceCents)}</b>}</label>)}</fieldset>)}</div>
    <div className="web-choice-footer"><span>Item total <b>{money(total)}</b></span><button className="web-checkout-button" data-testid="button-add-choice">Add to bag <ArrowRight size={17}/></button></div>
  </form></div>;
}
