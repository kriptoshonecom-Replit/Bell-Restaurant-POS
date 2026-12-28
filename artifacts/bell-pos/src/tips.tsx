import { FormEvent, useState } from 'react';
import { useAdjustTip, useListClosedPayments } from '@workspace/api-client-react';
import type { ClosedPayment } from '@workspace/api-client-react';
import { errorText, money } from '@/session';

/** Tip changes on checks closed since the last end of day. */
export function TipsPanel() {
  const payments = useListClosedPayments();
  const [message, setMessage] = useState('');
  if (payments.isError) return <div className="error-banner" role="alert">{errorText(payments.error)}</div>;
  if (!payments.data) return <div className="dialog-copy">Loading closed checks…</div>;
  return <>
    {message && <div className="status-message" role="status" data-testid="tip-message">{message}</div>}
    {payments.data.length === 0 && <div className="dialog-copy">No checks have been closed since the last end of day.</div>}
    {payments.data.map((payment) => <TipRow key={payment.id} payment={payment} onDone={(text) => { setMessage(text); void payments.refetch(); }} />)}
  </>;
}

function TipRow({ payment, onDone }: { payment: ClosedPayment; onDone: (message: string) => void }) {
  const adjust = useAdjustTip();
  const [tip, setTip] = useState((payment.tipCents / 100).toFixed(2));
  const cents = Math.round(Number(tip) * 100);
  const save = (event: FormEvent) => {
    event.preventDefault();
    adjust.mutate({ paymentId: payment.id, data: { tipCents: cents } }, { onSuccess: (result) => onDone(result.message), onError: (error) => onDone(errorText(error)) });
  };
  return <form className="manager-row" onSubmit={save} data-testid={`tip-row-${payment.id}`}>
    <div><strong>{payment.label} · {money(payment.amountCents)}</strong><span>{new Date(payment.paidAt).toLocaleTimeString()} · {payment.staffName} · {payment.tenderType}{payment.provider === 'stripe' && ' · changes Bell records only, not the card charge'}</span></div>
    <input className="field-input tip-input" aria-label={`Tip for ${payment.label}`} type="number" min={0} max={10000} step={0.01} required value={tip} onChange={(event) => setTip(event.target.value)} />
    <button className="button small" data-testid={`save-tip-${payment.id}`} disabled={adjust.isPending || tip === '' || cents === payment.tipCents}>Save tip</button>
  </form>;
}
