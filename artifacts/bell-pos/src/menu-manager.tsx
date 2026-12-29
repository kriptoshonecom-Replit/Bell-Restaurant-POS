// Menu management: menus, categories and sub-categories, product groups and items.
import { FormEvent, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, GripVertical, Plus, Search, Trash2 } from 'lucide-react';
import {
  getGetMenuSetupQueryKey, getGetPosBootstrapQueryKey, useGetMenuSetup,
  useCreateCategory, useCreateMenu, useCreateMenuItem, useCreateProductGroup, useReorderMenuCategories,
  useDeleteCategory, useDeleteMenu, useDeleteMenuItem, useDeleteProductGroup,
  useSetMenuItemActive, useUpdateCategory, useUpdateMenu, useUpdateMenuItem, useUpdateProductGroup,
} from '@workspace/api-client-react';
import type { MenuItem, MenuModifierGroup, MenuSetup, ProductGroup, Saved } from '@workspace/api-client-react';
import { errorText, getToken, money } from '@/session';
import { menuImageSrc } from '@/menu-images';

type Draft = {
  id: string | null; name: string; sku: string; categoryId: string; groupId: string; price: string;
  station: string; description: string; available: boolean; imageUrl: string | null;
  modifiers: (Omit<MenuModifierGroup, 'options'> & { options: { id: string; name: string; price: string }[] })[];
};

const newId = () => Math.random().toString(36).slice(2, 10);
const draftOf = (item: MenuItem): Draft => ({
  id: item.id, name: item.name, sku: item.sku ?? '', categoryId: item.categoryId ?? '', groupId: item.groupId ?? '',
  price: (item.priceCents / 100).toFixed(2), station: item.station, description: item.description, available: item.available, imageUrl: item.imageUrl,
  modifiers: item.modifierGroups.map((group) => ({ ...group, options: group.options.map((option) => ({ id: option.id, name: option.name, price: (option.priceCents / 100).toFixed(2) })) })),
});
const rate = (group: ProductGroup) => group.taxRateBps === null ? 'store tax rate' : `${(group.taxRateBps / 100).toFixed(2)}% tax`;

// In the back office the same screen edits a banner's shared menus.
type Scope = { headers: Record<string, string> } | undefined;

export function MenuManagement({ onBack, bannerId }: { onBack?: () => void; bannerId?: string }) {
  const qc = useQueryClient();
  const request: Scope = bannerId ? { headers: { 'x-bell-banner': bannerId } } : undefined;
  const setup = useGetMenuSetup({ request, query: { queryKey: [...getGetMenuSetupQueryKey(), bannerId ?? 'store'] } });
  const [message, setMessage] = useState('');
  // Every change reloads the page's data and the ordering screen's.
  const handlers = (then?: (result: Saved) => void) => ({
    onSuccess: async (result: Saved) => {
      await setup.refetch();
      void qc.invalidateQueries({ queryKey: getGetPosBootstrapQueryKey() });
      setMessage(result.message);
      then?.(result);
    },
    onError: (error: unknown) => setMessage(errorText(error)),
  });
  return <div className="designer menu-admin" data-testid="menu-management">
    {setup.data ? <MenuEditor data={setup.data} request={request} message={message} setMessage={setMessage} handlers={handlers} onBack={onBack} />
      : <><div className="design-row">{onBack && <button type="button" className="button" onClick={onBack}><ArrowLeft size={16} /> Floor</button>}</div><p role="status">{setup.isError ? errorText(setup.error) : 'Loading menu…'}</p></>}
  </div>;
}

