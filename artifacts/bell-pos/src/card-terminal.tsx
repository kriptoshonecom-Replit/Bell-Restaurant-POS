import { useEffect, useState } from 'react';
import { CreditCard } from 'lucide-react';
import { useCancelTerminalPayment, usePresentTestCard, useStartTerminalPayment } from '@workspace/api-client-react';
import type { PaymentTransaction, TerminalPayment } from '@workspace/api-client-react';

const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;
const errorText = (error: unknown) =>
  (error as { data?: { error?: string } })?.data?.error ?? 'Could not reach the test PIN pad. Try again.';

type Props = {
  orderId: string;
  totalCents: number;
  tipCents: number;
  getShiftId: () => string;
  staffId: string;
  onPendingChange: (pending: boolean) => void;
  onApproved: (transaction: PaymentTransaction) => void;
};

/** Emulated PIN pad backed by a Stripe Terminal simulated reader. */
export function CardTerminal({ orderId, totalCents, tipCents, getShiftId, staffId, onPendingChange, onApproved }: Props) {
  const start = useStartTerminalPayment();
  const present = usePresentTestCard();
  const cancel = useCancelTerminalPayment();
  const [payment, setPayment] = useState<TerminalPayment | null>(null);
  const [error, setError] = useState('');
  const busy = start.isPending || present.isPending || cancel.isPending;

  // Never leave the checkout locked if this pad is closed, for example by locking the terminal.
  useEffect(() => () => onPendingChange(false), [onPendingChange]);

  const apply = (next: TerminalPayment) => {
    setError('');
    setPayment(next);
    onPendingChange(next.status === 'waiting');
    if (next.status === 'approved' && next.transaction) onApproved(next.transaction);
  };
  const fail = (reason: unknown) => setError(errorText(reason));
  const send = () => start.mutate({ orderId, data: { tipCents, shiftId: getShiftId(), staffId } }, { onSuccess: apply, onError: fail });
  const cancelPayment = () => payment && cancel.mutate({ paymentIntentId: payment.paymentIntentId }, { onSuccess: apply, onError: fail });
  const tap = (card: 'approve' | 'decline') => payment && present.mutate(
    { paymentIntentId: payment.paymentIntentId, data: { card } },
    {
      // A declined payment is canceled so the next attempt starts clean.
      onSuccess: (next) => {
        apply(next);
        if (next.status === 'declined') cancel.mutate({ paymentIntentId: next.paymentIntentId });
      },
      onError: fail,
    },
  );
  const waiting = payment?.status === 'waiting';

  return (
    <div className="pin-pad" data-testid="card-terminal">
      <div className="pin-pad-screen" role="status">
        <CreditCard size={22} />
        <strong>{money(totalCents + tipCents)}</strong>
        <span data-testid="terminal-message">{busy ? 'Please wait…' : payment?.message ?? 'Ready'}</span>
      </div>
      {error && <div className="error-banner" role="alert">{error}</div>}
      <div className="simulator-note">Stripe sandbox with a simulated PIN pad. No real money moves.</div>
      <div className="dialog-actions">
        {waiting ? <>
          <button className="button" data-testid="button-terminal-cancel" disabled={busy} onClick={cancelPayment}>Cancel payment</button>
          <button className="button" data-testid="button-terminal-decline" disabled={busy} onClick={() => tap('decline')}>Tap declined card</button>
          <button className="button primary" data-testid="button-terminal-approve" disabled={busy} onClick={() => tap('approve')}>Tap test card</button>
        </> : <button className="button primary" data-testid="button-terminal-send" disabled={busy} onClick={send}>Send to PIN pad</button>}
      </div>
    </div>
  );
}
