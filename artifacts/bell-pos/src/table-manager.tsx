// Table list for managers. Uses the same saved plan as Floor design.
import { FormEvent, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Plus, X } from 'lucide-react';
import { getGetFloorPlanQueryKey, getGetPosBootstrapQueryKey, useGetFloorPlan, useSaveFloorPlan } from '@workspace/api-client-react';
import type { PlanTable, PosTable } from '@workspace/api-client-react';
import { errorText } from '@/session';

const SHAPES: Record<PlanTable['shape'], string> = { round: 'Circle', square: 'Square', rectangle: 'Rectangle' };

export function TableManager({ live, onClose }: { live: PosTable[]; onClose: () => void }) {
  const qc = useQueryClient();
  const plan = useGetFloorPlan({ query: { queryKey: getGetFloorPlanQueryKey(), gcTime: 0, refetchOnWindowFocus: false } });
  const save = useSaveFloorPlan();
  const [floorFilter, setFloorFilter] = useState('');
  const [draft, setDraft] = useState<PlanTable | null>(null);
  const [message, setMessage] = useState('');
  const floors = plan.data?.floors ?? [];
  const tables = (plan.data?.tables ?? [])
    .filter((table) => !floorFilter || table.floorId === floorFilter)
    .sort((a, b) => floors.findIndex((floor) => floor.id === a.floorId) - floors.findIndex((floor) => floor.id === b.floorId) || a.label.localeCompare(b.label, undefined, { numeric: true }));

  const commit = (next: PlanTable[]) => {
    if (!plan.data) return;
    save.mutate({ data: { revision: plan.data.revision, floors, tables: next } }, {
      onSuccess: async () => {
        await plan.refetch();
        void qc.invalidateQueries({ queryKey: getGetPosBootstrapQueryKey() });
        setDraft(null);
        setMessage('Tables saved.');
      },
      onError: (error) => { setMessage(errorText(error)); void plan.refetch(); },
    });
  };
  // The first open spot on the floor, so a new table does not land on another one.
  const place = (floorId: string) => {
    const taken = (plan.data?.tables ?? []).filter((table) => table.floorId === floorId);
    for (const y of [15, 35, 55, 75, 90]) for (const x of [10, 24, 38, 52, 66, 80, 93]) {
      if (!taken.some((table) => Math.abs(table.x - x) < 12 && Math.abs(table.y - y) < 17)) return { x, y };
    }
    return { x: 50, y: 50 };
  };
  const add = () => {
    const used = new Set((plan.data?.tables ?? []).map((table) => table.label.toLowerCase()));
    let n = 1;
    while (used.has(`table ${n}`)) n += 1;
    const floorId = floorFilter || floors[0].id;
    setMessage('');
    setDraft({ id: `new-${Math.random().toString(36).slice(2, 10)}`, floorId, label: `Table ${n}`, seats: 4, shape: 'square', rotation: 0, reserved: false, ...place(floorId) });
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!draft || !plan.data) return;
    const before = plan.data.tables.find((table) => table.id === draft.id);
    // Moving floors finds a free spot there; otherwise the designed position stays.
    const next = before && before.floorId === draft.floorId ? draft : { ...draft, ...place(draft.floorId) };
    commit(before ? plan.data.tables.map((table) => table.id === next.id ? next : table) : [...plan.data.tables, next]);
  };
  const remove = (table: PlanTable) => {
    if (window.confirm(`Remove ${table.label}?`)) commit(plan.data!.tables.filter((entry) => entry.id !== table.id));
  };
  const status = (table: PlanTable) => {
    const now = live.find((entry) => entry.id === table.id);
    if (now?.status === 'occupied') return `Occupied${now.ownerName ? ` · ${now.ownerName}` : ''}`;
    return table.reserved ? 'Reserved' : 'Available';
  };

  return <div className="shade" role="presentation">
    <section className="dialog manager-dialog" role="dialog" aria-modal="true" aria-labelledby="tables-title" data-testid="dialog-tables">
      <div className="dialog-head">
        <div><h2 id="tables-title">Table management</h2><div className="dialog-copy">{plan.data ? `${plan.data.tables.length} tables on ${floors.length} floors` : 'Loading tables…'}</div></div>
        <button className="close-button" data-testid="button-close-tables" aria-label="Close" onClick={onClose}><X size={15} /></button>
      </div>
      {message && <div className="status-message" role="status" data-testid="tables-message">{message}</div>}
      {plan.isError && <div className="error-banner" role="alert">{errorText(plan.error)}</div>}

      {draft ? <form className="manager-form" onSubmit={submit}>
        <label className="field-label">Table name or number<input className="field-input" data-testid="input-manage-table-label" required maxLength={40} value={draft.label} onChange={(event) => setDraft({ ...draft, label: event.target.value })} /></label>
        <label className="field-label">Floor<select className="field-select" data-testid="select-manage-table-floor" value={draft.floorId} onChange={(event) => setDraft({ ...draft, floorId: event.target.value })}>{floors.map((floor) => <option key={floor.id} value={floor.id}>{floor.name}</option>)}</select></label>
        <div className="manager-form-pair">
          <label className="field-label">Maximum seats<select className="field-select" data-testid="select-manage-table-seats" value={draft.seats} onChange={(event) => setDraft({ ...draft, seats: Number(event.target.value) })}>{Array.from({ length: 20 }, (_, index) => <option key={index} value={index + 1}>{index + 1}</option>)}</select></label>
          <label className="field-label">Shape<select className="field-select" value={draft.shape} onChange={(event) => setDraft({ ...draft, shape: event.target.value as PlanTable['shape'] })}>{Object.entries(SHAPES).map(([value, name]) => <option key={value} value={value}>{name}</option>)}</select></label>
        </div>
        <label className="manager-check"><input type="checkbox" checked={draft.reserved} onChange={(event) => setDraft({ ...draft, reserved: event.target.checked })} /> Reserved</label>
        <div className="dialog-actions">
          <button type="button" className="button" onClick={() => setDraft(null)}>Cancel</button>
          <button className="button primary" data-testid="button-save-table" disabled={save.isPending}>{save.isPending ? 'Saving…' : 'Save table'}</button>
        </div>
      </form> : plan.data && <>
        <div className="table-list-tools">
          <select className="field-select" aria-label="Show floor" value={floorFilter} onChange={(event) => setFloorFilter(event.target.value)}><option value="">All floors</option>{floors.map((floor) => <option key={floor.id} value={floor.id}>{floor.name}</option>)}</select>
          <button type="button" className="button primary" data-testid="button-add-managed-table" onClick={add}><Plus size={15} /> Add table</button>
        </div>
        {tables.map((table) => <div className="manager-row" key={table.id} data-testid={`table-row-${table.label}`}>
          <div><strong>{table.label}</strong><span>{floors.find((floor) => floor.id === table.floorId)?.name} · {table.seats} seats · {SHAPES[table.shape]} · {status(table)}</span></div>
          <button type="button" className="button small" onClick={() => { setMessage(''); setDraft(table); }}>Edit</button>
          <button type="button" className="button small" disabled={save.isPending} onClick={() => remove(table)}>Remove</button>
        </div>)}
        {!tables.length && <p className="dialog-copy">No tables on this floor yet.</p>}
      </>}
    </section>
  </div>;
}
