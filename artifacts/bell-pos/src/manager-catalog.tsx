import { FormEvent, useState } from 'react';
import {
  useCreateMenuItem, useSetMenuItemActive, useUpdateMenuItem,
} from '@workspace/api-client-react';
import type { AdminMenuItemInput, MenuItem } from '@workspace/api-client-react';
import { errorText, money } from '@/session';

type MenuDraft = {
  name: string;
  category: string;
  description: string;
  price: string;
  station: string;
  available: boolean;
  modifierGroups: string;
};

const blankMenu = (): MenuDraft => ({
  name: '',
  category: '',
  description: '',
  price: '',
  station: 'Kitchen',
  available: true,
  modifierGroups: '[]',
});

const menuDraft = (item: MenuItem): MenuDraft => ({
  name: item.name,
  category: item.category,
  description: item.description,
  price: (item.priceCents / 100).toFixed(2),
  station: item.station,
  available: item.available,
  modifierGroups: JSON.stringify(item.modifierGroups, null, 2),
});

export function MenuManager({ items, onSaved }: { items: MenuItem[]; onSaved: (message: string) => void }) {
  const create = useCreateMenuItem();
  const update = useUpdateMenuItem();
  const setActive = useSetMenuItemActive();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [draft, setDraft] = useState<MenuDraft>(blankMenu);
  const [error, setError] = useState('');
  const busy = create.isPending || update.isPending || setActive.isPending;

  const edit = (item?: MenuItem) => {
    setEditingId(item?.id ?? null);
    setFormOpen(true);
    setDraft(item ? menuDraft(item) : blankMenu());
    setError('');
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    let modifierGroups: AdminMenuItemInput['modifierGroups'];
    try {
      const parsed: unknown = JSON.parse(draft.modifierGroups);
      if (!Array.isArray(parsed)) throw new Error('Modifier groups must be a JSON array.');
      modifierGroups = parsed;
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Modifier groups must be valid JSON.');
      return;
    }
    const input: AdminMenuItemInput = {
      name: draft.name.trim(),
      category: draft.category.trim(),
      description: draft.description.trim(),
      priceCents: Math.round(Number(draft.price) * 100),
      station: draft.station.trim(),
      available: draft.available,
      modifierGroups,
    };
    const done = (message: string) => {
      setError('');
      setEditingId(null);
      setFormOpen(false);
      setDraft(blankMenu());
      onSaved(message);
    };
    const failed = (reason: unknown) => setError(errorText(reason));
    if (editingId) update.mutate({ menuItemId: editingId, data: input }, { onSuccess: (result) => done(result.message), onError: failed });
    else create.mutate({ data: input }, { onSuccess: (result) => done(result.message), onError: failed });
  };

  return <section className="manager-catalog" aria-label="Menu editor">
    <div className="manager-section-heading"><div><h3>Menu</h3><p>Edit item details, prices, stations and modifier rules.</p></div><button className="button primary small" onClick={() => edit()}>Add item</button></div>
    {items.map((item) => <div className="manager-row" key={item.id}>
      <div><strong>{item.name} · {money(item.priceCents)}</strong><span>{item.category} · {item.station}{!item.available && ' · unavailable'} · {item.modifierGroups.length} modifier groups</span></div>
      <button className="button small" onClick={() => edit(item)}>Edit</button>
      <button className="button small" disabled={busy} onClick={() => setActive.mutate({ menuItemId: item.id, data: { active: !item.available } }, {
        onSuccess: (result) => onSaved(result.message),
        onError: (reason) => setError(errorText(reason)),
      })}>{item.available ? 'Hide' : 'Show'}</button>
    </div>)}
    {formOpen || !items.length ? <form className="manager-form catalog-form" onSubmit={submit}>
      <h4>{editingId ? 'Edit menu item' : 'New menu item'}</h4>
      <input className="field-input" aria-label="Menu item name" placeholder="Name" required maxLength={80} value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} />
      <div className="manager-form-pair">
        <input className="field-input" aria-label="Menu category" placeholder="Category" required maxLength={50} value={draft.category} onChange={(event) => setDraft({ ...draft, category: event.target.value })} />
        <input className="field-input" aria-label="Menu price" placeholder="Price" type="number" min={0} max={10000} step={0.01} required value={draft.price} onChange={(event) => setDraft({ ...draft, price: event.target.value })} />
      </div>
      <textarea className="field-input catalog-textarea" aria-label="Menu description" placeholder="Description" maxLength={240} value={draft.description} onChange={(event) => setDraft({ ...draft, description: event.target.value })} />
      <input className="field-input" aria-label="Kitchen station" placeholder="Station" required maxLength={60} value={draft.station} onChange={(event) => setDraft({ ...draft, station: event.target.value })} />
      <label className="manager-check"><input type="checkbox" checked={draft.available} onChange={(event) => setDraft({ ...draft, available: event.target.checked })} /> Available to order</label>
      <label className="field-label" htmlFor="menu-modifier-json">Modifier groups (JSON)</label>
      <textarea id="menu-modifier-json" className="field-input catalog-json" spellCheck={false} value={draft.modifierGroups} onChange={(event) => setDraft({ ...draft, modifierGroups: event.target.value })} />
      <div className="dialog-copy">Groups use id, name, required, selectionMode, optional defaultOptionId, and options with id, name and priceCents.</div>
      {error && <div className="error-banner" role="alert">{error}</div>}
      <div className="dialog-actions">
        {items.length > 0 && <button type="button" className="button" onClick={() => { setFormOpen(false); setEditingId(null); setError(''); }}>Cancel</button>}
        <button className="button primary" disabled={busy}>{busy ? 'Saving…' : editingId ? 'Save item' : 'Add menu item'}</button>
      </div>
    </form> : null}
  </section>;
}
