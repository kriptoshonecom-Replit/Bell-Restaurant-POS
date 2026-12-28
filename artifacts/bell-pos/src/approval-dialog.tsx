import { FormEvent, useState } from 'react';
import { X } from 'lucide-react';
import { useSetOrderDiscount, useVoidOrderItem } from '@workspace/api-client-react';
import type { PosOrder, PosOrderItem } from '@workspace/api-client-react';
import { errorText } from '@/session';

export type Approval = { kind: 'void'; item: PosOrderItem } | { kind: 'discount' };

/** Voids and discounts both need a manager's PIN or card, checked by the server. */
export function ApprovalDialog({ approval, order, onClose, onDone }: { approval: Approval; order: PosOrder; onClose: () => void; onDone: (message: string) => void }) {
  const voidItem = useVoidOrderItem();
  const discount = useSetOrderDiscount();
  const [reason, setReason] = useState('');
  const [type, setType] = useState<'percent' | 'amount' | 'none'>('percent');
  const [value, setValue] = useState('10');
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const fail = (failure: unknown) => { setCode(''); setError(errorText(failure)); };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (approval.kind === 'void') {
      voidItem.mutate({ orderId: order.id, itemId: approval.item.id, data: { managerCode: code, reason } }, { onSuccess: (result) => onDone(result.message), onError: fail });
    } else {
      const amount = type === 'none' ? 0 : Math.round(Number(value) * (type === 'amount' ? 100 : 1));
      discount.mutate({ orderId: order.id, data: { managerCode: code, reason, kind: type, value: amount } }, { onSuccess: () => onDone(type === 'none' ? 'Discount removed.' : 'Discount applied.'), onError: fail });
    }
  };
  return <div className="shade" role="presentation">
    <form className="dialog" role="dialog" aria-modal="true" aria-labelledby="approval-title" onSubmit={submit}>
      <div className="dialog-head">
        <div><h2 id="approval-title">{approval.kind === 'void' ? `Void ${approval.item.name}` : 'Discount'}</h2><div className="dialog-copy">Manager approval is required.</div></div>
        <button type="button" className="close-button" aria-label="Close" onClick={onClose}><X size={15} /></button>
      </div>
      {approval.kind === 'discount' && <>
        <label className="field-label" htmlFor="discount-type">Type</label>
        <select id="discount-type" className="field-select" data-testid="select-discount-type" value={type} onChange={(event) => setType(event.target.value as typeof type)}>
          <option value="percent">Percent off</option><option value="amount">Amount off ($)</option><option value="none">Remove discount</option>
        </select>
        {type !== 'none' && <><label className="field-label" htmlFor="discount-value">{type === 'percent' ? 'Percent' : 'Amount'}</label>
          <input id="discount-value" className="field-input" data-testid="input-discount-value" type="number" min={type === 'percent' ? 1 : 0.01} max={type === 'percent' ? 100 : undefined} step={type === 'percent' ? 1 : 0.01} required value={value} onChange={(event) => setValue(event.target.value)} /></>}
      </>}
      {(approval.kind === 'void' || type !== 'none') && <><label className="field-label" htmlFor="approval-reason">Reason</label>
        <input id="approval-reason" className="field-input" data-testid="input-approval-reason" minLength={3} maxLength={120} required value={reason} onChange={(event) => setReason(event.target.value)} /></>}
      <label className="field-label" htmlFor="approval-code">Manager PIN or card</label>
      <input id="approval-code" className="field-input" data-testid="input-manager-code" type="password" autoComplete="off" minLength={4} required value={code} onChange={(event) => setCode(event.target.value)} />
      {error && <div className="error-banner" role="alert">{error}</div>}
      <div className="dialog-actions"><button type="button" className="button" onClick={onClose}>Cancel</button><button className="button primary" data-testid="button-approve" disabled={voidItem.isPending || discount.isPending}>Approve</button></div>
    </form>
  </div>;
}
