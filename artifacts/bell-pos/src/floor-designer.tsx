// Draw each floor: tables, walls and decorations on the same grid the POS shows.
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Circle, CircleDot, Copy, Plus, RectangleHorizontal, RotateCcw, RotateCw, Sprout, Square, Trash2, Type, BrickWall } from 'lucide-react';
import { getGetFloorPlanQueryKey, getGetPosBootstrapQueryKey, useGetFloorPlan, useSaveFloorPlan } from '@workspace/api-client-react';
import type { Floor, FloorElement, FloorPlan, PlanTable } from '@workspace/api-client-react';
import { GRID } from '@workspace/db/floor';
import { errorText } from '@/session';
import { ElementArt, elementStyle, FloorStage, tableStyle } from '@/floor';

type Kind = FloorElement['kind'];
type Shape = PlanTable['shape'];
type Draft = Pick<FloorPlan, 'floors' | 'tables'>;

const ELEMENTS: { kind: Kind; name: string; w: number; h: number; color: string; icon: typeof Circle }[] = [
  { kind: 'wall', name: 'Wall', w: 10, h: 0.5, color: '#8f8a7f', icon: BrickWall },
  { kind: 'plant', name: 'Plant pot', w: 2.5, h: 2.5, color: '#609b7e', icon: Sprout },
  { kind: 'torus', name: 'Torus', w: 5, h: 5, color: '#d99035', icon: CircleDot },
  { kind: 'circle', name: 'Circle', w: 4, h: 4, color: '#7c8ea8', icon: Circle },
  { kind: 'rectangle', name: 'Block', w: 8, h: 3, color: '#a0785a', icon: RectangleHorizontal },
  { kind: 'text', name: 'Text', w: 8, h: 2, color: '#d99035', icon: Type },
];
const SHAPES: { shape: Shape; name: string; icon: typeof Circle }[] = [
  { shape: 'round', name: 'Circle', icon: Circle },
  { shape: 'square', name: 'Square', icon: Square },
  { shape: 'rectangle', name: 'Rectangle', icon: RectangleHorizontal },
];

const newId = () => `new-${Math.random().toString(36).slice(2, 10)}`;
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
/** Snap a percentage to half a grid cell. */
const snap = (percent: number, count: number) => clamp(Math.round((percent / 100) * count * 2) / (count * 2) * 100, 0, 100);
const turn = (degrees: number) => ((degrees % 360) + 360) % 360;

