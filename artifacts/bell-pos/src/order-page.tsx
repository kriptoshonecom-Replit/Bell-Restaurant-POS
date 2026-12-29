// Public ordering storefront. Menu, account, and order flows use the existing Bell APIs.
import { FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Elements, PaymentElement, useElements, useStripe } from '@stripe/react-stripe-js';
import { loadStripe } from '@stripe/stripe-js';
import { ArrowRight, Bell, Check, ChevronLeft, ChevronRight, Clock3, CreditCard, LockKeyhole, MapPin, Minus, Moon, Plus, ShoppingBag, Sun, UserRound, X } from 'lucide-react';
import {
  getGetWebCardCheckoutQueryKey, getGetWebGuestQueryKey, getGetWebStoreQueryKey, useCancelWebCardCheckout, useConfirmWebCardCheckout,
  useCreateWebCardCheckout, useGetWebCardCheckout, useGetWebGuest, useGetWebStore, usePlaceWebOrder, useRegisterWebGuest, useSignInWebGuest,
  type WebCardCheckout, type WebItem, type WebOrderPlaced,
} from '@workspace/api-client-react';
import { errorText, money, setToken, useKept } from '@/session';
import { useBrand } from '@/brand';
import { Cloche } from '@/ready-alert';
import { menuImageSrc } from '@/menu-images';
import { applySurfaceTheme, readSurfaceTheme, saveSurfaceTheme } from '@/surface-theme';

type Line = { key: string; menuItemId: string; name: string; priceCents: number; choices: string; modifierOptionIds: string[]; quantity: number };