function MenuEditor({ data, request, message, setMessage, handlers, onBack }: {
  data: MenuSetup; request: Scope; message: string; setMessage: (message: string) => void;
  handlers: (then?: (result: Saved) => void) => { onSuccess: (result: Saved) => void; onError: (error: unknown) => void };
  onBack?: () => void;
}) {
  const o = { request };
  const createMenu = useCreateMenu(o), updateMenu = useUpdateMenu(o), deleteMenu = useDeleteMenu(o);
  const createCategory = useCreateCategory(o), updateCategory = useUpdateCategory(o), deleteCategory = useDeleteCategory(o);
  const reorderCategories = useReorderMenuCategories(o);
  const createGroup = useCreateProductGroup(o), updateGroup = useUpdateProductGroup(o), deleteGroup = useDeleteProductGroup(o);
  const createItem = useCreateMenuItem(o), updateItem = useUpdateMenuItem(o), deleteItem = useDeleteMenuItem(o), setActive = useSetMenuItemActive(o);
  const [view, setView] = useState<'items' | 'groups'>('items');
  const [menuId, setMenuId] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [search, setSearch] = useState('');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [clean, setClean] = useState('');
  const [draggedCategoryId, setDraggedCategoryId] = useState('');
  const [dropCategoryId, setDropCategoryId] = useState('');
  const categoryDrag = useRef<{ id: string; parentId: string | null; targetId: string | null; pointerId: number } | null>(null);

  // A banner may not have a menu yet.
  const menu = data.menus.find((entry) => entry.id === menuId) ?? data.menus[0] ?? { id: '', name: 'this banner', active: true, shared: false };
  const inMenu = data.categories.filter((entry) => entry.menuId === menu.id);
  const shared = Boolean(menu.shared);
  const isShared = (categoryId: string) => data.menus.some((entry) => entry.shared && data.categories.some((c) => c.id === categoryId && c.menuId === entry.id));
  // New and moved items stay within menus this screen may shape.
  const ownData = { ...data, categories: data.categories.filter((entry) => !isShared(entry.id)) };
  const categoryOrder = (parentId: string | null) => inMenu
    .filter((entry) => entry.parentId === parentId)
    .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
  const tops = categoryOrder(null);
  const category = inMenu.find((entry) => entry.id === categoryId) ?? null;
  const pathOf = (id: string) => {
    const leaf = data.categories.find((entry) => entry.id === id);
    const parent = data.categories.find((entry) => entry.id === leaf?.parentId);
    return [data.menus.find((entry) => entry.id === leaf?.menuId)?.name, parent?.name, leaf?.name].filter(Boolean).join(' › ');
  };
  const query = search.trim().toLowerCase();
  // A search covers every menu; otherwise show the chosen menu or category.
  const items = data.items.filter((item) => query
    ? `${item.name} ${item.sku}`.toLowerCase().includes(query)
    : category
      ? item.categoryId === category.id || inMenu.some((entry) => entry.id === item.categoryId && entry.parentId === category.id)
      : inMenu.some((entry) => entry.id === item.categoryId));

  const dirty = Boolean(draft && JSON.stringify(draft) !== clean);
  const discardOk = () => !dirty || window.confirm('Discard your unsaved item changes?');
  const open = (next: Draft | null) => { if (!discardOk()) return; setDraft(next); setClean(JSON.stringify(next)); setMessage(''); };
  const addItem = () => open({
    id: null, name: '', sku: '', categoryId: category?.id ?? inMenu[0]?.id ?? '', groupId: data.groups[0]?.id ?? '',
    price: '', station: 'Kitchen', description: '', available: true, imageUrl: null, modifiers: [],
  });
  const ask = (title: string, current: string, then: (name: string) => void) => {
    const name = window.prompt(title, current)?.trim();
    if (name) then(name.slice(0, 50));
  };
  const persistCategoryOrder = (parentId: string | null, sourceId: string, targetId: string) => {
    const categoryIds = categoryOrder(parentId).map((entry) => entry.id);
    const from = categoryIds.indexOf(sourceId);
    const to = categoryIds.indexOf(targetId);
    if (from < 0 || to < 0 || from === to || !menu.id) return;
    const [moving] = categoryIds.splice(from, 1);
    categoryIds.splice(to, 0, moving);
    reorderCategories.mutate({ data: { menuId: menu.id, parentId, categoryIds } }, handlers());
  };
  const beginCategoryDrag = (entry: MenuSetup['categories'][number], event: React.PointerEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    categoryDrag.current = { id: entry.id, parentId: entry.parentId, targetId: entry.id, pointerId: event.pointerId };
    setDraggedCategoryId(entry.id);
    setDropCategoryId(entry.id);
  };
  const moveCategoryDrag = (event: React.PointerEvent<HTMLButtonElement>) => {
    const drag = categoryDrag.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const hit = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-menu-category-id]');
    if (!hit || hit.dataset.menuCategoryParent !== (drag.parentId ?? '')) {
      drag.targetId = null;
      setDropCategoryId('');
      return;
    }
    drag.targetId = hit.dataset.menuCategoryId ?? drag.id;
    setDropCategoryId(drag.targetId);
  };
  const endCategoryDrag = (event: React.PointerEvent<HTMLButtonElement>) => {
    const drag = categoryDrag.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    categoryDrag.current = null;
    setDraggedCategoryId('');
    setDropCategoryId('');
    if (drag.targetId) persistCategoryOrder(drag.parentId, drag.id, drag.targetId);
  };
  const categoryRow = (entry: MenuSetup['categories'][number]) => <div
    key={entry.id}
    className={`menu-admin-category-row ${entry.parentId ? 'sub' : ''} ${draggedCategoryId === entry.id ? 'dragging' : ''} ${dropCategoryId === entry.id && draggedCategoryId !== entry.id ? 'drop-target' : ''}`}
    data-menu-category-id={entry.id}
    data-menu-category-parent={entry.parentId ?? ''}
  >
    <button type="button" className={`menu-admin-category ${entry.id === category?.id ? 'active' : ''}`} onClick={() => { setCategoryId(entry.id === category?.id ? (entry.parentId ?? '') : entry.id); setSearch(''); }}>{entry.name}</button>
    {!shared && <button
      type="button"
      className="menu-admin-reorder-handle"
      aria-label={`Reorder ${entry.name}`}
      aria-keyshortcuts="ArrowUp ArrowDown"
      data-testid={`reorder-category-${entry.id}`}
      title="Drag to reorder; use arrow keys to move"
      onPointerDown={(event) => beginCategoryDrag(entry, event)}
      onPointerMove={moveCategoryDrag}
      onPointerUp={endCategoryDrag}
      onPointerCancel={() => { categoryDrag.current = null; setDraggedCategoryId(''); setDropCategoryId(''); }}
      onKeyDown={(event) => {
        if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
        event.preventDefault();
        const siblings = categoryOrder(entry.parentId).map((item) => item.id);
        const index = siblings.indexOf(entry.id);
        const target = siblings[index + (event.key === 'ArrowUp' ? -1 : 1)];
        if (target) persistCategoryOrder(entry.parentId, entry.id, target);
      }}
    ><GripVertical size={16} /></button>}
  </div>;

  return <>
    <div className="design-row">
      {onBack && <button type="button" className="button" data-testid="button-menu-back" onClick={() => { if (discardOk()) onBack(); }}><ArrowLeft size={16} /> Floor</button>}
      <h1>{request ? 'Banner menus' : 'Menu management'}</h1>
      <span role="status" data-testid="menu-message">{message}</span>
    </div>

    <div className="design-row menu-admin-toolbar" role="toolbar" aria-label="Menu actions">
      {view === 'items' && <>
        <label className="menu-admin-menu-picker">
          <span className="sr-only">Select menu</span>
          <select className="field-select" aria-label="Select menu" data-testid="select-menu" value={menu.id} disabled={!data.menus.length} onChange={(event) => { setMenuId(event.target.value); setCategoryId(''); setSearch(''); }}>
            {data.menus.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}{entry.shared ? ' · banner' : ''}{!entry.active ? ' (off)' : ''}</option>)}
          </select>
        </label>
      </>}
      <button type="button" className="button" aria-pressed={view === 'items'} onClick={() => setView('items')}>Menus &amp; items</button>
      <button type="button" className="button" aria-pressed={view === 'groups'} data-testid="button-product-groups" onClick={() => { if (discardOk()) { setDraft(null); setView('groups'); } }}>Product groups &amp; tax</button>
      {view === 'items' && menu.id && !shared && <>
        <button type="button" className="button" onClick={() => ask('Rename menu', menu.name, (name) => updateMenu.mutate({ id: menu.id, data: { name, active: menu.active } }, handlers()))}>Rename menu</button>
        <button type="button" className="button" onClick={() => updateMenu.mutate({ id: menu.id, data: { name: menu.name, active: !menu.active } }, handlers())}>{menu.active ? 'Turn menu off' : 'Turn menu on'}</button>
      </>}
      {view === 'items' && <div className="menu-admin-create-actions">
        {menu.id && !shared && <button type="button" className="button menu-admin-delete-menu" aria-label="Remove menu" data-testid="button-delete-menu" onClick={() => { if (window.confirm(`Remove ${menu.name}?`)) deleteMenu.mutate({ id: menu.id }, handlers()); }}><Trash2 size={15} /></button>}
        <button type="button" className="button menu-admin-add-menu" data-testid="button-add-menu" onClick={() => ask('Name of the new menu', '', (name) => createMenu.mutate({ data: { name, active: true } }, handlers((result) => { setMenuId(result.id); setCategoryId(''); })))}><Plus size={15} /> Menu</button>
      </div>}
    </div>

    {view === 'groups' ? <section className="menu-admin-panel menu-admin-groups" aria-label="Product groups">
      <p>Every item belongs to a group. A group charges the store tax rate unless you give it its own. A new rate applies to items added to orders from now on.</p>
      {data.groups.map((group) => <GroupRow key={`${group.id}:${group.name}:${group.taxRateBps}`} group={group} count={data.items.filter((item) => item.groupId === group.id).length}
        onSave={(value) => updateGroup.mutate({ id: group.id, data: value }, handlers())} onDelete={() => deleteGroup.mutate({ id: group.id }, handlers())} />)}
      <button type="button" className="button primary" data-testid="button-add-group" onClick={() => ask('Name of the new product group', '', (name) => createGroup.mutate({ data: { name, taxRateBps: null } }, handlers()))}><Plus size={15} /> Product group</button>
    </section> : <>
      <div className="menu-admin-body">
        <nav className="menu-admin-panel" aria-label="Categories">
          {tops.flatMap((top) => [top, ...categoryOrder(top.id)].map(categoryRow))}
          {shared && <p>Shared by the banner. {data.editable ? 'You can change price and availability.' : 'Changes are made in the back office.'}</p>}
          {menu.id && !shared && <><button type="button" className="button" data-testid="button-add-category" onClick={() => ask('Name of the new category', '', (name) => createCategory.mutate({ data: { menuId: menu.id, parentId: null, name } }, handlers((result) => setCategoryId(result.id))))}><Plus size={15} /> Category</button></>}
          {category && !shared && <>
            {!category.parentId && <button type="button" className="button" data-testid="button-add-subcategory" onClick={() => ask(`New sub-category in ${category.name}`, '', (name) => createCategory.mutate({ data: { menuId: menu.id, parentId: category.id, name } }, handlers((result) => setCategoryId(result.id))))}><Plus size={15} /> Sub-category</button>}
            <button type="button" className="button" onClick={() => ask('Rename category', category.name, (name) => updateCategory.mutate({ id: category.id, data: { menuId: category.menuId, parentId: category.parentId, name } }, handlers()))}>Rename</button>
            <button type="button" className="button" onClick={() => deleteCategory.mutate({ id: category.id }, handlers(() => setCategoryId('')))}><Trash2 size={15} /> Remove</button>
          </>}
        </nav>
        <section className="menu-admin-panel" aria-label="Items">
          <div className="design-row">
             <label className="menu-admin-search"><Search size={16} /><input className="field-input" type="search" aria-label="Search by name or SKU" placeholder="Search name or SKU" value={search} onChange={(event) => setSearch(event.target.value)} /></label>
            <button type="button" className="button primary" data-testid="button-add-item" disabled={!inMenu.length || shared} onClick={addItem}><Plus size={15} /> Item</button>
          </div>
          {!menu.id && <p>Add a menu with “+ Menu”. Every store in this banner will see it.</p>}
          {menu.id && !inMenu.length && <p>Add a category first, then its items.</p>}
          {items.map((item) => <div className={`menu-admin-item ${draft?.id === item.id ? 'active' : ''}`} key={item.id}>
            <button type="button" data-testid={`menu-row-${item.sku}`} onClick={() => open(draftOf(item))}>
              <strong>{item.name}</strong>
              <span>{item.sku} · {pathOf(item.categoryId ?? '')} · {data.groups.find((group) => group.id === item.groupId)?.name}</span>
            </button>
            <b>{money(item.priceCents)}</b>
            <button type="button" className="button" disabled={isShared(item.categoryId ?? '') && !data.editable} onClick={() => setActive.mutate({ id: item.id, data: { active: !item.available } }, handlers(() => { if (draft?.id === item.id) setDraft(null); }))}>{item.available ? 'Hide' : 'Show'}</button>
          </div>)}
          {inMenu.length > 0 && !items.length && <p>No items here.</p>}
        </section>
        {draft ? <ItemForm key={draft.id ?? 'new'} draft={draft} data={isShared(draft.categoryId) ? data : ownData} shared={isShared(draft.categoryId)} editable={Boolean(data.editable)} pathOf={pathOf} change={setDraft} busy={createItem.isPending || updateItem.isPending}
          onCancel={() => open(null)}
          onRemove={() => { if (draft.id && window.confirm(`Remove ${draft.name} from the menu?`)) deleteItem.mutate({ id: draft.id }, handlers(() => setDraft(null))); }}
          onSave={() => {
            const input = {
              name: draft.name, sku: draft.sku, categoryId: draft.categoryId, groupId: draft.groupId, description: draft.description,
              priceCents: Math.round(Number(draft.price) * 100), station: draft.station, available: draft.available,
              modifierGroups: draft.modifiers.map((group) => ({
                ...group,
                defaultOptionId: group.options.some((option) => option.id === group.defaultOptionId) ? group.defaultOptionId : undefined,
                options: group.options.map((option) => ({ id: option.id, name: option.name.trim(), priceCents: Math.round(Number(option.price || 0) * 100) })),
              })),
              imageUrl: draft.imageUrl,
            };
            const done = handlers(() => setDraft(null));
            if (draft.id) updateItem.mutate({ id: draft.id, data: input }, done);
            else createItem.mutate({ data: input }, done);
          }} />
          : <aside className="menu-admin-panel"><p>Choose an item to edit it, or add a new one.</p></aside>}
      </div>
    </>}
  </>;
}

