// Stripe and Resend setup, shown in Manage store and the back office.
import { FormEvent, useState } from 'react';
import {
  useGetProviderSettings, useSaveResendSettings, useSaveStripeSettings, useSendTestEmail, useTestStripeConnection,
  type ProviderSettings,
} from '@workspace/api-client-react';
import { errorText } from '@/session';

type State = ProviderSettings['stripe']['secretKey'];
type Say = { onSuccess: (result: { message: string }) => void; onError: (error: unknown) => void };

function Status({ name, state, wrong }: { name: string; state: State; wrong: string }) {
  return <div className="manager-row">
    <div><strong>{name}</strong><span>Replit secret</span></div>
    <span className={`provider-state ${state}`} data-testid={`status-${name}`}>{state === 'ready' ? 'Added' : state === 'missing' ? 'Not added' : wrong}</span>
  </div>;
}

const Out = ({ href, children }: { href: string; children: string }) => <a href={href} target="_blank" rel="noreferrer">{children}</a>;

export function ProviderSettingsPanel({ provider }: { provider: 'stripe' | 'resend' }) {
  const query = useGetProviderSettings();
  const [notice, setNotice] = useState<{ text: string; failed: boolean } | null>(null);
  const say: Say = {
    onSuccess: (result) => { setNotice({ text: result.message, failed: false }); void query.refetch(); },
    onError: (error) => setNotice({ text: errorText(error), failed: true }),
  };
  if (!query.data) return query.isError
    ? <div className="error-banner" role="alert">{errorText(query.error)}</div>
    : <p className="dialog-copy">Loading settings…</p>;
  return <div className="provider-settings">
    {notice && <div className={notice.failed ? 'error-banner' : 'status-message'} role={notice.failed ? 'alert' : 'status'}>{notice.text}</div>}
    {provider === 'stripe' ? <StripePanel data={query.data.stripe} say={say} /> : <ResendPanel data={query.data.resend} say={say} />}
  </div>;
}

function StripePanel({ data, say }: { data: ProviderSettings['stripe']; say: Say }) {
  const save = useSaveStripeSettings();
  const test = useTestStripeConnection();
  const [key, setKey] = useState(data.publishableKey);
  const [copied, setCopied] = useState('');
  const webhook = `${window.location.origin}/api/webhooks/stripe`;
  const submit = (event: FormEvent) => { event.preventDefault(); save.mutate({ data: { publishableKey: key.trim() } }, say); };
  return <>
    <h3>Stripe payments (test mode)</h3>
    <p className="dialog-copy">Only test keys work, so no real money moves. These settings apply to the whole Bell installation.</p>
    <Status name="STRIPE_SECRET_KEY" state={data.secretKey} wrong="Not a test key" />
    <Status name="STRIPE_WEBHOOK_SECRET" state={data.webhookSecret} wrong="Must start with whsec_" />
    <form className="manager-form" onSubmit={submit}>
      <label className="field-label">Publishable key
        <input className="field-input" data-testid="input-stripe-publishable" placeholder="pk_test_…" autoComplete="off" spellCheck={false} maxLength={255} value={key} onChange={(event) => setKey(event.target.value)} />
      </label>
      <p className="dialog-copy">{data.publishableKeySource === 'saved' ? 'Using the key saved here. Clear and save to go back to the Replit value.' : data.publishableKeySource === 'environment' ? 'Using the value already set in Replit. Saving here replaces it.' : 'No publishable key yet.'}</p>
      <button className="button primary" disabled={save.isPending}>Save publishable key</button>
      <button type="button" className="button" disabled={test.isPending} onClick={() => test.mutate(undefined, say)}>{test.isPending ? 'Testing…' : 'Test secret key'}</button>
    </form>
    <label className="field-label">Webhook endpoint address
      <input className="field-input" readOnly value={webhook} onFocus={(event) => event.target.select()} />
    </label>
    <button type="button" className="button small" onClick={() => void navigator.clipboard.writeText(webhook).then(() => setCopied('Copied'), () => setCopied('Select the address and copy it'))}>{copied || 'Copy address'}</button>
    <h3>How to set up</h3>
    <ol className="setup-steps">
      <li>Sign in at <Out href="https://dashboard.stripe.com">dashboard.stripe.com</Out> and switch to a sandbox (test mode).</li>
      <li><b>Publishable key:</b> open <Out href="https://dashboard.stripe.com/test/apikeys">Developers → API keys</Out>. Copy the key starting <code>pk_test_</code>, paste it above and save.</li>
      <li><b>Secret key:</b> on the same page, reveal and copy the key starting <code>sk_test_</code>. In your Replit project, open <b>Secrets</b> and save it as <code>STRIPE_SECRET_KEY</code>.</li>
      <li><b>Webhook:</b> publish the project first, then open this screen on the published site so the address above is the live one. In <Out href="https://dashboard.stripe.com/test/webhooks">Developers → Webhooks</Out>, add an endpoint (destination) with that address and select the event <code>payment_intent.succeeded</code>.</li>
      <li><b>Signing secret:</b> open the new webhook, reveal the value starting <code>whsec_</code> and save it in Replit Secrets as <code>STRIPE_WEBHOOK_SECRET</code>.</li>
      <li>Restart the app (or publish again) so new secrets are picked up, then press <b>Test secret key</b>.</li>
    </ol>
    <p className="dialog-copy">All three keys must come from the same Stripe sandbox. Never paste a secret key or signing secret into this screen.</p>
  </>;
}

