import { useState } from 'react';
import { Check, Copy, Pause, Play, Trash2, X } from 'lucide-react';
import { useChangeItemModifiers } from '@workspace/api-client-react';
import type { MenuItem, PosOrderItem } from '@workspace/api-client-react';
import { errorText, money } from '@/session';

type Props = {
  item: PosOrderItem;
  menuItem: MenuItem | undefined;
  seatLabel: string;
  locked: boolean;
  paid: boolean;
  onClose: () => void;
  onSaved: () => void;
  onDuplicate: () => void;
  onRemove: () => void;
  onVoid: () => void;
  onHold: (held: boolean) => void;
};

/** Options and actions for one line already on the ticket. */
export function LineDialog({ item, menuItem, seatLabel, locked, paid, onClose, onSaved, onDuplicate, onRemove, onVoid, onHold }: Props) {
  const change = useChangeItemModifiers();
  const [chosen, setChosen] = useState<string[]>(() => item.modifierSelections.map((modifier) => modifier.optionId));
  const [error, setError] = useState('');
  const groups = menuItem?.modifierGroups ?? [];
  const editable = item.status === 'new' && !locked;
  const complete = groups.every((group) => !group.required || group.options.some((option) => chosen.includes(option.id)));
  const extra = groups.flatMap((group) => group.options).filter((option) => chosen.includes(option.id)).reduce((sum, option) => sum + option.priceCents, 0);
  const price = (item.unitPriceCents + (editable ? extra : item.modifierPriceCents)) * item.quantity;
  const toggle = (group: MenuItem['modifierGroups'][number], optionId: string) => setChosen((current) => {
    if (current.includes(optionId)) return group.required && group.selectionMode === 'single' ? current : current.filter((id) => id !== optionId);
    const others = group.selectionMode === 'single' ? current.filter((id) => !group.options.some((option) => option.id === id)) : current;
    return [...others, optionId];
  });
  const save = () => change.mutate({ orderId: item.orderId, itemId: item.id, data: { modifierOptionIds: chosen } }, { onSuccess: onSaved, onError: (failure) => setError(errorText(failure)) });

  return <div className="shade" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="dialog modifier-dialog" role="dialog" aria-modal="true" aria-labelledby="line-title" data-testid="dialog-line">
      <div className="dialog-head">
        <div><h2 id="line-title">{item.name}</h2><div className="dialog-copy">{seatLabel} · {paid && 'Paid · '}{item.held ? 'On hold. Release sends it to the kitchen.' : item.status === 'new' ? 'Not sent' : item.status === 'sent' ? 'Sent. To change it, void it and add it again.' : 'Voided'}</div></div>
        <button className="close-button" data-testid="button-close-line" onClick={onClose} aria-label="Close"><X size={18} /></button>
      </div>
      <div className="modifier-body">
        {!editable && item.modifierSelections.length > 0 && <div className="dialog-copy">{item.modifierSelections.map((modifier) => modifier.optionName).join(' · ')}</div>}
        {editable && groups.map((group) => <section className="modifier-group" key={group.id} data-testid={`modifier-group-${group.id}`}>
          <div className="modifier-group-head"><div><div className="modifier-group-title">{group.name}</div><div className="modifier-group-hint">{group.selectionMode === 'single' ? 'Choose one' : 'Choose any that apply'}</div></div></div>
          {group.options.map((option) => { const on = chosen.includes(option.id); return <button key={option.id} type="button" className={`modifier-option ${group.selectionMode === 'multiple' ? 'multiple' : ''} ${on ? 'selected' : ''}`} aria-pressed={on} data-testid={`modifier-option-${option.id}`} onClick={() => toggle(group, option.id)}><span className="option-indicator">{on && <Check size={13} />}</span><span className="option-name">{option.name}</span><span className="option-price">{option.priceCents ? `+${money(option.priceCents)}` : 'Included'}</span></button>; })}
        </section>)}
        {editable && groups.length === 0 && <div className="dialog-copy">This item has no options.</div>}
        {error && <div className="error-banner" role="alert">{error}</div>}
      </div>
      <div className="modifier-footer">
        <div className="modifier-total"><span>Item total</span><strong>{money(item.status === 'voided' ? 0 : price)}</strong></div>
        <div className="dialog-actions">
          {editable && <button className="button" data-testid={`remove-item-${item.id}`} onClick={onRemove}><Trash2 size={15} /> Remove</button>}
          {editable && <button className="button" data-testid="button-line-hold" onClick={() => onHold(!item.held)}>{item.held ? <><Play size={15} /> Release</> : <><Pause size={15} /> Hold</>}</button>}
          {item.status === 'sent' && !locked && <button className="button" data-testid={`void-item-${item.id}`} onClick={onVoid}>Void</button>}
          {item.status !== 'voided' && !locked && <button className="button" data-testid="button-line-duplicate" onClick={onDuplicate}><Copy size={15} /> Duplicate</button>}
          {editable && groups.length > 0
            ? <button className="button primary" data-testid="button-save-line" disabled={!complete || change.isPending} onClick={save}>Save</button>
            : <button className="button primary" onClick={onClose}>Done</button>}
        </div>
        {editable && <div className="dialog-copy">Duplicate copies the saved options.</div>}
      </div>
    </section>
  </div>;
}
