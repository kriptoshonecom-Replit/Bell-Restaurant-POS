import { FormEvent, useState } from 'react';
import {
  useCreateMenuItem, useCreatePosTable, useDeletePosTable, useSetMenuItemActive,
  useUpdateMenuItem, useUpdatePosTable,
} from '@workspace/api-client-react';
import type { AdminMenuItemInput, AdminTableInput, MenuItem, PosTable } from '@workspace/api-client-react';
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

type TableDraft = {
  label: string;
  section: string;
  seats: string;
  x: string;
  y: string;
  shape: 'round' | 'square';
  status: 'available' | 'reserved';
};

const blankTable = (): TableDraft => ({ label: '', section: 'Main dining', seats: '4', x: '50', y: '50', shape: 'round', status: 'available' });
const tableDraft = (table: PosTable): TableDraft => ({
  label: table.label,
  section: table.section,
  seats: String(table.seats),
  x: String(table.x),
  y: String(table.y),
  shape: table.shape as TableDraft['shape'],
  status: table.status === 'reserved' ? 'reserved' : 'available',
});

export function FloorPlanManager({ tables, onSaved }: { tables: PosTable[]; onSaved: (message: string) => void }) {
  const create = useCreatePosTable();
  const update = useUpdatePosTable();
  const remove = useDeletePosTable();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [draft, setDraft] = useState<TableDraft>(blankTable);
  const [error, setError] = useState('');
  const busy = create.isPending || update.isPending || remove.isPending;

  const edit = (table?: PosTable) => {
    setEditingId(table?.id ?? null);
    setFormOpen(true);
    setDraft(table ? tableDraft(table) : blankTable());
    setError('');
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const input: AdminTableInput = {
      label: draft.label.trim(),
      section: draft.section.trim(),
      seats: Number(draft.seats),
      x: Number(draft.x),
      y: Number(draft.y),
      shape: draft.shape,
      status: draft.status,
    };
    const done = (message: string) => {
      setError('');
      setEditingId(null);
      setFormOpen(false);
      setDraft(blankTable());
      onSaved(message);
    };
    const failed = (reason: unknown) => setError(errorText(reason));
    if (editingId) update.mutate({ tableId: editingId, data: input }, { onSuccess: (result) => done(result.message), onError: failed });
    else create.mutate({ data: input }, { onSuccess: (result) => done(result.message), onError: failed });
  };

  return <section className="manager-catalog" aria-label="Floor plan editor">
    <div className="manager-section-heading"><div><h3>Floor plan</h3><p>Set table names, sections, capacity, position and shape. Positions use 0–100%.</p></div><button className="button primary small" onClick={() => edit()}>Add table</button></div>
    {tables.map((table) => <div className="manager-row" key={table.id}>
      <div><strong>{table.label}</strong><span>{table.section} · {table.seats} seats · {table.x}% / {table.y}% · {table.shape}{table.status === 'reserved' && ' · reserved'}</span></div>
      <button className="button small" onClick={() => edit(table)}>Edit</button>
      <button className="button small" disabled={busy} onClick={() => {
        if (!window.confirm(`Remove ${table.label} from the floor plan? Tables with order history cannot be removed.`)) return;
        remove.mutate({ tableId: table.id }, {
          onSuccess: (result) => onSaved(result.message),
          onError: (reason) => setError(errorText(reason)),
        });
      }}>Remove</button>
    </div>)}
    {formOpen || !tables.length ? <form className="manager-form catalog-form" onSubmit={submit}>
      <h4>{editingId ? 'Edit floor-plan table' : 'New floor-plan table'}</h4>
      <input className="field-input" aria-label="Table name" placeholder="Table name" required maxLength={40} value={draft.label} onChange={(event) => setDraft({ ...draft, label: event.target.value })} />
      <input className="field-input" aria-label="Table section" placeholder="Section" required maxLength={40} value={draft.section} onChange={(event) => setDraft({ ...draft, section: event.target.value })} />
      <div className="manager-form-pair">
        <label className="field-label">Seats<input className="field-input" aria-label="Table capacity" type="number" min={1} max={20} required value={draft.seats} onChange={(event) => setDraft({ ...draft, seats: event.target.value })} /></label>
        <label className="field-label">Status<select className="field-select" aria-label="Table status" value={draft.status} onChange={(event) => setDraft({ ...draft, status: event.target.value as TableDraft['status'] })}><option value="available">Available</option><option value="reserved">Reserved</option></select></label>
      </div>
      <div className="manager-form-pair">
        <label className="field-label">Horizontal position (%)<input className="field-input" aria-label="Horizontal position" type="number" min={0} max={100} required value={draft.x} onChange={(event) => setDraft({ ...draft, x: event.target.value })} /></label>
        <label className="field-label">Vertical position (%)<input className="field-input" aria-label="Vertical position" type="number" min={0} max={100} required value={draft.y} onChange={(event) => setDraft({ ...draft, y: event.target.value })} /></label>
      </div>
      <label className="field-label">Shape<select className="field-select" aria-label="Table shape" value={draft.shape} onChange={(event) => setDraft({ ...draft, shape: event.target.value as TableDraft['shape'] })}><option value="round">Round</option><option value="square">Square</option></select></label>
      {error && <div className="error-banner" role="alert">{error}</div>}
      <div className="dialog-actions">
        {tables.length > 0 && <button type="button" className="button" onClick={() => { setFormOpen(false); setEditingId(null); setError(''); }}>Cancel</button>}
        <button className="button primary" disabled={busy}>{busy ? 'Saving…' : editingId ? 'Save table' : 'Add table'}</button>
      </div>
    </form> : null}
  </section>;
}