export function OrderPage() {
  const qc = useQueryClient();
  const logo = useBrand()?.logo;
  const [isDark, setIsDark] = useState(() => readSurfaceTheme('web'));
  const store = useGetWebStore({ query: { queryKey: getGetWebStoreQueryKey(), refetchInterval: 60_000 } });
  useEffect(() => {
    applySurfaceTheme(isDark);
    saveSurfaceTheme('web', isDark);
  }, [isDark]);
  useEffect(() => {
    document.title = store.data?.name ? `${store.data.name} · WEB` : 'Bell POS WEB';
    return () => { document.title = 'Bell POS'; };
  }, [store.data?.name]);
  const [signedIn, setSignedIn] = useKept('signedIn', false);
  const me = useGetWebGuest({ query: { queryKey: getGetWebGuestQueryKey(), enabled: signedIn, retry: false, refetchInterval: 5_000 } });
  const [cart, setCart] = useKept<Line[]>('cart', []);
  const [choosing, setChoosing] = useState<WebItem | null>(null);
  const [placed, setPlaced] = useState<WebOrderPlaced | null>(null);
  const [paidOnline, setPaidOnline] = useState(false);
  const [checkoutIds, setCheckoutIds] = useKept<{ checkoutId: string | null; orderId: string | null }>('webCheckoutIds', { checkoutId: null, orderId: null });
  const [createdCheckout, setCreatedCheckout] = useState<WebCardCheckout | null>(null);
  const [paymentError, setPaymentError] = useState('');
  const [paymentNotice, setPaymentNotice] = useState('');
  const [error, setError] = useState('');
  const [activeCategory, setActiveCategory] = useState('');
  const place = usePlaceWebOrder();
  const createCardCheckout = useCreateWebCardCheckout();
  const confirmCardCheckout = useConfirmWebCardCheckout();
  const cancelCardCheckout = useCancelWebCardCheckout();
  const checkoutOrderId = checkoutIds.orderId ?? '';
  const checkoutQuery = useGetWebCardCheckout(checkoutOrderId, {
    query: {
      enabled: Boolean(checkoutOrderId),
      queryKey: getGetWebCardCheckoutQueryKey(checkoutOrderId),
      refetchInterval: checkoutOrderId ? 7_000 : false,
      retry: false,
    },
  });
  const checkout = checkoutQuery.data ?? createdCheckout;
  const stripePromise = useMemo(
    () => checkout?.publishableKey ? loadStripe(checkout.publishableKey) : null,
    [checkout?.publishableKey],
  );
  const clearCheckout = () => {
    setCheckoutIds({ checkoutId: null, orderId: null });
    setCreatedCheckout(null);
    setPaymentError('');
    setPaymentNotice('');
  };
  const confirmPaid = (details?: WebOrderPlaced) => {
    const paidOrder = details ?? (checkout ? { number: checkout.number, totalCents: checkout.totalCents, pickupMinutes: checkout.pickupMinutes } : null);
    if (!paidOrder) return;
    setPaidOnline(true);
    setPlaced(paidOrder);
    setCart([]);
    clearCheckout();
    void qc.invalidateQueries({ queryKey: getGetWebGuestQueryKey() });
    void me.refetch();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };
  useEffect(() => {
    if (checkoutIds.orderId && checkoutQuery.data?.status === 'paid') confirmPaid({
      number: checkoutQuery.data.number,
      totalCents: checkoutQuery.data.totalCents,
      pickupMinutes: checkoutQuery.data.pickupMinutes,
    });
  }, [checkoutIds.orderId, checkoutQuery.data?.status, checkoutQuery.data?.number]);
  const signOut = () => { setToken(null); setSignedIn(false); qc.removeQueries({ queryKey: getGetWebGuestQueryKey() }); };
  const expired = (me.error as { status?: number } | null)?.status === 401;
  const account = signedIn && !expired ? me.data : undefined;
  const readyOrders = account?.orders.filter((order) => order.pickupStatus === 'ready') ?? [];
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
      onSuccess: (result) => { setPaidOnline(false); setPlaced(result); setCart([]); clearCheckout(); void qc.invalidateQueries({ queryKey: getGetWebGuestQueryKey() }); void me.refetch(); window.scrollTo({ top: 0, behavior: 'smooth' }); },
      onError: (problem) => { if ((problem as { status?: number }).status === 401) signOut(); setError(errorText(problem)); },
    });
  };
  const startCardCheckout = () => {
    if (!dataForCheckout?.cardPaymentsEnabled || !cart.length || !account) return;
    setError('');
    setPaymentError('');
    setPaymentNotice('');
    const checkoutId = checkoutIds.checkoutId ?? globalThis.crypto.randomUUID();
    setCheckoutIds({ checkoutId, orderId: null });
    setCreatedCheckout(null);
    createCardCheckout.mutate({
      data: {
        checkoutId,
        items: cart.map(({ menuItemId, quantity, modifierOptionIds }) => ({ menuItemId, quantity, modifierOptionIds })),
      },
    }, {
      onSuccess: (result) => {
        setCheckoutIds({ checkoutId, orderId: result.orderId });
        setCreatedCheckout(result);
      },
      onError: (problem) => setPaymentError(errorText(problem, 'We could not start secure checkout. Please try again.')),
    });
  };
  const verifyCardPayment = () => {
    if (!checkoutIds.orderId) return;
    setPaymentError('');
    confirmCardCheckout.mutate({ orderId: checkoutIds.orderId }, {
      onSuccess: (result) => {
        if (result.status === 'paid') confirmPaid(result.order);
        else if (result.status === 'processing') {
          setPaymentNotice(result.message || 'Payment is processing. We are checking with the payment provider.');
          void checkoutQuery.refetch();
          void qc.invalidateQueries({ queryKey: getGetWebGuestQueryKey() });
        } else if (result.status === 'requires_payment_method') {
          setPaymentNotice('');
          setPaymentError(result.message || 'That card could not be charged. Update your card details and try again.');
          void checkoutQuery.refetch();
        } else {
          setPaymentNotice(result.message || 'This checkout was canceled.');
          clearCheckout();
        }
      },
      onError: (problem) => setPaymentError(errorText(problem, 'We could not verify the payment yet. Try checking again.')),
    });
  };
  const cancelCheckout = () => {
    if (!checkoutIds.orderId) {
      clearCheckout();
      return;
    }
    setPaymentError('');
    cancelCardCheckout.mutate({ orderId: checkoutIds.orderId }, {
      onSuccess: (result) => {
        if (result.status === 'canceled') clearCheckout();
        else if (result.status === 'paid') confirmPaid(result.order);
        else setPaymentNotice(result.message || 'The payment is still processing. We will keep checking its status.');
      },
      onError: (problem) => setPaymentError(errorText(problem, 'We could not cancel this checkout. Please try again.')),
    });
  };
  const dataForCheckout = store.data;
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
    <header className="web-topbar"><a className="web-brand" href="/order" aria-label="Bell WEB ordering"><img src={logo ?? `${import.meta.env.BASE_URL}${isDark ? 'bell-logo.png' : 'bell-logo-light.png'}`} alt="Bell"/><span className="web-brand-rule"/><span className="web-brand-label">WEB<br/><small>ORDERING</small></span></a><div className="web-topbar-right"><span className="web-pickup-chip"><Clock3 size={15}/> Pickup in about {data.pickupMinutes} min</span><a className="web-account-link" href={`${import.meta.env.BASE_URL}account`} data-testid="link-account"><UserRound size={17}/><span>{account ? account.name.split(' ')[0] : 'Sign in'}</span></a><a className="web-cart-jump" href="#your-order" data-testid="link-cart"><ShoppingBag size={17}/><span>Your bag</span><b>{itemCount}</b></a><button type="button" className="web-theme-toggle" aria-label={isDark ? 'Switch to light theme' : 'Switch to dark theme'} aria-pressed={isDark} title={isDark ? 'Switch to light theme' : 'Switch to dark theme'} data-testid="button-web-theme-toggle" onClick={() => setIsDark((dark) => !dark)}>{isDark ? <Sun size={17}/> : <Moon size={17}/>}</button></div></header>
    <section className="web-store-hero" aria-label="Store information">
      <div className="web-hero-copy"><span className="web-kicker">PICKUP • MADE FRESH</span><h1 data-testid="text-store-heading"><span>WEB</span> / {data.name}</h1>{data.headline && <p className="web-headline">{data.headline}</p>}<div className="web-store-meta">{data.address && <span><MapPin size={15}/>{data.address}</span>}{data.hours && <span><Clock3 size={15}/>{data.hours}</span>}</div></div>
      <div className="web-hero-note"><span className="web-note-mark"><Bell size={19}/></span><p>{data.about || 'Order ahead. We’ll have it ready when you arrive.'}</p>{data.phone && <a href={`tel:${data.phone}`} data-testid="link-store-phone">Questions? {data.phone}<ArrowRight size={14}/></a>}</div>
    </section>
    {!data.published ? <section className="web-unpublished" data-testid="web-closed"><span className="web-kicker">ONLINE PICKUP</span><h2>Ordering is taking a pause.</h2><p>Check back soon, or give the store a call.</p>{data.phone && <a href={`tel:${data.phone}`}>{data.phone}</a>}</section> : <>
      {readyOrders.map((ready) => <section className="web-ready-alert" key={`${ready.number}${ready.at}`} role="status" aria-live="polite" data-testid={`web-ready-order-${ready.number}`}><span className="web-ready-alert-icon"><Cloche size={23}/></span><div className="web-ready-alert-copy"><span className="web-ready-alert-label">PICKUP READY</span><h2>Ready for pickup</h2><p>Order <b>#{ready.number}</b> is ready at {data.name}.</p></div></section>)}
      {placed && <section className="web-confirmation" role="status" data-testid="web-placed"><span className="web-confirm-icon"><Check size={21}/></span><div><span className="web-kicker">{paidOnline ? 'PAYMENT VERIFIED' : 'ORDER RECEIVED'}</span><h2>{paidOnline ? 'Paid securely. We’ll see you soon.' : 'Thanks — we’ve got it.'}</h2><p>Order <b>#{placed.number}</b> · {money(placed.totalCents)} · ready in about {placed.pickupMinutes} minutes. {paidOnline ? 'Your payment is confirmed.' : 'Pay when you pick up.'}</p></div><button type="button" aria-label="Dismiss order confirmation" onClick={() => setPlaced(null)} data-testid="button-dismiss-confirmation"><X size={18}/></button></section>}
      <div className="web-section-heading"><div><span className="web-kicker">THE MENU</span><h2>Good things, made to order.</h2></div><span className="web-menu-count">{data.items.length} items</span></div>
      <div className="web-category-bar" role="tablist" aria-label="Menu categories">{categories.map((category) => <button type="button" role="tab" aria-selected={activeCategory === category} className={`web-category ${activeCategory === category ? 'active' : ''}`} key={category} onClick={() => setActiveCategory(category)} data-testid={`tab-category-${category.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`}>{category}<span>{data.items.filter((item) => item.category === category).length}</span></button>)}</div>
      <div className="web-layout">
        <section className="web-catalog" aria-label="Menu items">
          {categories.map((category) => <section className={`web-category-section ${activeCategory === category ? 'is-active' : ''}`} key={category} aria-label={category}>
            <div className="web-category-title"><span>{category}</span><i/></div>
            <MenuPages items={data.items.filter((item) => item.category === category)} onAdd={(item) => item.modifierGroups.length ? setChoosing(item) : add(item, [])}/>
          </section>)}
          {!data.items.length && <div className="web-empty-menu" data-testid="status-empty-menu"><span className="web-kicker">MENU IN THE WORKS</span><h3>Something good is coming.</h3><p>Check back a little later to see what’s cooking.</p></div>}
        </section>
        <aside className="web-sidebar" id="your-order">
          <section className="web-order-panel"><div className="web-panel-heading"><div><span className="web-kicker">PICKUP ORDER</span><h2>Your bag <span>{itemCount}</span></h2></div><ShoppingBag size={19}/></div>
            {cart.length === 0 ? <div className="web-cart-empty"><span className="web-empty-bag"><ShoppingBag size={21}/></span><strong>Your bag is waiting.</strong><p>Add a favorite from the menu to get started.</p></div> : <div className="web-cart-lines">{cart.map((line) => <div className="web-cart-line" key={line.key} data-testid={`row-cart-${line.menuItemId}`}><div className="web-cart-copy"><strong>{line.name}</strong>{line.choices && <small>{line.choices}</small>}<span>{money(line.priceCents)} each</span></div><div className="web-cart-controls"><button type="button" aria-label={`Remove one ${line.name}`} onClick={() => removeOne(line.key)} data-testid={`button-remove-${line.menuItemId}`}><Minus size={14}/></button><b>{line.quantity}</b><button type="button" aria-label={`Add one ${line.name}`} disabled={line.quantity >= 10} onClick={() => setCart((lines) => lines.map((entry) => entry.key === line.key ? { ...entry, quantity: Math.min(10, entry.quantity + 1) } : entry))} data-testid={`button-increase-${line.menuItemId}`}><Plus size={14}/></button></div><strong className="web-line-total">{money(line.priceCents * line.quantity)}</strong></div>)}</div>}
            <div className="web-subtotal"><span>Subtotal</span><strong data-testid="text-cart-subtotal">{money(total)}</strong></div><p className="web-tax-note">{checkout ? 'Tax is included in the secure total. Card payment is charged immediately when confirmed.' : 'Tax is calculated at checkout · pay at pickup or online now'}</p>{error && <div className="error-banner" role="alert" data-testid="status-order-error">{error}</div>}
            {account ? <><div className="web-payment-choice">
              {!checkoutIds.orderId && <><button type="button" className="web-checkout-button" data-testid="button-place-order" disabled={!cart.length || place.isPending || createCardCheckout.isPending} onClick={order}>{place.isPending ? 'Sending your order…' : <>Pay at pickup <ArrowRight size={17}/></>}</button>
              {data.cardPaymentsEnabled && <button type="button" className="web-card-start" data-testid="button-start-card-checkout" disabled={!cart.length || place.isPending || createCardCheckout.isPending} onClick={startCardCheckout}>{createCardCheckout.isPending ? 'Preparing secure checkout…' : <><CreditCard size={16}/> Pay online now</>}</button>}
              {!data.cardPaymentsEnabled && <p className="web-card-unavailable" data-testid="status-card-checkout-disabled">Online card payment is not available yet. You can pay when you pick up.</p>}</>}
              {createCardCheckout.isPending && <div className="web-payment-status" role="status"><span className="web-loading-dot"/> Setting up a secure payment session…</div>}
              {checkoutIds.orderId && <section className="web-payment-box" aria-label="Secure card payment">
                <div className="web-payment-box-head"><span className="web-secure-mark"><LockKeyhole size={15}/></span><div><b>Secure card payment</b><small>Charged now · {checkout ? money(checkout.totalCents) : money(total)}</small></div><span className="web-secure-label">STRIPE TEST</span></div>
                {checkoutQuery.isLoading && !checkout && <div className="web-payment-status"><span className="web-loading-dot"/> Resuming your checkout…</div>}
                {checkoutQuery.isError && !checkout && <div className="web-payment-status web-payment-error" role="alert"><p>{errorText(checkoutQuery.error, 'We could not resume secure checkout.')}</p><button type="button" className="web-text-button" onClick={() => void checkoutQuery.refetch()}>Try again</button></div>}
                {checkout?.status === 'processing' && <div className="web-payment-status" role="status"><span className="web-loading-dot"/> Payment processing. We are checking its status before confirming your order.</div>}
                {checkout?.status === 'canceled' && <div className="web-payment-status" role="status">This checkout was canceled. Your bag is still here.</div>}
                {checkout?.status === 'paid' && <div className="web-payment-status" role="status">Payment verified. Updating your order…</div>}
                {checkout?.status === 'ready' && checkout.clientSecret && stripePromise && !paymentNotice && <Elements stripe={stripePromise} options={{ clientSecret: checkout.clientSecret, appearance: { theme: isDark ? 'night' : 'stripe', variables: { colorPrimary: '#e99a2b', borderRadius: '3px', fontFamily: 'Poppins, sans-serif' } } }}>
                  <StripePaymentForm busy={confirmCardCheckout.isPending} error={paymentError} onError={setPaymentError} onVerify={verifyCardPayment}/>
                </Elements>}
                {checkout?.status === 'ready' && !checkout.clientSecret && <div className="web-payment-status" role="status">Secure payment details are not ready yet. Check again in a moment.<button type="button" className="web-text-button" onClick={() => void checkoutQuery.refetch()}>Check status</button></div>}
                {paymentError && !(checkout?.status === 'ready' && checkout.clientSecret) && <div className="error-banner" role="alert" data-testid="status-card-payment-error">{paymentError}</div>}
                {paymentNotice && <div className="web-payment-status" role="status">{paymentNotice}</div>}
                {checkout?.status === 'canceled' && <button type="button" className="web-text-button" onClick={clearCheckout}>Return to your bag</button>}
                {checkoutIds.orderId && checkout?.status !== 'paid' && <div className="web-payment-actions"><button type="button" className="web-text-button" disabled={confirmCardCheckout.isPending} onClick={verifyCardPayment}>Check payment status</button><button type="button" className="web-text-button" disabled={cancelCardCheckout.isPending} onClick={cancelCheckout}>{cancelCardCheckout.isPending ? 'Canceling…' : 'Cancel checkout'}</button></div>}
              </section>}
            </div><div className="web-account-row"><a className="web-text-button" href={`${import.meta.env.BASE_URL}account`}><UserRound size={15}/> My account</a><button type="button" onClick={signOut} className="web-text-button" data-testid="button-sign-out">Sign out</button></div></> : signedIn && !expired ? <div className="web-profile-loading" data-testid="status-profile-loading"><span className="web-loading-dot"/> Loading your profile…</div> : <ProfileForm onSignedIn={(token) => { setToken(token); qc.removeQueries({ queryKey: getGetWebGuestQueryKey() }); setSignedIn(true); if (expired) void me.refetch(); }}/ >}
          </section>
          <div className="web-trust-note"><span><Check size={14}/></span><p>{checkout ? `Payment details are collected securely by Stripe. ${data.name} never sees or stores your card number.` : `Prepared fresh by ${data.name}. ${data.cardPaymentsEnabled ? 'Choose to pay online now or at pickup.' : 'Pay in person at pickup.'}`}</p></div>
        </aside>
      </div>
    </>}
    {choosing && <Choices item={choosing} onClose={() => setChoosing(null)} onAdd={(ids) => { add(choosing, ids); setChoosing(null); }}/ >}
    <footer className="web-footer"><span>GOOD FOOD, GOOD PEOPLE.</span><span>POWERED BY <b>BELL</b> · WEB ORDERING</span></footer>
  </main>;
}

const ROWS = 4;
const phone = window.matchMedia('(max-width:700px)');
const tablet = window.matchMedia('(min-width:701px) and (max-width:1100px)');
const columnsForViewport = () => phone.matches ? 1 : tablet.matches ? 2 : 3;

/** One category as paged grids on larger screens and a horizontal card row on phones. */
function MenuPages({ items, onAdd }: { items: WebItem[]; onAdd: (item: WebItem) => void }) {
  const [columns, setColumns] = useState(columnsForViewport);
  const [page, setPage] = useState(0);
  const track = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const change = () => { setColumns(columnsForViewport()); setPage(0); track.current?.scrollTo({ left: 0 }); };
    phone.addEventListener('change', change);
    tablet.addEventListener('change', change);
    return () => {
      phone.removeEventListener('change', change);
      tablet.removeEventListener('change', change);
    };
  }, []);
  const size = columns === 1 ? Math.max(items.length, 1) : columns * ROWS;
  const pages = Array.from({ length: Math.ceil(items.length / size) }, (_, index) => items.slice(index * size, (index + 1) * size));
  const go = (to: number) => track.current?.scrollTo({ left: to * (track.current.clientWidth + 12), behavior: 'smooth' });
  return <>
    <div className="web-menu-track" ref={track} aria-label="Browse menu items horizontally" tabIndex={0} onScroll={(event) => setPage(Math.round(event.currentTarget.scrollLeft / (event.currentTarget.clientWidth + 12)))}>
      {pages.map((entries, pageIndex) => <div className="web-product-grid" key={pageIndex}>{entries.map((item, index) => {
        const image = menuImageSrc(item.imageUrl);
        return <article className={`web-product-card ${image ? 'has-image' : ''}`} key={item.id} data-testid={`card-product-${item.id}`}>
          {image && <img className="web-product-image" src={image} alt="" loading="lazy" />}
          <div className="web-product-details">
            <div className="web-product-index"><span>FROM THE KITCHEN</span><span>{String(pageIndex * size + index + 1).padStart(2, '0')}</span></div>
            <div className="web-product-content"><h3 data-testid={`text-product-${item.id}`}>{item.name}</h3>{item.description && <p>{item.description}</p>}</div>
            <div className="web-product-bottom"><strong data-testid={`text-price-${item.id}`}>{money(item.priceCents)}</strong><button type="button" className="web-add-button" aria-label={`Add ${item.name}`} onClick={() => onAdd(item)} data-testid={`button-add-${item.id}`}><Plus size={17}/><span>Add</span></button></div>
          </div>
        </article>;
      })}</div>)}
    </div>
    {pages.length > 1 && <nav className="web-pager" aria-label="Menu pages">
      <button type="button" className="web-pager-arrow" aria-label="Previous page" disabled={page === 0} onClick={() => go(page - 1)}><ChevronLeft size={17}/></button>
      {pages.map((_, index) => <button type="button" key={index} className={`web-pager-dot ${index === page ? 'active' : ''}`} aria-label={`Page ${index + 1} of ${pages.length}`} aria-current={index === page} onClick={() => go(index)}/>)}
      <button type="button" className="web-pager-arrow" aria-label="Next page" disabled={page === pages.length - 1} onClick={() => go(page + 1)}><ChevronRight size={17}/></button>
    </nav>}
  </>;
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

function StripePaymentForm({ busy, error, onError, onVerify }: {
  busy: boolean;
  error: string;
  onError: (message: string) => void;
  onVerify: () => void;
}) {
  const stripe = useStripe();
  const elements = useElements();
  const [submitting, setSubmitting] = useState(false);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!stripe || !elements || submitting || busy) return;
    setSubmitting(true);
    onError('');
    const validation = await elements.submit();
    if (validation.error) {
      onError(validation.error.message || 'Check your card details and try again.');
      setSubmitting(false);
      return;
    }
    const result = await stripe.confirmPayment({
      elements,
      confirmParams: { return_url: window.location.href },
      redirect: 'if_required',
    });
    if (result.error) onError(result.error.message || 'Your card could not be confirmed. Try another payment method.');
    else onVerify();
    setSubmitting(false);
  };
  return <form className="web-stripe-form" onSubmit={submit}>
    <PaymentElement options={{ layout: 'tabs' }}/>
    {error && <div className="error-banner" role="alert" data-testid="status-card-payment-error">{error}</div>}
    <p className="web-stripe-privacy"><LockKeyhole size={13}/> Stripe test mode. No real money moves. Card details go directly to Stripe, not Bell.</p>
    <button type="submit" className="web-checkout-button" data-testid="button-confirm-card-payment" disabled={!stripe || submitting || busy}>
      {submitting || busy ? 'Confirming secure payment…' : <>Pay securely <ArrowRight size={17}/></>}
    </button>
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
