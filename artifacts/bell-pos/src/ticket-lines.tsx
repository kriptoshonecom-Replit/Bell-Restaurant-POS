import { useState } from 'react';
import { ChevronDown, ChevronRight, Copy, Pause, Play } from 'lucide-react';
import type { PosOrderItem } from '@workspace/api-client-react';
import { money } from '@/session';

type Props = {
  items: PosOrderItem[];
  locked: boolean;
  paidIds: Set<string>;
  onOpen: (item: PosOrderItem) => void;
  onDuplicate: (item: PosOrderItem) => void;
  onHold: (item: PosOrderItem, held: boolean) => void;
};

const statusText = { new: 'Not sent', held: 'On hold', sent: 'Sent to kitchen', voided: 'Voided' };
const stateOf = (item: PosOrderItem) => (item.held ? 'held' : item.status);
const lineCents = (item: PosOrderItem) => (item.status === 'voided' ? 0 : (item.unitPriceCents + item.modifierPriceCents) * item.quantity);
const choices = (item: PosOrderItem) => [...item.modifierSelections.map((modifier) => modifier.optionName), item.notes].filter(Boolean).join(' · ');

/** One seat's items. Repeats of the same dish stack into a row that expands. */
export function TicketLines({ items, locked, paidIds, onOpen, onDuplicate, onHold }: Props) {
  const [open, setOpen] = useState<string[]>([]);
  const stacks = new Map<string, PosOrderItem[]>();
  for (const item of items) stacks.set(item.menuItemId, [...(stacks.get(item.menuItemId) ?? []), item]);

  const isPaid = (item: PosOrderItem) => item.status !== 'voided' && paidIds.has(item.id);
  const line = (item: PosOrderItem, nested: boolean) => (
    <div className={`ticket-row ${nested ? 'nested' : ''} ${item.status === 'voided' ? 'voided' : ''} ${isPaid(item) ? 'paid' : ''} ${item.held ? 'held' : ''}`} key={item.id}>
      <button className="ticket-row-main" data-testid={`order-item-${item.id}`} onClick={() => onOpen(item)}>
        <span className="ticket-row-name">{item.quantity} × {item.name}{isPaid(item) && <span className="paid-pill">Paid</span>}</span>
        <span className="ticket-row-price">{money(lineCents(item))}</span>
        <span className="ticket-row-detail">
          {choices(item)}
          {item.status === 'sent' && !item.held
            ? <span className="ticket-sent-pill" aria-label="Sent to kitchen">{statusText.sent}</span>
            : <span>{[choices(item) ? '· ' : '', statusText[stateOf(item)]].filter(Boolean).join('')}</span>}
        </span>
      </button>
      {item.status === 'new' && !locked && <button className={`ticket-row-hold ${item.held ? 'release' : ''}`} aria-label={`${item.held ? 'Release' : 'Hold'} ${item.name}`} data-testid={`${item.held ? 'release' : 'hold'}-item-${item.id}`} onClick={() => onHold(item, !item.held)}>{item.held ? <><Play size={14} /> Release</> : <Pause size={16} />}</button>}
      {item.status !== 'voided' && !locked && <button className="ticket-row-copy" aria-label={`Duplicate ${item.name}`} data-testid={`duplicate-item-${item.id}`} onClick={() => onDuplicate(item)}><Copy size={16} /></button>}
    </div>
  );

  return <>{[...stacks].map(([menuItemId, lines]) => {
    if (lines.length === 1) return line(lines[0], false);
    const live = lines.filter((item) => item.status !== 'voided');
    const count = (state: keyof typeof statusText) => lines.filter((item) => stateOf(item) === state).reduce((sum, item) => sum + item.quantity, 0);
    const expanded = open.includes(menuItemId);
    const paid = live.filter(isPaid).reduce((sum, item) => sum + item.quantity, 0);
    const allPaid = live.length > 0 && live.every(isPaid);
    const states = (['new', 'held', 'sent', 'voided'] as const).filter(count);
    return <div className={`ticket-stack ${allPaid ? 'paid' : ''} ${count('held') ? 'held' : ''}`} key={menuItemId}>
      <button className="ticket-row-main" data-testid={`stack-${menuItemId}`} aria-expanded={expanded} onClick={() => setOpen(expanded ? open.filter((id) => id !== menuItemId) : [...open, menuItemId])}>
        <span className="ticket-row-name">{expanded ? <ChevronDown size={15} /> : <ChevronRight size={15} />}{live.reduce((sum, item) => sum + item.quantity, 0)} × {lines[0].name}{paid > 0 && <span className="paid-pill">{allPaid ? 'Paid' : `${paid} paid`}</span>}</span>
        <span className="ticket-row-price">{money(live.reduce((sum, item) => sum + lineCents(item), 0))}</span>
        <span className="ticket-row-detail">
          {states.map((state, index) => state === 'sent'
            ? <span className="ticket-sent-pill" key={state} aria-label={`${count(state)} sent to kitchen`}>{index > 0 && ' · '}{count(state)} sent to kitchen</span>
            : <span key={state}>{index > 0 ? ' · ' : ''}{count(state)} {statusText[state].toLowerCase()}</span>)}
          {new Set(live.map(choices)).size > 1 && <span> · mixed options</span>}
          {paid > 0 && !allPaid && <span> · {money(live.filter((item) => !isPaid(item)).reduce((sum, item) => sum + lineCents(item), 0))} unpaid</span>}
        </span>
      </button>
      {expanded && lines.map((item) => line(item, true))}
    </div>;
  })}</>;
}