export function FloorDesigner({ startFloor, onBack, onDirty }: { startFloor?: string; onBack?: () => void; onDirty?: (dirty: boolean) => void }) {
  const qc = useQueryClient();
  const plan = useGetFloorPlan({ query: { queryKey: getGetFloorPlanQueryKey(), gcTime: 0, refetchOnWindowFocus: false, refetchOnReconnect: false } });
  const save = useSaveFloorPlan();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [base, setBase] = useState<FloorPlan | null>(null);
  const [floorId, setFloorId] = useState('');
  const [chosen, setChosen] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const drag = useRef<{ id: string; px: number; py: number; x: number; y: number; rect: DOMRect } | null>(null);

  const load = (next: FloorPlan) => { setFloorId((id) => id || next.floors.find((entry) => entry.name === startFloor)?.id || ''); setBase(next); setDraft({ floors: next.floors, tables: next.tables }); setChosen(null); };
  useEffect(() => { if (plan.data && !base) load(plan.data); }, [plan.data]);
  const dirty = Boolean(base && draft && JSON.stringify(draft) !== JSON.stringify({ floors: base.floors, tables: base.tables }));
  useEffect(() => {
    onDirty?.(dirty);
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const back = () => { if (!dirty || window.confirm('Leave without saving the floor plan?')) onBack?.(); };
  if (!draft || !base) return <div className="designer">
    <div className="design-row">{onBack && <button type="button" className="button" onClick={onBack}><ArrowLeft size={16} /> Floor</button>}</div>
    <p role="status">{plan.isError ? errorText(plan.error) : 'Loading floor plan…'}</p>
  </div>;

  const floor = draft.floors.find((entry) => entry.id === floorId) ?? draft.floors[0];
  const tables = draft.tables.filter((table) => table.floorId === floor.id);
  const table = tables.find((entry) => entry.id === chosen) ?? null;
  const element = floor.elements.find((entry) => entry.id === chosen) ?? null;

  const change = (next: Partial<Draft>) => { setDraft({ ...draft, ...next }); setMessage(''); };
  const setFloor = (patch: Partial<Floor>) => change({ floors: draft.floors.map((entry) => entry.id === floor.id ? { ...entry, ...patch } : entry) });
  const setTable = (id: string, patch: Partial<PlanTable>) => change({ tables: draft.tables.map((entry) => entry.id === id ? { ...entry, ...patch } : entry) });
  const setElement = (id: string, patch: Partial<FloorElement>) => setFloor({ elements: floor.elements.map((entry) => entry.id === id ? { ...entry, ...patch } : entry) });
  const move = (id: string, x: number, y: number) => {
    if (draft.tables.some((entry) => entry.id === id)) setTable(id, { x: Math.round(snap(x, GRID.cols)), y: Math.round(snap(y, GRID.rows)) });
    else setElement(id, { x: snap(x, GRID.cols), y: snap(y, GRID.rows) });
  };

  const freeLabel = () => {
    const used = new Set(draft.tables.map((entry) => entry.label.toLowerCase()));
    let n = 1;
    while (used.has(`table ${n}`)) n += 1;
    return `Table ${n}`;
  };
  const addTable = (shape: Shape) => {
    const id = newId();
    change({ tables: [...draft.tables, { id, floorId: floor.id, label: freeLabel(), seats: shape === 'rectangle' ? 6 : 4, shape, x: 50, y: 50, rotation: 0, reserved: false }] });
    setChosen(id);
  };
  const addElement = ({ kind, w, h, color }: (typeof ELEMENTS)[number]) => {
    const id = newId();
    setFloor({ elements: [...floor.elements, { id, kind, x: 50, y: 50, w, h, rotation: 0, color, label: kind === 'text' ? 'Text' : '', thickness: 1 }] });
    setChosen(id);
  };
  const duplicate = () => {
    const id = newId();
    if (table) change({ tables: [...draft.tables, { ...table, id, label: freeLabel(), x: clamp(table.x + 6, 0, 100), y: clamp(table.y + 6, 0, 100) }] });
    if (element) setFloor({ elements: [...floor.elements, { ...element, id, x: clamp(element.x + 4, 0, 100), y: clamp(element.y + 4, 0, 100) }] });
    setChosen(id);
  };
  const remove = () => {
    if (table) change({ tables: draft.tables.filter((entry) => entry.id !== table.id) });
    if (element) setFloor({ elements: floor.elements.filter((entry) => entry.id !== element.id) });
    setChosen(null);
  };
  const rotate = (degrees: number) => {
    if (table) setTable(table.id, { rotation: turn(table.rotation + degrees) });
    if (element) setElement(element.id, { rotation: turn(element.rotation + degrees) });
  };

  const addFloor = () => {
    const names = new Set(draft.floors.map((entry) => entry.name.toLowerCase()));
    let n = draft.floors.length + 1;
    while (names.has(`floor ${n}`)) n += 1;
    const id = newId();
    change({ floors: [...draft.floors, { id, name: `Floor ${n}`, elements: [] }] });
    setFloorId(id);
    setChosen(null);
  };
  const shiftFloor = (by: number) => {
    const floors = [...draft.floors];
    const from = floors.findIndex((entry) => entry.id === floor.id);
    const to = from + by;
    if (to < 0 || to >= floors.length) return;
    [floors[from], floors[to]] = [floors[to], floors[from]];
    change({ floors });
  };
  const removeFloor = () => {
    if (floor.elements.length && !window.confirm(`Remove ${floor.name} and its decorations?`)) return;
    change({ floors: draft.floors.filter((entry) => entry.id !== floor.id) });
    setFloorId('');
    setChosen(null);
  };

  const drags = (id: string, x: number, y: number) => ({
    onPointerDown: (event: PointerEvent<HTMLButtonElement>) => {
      setChosen(id);
      event.currentTarget.setPointerCapture(event.pointerId);
      drag.current = { id, px: event.clientX, py: event.clientY, x, y, rect: event.currentTarget.parentElement!.getBoundingClientRect() };
    },
    onPointerMove: (event: PointerEvent) => {
      const from = drag.current;
      if (!from || from.id !== id || Math.hypot(event.clientX - from.px, event.clientY - from.py) < 4) return;
      move(id, from.x + ((event.clientX - from.px) / from.rect.width) * 100, from.y + ((event.clientY - from.py) / from.rect.height) * 100);
    },
    onPointerUp: () => { drag.current = null; },
    onPointerCancel: () => { drag.current = null; },
    onFocus: () => setChosen(id),
    onKeyDown: (event: KeyboardEvent) => {
      const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
      if (step) { event.preventDefault(); move(id, x + (step[0] * 100) / GRID.cols, y + (step[1] * 100) / GRID.rows); }
      if (event.key === 'Delete') remove();
    },
  });

  const submit = () => save.mutate({ data: { revision: base.revision, floors: draft.floors, tables: draft.tables } }, {
    onSuccess: async (result) => {
      const index = draft.floors.findIndex((entry) => entry.id === floor.id);
      const fresh = await plan.refetch();
      if (fresh.data) { load(fresh.data); setFloorId(fresh.data.floors[index]?.id ?? ''); }
      setMessage(result.message);
      void qc.invalidateQueries({ queryKey: getGetPosBootstrapQueryKey() });
    },
    onError: (error) => setMessage(errorText(error)),
  });
  const discard = async () => {
    const fresh = await plan.refetch();
    if (fresh.data) load(fresh.data);
    setMessage('');
  };
  const unnamed = draft.floors.some((entry) => !entry.name.trim()) || draft.tables.some((entry) => !entry.label.trim());

  const slider = (label: string, value: number, min: number, max: number, step: number, set: (value: number) => void) =>
    <label>{label}: {value}<input type="range" min={min} max={max} step={step} value={value} onChange={(event) => set(Number(event.target.value))} /></label>;

  return <div className="designer" data-testid="floor-designer">
    <div className="design-row">
      {onBack && <button type="button" className="button" data-testid="button-design-back" onClick={back}><ArrowLeft size={16} /> Floor</button>}
      <h1>Floor &amp; table design</h1>
      <span role="status">{message || (unnamed ? 'Every floor and table needs a name.' : dirty ? 'Unsaved changes' : '')}</span>
      <button type="button" className="button" disabled={!dirty} onClick={() => void discard()}>Discard</button>
      <button type="button" className="button primary" data-testid="button-save-floor" disabled={!dirty || unnamed || save.isPending} onClick={submit}>Save floor plan</button>
    </div>
    <div className="design-row" role="group" aria-label="Floors">
      {draft.floors.map((entry) => <button type="button" key={entry.id} className="button" aria-pressed={entry.id === floor.id} onClick={() => { setFloorId(entry.id); setChosen(null); }}>{entry.name || 'Unnamed'}</button>)}
      <button type="button" className="button" data-testid="button-add-floor" disabled={draft.floors.length >= 12} onClick={addFloor}><Plus size={15} /> Floor</button>
    </div>
    <div className="design-row">
      <strong>Tables</strong>
      {SHAPES.map(({ shape, name, icon: Icon }) => <button type="button" className="button" key={shape} data-testid={`add-table-${shape}`} onClick={() => addTable(shape)}><Icon size={15} /> {name}</button>)}
      <strong>Elements</strong>
      {ELEMENTS.map((entry) => <button type="button" className="button" key={entry.kind} data-testid={`add-element-${entry.kind}`} onClick={() => addElement(entry)}><entry.icon size={15} /> {entry.name}</button>)}
    </div>
    <div className="design-body">
      <FloorStage label={`${floor.name} design`} testId="design-stage" onClear={() => setChosen(null)}>
        {floor.elements.map((item) => <button type="button" key={item.id} className={`floor-element design-item ${item.id === chosen ? 'chosen' : ''}`} style={elementStyle(item)} aria-label={`${item.kind} ${item.label}`} data-testid={`element-${item.kind}`} {...drags(item.id, item.x, item.y)}><ElementArt element={item} /></button>)}
        {tables.map((item) => <button type="button" key={item.id} className={`floor-table design-item ${item.shape} ${item.reserved ? 'reserved' : 'available'} ${item.id === chosen ? 'chosen' : ''}`} style={tableStyle(item)} aria-label={`${item.label}, ${item.seats} seats`} data-testid={`design-table-${item.label}`} {...drags(item.id, item.x, item.y)}><span className="floor-face"><span className="floor-table-label">{item.label}</span><span className="floor-table-meta">{item.seats} seats</span></span></button>)}
      </FloorStage>
      <aside className="design-panel" aria-label="Properties">
        {table ? <>
          <h2>Table</h2>
          <label>Name<input className="field-input" data-testid="input-table-label" maxLength={40} value={table.label} onChange={(event) => setTable(table.id, { label: event.target.value })} /></label>
          <label>Shape<select className="field-select" value={table.shape} onChange={(event) => setTable(table.id, { shape: event.target.value as Shape })}>{SHAPES.map(({ shape, name }) => <option key={shape} value={shape}>{name}</option>)}</select></label>
          <label>Maximum seats<select className="field-select" data-testid="select-table-seats" value={table.seats} onChange={(event) => setTable(table.id, { seats: Number(event.target.value) })}>{Array.from({ length: 20 }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}</select></label>
          <label>Floor<select className="field-select" data-testid="select-table-floor" value={table.floorId} onChange={(event) => { setTable(table.id, { floorId: event.target.value }); setFloorId(event.target.value); }}>{draft.floors.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}</select></label>
          <label className="check"><input type="checkbox" checked={table.reserved} onChange={(event) => setTable(table.id, { reserved: event.target.checked })} /> Reserved</label>
        </> : element ? <>
          <h2>{ELEMENTS.find((entry) => entry.kind === element.kind)!.name}</h2>
          <label>{element.kind === 'text' ? 'Text' : 'Label'}<input className="field-input" maxLength={40} value={element.label} onChange={(event) => setElement(element.id, { label: event.target.value })} /></label>
          {slider('Width', element.w, 0.5, GRID.cols, 0.5, (w) => setElement(element.id, { w }))}
          {slider('Height', element.h, 0.5, GRID.rows, 0.5, (h) => setElement(element.id, { h }))}
          {element.kind === 'torus' && slider('Ring thickness', element.thickness, 0.25, 6, 0.25, (thickness) => setElement(element.id, { thickness }))}
          <label>Colour<input type="color" value={element.color} onChange={(event) => setElement(element.id, { color: event.target.value })} /></label>
        </> : <>
          <h2>Floor</h2>
          <label>Name<input className="field-input" data-testid="input-floor-name" maxLength={40} value={floor.name} onChange={(event) => setFloor({ name: event.target.value })} /></label>
          <button type="button" className="button" onClick={() => shiftFloor(-1)}>Move earlier</button>
          <button type="button" className="button" onClick={() => shiftFloor(1)}>Move later</button>
          <button type="button" className="button" disabled={tables.length > 0 || draft.floors.length < 2} onClick={removeFloor}><Trash2 size={15} /> Remove floor</button>
          {tables.length > 0 && <p>Move or remove its tables before removing this floor.</p>}
          <p>Drag to move. Arrow keys move one step.</p>
        </>}
        {(table || element) && <>
          {slider('Rotation°', (table ?? element)!.rotation, 0, 345, 15, (rotation) => rotate(rotation - (table ?? element)!.rotation))}
          <div className="design-row">
            <button type="button" className="button" aria-label="Rotate left" data-testid="button-rotate-left" onClick={() => rotate(-45)}><RotateCcw size={15} /> 45°</button>
            <button type="button" className="button" aria-label="Rotate right" data-testid="button-rotate-right" onClick={() => rotate(45)}><RotateCw size={15} /> 45°</button>
          </div>
          <button type="button" className="button" onClick={duplicate}><Copy size={15} /> Duplicate</button>
          <button type="button" className="button" data-testid="button-remove-item" onClick={remove}><Trash2 size={15} /> Remove</button>
        </>}
      </aside>
    </div>
  </div>;
}