function GroupRow({ group, count, onSave, onDelete }: { group: ProductGroup; count: number; onSave: (value: { name: string; taxRateBps: number | null }) => void; onDelete: () => void }) {
  const [name, setName] = useState(group.name);
  const [tax, setTax] = useState(group.taxRateBps === null ? '' : String(group.taxRateBps / 100));
  return <form className="menu-admin-group" onSubmit={(event) => { event.preventDefault(); onSave({ name, taxRateBps: tax.trim() === '' ? null : Math.round(Number(tax) * 100) }); }}>
    <label>Group<input className="field-input" required maxLength={50} value={name} onChange={(event) => setName(event.target.value)} /></label>
    <label>Tax %<input className="field-input" data-testid={`input-group-tax-${group.name}`} type="number" min={0} max={40} step={0.01} placeholder="Store rate" value={tax} onChange={(event) => setTax(event.target.value)} /></label>
    <span>{count} {count === 1 ? 'item' : 'items'} · {rate(group)}</span>
    <button className="button" data-testid={`save-group-${group.name}`}>Save</button>
    <button type="button" className="button" aria-label={`Remove ${group.name}`} onClick={onDelete}><Trash2 size={15} /></button>
  </form>;
}

function ItemForm({ draft, data, shared, editable, pathOf, change, busy, onSave, onCancel, onRemove }: {
  shared: boolean; editable: boolean; draft: Draft; data: MenuSetup; pathOf: (id: string) => string; change: (draft: Draft) => void;
  busy: boolean; onSave: () => void; onCancel: () => void; onRemove: () => void;
}) {
  const imageInput = useRef<HTMLInputElement>(null);
  const [imageBusy, setImageBusy] = useState(false);
  const [imageError, setImageError] = useState('');
  const set = (patch: Partial<Draft>) => change({ ...draft, ...patch });
  const setGroup = (id: string, patch: Partial<Draft['modifiers'][number]>) => set({ modifiers: draft.modifiers.map((group) => group.id === id ? { ...group, ...patch } : group) });
  const submit = (event: FormEvent) => { event.preventDefault(); onSave(); };
  const uploadImage = async (file?: File) => {
    if (!file) return;
    setImageError('');
    setImageBusy(true);
    let bitmap: ImageBitmap | undefined;
    try {
      if (file.size > 12_000_000) throw new Error('Choose an image smaller than 12 MB.');
      bitmap = await createImageBitmap(file);
      if (bitmap.width * bitmap.height > 40_000_000) throw new Error('Choose an image with fewer than 40 megapixels.');
      const scale = Math.min(1, 480 / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const context = canvas.getContext('2d');
      if (!context) throw new Error('This browser could not prepare the image.');
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((result) => result ? resolve(result) : reject(new Error('Could not convert the image to JPEG.')), 'image/jpeg', 0.78));
      if (blob.size > 200_000) throw new Error('This photo is still too large. Choose a smaller image.');
      const jpeg = new File([blob], 'menu-item.jpg', { type: 'image/jpeg' });
      const response = await fetch(`${import.meta.env.BASE_URL}api/storage/uploads/request-url`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(getToken() ? { authorization: `Bearer ${getToken()}` } : {}) },
        body: JSON.stringify({ name: jpeg.name, size: jpeg.size, contentType: jpeg.type }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? 'Could not prepare the upload.');
      const put = await fetch(data.uploadURL, { method: 'PUT', headers: { 'Content-Type': jpeg.type }, body: jpeg });
      if (!put.ok) throw new Error('The photo could not be uploaded. Try again.');
      set({ imageUrl: data.objectPath });
    } catch (error) {
      setImageError(error instanceof Error ? error.message : 'The photo could not be uploaded.');
    } finally {
      bitmap?.close();
      setImageBusy(false);
      if (imageInput.current) imageInput.current.value = '';
    }
  };
  const image = menuImageSrc(draft.imageUrl);
  return <form className="menu-admin-panel" aria-label="Item" onSubmit={submit}>
    <h2>{draft.id ? 'Edit item' : 'New item'}</h2>
    {shared && <p>{editable ? 'Banner item: only the price and “Available to order” are saved for this store.' : 'Banner item: it can only be changed in the back office.'}</p>}
    <label>Name<input className="field-input" data-testid="input-item-name" required maxLength={80} value={draft.name} onChange={(event) => set({ name: event.target.value })} /></label>
    <div className="menu-admin-pair">
      <label>SKU<input className="field-input" data-testid="input-item-sku" maxLength={32} placeholder="Automatic" value={draft.sku} onChange={(event) => set({ sku: event.target.value.toUpperCase() })} /></label>
      <label>Price<input className="field-input" data-testid="input-item-price" type="number" min={0} max={10000} step={0.01} required value={draft.price} onChange={(event) => set({ price: event.target.value })} /></label>
    </div>
    <label>Category<select className="field-select" data-testid="select-item-category" required value={draft.categoryId} onChange={(event) => set({ categoryId: event.target.value })}>{data.categories.map((entry) => <option key={entry.id} value={entry.id}>{pathOf(entry.id)}</option>)}</select></label>
    <label>Product group<select className="field-select" data-testid="select-item-group" required value={draft.groupId} onChange={(event) => set({ groupId: event.target.value })}>{data.groups.map((group) => <option key={group.id} value={group.id}>{group.name} · {rate(group)}</option>)}</select></label>
    <label>Kitchen station<input className="field-input" required maxLength={60} list="menu-stations" value={draft.station} onChange={(event) => set({ station: event.target.value })} /></label>
    <datalist id="menu-stations">{[...new Set(data.items.map((item) => item.station))].map((station) => <option key={station} value={station} />)}</datalist>
    <label>Description<textarea className="field-input" maxLength={240} value={draft.description} onChange={(event) => set({ description: event.target.value })} /></label>
    <div className="menu-image-editor">
      <span className="menu-image-label">Product photo <small>JPEG · up to 480px · max 200 KB</small></span>
      {image && <img className="menu-image-preview" src={image} alt={`Photo of ${draft.name || 'menu item'}`} />}
      <input ref={imageInput} className="menu-image-input" type="file" accept="image/jpeg,image/png,image/webp" aria-label="Choose product photo" disabled={shared || imageBusy} onChange={(event) => void uploadImage(event.currentTarget.files?.[0])} />
      {imageBusy && <span role="status">Preparing and uploading photo…</span>}
      {imageError && <span className="menu-image-error" role="alert">{imageError}</span>}
      {image && <button type="button" className="button small" disabled={shared || imageBusy} onClick={() => set({ imageUrl: null })}>Remove photo</button>}
      {shared && <span className="menu-image-help">Photos for banner items are managed with the banner menu.</span>}
    </div>
    <label className="check"><input type="checkbox" checked={draft.available} onChange={(event) => set({ available: event.target.checked })} /> Available to order</label>

    <h3>Modifiers</h3>
    {draft.modifiers.map((group) => <fieldset key={group.id}>
      <label>Question<input className="field-input" required maxLength={60} placeholder="Cooking level" value={group.name} onChange={(event) => setGroup(group.id, { name: event.target.value })} /></label>
      <label className="check"><input type="checkbox" checked={group.required} onChange={(event) => setGroup(group.id, { required: event.target.checked })} /> Guest must choose</label>
      <label className="check"><input type="checkbox" checked={group.selectionMode === 'multiple'} onChange={(event) => setGroup(group.id, { selectionMode: event.target.checked ? 'multiple' : 'single' })} /> Allow several choices</label>
      {group.options.map((option) => <div className="menu-admin-option" key={option.id}>
        <input className="field-input" required maxLength={60} aria-label="Option name" placeholder="Option" value={option.name} onChange={(event) => setGroup(group.id, { options: group.options.map((entry) => entry.id === option.id ? { ...entry, name: event.target.value } : entry) })} />
        <input className="field-input" type="number" min={0} step={0.01} aria-label="Extra price" placeholder="+0.00" value={option.price} onChange={(event) => setGroup(group.id, { options: group.options.map((entry) => entry.id === option.id ? { ...entry, price: event.target.value } : entry) })} />
        <button type="button" className="button" aria-label="Remove option" disabled={group.options.length < 2} onClick={() => setGroup(group.id, { options: group.options.filter((entry) => entry.id !== option.id) })}><Trash2 size={14} /></button>
      </div>)}
      <button type="button" className="button" onClick={() => setGroup(group.id, { options: [...group.options, { id: newId(), name: '', price: '' }] })}><Plus size={14} /> Option</button>
      {group.required && <label>Chosen by default<select className="field-select" value={group.defaultOptionId ?? ''} onChange={(event) => setGroup(group.id, { defaultOptionId: event.target.value || undefined })}><option value="">First option</option>{group.options.map((option) => <option key={option.id} value={option.id}>{option.name || 'Unnamed'}</option>)}</select></label>}
      <button type="button" className="button" onClick={() => set({ modifiers: draft.modifiers.filter((entry) => entry.id !== group.id) })}>Remove this modifier</button>
    </fieldset>)}
    <button type="button" className="button" onClick={() => set({ modifiers: [...draft.modifiers, { id: newId(), name: '', required: false, selectionMode: 'single', options: [{ id: newId(), name: '', price: '' }] }] })}><Plus size={14} /> Modifier</button>

    <div className="menu-admin-save">
      <button className="button primary" data-testid="button-save-item" disabled={busy || (shared && !editable)}>{busy ? 'Saving…' : 'Save item'}</button>
      <button type="button" className="button" onClick={onCancel}>Cancel</button>
      {draft.id && !shared && <button type="button" className="button" data-testid="button-remove-menu-item" onClick={onRemove}>Remove</button>}
    </div>
  </form>;
}
