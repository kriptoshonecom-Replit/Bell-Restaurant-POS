import { FormEvent, useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Elements, PaymentElement, useElements, useStripe } from '@stripe/react-stripe-js';
import { loadStripe } from '@stripe/stripe-js';
import { ArrowRight, CreditCard, LogOut, Moon, Plus, ShieldCheck, Sun, UserRound, X } from 'lucide-react';
import {
  getGetWebGuestQueryKey, getGetWebPaymentMethodsQueryKey,
  useConfirmWebCardSetup, useCreateWebCardSetup, useGetWebGuest, useGetWebPaymentMethods,
  useRegisterWebGuest, useRemoveWebPaymentMethod, useSetWebDefaultPaymentMethod, useSignInWebGuest,
} from '@workspace/api-client-react';
import { errorText, money, setToken, useKept } from '@/session';

const formatDate = (value: string) => new Date(value).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
const emitTheme = () => window.dispatchEvent(new Event('bell-theme-change'));

export function AccountPage() {
  const qc = useQueryClient();
  const [signedIn, setSignedIn] = useKept('signedIn', false);
  const [dark, setDark] = useState(() => localStorage.getItem('bell-theme') !== 'light');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [setup, setSetup] = useState<{ clientSecret: string; publishableKey: string } | null>(null);
  const guest = useGetWebGuest({ query: { queryKey: getGetWebGuestQueryKey(), enabled: signedIn, retry: false, refetchInterval: 5_000 } });
  const cards = useGetWebPaymentMethods({ query: { queryKey: getGetWebPaymentMethodsQueryKey(), enabled: signedIn } });
  const createSetup = useCreateWebCardSetup();
  const confirmSetup = useConfirmWebCardSetup();
  const removeCard = useRemoveWebPaymentMethod();
  const setDefault = useSetWebDefaultPaymentMethod();
  const stripePromise = useMemo(() => setup?.publishableKey ? loadStripe(setup.publishableKey) : null, [setup?.publishableKey]);
  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
    localStorage.setItem('bell-theme', dark ? 'dark' : 'light');
    emitTheme();
  }, [dark]);
  const signOut = () => {
    setToken(null);
    setSignedIn(false);
    qc.clear();
    setSetup(null);
    setError('');
    setNotice('You have signed out.');
  };
  const startSetup = () => {
    setError(''); setNotice('');
    createSetup.mutate({ data: { requestId: globalThis.crypto.randomUUID() } }, {
      onSuccess: (result) => setSetup(result),
      onError: (problem) => setError(errorText(problem, 'We could not start card setup. Please try again.')),
    });
  };
  const finishSetup = (setupIntentId: string) => {
    confirmSetup.mutate({ data: { setupIntentId } }, {
      onSuccess: () => {
        setSetup(null); setNotice('Your card has been securely saved.');
        void qc.invalidateQueries({ queryKey: getGetWebPaymentMethodsQueryKey() });
        void qc.invalidateQueries({ queryKey: getGetWebGuestQueryKey() });
      },
      onError: (problem) => setError(errorText(problem, 'The card was authorized but could not be attached. Try again.')),
    });
  };
  const expired = (guest.error as { status?: number } | null)?.status === 401;
  const account = signedIn && !expired ? guest.data : undefined;
  return <main className="web-page account-page">
    <header className="web-topbar">
      <a className="web-brand" href="/order" aria-label="Bell WEB ordering"><img src={`${import.meta.env.BASE_URL}${dark ? 'bell-logo.png' : 'bell-logo-light.png'}`} alt="Bell"/><span className="web-brand-rule"/><span className="web-brand-label">WEB<br/><small>ACCOUNT</small></span></a>
      <div className="web-topbar-right"><a className="account-menu-link" href="/order">Order pickup <ArrowRight size={15}/></a><button type="button" className="web-theme-toggle" aria-label={dark ? 'Switch to light theme' : 'Switch to dark theme'} data-testid="button-account-theme-toggle" onClick={() => setDark((value) => !value)}>{dark ? <Sun size={17}/> : <Moon size={17}/>}</button></div>
    </header>
    <section className="account-hero"><div><span className="web-kicker">BELL WEB · YOUR ACCOUNT</span><h1>{account ? `Good to see you, ${account.name.split(' ')[0]}.` : 'Your orders, all together.'}</h1><p>Pickup history, payment activity, and cards kept safely with Stripe.</p></div><div className="account-hero-mark"><UserRound size={27}/><span>GUEST<br/>PROFILE</span></div></section>
    {notice && <div className="account-notice" role="status" data-testid="status-account-notice">{notice}<button onClick={() => setNotice('')} aria-label="Dismiss notice"><X size={15}/></button></div>}
    {error && <div className="error-banner" role="alert" data-testid="status-account-error">{error}</div>}
    {!account ? signedIn && !expired ? <div className="account-loading"><div className="web-skeleton"/><div className="web-skeleton"/></div> : <AuthCard onSuccess={(token) => { setToken(token); setSignedIn(true); void qc.invalidateQueries({ queryKey: getGetWebGuestQueryKey() }); }} /> :
      <>
        <div className="account-grid">
          <section className="account-card account-profile">
            <div className="account-card-title"><div><span className="web-kicker">PROFILE</span><h2>Guest details</h2></div><span className="account-avatar">{account.name.split(/\s+/).map((part) => part[0]).slice(0, 2).join('').toUpperCase()}</span></div>
            <dl className="account-details"><div><dt>Name</dt><dd data-testid="text-account-name">{account.name}</dd></div><div><dt>Phone</dt><dd>{account.phone}</dd></div><div><dt>Email</dt><dd>{account.email}</dd></div><div><dt>Birthday</dt><dd>{account.birthDate ? formatDate(account.birthDate) : 'Not provided'}</dd></div></dl>
            <button type="button" className="account-signout" onClick={signOut} data-testid="button-account-sign-out"><LogOut size={15}/> Sign out</button>
          </section>
          <section className="account-card account-payment">
            <div className="account-card-title"><div><span className="web-kicker">PAYMENT</span><h2>Saved cards</h2></div><CreditCard size={20}/></div>
            {cards.isLoading && !cards.data ? <div className="card-skeleton"><div/><div/></div> :
              cards.isError && !cards.data ? <div className="account-empty"><p>Saved cards could not be loaded.</p><button className="web-text-button" onClick={() => void cards.refetch()}>Try again</button></div> :
              cards.data?.enabled ? cards.data.cards.length ? <div className="saved-card-list">{cards.data.cards.map((card) => <article className="saved-card-row" key={card.id} data-testid={`card-saved-${card.id}`}><span className="saved-card-icon"><CreditCard size={19}/></span><div className="saved-card-info"><strong>{card.brand} <span>•••• {card.last4}</span></strong><small>Expires {String(card.expMonth).padStart(2, '0')}/{card.expYear}{card.isDefault ? ' · Default' : ''}</small></div>{!card.isDefault && <button className="web-text-button" disabled={setDefault.isPending} onClick={() => { setError(''); setDefault.mutate({ data: { paymentMethodId: card.id } }, { onSuccess: () => { setNotice('Default card updated.'); void qc.invalidateQueries({ queryKey: getGetWebPaymentMethodsQueryKey() }); }, onError: (problem) => setError(errorText(problem)) }); }} data-testid={`button-default-card-${card.id}`}>Make default</button>}<button className="card-remove" aria-label={`Remove ${card.brand} ending ${card.last4}`} disabled={removeCard.isPending} onClick={() => { setError(''); removeCard.mutate({ paymentMethodId: card.id }, { onSuccess: () => { setNotice('Card removed.'); void qc.invalidateQueries({ queryKey: getGetWebPaymentMethodsQueryKey() }); }, onError: (problem) => setError(errorText(problem, 'This card could not be removed.')) }); }} data-testid={`button-remove-card-${card.id}`}><X size={16}/></button></article>)}</div> : <div className="account-empty"><span className="account-empty-mark"><CreditCard size={21}/></span><strong>No saved cards yet.</strong><p>Add a card for a faster checkout next time.</p></div> : <div className="account-empty"><p>Saved cards aren’t available for this store yet. You can still pay online at checkout.</p></div>}
            {cards.data?.enabled && !setup && <button type="button" className="account-add-card" disabled={createSetup.isPending} onClick={startSetup} data-testid="button-add-saved-card"><Plus size={16}/>{createSetup.isPending ? 'Preparing secure form…' : 'Add a card'}</button>}
            {setup && stripePromise && <div className="setup-card-box"><div className="setup-card-head"><ShieldCheck size={17}/><span>Card details go directly to Stripe. Bell never sees your card number.</span><button type="button" aria-label="Close add card form" onClick={() => setSetup(null)}><X size={15}/></button></div><Elements stripe={stripePromise} options={{ clientSecret: setup.clientSecret, appearance: { theme: dark ? 'night' : 'stripe', variables: { colorPrimary: '#e99a2b', borderRadius: '3px', fontFamily: 'Poppins, sans-serif' } } }}><SetupCardForm busy={confirmSetup.isPending} onError={setError} onConfirm={finishSetup}/></Elements></div>}
          </section>
        </div>
        <div className="account-lists">
          <section className="account-card account-history"><div className="account-card-title"><div><span className="web-kicker">PICKUP</span><h2>Order history</h2></div><span className="account-count">{account.orders.length} orders</span></div>
            {account.orders.length ? <div className="account-table">{account.orders.map((order) => <article className="account-history-row" key={`${order.number}-${order.at}`} data-testid={`row-account-order-${order.number}`}><div className="account-order-number"><strong>#{order.number}</strong><small>{formatDate(order.at)}</small></div><div className="account-order-summary">{order.summary}</div><div className="account-status"><span>{order.status.replaceAll('_', ' ')}</span><small>Pickup · {order.pickupStatus.replaceAll('_', ' ')}</small></div><strong className="account-amount">{money(order.totalCents)}</strong></article>)}</div> : <div className="account-empty"><strong>No pickup orders yet.</strong><p>Your Bell orders will appear here once you place one.</p><a className="web-text-button" href="/order">Explore the menu <ArrowRight size={13}/></a></div>}
          </section>
          <section className="account-card account-history"><div className="account-card-title"><div><span className="web-kicker">RECEIPTS</span><h2>Payment activity</h2></div><span className="account-count">{account.payments.length} payments</span></div>
            {account.payments.length ? <div className="account-table">{account.payments.map((payment) => <article className="account-history-row payment-row" key={`${payment.number}-${payment.at}`} data-testid={`row-account-payment-${payment.number}`}><div className="account-order-number"><strong>#{payment.number}</strong><small>{formatDate(payment.at)}</small></div><div className="account-order-summary">{payment.method}{payment.tipCents > 0 && <small>Tip {money(payment.tipCents)}</small>}</div><div className="account-status"><span>{payment.status.replaceAll('_', ' ')}</span></div><strong className="account-amount">{money(payment.amountCents)}</strong></article>)}</div> : <div className="account-empty"><strong>No payment activity yet.</strong><p>Completed payments will be listed here.</p></div>}
          </section>
        </div>
      </>}
    <footer className="web-footer"><span>GOOD FOOD, GOOD PEOPLE.</span><span>POWERED BY <b>BELL</b> · WEB ACCOUNT</span></footer>
  </main>;
}

function AuthCard({ onSuccess }: { onSuccess: (token: string) => void }) {
  const register = useRegisterWebGuest();
  const signIn = useSignInWebGuest();
  const [fresh, setFresh] = useState(false);
  const [draft, setDraft] = useState({ name: '', phone: '', email: '', birthDate: '', password: '' });
  const [error, setError] = useState('');
  const busy = register.isPending || signIn.isPending;
  const update = (key: keyof typeof draft, value: string) => setDraft((previous) => ({ ...previous, [key]: value }));
  const submit = (event: FormEvent) => {
    event.preventDefault(); setError('');
    const opts = { onSuccess: (result: { token: string }) => onSuccess(result.token), onError: (problem: unknown) => setError(errorText(problem, 'Check your details and try again.')) };
    if (fresh) register.mutate({ data: draft }, opts);
    else signIn.mutate({ data: { phone: draft.phone, password: draft.password } }, opts);
  };
  return <section className="account-auth-card"><div className="account-auth-intro"><span className="web-kicker">MEMBER CHECKOUT</span><h2>{fresh ? 'Make it yours.' : 'Welcome back.'}</h2><p>{fresh ? 'Save your details and keep every pickup order in one place.' : 'Sign in to see your order history and saved cards.'}</p></div><form onSubmit={submit} className="account-auth-form">
    {fresh && <label className="web-field">Name<input className="field-input" required maxLength={60} autoComplete="name" value={draft.name} onChange={(e) => update('name', e.target.value)} data-testid="account-register-name"/></label>}
    <label className="web-field">Phone<input className="field-input" type="tel" required autoComplete="tel" value={draft.phone} onChange={(e) => update('phone', e.target.value)} data-testid="account-auth-phone"/></label>
    {fresh && <><label className="web-field">Email<input className="field-input" type="email" required maxLength={120} autoComplete="email" value={draft.email} onChange={(e) => update('email', e.target.value)} data-testid="account-register-email"/></label><label className="web-field">Birthday <span>(optional)</span><input className="field-input" type="date" value={draft.birthDate} onChange={(e) => update('birthDate', e.target.value)} data-testid="account-register-birthday"/></label></>}
    <label className="web-field">Password{fresh && <span> · 8 characters minimum</span>}<input className="field-input" type="password" required minLength={fresh ? 8 : 1} maxLength={100} autoComplete={fresh ? 'new-password' : 'current-password'} value={draft.password} onChange={(e) => update('password', e.target.value)} data-testid="account-auth-password"/></label>
    {error && <div className="error-banner" role="alert">{error}</div>}<button className="web-checkout-button" disabled={busy} data-testid="button-account-auth-submit">{busy ? 'One moment…' : fresh ? 'Create profile' : 'Sign in'}<ArrowRight size={16}/></button><button type="button" className="web-text-button account-auth-switch" onClick={() => { setFresh((value) => !value); setError(''); }} data-testid="button-account-switch-mode">{fresh ? 'Already have a profile? Sign in' : 'New to Bell WEB? Create a profile'}</button>
  </form></section>;
}

function SetupCardForm({ busy, onError, onConfirm }: { busy: boolean; onError: (message: string) => void; onConfirm: (id: string) => void }) {
  const stripe = useStripe();
  const elements = useElements();
  const [submitting, setSubmitting] = useState(false);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!stripe || !elements || submitting || busy) return;
    setSubmitting(true); onError('');
    const result = await stripe.confirmSetup({ elements, redirect: 'if_required' });
    if (result.error) onError(result.error.message || 'Card setup could not be confirmed. Check the details and try again.');
    else if (result.setupIntent?.id) onConfirm(result.setupIntent.id);
    else onError('Stripe did not return a completed card setup. Please try again.');
    setSubmitting(false);
  };
  return <form onSubmit={submit} className="setup-stripe-form"><PaymentElement options={{ layout: 'tabs' }}/><button type="submit" className="web-checkout-button" disabled={!stripe || submitting || busy} data-testid="button-confirm-add-card">{submitting || busy ? 'Saving securely…' : 'Save card securely'}<ArrowRight size={16}/></button></form>;
}