function ResendPanel({ data, say }: { data: ProviderSettings['resend']; say: Say }) {
  const save = useSaveResendSettings();
  const test = useSendTestEmail();
  const [form, setForm] = useState({ fromEmail: data.fromEmail, fromName: data.fromName });
  const [to, setTo] = useState('');
  return <>
    <h3>Resend email</h3>
    <p className="dialog-copy">Connects Bell to Resend. For now Bell only sends the test email below. These settings apply to the whole Bell installation.</p>
    <Status name="RESEND_API_KEY" state={data.apiKey} wrong="Must start with re_" />
    <form className="manager-form" onSubmit={(event) => { event.preventDefault(); save.mutate({ data: form }, say); }}>
      <label className="field-label">Sender name<input className="field-input" maxLength={60} placeholder="Example: Bell" value={form.fromName} onChange={(event) => setForm({ ...form, fromName: event.target.value })} /></label>
      <label className="field-label">Sender email<input className="field-input" data-testid="input-resend-from" type="email" maxLength={120} placeholder="Example: orders@yourdomain.com" value={form.fromEmail} onChange={(event) => setForm({ ...form, fromEmail: event.target.value })} /></label>
      <button className="button primary" disabled={save.isPending}>Save sender</button>
    </form>
    <form className="manager-form" onSubmit={(event) => { event.preventDefault(); test.mutate({ data: { to } }, say); }}>
      <label className="field-label">Send a test email to<input className="field-input" type="email" required maxLength={120} value={to} onChange={(event) => setTo(event.target.value)} /></label>
      <button className="button" disabled={test.isPending}>{test.isPending ? 'Sending…' : 'Send test email'}</button>
    </form>
    <h3>How to set up</h3>
    <ol className="setup-steps">
      <li>Create an account at <Out href="https://resend.com">resend.com</Out>.</li>
      <li><b>Sender address:</b> in <Out href="https://resend.com/domains">Domains</Out>, add your domain, add the DNS records Resend shows at your domain provider, and wait until it is verified. Then use an address on that domain above.</li>
      <li><b>API key:</b> in <Out href="https://resend.com/api-keys">API Keys</Out>, create a key with sending access and copy it (it starts <code>re_</code> and is shown once).</li>
      <li>In your Replit project, open <b>Secrets</b> and save it as <code>RESEND_API_KEY</code>.</li>
      <li>Restart the app (or publish again), then send a test email.</li>
    </ol>
    <p className="dialog-copy">Without a verified domain, you can try <code>onboarding@resend.dev</code> as the sender, but only to your own Resend account email. No webhook is needed for sending.</p>
  </>;
}
