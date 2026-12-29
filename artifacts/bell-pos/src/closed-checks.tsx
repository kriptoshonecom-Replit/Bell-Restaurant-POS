import { useQueryClient } from '@tanstack/react-query';
import {
  getGetAdminOverviewQueryKey, getGetPosBootstrapQueryKey, getListClosedChecksQueryKey,
  useListClosedChecks, useRefundClosedPayment, useReopenClosedCheck,
} from '@workspace/api-client-react';
import type { ClosedCheck } from '@workspace/api-client-react';
import { errorText, money } from '@/session';
import { useState } from 'react';

export function ClosedChecksPanel() {
  const qc = useQueryClient();
  const checks = useListClosedChecks({ query: { refetchInterval: 15_000 } });
  const refund = useRefundClosedPayment();
  const reopen = useReopenClosedCheck();
  const [message, setMessage] = useState('');
  const busy = refund.isPending || reopen.isPending;
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: getListClosedChecksQueryKey() });
    void qc.invalidateQueries({ queryKey: getGetAdminOverviewQueryKey() });
    void qc.invalidateQueries({ queryKey: getGetPosBootstrapQueryKey() });
  };

  if (checks.isError) return <div className="error-banner" role="alert">{errorText(checks.error)}</div>;
  if (!checks.data) return <div className="dialog-copy">Loading closed checks…</div>;
  return <section className="closed-checks-panel">
    {message && <div className="status-message" role="status" data-testid="closed-checks-message">{message}</div>}
    <div className="simulator-note">Refunds are full-payment refunds. Simulator payments only change Bell records. Stripe refunds run against the configured Stripe test account; no live-card refund is supported here.</div>
    {checks.data.length === 0 && <div className="dialog-copy">No checks have closed since the last end of day.</div>}
    {checks.data.map((check) => <ClosedCheckRow
      key={check.orderId}
      check={check}
      busy={busy}
      onRefund={(paymentId) => {
        if (!window.confirm(`Refund this full ${check.label} payment? This cannot be undone.`)) return;
        setMessage('');
        refund.mutate({ paymentId }, {
          onSuccess: (result) => { setMessage(result.message); refresh(); },
          onError: (error) => { setMessage(errorText(error)); refresh(); },
        });
      }}
      onReopen={() => {
        setMessage('');
        reopen.mutate({ orderId: check.orderId }, {
          onSuccess: (result) => { setMessage(result.message); refresh(); },
          onError: (error) => { setMessage(errorText(error)); refresh(); },
        });
      }}
    />)}
  </section>;
}

function ClosedCheckRow({ check, busy, onRefund, onReopen }: {
  check: ClosedCheck;
  busy: boolean;
  onRefund: (paymentId: string) => void;
  onReopen: () => void;
}) {
  const canReopenPaid = ['paid', 'closed'].includes(check.status) && check.payments.length > 0 && check.payments.every((payment) => payment.status === 'refunded');
  const hasPendingRefund = check.payments.some((payment) => payment.status === 'refund_pending');
  return <article className="closed-check-card" data-testid={`closed-check-${check.orderId}`}>
    <header className="closed-check-head">
      <div>
        <strong>{check.label}</strong>
        <span>{check.mode === 'takeaway' ? 'Takeaway' : check.mode === 'quick_service' ? 'Quick service' : 'Table'} · {new Date(check.closedAt).toLocaleString()} · Paid</span>
      </div>
      <div className="closed-check-totals"><b>{money(check.totalCents)}</b><span>{money(check.paidCents)} recorded paid</span></div>
    </header>
    {check.payments.length === 0 && <div className="dialog-copy">No approved payments are attached to this check.</div>}
    {check.payments.map((payment) => <div className="manager-row" key={payment.id}>
      <div>
        <strong>{money(payment.amountCents + payment.tipCents)} · {payment.tenderType || 'Payment'}</strong>
        <span>{payment.staffName} · {new Date(payment.paidAt).toLocaleTimeString()} · {payment.provider === 'stripe' ? 'Stripe test' : 'Simulator'} · {payment.status.replace('_', ' ')}</span>
      </div>
      {payment.status === 'approved'
        ? <button className="button small danger-button" disabled={busy} onClick={() => onRefund(payment.id)}>Refund full payment</button>
        : payment.status === 'refund_pending'
          ? <button className="button small" disabled={busy} onClick={() => onRefund(payment.id)}>Check refund</button>
          : <span className="closed-check-refunded">Refunded</span>}
    </div>)}
    <div className="closed-check-actions">
      <button className="button small" disabled={busy || !canReopenPaid || hasPendingRefund} onClick={onReopen}>Reopen check</button>
      {!canReopenPaid && <span className="dialog-copy">Refund all payments before reopening this paid check.</span>}
      {hasPendingRefund && <span className="dialog-copy">Resolve the pending refund before reopening.</span>}
    </div>
  </article>;
}
