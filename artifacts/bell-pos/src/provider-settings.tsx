// Stripe and Resend setup, shown in Manage store and the back office.
import { FormEvent, useState } from 'react';
import {
  useGetProviderSettings, useSaveResendSettings, useSaveStripeSettings, useSendTestEmail, useTestStripeConnection,
  type ProviderSettings,
} from '@workspace/api-client-react';
import { errorText } from '@/session';

type SecretStatus = ProviderSettings['stripe']['secretKey'];
type Say = { onSuccess: (result: { message: string }) => void; onError: (error: unknown) => void };

/** Write-only: a saved value is never sent back to the screen. */
function SecretField({ label, placeholder, status, value, onChange, onRemove, busy }: {
  label: string; placeholder: string; status: SecretStatus; value: string; busy: boolean;
  onChange: (value: string) => void; onRemove: () => void;
}) {
  const text = status.state === 'missing' ? 'Not added' : status.state === 'invalid' ? 'Not usable. Enter it again'
    : status.source === 'saved' ? 'Saved here' : 'Added in Replit';
  return <div>
    <label className="field-label">{label}
      <input className="field-input" type="password" autoComplete="new-password" spellCheck={false} maxLength={255} placeholder={status.state === 'missing' ? placeholder : 'Leave empty to keep the current one'} value={value} onChange={(event) => onChange(event.target.value)} />
    </label>
    <div className="secret-state">
      <span className={`provider-state ${status.state}`}>{text}</span>
      {status.source === 'saved' && <button type="button" className="button small" disabled={busy} onClick={() => { if (window.confirm(`Remove the saved ${label.toLowerCase()}?`)) onRemove(); }}>Remove</button>}
    </div>
  </div>;
}

const Out = ({ href, children }: { href: string; children: string }) => <a href={href} target="_blank" rel="noreferrer">{children}</a>;

export function ProviderSettingsPanel({ provider, onNotice }: { provider: 'stripe' | 'resend'; onNotice?: (text: string, tone?: 'success' | 'error') => void }) {
  const query = useGetProviderSettings();
  const [localNotice, setLocalNotice] = useState<{ text: string; failed: boolean } | null>(null);
  const notify = (text: string, tone: 'success' | 'error' = 'success') => {
    if (onNotice) onNotice(text, tone);
    else setLocalNotice(text ? { text, failed: tone === 'error' } : null);
  };
  const say: Say = {
    onSuccess: (result) => { notify(result.message); void query.refetch(); },
    onError: (error) => notify(errorText(error), 'error'),
  };
  if (!query.data) return query.isError
    ? <div className="error-banner" role="alert">{errorText(query.error)}</div>
    : <p className="dialog-copy">Loading settings…</p>;
  return <div className="provider-settings">
    {!onNotice && localNotice && <div className={localNotice.failed ? 'error-banner' : 'status-message'} role={localNotice.failed ? 'alert' : 'status'}>{localNotice.text}</div>}
    {provider === 'stripe' ? <StripePanel data={query.data.stripe} say={say} /> : <ResendPanel data={query.data.resend} say={say} />}
  </div>;
}

