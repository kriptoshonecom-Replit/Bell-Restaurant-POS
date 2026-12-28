import { useState } from 'react';
import { ChevronDown, ChevronRight, Copy } from 'lucide-react';
import type { PosOrderItem } from '@workspace/api-client-react';
import { money } from '@/session';

type Props = {
  items: PosOrderItem[];
  locked: boolean;
  onOpen: (item: PosOrderItem) => void;
  onDuplicate: (item: PosOrderItem) => void;
};

const statusText = { new: 'Not sent', sent: 'Sent', voided: 'Voided' };
const lineCents = (item: PosOrderItem) => (item.status === 'voided' ? 0 : (item.unitPriceCents + item.modifierPriceCents) * item.quantity);
const choices = (item: PosOrderItem) => [...item.modifierSelections.map((modifier) => modifier.optionName), item.notes].filter(Boolean).join(' · ');

/** One seat's items. Repeats of the same dish stack into a row that expands. */
export function TicketLines({ items, locked, onOpen, onDuplicate }: Props) {
  const [open, setOpen] = useState<string[]>([]);
  const stacks = new Map<string, PosOrderItem[]>();
  for (const item of items) stacks.set(item.menuItemId, [...(stacks.get(item.menuItemId) ?? []), item]);

  const line = (item: PosOrderItem, nested: boolean) => (
    <div className={`ticket-row ${nested ? 'nested' : ''} ${item.status === 'voided' ? 'voided' : ''}`} key={item.id}>
      <button className="ticket-row-main" data-testid={`order-item-${item.id}`} onClick={() => onOpen(item)}>
        <span className="ticket-row-name">{item.quantity} × {item.name}</span>
        <span className="ticket-row-price">{money(lineCents(item))}</span>
        <span className="ticket-row-detail">{[choices(item), statusText[item.status]].filter(Boolean).join(' · ')}</span>
      </button>
      {item.status !== 'voided' && !locked && <button className="ticket-row-copy" aria-label={`Duplicate ${item.name}`} data-testid={`duplicate-item-${item.id}`} onClick={() => onDuplicate(item)}><Copy size={16} /></button>}
    </div>
  );

  return <>{[...stacks].map(([menuItemId, lines]) => {
    if (lines.length === 1) return line(lines[0], false);
    const live = lines.filter((item) => item.status !== 'voided');
    const count = (status: PosOrderItem['status']) => lines.filter((item) => item.status === status).reduce((sum, item) => sum + item.quantity, 0);
    const expanded = open.includes(menuItemId);
    const summary = (['new', 'sent', 'voided'] as const).filter(count).map((status) => `${count(status)} ${statusText[status].toLowerCase()}`).join(' · ');
    return <div className="ticket-stack" key={menuItemId}>
      <button className="ticket-row-main" data-testid={`stack-${menuItemId}`} aria-expanded={expanded} onClick={() => setOpen(expanded ? open.filter((id) => id !== menuItemId) : [...open, menuItemId])}>
        <span className="ticket-row-name">{expanded ? <ChevronDown size={15} /> : <ChevronRight size={15} />}{live.reduce((sum, item) => sum + item.quantity, 0)} × {lines[0].name}</span>
        <span className="ticket-row-price">{money(live.reduce((sum, item) => sum + lineCents(item), 0))}</span>
        <span className="ticket-row-detail">{summary}{new Set(live.map(choices)).size > 1 ? ' · mixed options' : ''}</span>
      </button>
      {expanded && lines.map((item) => line(item, true))}
    </div>;
  })}</>;
}