function StripePanel({ data, say }: { data: ProviderSettings['stripe']; say: Say }) {
  const save = useSaveStripeSettings();
  const test = useTestStripeConnection();
  const [key, setKey] = useState(data.publishableKey);
  const [copied, setCopied] = useState('');
  const [secretKey, setSecretKey] = useState('');
  const [webhookSecret, setWebhookSecret] = useState('');
  const webhook = `${window.location.origin}/api/webhooks/stripe`;
  // A key that only comes from Replit stays there unless it is changed here.
  const publishableKey = data.publishableKeySource === 'environment' && key.trim() === data.publishableKey ? '' : key.trim();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    save.mutate({ data: { publishableKey, secretKey, webhookSecret } }, {
      ...say,
      onSuccess: (result) => { say.onSuccess(result); setSecretKey(''); setWebhookSecret(''); },
    });
  };
  const savedPublishable = data.publishableKeySource === 'saved' ? data.publishableKey : '';
  const remove = (which: 'removeSecretKey' | 'removeWebhookSecret') => save.mutate({ data: { publishableKey: savedPublishable, [which]: true } }, say);
  return <>
    <h3>Stripe payments (test mode)</h3>
    <p className="dialog-copy">Only test keys work, so no real money moves. These settings apply to the whole Bell installation.</p>
    <form className="manager-form" onSubmit={submit}>
      <label className="field-label">Publishable key
        <input className="field-input" data-testid="input-stripe-publishable" placeholder="pk_test_…" autoComplete="off" spellCheck={false} maxLength={255} value={key} onChange={(event) => setKey(event.target.value)} />
      </label>
      <p className="dialog-copy">{data.publishableKeySource === 'saved' ? 'Using the key saved here. Clear and save to go back to the Replit value.' : data.publishableKeySource === 'environment' ? 'Using the value already set in Replit. Saving here replaces it.' : 'No publishable key yet.'}</p>
      <SecretField label="Secret key" placeholder="sk_test_…" status={data.secretKey} value={secretKey} onChange={setSecretKey} busy={save.isPending} onRemove={() => remove('removeSecretKey')} />
      <SecretField label="Webhook signing secret" placeholder="whsec_…" status={data.webhookSecret} value={webhookSecret} onChange={setWebhookSecret} busy={save.isPending} onRemove={() => remove('removeWebhookSecret')} />
      <button className="button primary" disabled={save.isPending}>Save payment settings</button>
      <button type="button" className="button" disabled={test.isPending} onClick={() => test.mutate(undefined, say)}>{test.isPending ? 'Testing…' : 'Test saved secret key'}</button>
    </form>
    <label className="field-label">Webhook endpoint address
      <input className="field-input" readOnly value={webhook} onFocus={(event) => event.target.select()} />
    </label>
    <button type="button" className="button small" onClick={() => void navigator.clipboard.writeText(webhook).then(() => setCopied('Copied'), () => setCopied('Select the address and copy it'))}>{copied || 'Copy address'}</button>
    <h3>How to set up</h3>
    <ol className="setup-steps">
      <li>Sign in at <Out href="https://dashboard.stripe.com">dashboard.stripe.com</Out> and switch to a sandbox (test mode).</li>
      <li><b>Publishable key:</b> open <Out href="https://dashboard.stripe.com/test/apikeys">Developers → API keys</Out>. Copy the key starting <code>pk_test_</code>, paste it above and save.</li>
      <li><b>Secret key:</b> on the same page, reveal and copy the key starting <code>sk_test_</code>, paste it into <b>Secret key</b> above and save.</li>
      <li><b>Webhook:</b> publish the project first, then open this screen on the published site so the address above is the live one. In <Out href="https://dashboard.stripe.com/test/webhooks">Developers → Webhooks</Out>, add an endpoint (destination) with that address and select the event <code>payment_intent.succeeded</code>.</li>
      <li><b>Signing secret:</b> open the new webhook, reveal the value starting <code>whsec_</code>, paste it into <b>Webhook signing secret</b> above and save.</li>
      <li>Press <b>Test saved secret key</b>.</li>
    </ol>
    <p className="dialog-copy">All three keys must come from the same Stripe sandbox. Saved secrets are encrypted and never shown again. Before switching to another Stripe account, charge or close any pending card payments.</p>
  </>;
}

function ResendPanel({ data, say }: { data: ProviderSettings['resend']; say: Say }) {
  const save = useSaveResendSettings();
  const test = useSendTestEmail();
  const [form, setForm] = useState({ fromEmail: data.fromEmail, fromName: data.fromName });
  const [to, setTo] = useState('');
  const [apiKey, setApiKey] = useState('');
  return <>
    <h3>Resend email</h3>
    <p className="dialog-copy">Connects Bell to Resend. For now Bell only sends the test email below. These settings apply to the whole Bell installation.</p>
    <form className="manager-form" onSubmit={(event) => {
      event.preventDefault();
      save.mutate({ data: { ...form, apiKey } }, { ...say, onSuccess: (result) => { say.onSuccess(result); setApiKey(''); } });
    }}>
      <SecretField label="API key" placeholder="re_…" status={data.apiKey} value={apiKey} onChange={setApiKey} busy={save.isPending} onRemove={() => save.mutate({ data: { fromEmail: data.fromEmail, fromName: data.fromName, removeApiKey: true } }, say)} />
      <label className="field-label">Sender name<input className="field-input" maxLength={60} placeholder="Example: Bell" value={form.fromName} onChange={(event) => setForm({ ...form, fromName: event.target.value })} /></label>
      <label className="field-label">Sender email<input className="field-input" data-testid="input-resend-from" type="email" maxLength={120} placeholder="Example: orders@yourdomain.com" value={form.fromEmail} onChange={(event) => setForm({ ...form, fromEmail: event.target.value })} /></label>
      <button className="button primary" disabled={save.isPending}>Save email settings</button>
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
      <li>Paste it into <b>API key</b> above and save, then send a test email.</li>
    </ol>
    <p className="dialog-copy">Without a verified domain, you can try <code>onboarding@resend.dev</code> as the sender, but only to your own Resend account email. No webhook is needed for sending.</p>
  </>;
}
